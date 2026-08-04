"""One-time Razorpay orders (setup, addons, overage)."""

from __future__ import annotations

import time
from typing import Any

from billing.razorpay.client import get_razorpay_client


def create_order(
    *,
    amount_inr: int,
    tenant_id: str,
    receipt_prefix: str,
    notes: dict[str, Any] | None = None,
) -> dict:
    from config import settings
    if settings.ENVIRONMENT in {"development", "dev", "local", "test"}:
        import uuid
        return {
            "id": f"order_mock_{uuid.uuid4().hex[:12]}",
            "amount": int(amount_inr) * 100,
            "currency": "INR",
            "receipt": f"{receipt_prefix}_{tenant_id[:12]}_{uuid.uuid4().hex[:6]}",
            "status": "created",
            "notes": {"tenant_id": tenant_id, **(notes or {})},
        }
    client = get_razorpay_client()
    receipt = f"{receipt_prefix}_{tenant_id[:12]}_{int(time.time())}"
    payload = {
        "amount": int(amount_inr) * 100,
        "currency": "INR",
        "receipt": receipt,
        "notes": {"tenant_id": tenant_id, **(notes or {})},
    }
    return client.order.create(payload)
