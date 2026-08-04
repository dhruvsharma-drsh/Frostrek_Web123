from fastapi import APIRouter, Request, HTTPException, Depends, Header, WebSocket
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from typing import Optional, Dict, Any
import ipaddress
import re
import logging, json, time, asyncio, jwt
import urllib.parse
import requests
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import (
    get_tenant_id as _get_tenant_id,
    get_agent_identity as _get_agent_identity,
)
from utils.sanitization import sanitize_text
from services.redis_client import get_redis_client, get_async_redis_client
from ws_manager import ws_manager
from services import handoff as handoff_service

logger = logging.getLogger(__name__)

router = APIRouter()


# ── Handoff request models ─────────────────────────────────────────────────

class HandoffEnqueueBody(BaseModel):
    tenant_id: str
    session_id: str
    channel: str = "web"
    trigger: str = "user_request"
    trigger_meta: Optional[Dict[str, Any]] = None
    request_key: Optional[str] = None
    preview_text: Optional[str] = None


def _require_handoff_secret(request: Request) -> None:
    """Guard the internal enqueue route with a shared secret header."""
    import os

    expected = os.getenv("HANDOFF_ENQUEUE_SECRET", "").strip()
    if not expected:
        # Secret not configured — refuse in prod, allow in dev.
        env = str(getattr(settings, "ENVIRONMENT", "")).lower()
        if env in {"development", "dev", "local", "test"}:
            return
        raise HTTPException(
            status_code=503,
            detail={"error": "Handoff enqueue secret not configured"},
        )

    header = request.headers.get("X-Handoff-Secret", "").strip()
    if header != expected:
        raise HTTPException(
            status_code=403, detail={"error": "Invalid handoff secret"}
        )

_WS_GEO_CACHE_TTL_SECONDS = 60 * 60 * 6
_WS_GEO_CACHE_MAX_ITEMS = 2048
_ws_geo_cache: Dict[str, Dict[str, Any]] = {}

@router.post("/admin/sessions/{session_id}/takeover")
async def admin_takeover_session(session_id: str, request: Request):
    """Manual takeover from the dashboard.

    Delegates to the same `claim_session` primitive used by bot-initiated
    handoffs. If no pending request exists we synthesise one first so both
    paths share the atomic UPDATE code path (and audit log shape).
    """
    tenant_id, agent_id = _get_agent_identity(request)

    try:
        pending = await handoff_service.enqueue_handoff(
            tenant_id=tenant_id,
            session_id=session_id,
            channel="web",
            trigger="manual_takeover",
            trigger_meta={"origin": "dashboard_button"},
            dispatch_email=False,
        )
    except Exception as e:
        logger.error(
            "admin_takeover_enqueue_failed tenant=%s session=%s: %s",
            tenant_id, session_id, e,
        )
        raise HTTPException(status_code=500, detail={"error": "takeover_failed"})

    request_id = pending.get("id")
    if not request_id:
        raise HTTPException(status_code=500, detail={"error": "takeover_no_request"})

    result = await handoff_service.claim_session(
        request_id=request_id,
        tenant_id=tenant_id,
        agent_id=agent_id,
    )

    if result["outcome"] == "claimed":
        # Return the updated session row for backward compatibility with
        # the pre-refactor response shape.
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute(
                "SELECT * FROM chat_sessions WHERE session_id = %s AND tenant_id = %s",
                (session_id, tenant_id),
            )
            row = cur.fetchone()
            session_row = _admin_row_to_dict(cur, row) if row else {}
            cur.close()
        finally:
            if conn:
                release_connection(conn)
        return JSONResponse({**session_row, "handoff": result})

    if result["outcome"] == "already_claimed":
        return JSONResponse(
            {"handoff": result, "detail": "session_already_claimed"},
            status_code=200,
        )
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail={"error": "session_not_found"})
    return JSONResponse({"handoff": result}, status_code=200)


@router.post("/admin/sessions/{session_id}/release")
async def admin_release_session(session_id: str, request: Request):
    tenant_id, agent_id = _get_agent_identity(request)
    try:
        result = await handoff_service.release_session(
            tenant_id=tenant_id,
            session_id=session_id,
            agent_id=agent_id,
        )
    except Exception as e:
        logger.error(
            "admin_release_failed tenant=%s session=%s: %s",
            tenant_id, session_id, e,
        )
        raise HTTPException(status_code=500, detail={"error": "release_failed"})

    if not result.get("released"):
        raise HTTPException(status_code=404, detail={"error": "Session not found"})

    session_row = result.get("session") or {}
    return JSONResponse({**session_row, "handoff": {
        "resolved_request_id": result.get("request_id"),
        "channel": result.get("channel"),
    }})


@router.get("/api/admin/handoff-logs/{tenant_id}")
async def get_handoff_logs(tenant_id: str, request: Request):
    token_tenant = _get_tenant_id(request)
    if token_tenant != tenant_id:
        raise HTTPException(status_code=403, detail="Not authorized for this tenant")
    
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, tenant_id, session_id, event_type, admin_user_id, created_at
            FROM handoff_events
            WHERE tenant_id = %s
            ORDER BY created_at DESC
            LIMIT 50
            """,
            (tenant_id,)
        )
        rows = cur.fetchall()
        cur.close()
        
        events = []
        for r in rows:
            events.append({
                "id": str(r[0]),
                "tenant_id": r[1],
                "session_id": r[2],
                "event_type": r[3],
                "admin_user_id": r[4],
                "created_at": r[5].isoformat() if r[5] else None
            })
            
        return JSONResponse(events)
    except Exception as e:
        logger.error(f"Failed to fetch handoff logs: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
    finally:
        if conn:
            release_connection(conn)

# NOTE: /admin/handoff/* CRUD lives in routes/handoff_routes.py (mounted from app.py).


# ── PLAN UPGRADE / DOWNGRADE ───────────────────────────────────────────────
@router.patch("/api/admin/tenant/plan")
async def update_tenant_plan(request: Request):
    """
    Switch tenant between plans.
    Body: { "plan": "website_only" | "website_whatsapp" }
    Updates tenants.plan, bot_config.enabled_channels, and invalidates Redis cache.
    """
    tenant_id = _get_tenant_id(request)
    body = await request.json()
    plan = body.get("plan", "").strip()

    if plan not in ("website_only", "website_whatsapp"):
        raise HTTPException(
            status_code=422,
            detail={"error": "Invalid plan. Must be 'website_only' or 'website_whatsapp'."},
        )

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        if plan == "website_whatsapp":
            cur.execute(
                """
                UPDATE tenants
                SET plan = %s,
                    whatsapp_activated_at = NOW(),
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (plan, tenant_id),
            )
            cur.execute(
                """
                UPDATE bot_config
                SET enabled_channels = '{website,whatsapp}',
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
        else:
            # website_only
            cur.execute(
                """
                UPDATE tenants
                SET plan = %s,
                    whatsapp_activated_at = NULL,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (plan, tenant_id),
            )
            cur.execute(
                """
                UPDATE bot_config
                SET enabled_channels = '{website}',
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )

        conn.commit()

        # Invalidate Redis bot_config cache (keyed by api_key)
        try:
            cur2 = conn.cursor()
            cur2.execute("SELECT api_key FROM tenants WHERE tenant_id = %s", (tenant_id,))
            api_key_row = cur2.fetchone()
            cur2.close()
            if api_key_row and api_key_row[0]:
                rc = get_redis_client()
                if rc:
                    rc.delete(f"bot_config:{api_key_row[0]}")
                    logger.info("plan_update_cache_invalidated tenant=%s", tenant_id)
        except Exception as cache_err:
            logger.warning("plan_update_cache_invalidate_failed tenant=%s: %s", tenant_id, cache_err)

        cur.close()

        # Return refreshed bot_config
        from services.bot_config import get_bot_config
        updated_config = get_bot_config(tenant_id)
        updated_config["plan"] = plan
        updated_config["tenant_id"] = tenant_id

        logger.info("tenant_plan_updated tenant=%s plan=%s", tenant_id, plan)
        return JSONResponse(updated_config)

    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        logger.error("update_tenant_plan_failed tenant=%s: %s", tenant_id, e)
        raise HTTPException(status_code=500, detail={"error": "Failed to update plan"})
    finally:
        if conn:
            release_connection(conn)


_EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
_PHONE_REGEX = re.compile(r"\b(?:[6-9]\d{9}|\+?\d{10,12})\b")
_NAME_REGEX_BOT = re.compile(r"(?:thank you|thanks|welcome|hello|hi)[^.!\n]*?\b([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20})?)\b", re.IGNORECASE)
_NAME_REGEX_USER = re.compile(r"(?:my name is|i am|i'm|call me|this is)\s+([A-Za-z][A-Za-z\s]{1,30})", re.IGNORECASE)


def _extract_contact_from_session_messages(cur, tenant_id: str, session_id: str, existing_name=None, existing_email=None, existing_phone=None):
    extracted_name = existing_name
    extracted_email = existing_email
    extracted_phone = existing_phone

    try:
        cur.execute(
            """
            SELECT role, content
            FROM conversation_memory
            WHERE session_id = %s AND tenant_id = %s
            ORDER BY created_at ASC
            """,
            (session_id, tenant_id),
        )
        messages = cur.fetchall()

        for role, content in messages:
            if not content:
                continue

            if not extracted_email:
                m = _EMAIL_REGEX.search(content)
                if m:
                    extracted_email = m.group(0).lower().strip()

            if not extracted_phone:
                m = _PHONE_REGEX.search(content)
                if m:
                    extracted_phone = m.group(0).strip()

            if not extracted_name:
                if role == "user":
                    m = _NAME_REGEX_USER.search(content)
                    if m:
                        candidate = m.group(1).strip().title()
                        if candidate.lower() not in ("yes", "no", "hi", "hello", "thanks"):
                            extracted_name = candidate
                elif role in ("assistant", "bot"):
                    m = _NAME_REGEX_BOT.search(content)
                    if m:
                        candidate = m.group(1).strip().title()
                        if candidate.lower() not in ("there", "today", "again", "for", "sharing", "cooked", "services", "your", "user", "help", "yes", "no"):
                            extracted_name = candidate

        # Check if session_id itself contains WhatsApp phone number
        if not extracted_phone and session_id:
            wa_match = re.search(r"(?:--whatsapp--|wa_|:whatsapp:)(\d{10,13})", session_id, re.IGNORECASE)
            if wa_match:
                phone_num = wa_match.group(1)
                if len(phone_num) == 12 and phone_num.startswith("91"):
                    extracted_phone = f"+{phone_num[:2]} {phone_num[2:]}"
                else:
                    extracted_phone = f"+{phone_num}"

        if (extracted_name and extracted_name != existing_name) or \
           (extracted_email and extracted_email != existing_email) or \
           (extracted_phone and extracted_phone != existing_phone):
            cur.execute(
                """
                INSERT INTO user_profile (session_id, tenant_id, name, email, phone, updated_at)
                VALUES (%s, %s, %s, %s, %s, NOW())
                ON CONFLICT (session_id) DO UPDATE
                SET name = COALESCE(EXCLUDED.name, user_profile.name),
                    email = COALESCE(EXCLUDED.email, user_profile.email),
                    phone = COALESCE(EXCLUDED.phone, user_profile.phone),
                    updated_at = NOW()
                """,
                (session_id, tenant_id, extracted_name, extracted_email, extracted_phone),
            )
    except Exception as e:
        logger.debug("_extract_contact_from_session_messages error: %s", e)

    return extracted_name, extracted_email, extracted_phone


def _ensure_columns_exist(cur):
    for stmt in [
        "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS visitor_id TEXT;",
        "ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS phone TEXT;",
    ]:
        try:
            cur.execute(stmt)
        except Exception:
            pass


def _get_channel_prefix(channel: str = "", session_id: str = "") -> str:
    c_low = str(channel or "").lower()
    s_low = str(session_id or "").lower()
    if "unified" in c_low or "--unified--" in s_low or "uni_" in s_low:
        return "UNI"
    elif "whatsapp" in c_low or "--whatsapp--" in s_low or "wa_" in s_low or ":whatsapp:" in s_low:
        return "WA"
    return "WB"


def _generate_visitor_id_code(channel: str = "website", session_id: str = "") -> str:
    import random
    import string
    prefix = _get_channel_prefix(channel, session_id)
    code = "".join(random.choices(string.ascii_uppercase + string.digits, k=6))
    return f"{prefix}-{code}"


@router.get("/admin/conversations")
async def admin_conversations(request: Request):
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        _ensure_columns_exist(cur)
        cur.execute(
            """
            SELECT
                cs.*,
                cm.content AS last_message,
                cm.role AS last_message_role,
                cm.created_at AS last_message_at,
                COALESCE(up.name, l.name) AS user_name,
                COALESCE(up.email, cs.user_email, l.email) AS user_email,
                COALESCE(up.phone, l.phone) AS user_phone,
                l.interest AS lead_interest,
                l.source AS lead_source,
                CASE WHEN l.id IS NOT NULL THEN 'Captured Lead' ELSE NULL END AS lead_status,
                csum.summary AS conversation_summary,
                GREATEST(
                    COALESCE(cs.updated_at, TIMESTAMP '1970-01-01'),
                    COALESCE(cm.created_at, TIMESTAMP '1970-01-01')
                ) AS activity_at
            FROM chat_sessions cs
            LEFT JOIN LATERAL (
                SELECT content, role, created_at
                FROM conversation_memory
                WHERE session_id = cs.session_id
                  AND tenant_id = cs.tenant_id
                ORDER BY created_at DESC
                LIMIT 1
            ) cm ON true
            LEFT JOIN user_profile up ON up.session_id = cs.session_id AND up.tenant_id = cs.tenant_id
            LEFT JOIN LATERAL (
                SELECT id, name, email, phone, interest, source
                FROM leads
                WHERE session_id = cs.session_id AND tenant_id = cs.tenant_id
                ORDER BY created_at DESC
                LIMIT 1
            ) l ON true
            LEFT JOIN conversation_summary csum ON csum.session_id = cs.session_id AND csum.tenant_id = cs.tenant_id
            WHERE cs.tenant_id = %s
            ORDER BY activity_at DESC
            """,
            (tenant_id,),
        )
        rows = cur.fetchall()
        data = _admin_rows_to_dicts(cur, rows)

        # Auto-backfill missing visitor_id and auto-extract contact details from message history
        for row in data:
            if not row.get("visitor_id"):
                new_vid = _generate_visitor_id_code(row.get("channel", "website"), row["session_id"])
                try:
                    cur.execute(
                        "UPDATE chat_sessions SET visitor_id = %s WHERE session_id = %s",
                        (new_vid, row["session_id"]),
                    )
                    row["visitor_id"] = new_vid
                except Exception:
                    row["visitor_id"] = new_vid

            # Extract Name, Email, Phone if missing
            if not row.get("user_name") or not row.get("user_email") or not row.get("user_phone"):
                name, email, phone = _extract_contact_from_session_messages(
                    cur, tenant_id, row["session_id"],
                    existing_name=row.get("user_name"),
                    existing_email=row.get("user_email"),
                    existing_phone=row.get("user_phone")
                )
                if name: row["user_name"] = name
                if email: row["user_email"] = email
                if phone: row["user_phone"] = phone

        cur.close()
        return JSONResponse(data)
    except Exception as e:
        logger.error("admin_conversations_error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.get("/admin/live-signals", deprecated=True)
async def admin_live_signals(request: Request):
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            WITH latest AS (
                SELECT
                    cm.session_id,
                    MAX(cm.created_at) AS last_message_at,
                    MAX(CASE WHEN cm.role = 'user' THEN cm.created_at END) AS last_user_at,
                    MAX(CASE WHEN cm.role = 'admin' THEN cm.created_at END) AS last_admin_at
                FROM conversation_memory cm
                WHERE cm.tenant_id = %s
                GROUP BY cm.session_id
            ),
            last_msg AS (
                SELECT DISTINCT ON (cm.session_id)
                    cm.session_id,
                    cm.role AS last_message_role,
                    cm.content AS last_message
                FROM conversation_memory cm
                WHERE cm.tenant_id = %s
                ORDER BY cm.session_id, cm.created_at DESC, cm.id DESC
            ),
            last_user_msg AS (
                SELECT DISTINCT ON (cm.session_id)
                    cm.session_id,
                    cm.content AS last_user_message
                FROM conversation_memory cm
                WHERE cm.tenant_id = %s
                  AND cm.role = 'user'
                ORDER BY cm.session_id, cm.created_at DESC, cm.id DESC
            ),
            unread AS (
                SELECT
                    cm.session_id,
                    COUNT(*)::int AS pending_user_messages
                FROM conversation_memory cm
                LEFT JOIN LATERAL (
                    SELECT c2.created_at
                    FROM conversation_memory c2
                    WHERE c2.tenant_id = %s
                      AND c2.session_id = cm.session_id
                      AND c2.role = 'admin'
                    ORDER BY c2.created_at DESC, c2.id DESC
                    LIMIT 1
                ) la ON true
                WHERE cm.tenant_id = %s
                  AND cm.role = 'user'
                  AND cm.created_at > COALESCE(la.created_at, TIMESTAMP '1970-01-01')
                GROUP BY cm.session_id
            )
            SELECT
                l.session_id,
                COALESCE(cs.mode, 'ai') AS mode,
                cs.updated_at,
                l.last_message_at,
                l.last_user_at,
                l.last_admin_at,
                lm.last_message,
                lm.last_message_role,
                lum.last_user_message,
                COALESCE(u.pending_user_messages, 0) AS pending_user_messages,
                up.name AS user_name,
                up.email AS user_email
            FROM latest l
            LEFT JOIN chat_sessions cs
                ON cs.session_id = l.session_id
               AND cs.tenant_id = %s
            LEFT JOIN last_msg lm
                ON lm.session_id = l.session_id
            LEFT JOIN last_user_msg lum
                ON lum.session_id = l.session_id
            LEFT JOIN unread u
                ON u.session_id = l.session_id
            LEFT JOIN user_profile up
                ON up.session_id = l.session_id
               AND up.tenant_id = %s
            WHERE l.last_message_at >= NOW() - INTERVAL '24 hours'
            ORDER BY COALESCE(l.last_user_at, l.last_message_at) DESC
            LIMIT 120
            """,
            (
                tenant_id,
                tenant_id,
                tenant_id,
                tenant_id,
                tenant_id,
                tenant_id,
                tenant_id,
            ),
        )
        rows = cur.fetchall()
        data = _admin_rows_to_dicts(cur, rows)
        cur.close()
        return JSONResponse(data)
    except Exception as e:
        logger.exception("admin_live_signals failed")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.get("/admin/conversations/{session_id}/messages")
async def admin_conversation_messages(session_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT id, role, content, created_at, metadata
                FROM conversation_memory
                WHERE session_id = %s
                  AND tenant_id = %s
                ORDER BY created_at ASC
                """,
                (session_id, tenant_id),
            )
        except Exception:
            # Backward-compatible fallback for deployments where metadata column is absent.
            conn.rollback()
            cur.close()
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id, role, content, created_at, NULL::jsonb AS metadata
                FROM conversation_memory
                WHERE session_id = %s
                  AND tenant_id = %s
                ORDER BY created_at ASC
                """,
                (session_id, tenant_id),
            )

        rows = cur.fetchall()
        data = _admin_rows_to_dicts(cur, rows)
        cur.close()
        return JSONResponse(data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)

class AdminReplyBody(BaseModel):
    session_id: str
    text: str


@router.post("/admin/handoff/reply")
async def admin_handoff_reply(body: AdminReplyBody, request: Request):
    """REST fallback for sending admin replies during website handoff.
    Works even when the admin WebSocket is not connected (e.g. Nginx
    not forwarding Upgrade headers)."""
    tenant_id = _get_tenant_id(request)
    session_id = body.session_id.strip()
    text = body.text.strip()
    if not session_id or not text:
        return JSONResponse({"success": False, "error": "Missing session_id or text"}, status_code=400)

    await _ws_insert_conversation_message(
        role="admin",
        content=text,
        session_id=session_id,
        tenant_id=tenant_id,
    )

    try:
        rc_async = get_async_redis_client()
        if rc_async:
            admin_evt = {
                "type": "new_message",
                "session_id": session_id,
                "tenant_id": tenant_id,
                "message": {
                    "session_id": session_id,
                    "role": "admin",
                    "content": text,
                    "created_at": datetime.utcnow().isoformat() + "Z",
                },
            }
            await rc_async.publish(f"live_events:{tenant_id}", json.dumps(admin_evt))
    except Exception as pub_err:
        logger.warning("admin_handoff_reply_pub_failed: %s", pub_err)

    await ws_manager.send_to_user(
        session_id,
        {"role": "admin", "text": text},
    )

    return JSONResponse({"success": True})


@router.post("/tenant/clear-cache")
async def clear_tenant_cache(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        token = cookie_token or auth_header.replace("Bearer ", "")
        if token in ("undefined", "null", ""):
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail={"error": "Invalid session token"})

        cleared_keys = []
        rc = get_redis_client()
        if rc:
            # 1. Clear tenant profile cache
            profile_key = f"tenant_profile:{tenant_id}"
            rc.delete(profile_key)
            cleared_keys.append(profile_key)

            # 2. Clear bot config cache (used by langgraph service)
            config_key = f"bot_config:{tenant_id}"
            rc.delete(config_key)
            cleared_keys.append(config_key)

            # 3. Clear only THIS tenant's thread state (not all tenants!)
            tenant_thread_pattern = f"thread:{tenant_id}*"
            thread_keys = rc.keys(tenant_thread_pattern)
            for k in thread_keys:
                rc.delete(k)
                cleared_keys.append(k.decode() if isinstance(k, bytes) else str(k))

            # 4. Also clear any default tenant threads if tenant is "default"
            default_pattern = f"thread:default--*"
            if tenant_id == "default" or tenant_id == "fb6a163c-f331-4b64-bad9-4cef8c4f6cbd":
                default_keys = rc.keys(default_pattern)
                for k in default_keys:
                    rc.delete(k)
                    cleared_keys.append(k.decode() if isinstance(k, bytes) else str(k))

        # 5. Call langgraph service to flush in-memory config cache
        langgraph_flushed = False
        try:
            import httpx
            langgraph_url = (settings.LANGGRAPH_URL if hasattr(settings, 'LANGGRAPH_URL') 
                           else "http://localhost:8001")
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    f"{langgraph_url}/internal/flush-config-cache",
                    json={"tenant_id": tenant_id}
                )
                langgraph_flushed = resp.status_code == 200
        except Exception as e:
            logger.warning(f"Could not flush langgraph in-memory cache: {e}")

        return JSONResponse({
            "status": "success",
            "message": "Cache cleared successfully",
            "details": {
                "redis_keys_cleared": len(cleared_keys),
                "langgraph_memory_flushed": langgraph_flushed,
            }
        })
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error clearing cache: {e}")
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


async def _ws_insert_conversation_message(
    *,
    role: str,
    content: str,
    session_id: str,
    tenant_id: str,
    user_email: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        metadata_json = None
        if isinstance(metadata, dict):
            try:
                metadata_json = json.dumps(metadata)
            except Exception:
                metadata_json = None

        try:
            cur.execute(
                """
                INSERT INTO conversation_memory (role, content, session_id, tenant_id, user_email, metadata)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                """,
                (role, sanitize_text(content), session_id, tenant_id, user_email, metadata_json),
            )
        except Exception:
            # Backward-compatible fallback for deployments where metadata column is absent.
            conn.rollback()
            cur.close()
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO conversation_memory (role, content, session_id, tenant_id, user_email)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (role, sanitize_text(content), session_id, tenant_id, user_email),
            )
        conn.commit()
        cur.close()

    except Exception as exc:
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        logger.error(
            "ws_insert_conversation_memory_failed role=%s session_id=%s tenant_id=%s err=%s",
            role,
            session_id,
            tenant_id,
            exc,
        )
    finally:
        if conn:
            release_connection(conn)

@router.get("/admin/live-stream/{tenant_id}")
async def admin_live_stream(tenant_id: str, request: Request):
    async def event_generator():
        rc = get_async_redis_client()
        if not rc:
            yield "event: error\ndata: redis disconnected\n\n"
            return

        pubsub = rc.pubsub()
        try:
            await pubsub.subscribe(f"live_events:{tenant_id}")
        except Exception as e:
            logger.warning("Failed to subscribe to redis for live stream: %s", e)
            yield "event: error\ndata: redis connection failed\n\n"
            return

        try:
            while True:
                # Disconnect if client closes
                if await request.is_disconnected():
                    break

                try:
                    message = await asyncio.wait_for(
                        pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0),
                        timeout=15.0  # 15s = heartbeat interval
                    )
                except asyncio.TimeoutError:
                    message = None

                if message and message["type"] == "message":
                    yield f"data: {message['data']}\n\n"
                elif message is None:
                    # Heartbeat — keeps nginx from closing idle connections
                    yield "event: ping\ndata: {}\n\n"

        except asyncio.CancelledError:
            pass  # client disconnected cleanly
        except Exception as e:
            logger.warning("sse_generator_error tenant_id=%s err=%s", tenant_id, e)
        finally:
            try:
                await pubsub.unsubscribe(f"live_events:{tenant_id}")
                await pubsub.close()
            except Exception:
                pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Credentials": "true",
        },
    )

async def _ws_get_chat_mode(session_id: str, tenant_id: str = "default") -> str:
    try:
        rc = get_redis_client()
        if rc:
            val = rc.get(f"human_mode:{tenant_id}:{session_id}")
            if val is not None:
                live = (
                    val.decode("utf-8")
                    if isinstance(val, (bytes, bytearray))
                    else str(val)
                )
                if live == "true":
                    return "human"
            ht = rc.get(f"ht_mode:{tenant_id}:{session_id}")
            if ht is not None:
                ht_val = (
                    ht.decode("utf-8")
                    if isinstance(ht, (bytes, bytearray))
                    else str(ht)
                )
                if ht_val == "human":
                    return "human"
                if ht_val == "ai":
                    return "ai"
    except Exception as e:
        logger.warning(f"Redis get chat mode failed: {e}")

    conn = None
    mode = "ai"
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT mode
            FROM chat_sessions
            WHERE session_id = %s
            LIMIT 1
            """,
            (session_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row and row[0]:
            mode = str(row[0]).strip().lower()
    except Exception as exc:
        logger.warning("ws_chat_mode_lookup_failed session_id=%s err=%s", session_id, exc)
    finally:
        if conn:
            release_connection(conn)

    if mode == "human":
        return "human"
    return "ai"


def _ws_extract_ai_reply(payload: Any) -> str:
    if not isinstance(payload, dict):
        return ""
    for key in ("response", "reply", "text"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def _ws_get_client_ip(ws: WebSocket) -> str:
    headers = ws.headers or {}
    forwarded_for = headers.get("x-forwarded-for", "")
    if forwarded_for:
        first = str(forwarded_for).split(",")[0].strip()
        if first:
            return first

    real_ip = headers.get("x-real-ip", "")
    if real_ip:
        value = str(real_ip).strip()
        if value:
            return value

    if ws.client and ws.client.host:
        return str(ws.client.host).strip()

    return ""


def _ws_is_public_ip(ip_value: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_value)
    except ValueError:
        return False

    return not (
        addr.is_private
        or addr.is_loopback
        or addr.is_reserved
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_unspecified
    )


_ws_geo_cache: Dict[str, Any] = {}
_WS_GEO_CACHE_TTL_SECONDS = 3600


def _ws_lookup_location_sync(ip_value: str) -> Dict[str, Any]:
    ip_value = (ip_value or "").strip()
    if not ip_value:
        return {"label": "Unknown", "source": "none"}

    now = time.time()
    cached = _ws_geo_cache.get(ip_value)
    if cached and now - float(cached.get("ts") or 0) < _WS_GEO_CACHE_TTL_SECONDS:
        return dict(cached.get("data") or {"label": "Unknown", "source": "cache"})

    if not _ws_is_public_ip(ip_value):
        data = {
            "label": "Local/Private network",
            "city": "Local",
            "region": "Private Network",
            "country": "Unknown",
            "country_code": "--",
            "ip": ip_value,
            "source": "local",
        }
        _ws_geo_cache[ip_value] = {"ts": now, "data": data}
        return data

    data: Dict[str, Any] = {
        "label": "Unknown",
        "city": "",
        "region": "",
        "country": "",
        "country_code": "",
        "lat": None,
        "lon": None,
        "timezone": "",
        "ip": ip_value,
        "source": "unknown",
    }

    try:
        resp = requests.get(
            f"http://ip-api.com/json/{urllib.parse.quote(ip_value)}",
            params={
                "fields": "status,country,countryCode,regionName,city,lat,lon,timezone,query",
            },
            timeout=2.5,
        )
        if resp.status_code < 400:
            payload = resp.json() if resp.text else {}
            if str(payload.get("status") or "") == "success":
                city = str(payload.get("city") or "").strip()
                region = str(payload.get("regionName") or "").strip()
                country = str(payload.get("country") or "").strip()
                pieces = [x for x in (city, region, country) if x]
                data = {
                    "label": ", ".join(pieces) if pieces else "Unknown",
                    "city": city,
                    "region": region,
                    "country": country,
                    "country_code": str(payload.get("countryCode") or "").strip(),
                    "lat": payload.get("lat"),
                    "lon": payload.get("lon"),
                    "timezone": str(payload.get("timezone") or "").strip(),
                    "ip": str(payload.get("query") or ip_value).strip(),
                    "source": "ip-api",
                }
    except Exception:
        pass

    if data.get("source") == "unknown":
        try:
            resp = requests.get(
                f"https://ipapi.co/{urllib.parse.quote(ip_value)}/json/",
                timeout=2.5,
            )
            if resp.status_code < 400:
                payload = resp.json() if resp.text else {}
                city = str(payload.get("city") or "").strip()
                region = str(payload.get("region") or "").strip()
                country = str(payload.get("country_name") or "").strip()
                pieces = [x for x in (city, region, country) if x]
                data = {
                    "label": ", ".join(pieces) if pieces else "Unknown",
                    "city": city,
                    "region": region,
                    "country": country,
                    "country_code": str(payload.get("country_code") or "").strip(),
                    "lat": payload.get("latitude"),
                    "lon": payload.get("longitude"),
                    "timezone": str(payload.get("timezone") or "").strip(),
                    "ip": str(payload.get("ip") or ip_value).strip(),
                    "source": "ipapi",
                }
        except Exception:
            pass

    if len(_ws_geo_cache) >= _WS_GEO_CACHE_MAX_ITEMS:
        _ws_geo_cache.clear()
    _ws_geo_cache[ip_value] = {"ts": now, "data": data}
    return data


async def _ws_get_session_tenant_id(session_id: str) -> Optional[str]:
    # Bridged widget ids: {tenant_id}--{channel}--{raw_session}
    bridged = str(session_id or "").strip()
    if "--" in bridged:
        maybe_tenant = bridged.split("--", 1)[0].strip()
        if maybe_tenant and maybe_tenant.lower() != "default":
            return maybe_tenant

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT tenant_id
            FROM chat_sessions
            WHERE session_id = %s
            LIMIT 1
            """,
            (session_id,),
        )
        row = cur.fetchone()
        if row and row[0]:
            tenant_id = str(row[0]).strip()
            if tenant_id:
                cur.close()
                return tenant_id

        cur.execute(
            """
            SELECT tenant_id
            FROM conversation_memory
            WHERE session_id = %s
              AND tenant_id IS NOT NULL
              AND tenant_id <> ''
              AND tenant_id <> 'default'
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (session_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row and row[0]:
            tenant_id = str(row[0]).strip()
            if tenant_id:
                return tenant_id
    except Exception as exc:
        logger.warning("ws_session_tenant_lookup_failed session_id=%s err=%s", session_id, exc)
    finally:
        if conn:
            release_connection(conn)

    return None


async def _ws_run_ai_chat(session_id: str, tenant_id: str, text: str) -> str:
    resolved_tenant_id = str(tenant_id or "").strip()
    if not resolved_tenant_id or resolved_tenant_id == "default":
        try:
            fallback_tenant = await _ws_get_session_tenant_id(session_id)
            if fallback_tenant:
                resolved_tenant_id = fallback_tenant
        except Exception:
            pass

    conn = None
    api_key = ""
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT api_key
            FROM tenants
            WHERE tenant_id = %s
            LIMIT 1
            """,
            (resolved_tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row and row[0]:
            api_key = str(row[0]).strip()
    except Exception as exc:
        logger.error("ws_tenant_api_key_lookup_failed tenant_id=%s err=%s", resolved_tenant_id, exc)
    finally:
        if conn:
            release_connection(conn)

    if not api_key:
        return "I am unable to reach the AI assistant right now."

    bot_api_url = (os.getenv("BOT_API_URL", "http://127.0.0.1:8001") or "").strip()
    bot_api_url = bot_api_url.rstrip("/")
    if not bot_api_url or "langgraph" in bot_api_url:
        bot_api_url = "http://127.0.0.1:8001"

    last_exc = None
    for attempt in range(2):
        try:
            response = await asyncio.to_thread(
                requests.post,
                f"{bot_api_url}/chat",
                json={"session_id": session_id, "message": text},
                headers={"X-API-Key": api_key},
                timeout=60,
            )
            if response.status_code >= 400:
                logger.warning(
                    "ws_ai_chat_failed status=%s tenant_id=%s session_id=%s attempt=%s",
                    response.status_code,
                    resolved_tenant_id,
                    session_id,
                    attempt + 1,
                )
                if attempt == 0:
                    await asyncio.sleep(0.35)
                    continue
                return "I am unable to generate a response right now."

            payload = response.json()

            # ── Human-takeover race-condition guard ──────────────────────────
            # When an admin switches back to AI mode, there is a brief window
            # where the bot-api gate still reads mode='human' from the DB
            # before the COMMIT propagates.  The gate returns
            # {human_takeover: True, final: {reply: ''}}.
            # On the first attempt we retry after a longer pause so the DB
            # commit has time to settle; on the second attempt we return
            # an empty string so the caller stays completely silent (no error
            # message is shown to the user).
            if payload.get("human_takeover") and not _ws_extract_ai_reply(payload):
                logger.info(
                    "ws_ai_chat_human_takeover_race session_id=%s attempt=%s — retrying",
                    session_id,
                    attempt + 1,
                )
                if attempt == 0:
                    await asyncio.sleep(0.8)  # give the DB commit time to propagate
                    continue
                # Second attempt still sees human mode — stay silent
                return ""
            # ────────────────────────────────────────────────────────────────

            reply = _ws_extract_ai_reply(payload)
            if reply:
                return reply
            if attempt == 0:
                await asyncio.sleep(0.35)
                continue
            return "I am unable to generate a response right now."
        except Exception as exc:
            last_exc = exc
            logger.error(
                "ws_ai_chat_error tenant_id=%s session_id=%s err=%s attempt=%s",
                resolved_tenant_id,
                session_id,
                exc,
                attempt + 1,
            )
            if attempt == 0:
                await asyncio.sleep(0.35)
                continue

    if last_exc is not None:
        logger.error(
            "ws_ai_chat_retry_exhausted tenant_id=%s session_id=%s err=%s",
            resolved_tenant_id,
            session_id,
            last_exc,
        )
    return "I am unable to generate a response right now."


def _admin_serialize_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "isoformat") and callable(value.isoformat):
        try:
            return value.isoformat()
        except Exception:
            pass
    try:
        from decimal import Decimal

        if isinstance(value, Decimal):
            return float(value)
    except Exception:
        pass
    return value


def _admin_row_to_dict(cursor: Any, row: Any) -> dict[str, Any]:
    columns = [d[0] for d in (cursor.description or [])]
    return {
        columns[idx]: _admin_serialize_value(value)
        for idx, value in enumerate(row)
    }


def _admin_rows_to_dicts(cursor: Any, rows: list[Any]) -> list[dict[str, Any]]:
    columns = [d[0] for d in (cursor.description or [])]
    out: list[dict[str, Any]] = []
    for row in rows:
        out.append(
            {
                columns[idx]: _admin_serialize_value(value)
                for idx, value in enumerate(row)
            }
        )
    return out


def _admin_set_session_mode(
    cur: Any,
    *,
    session_id: str,
    tenant_id: str,
    mode: str,
    taken_over_by: Optional[str],
) -> Optional[dict[str, Any]]:
    # First try to update an existing session row.
    cur.execute(
        """
        UPDATE chat_sessions
        SET mode = %s,
            taken_over_by = %s,
            taken_over_at = CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            updated_at = NOW()
        WHERE session_id = %s
          AND tenant_id = %s
        RETURNING *
        """,
        (mode, taken_over_by, mode, session_id, tenant_id),
    )
    row = cur.fetchone()
    if row:
        return _admin_row_to_dict(cur, row)

    # If missing, create from known conversation context and set requested mode.
    cur.execute(
        """
        INSERT INTO chat_sessions (
            session_id,
            tenant_id,
            mode,
            taken_over_by,
            taken_over_at,
            user_email,
            created_at,
            updated_at
        )
        VALUES (
            %s,
            %s,
            %s,
            %s,
            CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            (
                SELECT cm.user_email
                FROM conversation_memory cm
                WHERE cm.session_id = %s
                  AND cm.tenant_id = %s
                  AND cm.user_email IS NOT NULL
                  AND cm.user_email <> ''
                ORDER BY cm.created_at DESC
                LIMIT 1
            ),
            NOW(),
            NOW()
        )
        ON CONFLICT (session_id) DO UPDATE
        SET mode = EXCLUDED.mode,
            taken_over_by = EXCLUDED.taken_over_by,
            taken_over_at = EXCLUDED.taken_over_at,
            updated_at = NOW()
        WHERE chat_sessions.tenant_id = EXCLUDED.tenant_id
        RETURNING *
        """,
        (
            session_id,
            tenant_id,
            mode,
            taken_over_by,
            mode,
            session_id,
            tenant_id,
        ),
    )
    row = cur.fetchone()
    if row:
        return _admin_row_to_dict(cur, row)
    return None


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    email: str | None = None
    phone: str | None = None


@router.get("/admin/conversations/{session_id}/profile")
async def get_session_profile(session_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        _ensure_columns_exist(cur)
        cur.execute(
            """
            SELECT
                cs.session_id,
                cs.visitor_id,
                cs.channel,
                cs.created_at,
                COALESCE(up.name, l.name) AS name,
                COALESCE(up.email, cs.user_email, l.email) AS email,
                COALESCE(up.phone, l.phone) AS phone,
                l.interest,
                l.source AS lead_source,
                CASE WHEN l.id IS NOT NULL THEN 'Captured Lead' ELSE 'Prospect' END AS lead_status,
                csum.summary
            FROM chat_sessions cs
            LEFT JOIN user_profile up ON up.session_id = cs.session_id AND up.tenant_id = cs.tenant_id
            LEFT JOIN LATERAL (
                SELECT name, email, phone, interest, source, id
                FROM leads
                WHERE session_id = cs.session_id AND tenant_id = cs.tenant_id
                ORDER BY created_at DESC
                LIMIT 1
            ) l ON true
            LEFT JOIN conversation_summary csum ON csum.session_id = cs.session_id AND csum.tenant_id = cs.tenant_id
            WHERE cs.session_id = %s AND cs.tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        row = cur.fetchone()
        if not row:
            # Fallback for sessions not yet in chat_sessions
            return JSONResponse({
                "session_id": session_id,
                "visitor_id": None,
                "channel": "website",
                "name": None,
                "email": None,
                "phone": None,
                "lead_status": "Prospect",
                "summary": None,
            })
        data = _admin_row_to_dict(cur, row)
        if not data.get("visitor_id"):
            data["visitor_id"] = _generate_visitor_id_code(data.get("channel", "website"), session_id)
            try:
                cur.execute(
                    "UPDATE chat_sessions SET visitor_id = %s WHERE session_id = %s",
                    (data["visitor_id"], session_id),
                )
            except Exception:
                pass

        if not data.get("name") or not data.get("email") or not data.get("phone"):
            name, email, phone = _extract_contact_from_session_messages(
                cur, tenant_id, session_id,
                existing_name=data.get("name"),
                existing_email=data.get("email"),
                existing_phone=data.get("phone")
            )
            if name: data["name"] = name
            if email: data["email"] = email
            if phone: data["phone"] = phone

        cur.close()
        return JSONResponse(data)
    except Exception as e:
        logger.error("get_session_profile_error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.patch("/admin/conversations/{session_id}/profile")
async def update_session_profile(session_id: str, request: Request, body: ProfileUpdateRequest):
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        # Update user_profile table
        cur.execute(
            """
            INSERT INTO user_profile (session_id, tenant_id, name, email, phone, updated_at)
            VALUES (%s, %s, %s, %s, %s, NOW())
            ON CONFLICT (session_id) DO UPDATE
            SET name = COALESCE(EXCLUDED.name, user_profile.name),
                email = COALESCE(EXCLUDED.email, user_profile.email),
                phone = COALESCE(EXCLUDED.phone, user_profile.phone),
                updated_at = NOW()
            """,
            (session_id, tenant_id, body.name, body.email, body.phone),
        )

        # Update chat_sessions user_email
        if body.email:
            cur.execute(
                "UPDATE chat_sessions SET user_email = %s WHERE session_id = %s AND tenant_id = %s",
                (body.email, session_id, tenant_id),
            )

        cur.close()
        return JSONResponse({"success": True, "session_id": session_id})
    except Exception as e:
        logger.error("update_session_profile_error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)





