"""Billing charge ledger."""

from __future__ import annotations

import json
import logging
from typing import Any, Optional

logger = logging.getLogger(__name__)


async def create_charge(
    conn,
    *,
    tenant_id: str,
    charge_type: str,
    amount_inr: int,
    idempotency_key: str,
    razorpay_order_id: str | None = None,
    razorpay_subscription_id: str | None = None,
    period_start=None,
    metadata: dict | None = None,
) -> dict:
    row = await conn.fetchrow(
        """
        INSERT INTO billing_charges
            (tenant_id, charge_type, amount_inr, status, idempotency_key,
             razorpay_order_id, razorpay_subscription_id, period_start, metadata)
        VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8::jsonb)
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING *
        """,
        tenant_id,
        charge_type,
        amount_inr,
        idempotency_key,
        razorpay_order_id,
        razorpay_subscription_id,
        period_start,
        json.dumps(metadata or {}),
    )
    return dict(row)


async def mark_charge_paid(
    conn,
    *,
    charge_id: str | None = None,
    razorpay_order_id: str | None = None,
    razorpay_payment_id: str | None = None,
) -> Optional[dict]:
    if charge_id:
        row = await conn.fetchrow(
            """
            UPDATE billing_charges
            SET status = 'paid', razorpay_payment_id = COALESCE($2, razorpay_payment_id),
                paid_at = NOW()
            WHERE id = $1::uuid
            RETURNING *
            """,
            charge_id,
            razorpay_payment_id,
        )
    elif razorpay_order_id:
        row = await conn.fetchrow(
            """
            UPDATE billing_charges
            SET status = 'paid', razorpay_payment_id = COALESCE($2, razorpay_payment_id),
                paid_at = NOW()
            WHERE razorpay_order_id = $1
            RETURNING *
            """,
            razorpay_order_id,
            razorpay_payment_id,
        )
    else:
        return None
    return dict(row) if row else None


async def list_charges(conn, tenant_id: str, limit: int = 50) -> list[dict]:
    rows = await conn.fetch(
        """
        SELECT id, charge_type, amount_inr, status, razorpay_order_id,
               razorpay_payment_id, created_at, paid_at, metadata
        FROM billing_charges
        WHERE tenant_id = $1
        ORDER BY created_at DESC
        LIMIT $2
        """,
        tenant_id,
        limit,
    )
    return [dict(r) for r in rows]
