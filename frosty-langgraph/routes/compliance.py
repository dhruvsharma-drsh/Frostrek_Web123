import httpx
from fastapi import APIRouter, HTTPException, Header, Request
from fastapi.responses import JSONResponse
from logger_config import logger
from config import settings
from routes.helpers import _extract_client_ip

router = APIRouter()


@router.get("/compliance/gdpr/export/{session_id}")
async def gdpr_data_export(
    session_id: str,
    request: Request,
    x_api_key: str = Header(None),
):
    """GDPR Article 15/20 — Export all personal data for a session."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    try:
        from compliance.gdpr import export_user_data
        client: httpx.AsyncClient = request.app.state.http_client
        resp = await client.get("/tenant/bot-config", headers={"x-api-key": x_api_key})
        tenant_id = "default"
        if resp.status_code == 200:
            tenant_id = resp.json().get("tenant_id", "default")

        export = export_user_data(
            session_id=session_id,
            tenant_id=tenant_id,
            actor_id="admin",
            ip_address=_extract_client_ip(request),
        )
        return JSONResponse(content=export)
    except Exception as e:
        logger.error("gdpr_export_endpoint_failed: %s", e)
        raise HTTPException(status_code=500, detail="Export failed")


@router.delete("/compliance/gdpr/delete/{session_id}")
async def gdpr_data_deletion(
    session_id: str,
    request: Request,
    x_api_key: str = Header(None),
    hard_delete: bool = False,
):
    """GDPR Article 17 — Right to Erasure."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    try:
        from compliance.gdpr import delete_user_data
        result = delete_user_data(
            session_id=session_id,
            tenant_id="default",
            actor_id="admin",
            ip_address=_extract_client_ip(request),
            hard_delete=hard_delete,
        )
        return JSONResponse(content=result)
    except Exception as e:
        logger.error("gdpr_delete_endpoint_failed: %s", e)
        raise HTTPException(status_code=500, detail="Deletion failed")


@router.get("/compliance/audit-trail")
async def get_audit_trail_endpoint(
    request: Request,
    x_api_key: str = Header(None),
    tenant_id: str = "default",
    action: str = None,
    limit: int = 100,
):
    """SOC2 — Retrieve audit trail for compliance reporting."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    try:
        from compliance.audit import get_audit_trail
        trail = get_audit_trail(
            tenant_id=tenant_id,
            limit=min(limit, 1000),
            action_filter=action,
        )
        return JSONResponse(content={"audit_trail": trail, "count": len(trail)})
    except Exception as e:
        logger.error("audit_trail_endpoint_failed: %s", e)
        raise HTTPException(status_code=500, detail="Audit trail retrieval failed")


@router.get("/compliance/consent/{session_id}")
async def get_consent_status_endpoint(
    session_id: str,
    x_api_key: str = Header(None),
    tenant_id: str = "default",
):
    """GDPR Article 7 — Get consent status for a session."""
    if not x_api_key:
        raise HTTPException(status_code=401, detail="API key required")

    try:
        from compliance.consent import get_consent_status
        status = get_consent_status(session_id, tenant_id)
        return JSONResponse(content={"session_id": session_id, "consent": status})
    except Exception as e:
        logger.error("consent_status_endpoint_failed: %s", e)
        raise HTTPException(status_code=500, detail="Consent retrieval failed")


@router.post("/compliance/consent/{session_id}")
async def record_consent_endpoint(
    session_id: str,
    request: Request,
    x_api_key: str = Header(None),
):
    """GDPR Article 7 — Record a consent decision."""
    if not x_api_key:
        raise HTTPException(status_code=401, detail="API key required")

    try:
        body = await request.json()
        from compliance.consent import record_consent
        success = record_consent(
            session_id=session_id,
            consent_type=body.get("consent_type", "data_processing"),
            granted=body.get("granted", True),
            tenant_id=body.get("tenant_id", "default"),
            ip_address=_extract_client_ip(request),
            user_agent=request.headers.get("user-agent", ""),
            consent_text=body.get("consent_text", ""),
        )
        return JSONResponse(content={"recorded": success})
    except Exception as e:
        logger.error("consent_record_endpoint_failed: %s", e)
        raise HTTPException(status_code=500, detail="Consent recording failed")


@router.get("/compliance/retention-policy")
async def get_retention_policy_endpoint(
    x_api_key: str = Header(None),
):
    """GDPR Article 5(1)(e) — View data retention policy."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    from compliance.data_retention import get_retention_policy
    return JSONResponse(content={
        "retention_policy_days": get_retention_policy(),
        "gdpr_article": "Article 5(1)(e) — Storage Limitation",
    })


@router.post("/compliance/retention-cleanup")
async def run_retention_cleanup_endpoint(
    request: Request,
    x_api_key: str = Header(None),
):
    """GDPR Article 5(1)(e) — Execute data retention cleanup."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    try:
        body = await request.json()
    except Exception:
        body = {}

    from compliance.data_retention import run_retention_cleanup
    result = run_retention_cleanup(
        tenant_id=body.get("tenant_id"),
        dry_run=body.get("dry_run", True),
    )
    return JSONResponse(content=result)


@router.get("/compliance/circuit-breakers")
async def circuit_breaker_health(
    x_api_key: str = Header(None),
):
    """CAP Theorem — Circuit breaker health for all external dependencies."""
    if not x_api_key or x_api_key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Admin authentication required")

    from core.circuit_breaker import get_all_circuit_health
    return JSONResponse(content=get_all_circuit_health())
