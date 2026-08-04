"""Plan catalog constants and helpers."""

from __future__ import annotations

from typing import Any

PLAN_CODES = ("growth", "dominance")

BLOCKING_STATUSES = frozenset({"past_due", "suspended", "cancelled", "pending"})
ACTIVE_STATUSES = frozenset({"active", "trialing"})


def compute_conversation_limit(
    base_limit: int,
    extra_website: int,
    extra_whatsapp: int,
    addon_bonus: int = 250,
) -> int:
    return int(base_limit) + (int(extra_website) + int(extra_whatsapp)) * int(addon_bonus)


def plan_to_dict(row: Any) -> dict:
    if row is None:
        return {}
    return {
        "id": str(row["id"]),
        "code": row["code"],
        "name": row["name"],
        "setup_fee_inr": int(row["setup_fee_inr"]),
        "monthly_retainer_inr": int(row["monthly_retainer_inr"]),
        "conversation_limit": int(row["conversation_limit"]),
        "overage_rate_inr": int(row["overage_rate_inr"]),
        "included_website": int(row["included_website"]),
        "included_whatsapp": int(row["included_whatsapp"]),
        "includes_analytics": bool(row["includes_analytics"]),
        "addon_conversation_bonus": int(row["addon_conversation_bonus"]),
        "addon_price_inr": int(row["addon_price_inr"]),
        "razorpay_plan_id": row.get("razorpay_plan_id"),
    }
