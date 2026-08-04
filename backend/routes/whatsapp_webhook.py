from fastapi import APIRouter, Request, Header, HTTPException, BackgroundTasks
from fastapi.responses import Response, JSONResponse
import logging
import json
import os
import asyncio
from datetime import datetime
from typing import Optional, Dict, Any, List

from services.whatsapp_service import (
    log_message,
    download_whatsapp_media,
    send_whatsapp_message,
    normalize_phone_number,
)
from services.audio_handler import transcribe_whatsapp_audio
from ws_manager import ws_manager
from db_config import get_connection, release_connection, get_pool
from middleware.credit_guard import check_credits

router = APIRouter(tags=["WhatsApp Webhook"])
logger = logging.getLogger("whatsapp_webhook")

@router.get("/api/webhook/whatsapp")
@router.get("/webhook/whatsapp")
async def verify_webhook(request: Request):
    """WhatsApp Webhook verification (GET)."""
    verify_token = os.getenv("WHATSAPP_VERIFY_TOKEN", "my_verify_token_12345")
    params = request.query_params
    mode = params.get("hub.mode")
    token = params.get("hub.verify_token")
    challenge = params.get("hub.challenge")

    if mode == "subscribe" and token == verify_token:
        return Response(content=challenge, media_type="text/plain")
    return Response(status_code=403)

@router.post("/api/webhook/whatsapp")
@router.post("/webhook/whatsapp")
async def handle_webhook(request: Request, background_tasks: BackgroundTasks):
    """Handle incoming WhatsApp messages (POST)."""
    try:
        payload = await request.json()
        logger.info(f"Received WhatsApp Webhook: {json.dumps(payload)}")
        
        entry = payload.get("entry", [{}])[0]
        changes = entry.get("changes", [{}])[0]
        value = changes.get("value", {})
        
        if "messages" not in value:
            return JSONResponse({"status": "ignored"})

        message = value["messages"][0]
        from_phone = message["from"]
        msg_id = message["id"]
        msg_type = message["type"]
        
        # 1. Identify Tenant by phone_number_id
        phone_number_id = value.get("metadata", {}).get("phone_number_id")
        tenant_id = await asyncio.to_thread(_sync_get_tenant_by_phone_id, phone_number_id)
        
        if not tenant_id:
            logger.error(f"Tenant not found for phone_number_id: {phone_number_id}")
            return JSONResponse({"status": "tenant_not_found"}, status_code=404)

        # 2. Extract content & Handle Media
        content = ""
        if msg_type == "text":
            content = message["text"]["body"]
        elif msg_type == "audio":
            audio_id = message["audio"]["id"]
            logger.info(f"Processing audio message {audio_id} for {tenant_id}")
            
            # Fetch media URL & Token
            token = await asyncio.to_thread(_sync_get_whatsapp_token, tenant_id)
            media_info = await get_media_url_info(audio_id, token)
            
            if media_info and media_info.get("url"):
                transcription = await transcribe_whatsapp_audio(tenant_id, media_info["url"], token)
                if transcription:
                    content = f"[Voice Message]: {transcription}"
                else:
                    content = "[Voice Message (Transcription Failed)]"
            else:
                content = "[Voice Message (Media Not Found)]"
        else:
            content = f"[{msg_type} message received]"

        # 3. Log Inbound Message (normalize phone for tenant thread consistency)
        from_phone = normalize_phone_number(from_phone)
        await log_message(tenant_id, from_phone, content, "inbound", msg_id, sender_type="user")
        
        # 4. Notify Frontend via WebSocket
        await ws_manager.send_to_admin(tenant_id, {
            "type": "new_message",
            "session_id": from_phone,
            "message": {
                "role": "user",
                "content": content,
                "created_at": str(datetime.now())
            }
        })

        # 5. Process the bot auto-reply in the background to return 200 immediately to Meta
        background_tasks.add_task(
            _process_bot_reply, tenant_id, from_phone, content
        )

        return JSONResponse({"status": "success"})
        
    except Exception as e:
        logger.error(f"Webhook error: {e}", exc_info=True)
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


async def _process_bot_reply(tenant_id: str, from_phone: str, content: str):
    """Background task to get bot reply and send to WhatsApp."""
    try:
        logger.info(f"[WA-DEBUG] Starting bot reply for tenant={tenant_id} phone={from_phone} msg='{content}'")
        
        # Check if bot is active for this session
        is_active = await asyncio.to_thread(_sync_is_bot_active_for_whatsapp, tenant_id, from_phone)
        logger.info(f"[WA-DEBUG] Bot active check: {is_active}")
        if not is_active:
            logger.info(f"Bot paused or disabled for tenant {tenant_id} session {from_phone}")
            return
            
        status = await check_credits(tenant_id, "unified_bot")
        logger.info(f"[WA-DEBUG] Credit check (legacy noop): allowed={status['allowed']} status={status.get('status')}")
        # PAYG retired — subscription conversation meter in langgraph owns gating.
        if not status["allowed"] and status.get("status") not in ("subscription", "ok"):
            logger.warning(f"Bot blocked for tenant {tenant_id}: {status.get('status')}")
            return

        # Route through the full LangGraph bot engine for rich replies
        logger.info(f"[WA-DEBUG] Calling bot engine...")
        reply_text = await _get_bot_engine_reply(tenant_id, from_phone, content)
        logger.info(f"[WA-DEBUG] Bot engine reply: '{reply_text[:100] if reply_text else 'NONE'}'")

        if reply_text:
            logger.info(f"[WA-DEBUG] Sending WhatsApp reply...")
            await send_whatsapp_message(tenant_id, from_phone, reply_text, sender_type="bot")
            logger.info(f"[WA-DEBUG] WhatsApp reply sent successfully!")
            
            await ws_manager.send_to_admin(tenant_id, {
                "type": "new_message",
                "session_id": from_phone,
                "message": {
                    "role": "assistant",
                    "content": reply_text,
                    "created_at": str(datetime.now()),
                    "sender_type": "bot",
                }
            })
        else:
            logger.warning(f"[WA-DEBUG] Bot engine returned empty/None reply!")
    except Exception as e:
        logger.error(f"[WA-DEBUG] Error in background bot processing: {e}", exc_info=True)


async def _get_bot_engine_reply(tenant_id: str, from_phone: str, message: str) -> Optional[str]:
    """Call the LangGraph bot engine and collect the full streamed reply.
    
    Uses the same /chat/stream SSE endpoint that the website widget uses,
    giving WhatsApp users the full RAG + persona + intent experience.
    """
    import httpx

    # 1. Get tenant's API key for bot engine auth
    api_key = await asyncio.to_thread(_sync_get_tenant_api_key, tenant_id)
    if not api_key:
        logger.error(f"No API key found for tenant {tenant_id}, falling back")
        return None

    # 2. Build session_id in the bridged format the bot engine expects
    session_id = f"{tenant_id}--whatsapp--{from_phone}"

    bot_engine_url = os.getenv("BOT_ENGINE_URL", "http://127.0.0.1:8001")

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            async with client.stream(
                "POST",
                f"{bot_engine_url}/chat/stream",
                json={
                    "message": message,
                    "session_id": session_id,
                    "channel": "whatsapp",
                },
                headers={
                    "Content-Type": "application/json",
                    "X-API-Key": api_key,
                },
            ) as response:
                if response.status_code != 200:
                    body = await response.aread()
                    logger.error(
                        "bot_engine_error status=%s body=%s",
                        response.status_code, body[:200],
                    )
                    return None

                # 3. Collect tokens from SSE stream
                full_reply = ""
                final_reply = None

                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    data_str = line[6:]  # strip "data: " prefix
                    try:
                        data = json.loads(data_str)
                        # The final event contains the complete reply
                        if "final" in data:
                            final_obj = data["final"]
                            final_reply = final_obj.get("reply", "")
                        elif "token" in data:
                            full_reply += data["token"]
                    except json.JSONDecodeError:
                        continue

                # Prefer the final assembled reply, fall back to concatenated tokens
                reply = final_reply or full_reply
                if reply:
                    logger.info(
                        "bot_engine_reply tenant=%s phone=%s len=%d",
                        tenant_id, from_phone, len(reply),
                    )
                return reply.strip() if reply else None

    except httpx.TimeoutException:
        logger.error("bot_engine_timeout tenant=%s phone=%s", tenant_id, from_phone)
        return None
    except Exception as e:
        logger.error("bot_engine_call_failed tenant=%s: %s", tenant_id, e)
        return None


# --- Sync DB functions for asyncio.to_thread ---

def _sync_get_tenant_api_key(tenant_id: str) -> Optional[str]:
    """Look up the tenant's API key from the tenants table."""
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("SELECT api_key FROM tenants WHERE tenant_id = %s", (tenant_id,))
        row = cur.fetchone()
        return row[0] if row else None
    except Exception as e:
        logger.error(f"Failed to get API key for tenant {tenant_id}: {e}")
        return None
    finally:
        if conn:
            release_connection(conn)

def _sync_get_tenant_by_phone_id(phone_id: str) -> Optional[str]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        test_phone_id = os.getenv("META_TEST_PHONE_ID", "").strip()
        if test_phone_id and phone_id == test_phone_id:
            cur.execute(
                "SELECT tenant_id FROM whatsapp_credentials WHERE is_active = TRUE ORDER BY updated_at DESC LIMIT 1"
            )
            row = cur.fetchone()
            if row:
                return row[0]

        cur.execute(
            "SELECT tenant_id FROM whatsapp_credentials WHERE whatsapp_phone_number_id = %s ORDER BY is_active DESC LIMIT 1",
            (phone_id,),
        )
        row = cur.fetchone()
        if not row:
            cur.execute(
                "SELECT tenant_id FROM bot_config WHERE whatsapp_phone_number_id = %s",
                (phone_id,),
            )
            row = cur.fetchone()
        return row[0] if row else None
    finally:
        if conn:
            release_connection(conn)

def _sync_is_bot_active_for_whatsapp(tenant_id: str, session_id: str) -> bool:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute("SELECT enabled_channels FROM bot_config WHERE tenant_id = %s", (tenant_id,))
        row = cur.fetchone()
        if not row or 'whatsapp' not in (row[0] or []):
            return False

        try:
            from services.whatsapp_session import is_bot_paused_sync
            if is_bot_paused_sync(tenant_id, session_id):
                return False
        except Exception as e:
            logger.warning(f"Could not check bot_paused status: {e}")
            try:
                cur.execute(
                    "SELECT bot_paused FROM session_state WHERE tenant_id = %s AND session_id = %s",
                    (tenant_id, session_id),
                )
                pause_row = cur.fetchone()
                if pause_row and pause_row[0]:
                    return False
            except Exception:
                pass

        return True
    except Exception as e:
        logger.error(f"Error checking bot status: {e}")
        return True
    finally:
        if conn:
            release_connection(conn)

def _sync_get_whatsapp_token(tenant_id: str) -> Optional[str]:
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
        return resolve_whatsapp_token(row[0]) if row else None
    finally:
        if conn:
            release_connection(conn)

async def get_media_url_info(media_id: str, token: str) -> Optional[Dict[str, Any]]:
    import httpx
    api_version = "v19.0"
    url = f"https://graph.facebook.com/{api_version}/{media_id}"
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        resp = await client.get(url, headers=headers)
        return resp.json() if resp.status_code == 200 else None
