"""
credit_guard.py  —  backend/middleware
=======================================
Thin wrapper around credit_engine.
All heavy logic lives in credit_engine.py — this file just
re-exports with the same signatures so existing callers don't break.
"""

from __future__ import annotations
from typing import Any, Dict, Optional

from credit_engine import (
    atomic_deduct,
    check_credits       as _check_credits,
    add_credits         as _add_credits,
    get_credit_balance  as _get_credit_balance,
    get_usage_stats     as _get_usage_stats,
)


# ── check_credits ─────────────────────────────────────────────────────────────
# Old signature had feature_name=str|None
# New credit_engine uses bot_id=str|None  — we bridge here.

async def check_credits(
    tenant_id:    str,
    feature_name: Optional[str] = None,
) -> Dict[str, Any]:
    return await _check_credits(
        tenant_id = tenant_id,
        bot_id    = feature_name,          # None → tenant wallet check
    )


# ── burn_credits ──────────────────────────────────────────────────────────────

async def burn_credits(
    tenant_id:         str,
    tokens_used:       int,
    model:             str  = "",
    session_id:        str  = "",
    prompt_tokens:     int  = 0,
    completion_tokens: int  = 0,
    feature_name:      Optional[str] = None,
) -> Dict[str, Any]:
    from fastapi import HTTPException

    result = await atomic_deduct(
        tenant_id         = tenant_id,
        tokens_used       = tokens_used,
        model             = model,
        session_id        = session_id,
        prompt_tokens     = prompt_tokens,
        completion_tokens = completion_tokens,
        bot_id            = feature_name or "website_bot",
    )

    if not result["success"]:
        raise HTTPException(
            status_code = 402,
            detail      = {
                "error":   "insufficient_credits",
                "message": "This bot is out of credits. Please recharge.",
            },
        )

    return result


# ── add_credits ───────────────────────────────────────────────────────────────

async def add_credits(
    tenant_id:           str,
    credits:             int,
    transaction_type:    str   = "purchase",
    amount_inr:          float = 0.0,
    razorpay_payment_id: str   = "",
    razorpay_order_id:   str   = "",
    notes:               str   = "",
) -> Dict[str, Any]:
    return await _add_credits(
        tenant_id           = tenant_id,
        credits             = credits,
        transaction_type    = transaction_type,
        amount_inr          = amount_inr,
        razorpay_payment_id = razorpay_payment_id,
        razorpay_order_id   = razorpay_order_id,
        notes               = notes,
    )


# ── get_credit_balance ────────────────────────────────────────────────────────

async def get_credit_balance(tenant_id: str) -> Dict[str, Any]:
    return await _get_credit_balance(tenant_id)


# ── get_usage_stats ───────────────────────────────────────────────────────────

async def get_usage_stats(tenant_id: str, days: int = 7) -> Dict[str, Any]:
    return await _get_usage_stats(tenant_id, days)
