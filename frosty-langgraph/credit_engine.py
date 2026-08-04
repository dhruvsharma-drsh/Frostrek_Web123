"""
credit_engine.py  —  Frosty SaaS · Atomic Credit Engine
=========================================================
Single source of truth for ALL credit operations.

Rules:
  1. check + deduct happen in ONE atomic transaction (no TOCTOU).
  2. Bot wallet is primary; tenant wallet is fallback.
  3. Deductions are idempotent via session_id dedup.
  4. add_credits keeps tenant_wallet + tenants table in sync.
  5. No GREATEST(0, …) — if balance insufficient, we REJECT.

Used by:
  • frosty-langgraph/credit_utils.py   (chat consumption)
  • backend/middleware/credit_guard.py  (API route guard)
  • backend/routers/billing.py          (purchase / allocation)
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from db_config import get_pool          # asyncpg pool — same as before

logger = logging.getLogger(__name__)

# ── Redis client (lazy singleton) ────────────────────────────────────────────
_redis_client = None
def _get_redis():
    global _redis_client
    if _redis_client is None:
        try:
            import redis
            from config import settings
            _redis_client = redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            _redis_client.ping()
        except Exception:
            _redis_client = None
    return _redis_client

# ── Thresholds (overridable via env) ─────────────────────────────────────────
LOW_CREDIT_THRESHOLD  = int(os.getenv("LOW_CREDIT_THRESHOLD",  1_000))
ZERO_CREDIT_THRESHOLD = int(os.getenv("ZERO_CREDIT_THRESHOLD",    10))
FREE_TRIAL_CREDITS    = int(os.getenv("FREE_TRIAL_CREDITS",   10_000))

# credits burned per 1 000 tokens
CREDITS_PER_1K_TOKENS = int(os.getenv("CREDITS_PER_1K_TOKENS", 1))


# ─────────────────────────────────────────────────────────────────────────────
# Internal helpers
# ─────────────────────────────────────────────────────────────────────────────

def _tokens_to_credits(tokens: int) -> int:
    """Round up: 1 credit per 1 000 tokens (ceiling)."""
    if tokens <= 0:
        return 0
    return ((tokens + 999) // 1000) * CREDITS_PER_1K_TOKENS


# ─────────────────────────────────────────────────────────────────────────────
# 1. ATOMIC DEDUCT  (the most critical function)
# ─────────────────────────────────────────────────────────────────────────────

async def atomic_deduct(
    *,
    tenant_id:         str,
    tokens_used:       int = 0,
    model:             str  = "",
    session_id:        str  = "",
    prompt_tokens:     int  = 0,
    completion_tokens: int  = 0,
    bot_id:            str  = "website_bot",   # maps to bot_wallet.bot_id
    action:            Optional[str] = None,
) -> Dict[str, Any]:
    """PAYG retired — no-op. Billing is subscription conversation metering."""
    return {
        "success": True,
        "credits_burned": 0,
        "credits_remaining": 0,
        "wallet_used": "none",
        "reason": "payg_retired",
    }
    pool = await get_pool()  # pragma: no cover
    async with pool.acquire() as conn:
        async with conn.transaction():
            if action:
                row = await conn.fetchrow(
                    "SELECT credits FROM credit_costs WHERE action = $1",
                    action
                )
                credits_cost = row["credits"] if row else 0
            else:
                credits_cost = _tokens_to_credits(tokens_used)

            if credits_cost <= 0:
                return {
                    "success": True,
                    "credits_burned": 0,
                    "credits_remaining": 0,
                    "wallet_used": "none",
                    "reason": "",
                }

            # ── Idempotency check ─────────────────────────────────────────
            if session_id:
                already = await conn.fetchval(
                    """
                    SELECT id FROM credit_transactions
                    WHERE tenant_id       = $1
                      AND session_id      = $2
                      AND transaction_type = 'consumption'
                      AND created_at      >= NOW() - INTERVAL '60 seconds'
                    LIMIT 1
                    """,
                    tenant_id, session_id,
                )
                if already:
                    logger.warning(
                        "atomic_deduct: duplicate session_id=%s for tenant=%s — skipped",
                        session_id, tenant_id,
                    )
                    return {
                        "success": True,
                        "credits_burned": 0,
                        "credits_remaining": -1,   # unknown, safe to proceed
                        "wallet_used": "none",
                        "reason": "idempotent_skip",
                    }

            if bot_id:
                bot_remaining = await conn.fetchval(
                    """
                    UPDATE bot_wallet
                    SET
                        remaining_credits = remaining_credits - $1,
                        spent_credits     = spent_credits     + $1,
                        updated_at        = NOW()
                    WHERE tenant_id       = $2
                      AND bot_id          = $3
                      AND is_paused       = FALSE
                      AND remaining_credits >= $1
                    RETURNING remaining_credits
                    """,
                    credits_cost, tenant_id, bot_id,
                )

                if bot_remaining is not None:
                    # ✅ Deducted from bot wallet
                    wallet_used      = "bot"
                    credits_remaining = int(bot_remaining)
                else:
                    # ❌ Insufficient bot credits — REJECT
                    logger.warning(
                        "atomic_deduct: REJECTED tenant=%s bot=%s cost=%d — insufficient bot credits",
                        tenant_id, bot_id, credits_cost,
                    )
                    return {
                        "success": False,
                        "credits_burned": 0,
                        "credits_remaining": 0,
                        "wallet_used": "none",
                        "reason": "insufficient_bot_credits",
                    }
            else:
                # ── Tenant wallet (non-bot actions) ─────────────────────────
                tenant_remaining = await conn.fetchval(
                    """
                    UPDATE tenant_wallet
                    SET
                        unallocated_credits  = unallocated_credits  - $1,
                        total_credits_spent  = total_credits_spent  + $1,
                        updated_at           = NOW()
                    WHERE tenant_id          = $2
                      AND unallocated_credits >= $1
                    RETURNING unallocated_credits
                    """,
                    credits_cost, tenant_id,
                )

                if tenant_remaining is not None:
                    wallet_used       = "tenant"
                    credits_remaining = int(tenant_remaining)


                else:
                    # ❌ Insufficient tenant credits — REJECT
                    logger.warning(
                        "atomic_deduct: REJECTED tenant=%s cost=%d — insufficient tenant credits",
                        tenant_id, credits_cost,
                    )
                    return {
                        "success": False,
                        "credits_burned": 0,
                        "credits_remaining": 0,
                        "wallet_used": "none",
                        "reason": "insufficient_tenant_credits",
                    }

            # ── Log consumption ───────────────────────────────────────────
            await conn.execute(
                """
                INSERT INTO credit_transactions
                    (tenant_id, bot_id, transaction_type, credits,
                     tokens_used, model, session_id, balance_after, created_at)
                VALUES ($1, $2, 'consumption', $3, $4, $5, $6, $7, NOW())
                """,
                tenant_id, bot_id, -credits_cost,
                tokens_used, model, session_id, credits_remaining,
            )

            # ── Log usage_logs ────────────────────────────────────────────
            await conn.execute(
                """
                INSERT INTO usage_logs
                    (tenant_id, session_id, model,
                     prompt_tokens, completion_tokens, total_tokens, credits_burned)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                """,
                tenant_id, session_id, model,
                prompt_tokens, completion_tokens, tokens_used, credits_cost,
            )

    logger.info(
        "atomic_deduct: OK tenant=%s bot=%s wallet=%s burned=%d remaining=%d",
        tenant_id, bot_id, wallet_used, credits_cost, credits_remaining,
    )

    # ── Invalidate credit check cache after burn ──
    # Delete both the bot-specific key and the tenant-only fallback key
    # to prevent stale cache regardless of how check_credits was called.
    rc = _get_redis()
    if rc:
        try:
            rc.delete(
                f"credit_check:{tenant_id}:{bot_id}",
                f"credit_check:{tenant_id}:tenant",
            )
        except Exception:
            pass

    return {
        "success": True,
        "credits_burned": credits_cost,
        "credits_remaining": credits_remaining,
        "wallet_used": wallet_used,
        "reason": "",
    }


# ─────────────────────────────────────────────────────────────────────────────
# 2. CHECK CREDITS  (read-only, for pre-flight UI / guard checks)
# ─────────────────────────────────────────────────────────────────────────────

_credit_check_memory: dict[str, tuple[float, dict]] = {}
_CREDIT_CHECK_MEM_TTL = 30


async def check_credits(
    tenant_id: str,
    bot_id: Optional[str] = None,
) -> Dict[str, Any]:
    """PAYG retired — always allow. Chat gates use subscription status."""
    return {
        "allowed": True,
        "credits": 0,
        "status": "subscription",
        "warning": "",
        "reply": "",
        "reason": "payg_retired",
    }
    # ── Redis cache check (30s TTL) ──
    import json as _json
    import asyncio as _aio
    rc = _get_redis()
    _cache_key = f"credit_check:{tenant_id}:{bot_id or 'tenant'}"
    if rc:
        try:
            cached = await _aio.to_thread(rc.get, _cache_key)
            if cached:
                return _json.loads(cached)
        except Exception:
            pass

    mem_entry = _credit_check_memory.get(_cache_key)
    if mem_entry:
        ts, data = mem_entry
        if time.time() - ts < _CREDIT_CHECK_MEM_TTL:
            return data
        _credit_check_memory.pop(_cache_key, None)

    pool = await get_pool()
    async with pool.acquire() as conn:
        credits = 0

        if bot_id:
            row = await conn.fetchrow(
                """
                SELECT remaining_credits, is_paused
                FROM bot_wallet
                WHERE tenant_id = $1 AND bot_id = $2
                """,
                tenant_id, bot_id,
            )
            if row:
                if row["is_paused"]:
                    _paused = {
                        "allowed": False,
                        "credits": int(row["remaining_credits"] or 0),
                        "status":  "paused",
                        "warning": "",
                        "reply":   "❌ This bot is currently paused. Please contact support.",
                    }
                    if rc:
                        try:
                            await _aio.to_thread(rc.setex, _cache_key, 10, _json.dumps(_paused))
                        except Exception: pass
                    _credit_check_memory[_cache_key] = (time.time(), _paused)
                    return _paused
                credits = int(row["remaining_credits"] or 0)
            
            effective = credits
        else:
            # Check tenant_wallet for non-bot operations
            tw = await conn.fetchrow(
                "SELECT unallocated_credits FROM tenant_wallet WHERE tenant_id = $1",
                tenant_id,
            )
            effective = int((tw["unallocated_credits"] if tw else 0) or 0)

        if effective < ZERO_CREDIT_THRESHOLD:
            _zero = {
                "allowed": False,
                "credits": effective,
                "status":  "zero",
                "warning": "",
                "reply":   (
                    "❌ This chatbot is out of credits. "
                    "Site owner: please buy more credits from your dashboard."
                ),
            }
            if rc:
                try:
                    await _aio.to_thread(rc.setex, _cache_key, 10, _json.dumps(_zero))
                except Exception: pass
            _credit_check_memory[_cache_key] = (time.time(), _zero)
            return _zero

        if effective < LOW_CREDIT_THRESHOLD:
            _low = {
                "allowed": True,
                "credits": effective,
                "status":  "low",
                "warning": "\n\n⚠️ Credits are running low. Site owner: please refill soon.",
                "reply":   "",
            }
            _credit_check_memory[_cache_key] = (time.time(), _low)
            return _low

        _result = {
            "allowed": True,
            "credits": effective,
            "status":  "ok",
            "warning": "",
            "reply":   "",
        }
        # ── Cache the result (30s TTL) ──
        if rc:
            try:
                await _aio.to_thread(rc.setex, _cache_key, 30, _json.dumps(_result))
            except Exception:
                pass
        _credit_check_memory[_cache_key] = (time.time(), _result)
        return _result


# ─────────────────────────────────────────────────────────────────────────────
# 3. ADD CREDITS  (called by billing router after Razorpay verify)
# ─────────────────────────────────────────────────────────────────────────────

async def add_credits(
    tenant_id:            str,
    credits:              float,
    transaction_type:     str   = "purchase",
    amount_inr:           float = 0.0,
    razorpay_payment_id:  str   = "",
    razorpay_order_id:    str   = "",
    notes:                str   = "",
) -> Dict[str, Any]:
    """PAYG retired — credit top-ups disabled."""
    return {
        "success": False,
        "reason": "payg_retired",
        "message": "Credit purchases removed. Subscribe on Billing.",
        "unallocated_credits": 0,
    }
    pool = await get_pool()  # pragma: no cover
    async with pool.acquire() as conn:
        async with conn.transaction():
            # ── Idempotency: don't double-credit same payment ─────────────
            if razorpay_payment_id:
                already = await conn.fetchval(
                    """
                    SELECT id FROM credit_transactions
                    WHERE tenant_id           = $1
                      AND razorpay_payment_id = $2
                      AND transaction_type    = 'purchase'
                    LIMIT 1
                    """,
                    tenant_id, razorpay_payment_id,
                )
                if already:
                    balance = await conn.fetchval(
                        "SELECT unallocated_credits FROM tenant_wallet WHERE tenant_id = $1",
                        tenant_id,
                    )
                    return {
                        "success":      True,
                        "credits_added": 0,
                        "new_balance":  float(balance or 0),
                        "idempotent":   True,
                    }

            # ── Upsert tenant_wallet ──────────────────────────────────────
            new_unallocated = await conn.fetchval(
                """
                INSERT INTO tenant_wallet
                    (tenant_id, unallocated_credits, total_credits_purchased)
                VALUES ($1, $2, $2)
                ON CONFLICT (tenant_id) DO UPDATE
                SET
                    unallocated_credits    = tenant_wallet.unallocated_credits + $2,
                    total_credits_purchased = tenant_wallet.total_credits_purchased + $2,
                    updated_at             = NOW()
                RETURNING unallocated_credits
                """,
                tenant_id, credits,
            )



            # ── Log transaction ───────────────────────────────────────────
            await conn.execute(
                """
                INSERT INTO credit_transactions
                    (tenant_id, transaction_type, credits, amount_inr,
                     balance_after, razorpay_payment_id, razorpay_order_id,
                     notes, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
                """,
                tenant_id, transaction_type, credits, amount_inr,
                new_unallocated, razorpay_payment_id, razorpay_order_id, notes,
            )

    return {
        "success":      True,
        "credits_added": credits,
        "new_balance":  float(new_unallocated),
        "idempotent":   False,
    }


# ─────────────────────────────────────────────────────────────────────────────
# 4. ALLOCATE / DEALLOCATE  (tenant moves credits from wallet → bot)
# ─────────────────────────────────────────────────────────────────────────────

async def allocate_to_bot(
    tenant_id: str,
    bot_id:    str,
    amount:    int,
) -> Dict[str, Any]:
    """PAYG retired — credit allocation disabled."""
    return {
        "success": False,
        "reason": "payg_retired",
        "message": "Credit allocation removed. Manage your plan on Billing.",
    }

    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():

            # Deduct from tenant_wallet atomically
            new_unallocated = await conn.fetchval(
                """
                UPDATE tenant_wallet
                SET
                    unallocated_credits    = unallocated_credits    - $1,
                    total_credits_allocated = total_credits_allocated + $1,
                    updated_at             = NOW()
                WHERE tenant_id            = $2
                  AND unallocated_credits  >= $1
                RETURNING unallocated_credits
                """,
                amount, tenant_id,
            )

            if new_unallocated is None:
                return {
                    "success": False,
                    "reason":  "insufficient_unallocated_credits",
                }

            # Add to bot_wallet (upsert)
            new_bot_remaining = await conn.fetchval(
                """
                INSERT INTO bot_wallet
                    (tenant_id, bot_id, allocated_credits, remaining_credits)
                VALUES ($1, $2, $3, $3)
                ON CONFLICT (tenant_id, bot_id) DO UPDATE
                SET
                    allocated_credits  = bot_wallet.allocated_credits  + $3,
                    remaining_credits  = bot_wallet.remaining_credits  + $3,
                    updated_at         = NOW()
                RETURNING remaining_credits
                """,
                tenant_id, bot_id, amount,
            )

            # Log allocation transaction
            await conn.execute(
                """
                INSERT INTO credit_transactions
                    (tenant_id, bot_id, transaction_type, credits,
                     balance_after, notes, created_at)
                VALUES ($1, $2, 'allocation', $3, $4,
                        'Allocated to bot', NOW())
                """,
                tenant_id, bot_id, amount, new_bot_remaining,
            )

    return {
        "success":              True,
        "credits_allocated":    amount,
        "bot_remaining":        int(new_bot_remaining),
        "tenant_unallocated":   int(new_unallocated),
    }


async def deallocate_from_bot(
    tenant_id: str,
    bot_id:    str,
    amount:    int,
) -> Dict[str, Any]:
    """PAYG retired — credit deallocation disabled."""
    return {
        "success": False,
        "reason": "payg_retired",
        "message": "Credit allocation removed. Manage your plan on Billing.",
    }


async def get_credit_balance(tenant_id: str) -> Dict[str, Any]:
    """PAYG retired — empty wallet snapshot."""
    return {
        "unallocated_credits": 0,
        "total_purchased": 0,
        "total_allocated": 0,
        "total_spent": 0,
        "bot_wallets": [],
        "reason": "payg_retired",
    }


# ─────────────────────────────────────────────────────────────────────────────
# 6. GET USAGE STATS
# ─────────────────────────────────────────────────────────────────────────────

async def get_usage_stats(tenant_id: str, days: int = 7) -> Dict[str, Any]:
    pool = await get_pool()
    async with pool.acquire() as conn:
        start = datetime.utcnow() - timedelta(days=days)
        rows = await conn.fetch(
            """
            SELECT
                DATE(created_at)                        AS date,
                COUNT(*)                                AS calls,
                COALESCE(SUM(total_tokens),   0)        AS tokens,
                COALESCE(SUM(credits_burned), 0)        AS credits_burned
            FROM usage_logs
            WHERE tenant_id = $1 AND created_at >= $2
            GROUP BY DATE(created_at)
            ORDER BY date
            """,
            tenant_id, start,
        )
    return {"daily": [dict(r) for r in rows]}