"""GET /billing/plans"""

from __future__ import annotations

from fastapi import APIRouter

from billing.plans import plan_to_dict
from db_config import get_pool

router = APIRouter()


@router.get("/plans")
async def list_plans():
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT * FROM subscription_plans
            WHERE is_active = TRUE
            ORDER BY monthly_retainer_inr ASC
            """
        )
    return {"plans": [plan_to_dict(r) for r in rows]}
