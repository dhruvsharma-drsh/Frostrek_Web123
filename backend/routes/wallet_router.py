"""
wallet_router.py — PAYG wallet API retired.

Endpoints kept for frontend compatibility:
  GET  /balance → subscription usage snapshot (no wallet tables)
  POST /allocate, /deallocate, /set-warning-threshold, /unpause-bot → 410
"""

from __future__ import annotations

from typing import Any

import jwt
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from config import settings
from db_config import get_pool

router = APIRouter(tags=["wallet"])

_GONE = {
    "error": "payg_retired",
    "message": "Credit wallets removed. Manage Growth/Dominance on /dashboard/billing.",
}


class AllocateRequest(BaseModel):
    bot_id: str
    credits: Any = None


class DeallocateRequest(BaseModel):
    bot_id: str
    credits: Any = None


class WarningThresholdRequest(BaseModel):
    bot_id: str
    threshold: Any = None


class UnpauseBotRequest(BaseModel):
    bot_id: str


def _get_tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail={"error": "Invalid token payload"})
        return str(tenant_id)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})


async def _subscription_snapshot(tenant_id: str) -> dict:
    """Compatibility shape for old wallet UI — values come from subscription usage."""
    from billing.entitlements import get_tenant_subscription

    pool = await get_pool()
    async with pool.acquire() as conn:
        sub = await get_tenant_subscription(conn, tenant_id)
        used = 0
        limit = int(sub.get("conversation_limit_effective") or 0) if sub else 0
        if sub and sub.get("period_start"):
            row = await conn.fetchrow(
                """
                SELECT used, limit_snapshot
                FROM conversation_usage_periods
                WHERE tenant_id = $1 AND period_start = $2
                """,
                tenant_id,
                sub["period_start"],
            )
            if row:
                used = int(row["used"] or 0)
                limit = int(row["limit_snapshot"] or limit)

    remaining = max(limit - used, 0) if limit else 0
    status = str(sub.get("status") or "none") if sub else "none"
    plan_code = str(sub.get("plan_code") or "") if sub else ""

    return {
        "billing": "subscription",
        "master": {
            "unallocated": 0,
            "total_purchased": 0,
            "total_allocated": 0,
            "total_spent": used,
        },
        "bots": [],
        "subscription": {
            "status": status,
            "plan_code": plan_code,
            "plan_name": sub.get("plan_name") if sub else None,
            "used": used,
            "limit": limit,
            "remaining": remaining,
        },
    }


@router.get("/balance")
async def get_wallet_balance(request: Request):
    tenant_id = _get_tenant_id(request)
    return await _subscription_snapshot(tenant_id)


@router.post("/allocate")
async def allocate_credits(body: AllocateRequest, request: Request):
    raise HTTPException(status_code=410, detail=_GONE)


@router.post("/deallocate")
async def deallocate_credits(body: DeallocateRequest, request: Request):
    raise HTTPException(status_code=410, detail=_GONE)


@router.post("/set-warning-threshold")
async def set_warning_threshold(body: WarningThresholdRequest, request: Request):
    raise HTTPException(status_code=410, detail=_GONE)


@router.post("/unpause-bot")
async def unpause_bot(body: UnpauseBotRequest, request: Request):
    raise HTTPException(status_code=410, detail=_GONE)
