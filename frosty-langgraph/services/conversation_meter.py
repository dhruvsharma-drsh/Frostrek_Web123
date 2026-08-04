"""
Conversation usage meter for langgraph (shared DB with backend billing tables).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from db_config import get_pool

logger = logging.getLogger(__name__)

_RESERVED_PREFIXES = ("__frosty_", "__warmup", "warmup_", "__internal_")
_RESERVED_EXACT = frozenset({"__frosty_prewarm__", "dashboard_preview"})
ACTIVE_STATUSES = frozenset({"active", "trialing"})
BLOCKING_STATUSES = frozenset({"past_due", "suspended", "cancelled", "pending"})


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def is_billable_session(session_id: str, channel: str = "") -> bool:
    sid = (session_id or "").strip().lower()
    if not sid or sid in _RESERVED_EXACT:
        return False
    if any(sid.startswith(p) for p in _RESERVED_PREFIXES) or "prewarm" in sid:
        return False
    ch = (channel or "").strip().lower()
    if ch in {"dashboard_preview", "internal", "ops"}:
        return False
    return True


def _compute_limit(base: int, extra_w: int, extra_wa: int, bonus: int = 250) -> int:
    return int(base) + (int(extra_w) + int(extra_wa)) * int(bonus)


async def _get_subscription(conn, tenant_id: str):
    return await conn.fetchrow(
        """
        SELECT ts.*, sp.conversation_limit, sp.addon_conversation_bonus
        FROM tenant_subscriptions ts
        JOIN subscription_plans sp ON sp.id = ts.plan_id
        WHERE ts.tenant_id = $1
        """,
        tenant_id,
    )


_WHATSAPP_LINKS_AVAILABLE: bool | None = None


async def _resolve_billable_key(conn, tenant_id: str, session_id: str) -> str:
    """Map website session → WhatsApp billable key when a link table exists.

    Missing optional tables must never abort the outer metering transaction.
    """
    global _WHATSAPP_LINKS_AVAILABLE
    if _WHATSAPP_LINKS_AVAILABLE is False:
        return session_id

    try:
        # Nested transaction => SAVEPOINT so a missing-table error does not
        # poison the parent transaction and skip usage inserts.
        async with conn.transaction():
            row = await conn.fetchrow(
                """
                SELECT wa_session_id FROM whatsapp_session_bridge
                WHERE tenant_id = $1 AND website_session_id = $2 LIMIT 1
                """,
                tenant_id,
                session_id,
            )
        _WHATSAPP_LINKS_AVAILABLE = True
        if row and row["wa_session_id"]:
            return str(row["wa_session_id"])
    except Exception as exc:
        msg = str(exc).lower()
        if "whatsapp_session_bridge" in msg or "whatsapp_session_links" in msg or "does not exist" in msg:
            _WHATSAPP_LINKS_AVAILABLE = False
        logger.debug(
            "whatsapp_session_bridge unavailable tenant=%s err=%s",
            tenant_id,
            exc,
        )
    return session_id


async def check_subscription_allows_chat(tenant_id: str) -> dict[str, Any]:
    try:
        pool = await get_pool()
        async with pool.acquire() as conn:
            sub = await _get_subscription(conn, tenant_id)
            if not sub:
                return {"allowed": False, "reason": "no_subscription"}
            if sub.get("is_internal"):
                return {"allowed": True, "reason": "internal"}
            status = str(sub.get("status") or "").lower()
            if status in ACTIVE_STATUSES:
                return {"allowed": True, "reason": status}
            return {"allowed": False, "reason": status}
    except Exception as exc:
        # Missing tables / transient DB errors must not crash the SSE stream.
        logger.warning("check_subscription_allows_chat failed tenant=%s err=%s", tenant_id, exc)
        return {"allowed": True, "reason": "billing_unavailable_pass"}


async def register_conversation(
    *,
    tenant_id: str,
    session_id: str,
    channel: str = "website",
) -> dict[str, Any]:
    if not is_billable_session(session_id, channel):
        return {"allowed": True, "reason": "excluded", "is_new": False}

    try:
        return await _register_conversation_inner(
            tenant_id=tenant_id,
            session_id=session_id,
            channel=channel,
        )
    except Exception as exc:
        logger.warning("register_conversation failed tenant=%s err=%s", tenant_id, exc)
        # Infra/schema issues must not block chat for paying customers.
        return {"allowed": True, "reason": "billing_unavailable_pass", "is_new": False}


async def _register_conversation_inner(
    *,
    tenant_id: str,
    session_id: str,
    channel: str = "website",
) -> dict[str, Any]:
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            sub = await _get_subscription(conn, tenant_id)
            if not sub:
                return {"allowed": False, "reason": "no_subscription", "is_new": False}
            if sub.get("is_internal"):
                return {"allowed": True, "reason": "internal", "is_new": False}

            status = str(sub.get("status") or "").lower()
            period_start = sub.get("period_start") or _utcnow()
            period_end = sub.get("period_end") or (_utcnow() + timedelta(days=30))
            limit = _compute_limit(
                sub["conversation_limit"],
                sub.get("extra_website_count", 0),
                sub.get("extra_whatsapp_count", 0),
                sub.get("addon_conversation_bonus", 250),
            )

            period = await conn.fetchrow(
                """
                INSERT INTO conversation_usage_periods
                    (tenant_id, period_start, period_end, limit_snapshot)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (tenant_id, period_start) DO UPDATE
                    SET limit_snapshot = EXCLUDED.limit_snapshot, updated_at = NOW()
                RETURNING used, limit_snapshot
                """,
                tenant_id,
                period_start,
                period_end,
                limit,
            )
            used = int(period["used"])
            billable_key = await _resolve_billable_key(conn, tenant_id, session_id)
            ch_norm = (channel or "website").lower()

            existing = await conn.fetchval(
                """
                SELECT 1 FROM conversation_usage_events
                WHERE tenant_id = $1 AND period_start = $2 AND billable_key = $3
                """,
                tenant_id,
                period_start,
                billable_key,
            )
            if existing:
                return {"allowed": True, "reason": "already_counted", "is_new": False}

            would_be_overage = used >= limit
            if would_be_overage and status in BLOCKING_STATUSES:
                return {"allowed": False, "reason": status, "is_new": False}

            website_inc = 1 if ch_norm in {"website", "website_bot", "web"} else 0
            whatsapp_inc = 1 if ch_norm in {"whatsapp", "whatsapp_bot", "wa"} else 0
            overage_inc = 1 if would_be_overage else 0

            inserted = await conn.fetchval(
                """
                INSERT INTO conversation_usage_events
                    (tenant_id, period_start, billable_key, session_id, channel, is_overage)
                VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (tenant_id, period_start, billable_key) DO NOTHING
                RETURNING id
                """,
                tenant_id,
                period_start,
                billable_key,
                session_id,
                ch_norm,
                would_be_overage,
            )
            if not inserted:
                return {"allowed": True, "reason": "already_counted", "is_new": False}

            await conn.execute(
                """
                UPDATE conversation_usage_periods
                SET used = used + 1,
                    overage_count = overage_count + $3,
                    website_count = website_count + $4,
                    whatsapp_count = whatsapp_count + $5,
                    updated_at = NOW()
                WHERE tenant_id = $1 AND period_start = $2
                """,
                tenant_id,
                period_start,
                overage_inc,
                website_inc,
                whatsapp_inc,
            )
            return {
                "allowed": True,
                "reason": "overage" if would_be_overage else "included",
                "is_new": True,
                "used": used + 1,
                "limit": limit,
            }
