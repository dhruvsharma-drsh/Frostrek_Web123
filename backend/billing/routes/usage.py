"""Usage and charge history."""

from __future__ import annotations

import jwt
from fastapi import APIRouter, HTTPException, Request

from billing.ledger import list_charges
from billing.usage import get_usage_summary
from config import settings
from db_config import get_pool

router = APIRouter()


def _tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail="Invalid token")
        return str(tenant_id)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")


@router.get("/usage")
async def billing_usage(request: Request):
    tenant_id = _tenant_id(request)
    summary = await get_usage_summary(tenant_id)
    if not summary:
        return {"usage": None}
    sub = summary.get("subscription") or {}
    used = summary.get("used", 0)
    limit = summary.get("limit", 0)
    overage = summary.get("overage_count", 0)
    rate = int(sub.get("overage_rate_inr") or 0)
    return {
        "usage": {
            "used": used,
            "limit": limit,
            "remaining": max(0, limit - used),
            "overage_count": overage,
            "overage_estimate_inr": overage * rate,
            "website_count": summary.get("website_count", 0),
            "whatsapp_count": summary.get("whatsapp_count", 0),
            "period_start": summary.get("period_start"),
            "period_end": summary.get("period_end"),
        }
    }


@router.get("/charges")
async def billing_charges(request: Request):
    tenant_id = _tenant_id(request)
    pool = await get_pool()
    async with pool.acquire() as conn:
        charges = await list_charges(conn, tenant_id)
    return {"charges": charges}
