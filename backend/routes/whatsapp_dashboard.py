import os
import aiofiles
import httpx
from fastapi import APIRouter, Depends, Request, UploadFile, File, Form, HTTPException
from fastapi.responses import JSONResponse
from typing import Optional
from logger_config import logger
from db_config import get_pool

import jwt
from config import settings
from datetime import datetime

router = APIRouter(prefix="/tenant/whatsapp")

async def get_tenant_from_request(request: Request) -> str:
    # 1. Try X-Tenant-Id header first (for internal/bot calls)
    tenant_id = request.headers.get("X-Tenant-Id")
    if tenant_id:
        return tenant_id
        
    # 2. Try JWT from Authorization header or cookie
    auth_header = request.headers.get("Authorization", "")
    cookie_token = request.cookies.get("frosty_token")
    token = cookie_token or auth_header.replace("Bearer ", "")
    
    if token and token not in ("undefined", "null", ""):
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
            t_id = payload.get("tenant_id")
            if t_id:
                return t_id
        except Exception as e:
            logger.error(f"JWT Decode error in WhatsApp Dashboard: {e}")

    raise HTTPException(status_code=401, detail="Not authenticated: Missing X-Tenant-Id or Valid JWT")

from services.whatsapp_service import log_message, send_whatsapp_message
from ws_manager import ws_manager
from datetime import datetime
from db_config import get_connection, release_connection

@router.get("/conversations")
async def get_whatsapp_conversations(
    request: Request,
    session_id: Optional[str] = None,
    limit: int = 100,
    before: Optional[str] = None,
):
    """
    Fetch WhatsApp transcript from whatsapp_log (tenant-scoped).
    Optional session_id (= customer phone) filters one thread.
    """
    from services.whatsapp_session import normalize_phone

    tenant_id = await get_tenant_from_request(request)
    limit = max(1, min(int(limit or 100), 500))
    phone = normalize_phone(session_id) if session_id else None

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        # sender_type may be absent on older DBs — detect once
        cur.execute(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'whatsapp_log' AND column_name = 'sender_type'
            """
        )
        has_sender_type = cur.fetchone() is not None

        params: list = [tenant_id]
        where = ["tenant_id = %s"]
        if phone:
            where.append("from_number = %s")
            params.append(phone)
        if before:
            where.append("created_at < %s::timestamptz")
            params.append(before)

        params.append(limit)
        if has_sender_type:
            role_expr = """
                CASE
                    WHEN direction = 'inbound' THEN 'user'
                    WHEN COALESCE(sender_type, '') = 'human' THEN 'admin'
                    ELSE 'assistant'
                END
            """
            sender_expr = """
                COALESCE(sender_type,
                    CASE WHEN direction = 'inbound' THEN 'user' ELSE 'bot' END
                )
            """
        else:
            role_expr = """
                CASE WHEN direction = 'inbound' THEN 'user' ELSE 'assistant' END
            """
            sender_expr = """
                CASE WHEN direction = 'inbound' THEN 'user' ELSE 'bot' END
            """

        cur.execute(
            f"""
            SELECT
                from_number AS session_id,
                {role_expr} AS role,
                message_body AS content,
                created_at,
                direction,
                {sender_expr} AS sender_type,
                status,
                message_id
            FROM whatsapp_log
            WHERE {' AND '.join(where)}
            ORDER BY created_at DESC
            LIMIT %s
            """,
            tuple(params),
        )
        rows = cur.fetchall()
        cur.close()

        # Return chronological for UI
        conversations = [
            {
                "session_id": r[0],
                "role": r[1],
                "content": r[2] or "",
                "created_at": (
                    (r[3].isoformat() + ("Z" if not r[3].tzinfo else ""))
                    if isinstance(r[3], datetime)
                    else str(r[3])
                ),
                "direction": r[4],
                "sender_type": r[5],
                "status": r[6],
                "message_id": r[7],
            }
            for r in reversed(rows)
        ]
        return JSONResponse({"success": True, "conversations": conversations})
    except Exception as e:
        logger.error(f"WhatsApp conversations fetch error: {e}", exc_info=True)
        return JSONResponse({"success": True, "conversations": []})
    finally:
        if conn:
            release_connection(conn)


@router.get("/sessions")
async def get_whatsapp_sessions(request: Request, limit: int = 50):
    """
    Unique WhatsApp sessions with bot_paused (canonical + phone aliases).
    """
    tenant_id = await get_tenant_from_request(request)
    limit = max(1, min(int(limit or 50), 200))
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'whatsapp_log' AND column_name = 'sender_type'
            """
        )
        has_sender_type = cur.fetchone() is not None
        if has_sender_type:
            last_role_sql = """
                SELECT CASE
                         WHEN w2.direction = 'inbound' THEN 'user'
                         WHEN COALESCE(w2.sender_type, '') = 'human' THEN 'admin'
                         ELSE 'assistant'
                       END
                FROM whatsapp_log w2
                WHERE w2.tenant_id = wl.tenant_id
                  AND w2.from_number = wl.from_number
                ORDER BY w2.created_at DESC
                LIMIT 1
            """
        else:
            last_role_sql = """
                SELECT CASE
                         WHEN w2.direction = 'inbound' THEN 'user'
                         ELSE 'assistant'
                       END
                FROM whatsapp_log w2
                WHERE w2.tenant_id = wl.tenant_id
                  AND w2.from_number = wl.from_number
                ORDER BY w2.created_at DESC
                LIMIT 1
            """

        cur.execute(
            f"""
            SELECT
                wl.from_number AS session_id,
                MAX(wl.created_at) AS last_at,
                (
                    SELECT w2.message_body
                    FROM whatsapp_log w2
                    WHERE w2.tenant_id = wl.tenant_id
                      AND w2.from_number = wl.from_number
                    ORDER BY w2.created_at DESC
                    LIMIT 1
                ) AS last_content,
                ({last_role_sql}) AS last_role,
                EXISTS (
                    SELECT 1
                    FROM session_state ss
                    WHERE ss.tenant_id = wl.tenant_id
                      AND COALESCE(ss.bot_paused, FALSE) = TRUE
                      AND (
                        ss.session_id = wl.from_number
                        OR ss.session_id = wl.tenant_id || '--whatsapp--' || wl.from_number
                      )
                ) AS bot_paused
            FROM whatsapp_log wl
            WHERE wl.tenant_id = %s
            GROUP BY wl.from_number, wl.tenant_id
            ORDER BY last_at DESC
            LIMIT %s
            """,
            (tenant_id, limit),
        )
        rows = cur.fetchall()
        cur.close()

        sessions = [
            {
                "session_id":  r[0],
                "created_at":  r[1].isoformat() if hasattr(r[1], 'isoformat') else str(r[1]),
                "content":     r[2] or "",
                "role":        r[3] or "user",
                "bot_paused":  bool(r[4]),
            }
            for r in rows
        ]
        return JSONResponse({"success": True, "sessions": sessions})
    except Exception as e:
        logger.error(f"WhatsApp sessions fetch error: {e}", exc_info=True)
        return JSONResponse({"success": True, "sessions": []})
    finally:
        if conn:
            release_connection(conn)


@router.post("/send-message")
async def send_manual_message(request: Request):
    """Counsellor reply — forces HUMAN mode (bot_paused=true)."""
    from services.whatsapp_session import normalize_phone, set_bot_paused_async

    tenant_id = await get_tenant_from_request(request)
    data = await request.json()
    phone_number = normalize_phone(data.get("phone_number") or data.get("session_id"))
    session_id = data.get("session_id") or phone_number
    content = data.get("content")

    if not phone_number or not content:
        return JSONResponse({"success": False, "error": "Missing phone number or content"})

    sid = normalize_phone(session_id) if session_id else phone_number

    result = await send_whatsapp_message(
        tenant_id, phone_number, content, sender_type="human"
    )

    if result.get("success"):
        pool = await get_pool()
        try:
            async with pool.acquire() as conn:
                await set_bot_paused_async(conn, tenant_id, phone_number, True)
        except Exception as e:
            logger.warning("send-message force pause failed: %s", e)

        await ws_manager.send_to_admin(tenant_id, {
            "type": "new_message",
            "session_id": sid,
            "message": {
                "role": "assistant",
                "content": content,
                "created_at": str(datetime.now())
            }
        })
        await ws_manager.send_to_admin(tenant_id, {
            "type": "bot_paused",
            "session_id": sid,
            "bot_paused": True,
        })
        return JSONResponse({"success": True, "bot_paused": True})
    else:
        return JSONResponse({"success": False, "error": result.get("error")})

@router.post("/send-audio")
async def send_audio_message(
    request: Request,
    file: UploadFile = File(...),
    phone_number: str = Form(...),
    session_id: str = Form(None)
):
    tenant_id = await get_tenant_from_request(request)
    if not file:
        return JSONResponse({"success": False, "error": "No file uploaded"})
        
    sid = session_id if session_id else phone_number
    
    # Get credentials
    from services.token_crypto import resolve_whatsapp_token

    pool = await get_pool()
    async with pool.acquire() as conn:
        creds = await conn.fetchrow("""
            SELECT whatsapp_access_token, whatsapp_phone_number_id
            FROM whatsapp_credentials WHERE tenant_id = $1 AND is_active = TRUE
        """, tenant_id)
        if not creds:
            return JSONResponse({"success": False, "error": "No WhatsApp credentials configured"})
            
        token = resolve_whatsapp_token(creds["whatsapp_access_token"])
        phone_id = creds["whatsapp_phone_number_id"]
        
    # Save temp file
    os.makedirs("uploads", exist_ok=True)
    filename = f"{tenant_id}_{phone_number}_{file.filename}"
    file_path = os.path.join("uploads", filename)
    
    async with aiofiles.open(file_path, 'wb') as out_file:
        content = await file.read()
        await out_file.write(content)
        
    # Upload to Meta
    async with httpx.AsyncClient() as client:
        with open(file_path, "rb") as f:
            media_resp = await client.post(
                f"https://graph.facebook.com/v19.0/{phone_id}/media",
                headers={"Authorization": f"Bearer {token}"},
                data={"messaging_product": "whatsapp"},
                files={"file": (file.filename, f, file.content_type)}
            )
        
        if media_resp.status_code != 200:
            return JSONResponse({"success": False, "error": "Failed to upload audio to Meta"})
            
        media_id = media_resp.json().get("id")
        
        # Send message
        result = await send_whatsapp_message(tenant_id, phone_number, "[Voice Note]", msg_type="audio", media_id=media_id)
        
        if result.get("success"):
            from services.whatsapp_session import set_bot_paused_async, normalize_phone
            phone_n = normalize_phone(phone_number)
            try:
                async with pool.acquire() as conn2:
                    await set_bot_paused_async(conn2, tenant_id, phone_n, True)
            except Exception as e:
                logger.warning("send-audio force pause failed: %s", e)
            await ws_manager.send_to_admin(tenant_id, {
                "type": "new_message",
                "session_id": sid,
                "message": {
                    "role": "assistant",
                    "content": "[Voice Note Sent]",
                    "created_at": str(datetime.now())
                }
            })
            await ws_manager.send_to_admin(tenant_id, {
                "type": "bot_paused",
                "session_id": normalize_phone(sid) or sid,
                "bot_paused": True,
            })
            return JSONResponse({"success": True, "bot_paused": True})
        else:
            return JSONResponse({"success": False, "error": result.get("error")})

@router.post("/toggle-bot")
async def toggle_bot(request: Request):
    """AI ↔ HUMAN. Upserts bot_paused on canonical + phone session ids. No ALTER."""
    from services.whatsapp_session import normalize_phone, set_bot_paused_async

    tenant_id = await get_tenant_from_request(request)
    data = await request.json()
    session_id = data.get("session_id")
    bot_paused = bool(data.get("bot_paused", False))

    if not session_id:
        return JSONResponse({"success": False, "error": "Missing session_id"})

    phone = normalize_phone(session_id)

    pool = await get_pool()
    try:
        async with pool.acquire() as conn:
            canonical = await set_bot_paused_async(conn, tenant_id, phone, bot_paused)

        await ws_manager.send_to_admin(tenant_id, {
            "type": "bot_paused",
            "session_id": phone,
            "canonical_session_id": canonical,
            "bot_paused": bot_paused,
        })
        return JSONResponse({
            "success": True,
            "bot_paused": bot_paused,
            "session_id": phone,
            "canonical_session_id": canonical,
        })

    except Exception as e:
        logger.error(f"Error toggling bot: {e}")
        return JSONResponse({"success": False, "error": str(e)})


@router.post("/internal/notify-message")
async def internal_notify_message(request: Request):
    """
    Bot engine → dashboard WebSocket + Redis pub/sub.
    Auth: X-Tenant-Id header (same as other internal bot calls).
    Delivers through BOTH WebSocket and Redis so the message is never
    silently lost if one channel is down.
    """
    tenant_id = request.headers.get("X-Tenant-Id")
    if not tenant_id:
        raise HTTPException(status_code=401, detail="Missing X-Tenant-Id")

    data = await request.json()
    session_id = data.get("session_id")
    message = data.get("message") or {}
    if not session_id or not message:
        return JSONResponse({"success": False, "error": "Missing session_id or message"})

    from services.whatsapp_session import normalize_phone
    sid = normalize_phone(session_id) or str(session_id)

    evt_payload = {
        "type": "new_message",
        "session_id": sid,
        "message": {
            "role": message.get("role", "user"),
            "content": message.get("content", ""),
            "created_at": message.get("created_at") or str(datetime.now()),
        },
    }

    await ws_manager.send_to_admin(tenant_id, evt_payload)

    try:
        from services.redis_client import get_async_redis_client
        import json as _json
        rc = get_async_redis_client()
        if rc:
            evt_payload["tenant_id"] = tenant_id
            await rc.publish(f"live_events:{tenant_id}", _json.dumps(evt_payload))
    except Exception as redis_err:
        logger.warning("internal_notify_redis_pub_failed: %s", redis_err)

    return JSONResponse({"success": True})


@router.post("/auth/whatsapp/save")
async def save_whatsapp_credentials(request: Request):
    """Manually save WhatsApp credentials (encrypted at rest, per tenant)."""
    from services.token_crypto import encrypt_secret

    tenant_id = await get_tenant_from_request(request)
    data = await request.json()

    token = (data.get("whatsapp_access_token") or "").strip()
    phone_id = (data.get("whatsapp_phone_number_id") or "").strip()
    waba_id = (data.get("whatsapp_business_account_id") or "").strip()
    display_phone = (data.get("display_phone_number") or "").strip() or None

    # Ignore masked UI placeholders — do not overwrite a real token with dots
    if token.startswith("•"):
        return JSONResponse({
            "success": False,
            "error": "Token looks masked. Paste a full Meta access token to update credentials.",
        })

    if not token or not phone_id or not waba_id:
        return JSONResponse({"success": False, "error": "Missing required fields"})

    enc_token = encrypt_secret(token)

    pool = await get_pool()
    try:
        async with pool.acquire() as conn:
            await conn.execute("""
                INSERT INTO whatsapp_credentials
                    (tenant_id, whatsapp_access_token, whatsapp_phone_number_id, whatsapp_business_account_id, display_phone_number, is_active)
                VALUES ($1, $2, $3, $4, $5, TRUE)
                ON CONFLICT (tenant_id) DO UPDATE SET
                    whatsapp_access_token = EXCLUDED.whatsapp_access_token,
                    whatsapp_phone_number_id = EXCLUDED.whatsapp_phone_number_id,
                    whatsapp_business_account_id = EXCLUDED.whatsapp_business_account_id,
                    display_phone_number = COALESCE(EXCLUDED.display_phone_number, whatsapp_credentials.display_phone_number),
                    is_active = TRUE,
                    updated_at = CURRENT_TIMESTAMP
            """, tenant_id, enc_token, phone_id, waba_id, display_phone)
            # One Meta phone_number_id → one active tenant
            await conn.execute("""
                UPDATE whatsapp_credentials
                SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
                WHERE whatsapp_phone_number_id = $1
                  AND tenant_id <> $2
            """, phone_id, tenant_id)
            try:
                await conn.execute("""
                    UPDATE tenants
                    SET connected_to_whatsapp = TRUE, updated_at = CURRENT_TIMESTAMP
                    WHERE tenant_id = $1
                """, tenant_id)
            except Exception:
                pass

            # Unlock WhatsApp channel in bot_config (credentials alone used to
            # leave enabled_channels=['website'] and block sends).
            try:
                await conn.execute("""
                    UPDATE bot_config
                    SET enabled_channels = (
                            SELECT ARRAY(
                                SELECT DISTINCT ch
                                FROM unnest(
                                    COALESCE(enabled_channels, ARRAY['website']::TEXT[])
                                    || ARRAY['whatsapp']::TEXT[]
                                ) AS ch
                            )
                        ),
                        updated_at = CURRENT_TIMESTAMP
                    WHERE tenant_id = $1
                """, tenant_id)
            except Exception as ch_err:
                logger.warning("enable_whatsapp_channel_failed tenant=%s: %s", tenant_id, ch_err)

            try:
                from services.redis_client import get_redis_client
                rc = get_redis_client()
                if rc:
                    rc.delete(f"bot_config:{tenant_id}")
            except Exception:
                pass

        return JSONResponse({"success": True})
    except Exception as e:
        logger.error(f"Error saving WhatsApp credentials: {e}")
        return JSONResponse({"success": False, "error": str(e)})

@router.post("/auth/whatsapp/callback")
async def whatsapp_oauth_callback(request: Request):
    """Handle the OAuth code exchange from Meta Embedded Signup."""
    data = await request.json()
    code = data.get("code")
    tenant_id = data.get("tenantId")  # frontend sends tenantId in camelCase
    current_url = data.get("currentUrl")  # frontend sends current page URL

    if not code or not tenant_id:
        return JSONResponse({"success": False, "error": "Missing code or tenant_id"})

    app_id = os.getenv("META_APP_ID") or os.getenv("NEXT_PUBLIC_META_APP_ID")
    app_secret = os.getenv("META_APP_SECRET")


    if not app_id or not app_secret:
        return JSONResponse({"success": False, "error": "Server misconfiguration: Meta App credentials missing"})

    async with httpx.AsyncClient() as client:
        try:
            # 1. Exchange code for short-lived token
            token_resp = await client.get(
                "https://graph.facebook.com/v19.0/oauth/access_token",
                params={
                    "client_id": app_id,
                    "client_secret": app_secret,
                    "code": code
                }
            )
            token_data = token_resp.json()
            logger.info(f"[WhatsApp OAuth] Token exchange response: {token_data}")
            if "error" in token_data:
                return JSONResponse({"success": False, "error": token_data["error"].get("message", "Token exchange failed")})
                
            short_lived_token = token_data["access_token"]
            
            # 2. Get long-lived token
            long_lived_resp = await client.get(
                "https://graph.facebook.com/v19.0/oauth/access_token",
                params={
                    "grant_type": "fb_exchange_token",
                    "client_id": app_id,
                    "client_secret": app_secret,
                    "fb_exchange_token": short_lived_token
                }
            )
            long_lived_data = long_lived_resp.json()
            access_token = long_lived_data.get("access_token", short_lived_token)
            
            # 3 & 4. Read WABA ID and Phone Number ID from env (skip dynamic Graph API detection)
            waba_id = os.getenv("META_WABA_ID")
            phone_id = os.getenv("META_PHONE_NUMBER_ID")
            display_phone = "+1 555-953-9041"

            if not waba_id or not phone_id:
                return JSONResponse({
                    "success": False,
                    "error": "META_WABA_ID or META_PHONE_NUMBER_ID not configured in env"
                })
            
            # 5. Save encrypted token — one phone_number_id → one active tenant
            from services.token_crypto import encrypt_secret
            enc_token = encrypt_secret(access_token)

            pool = await get_pool()
            async with pool.acquire() as conn:
                await conn.execute("""
                    INSERT INTO whatsapp_credentials
                        (tenant_id, whatsapp_access_token, whatsapp_phone_number_id, whatsapp_business_account_id, display_phone_number, is_active)
                    VALUES ($1, $2, $3, $4, $5, TRUE)
                    ON CONFLICT (tenant_id) DO UPDATE SET
                        whatsapp_access_token = EXCLUDED.whatsapp_access_token,
                        whatsapp_phone_number_id = EXCLUDED.whatsapp_phone_number_id,
                        whatsapp_business_account_id = EXCLUDED.whatsapp_business_account_id,
                        display_phone_number = EXCLUDED.display_phone_number,
                        is_active = TRUE,
                        updated_at = CURRENT_TIMESTAMP
                """, tenant_id, enc_token, phone_id, waba_id, display_phone)
                await conn.execute("""
                    UPDATE whatsapp_credentials
                    SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
                    WHERE whatsapp_phone_number_id = $1
                      AND tenant_id <> $2
                """, phone_id, tenant_id)
                
            return JSONResponse({
                "success": True, 
                "wabaId": waba_id, 
                "phoneId": phone_id,
                "displayPhone": display_phone
            })
            
        except Exception as e:
            logger.error(f"OAuth callback error: {e}")
            return JSONResponse({"success": False, "error": str(e)})

