"""Billing background jobs: overage settlement and past-due escalation."""

from __future__ import annotations

import logging
import os
from datetime import timedelta

from billing.ledger import create_charge
from billing.razorpay.orders import create_order
from db_config import get_pool

logger = logging.getLogger(__name__)

GRACE_DAYS = int(os.getenv("BILLING_PAST_DUE_GRACE_DAYS", "3"))


async def run_overage_settlement() -> int:
    """Create overage orders for ended periods with unpaid overage."""
    pool = await get_pool()
    created = 0
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT cup.tenant_id, cup.period_start, cup.overage_count, sp.overage_rate_inr
            FROM conversation_usage_periods cup
            JOIN tenant_subscriptions ts ON ts.tenant_id = cup.tenant_id
            JOIN subscription_plans sp ON sp.id = ts.plan_id
            WHERE cup.period_end < NOW()
              AND cup.overage_count > 0
              AND NOT EXISTS (
                SELECT 1 FROM billing_charges bc
                WHERE bc.tenant_id = cup.tenant_id
                  AND bc.charge_type = 'overage'
                  AND bc.period_start = cup.period_start
                  AND bc.status IN ('pending', 'paid')
              )
            """
        )
        for row in rows:
            amount = int(row["overage_count"]) * int(row["overage_rate_inr"])
            if amount <= 0:
                continue
            idem = f"overage:{row['tenant_id']}:{row['period_start'].isoformat()}"
            order = create_order(
                amount_inr=amount,
                tenant_id=row["tenant_id"],
                receipt_prefix="overage",
                notes={"charge_type": "overage"},
            )
            await create_charge(
                conn,
                tenant_id=row["tenant_id"],
                charge_type="overage",
                amount_inr=amount,
                idempotency_key=idem,
                razorpay_order_id=order["id"],
                period_start=row["period_start"],
                metadata={"overage_count": int(row["overage_count"])},
            )
            created += 1
    logger.info("overage_settlement created=%d", created)
    return created


async def run_past_due_escalator() -> int:
    """Suspend subscriptions past grace period."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        result = await conn.execute(
            """
            UPDATE tenant_subscriptions
            SET status = 'suspended', updated_at = NOW()
            WHERE status = 'past_due'
              AND past_due_since IS NOT NULL
              AND past_due_since < NOW() - make_interval(days => $1)
            """,
            GRACE_DAYS,
        )
    count = int(result.split()[-1]) if result else 0
    logger.info("past_due_escalator suspended=%d", count)
    return count
