"""Idempotent Razorpay webhook processing."""

from __future__ import annotations

import json
import logging
from typing import Any

from billing.ledger import create_charge, mark_charge_paid
from billing.subscriptions import (
    activate_subscription,
    ensure_subscription_for_setup,
    increment_addon,
    mark_setup_paid,
    renew_period,
    set_subscription_status,
)

logger = logging.getLogger(__name__)


async def _record_webhook(conn, event_id: str, event_type: str, payload: dict) -> bool:
    try:
        await conn.execute(
            """
            INSERT INTO billing_webhook_events (event_id, event_type, payload)
            VALUES ($1, $2, $3::jsonb)
            """,
            event_id,
            event_type,
            json.dumps(payload),
        )
        return True
    except Exception:
        return False


def _tenant_from_payload(payload: dict) -> str | None:
    entity = payload.get("payload", {})
    for key in ("subscription", "payment", "order"):
        block = entity.get(f"{key}.entity") or entity.get(key, {}).get("entity")
        if isinstance(block, dict):
            notes = block.get("notes") or {}
            tid = notes.get("tenant_id")
            if tid:
                return str(tid)
    return None


async def handle_webhook_event(conn, event: dict) -> dict:
    event_id = str(event.get("event_id") or event.get("id") or "")
    event_type = str(event.get("event") or "")
    if not event_id:
        return {"ok": False, "reason": "missing_event_id"}

    if not await _record_webhook(conn, event_id, event_type, event):
        return {"ok": True, "reason": "duplicate"}

    tenant_id = _tenant_from_payload(event)
    payload = event.get("payload", {})

    if event_type == "payment.captured":
        payment = payload.get("payment", {}).get("entity", {})
        order_id = payment.get("order_id")
        payment_id = payment.get("id")
        notes = payment.get("notes") or {}
        charge_type = notes.get("charge_type", "")
        tid = tenant_id or notes.get("tenant_id")
        if order_id and tid:
            await mark_charge_paid(
                conn,
                razorpay_order_id=order_id,
                razorpay_payment_id=payment_id,
            )
            if charge_type == "setup":
                await ensure_subscription_for_setup(conn, str(tid))
                await mark_setup_paid(conn, str(tid))
            elif charge_type == "addon_website":
                await increment_addon(conn, str(tid), "website")
            elif charge_type == "addon_whatsapp":
                await increment_addon(conn, str(tid), "whatsapp")

    elif event_type in ("subscription.activated", "subscription.charged"):
        sub_entity = payload.get("subscription", {}).get("entity", {})
        sub_id = sub_entity.get("id")
        notes = sub_entity.get("notes") or {}
        tid = tenant_id or notes.get("tenant_id")
        if tid and sub_id:
            if event_type == "subscription.activated":
                await activate_subscription(conn, str(tid), sub_id)
            else:
                await renew_period(conn, str(tid))
                amount = int((sub_entity.get("plan_id") and 0) or 0)
                await create_charge(
                    conn,
                    tenant_id=str(tid),
                    charge_type="retainer",
                    amount_inr=amount or 0,
                    idempotency_key=f"retainer:{event_id}",
                    razorpay_subscription_id=sub_id,
                )

    elif event_type in ("subscription.pending", "payment.failed"):
        if tenant_id:
            await set_subscription_status(conn, tenant_id, "past_due")

    elif event_type == "subscription.halted":
        if tenant_id:
            await set_subscription_status(conn, tenant_id, "suspended")

    elif event_type == "subscription.cancelled":
        if tenant_id:
            await set_subscription_status(conn, tenant_id, "cancelled")

    return {"ok": True, "event_type": event_type}
