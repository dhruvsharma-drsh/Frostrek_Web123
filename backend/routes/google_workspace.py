"""Tenant Google Workspace API — multi-account calendar sync, rules, event CRUD."""
from __future__ import annotations

from typing import Any, Optional

import jwt
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from config import settings
from logger_config import logger
from services import google_workspace as gw
from services.google_accounts import (
    MAX_GOOGLE_ACCOUNTS,
    count_connected_accounts,
    disconnect_account,
    reorder_accounts,
)

router = APIRouter(prefix="/tenant/google-workspace", tags=["google_workspace"])


def _get_tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tid = payload.get("tenant_id")
        if not tid:
            raise HTTPException(status_code=401, detail="Invalid token payload")
        return str(tid)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")


class RulesPatch(BaseModel):
    booking_calendar_id: Optional[str] = None
    conflict_calendar_ids: Optional[list[str]] = None
    meeting_duration_min: Optional[int] = None
    buffer_before_min: Optional[int] = None
    buffer_after_min: Optional[int] = None
    min_notice_min: Optional[int] = None
    lookahead_days: Optional[int] = None
    public_hours_enabled: Optional[bool] = None
    public_hours_start: Optional[str] = None
    public_hours_end: Optional[str] = None
    public_hours_days: Optional[str] = None
    public_hours_schedule: Optional[dict[str, dict[str, str]]] = None


class CreateEventBody(BaseModel):
    title: str
    start_iso: str
    end_iso: str
    description: str = ""
    attendee_email: Optional[str] = None
    add_meet: bool = True
    calendar_id: Optional[str] = None
    account_id: Optional[str] = None


class PatchEventBody(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    start_iso: Optional[str] = None
    end_iso: Optional[str] = None
    calendar_id: Optional[str] = None
    account_id: Optional[str] = None


class ReorderBody(BaseModel):
    account_ids: list[str]


@router.get("/status")
async def workspace_status(request: Request):
    tenant_id = _get_tenant_id(request)
    return gw.get_status(tenant_id)


@router.post("/sync")
async def workspace_sync(
    request: Request,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    result = gw.sync_workspace(tenant_id, account_id)
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Sync failed"))
    return result


@router.get("/rules")
async def get_rules(
    request: Request,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    return {"rules": gw.get_booking_rules(tenant_id, account_id)}


@router.patch("/rules")
async def patch_rules(
    request: Request,
    body: RulesPatch,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    try:
        rules = gw.update_booking_rules(
            tenant_id, body.model_dump(exclude_none=True), account_id
        )
        return {"success": True, "rules": rules}
    except Exception as e:
        logger.error("patch_rules failed tenant=%s err=%s", tenant_id, e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@router.patch("/accounts/reorder")
async def patch_account_order(request: Request, body: ReorderBody):
    tenant_id = _get_tenant_id(request)
    accounts = reorder_accounts(tenant_id, body.account_ids)
    return {"success": True, "accounts": accounts}


@router.delete("/accounts/{account_id}")
async def delete_account(account_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    ok = disconnect_account(tenant_id, account_id)
    if not ok:
        raise HTTPException(status_code=400, detail="Failed to disconnect account")
    return {"success": True}


@router.get("/busy")
async def get_busy_slots(
    request: Request,
    time_min: str,
    time_max: str,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    result = gw.query_freebusy(tenant_id, time_min, time_max, account_id=account_id)
    if result.get("error"):
        raise HTTPException(status_code=400, detail=result["error"])
    return result


@router.get("/events")
async def get_events(
    request: Request,
    time_min: str,
    time_max: str,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    events = gw.list_events(tenant_id, time_min, time_max, calendar_id, account_id)
    return {"events": events}


@router.post("/events")
async def post_event(request: Request, body: CreateEventBody):
    tenant_id = _get_tenant_id(request)
    result = gw.create_event(
        tenant_id,
        title=body.title,
        start_iso=body.start_iso,
        end_iso=body.end_iso,
        description=body.description,
        attendee_email=body.attendee_email,
        add_meet=body.add_meet,
        calendar_id=body.calendar_id,
        account_id=body.account_id,
    )
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Create failed"))
    return result


@router.patch("/events/{event_id}")
async def patch_event_route(event_id: str, request: Request, body: PatchEventBody):
    tenant_id = _get_tenant_id(request)
    result = gw.patch_event(
        tenant_id,
        event_id,
        calendar_id=body.calendar_id,
        account_id=body.account_id,
        title=body.title,
        description=body.description,
        start_iso=body.start_iso,
        end_iso=body.end_iso,
    )
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Update failed"))
    return result


@router.delete("/events/{event_id}")
async def delete_event_route(
    event_id: str,
    request: Request,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = Query(None),
):
    tenant_id = _get_tenant_id(request)
    result = gw.delete_event(tenant_id, event_id, calendar_id, account_id)
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Delete failed"))
    return result


@router.get("/limits")
async def workspace_limits(request: Request):
    tenant_id = _get_tenant_id(request)
    return {
        "max_accounts": MAX_GOOGLE_ACCOUNTS,
        "connected_count": count_connected_accounts(tenant_id),
        "can_add_more": count_connected_accounts(tenant_id) < MAX_GOOGLE_ACCOUNTS,
    }
