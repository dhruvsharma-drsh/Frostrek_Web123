import json
import base64
import asyncio
import time as _time
from datetime import datetime
import httpx
from fastapi import APIRouter, HTTPException, Header, Request, BackgroundTasks
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from logger_config import logger
from credit_engine import check_credits, atomic_deduct
from utils.channels import is_channel_enabled
from routes.helpers import (
    _resolve_bot_id,
    _extract_tokens_used,
    _json_safe,
    _parse_chat_request,
    _log_conversation_bg,
    process_voice_reply_streaming,
)

router = APIRouter()


async def get_feature_gate(tenant_id: str, rc) -> bool:
    key = f"feature_gate:{tenant_id}"
    if rc:
        try:
            cached = await asyncio.to_thread(rc.get, key)
            if cached is not None:
                return json.loads(cached)
        except Exception:
            pass

    from db_config import get_pool
    pool = await get_pool()
    row = await pool.fetchrow(
        "SELECT is_enabled FROM tenant_features WHERE tenant_id = $1 AND feature = 'website_bot'",
        tenant_id,
    )
    result = bool(row["is_enabled"]) if row else True
    
    if rc:
        try:
            await asyncio.to_thread(rc.setex, key, 120, json.dumps(result))
        except Exception:
            pass
    return result


async def get_human_takeover(tenant_id: str, session_id: str, rc) -> bool:
    """Return True when this session is currently in human handoff mode.

    Prefer ``ht_mode`` when present so a successful release (ht_mode=ai) wins even
    if a stale ``human_mode`` key was not deleted.
    """
    if rc:
        key = f"ht_mode:{tenant_id}:{session_id}"
        try:
            cached = await asyncio.to_thread(rc.get, key)
            if cached is not None:
                return (
                    cached.decode("utf-8") == "human"
                    if isinstance(cached, bytes)
                    else str(cached) == "human"
                )
        except Exception:
            pass

        try:
            live_flag = await asyncio.to_thread(rc.get, f"human_mode:{tenant_id}:{session_id}")
            if live_flag and (
                live_flag.decode("utf-8") == "true"
                if isinstance(live_flag, bytes)
                else str(live_flag) == "true"
            ):
                return True
        except Exception:
            pass

    from db_config import get_pool
    pool = await get_pool()
    row = await pool.fetchrow(
        "SELECT mode FROM chat_sessions WHERE session_id = $1 AND tenant_id = $2",
        session_id, tenant_id
    )
    result = (str(row["mode"]).lower() == "human") if row else False

    if rc:
        try:
            key = f"ht_mode:{tenant_id}:{session_id}"
            await asyncio.to_thread(rc.setex, key, 3600, "human" if result else "ai")
        except Exception:
            pass
    return result


@router.get("/tenant/bot-config")
async def tenant_bot_config_passthrough(request: Request, x_api_key: str = Header(None)):
    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")

    import json as _json
    rc = getattr(request.app.state, "redis_client", None)
    cache_key = f"bot_config:{x_api_key}"

    if rc:
        try:
            cached = await asyncio.to_thread(rc.get, cache_key)
            if cached:
                return JSONResponse(status_code=200, content=_json.loads(cached))
        except Exception:
            pass

    try:
        pool = getattr(request.app.state, "async_db_pool", None)
        if pool:
            async with pool.acquire() as conn:
                tenant_id = await conn.fetchval(
                    "SELECT tenant_id FROM tenants WHERE api_key = $1", x_api_key
                )
            if not tenant_id:
                raise HTTPException(status_code=401, detail="Invalid API Key")
            from services.bot_config import get_bot_config
            tenant_data = await get_bot_config(tenant_id)
            tenant_data["tenant_id"] = tenant_id
            if rc:
                try:
                    await asyncio.to_thread(
                        rc.setex, cache_key, 300, _json.dumps(tenant_data)
                    )
                except Exception:
                    pass
            return JSONResponse(status_code=200, content=tenant_data)
    except HTTPException:
        raise
    except Exception as local_err:
        logger.warning("local bot-config lookup failed, trying backend proxy: %s", local_err)

    client: httpx.AsyncClient = request.app.state.http_client
    try:
        from config import settings
        resp = await client.get("/tenant/bot-config", headers={"x-api-key": x_api_key})
        content_type = str(resp.headers.get("content-type") or "").lower()
        if "application/json" in content_type:
            try:
                payload = resp.json()
            except Exception:
                payload = {"detail": resp.text}
            if resp.status_code == 200 and rc and isinstance(payload, dict):
                try:
                    await asyncio.to_thread(
                        rc.setex, cache_key, 300, _json.dumps(payload)
                    )
                except Exception:
                    pass
            return JSONResponse(status_code=resp.status_code, content=payload)
        return JSONResponse(status_code=resp.status_code, content={"detail": resp.text})
    except httpx.RequestError as e:
        raise HTTPException(status_code=503, detail=f"Backend service unavailable: {e}")


@router.post("/chat")
async def chat_endpoint(
    request: Request, background_tasks: BackgroundTasks, x_api_key: str = Header(None)
):
    _t0 = _time.time()
    try:
        payload = await _parse_chat_request(request)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=_json_safe(exc.errors())) from exc

    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")

    rc = getattr(request.app.state, "redis_client", None)
    client: httpx.AsyncClient = request.app.state.http_client
    tenant_id = "default"
    user_message = ""
    bot_id = _resolve_bot_id(getattr(payload, "channel", "website"))

    try:
        import json as _json
        cache_key = f"bot_config:{x_api_key}"
        tenant_data = None

        if rc:
            try:
                _cached = await asyncio.to_thread(rc.get, cache_key)
                if _cached:
                    tenant_data = _json.loads(_cached)
            except Exception:
                pass

        if not tenant_data:
            pool = getattr(request.app.state, "async_db_pool", None)
            if pool:
                async with pool.acquire() as conn:
                    tenant_id = await conn.fetchval(
                        "SELECT tenant_id FROM tenants WHERE api_key = $1", x_api_key
                    )
                    if not tenant_id:
                        raise HTTPException(status_code=401, detail="Invalid API Key")
                    from services.bot_config import get_bot_config
                    tenant_data = await get_bot_config(tenant_id)
                    tenant_data["tenant_id"] = tenant_id
            else:
                resp = await client.get("/tenant/bot-config", headers={"x-api-key": x_api_key})
                resp.raise_for_status()
                tenant_data = resp.json()

            if rc and tenant_data:
                try:
                    await asyncio.to_thread(rc.setex, cache_key, 300, _json.dumps(tenant_data))
                except Exception:
                    pass

    except httpx.HTTPStatusError as e:
        if e.response.status_code in (401, 403, 404):
            raise HTTPException(status_code=e.response.status_code, detail="Invalid API Key or Tenant")
        raise HTTPException(status_code=500, detail=f"Backend configuration error: {e}")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Backend config error")

    try:
        from main import chat_router

        user_message = payload.message or ""
        if not user_message and payload.messages:
            user_message = payload.messages[-1].get("content", "")

        tenant_id = tenant_data.get("tenant_id", "default")

        try:
            from services.conversation_meter import check_subscription_allows_chat, register_conversation
            sub_check = await check_subscription_allows_chat(tenant_id)
            if not sub_check.get("allowed"):
                return JSONResponse(
                    status_code=402,
                    content={
                        "error": "subscription_required",
                        "reason": sub_check.get("reason"),
                        "message": "Active subscription required. Please visit billing.",
                        "billing_url": "/dashboard/billing",
                    },
                )
            if user_message and user_message.strip():
                meter = await register_conversation(
                    tenant_id=tenant_id,
                    session_id=payload.session_id,
                    channel=payload.channel or bot_id,
                )
                if not meter.get("allowed"):
                    return JSONResponse(
                        status_code=402,
                        content={
                            "error": "conversation_blocked",
                            "reason": meter.get("reason"),
                            "message": "Unable to start a new conversation. Check billing.",
                            "billing_url": "/dashboard/billing",
                        },
                    )
        except Exception as billing_guard_err:
            logger.warning("subscription precheck failed tenant=%s bot=%s err=%s", tenant_id, bot_id, billing_guard_err)

        if not is_channel_enabled(tenant_data, payload.channel):
            raise HTTPException(
                status_code=403,
                detail={"error": "channel_not_enabled", "channel": payload.channel}
            )

        visitor_id = payload.session_id
        if "--" not in visitor_id:
            _sess_cache_key = f"sess_fmt:{visitor_id}"
            _sess_cached = None
            if rc:
                try:
                    _sess_cached = await asyncio.to_thread(rc.get, _sess_cache_key)
                except Exception:
                    pass

            if _sess_cached == "legacy":
                pass
            elif _sess_cached == "new":
                payload.session_id = f"{tenant_id}--{payload.channel}--{visitor_id}"
            else:
                _pool = getattr(request.app.state, "async_db_pool", None)
                if _pool is None:
                    from db_config import get_pool as _get_pool
                    _pool = await _get_pool()
                _legacy = await _pool.fetchval("SELECT 1 FROM chat_sessions WHERE session_id = $1", visitor_id)
                if not _legacy:
                    payload.session_id = f"{tenant_id}--{payload.channel}--{visitor_id}"
                if rc:
                    try:
                        _ttl = 86400 if _legacy else 300
                        await asyncio.to_thread(
                            rc.setex, _sess_cache_key, _ttl,
                            "legacy" if _legacy else "new"
                        )
                    except Exception:
                        pass

        timestamp = datetime.utcnow().isoformat() + "Z"
        if rc:
            try:
                _pub_data = json.dumps({
                    "type": "user_message",
                    "session_id": payload.session_id,
                    "tenant_id": tenant_id,
                    "message": user_message,
                    "timestamp": timestamp,
                })
                def _on_pub_done(t):
                    if t.done() and not t.cancelled():
                        exc = t.exception()
                        if exc:
                            logger.warning("[PUB/chat] publish failed: %s", exc)
                _pt = asyncio.create_task(asyncio.to_thread(rc.publish, f"live_events:{tenant_id}", _pub_data))
                _pt.add_done_callback(_on_pub_done)
            except Exception as e:
                logger.debug("[PUB/chat] error: %s", e)

        try:
            _feat_enabled, is_human = await asyncio.gather(
                get_feature_gate(tenant_id, rc),
                get_human_takeover(tenant_id, payload.session_id, rc),
                return_exceptions=True,
            )
        except Exception:
            _feat_enabled, is_human = True, False

        if _feat_enabled is False:
            return {"response": "This chatbot is currently disabled by the administrator.", "session_id": payload.session_id}

        if is_human is True:
            from session_store import _save_message_sync
            if user_message:
                try:
                    await asyncio.to_thread(
                        _save_message_sync,
                        payload.session_id,
                        "user",
                        user_message,
                        None,
                        tenant_id,
                    )
                except Exception as _se:
                    logger.warning("save_user_message_human_failed: %s", _se)

            if rc:
                try:
                    rc.publish(f"live_events:{tenant_id}", json.dumps({
                        "type": "human_mode_active",
                        "session_id": payload.session_id,
                        "tenant_id": tenant_id,
                        "timestamp": timestamp,
                    }))
                    rc.publish(f"live_events:{tenant_id}", json.dumps({
                        "type": "new_message",
                        "session_id": payload.session_id,
                        "tenant_id": tenant_id,
                        "message": {
                            "session_id": payload.session_id,
                            "role": "user",
                            "content": user_message,
                            "created_at": timestamp
                        }
                    }))
                except Exception:
                    pass
            return {"response": "", "session_id": payload.session_id, "human_takeover": True}

        cal_connected = tenant_data.get("calendar_connected", False)
        logger.info("[/chat] pre-router elapsed=%.3fs", _time.time() - _t0)

        json_str_response = await chat_router(
            session_id=payload.session_id,
            state={
                "tenant_id": tenant_id,
                "calendar_connected": cal_connected,
                "session": {"session_id": payload.session_id},
                "bot_config": tenant_data,
                "external_billing": True,
            },
            user_message=user_message,
            tenant_id=tenant_id,
            channel=payload.channel,
        )

        api_response = json.loads(json_str_response)
        response_content = api_response.get("reply", "I'm sorry, I couldn't process that request.")

        model_id = str(tenant_data.get("active_model") or "")
        # Token credit burn retired — subscription conversation metering handles billing.

        if rc:
            try:
                bot_payload = {
                    "type": "bot_reply",
                    "session_id": payload.session_id,
                    "tenant_id": tenant_id,
                    "message": response_content,
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
                rc.publish(f"live_events:{tenant_id}", json.dumps(bot_payload))
            except Exception as e:
                print(f"[PUB] Error: {e}")

    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"Graph execution error: {e}")
        raise HTTPException(status_code=500, detail="AI execution failed")

    background_tasks.add_task(
        _log_conversation_bg, client, payload.session_id, x_api_key
    )

    response_payload = {
        "response": response_content,
        "session_id": payload.session_id,
        "usage": {
            "tokens_used": int(tokens_used or 0),
            "model": str(tenant_data.get("active_model") or ""),
        },
    }

    if bool(getattr(request.state, "want_voice_reply", False)) and response_content:
        try:
            voice_result = await process_voice_reply_streaming(response_content)
            if voice_result["first_audio"]:
                all_audio = voice_result["first_audio"]
                for chunk in voice_result["remaining_audios"]:
                    all_audio += chunk
                response_payload["audio_base64"] = base64.b64encode(all_audio).decode("ascii")
                response_payload["audio_mime_type"] = "audio/mpeg"
                response_payload["audio_text"] = voice_result["spoken_text"]
        except Exception as tts_err:
            print(f"[VOICE] TTS failed: {tts_err}")

    return response_payload


@router.get("/chat/messages")
async def get_chat_messages(request: Request, session_id: str, x_api_key: str = Header(None)):
    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")
    if not session_id:
        return JSONResponse({"messages": [], "mode": "ai"})

    tenant_id = "default"
    pool = getattr(request.app.state, "async_db_pool", None)

    try:
        if pool:
            async with pool.acquire() as conn:
                tenant_id = await conn.fetchval(
                    "SELECT tenant_id FROM tenants WHERE api_key = $1", x_api_key
                )
                if not tenant_id:
                    raise HTTPException(status_code=401, detail="Invalid API Key")

                rows = await conn.fetch(
                    """
                    SELECT role, content, created_at
                    FROM conversation_memory
                    WHERE session_id = $1 AND tenant_id = $2
                    ORDER BY id ASC
                    """,
                    session_id, tenant_id
                )
                msgs = [
                    {
                        "role": r["role"],
                        "content": r["content"],
                        "created_at": r["created_at"].isoformat() if hasattr(r["created_at"], "isoformat") else str(r["created_at"])
                    }
                    for r in rows
                ]

                # Authoritative session mode so widgets can leave human handoff
                # even if the WS "AI is now active" notice was missed.
                mode_row = await conn.fetchval(
                    """
                    SELECT mode FROM chat_sessions
                    WHERE session_id = $1 AND tenant_id = $2
                    LIMIT 1
                    """,
                    session_id, tenant_id,
                )
                mode = "ai"
                if mode_row is not None:
                    # Trust DB when a session row exists — prevents sticky Live
                    # Support after release if Redis human_mode was not deleted.
                    mode = "human" if str(mode_row).strip().lower() == "human" else "ai"
                else:
                    # No DB row yet — Redis covers the brief claim race.
                    rc = getattr(request.app.state, "redis_client", None)
                    if rc:
                        try:
                            ht = await asyncio.to_thread(
                                rc.get, f"ht_mode:{tenant_id}:{session_id}"
                            )
                            if ht is not None:
                                ht_val = (
                                    ht.decode("utf-8")
                                    if isinstance(ht, bytes)
                                    else str(ht)
                                )
                                mode = "human" if ht_val == "human" else "ai"
                            else:
                                live_flag = await asyncio.to_thread(
                                    rc.get, f"human_mode:{tenant_id}:{session_id}"
                                )
                                if live_flag and (
                                    live_flag.decode("utf-8") == "true"
                                    if isinstance(live_flag, bytes)
                                    else str(live_flag) == "true"
                                ):
                                    mode = "human"
                        except Exception:
                            pass

                return JSONResponse({"messages": msgs, "mode": mode})
        else:
            from session_store import get_session_history
            turns = get_session_history(session_id, tenant_id=tenant_id)
            return JSONResponse({"messages": turns, "mode": "ai"})
    except HTTPException:
        raise
    except Exception as e:
        logger.error("get_chat_messages_failed session=%s err=%s", session_id, e)
        return JSONResponse({"messages": [], "mode": "ai"})


@router.post("/chat/handoff-message")
async def post_handoff_message(request: Request, x_api_key: str = Header(None)):
    """HTTP backup for visitor → admin messages during website human handoff.

    Widgets should still try WebSocket first; this endpoint guarantees the
    message is persisted and pushed to the admin dashboard even when the
    /bot-api WebSocket proxy drops client→server frames.
    """
    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")

    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    text = str(body.get("message") or body.get("text") or "").strip()
    session_id = str(body.get("session_id") or "").strip()
    if not text or not session_id:
        raise HTTPException(status_code=422, detail="message and session_id required")

    # Resolve tenant from API key
    tenant_id = "default"
    pool = getattr(request.app.state, "async_db_pool", None)
    try:
        if pool:
            async with pool.acquire() as conn:
                row = await conn.fetchval(
                    "SELECT tenant_id FROM tenants WHERE api_key = $1", x_api_key
                )
                if not row:
                    raise HTTPException(status_code=401, detail="Invalid API Key")
                tenant_id = str(row)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("handoff_message_tenant_lookup_failed: %s", e)
        raise HTTPException(status_code=500, detail="Tenant lookup failed")

    if "--" not in session_id:
        session_id = f"{tenant_id}--website--{session_id}"

    # Persist locally (same DB conversation_memory as stream path)
    try:
        from session_store import _save_message_sync

        await asyncio.to_thread(
            _save_message_sync, session_id, "user", text, None, tenant_id
        )
    except Exception as e:
        logger.warning("handoff_message_save_failed: %s", e)

    # Notify backend admins (WS + Redis)
    try:
        from config import settings

        backend = (settings.BACKEND_URL or "http://127.0.0.1:8000").rstrip("/")
        secret = getattr(settings, "HANDOFF_ENQUEUE_SECRET", "") or ""
        client: httpx.AsyncClient = request.app.state.http_client
        await client.post(
            f"{backend}/admin/handoff/visitor-message",
            json={
                "tenant_id": tenant_id,
                "session_id": session_id,
                "text": text,
                "channel": "web",
            },
            headers={"X-Handoff-Secret": secret},
            timeout=8.0,
        )
    except Exception as e:
        logger.warning("handoff_message_backend_notify_failed: %s", e)
        # Still publish on langgraph Redis so any SSE listeners get it
        rc = getattr(request.app.state, "redis_client", None)
        if rc:
            try:
                evt = {
                    "type": "new_message",
                    "session_id": session_id,
                    "tenant_id": tenant_id,
                    "message": {
                        "session_id": session_id,
                        "role": "user",
                        "content": text,
                        "created_at": datetime.utcnow().isoformat() + "Z",
                    },
                }
                await asyncio.to_thread(
                    rc.publish, f"live_events:{tenant_id}", json.dumps(evt)
                )
            except Exception:
                pass

    return JSONResponse({"ok": True, "session_id": session_id, "mode": "human"})

