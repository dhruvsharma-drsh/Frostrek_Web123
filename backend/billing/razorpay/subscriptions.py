"""Razorpay Subscriptions API."""

from __future__ import annotations

import os
from typing import Any

from billing.razorpay.client import get_razorpay_client

# Razorpay statuses that mean the first invoice was paid / sub is usable.
ACTIVE_RAZORPAY_STATUSES = frozenset({"active", "authenticated", "completed"})


def razorpay_plan_id_for_code(plan_code: str, plan_db_row: dict[str, Any] | None = None) -> str:
    from config import settings

    if plan_db_row and plan_db_row.get("razorpay_plan_id"):
        return str(plan_db_row["razorpay_plan_id"]).strip()

    code = plan_code.lower()
    if code == "growth":
        return os.getenv("RAZORPAY_PLAN_GROWTH", "") or settings.RAZORPAY_PLAN_GROWTH or ""
    if code == "dominance":
        return os.getenv("RAZORPAY_PLAN_DOMINANCE", "") or settings.RAZORPAY_PLAN_DOMINANCE or ""
    return ""


def create_subscription(
    *,
    plan_code: str,
    tenant_id: str,
    plan_db_row: dict[str, Any] | None = None,
    customer_notify: int = 1,
    total_count: int = 120,
) -> dict[str, Any]:
    from config import settings
    if settings.ENVIRONMENT in {"development", "dev", "local", "test"}:
        import uuid
        return {
            "id": f"sub_mock_{uuid.uuid4().hex[:12]}",
            "status": "pending",
            "plan_id": razorpay_plan_id_for_code(plan_code) or "plan_mock_id",
            "total_count": total_count,
            "customer_notify": customer_notify,
            "notes": {"tenant_id": tenant_id, "plan_code": plan_code},
        }

    plan_id = razorpay_plan_id_for_code(plan_code, plan_db_row)
    if not plan_id:
        raise ValueError(
            f"Razorpay plan ID is not configured for '{plan_code}'. "
            f"Please set RAZORPAY_PLAN_{plan_code.upper()} in environment variables or database."
        )
    client = get_razorpay_client()
    return client.subscription.create(
        {
            "plan_id": plan_id,
            "total_count": total_count,
            "customer_notify": customer_notify,
            "notes": {"tenant_id": tenant_id, "plan_code": plan_code},
        }
    )


def fetch_subscription(subscription_id: str) -> dict[str, Any]:
    if subscription_id.startswith("sub_mock_"):
        import time
        return {
            "id": subscription_id,
            "status": "active",
            "current_start": int(time.time()),
            "current_end": int(time.time() + 30 * 86400),
            "customer_id": "cust_mock_12345",
            "paid_count": 1,
        }
    client = get_razorpay_client()
    return client.subscription.fetch(subscription_id)


def is_razorpay_subscription_active(rz_sub: dict[str, Any]) -> bool:
    status = str(rz_sub.get("status") or "").lower()
    if status in ACTIVE_RAZORPAY_STATUSES:
        return True
    # First charge completed even if status briefly lags.
    try:
        return int(rz_sub.get("paid_count") or 0) >= 1
    except (TypeError, ValueError):
        return False
