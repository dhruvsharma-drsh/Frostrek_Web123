"""Razorpay webhook endpoint."""

from __future__ import annotations

import json
import os

from fastapi import APIRouter, HTTPException, Request

from billing.razorpay.verify import verify_webhook_signature
from billing.webhooks import handle_webhook_event
from db_config import get_pool

router = APIRouter()


@router.post("/webhooks/razorpay")
async def razorpay_webhook(request: Request):
    body = await request.body()
    signature = request.headers.get("X-Razorpay-Signature", "")
    secret = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")
    if not secret:
        raise HTTPException(status_code=503, detail="Webhook secret not configured")
    try:
        verify_webhook_signature(body, signature, secret)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid signature") from exc

    event = json.loads(body.decode("utf-8"))
    pool = await get_pool()
    async with pool.acquire() as conn:
        result = await handle_webhook_event(conn, event)
    return result
