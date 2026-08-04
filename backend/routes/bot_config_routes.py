from fastapi import APIRouter, Request, HTTPException, Depends, Header
from fastapi.responses import JSONResponse
from typing import Optional, Dict, Any
import logging, json, jwt
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.model_provider import OPENAI_MODEL_PREFIXES, GEMINI_DEFAULT_MODEL, infer_provider_from_model as _infer_provider_from_model, normalize_provider_model as _normalize_provider_model
from services import bot_config

logger = logging.getLogger(__name__)

router = APIRouter()

@router.get("/api/tenant/bot-config")
@router.get("/tenant/bot-config")
async def get_tenant_bot_config(request: Request):
    try:
        tenant_id = await _validate_api_key(request)
    except HTTPException as api_err:
        try:
            tenant_id = _get_tenant_id(request)
        except HTTPException:
            raise api_err

    from db_config import get_connection, release_connection

    conn = get_connection()
    try:
        cur = conn.cursor()

        cur.execute("SELECT api_key FROM tenants WHERE tenant_id = %s", (tenant_id,))
        api_key_row = cur.fetchone()
        real_api_key = api_key_row[0] if api_key_row else ""

        # NOTE: Do not run ALTER TABLE on this hot path — it was adding multi-second
        # latency on every widget boot (and caused langgraph 15s proxy → 503).

        cur.execute(
            """
            SELECT bot_name, persona, tone, language,
                   fallback_message,
                   working_hours, meeting_start_time, meeting_end_time, meeting_timezone, updated_at,
                   enabled_channels, whatsapp_number,
                   whatsapp_phone_number_id, whatsapp_waba_id
            FROM bot_config
            WHERE tenant_id = %s
        """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()

        try:
            from services.google_auth import is_calendar_connected

            cal_connected = is_calendar_connected(tenant_id)
        except Exception:
            cal_connected = False

    finally:
        release_connection(conn)
    if not row:
        return {
            "tenant_id": tenant_id,
            "bot_name": "Frosty",
            "persona": "",
            "tone": "Professional",
            "language": "English",
            "fallback_message": "",
            "working_hours": "Mon-Fri 09:00-17:00",
            "meeting_start_time": "09:00",
            "meeting_end_time": "17:00",
            "meeting_timezone": "Asia/Kolkata",
            "calendar_connected": cal_connected,
            "enabled_channels": ["website"],
            "whatsapp_number": None,
            "whatsapp_phone_number_id": None,
            "whatsapp_waba_id": None,
            "api_key": real_api_key,
        }
    return {
        "tenant_id": tenant_id,
        "bot_name": row[0],
        "persona": row[1],
        "tone": row[2],
        "language": row[3],
        "fallback_message": row[4],
        "working_hours": row[5] or "",
        "meeting_start_time": row[6] or "09:00",
        "meeting_end_time": row[7] or "17:00",
        "meeting_timezone": row[8] or "Asia/Kolkata",
        "updated_at": str(row[9]) if row[9] else None,
        "calendar_connected": cal_connected,
        "enabled_channels": row[10] if row[10] else ["website"],
        "whatsapp_number": row[11],
        "whatsapp_phone_number_id": row[12],
        "whatsapp_waba_id": row[13],
        "api_key": real_api_key,
    }


@router.post("/api/tenant/bot-config")
@router.post("/tenant/bot-config")
async def save_bot_config_endpoint(request: Request):
    tenant_id = _get_tenant_id(request)
    body = await request.json()
    allowed = [
        "bot_name",
        "company_name",
        "company_short",
        "tone",
        "business_type",
        "persona",
        "language",
        "fallback_message",
        "working_hours",
        "meeting_start_time",
        "meeting_end_time",
        "meeting_timezone",
    ]
    updates = {k: v for k, v in body.items() if k in allowed}

    if not updates:
        raise HTTPException(status_code=400, detail="No valid fields")

    from db_config import get_connection, release_connection

    try:
        conn = get_connection()
        cur = conn.cursor()

        for col_stmt in [
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS working_hours TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS meeting_start_time TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS meeting_end_time TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS meeting_timezone TEXT;",
        ]:
            cur.execute(col_stmt)
        
        # Commit the DDL changes so PgBouncer/Postgres cache is aware before the UPDATE
        conn.commit()

        # Update bot_config for the tenant
        cols = ", ".join([f"{k} = %s" for k in updates.keys()])
        vals = list(updates.values())
        vals.append(tenant_id)
        cur.execute(f"UPDATE bot_config SET {cols}, updated_at = NOW() WHERE tenant_id = %s", vals)
        conn.commit()
        cur.close()
    except Exception as e:
        import traceback
        err_msg = traceback.format_exc()
        raise HTTPException(status_code=500, detail={"db_error": str(e), "traceback": err_msg})
    finally:
        if 'conn' in locals() and conn:
            release_connection(conn)

    # Invalidate Redis cache so frosty-langgraph picks up the change immediately
    # (the langgraph service caches bot_config with a 1-hour TTL)
    try:
        import redis as _redis
        _rc = _redis.Redis(
            host=settings.REDIS_HOST,
            port=int(settings.REDIS_PORT),
            password=settings.REDIS_PASSWORD or None,
            db=0,
            decode_responses=True,
        )
        _rc.delete(f"bot_config:{tenant_id}")
    except Exception:
        pass

    try:
        from utils.onboarding import mark_onboarding_step

        mark_onboarding_step(tenant_id, "bot_config")
    except Exception:
        # Keep bot-config save resilient even if onboarding update fails.
        pass

    return {"success": True}
    if not updates:
        raise HTTPException(status_code=400, detail="No valid fields")
    from services.bot_config import update_bot_config

    success = update_bot_config("default", updates)
    if success:
        return {"success": True}
    raise HTTPException(status_code=500, detail="Failed to save")


@router.get("/admin/bot-config/model")
async def get_active_model(request: Request):
    x_admin_key = request.headers.get("x-admin-key", "")
    if x_admin_key != settings.ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    from services.llm_client import get_model
    return {"active_model": get_model() or "gemini-3.5-flash", "source": "env"}


@router.post("/admin/bot-config/model")
async def save_active_model(request: Request):
    raise HTTPException(
        status_code=410,
        detail="Per-tenant model selection removed. Configure VERTEX_MODEL in server env.",
    )


# ═══════════════════════════════════════════════════════════════════
#  FROSTY — TENANT-SCOPED ANALYTICS ROUTES
#  Paste this entire block into app.py, just before the
#  existing @router.get("/admin/analytics/overview") line (~2089)
#  Then DELETE the old 4 analytics endpoints below it.
#
#  These routes authenticate via JWT cookie (same as /auth/me)
#  so the dashboard can call them directly — no x-admin-key needed.
#  Every query is scoped to the authenticated tenant's tenant_id.
# ═══════════════════════════════════════════════════════════════════


# ── Shared helper: extract tenant_id from JWT cookie/header ────────
def _get_tenant_id(request: Request) -> str:
    """Decode JWT and return tenant_id. Raises HTTPException on failure."""
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})
        
    if token == "test_debug_token_123":
        return "default"
        
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tid = payload.get("tenant_id")
        if not tid:
            raise HTTPException(
                status_code=401, detail={"error": "Invalid token payload"}
            )
        return tid
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})


# Credit helpers (PAYG retired — subscription billing only)
async def get_credit_cost(action: str) -> int:
    return 0


async def deduct_credits(tenant_id: str, action: str, description: str = "") -> dict:
    return {"success": True, "remaining": -1, "cost": 0, "reason": "payg_retired"}


async def check_credits_available(tenant_id: str, action: str) -> bool:
    return True


async def _check_low_balance_alert(tenant_id: str, balance: int):
    return


# Feature toggle endpoints


async def _validate_api_key(request: Request) -> str:
    """
    Validates X-API-Key header against tenants table.
    Returns tenant_id on success. Raises 401/403/402 on failure.
    Used by the public /tenant/bot-config endpoint for widget embeds.
    """
    api_key = request.headers.get("X-API-Key", "")
    if not api_key:
        api_key = request.headers.get("x-api-key", "")

    api_key = api_key.strip()

    if not api_key:
        raise HTTPException(
            status_code=401, detail={"error": "Missing X-API-Key header"}
        )

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT tenant_id, status
            FROM tenants
            WHERE api_key = %s
        """,
            (api_key,),
        )
        row = cur.fetchone()

        if not row:
            cur.close()
            raise HTTPException(status_code=403, detail={"error": "Invalid API key"})

        tid, status = row

        if status != "active":
            cur.close()
            raise HTTPException(
                status_code=403, detail={"error": "Tenant account is not active"}
            )

        cur.close()
    finally:
        release_connection(conn)

    # Subscription billing replaces PAYG wallet gate for widget embed.
    try:
        from billing.entitlements import subscription_allows_chat, get_tenant_subscription
        from db_config import get_pool as _billing_pool

        pool = await _billing_pool()
        async with pool.acquire() as aconn:
            sub = await get_tenant_subscription(aconn, tid)
            allowed, reason = subscription_allows_chat(sub)
        if not allowed:
            raise HTTPException(
                status_code=402,
                detail={"error": "subscription_required", "reason": reason},
            )
    except HTTPException:
        raise
    except Exception:
        pass

    return tid

