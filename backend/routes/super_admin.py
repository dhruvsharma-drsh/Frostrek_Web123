from fastapi import APIRouter, Request, HTTPException, Depends, Header
from fastapi.responses import JSONResponse, FileResponse
import logging, datetime
from db_config import get_connection, release_connection
from config import settings

logger = logging.getLogger(__name__)

router = APIRouter()

@router.get("/super/tenants")
async def get_all_tenants(request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")

    from db_config import get_pool
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch("""
            SELECT
                t.tenant_id,
                t.company_name,
                t.owner_name,
                t.owner_email,
                t.status,
                COALESCE(sp.code, t.plan) AS plan,
                sp.name AS plan_name,
                t.created_at,
                ts.status AS subscription_status,
                ts.is_internal,
                ts.period_start,
                ts.period_end,
                COALESCE(cup.used, 0) AS conversations_used,
                COALESCE(cup.limit_snapshot, sp.conversation_limit, 0) AS conversation_limit,
                COALESCE(cup.overage_count, 0) AS overage_count
            FROM tenants t
            LEFT JOIN tenant_subscriptions ts ON ts.tenant_id = t.tenant_id
            LEFT JOIN subscription_plans sp ON sp.id = ts.plan_id
            LEFT JOIN conversation_usage_periods cup
              ON cup.tenant_id = ts.tenant_id AND cup.period_start = ts.period_start
            WHERE t.tenant_id <> 'default'
              AND COALESCE(t.status, '') <> 'system'
            ORDER BY t.created_at DESC
        """)

    return {
        "tenants": [
            {
                "tenant_id":            row["tenant_id"],
                "company_name":         row["company_name"],
                "owner_name":           row["owner_name"],
                "owner_email":          row["owner_email"],
                "status":               row["status"],
                "plan":                 row["plan"],
                "plan_name":            row["plan_name"],
                "created_at":           row["created_at"].isoformat() if row["created_at"] else None,
                "subscription_status":  row["subscription_status"],
                "is_internal":          bool(row["is_internal"]) if row["is_internal"] is not None else False,
                "period_start":         row["period_start"].isoformat() if row["period_start"] else None,
                "period_end":           row["period_end"].isoformat() if row["period_end"] else None,
                "conversations_used":   int(row["conversations_used"] or 0),
                "conversation_limit":   int(row["conversation_limit"] or 0),
                "overage_count":        int(row["overage_count"] or 0),
                "conversations_remaining": max(
                    int(row["conversation_limit"] or 0) - int(row["conversations_used"] or 0),
                    0,
                ),
                # Legacy aliases (UI + older clients)
                "unallocated_credits":  0,
                "total_purchased":      0,
                "total_spent":          int(row["conversations_used"] or 0),
                "total_available":      max(
                    int(row["conversation_limit"] or 0) - int(row["conversations_used"] or 0),
                    0,
                ),
            }
            for row in rows
        ]
    }


@router.post("/super/tenants")
async def create_tenant(request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    body = await request.json()
    tenant_id = str(body["tenant_id"])
    conn = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO tenants
            (tenant_id, company_name, owner_name, owner_email, status)
            VALUES (%s, %s, %s, %s, 'active')
        """,
            (
                tenant_id,
                body["company_name"],
                body.get("owner_name", ""),
                body["owner_email"],
            ),
        )
        conn.commit()
        cur.close()
        return {"success": True}
    except Exception as e:
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            from db_config import release_connection

            release_connection(conn)


@router.patch("/super/tenants/{tenant_id}")
async def update_tenant(tenant_id: str, request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    body = await request.json()
    allowed = ["status", "company_name", "owner_name", "owner_email"]
    updates = {k: v for k, v in body.items() if k in allowed}
    if not updates:
        raise HTTPException(status_code=400, detail="No valid fields")
    conn = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        set_clause = ", ".join([f"{k} = %s" for k in updates])
        values = list(updates.values()) + [tenant_id]
        cur.execute(
            f"UPDATE tenants SET {set_clause}, updated_at = NOW() WHERE tenant_id = %s",
            values,
        )
        conn.commit()
        cur.close()
        return {"success": True}
    except Exception as e:
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            from db_config import release_connection

            release_connection(conn)


@router.post("/super/tenants/{tenant_id}/topup")
async def topup_tenant(tenant_id: str, request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    raise HTTPException(
        status_code=410,
        detail={
            "error": "payg_retired",
            "message": "Credit top-ups removed. Assign Growth/Dominance via /api/billing/admin/assign-plan.",
        },
    )


@router.delete("/super/tenants/{tenant_id}")
async def delete_tenant(tenant_id: str, request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    if tenant_id == "default":
        raise HTTPException(status_code=400, detail="Cannot delete default tenant")
    conn = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute("DELETE FROM tenants WHERE tenant_id = %s", (tenant_id,))
        conn.commit()
        cur.close()
        return {"success": True}
    except Exception as e:
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            from db_config import release_connection

            release_connection(conn)


@router.get("/super/tenants/{tenant_id}/transactions")
async def get_tenant_transactions(tenant_id: str, request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")

    from db_config import get_pool
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch("""
            SELECT
                charge_type,
                amount_inr,
                status,
                created_at
            FROM billing_charges
            WHERE tenant_id = $1
            ORDER BY created_at DESC
            LIMIT 100
        """, tenant_id)

    return {
        "transactions": [
            {
                "type":         row["charge_type"],
                "credits":      0,
                "tokens_used":  0,
                "model":        None,
                "amount_inr":   float(row["amount_inr"]) if row["amount_inr"] is not None else None,
                "bot_id":       None,
                "notes":        row["status"],
                "balance_after": None,
                "created_at":   row["created_at"].isoformat() if row["created_at"] else None,
            }
            for row in rows
        ]
    }


@router.get("/super/models/openai")
async def get_openai_models(request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    return {"models": [], "deprecated": True, "message": "OpenAI is no longer supported"}


@router.get("/super/models/gemini")
async def get_gemini_models(request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    return {
        "models": [
            "gemini-3.5-flash",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-2.0-flash",
            "gemini-2.0-flash-lite",
        ]
    }


def _invalidate_bot_config_cache(tenant_id: str) -> None:
    try:
        from services.redis_client import get_redis_client
        rc = get_redis_client()
        if not rc:
            return
        # LangGraph caches by api_key; also clear tenant-keyed entries if present.
        rc.delete(f"bot_config:{tenant_id}")
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT api_key FROM tenants WHERE tenant_id = %s", (tenant_id,))
            row = cur.fetchone()
            cur.close()
            if row and row[0]:
                rc.delete(f"bot_config:{row[0]}")
        finally:
            release_connection(conn)
    except Exception as exc:
        logger.warning("model_cache_invalidate_failed tenant=%s err=%s", tenant_id, exc)


def _invalidate_all_bot_config_caches() -> None:
    """Clear cached bot_config for every tenant (used when force_global_model flips)."""
    try:
        from services.redis_client import get_redis_client
        rc = get_redis_client()
        if not rc:
            return
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT tenant_id, api_key FROM tenants")
            rows = cur.fetchall() or []
            cur.close()
        finally:
            release_connection(conn)
        rc.delete("bot_config:default")
        for tenant_id, api_key in rows:
            if tenant_id:
                rc.delete(f"bot_config:{tenant_id}")
            if api_key:
                rc.delete(f"bot_config:{api_key}")
    except Exception as exc:
        logger.warning("model_cache_invalidate_all_failed err=%s", exc)


@router.get("/super/models/tenant/{tenant_id}")
async def get_tenant_model(tenant_id: str, request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT active_model, model_provider, active_model_name
            FROM bot_config
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row:
            return {
                "active_model": row[0] or "gemini-3.5-flash",
                "model_provider": row[1] or "gemini",
                "active_model_name": row[2] or row[0] or "gemini-3.5-flash",
            }
        return {
            "active_model": "gemini-3.5-flash",
            "model_provider": "gemini",
            "active_model_name": "Gemini 3.5 Flash",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.post("/super/models/tenant/{tenant_id}")
async def set_tenant_model(tenant_id: str, request: Request):
    from utils.model_provider import normalize_provider_model

    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    body = await request.json()
    model = body.get("model") or body.get("model_name") or ""
    provider = body.get("provider", "gemini")
    provider, model = normalize_provider_model(provider, model)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM tenants WHERE tenant_id = %s", (tenant_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Tenant not found")
        cur.execute(
            """
            INSERT INTO bot_config (tenant_id, model_provider, active_model, active_model_name, updated_at)
            VALUES (%s, %s, %s, %s, NOW())
            ON CONFLICT (tenant_id) DO UPDATE
            SET model_provider = EXCLUDED.model_provider,
                active_model = EXCLUDED.active_model,
                active_model_name = EXCLUDED.active_model_name,
                updated_at = NOW()
            """,
            (tenant_id, provider, model, model),
        )
        conn.commit()
        cur.close()
        _invalidate_bot_config_cache(tenant_id)
        return {"success": True, "provider": provider, "model": model}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.get("/super/models/global")
async def get_global_model(request: Request):
    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT active_model, model_provider, active_model_name,
                   COALESCE(force_global_model, FALSE)
            FROM bot_config
            WHERE tenant_id = 'default'
            """
        )
        row = cur.fetchone()
        cur.close()
        if row:
            return {
                "active_model": row[0] or "gemini-3.5-flash",
                "model_provider": row[1] or "gemini",
                "active_model_name": row[2] or row[0] or "gemini-3.5-flash",
                "force_global_model": bool(row[3]),
            }
        from services.llm_client import get_model
        model = get_model() or "gemini-3.5-flash"
        return {
            "active_model": model,
            "model_provider": "gemini",
            "active_model_name": model,
            "force_global_model": False,
            "source": "env_fallback",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.get("/super/models/active")
async def get_active_model(request: Request):
    """Alias used by ops UI — same as global default."""
    return await get_global_model(request)


@router.post("/super/models/active")
async def set_active_model(request: Request):
    """Set the global default model (bot_config.tenant_id = 'default')."""
    from utils.model_provider import normalize_provider_model

    key = request.headers.get("x-super-admin-key", "")
    if key != settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    body = await request.json()
    provider = body.get("provider", "gemini")
    model_name = body.get("model_name") or body.get("model") or ""
    force_global = body.get("force_global_model")
    provider, model_name = normalize_provider_model(provider, model_name)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        # Global defaults live on a system tenant row (FK requires tenants.tenant_id).
        cur.execute(
            """
            INSERT INTO tenants (
                tenant_id, owner_name, owner_email, password_hash, status, plan, company_name
            ) VALUES (
                'default', 'System', 'system@frosty.local', 'system-disabled', 'system', 'enterprise', 'Global Defaults'
            )
            ON CONFLICT (tenant_id) DO NOTHING
            """
        )
        # Preserve existing force flag when the client omits it.
        cur.execute(
            """
            SELECT COALESCE(force_global_model, FALSE)
            FROM bot_config
            WHERE tenant_id = 'default'
            """
        )
        existing = cur.fetchone()
        if force_global is None:
            force_global = bool(existing[0]) if existing else False
        else:
            force_global = bool(force_global)
        cur.execute(
            """
            INSERT INTO bot_config (
                tenant_id, bot_name, model_provider, active_model, active_model_name,
                force_global_model, updated_at
            ) VALUES (
                'default', 'Frosty', %s, %s, %s, %s, NOW()
            )
            ON CONFLICT (tenant_id) DO UPDATE
            SET model_provider = EXCLUDED.model_provider,
                active_model = EXCLUDED.active_model,
                active_model_name = EXCLUDED.active_model_name,
                force_global_model = EXCLUDED.force_global_model,
                updated_at = NOW()
            """,
            (provider, model_name, model_name, force_global),
        )
        conn.commit()
        cur.close()
        _invalidate_all_bot_config_caches()
        return {
            "success": True,
            "provider": provider,
            "model": model_name,
            "force_global_model": force_global,
        }
    except Exception as e:
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


@router.get("/super_admin.html")
async def serve_super_admin():
    from fastapi.responses import FileResponse

    return FileResponse("docs/admin/super_admin.html")


# NOTE: /whatsapp/exchange-token endpoint REMOVED
# Token exchange is handled by frontend: /api/auth/whatsapp/callback
# which has 4 fallback strategies and saves to whatsapp_credentials table


