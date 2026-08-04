"""Super-admin APIs for fleet bot health monitoring."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Query

from config import settings
from services.tenant_health import (
    fetch_health_overview,
    fetch_health_tenants,
    fetch_tenant_health_detail,
)

router = APIRouter(prefix="/super/health", tags=["super_health"])


def _require_super_admin(key: Optional[str]) -> None:
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")


@router.get("/overview")
async def get_health_overview(x_super_admin_key: Optional[str] = Header(None)):
    _require_super_admin(x_super_admin_key)
    return fetch_health_overview()


@router.get("/tenants")
async def get_health_tenants(
    status: Optional[str] = Query(None, description="up|slow|down|unknown|all"),
    search: Optional[str] = Query(None),
    x_super_admin_key: Optional[str] = Header(None),
):
    _require_super_admin(x_super_admin_key)
    status_filter = (status or "all").strip().lower()
    if status_filter not in {"all", "up", "slow", "down", "unknown"}:
        raise HTTPException(status_code=400, detail="Invalid status filter")
    return {
        "tenants": fetch_health_tenants(
            status_filter=None if status_filter == "all" else status_filter,
            search=search,
        )
    }


@router.get("/tenants/{tenant_id}")
async def get_health_tenant_detail(
    tenant_id: str,
    limit: int = Query(20, ge=1, le=100),
    x_super_admin_key: Optional[str] = Header(None),
):
    _require_super_admin(x_super_admin_key)
    detail = fetch_tenant_health_detail(tenant_id, limit=limit)
    if not detail:
        raise HTTPException(status_code=404, detail="Tenant not found")
    return detail
