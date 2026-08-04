"""Subscription lifecycle helpers."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def get_plan_by_code(conn, code: str):
    return await conn.fetchrow(
        "SELECT * FROM subscription_plans WHERE code = $1 AND is_active = TRUE",
        code.lower(),
    )


async def ensure_tenant_subscription_row(conn, tenant_id: str, plan_id: str) -> dict:
    row = await conn.fetchrow(
        """
        INSERT INTO tenant_subscriptions (tenant_id, plan_id, status)
        VALUES ($1, $2::uuid, 'pending')
        ON CONFLICT (tenant_id) DO UPDATE SET updated_at = NOW()
        RETURNING *
        """,
        tenant_id,
        plan_id,
    )
    return dict(row)


async def ensure_subscription_for_setup(conn, tenant_id: str, plan_code: str = "growth") -> dict:
    """Create a pending subscription row if missing so setup_paid_at can persist."""
    existing = await conn.fetchrow(
        "SELECT * FROM tenant_subscriptions WHERE tenant_id = $1",
        tenant_id,
    )
    if existing:
        return dict(existing)
    plan = await get_plan_by_code(conn, plan_code)
    if not plan:
        plan = await conn.fetchrow(
            "SELECT * FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_retainer_inr ASC LIMIT 1"
        )
    if not plan:
        raise ValueError("No subscription plans configured")
    return await ensure_tenant_subscription_row(conn, tenant_id, str(plan["id"]))


async def mark_setup_paid(conn, tenant_id: str) -> None:
    await ensure_subscription_for_setup(conn, tenant_id)
    await conn.execute(
        """
        UPDATE tenant_subscriptions
        SET setup_paid_at = COALESCE(setup_paid_at, NOW()), updated_at = NOW()
        WHERE tenant_id = $1
        """,
        tenant_id,
    )


async def tenant_has_paid_setup(conn, tenant_id: str) -> bool:
    sub = await conn.fetchrow(
        """
        SELECT setup_paid_at, setup_waived
        FROM tenant_subscriptions
        WHERE tenant_id = $1
        """,
        tenant_id,
    )
    if sub and (sub["setup_paid_at"] or sub["setup_waived"]):
        return True
    paid = await conn.fetchval(
        """
        SELECT 1 FROM billing_charges
        WHERE tenant_id = $1
          AND charge_type = 'setup'
          AND status = 'paid'
        LIMIT 1
        """,
        tenant_id,
    )
    if paid:
        await mark_setup_paid(conn, tenant_id)
        return True
    return False


async def activate_subscription(
    conn,
    tenant_id: str,
    razorpay_subscription_id: str,
    razorpay_customer_id: str | None = None,
    period_start: datetime | None = None,
    period_end: datetime | None = None,
) -> None:
    now = _utcnow()
    start = period_start or now
    end = period_end or (now + timedelta(days=30))
    await conn.execute(
        """
        UPDATE tenant_subscriptions
        SET status = 'active',
            razorpay_subscription_id = $2,
            razorpay_customer_id = COALESCE($3, razorpay_customer_id),
            period_start = $4,
            period_end = $5,
            past_due_since = NULL,
            updated_at = NOW()
        WHERE tenant_id = $1
        """,
        tenant_id,
        razorpay_subscription_id,
        razorpay_customer_id,
        start,
        end,
    )


async def sync_pending_subscription_from_razorpay(conn, tenant_id: str) -> dict | None:
    """If local status is pending but Razorpay already activated, mark active.

    Local webhooks often never arrive in dev, so checkout verify + GET /subscription
    use this as a heal path.
    """
    row = await conn.fetchrow(
        """
        SELECT status, razorpay_subscription_id
        FROM tenant_subscriptions
        WHERE tenant_id = $1
        """,
        tenant_id,
    )
    if not row or not row["razorpay_subscription_id"]:
        return None
    if str(row["status"] or "").lower() in ("active", "trialing"):
        return None

    from billing.razorpay.subscriptions import (
        fetch_subscription,
        is_razorpay_subscription_active,
    )

    try:
        rz = fetch_subscription(str(row["razorpay_subscription_id"]))
    except Exception as exc:
        logger.warning("Razorpay subscription fetch failed for %s: %s", tenant_id, exc)
        return None

    if not is_razorpay_subscription_active(rz):
        return None

    start = None
    end = None
    if rz.get("current_start"):
        start = datetime.fromtimestamp(int(rz["current_start"]), tz=timezone.utc)
    if rz.get("current_end"):
        end = datetime.fromtimestamp(int(rz["current_end"]), tz=timezone.utc)

    await activate_subscription(
        conn,
        tenant_id,
        str(row["razorpay_subscription_id"]),
        razorpay_customer_id=rz.get("customer_id"),
        period_start=start,
        period_end=end,
    )
    return rz


async def renew_period(conn, tenant_id: str) -> None:
    now = _utcnow()
    period_end = now + timedelta(days=30)
    await conn.execute(
        """
        UPDATE tenant_subscriptions
        SET status = 'active',
            period_start = $2,
            period_end = $3,
            past_due_since = NULL,
            updated_at = NOW()
        WHERE tenant_id = $1
        """,
        tenant_id,
        now,
        period_end,
    )


async def set_subscription_status(conn, tenant_id: str, status: str) -> None:
    if status == "past_due":
        await conn.execute(
            """
            UPDATE tenant_subscriptions
            SET status = $2, past_due_since = COALESCE(past_due_since, NOW()), updated_at = NOW()
            WHERE tenant_id = $1
            """,
            tenant_id,
            status,
        )
    else:
        await conn.execute(
            """
            UPDATE tenant_subscriptions
            SET status = $2, past_due_since = NULL, updated_at = NOW()
            WHERE tenant_id = $1
            """,
            tenant_id,
            status,
        )


async def increment_addon(conn, tenant_id: str, addon_type: str) -> None:
    col = "extra_website_count" if addon_type == "website" else "extra_whatsapp_count"
    await conn.execute(
        f"""
        UPDATE tenant_subscriptions
        SET {col} = {col} + 1, updated_at = NOW()
        WHERE tenant_id = $1
        """,
        tenant_id,
    )
