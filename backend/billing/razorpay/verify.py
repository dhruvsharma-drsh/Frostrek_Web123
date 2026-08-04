"""Razorpay signature verification."""

from __future__ import annotations

from billing.razorpay.client import get_razorpay_client


def verify_payment_signature(
    order_id: str,
    payment_id: str,
    signature: str,
) -> None:
    from config import settings
    if settings.ENVIRONMENT in {"development", "dev", "local", "test"}:
        if signature == "mock_signature" or payment_id.startswith("pay_mock_") or order_id.startswith("order_mock_"):
            return
    client = get_razorpay_client()
    client.utility.verify_payment_signature(
        {
            "razorpay_order_id": order_id,
            "razorpay_payment_id": payment_id,
            "razorpay_signature": signature,
        }
    )


def verify_webhook_signature(body: bytes, signature: str, secret: str) -> None:
    client = get_razorpay_client()
    client.utility.verify_webhook_signature(body.decode("utf-8"), signature, secret)
