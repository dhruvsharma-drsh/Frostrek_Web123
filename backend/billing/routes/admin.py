"""Admin billing operations."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from billing.subscriptions import (
    ensure_tenant_subscription_row,
    get_plan_by_code,
    set_subscription_status,
)
from config import settings
from db_config import get_pool

router = APIRouter()

ALLOWED_SUB_STATUSES = frozenset(
    {"pending", "active", "trialing", "past_due", "suspended", "cancelled"}
)


class AdminAssignPlan(BaseModel):
    tenant_id: str
    plan_code: str
    waive_setup: bool = False
    internal: bool = False


class AdminSetStatus(BaseModel):
    tenant_id: str
    status: str
    # When suspending billing, optionally also freeze the tenant account login surface
    also_suspend_account: bool = False
    # When reactivating billing to active, optionally restore tenants.status
    also_activate_account: bool = False


def _require_admin(request: Request) -> None:
    admin_key = request.headers.get("X-Super-Admin-Key") or request.headers.get(
        "x-super-admin-key", ""
    )
    if not admin_key or admin_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")


@router.post("/admin/run-jobs")
async def admin_run_jobs(request: Request):
    _require_admin(request)
    from billing.jobs import run_overage_settlement, run_past_due_escalator

    overage = await run_overage_settlement()
    suspended = await run_past_due_escalator()
    return {"overage_orders_created": overage, "suspended": suspended}


@router.post("/admin/assign-plan")
async def admin_assign_plan(request: Request, body: AdminAssignPlan):
    _require_admin(request)

    pool = await get_pool()
    async with pool.acquire() as conn:
        plan = await get_plan_by_code(conn, body.plan_code)
        if not plan:
            raise HTTPException(status_code=404, detail="Plan not found")
        await ensure_tenant_subscription_row(conn, body.tenant_id, str(plan["id"]))
        await conn.execute(
            """
            UPDATE tenant_subscriptions
            SET plan_id = $2::uuid,
                status = 'active',
                setup_waived = $3,
                is_internal = $4,
                setup_paid_at = CASE WHEN $3 THEN NOW() ELSE setup_paid_at END,
                period_start = COALESCE(period_start, NOW()),
                period_end = COALESCE(period_end, NOW() + INTERVAL '30 days'),
                updated_at = NOW()
            WHERE tenant_id = $1
            """,
            body.tenant_id,
            str(plan["id"]),
            body.waive_setup,
            body.internal,
        )
        # Ensure a usage period row exists for the current cycle
        row = await conn.fetchrow(
            """
            SELECT period_start, period_end
            FROM tenant_subscriptions
            WHERE tenant_id = $1
            """,
            body.tenant_id,
        )
        if row and row["period_start"]:
            await conn.execute(
                """
                INSERT INTO conversation_usage_periods
                    (tenant_id, period_start, period_end, limit_snapshot, used, overage_count)
                VALUES ($1, $2, $3, $4, 0, 0)
                ON CONFLICT (tenant_id, period_start) DO UPDATE
                SET limit_snapshot = EXCLUDED.limit_snapshot,
                    period_end = EXCLUDED.period_end
                """,
                body.tenant_id,
                row["period_start"],
                row["period_end"],
                int(plan.get("conversation_limit") or 0),
            )
    return {"success": True, "plan_code": body.plan_code, "status": "active"}


@router.post("/admin/set-status")
async def admin_set_subscription_status(request: Request, body: AdminSetStatus):
    """Manually set billing subscription status (suspend / reactivate / past_due / cancel)."""
    _require_admin(request)

    status = (body.status or "").strip().lower()
    if status not in ALLOWED_SUB_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status. Allowed: {', '.join(sorted(ALLOWED_SUB_STATUSES))}",
        )

    pool = await get_pool()
    async with pool.acquire() as conn:
        exists = await conn.fetchval(
            "SELECT 1 FROM tenants WHERE tenant_id = $1",
            body.tenant_id,
        )
        if not exists:
            raise HTTPException(status_code=404, detail="Tenant not found")

        sub = await conn.fetchval(
            "SELECT 1 FROM tenant_subscriptions WHERE tenant_id = $1",
            body.tenant_id,
        )
        if not sub:
            raise HTTPException(
                status_code=404,
                detail="No subscription row. Assign a plan first.",
            )

        await set_subscription_status(conn, body.tenant_id, status)

        if status == "suspended" and body.also_suspend_account:
            await conn.execute(
                """
                UPDATE tenants
                SET status = 'suspended', updated_at = NOW()
                WHERE tenant_id = $1
                """,
                body.tenant_id,
            )
        elif status == "active" and body.also_activate_account:
            await conn.execute(
                """
                UPDATE tenants
                SET status = 'active', updated_at = NOW()
                WHERE tenant_id = $1
                """,
                body.tenant_id,
            )

    return {"success": True, "tenant_id": body.tenant_id, "status": status}
