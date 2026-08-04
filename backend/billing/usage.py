"""Atomic conversation usage metering."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from billing.entitlements import blocks_new_conversations, get_tenant_subscription
from billing.exclusions import is_billable_session
from billing.plans import compute_conversation_limit

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def resolve_billable_key(conn, tenant_id: str, session_id: str) -> str:
    """Use WA link group when website session is linked to WhatsApp."""
    try:
        async with conn.transaction():
            row = await conn.fetchrow(
                """
                SELECT wa_session_id FROM whatsapp_session_links
                WHERE tenant_id = $1 AND website_session_id = $2
                LIMIT 1
                """,
                tenant_id,
                session_id,
            )
        if row and row["wa_session_id"]:
            return str(row["wa_session_id"])
    except Exception as exc:
        logger.debug("whatsapp_session_links unavailable tenant=%s err=%s", tenant_id, exc)
    return session_id


async def _ensure_usage_period(conn, tenant_id: str, sub: dict) -> dict:
    period_start = sub.get("period_start")
    period_end = sub.get("period_end")
    if not period_start or not period_end:
        now = _utcnow()
        period_start = now
        from datetime import timedelta
        period_end = now + timedelta(days=30)

    limit = compute_conversation_limit(
        sub["conversation_limit"],
        sub.get("extra_website_count", 0),
        sub.get("extra_whatsapp_count", 0),
        sub.get("addon_conversation_bonus", 250),
    )

    row = await conn.fetchrow(
        """
        INSERT INTO conversation_usage_periods
            (tenant_id, period_start, period_end, limit_snapshot)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (tenant_id, period_start) DO UPDATE
            SET limit_snapshot = EXCLUDED.limit_snapshot,
                updated_at = NOW()
        RETURNING *
        """,
        tenant_id,
        period_start,
        period_end,
        limit,
    )
    return dict(row)


async def register_conversation(
    *,
    tenant_id: str,
    session_id: str,
    channel: str = "website",
) -> dict[str, Any]:
    """
    Idempotent conversation meter. Returns:
      allowed, reason, is_new, is_overage, used, limit
    """
    if not is_billable_session(session_id, channel):
        return {
            "allowed": True,
            "reason": "excluded",
            "is_new": False,
            "is_overage": False,
            "used": 0,
            "limit": 0,
        }

    from db_config import get_pool

    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            sub = await get_tenant_subscription(conn, tenant_id)
            if not sub:
                return {
                    "allowed": False,
                    "reason": "no_subscription",
                    "is_new": False,
                    "is_overage": False,
                    "used": 0,
                    "limit": 0,
                }

            if sub.get("is_internal"):
                return {
                    "allowed": True,
                    "reason": "internal",
                    "is_new": False,
                    "is_overage": False,
                    "used": 0,
                    "limit": sub.get("conversation_limit_effective", 0),
                }

            period = await _ensure_usage_period(conn, tenant_id, sub)
            period_start = period["period_start"]
            billable_key = await resolve_billable_key(conn, tenant_id, session_id)

            existing = await conn.fetchrow(
                """
                SELECT id FROM conversation_usage_events
                WHERE tenant_id = $1 AND period_start = $2 AND billable_key = $3
                """,
                tenant_id,
                period_start,
                billable_key,
            )
            if existing:
                return {
                    "allowed": True,
                    "reason": "already_counted",
                    "is_new": False,
                    "is_overage": False,
                    "used": int(period["used"]),
                    "limit": int(period["limit_snapshot"]),
                }

            used = int(period["used"])
            limit = int(period["limit_snapshot"])
            would_be_overage = used >= limit

            if would_be_overage and blocks_new_conversations(sub):
                return {
                    "allowed": False,
                    "reason": str(sub.get("status") or "blocked"),
                    "is_new": False,
                    "is_overage": True,
                    "used": used,
                    "limit": limit,
                }

            ch_norm = (channel or "website").lower()
            website_inc = 1 if ch_norm in {"website", "website_bot", "web"} else 0
            whatsapp_inc = 1 if ch_norm in {"whatsapp", "whatsapp_bot", "wa"} else 0
            overage_inc = 1 if would_be_overage else 0

            inserted = await conn.fetchrow(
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
                period = await conn.fetchrow(
                    """
                    SELECT used, limit_snapshot, overage_count
                    FROM conversation_usage_periods
                    WHERE tenant_id = $1 AND period_start = $2
                    """,
                    tenant_id,
                    period_start,
                )
                return {
                    "allowed": True,
                    "reason": "already_counted",
                    "is_new": False,
                    "is_overage": False,
                    "used": int(period["used"]) if period else used,
                    "limit": int(period["limit_snapshot"]) if period else limit,
                }

            updated = await conn.fetchrow(
                """
                UPDATE conversation_usage_periods
                SET used = used + 1,
                    overage_count = overage_count + $4,
                    website_count = website_count + $5,
                    whatsapp_count = whatsapp_count + $6,
                    updated_at = NOW()
                WHERE tenant_id = $1 AND period_start = $2
                RETURNING used, limit_snapshot, overage_count
                """,
                tenant_id,
                period_start,
                billable_key,
                overage_inc,
                website_inc,
                whatsapp_inc,
            )

            return {
                "allowed": True,
                "reason": "overage" if would_be_overage else "included",
                "is_new": True,
                "is_overage": would_be_overage,
                "used": int(updated["used"]),
                "limit": int(updated["limit_snapshot"]),
            }


async def get_usage_summary(tenant_id: str) -> Optional[dict]:
    from db_config import get_pool

    pool = await get_pool()
    async with pool.acquire() as conn:
        sub = await get_tenant_subscription(conn, tenant_id)
        if not sub:
            return None
        period_start = sub.get("period_start")
        if not period_start:
            return {
                "subscription": sub,
                "used": 0,
                "limit": sub.get("conversation_limit_effective", 0),
                "overage_count": 0,
                "website_count": 0,
                "whatsapp_count": 0,
            }
        row = await conn.fetchrow(
            """
            SELECT * FROM conversation_usage_periods
            WHERE tenant_id = $1 AND period_start = $2
            """,
            tenant_id,
            period_start,
        )
        if not row:
            return {
                "subscription": sub,
                "used": 0,
                "limit": sub.get("conversation_limit_effective", 0),
                "overage_count": 0,
                "website_count": 0,
                "whatsapp_count": 0,
            }
        return {
            "subscription": sub,
            "used": int(row["used"]),
            "limit": int(row["limit_snapshot"]),
            "overage_count": int(row["overage_count"]),
            "website_count": int(row["website_count"]),
            "whatsapp_count": int(row["whatsapp_count"]),
            "period_start": row["period_start"],
            "period_end": row["period_end"],
        }
