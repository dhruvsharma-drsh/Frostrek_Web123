import json
import asyncio
import time as _time
from datetime import datetime
import httpx
from fastapi import APIRouter, HTTPException, Header, Request, BackgroundTasks
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from logger_config import logger
from utils.channels import is_channel_enabled
from routes.helpers import (
    check_rate_limit,
    _parse_chat_request,
    _extract_client_ip,
    _lookup_location,
    _log_conversation_bg,
    _json_safe,
)
from routes.chat import get_feature_gate, get_human_takeover

router = APIRouter()


@router.post("/chat/stream")
async def chat_stream_endpoint(
    request: Request, background_tasks: BackgroundTasks, x_api_key: str = Header(None)
):
    _t0 = _time.time()
    print(f"[T0-DEBUG] Request received at {_t0}")
    logger.info("[T0] /chat/stream request received")

    try:
        payload = await _parse_chat_request(request)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=_json_safe(exc.errors())) from exc

    if not x_api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")

    redis_client = getattr(request.app.state, "redis_client", None)

    # Scale: 100 concurrent users/tenant ≈ a few msg/s when active.
    # Per-tenant ceiling (default 1200/min) + per-session anti-abuse (40/min).
    import os as _os
    tenant_rpm = int(_os.getenv("CHAT_TENANT_RPM", "1200"))
    session_rpm = int(_os.getenv("CHAT_SESSION_RPM", "40"))

    session_key = str(getattr(payload, "session_id", None) or _extract_client_ip(request) or "anon")
    allowed, session_ok = await asyncio.gather(
        check_rate_limit(
            tenant_id=f"tenant:{x_api_key}",
            limit=tenant_rpm,
            window_seconds=60,
            redis_client=redis_client,
        ),
        check_rate_limit(
            tenant_id=f"sess:{x_api_key}:{session_key}",
            limit=session_rpm,
            window_seconds=60,
            redis_client=redis_client,
        ),
    )
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail="Tenant rate limit exceeded. Please try again shortly.",
        )
    if not session_ok:
        raise HTTPException(
            status_code=429,
            detail="Too many messages from this session. Please slow down.",
        )

    # Admission control — queue / reject when this worker is saturated.
    from services.concurrency import chat_semaphore, capacity_snapshot
    chat_sem = chat_semaphore()
    _slot_held = False
    try:
        await asyncio.wait_for(chat_sem.acquire(), timeout=float(_os.getenv("CHAT_ADMIT_TIMEOUT", "3")))
        _slot_held = True
    except asyncio.TimeoutError:
        logger.warning("[ADMIT] chat saturated: %s", capacity_snapshot())
        raise HTTPException(
            status_code=503,
            detail="Server is busy. Please retry in a moment.",
        )

    def _release_chat_slot():
        nonlocal _slot_held
        if _slot_held:
            _slot_held = False
            try:
                chat_sem.release()
            except Exception:
                pass

    def _guard_stream(agen):
        async def _wrapped():
            try:
                async for item in agen:
                    yield item
            finally:
                _release_chat_slot()
        return _wrapped()

    print(f"[T2-DEBUG] After rate limit check: {_time.time() - _t0:.3f}s")
    logger.info("[T2] After rate limit check: %.3fs", _time.time() - _t0)

    client: httpx.AsyncClient = request.app.state.http_client

    async def _fetch_tenant_data():
        import json as _json

        redis_client = getattr(request.app.state, "redis_client", None)
        cache_key = f"bot_config:{x_api_key}"
        tenant_data = None

        if redis_client:
            cached_config = await asyncio.to_thread(redis_client.get, cache_key)
            if cached_config:
                tenant_data = _json.loads(cached_config)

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
                resp = await client.get(
                    "/tenant/bot-config", headers={"x-api-key": x_api_key}
                )
                resp.raise_for_status()
                tenant_data = resp.json()

            if redis_client:
                await asyncio.to_thread(
                    redis_client.setex, cache_key, 300, _json.dumps(tenant_data)
                )
        return tenant_data

    async def _resolve_session_format(visitor_id: str, channel: str):
        if "--" in visitor_id:
            return visitor_id

        redis_client = getattr(request.app.state, "redis_client", None)
        _sess_cache_key = f"sess_fmt:{visitor_id}"
        _sess_cached = None
        if redis_client:
            try:
                _sess_cached = await asyncio.to_thread(redis_client.get, _sess_cache_key)
            except Exception:
                pass

        if _sess_cached == "legacy":
            return visitor_id
        if _sess_cached == "new":
            return None

        _pool = getattr(request.app.state, "async_db_pool", None)
        if _pool is None:
            from db_config import get_pool as _get_pool
            _pool = await _get_pool()
        _legacy = await _pool.fetchval(
            "SELECT 1 FROM chat_sessions WHERE session_id = $1", visitor_id
        )
        if redis_client:
            try:
                _ttl = 86400 if _legacy else 300
                await asyncio.to_thread(
                    redis_client.setex,
                    _sess_cache_key,
                    _ttl,
                    "legacy" if _legacy else "new",
                )
            except Exception:
                pass
        return visitor_id if _legacy else None

    # Fast tenant-id lookup (tiny Redis key) so feature-gate / human-takeover
    # checks can overlap the full bot_config fetch instead of running after it.
    _early_feat_task = None
    _early_human_task = None
    _early_gate_tid = None
    _early_human_sid = None
    _rc_early = getattr(request.app.state, "redis_client", None)
    if _rc_early:
        try:
            _fast_tid = await asyncio.to_thread(_rc_early.get, f"apikey_tenant:{x_api_key}")
            if _fast_tid:
                _early_gate_tid = (
                    _fast_tid.decode("utf-8") if isinstance(_fast_tid, bytes) else str(_fast_tid)
                )
        except Exception:
            _early_gate_tid = None

    try:
        visitor_id = payload.session_id
        _tenant_task = asyncio.create_task(_fetch_tenant_data())
        _sess_task = asyncio.create_task(_resolve_session_format(visitor_id, payload.channel))
        if _early_gate_tid:
            # Session id may still be reformatted below; human takeover uses the
            # raw visitor id only when it is already in canonical form.
            def _swallow(t):
                if t.done() and not t.cancelled():
                    t.exception()

            _early_feat_task = asyncio.create_task(get_feature_gate(_early_gate_tid, _rc_early))
            _early_feat_task.add_done_callback(_swallow)
            # Predict the canonical session id (mirrors the reformat logic below)
            # so the human-takeover lookup overlaps the config fetch.
            _early_human_sid = (
                visitor_id
                if "--" in visitor_id
                else f"{_early_gate_tid}--{payload.channel}--{visitor_id}"
            )
            _early_human_task = asyncio.create_task(
                get_human_takeover(_early_gate_tid, _early_human_sid, _rc_early)
            )
            _early_human_task.add_done_callback(_swallow)
        tenant_data, resolved_session = await asyncio.gather(_tenant_task, _sess_task)
        if resolved_session is None and "--" not in visitor_id:
            tenant_id_for_sess = tenant_data.get("tenant_id", "default")
            payload.session_id = f"{tenant_id_for_sess}--{payload.channel}--{visitor_id}"
        elif resolved_session:
            payload.session_id = resolved_session

    except httpx.HTTPStatusError as e:
        _release_chat_slot()
        if e.response.status_code in (401, 403, 404):
            raise HTTPException(
                status_code=e.response.status_code, detail="Invalid API Key"
            )
        logger.exception("chat_stream backend config HTTP error")
        raise HTTPException(status_code=500, detail=f"Backend config error: {e}")
    except HTTPException:
        _release_chat_slot()
        raise
    except Exception as e:
        _release_chat_slot()
        logger.exception("chat_stream tenant resolve failed")
        raise HTTPException(status_code=500, detail=str(e)) from e

    print(f"[T3-DEBUG] After bot_config fetch: {_time.time() - _t0:.3f}s")
    logger.info("[T3] After bot_config fetch: %.3fs", _time.time() - _t0)

    tenant_id = tenant_data.get("tenant_id", "default")

    # Persist the api_key → tenant_id mapping so future requests can start
    # gate checks in parallel with the config fetch.
    if _rc_early and tenant_id and _early_gate_tid != tenant_id:
        try:
            asyncio.create_task(
                asyncio.to_thread(
                    _rc_early.setex, f"apikey_tenant:{x_api_key}", 3600, tenant_id
                )
            )
        except Exception:
            pass

    if not is_channel_enabled(tenant_data, payload.channel):
        _release_chat_slot()
        raise HTTPException(
            status_code=403,
            detail={"error": "channel_not_enabled", "channel": payload.channel}
        )

    cal_connected = tenant_data.get("calendar_connected", False)
    user_message = payload.message or (
        payload.messages[-1].get("content", "") if payload.messages else ""
    )
    
    rc = getattr(request.app.state, "redis_client", None)
    timestamp = datetime.utcnow().isoformat() + "Z"

    if rc:
        try:
            msg_payload = {
                "type": "new_message",
                "session_id": payload.session_id,
                "tenant_id": tenant_id,
                "message": {
                    "session_id": payload.session_id,
                    "role": "user",
                    "content": user_message,
                    "created_at": timestamp
                }
            }
            def _on_pub_done(t):
                if t.done() and not t.cancelled():
                    exc = t.exception()
                    if exc:
                        logger.warning("[PUB] fire-and-forget publish failed: %s", exc)
            _pub_task = asyncio.create_task(
                asyncio.to_thread(rc.publish, f"live_events:{tenant_id}", json.dumps(msg_payload))
            )
            _pub_task.add_done_callback(_on_pub_done)
        except Exception as e:
            print(f"[PUB] Error: {e}")

    rc = getattr(request.app.state, "redis_client", None)
    try:
        # Reuse the early gate tasks (started in parallel with the config fetch)
        # when the fast tenant-id lookup matched; otherwise start them now.
        if _early_feat_task is not None and _early_gate_tid == tenant_id:
            _feat_task = _early_feat_task
        else:
            _feat_task = asyncio.create_task(get_feature_gate(tenant_id, rc))
        if (
            _early_human_task is not None
            and _early_gate_tid == tenant_id
            and payload.session_id == _early_human_sid
        ):
            _human_task = _early_human_task
        else:
            _human_task = asyncio.create_task(get_human_takeover(tenant_id, payload.session_id, rc))
        _feat_enabled, is_human = await asyncio.gather(_feat_task, _human_task)

        if not _feat_enabled:
            async def _disabled_stream():
                import json as _json
                yield f"data: {_json.dumps({'final': {'intent': 'disabled', 'reply': 'This chatbot is currently disabled by the administrator.'}})}\n\n"
            return StreamingResponse(_guard_stream(_disabled_stream()), media_type="text/event-stream")

        if is_human:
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
                    human_payload = {
                        "type": "human_mode_active",
                        "session_id": payload.session_id,
                        "tenant_id": tenant_id,
                        "timestamp": datetime.utcnow().isoformat() + "Z"
                    }
                    await asyncio.to_thread(rc.publish, f"live_events:{tenant_id}", json.dumps(human_payload))
                except Exception as e:
                    print(f"[PUB] Error: {e}")

            async def _human_stream():
                import json as _json
                yield f"data: {_json.dumps({'human_takeover': True, 'final': {'reply': ''}})}\n\n"
            return StreamingResponse(_guard_stream(_human_stream()), media_type="text/event-stream")

    except Exception as _ge:
        print(f"[GATES] Gate checks failed (allowing AI): {_ge}")

    print(f"[T5-DEBUG] After human-takeover gate: {_time.time() - _t0:.3f}s")
    logger.info("[T5] After human-takeover gate: %.3fs", _time.time() - _t0)

    # Subscription conversation meter (replaces PAYG credit precheck)
    if user_message and user_message.strip():
        try:
            from services.conversation_meter import register_conversation
            meter = await register_conversation(
                tenant_id=tenant_id,
                session_id=payload.session_id,
                channel=payload.channel or "website",
            )
            logger.info(
                "conversation_meter tenant=%s session=%s allowed=%s reason=%s new=%s",
                tenant_id,
                payload.session_id,
                meter.get("allowed"),
                meter.get("reason"),
                meter.get("is_new"),
            )
            if not meter.get("allowed"):
                _release_chat_slot()
                reason = meter.get("reason", "subscription_required")
                async def _blocked_stream():
                    import json as _json
                    msg = (
                        "Your subscription is inactive. Please visit billing to activate your plan."
                        if reason in ("no_subscription", "pending", "cancelled", "suspended", "past_due")
                        else "Conversation limit reached. Please upgrade or settle overage in billing."
                        if reason not in ("billing_unavailable", "billing_unavailable_pass")
                        else "Billing is temporarily unavailable. Please try again in a moment."
                    )
                    yield f"data: {_json.dumps({'final': {'intent': 'normal_chat', 'reply': msg, 'billing_blocked': True}})}\n\n"
                return StreamingResponse(_guard_stream(_blocked_stream()), media_type="text/event-stream")
        except Exception as meter_err:
            logger.warning("conversation_meter_failed tenant=%s err=%s", tenant_id, meter_err)

    cal_connected = tenant_data.get("calendar_connected", False)

    want_voice = bool(getattr(request.state, "want_voice_reply", False))
    client_ip = _extract_client_ip(request)

    _geo_task = asyncio.create_task(_lookup_location(client, client_ip))

    from main import chat_router_stream

    background_tasks.add_task(
        _log_conversation_bg, client, payload.session_id, x_api_key
    )

    print(f"[T6-DEBUG] Before _stream_with_publish: {_time.time() - _t0:.3f}s")
    logger.info("[T6] Before _stream_with_publish: %.3fs", _time.time() - _t0)
    logger.info("[SLO] gateway_ms=%d", int((_time.time() - _t0) * 1000))

    async def _stream_with_publish():
        _geo_future = _geo_task
        user_metadata = {"ip": client_ip} if client_ip else None
        _first_chunk = True
        gen = chat_router_stream(
            session_id=payload.session_id,
            state={
                "tenant_id": tenant_id,
                "calendar_connected": cal_connected,
                "bot_config": tenant_data,
            },
            user_message=user_message,
            tenant_id=tenant_id,
            want_voice=want_voice,
            user_metadata=user_metadata,
            channel=payload.channel,
            request_t0=_t0,
        )
        async for chunk in gen:
            if _first_chunk:
                _dequeue_time = _time.time()
                logger.info("[T7] First chunk from chat_router_stream abs=%.3fs", _dequeue_time - _t0)
                _first_chunk = False
            if chunk.startswith("data: "):
                try:
                    import json
                    parsed = json.loads(chunk[6:])
                    if "final" in parsed and "reply" in parsed["final"] and parsed["final"]["reply"]:
                        if rc:
                            bot_payload = {
                                "type": "bot_reply",
                                "session_id": payload.session_id,
                                "tenant_id": tenant_id,
                                "message": parsed["final"]["reply"],
                                "timestamp": datetime.utcnow().isoformat() + "Z"
                            }
                            botsubs = rc.publish(f"live_events:{tenant_id}", json.dumps(bot_payload))
                            print(f"[PUB] Successfully published bot_reply to live_events:{tenant_id} - Receivers: {botsubs}")
                except Exception as e:
                    print(f"[PUB] Stream intercept error: {e}")
            yield chunk

        try:
            client_location = await asyncio.wait_for(_geo_future, timeout=2.0)
        except Exception:
            client_location = {}
        if client_location and client_ip and payload.session_id:
            try:
                from session_store import update_last_message_metadata
                await asyncio.to_thread(
                    update_last_message_metadata,
                    payload.session_id,
                    {"ip": client_ip, "location": client_location},
                )
            except Exception as e:
                logger.debug("geo metadata patch failed: %s", e)

        logger.info("[T8] Stream complete (all chunks yielded): %.3fs", _time.time() - _t0)

    logger.info("[T9] Returning StreamingResponse to client: %.3fs", _time.time() - _t0)
    return StreamingResponse(
        _guard_stream(_stream_with_publish()),
        media_type="text/event-stream",
        headers={
            "X-Accel-Buffering": "no",
            "Cache-Control": "no-cache",
        },
    )
