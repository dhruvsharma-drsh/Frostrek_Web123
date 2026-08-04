import logging
from typing import Any, Dict, Literal, Optional, Tuple

import jwt
import redis
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import settings
from db_config import get_connection, release_connection

router = APIRouter(tags=["service-onboarding"])
logger = logging.getLogger("backend")


class StartOnboardingRequest(BaseModel):
    service: Literal["website_bot", "website_whatsapp_bot", "unified_bot"]


class CompleteStepRequest(BaseModel):
    step: Literal["bot_config", "knowledge_base", "billing"]


class UnifiedConnectWhatsappRequest(BaseModel):
    connect_type: Literal["existing", "fresh"]


def _resolve_tenant_id(request: Request) -> str:
    auth_header = request.headers.get("Authorization", "")
    cookie_token = request.cookies.get("frosty_token")
    token = cookie_token or auth_header.replace("Bearer ", "")

    if not token or token in ("undefined", "null", ""):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})

    tenant_id = payload.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=401, detail={"error": "Invalid token payload"})

    return str(tenant_id)


def _state_from_row(row: Tuple[Any, ...]) -> Dict[str, Any]:
    return {
        "service": row[1],
        "step_bot_config": bool(row[2]),
        "step_knowledge_base": bool(row[3]),
        "step_billing": bool(row[4]),
        "step_api_key_unlocked": bool(row[5]),
        "onboarding_completed": bool(row[6]),
    }


def _next_pending_step(state: Optional[Dict[str, Any]]) -> str:
    if not state:
        return "bot_config"
    if not state.get("step_bot_config"):
        return "bot_config"
    if not state.get("step_knowledge_base"):
        return "knowledge_base"
    if not state.get("step_billing"):
        return "billing"
    return "completed"


def _fetch_onboarding_row(cur, tenant_id: str, service: Optional[str] = None):
    if service:
        cur.execute(
            """
            SELECT
                id, service, step_bot_config, step_knowledge_base,
                step_billing, step_api_key_unlocked, onboarding_completed
            FROM service_onboarding
            WHERE tenant_id = %s AND service = %s
            LIMIT 1
            """,
            (tenant_id, service),
        )
        return cur.fetchone()

    cur.execute(
        """
        SELECT
            id, service, step_bot_config, step_knowledge_base,
            step_billing, step_api_key_unlocked, onboarding_completed
        FROM service_onboarding
        WHERE tenant_id = %s
        ORDER BY updated_at DESC NULLS LAST, created_at DESC, id DESC
        LIMIT 1
        """,
        (tenant_id,),
    )
    return cur.fetchone()


def _ensure_service_onboarding_schema(cur) -> None:
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS service_onboarding (
            id SERIAL PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            service TEXT NOT NULL,
            step_bot_config BOOLEAN DEFAULT FALSE,
            step_knowledge_base BOOLEAN DEFAULT FALSE,
            step_billing BOOLEAN DEFAULT FALSE,
            step_api_key_unlocked BOOLEAN DEFAULT FALSE,
            onboarding_completed BOOLEAN DEFAULT FALSE,
            completed_at TIMESTAMP NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        """
    )

    for col_stmt in [
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS tenant_id TEXT;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS service TEXT;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS step_bot_config BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS step_knowledge_base BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS step_billing BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS step_api_key_unlocked BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP NULL;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;",
        "ALTER TABLE service_onboarding ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;",
    ]:
        cur.execute(col_stmt)

    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_service_onboarding_tenant
        ON service_onboarding (tenant_id)
        """
    )
    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_service_onboarding_tenant_service
        ON service_onboarding (tenant_id, service)
        """
    )
    cur.execute(
        """
        ALTER TABLE service_onboarding
        DROP CONSTRAINT IF EXISTS service_onboarding_service_check;
        ALTER TABLE service_onboarding
        ADD CONSTRAINT service_onboarding_service_check
        CHECK (service IN ('Frosty', 'website_bot', 'whatsapp_bot', 'social_bot', 'web_scraper'));
        """
    )


def _ensure_unified_onboarding_schema(cur) -> None:

    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS unified_bot_onboarding (
            tenant_id TEXT PRIMARY KEY,
            whatsapp_connect_type TEXT CHECK (whatsapp_connect_type IN ('existing', 'fresh')),
            credentials_imported BOOLEAN DEFAULT FALSE,
            kb_merge_status TEXT,
            kb_chunks_merged INTEGER DEFAULT 0,
            completed BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        """
    )

    cur.execute(
        """
        ALTER TABLE unified_bot_onboarding
        ADD COLUMN IF NOT EXISTS kb_merge_status TEXT
        """
    )
    cur.execute(
        """
        ALTER TABLE unified_bot_onboarding
        ADD COLUMN IF NOT EXISTS kb_chunks_merged INTEGER DEFAULT 0
        """
    )
    cur.execute(
        """
        ALTER TABLE unified_bot_onboarding
        ADD COLUMN IF NOT EXISTS completed BOOLEAN DEFAULT FALSE
        """
    )




def _fetch_unified_onboarding_row(cur, tenant_id: str):
    cur.execute(
        """
        SELECT
            tenant_id,
            whatsapp_connect_type,
            credentials_imported,
            kb_merge_status,
            kb_chunks_merged,
            completed,
            created_at,
            updated_at
        FROM unified_bot_onboarding
        WHERE tenant_id = %s
        LIMIT 1
        """,
        (tenant_id,),
    )
    row = cur.fetchone()
    if not row:
        return None

    return {
        "tenant_id": row[0],
        "whatsapp_connect_type": row[1],
        "credentials_imported": bool(row[2]),
        "kb_merge_status": row[3],
        "kb_chunks_merged": int(row[4] or 0),
        "completed": bool(row[5]),
        "created_at": row[6].isoformat() if row[6] else None,
        "updated_at": row[7].isoformat() if row[7] else None,
    }


def _run_unified_kb_merge(tenant_id: str) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_unified_onboarding_schema(cur)

        cur.execute(
            """
            UPDATE unified_bot_onboarding
            SET kb_merge_status = 'completed',
                kb_chunks_merged = 0,
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )

        conn.commit()
        cur.close()
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass

        try:
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE unified_bot_onboarding
                SET kb_merge_status = 'failed',
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            conn.commit()
            cur.close()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass

        logger.error("unified_kb_merge_failed tenant=%s err=%s", tenant_id, exc)
    finally:
        release_connection(conn)


def _invalidate_bot_config_cache(cur, tenant_id: str) -> None:
    try:
        cur.execute(
            "SELECT api_key FROM tenants WHERE tenant_id = %s LIMIT 1",
            (tenant_id,),
        )
        row = cur.fetchone()
        if not row or not row[0]:
            return

        redis_client = redis.from_url(settings.REDIS_URL, decode_responses=True)
        try:
            redis_client.delete(f"bot_config:{row[0]}")
        finally:
            try:
                redis_client.close()
            except Exception:
                pass
    except Exception as exc:
        logger.warning(
            "unified_whatsapp_cache_invalidation_failed tenant=%s err=%s",
            tenant_id,
            exc,
        )


@router.post("/start")
async def onboarding_start(payload: StartOnboardingRequest, request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_service_onboarding_schema(cur)

        existing = _fetch_onboarding_row(cur, tenant_id, payload.service)
        if existing:
            cur.close()
            conn.commit()
            return _state_from_row(existing)

        cur.execute(
            """
            INSERT INTO service_onboarding (tenant_id, service)
            VALUES (%s, %s)
            RETURNING
                id, service, step_bot_config, step_knowledge_base,
                step_billing, step_api_key_unlocked, onboarding_completed
            """,
            (tenant_id, payload.service),
        )
        inserted = cur.fetchone()

        conn.commit()
        cur.close()
        return _state_from_row(inserted)
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.get("/status")
async def onboarding_status(request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_service_onboarding_schema(cur)
        row = _fetch_onboarding_row(cur, tenant_id)

        conn.commit()
        cur.close()

        if not row:
            return {"onboarding_started": False}

        return {
            "onboarding_started": True,
            **_state_from_row(row),
        }
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.post("/complete-step")
async def onboarding_complete_step(payload: CompleteStepRequest, request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_service_onboarding_schema(cur)

        row = _fetch_onboarding_row(cur, tenant_id)
        if not row:
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={"error": "onboarding_not_started"},
            )

        state = _state_from_row(row)

        required_previous = {
            "knowledge_base": "bot_config",
            "billing": "knowledge_base",
        }
        required_step = required_previous.get(payload.step)

        if required_step and not state.get(f"step_{required_step}"):
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={
                    "error": "previous_step_incomplete",
                    "required_step": required_step,
                },
            )

        if payload.step == "bot_config":
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_bot_config = TRUE,
                    updated_at = NOW()
                WHERE id = %s
                RETURNING
                    id, service, step_bot_config, step_knowledge_base,
                    step_billing, step_api_key_unlocked, onboarding_completed
                """,
                (row[0],),
            )
        elif payload.step == "knowledge_base":
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_knowledge_base = TRUE,
                    updated_at = NOW()
                WHERE id = %s
                RETURNING
                    id, service, step_bot_config, step_knowledge_base,
                    step_billing, step_api_key_unlocked, onboarding_completed
                """,
                (row[0],),
            )
        else:
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_billing = TRUE,
                    step_api_key_unlocked = TRUE,
                    onboarding_completed = TRUE,
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE id = %s
                RETURNING
                    id, service, step_bot_config, step_knowledge_base,
                    step_billing, step_api_key_unlocked, onboarding_completed
                """,
                (row[0],),
            )

            updated = cur.fetchone()

            cur.execute(
                """
                UPDATE tenants
                SET onboarding_completed = TRUE,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )

        if payload.step != "billing":
            updated = cur.fetchone()

        conn.commit()
        cur.close()
        return _state_from_row(updated)
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.post("/unified/connect-whatsapp")
async def onboarding_unified_connect_whatsapp(
    payload: UnifiedConnectWhatsappRequest,
    request: Request,
):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_unified_onboarding_schema(cur)

        if payload.connect_type == "existing":
            cur.execute(
                """
                SELECT
                    display_phone_number,
                    whatsapp_phone_number_id,
                    whatsapp_business_account_id,
                    whatsapp_access_token
                FROM whatsapp_credentials
                WHERE tenant_id = %s
                  AND is_active = TRUE
                ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
                LIMIT 1
                """,
                (tenant_id,),
            )
            existing_row = cur.fetchone()

            if not existing_row:
                cur.close()
                conn.commit()
                return JSONResponse(
                    status_code=404,
                    content={
                        "error": "no_whatsapp_credentials_found",
                        "message": "No existing WhatsApp bot found for this account",
                    },
                )

            display_phone_number, phone_number_id, waba_id, access_token = existing_row

            # In the new schema, credentials stay exclusively in whatsapp_credentials
            # so we no longer copy them to bot_config here.

            cur.execute(
                """
                INSERT INTO unified_bot_onboarding (
                    tenant_id,
                    whatsapp_connect_type,
                    credentials_imported,
                    updated_at
                )
                VALUES (%s, 'existing', TRUE, NOW())
                ON CONFLICT (tenant_id) DO UPDATE SET
                    whatsapp_connect_type = EXCLUDED.whatsapp_connect_type,
                    credentials_imported = EXCLUDED.credentials_imported,
                    updated_at = NOW()
                """,
                (tenant_id,),
            )

            _invalidate_bot_config_cache(cur, tenant_id)

            conn.commit()
            cur.close()
            return {
                "success": True,
                "phone_number": display_phone_number,
                "waba_id": waba_id,
            }

        cur.execute(
            """
            INSERT INTO unified_bot_onboarding (
                tenant_id,
                whatsapp_connect_type,
                credentials_imported,
                updated_at
            )
            VALUES (%s, 'fresh', FALSE, NOW())
            ON CONFLICT (tenant_id) DO UPDATE SET
                whatsapp_connect_type = EXCLUDED.whatsapp_connect_type,
                credentials_imported = EXCLUDED.credentials_imported,
                updated_at = NOW()
            """,
            (tenant_id,),
        )

        conn.commit()
        cur.close()
        return {
            "success": True,
            "next_step": "meta_auth",
        }
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.post("/unified/merge-kb")
async def onboarding_unified_merge_kb(
    request: Request,
    background_tasks: BackgroundTasks,
):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_unified_onboarding_schema(cur)

        unified = _fetch_unified_onboarding_row(cur, tenant_id)
        if not unified or unified.get("whatsapp_connect_type") != "existing":
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={"error": "not_applicable"},
            )

        cur.execute(
            """
            UPDATE unified_bot_onboarding
            SET kb_merge_status = 'in_progress',
                kb_chunks_merged = 0,
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )

        conn.commit()
        cur.close()

        background_tasks.add_task(_run_unified_kb_merge, tenant_id)
        return JSONResponse(
            status_code=202,
            content={
                "success": True,
                "status": "accepted",
            },
        )
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.get("/unified/status")
async def onboarding_unified_status(request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_unified_onboarding_schema(cur)
        unified = _fetch_unified_onboarding_row(cur, tenant_id)

        conn.commit()
        cur.close()

        if not unified:
            return {"started": False}

        return {
            "started": True,
            **unified,
        }
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.post("/unified/activate")
async def onboarding_unified_activate(request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_service_onboarding_schema(cur)
        _ensure_unified_onboarding_schema(cur)

        unified = _fetch_unified_onboarding_row(cur, tenant_id)
        if not unified:
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={"error": "unified_onboarding_not_started"},
            )

        connect_type = unified.get("whatsapp_connect_type")
        credentials_imported = bool(unified.get("credentials_imported"))
        kb_merge_status = unified.get("kb_merge_status")
        is_fresh_connect = connect_type == "fresh"

        if not (credentials_imported or is_fresh_connect):
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={"error": "credentials_not_imported"},
            )

        if not (is_fresh_connect or kb_merge_status == "completed"):
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=400,
                content={"error": "kb_merge_incomplete"},
            )

        cur.execute(
            """
            UPDATE tenants
            SET plan = 'website_whatsapp',
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )

        cur.execute(
            """
            UPDATE bot_config
            SET enabled_channels = ARRAY['website', 'whatsapp']::TEXT[],
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )

        cur.execute(
            """
            UPDATE unified_bot_onboarding
            SET completed = TRUE,
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )

        cur.execute(
            """
            UPDATE service_onboarding
            SET onboarding_completed = TRUE,
                completed_at = NOW(),
                updated_at = NOW()
            WHERE tenant_id = %s
              AND service = 'unified_bot'
            """,
            (tenant_id,),
        )

        _invalidate_bot_config_cache(cur, tenant_id)

        conn.commit()
        cur.close()
        return {
            "success": True,
            "enabled_channels": ["website", "whatsapp"],
            "message": "Unified bot activated",
        }
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)


@router.get("/api-key")
async def onboarding_api_key(request: Request):
    tenant_id = _resolve_tenant_id(request)

    conn = get_connection()
    try:
        cur = conn.cursor()
        _ensure_service_onboarding_schema(cur)

        row = _fetch_onboarding_row(cur, tenant_id)
        state = _state_from_row(row) if row else None

        if not state or not state.get("step_api_key_unlocked"):
            current_step = _next_pending_step(state)
            cur.close()
            conn.commit()
            return JSONResponse(
                status_code=403,
                content={
                    "error": "onboarding_incomplete",
                    "current_step": current_step,
                },
            )

        cur.execute(
            "SELECT api_key FROM tenants WHERE tenant_id = %s LIMIT 1",
            (tenant_id,),
        )
        key_row = cur.fetchone()

        conn.commit()
        cur.close()

        if not key_row:
            raise HTTPException(status_code=404, detail={"error": "tenant_not_found"})

        return {"api_key": key_row[0]}
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail={"error": str(exc)})
    finally:
        release_connection(conn)
