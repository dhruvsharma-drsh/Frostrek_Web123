"""Langgraph → backend handoff enqueue helper.

Server-to-server POST to `/admin/handoff/enqueue` guarded by a shared
secret. Fire-and-forget from the intent classifier; the visitor never
waits for the backend hop, and idempotency prevents duplicate rows if
the network retries.
"""
from __future__ import annotations

import hashlib
import logging
import os
import time
from typing import Any, Optional

import httpx

logger = logging.getLogger(__name__)

_DEFAULT_TIMEOUT_S = 4.0


FEATURE_KEY = "human_handoff"


def is_handoff_enabled(tenant_id: Optional[str] = None) -> bool:
    """True when the tenant has Human Handoff enabled in the dashboard.

    Reads ``tenant_features`` (``feature='human_handoff'``). Missing row = off.
    Uses a short Redis cache when available so the intent hot path stays cheap.
    """
    if not tenant_id:
        return False

    try:
        from core.cache import get_redis_client

        rc = get_redis_client()
        if rc:
            cached = rc.get(f"feature:{FEATURE_KEY}:{tenant_id}")
            if cached is not None:
                val = (
                    cached.decode("utf-8")
                    if isinstance(cached, (bytes, bytearray))
                    else str(cached)
                )
                return val in {"1", "true", "True"}
    except Exception:
        pass

    enabled = False
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT is_enabled
                FROM tenant_features
                WHERE tenant_id = %s AND feature = %s
                LIMIT 1
                """,
                (tenant_id, FEATURE_KEY),
            )
            row = cur.fetchone()
            cur.close()
            enabled = bool(row[0]) if row else False
        finally:
            release_connection(conn)
    except Exception as e:
        logger.warning("handoff_feature_lookup_failed tenant=%s: %s", tenant_id, e)
        return False

    try:
        from core.cache import get_redis_client

        rc = get_redis_client()
        if rc:
            rc.setex(
                f"feature:{FEATURE_KEY}:{tenant_id}",
                120,
                "1" if enabled else "0",
            )
    except Exception:
        pass

    return enabled


HANDOFF_KEYWORDS: tuple[str, ...] = (
    "talk to a human",
    "talk to human",
    "speak to a human",
    "speak to human",
    "speak with a human",
    "speak to a person",
    "speak with a person",
    "talk to a person",
    "talk to a person",
    "speak to someone",
    "speak with someone",
    "real person",
    "a real person",
    "human agent",
    "live agent",
    "live support",
    "human assistance",
    "customer support",
    "customer service agent",
    "not a bot",
    "stop bot",
    "stop the bot",
    "escalate",
    "connect me to a human",
    "connect me to human",
    "connect to a human",
    "connect to human",
    "connect me with a human",
    "connect me with human",
    "human help",
    "i want a human",
    "i need a human",
    "get me a human",
    "need human help",
    "want human help",
    "transfer me to",
    "transfer to agent",
    "speak with an agent",
    "talk to an agent",
)


def matches_handoff_keyword(message: str) -> bool:
    """Cheap first-line filter before the LLM classifier fires."""
    if not message:
        return False
    lower = message.lower()
    return any(kw in lower for kw in HANDOFF_KEYWORDS)


def _handoff_url() -> str:
    explicit = os.getenv("HANDOFF_ENQUEUE_URL", "").strip()
    if explicit:
        return explicit
    base = os.getenv("BACKEND_URL", "").strip()
    if base:
        return base.rstrip("/") + "/admin/handoff/enqueue"
    try:
        from config import settings
        if getattr(settings, "HANDOFF_ENQUEUE_URL", None):
            return settings.HANDOFF_ENQUEUE_URL
        if getattr(settings, "BACKEND_URL", None):
            return settings.BACKEND_URL.rstrip("/") + "/admin/handoff/enqueue"
    except Exception:
        pass
    return "http://127.0.0.1:8000/admin/handoff/enqueue"


def _handoff_secret() -> str:
    sec = os.getenv("HANDOFF_ENQUEUE_SECRET", "").strip()
    if sec:
        return sec
    try:
        from config import settings
        if getattr(settings, "HANDOFF_ENQUEUE_SECRET", None):
            return settings.HANDOFF_ENQUEUE_SECRET
    except Exception:
        pass
    return "frostrek_handoff_2026_change_in_production"


def build_request_key(tenant_id: str, session_id: str, message: str) -> str:
    """Deterministic idempotency key for a single visitor turn.

    Buckets the current wall-clock second so a network retry within the
    same second lands on the same row, while a genuinely new user turn
    (which will be many seconds later) gets a fresh key. Combined with
    `uq_handoff_open_per_session` this is enough to prevent duplicates.
    """
    bucket = int(time.time())
    payload = f"{tenant_id}|{session_id}|{bucket}|{message[:120]}"
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
    return f"{session_id}:{digest}"


async def enqueue_handoff_over_http(
    *,
    tenant_id: str,
    session_id: str,
    channel: str = "web",
    trigger: str = "user_request",
    trigger_meta: Optional[dict[str, Any]] = None,
    preview_text: Optional[str] = None,
    request_key: Optional[str] = None,
    timeout_s: float = _DEFAULT_TIMEOUT_S,
) -> Optional[dict[str, Any]]:
    """POST to the backend enqueue endpoint. Never raises.

    Returns the response JSON on success, or None on any failure so the
    caller can fall through to a safe default reply.
    """
    url = _handoff_url()
    secret = _handoff_secret()

    if not url:
        logger.warning("handoff_enqueue_no_url — set HANDOFF_ENQUEUE_URL or BACKEND_URL")
        return None
    if not secret:
        logger.warning("handoff_enqueue_no_secret — set HANDOFF_ENQUEUE_SECRET")
        return None

    body = {
        "tenant_id": tenant_id,
        "session_id": session_id,
        "channel": channel,
        "trigger": trigger,
        "trigger_meta": trigger_meta or {},
        "request_key": request_key,
        "preview_text": preview_text,
    }
    headers = {
        "Content-Type": "application/json",
        "X-Handoff-Secret": secret,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_s) as client:
            resp = await client.post(url, json=body, headers=headers)
        if resp.status_code >= 400:
            logger.warning(
                "handoff_enqueue_http_%s tenant=%s session=%s body=%s",
                resp.status_code, tenant_id, session_id, resp.text[:200],
            )
            return None
        return resp.json()
    except Exception as e:
        logger.warning(
            "handoff_enqueue_http_exception tenant=%s session=%s: %s",
            tenant_id, session_id, e,
        )
        return None
