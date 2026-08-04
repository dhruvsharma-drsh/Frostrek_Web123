import httpx
import os
import json
import logging
from datetime import datetime, timedelta
from typing import Optional, Dict, Any, List
from db_config import get_connection, release_connection
from config import settings

logger = logging.getLogger("whatsapp_service")

# Meta API Configuration
WHATSAPP_API_VERSION = "v19.0"
WHATSAPP_API_BASE = f"https://graph.facebook.com/{WHATSAPP_API_VERSION}"

def normalize_phone_number(phone_number: str) -> str:
    """Normalize phone number to E.164 format (strips +, spaces, etc)."""
    if not phone_number:
        return ""
    num = "".join(filter(str.isdigit, phone_number))
    # If it's exactly 10 digits (Indian format), prepend 91
    if len(num) == 10:
        num = "91" + num
    return num

async def is_window_open(tenant_id: str, phone_number: str) -> bool:
    """Check if the 24-hour customer service window is open."""
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT created_at 
            FROM whatsapp_log 
            WHERE tenant_id = %s AND from_number = %s AND direction = 'inbound'
            ORDER BY created_at DESC LIMIT 1
            """,
            (tenant_id, phone_number)
        )
        row = cur.fetchone()
        if not row:
            return False
            
        last_time = row[0]
        if (datetime.now() - last_time).total_seconds() < 24 * 3600:
            return True
        return False
    except Exception as e:
        logger.error(f"Error checking window status: {e}")
        return False
    finally:
        if conn:
            release_connection(conn)

async def send_whatsapp_message(
    tenant_id: str, 
    to_phone: str, 
    content: str, 
    msg_type: str = "text",
    media_id: Optional[str] = None,
    template_name: Optional[str] = None,
    language_code: str = "en",
    sender_type: str = "bot",
) -> Dict[str, Any]:
    """Send a message via Meta's WhatsApp Cloud API."""
    from services.token_crypto import resolve_whatsapp_token

    to_phone = normalize_phone_number(to_phone)
    _sender = (sender_type or "bot").strip().lower() or "bot"
    
    conn = None
    phone_id = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            "SELECT whatsapp_access_token, whatsapp_phone_number_id FROM whatsapp_credentials WHERE tenant_id = %s AND is_active = TRUE ORDER BY updated_at DESC LIMIT 1",
            (tenant_id,)
        )
        creds = cur.fetchone()
        if not creds:
            raise Exception("WhatsApp credentials not found")
            
        token, phone_id = resolve_whatsapp_token(creds[0]), creds[1]

    except Exception as e:
        logger.error(f"Failed to fetch WhatsApp creds: {e}")
        return {"success": False, "error": str(e)}
    finally:
        if conn:
            release_connection(conn)

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json"
    }
    
    payload = {
        "messaging_product": "whatsapp",
        "to": to_phone
    }
    
    if msg_type == "text":
        payload["type"] = "text"
        payload["text"] = {"body": content}
    elif msg_type == "audio":
        payload["type"] = "audio"
        payload["audio"] = {"id": media_id}
    elif msg_type == "template":
        payload["type"] = "template"
        payload["template"] = {
            "name": template_name,
            "language": {"code": language_code}
        }
        # Add components if it's a dynamic template
        if template_name != "hello_world":
             payload["template"]["components"] = [
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": content[:1024]}]
                }
            ]

    async with httpx.AsyncClient() as client:
        try:
            resp = await client.post(
                f"{WHATSAPP_API_BASE}/{phone_id}/messages",
                json=payload,
                headers=headers
            )
            data = resp.json()
            if resp.status_code == 200:
                await log_message(
                    tenant_id,
                    to_phone,
                    content,
                    "outbound",
                    data.get("messages", [{}])[0].get("id"),
                    sender_type=_sender,
                    to_number=phone_id,
                    status="sent",
                )
                return {"success": True, "data": data}
            else:
                # Handle 24h window failure - try template fallback if it was a text send
                if msg_type == "text" and "error" in data:
                    err_code = data["error"].get("code")
                    if err_code in (131047, 131026, 131030, 131051):
                         logger.warning(f"Window closed for {to_phone}, falling back to template")
                         return await send_whatsapp_message(
                             tenant_id, to_phone, content, 
                             msg_type="template", 
                             template_name=os.getenv("WHATSAPP_DEFAULT_TEMPLATE", "dynamic_starter"),
                             sender_type=_sender,
                         )
                
                logger.error(f"WhatsApp API Error: {data}")
                await log_message(
                    tenant_id,
                    to_phone,
                    content,
                    "outbound",
                    None,
                    sender_type=_sender,
                    to_number=phone_id,
                    status="failed",
                )
                return {"success": False, "error": data.get("error", {}).get("message", "Unknown error")}
        except Exception as e:
            logger.error(f"Request failed: {e}")
            await log_message(
                tenant_id,
                to_phone,
                content,
                "outbound",
                None,
                sender_type=_sender,
                to_number=phone_id,
                status="failed",
            )
            return {"success": False, "error": str(e)}

async def log_message(
    tenant_id: str,
    phone: str,
    body: str,
    direction: str,
    msg_id: str = None,
    sender_type: str = None,
    to_number: str = None,
    status: str = "sent",
):
    """Log message to whatsapp_log (tenant-scoped source of truth)."""
    conn = None
    try:
        phone = normalize_phone_number(phone)
        if not sender_type:
            sender_type = "user" if direction == "inbound" else "bot"
        mid = (msg_id or "").strip() or None
        if mid in ("unknown",):
            mid = None

        conn = get_connection()
        cur = conn.cursor()

        if mid:
            cur.execute(
                """
                INSERT INTO whatsapp_log
                (tenant_id, from_number, to_number, direction, message_body, message_id, status, sender_type)
                SELECT %s, %s, %s, %s, %s, %s, %s, %s
                WHERE NOT EXISTS (
                    SELECT 1 FROM whatsapp_log
                    WHERE tenant_id = %s AND message_id = %s
                )
                """,
                (
                    tenant_id, phone, to_number, direction, body, mid, status, sender_type,
                    tenant_id, mid,
                ),
            )
        else:
            try:
                cur.execute(
                    """
                    INSERT INTO whatsapp_log
                    (tenant_id, from_number, to_number, direction, message_body, message_id, status, sender_type)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (tenant_id, phone, to_number, direction, body, mid, status, sender_type),
                )
            except Exception:
                conn.rollback()
                cur.execute(
                    """
                    INSERT INTO whatsapp_log (tenant_id, from_number, direction, message_body, message_id)
                    VALUES (%s, %s, %s, %s, %s)
                    """,
                    (tenant_id, phone, direction, body, mid),
                )

        # Session tracker upsert (non-critical)
        try:
            cur.execute(
                """
                UPDATE chat_sessions SET updated_at = NOW()
                WHERE tenant_id = %s AND session_id = %s
                """,
                (tenant_id, phone),
            )
            if cur.rowcount == 0:
                cur.execute(
                    """
                    INSERT INTO chat_sessions (tenant_id, session_id, channel, updated_at)
                    VALUES (%s, %s, 'whatsapp', NOW())
                    """,
                    (tenant_id, phone),
                )
        except Exception:
            pass

        conn.commit()
    except Exception as e:
        logger.error(f"Logging error: {e}")
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
    finally:
        if conn:
            release_connection(conn)

async def download_whatsapp_media(tenant_id: str, media_id: str) -> Optional[bytes]:
    """Download media from Meta using media_id."""
    from services.token_crypto import resolve_whatsapp_token

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            "SELECT whatsapp_access_token FROM whatsapp_credentials WHERE tenant_id = %s AND is_active = TRUE",
            (tenant_id,),
        )
        row = cur.fetchone()
        if not row:
            return None
        token = resolve_whatsapp_token(row[0])
    finally:
        if conn:
            release_connection(conn)

    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        try:
            # 1. Get URL
            resp = await client.get(f"{WHATSAPP_API_BASE}/{media_id}", headers=headers)
            media_info = resp.json()
            url = media_info.get("url")
            if not url: return None
            
            # 2. Download binary
            media_resp = await client.get(url, headers=headers)
            if media_resp.status_code == 200:
                return media_resp.content
        except Exception as e:
            logger.error(f"Download failed: {e}")
    return None
