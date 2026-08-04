"""Human handoff HTTP routes (dedicated module so they always mount)."""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import settings
from services import handoff as handoff_service
from utils.auth import (
    get_agent_identity as _get_agent_identity,
    get_tenant_id as _get_tenant_id,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["handoff"])


class HandoffEnqueueBody(BaseModel):
    tenant_id: str
    session_id: str
    channel: str = "web"
    trigger: str = "user_request"
    trigger_meta: Optional[Dict[str, Any]] = None
    request_key: Optional[str] = None
    preview_text: Optional[str] = None


def _require_handoff_secret(request: Request) -> None:
    expected = os.getenv("HANDOFF_ENQUEUE_SECRET", "").strip()
    if not expected:
        env = str(getattr(settings, "ENVIRONMENT", "")).lower()
        if env in {"development", "dev", "local", "test"}:
            return
        raise HTTPException(
            status_code=503,
            detail={"error": "Handoff enqueue secret not configured"},
        )

    header = request.headers.get("X-Handoff-Secret", "").strip()
    if header != expected:
        raise HTTPException(
            status_code=403, detail={"error": "Invalid handoff secret"}
        )


@router.post("/admin/handoff/enqueue")
async def admin_handoff_enqueue(request: Request, body: HandoffEnqueueBody):
    """Server-to-server enqueue called by langgraph."""
    _require_handoff_secret(request)

    tenant_id = (body.tenant_id or "").strip()
    session_id = (body.session_id or "").strip()
    if not tenant_id or not session_id:
        raise HTTPException(
            status_code=422,
            detail={"error": "tenant_id and session_id are required"},
        )

    if not handoff_service.is_handoff_enabled(tenant_id):
        return JSONResponse(
            {"status": "disabled", "tenant_id": tenant_id},
            status_code=202,
        )

    try:
        row = await handoff_service.enqueue_handoff(
            tenant_id=tenant_id,
            session_id=session_id,
            channel=body.channel or "web",
            trigger=body.trigger or "user_request",
            trigger_meta=body.trigger_meta or {},
            request_key=(body.request_key or None),
            preview_text=body.preview_text or None,
        )
    except Exception as e:
        logger.error(
            "handoff_enqueue_failed tenant=%s session=%s: %s",
            tenant_id, session_id, e,
        )
        raise HTTPException(status_code=500, detail={"error": "enqueue_failed"})

    return JSONResponse(
        {
            "request_id": row.get("id"),
            "status": row.get("status") or "pending",
            "created": bool(row.get("created")),
            "expires_at": row.get("expires_at"),
        }
    )


class VisitorHandoffMessageBody(BaseModel):
    tenant_id: str
    session_id: str
    text: str
    channel: str = "web"


@router.post("/admin/handoff/visitor-message")
async def admin_handoff_visitor_message(request: Request, body: VisitorHandoffMessageBody):
    """Push a visitor live-chat message to connected admins.

    Langgraph persists the row first, then calls this so the dashboard
    receives it over the admin WebSocket / Redis live channel.
    """
    _require_handoff_secret(request)

    tenant_id = (body.tenant_id or "").strip()
    session_id = (body.session_id or "").strip()
    text = (body.text or "").strip()
    if not tenant_id or not session_id or not text:
        raise HTTPException(
            status_code=422,
            detail={"error": "tenant_id, session_id and text are required"},
        )

    from datetime import datetime
    import json as _json
    from ws_manager import ws_manager
    from services.redis_client import get_async_redis_client

    try:
        await ws_manager.send_to_admin(
            tenant_id,
            {
                "session_id": session_id,
                "role": "user",
                "text": text,
                "mode": "human",
            },
        )
    except Exception as e:
        logger.warning("visitor_message_send_to_admin_failed: %s", e)

    try:
        rc_async = get_async_redis_client()
        if rc_async:
            user_evt = {
                "type": "new_message",
                "session_id": session_id,
                "tenant_id": tenant_id,
                "message": {
                    "session_id": session_id,
                    "role": "user",
                    "content": text,
                    "created_at": datetime.utcnow().isoformat() + "Z",
                },
            }
            await rc_async.publish(
                f"live_events:{tenant_id}", _json.dumps(user_evt)
            )
    except Exception as e:
        logger.warning("visitor_message_redis_pub_failed: %s", e)

    return JSONResponse({"ok": True, "session_id": session_id})


@router.get("/admin/handoff/requests")
async def admin_handoff_list(request: Request, status: str = "pending"):
    tenant_id = _get_tenant_id(request)
    try:
        rows = await handoff_service.list_requests(
            tenant_id=tenant_id, status=status
        )
    except Exception as e:
        logger.error("handoff_list_failed tenant=%s: %s", tenant_id, e)
        raise HTTPException(status_code=500, detail={"error": "list_failed"})
    return JSONResponse(rows)


@router.post("/admin/handoff/{request_id}/claim")
async def admin_handoff_claim(request_id: str, request: Request):
    tenant_id, agent_id = _get_agent_identity(request)
    result = await handoff_service.claim_session(
        request_id=request_id,
        tenant_id=tenant_id,
        agent_id=agent_id,
    )
    return JSONResponse(dict(result))


@router.post("/admin/handoff/{request_id}/cancel")
async def admin_handoff_cancel(request_id: str, request: Request):
    tenant_id, agent_id = _get_agent_identity(request)
    result = await handoff_service.cancel_request(
        request_id=request_id,
        tenant_id=tenant_id,
        agent_id=agent_id,
    )
    return JSONResponse(result)
