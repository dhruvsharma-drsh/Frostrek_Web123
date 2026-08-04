"""Subscription entitlement checks."""

from __future__ import annotations

from typing import Any, Optional

from billing.plans import ACTIVE_STATUSES, BLOCKING_STATUSES, compute_conversation_limit, plan_to_dict


async def get_tenant_subscription(conn, tenant_id: str) -> Optional[dict]:
    row = await conn.fetchrow(
        """
        SELECT ts.*, sp.code AS plan_code, sp.name AS plan_name,
               sp.setup_fee_inr, sp.monthly_retainer_inr, sp.conversation_limit,
               sp.overage_rate_inr, sp.included_website, sp.included_whatsapp,
               sp.includes_analytics, sp.addon_conversation_bonus, sp.addon_price_inr,
               sp.razorpay_plan_id
        FROM tenant_subscriptions ts
        JOIN subscription_plans sp ON sp.id = ts.plan_id
        WHERE ts.tenant_id = $1
        """,
        tenant_id,
    )
    if not row:
        return None
    sub = dict(row)
    sub["conversation_limit_effective"] = compute_conversation_limit(
        sub["conversation_limit"],
        sub.get("extra_website_count", 0),
        sub.get("extra_whatsapp_count", 0),
        sub.get("addon_conversation_bonus", 250),
    )
    return sub


def subscription_allows_chat(sub: Optional[dict]) -> tuple[bool, str]:
    if not sub:
        return False, "no_subscription"
    if sub.get("is_internal"):
        return True, "internal"
    status = str(sub.get("status") or "").lower()
    if status in ACTIVE_STATUSES:
        return True, status
    if status in BLOCKING_STATUSES:
        return False, status
    return False, status or "unknown"


def blocks_new_conversations(sub: Optional[dict]) -> bool:
    if not sub:
        return True
    if sub.get("is_internal"):
        return False
    status = str(sub.get("status") or "").lower()
    return status in {"past_due", "suspended", "cancelled", "pending"}


def channel_allowed(sub: Optional[dict], channel: str, active_count: int) -> bool:
    if not sub:
        return False
    if sub.get("is_internal"):
        return True
    ch = (channel or "").strip().lower()
    if ch in {"website", "website_bot", "web"}:
        allowed = 1 + int(sub.get("extra_website_count") or 0)
    elif ch in {"whatsapp", "whatsapp_bot", "wa"}:
        allowed = 1 + int(sub.get("extra_whatsapp_count") or 0)
    else:
        allowed = 1
    return active_count < allowed


def has_analytics(sub: Optional[dict]) -> bool:
    if not sub:
        return False
    if sub.get("is_internal"):
        return True
    return bool(sub.get("includes_analytics"))
