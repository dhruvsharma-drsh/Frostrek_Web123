import json
import asyncio
import httpx
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Header, Request, BackgroundTasks
from fastapi.responses import JSONResponse, PlainTextResponse
from logger_config import logger
from config import settings
from tools.whatsapp_tool import (
    send_whatsapp_message,
    get_tenant_by_phone_number_id,
    create_session_bridge,
    extract_whatsapp_payload,
    validate_whatsapp_phone,
    is_whatsapp_connected,
    log_whatsapp_message,
)

router = APIRouter()


@router.get("/whatsapp/webhook")
async def whatsapp_verify(request: Request):
    params = dict(request.query_params)
    mode = params.get("hub.mode")
    token = params.get("hub.verify_token")
    challenge = params.get("hub.challenge")

    if mode == "subscribe" and token == settings.WHATSAPP_VERIFY_TOKEN:
        logger.info("whatsapp_webhook_verified")
        return PlainTextResponse(challenge)

    logger.warning("whatsapp_webhook_verify_failed token=%s", token)
    raise HTTPException(status_code=403, detail="Verification failed")


@router.post("/whatsapp/webhook")
async def whatsapp_webhook(request: Request, background_tasks: BackgroundTasks):
    """
    Receives all incoming WhatsApp messages from Meta.
    Resolves tenant via phone_number_id → DB lookup.
    Routes message through Frosty's full LangGraph pipeline.
    """
    try:
        payload = await request.json()

        try:
            entry = payload.get("entry", [])[0]
            changes = entry.get("changes", [])[0]
            value = changes.get("value", {})
            if "statuses" in value:
                status = value["statuses"][0]
                if status.get("status") == "failed":
                    logger.error(
                        "META DELIVERY FAILED: %s", status.get("errors", status)
                    )
        except Exception:
            pass

    except Exception:
        return JSONResponse({"status": "invalid_payload"})

    msg_data = extract_whatsapp_payload(payload)
    if not msg_data:
        return JSONResponse({"status": "ignored"})

    from services.whatsapp_session import (
        normalize_phone,
        canonical_wa_session_id,
        is_bot_paused,
    )

    from_number = normalize_phone(msg_data["from_number"])
    message_text = msg_data["message_text"]
    display_name = msg_data["display_name"]
    phone_number_id = msg_data["phone_number_id"]
    msg_type = msg_data.get("msg_type") or "text"

    if not from_number:
        return JSONResponse({"status": "empty"})

    tenant_info = get_tenant_by_phone_number_id(phone_number_id)
    if not tenant_info:
        logger.warning(
            "whatsapp_unknown_phone_number_id=%s no tenant found", phone_number_id
        )
        return JSONResponse({"status": "tenant_not_found"})

    tenant_id = tenant_info["tenant_id"]

    await asyncio.to_thread(
        log_whatsapp_message,
        tenant_id,
        from_number,
        phone_number_id,
        "inbound",
        msg_data.get("message_id"),
        message_text or f"[{msg_type}]",
        "received",
        "user",
    )

    try:
        from services.bot_config import get_bot_config
        from utils.channels import is_channel_enabled
        bot_config = await get_bot_config(tenant_id)
        if not is_channel_enabled(bot_config, "whatsapp"):
            logger.info("whatsapp_webhook_ignored tenant=%s channel_not_enabled", tenant_id)
            return JSONResponse({"status": "ignored_channel_logged"})
    except Exception as e:
        logger.warning("whatsapp_webhook_channel_check_failed tenant=%s err=%s", tenant_id, e)

    if not (message_text or "").strip():
        return JSONResponse({"status": "empty_logged"})

    wa_session_id = canonical_wa_session_id(tenant_id, from_number)

    # Hydrate website → WhatsApp context bridge (summary / recent turns / profile).
    try:
        from tools.whatsapp_tool import ensure_wa_context_from_bridge

        await asyncio.to_thread(
            ensure_wa_context_from_bridge,
            tenant_id,
            wa_session_id,
            from_number,
        )
    except Exception as bridge_err:
        logger.warning(
            "whatsapp_bridge_hydrate_failed tenant=%s session=%s: %s",
            tenant_id,
            wa_session_id,
            bridge_err,
        )

    try:
        from services.conversation_meter import register_conversation
        meter = await register_conversation(
            tenant_id=tenant_id,
            session_id=wa_session_id,
            channel="whatsapp",
        )
        if not meter.get("allowed"):
            logger.info("whatsapp_meter_blocked tenant=%s reason=%s", tenant_id, meter.get("reason"))
            return JSONResponse({"status": "blocked", "reason": meter.get("reason")})
    except Exception as meter_err:
        logger.warning("whatsapp_meter_failed tenant=%s err=%s", tenant_id, meter_err)

    logger.info(
        "whatsapp_incoming tenant=%s from=%s name=%s type=%s msg=%s",
        tenant_id,
        from_number,
        display_name,
        msg_type,
        repr(message_text[:80]),
    )

    async def _notify_dashboard(role: str, content: str, created_at: str | None = None):
        try:
            backend = (settings.BACKEND_URL or "http://127.0.0.1:8000").rstrip("/")
            async with httpx.AsyncClient(timeout=5.0) as client:
                await client.post(
                    f"{backend}/tenant/whatsapp/internal/notify-message",
                    headers={"X-Tenant-Id": tenant_id},
                    json={
                        "session_id": from_number,
                        "message": {
                            "role": role,
                            "content": content,
                            "created_at": created_at
                            or datetime.now(timezone.utc).isoformat(),
                        },
                    },
                )
        except Exception as notify_err:
            logger.warning(
                "whatsapp_dashboard_notify_failed tenant=%s: %s",
                tenant_id,
                notify_err,
            )

    background_tasks.add_task(
        _notify_dashboard, "user", message_text
    )

    if is_bot_paused(tenant_id, from_number):
        logger.info(
            "whatsapp_human_mode skip_ai tenant=%s from=%s session=%s",
            tenant_id,
            from_number,
            wa_session_id,
        )
        # Still persist for Conversations / handoff UI (whatsapp_log already written).
        try:
            from session_store import _save_message_sync

            await asyncio.to_thread(
                _save_message_sync,
                wa_session_id,
                "user",
                message_text,
                None,
                tenant_id,
                {"channel": "whatsapp", "sender": "user"},
            )
        except Exception as save_err:
            logger.warning("whatsapp_human_mode_save_failed: %s", save_err)
        return JSONResponse({"status": "received", "mode": "human"})

    async def _handle_and_reply():
        try:
            from main import chat_router
            from services.lead_service import trigger_smart_lead_capture
            from services.whatsapp_session import is_bot_paused as _paused

            if _paused(tenant_id, from_number):
                logger.info(
                    "whatsapp_human_mode skip_ai_pre_llm tenant=%s from=%s",
                    tenant_id,
                    from_number,
                )
                return

            client: httpx.AsyncClient = request.app.state.http_client
            try:
                resp = await client.get(
                    f"{settings.NEXT_PUBLIC_API_URL}/tenant/bot-config-by-id",
                    params={"tenant_id": tenant_id},
                )
                tenant_config = resp.json()
            except Exception:
                tenant_config = {"tenant_id": tenant_id, "calendar_connected": False}

            cal_connected = tenant_config.get("calendar_connected", False)

            response_json = await chat_router(
                session_id=wa_session_id,
                state={
                    "tenant_id": tenant_id,
                    "calendar_connected": cal_connected,
                    "session": {"session_id": wa_session_id},
                    "input": {"raw_message": message_text},
                    "channel": "whatsapp",
                    "wa_from_number": from_number,
                    "wa_display_name": display_name,
                },
                user_message=message_text,
                tenant_id=tenant_id,
                channel="whatsapp",
            )

            api_response = json.loads(response_json)
            reply_text = api_response.get("reply", "")

            if reply_text:
                from tools.whatsapp_tool import is_within_24hr_window

                if _paused(tenant_id, from_number):
                    logger.info(
                        "whatsapp_human_mode skip_send tenant=%s from=%s",
                        tenant_id,
                        from_number,
                    )
                    return

                within_window = is_within_24hr_window(tenant_id, from_number)

                result = await send_whatsapp_message(
                    recipient_phone=from_number,
                    message_body=reply_text if within_window else reply_text[:1000],
                    tenant_id=tenant_id,
                    use_template=not within_window,
                )
                if result.get("success"):
                    logger.info(
                        "whatsapp_reply_sent tenant=%s to=%s", tenant_id, from_number
                    )
                    try:
                        await _notify_dashboard(
                            "assistant",
                            reply_text,
                            datetime.now(timezone.utc).isoformat(),
                        )
                    except Exception:
                        pass
                else:
                    logger.error(
                        "whatsapp_reply_failed tenant=%s to=%s err=%s",
                        tenant_id,
                        from_number,
                        result.get("error"),
                    )

            await trigger_smart_lead_capture(
                wa_session_id,
                message_text,
                tenant_id=tenant_id,
            )
            background_tasks.add_task(trigger_smart_lead_capture, wa_session_id, message_text, tenant_id=tenant_id)

        except Exception as e:
            logger.error(
                "whatsapp_handler_failed tenant=%s from=%s: %s",
                tenant_id,
                from_number,
                e,
                exc_info=True,
            )
            try:
                from services.whatsapp_session import is_bot_paused as _paused
                if _paused(tenant_id, from_number):
                    return
                await send_whatsapp_message(
                    recipient_phone=from_number,
                    message_body=(
                        "Sorry, I ran into an issue. Please try again in a moment."
                    ),
                    tenant_id=tenant_id,
                    use_template=False,
                )
            except Exception:
                pass

    background_tasks.add_task(_handle_and_reply)
    return JSONResponse({"status": "received"})


@router.post("/whatsapp/handoff")
async def whatsapp_handoff(request: Request, x_api_key: str = Header(None)):
    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key missing")

    body = await request.json()
    website_session_id = body.get("session_id", "")
    user_phone = body.get("phone_number", "")
    message = body.get("message", "")
    tenant_id = body.get("tenant_id", "")

    if not tenant_id:
        raise HTTPException(status_code=400, detail="tenant_id required")

    if not is_whatsapp_connected(tenant_id):
        raise HTTPException(
            status_code=402,
            detail=(
                "WhatsApp not connected for this tenant. "
                "Please connect in Integrations."
            ),
        )

    is_valid, err = validate_whatsapp_phone(user_phone)
    if not is_valid:
        raise HTTPException(status_code=400, detail=err)

    if not message:
        raise HTTPException(status_code=400, detail="message required")

    from services.whatsapp_session import canonical_wa_session_id, normalize_phone

    phone_n = normalize_phone(user_phone)
    wa_session_id = canonical_wa_session_id(tenant_id, phone_n)

    create_session_bridge(
        website_session_id=website_session_id,
        wa_session_id=wa_session_id,
        tenant_id=tenant_id,
        user_phone=phone_n,
    )

    result = await send_whatsapp_message(
        recipient_phone=phone_n, message_body=message, tenant_id=tenant_id
    )

    if not result.get("success"):
        raise HTTPException(
            status_code=500, detail=f"WhatsApp send failed: {result.get('error')}"
        )

    logger.info(
        "whatsapp_handoff_success tenant=%s website=%s wa=%s phone=%s",
        tenant_id,
        website_session_id,
        wa_session_id,
        user_phone,
    )

    return JSONResponse(
        {
            "status": "success",
            "wa_session_id": wa_session_id,
            "message_id": result.get("message_id"),
        }
    )


@router.delete("/whatsapp/disconnect")
async def whatsapp_disconnect(request: Request, x_api_key: str = Header(None)):
    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key missing")

    from db_config import get_connection, release_connection

    conn = None
    cur = None

    try:
        client: httpx.AsyncClient = request.app.state.http_client
        resp = await client.get(
            f"{settings.NEXT_PUBLIC_API_URL}/tenant/bot-config",
            headers={"x-api-key": x_api_key},
        )
        resp.raise_for_status()
        tenant_data = resp.json()
        tenant_id = tenant_data.get("tenant_id")

        if not tenant_id:
            raise HTTPException(status_code=400, detail="Could not resolve tenant")

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE tenants
            SET connected_to_whatsapp = FALSE,
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )
        conn.commit()

        logger.info("whatsapp_disconnected tenant=%s", tenant_id)
        return JSONResponse({"status": "disconnected"})

    except HTTPException:
        raise
    except Exception as e:
        logger.error("whatsapp_disconnect_failed: %s", e)
        raise HTTPException(status_code=500, detail="Disconnect failed")
    finally:
        if cur:
            try:
                cur.close()
            except:
                pass
        if conn:
            release_connection(conn)
