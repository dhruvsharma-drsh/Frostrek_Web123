import os
import json
import time
import asyncio
from datetime import datetime
from contextlib import asynccontextmanager
import httpx
from fastapi import FastAPI, Request, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from db_config import get_pool, get_connection, release_connection
from nodes import get_redis_client
from logger_config import logger
from routes.helpers import BACKEND_URL, _json_safe

from routes import (
    chat_router,
    chat_stream_router,
    websocket_router,
    whatsapp_router,
    instagram_router,
    compliance_router,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Setup global HTTP client for the bot to talk to the backend.
    print("[STARTUP] Initializing bot API dependencies...")
    app.state.http_client = httpx.AsyncClient(base_url=BACKEND_URL, timeout=15.0)

    # Warm sync DB pool
    try:
        conn = get_connection()
        release_connection(conn)
        print("[STARTUP][DB] Sync pool preconnected")
    except Exception as e:
        print(f"[STARTUP][DB] Sync pool preconnect failed: {e}")

    # Warm background DB pool
    try:
        from db_config import get_bg_connection, release_bg_connection
        bg_conn = get_bg_connection()
        release_bg_connection(bg_conn)
        print("[STARTUP][DB] Background pool preconnected")
    except Exception as e:
        print(f"[STARTUP][DB] Background pool preconnect failed: {e}")

    # Warm async DB pool
    try:
        app.state.async_db_pool = await get_pool()
        print("[STARTUP][DB] Async pool preconnected")
    except Exception as e:
        app.state.async_db_pool = None
        print(f"[STARTUP][DB] Async pool preconnect failed: {e}")

    # Warm Redis cache client
    try:
        app.state.redis_client = get_redis_client()
        if app.state.redis_client is not None:
            print("[STARTUP][REDIS] Connected")
        else:
            print("[STARTUP][REDIS] Unavailable, using in-memory cache fallback")
    except Exception as e:
        app.state.redis_client = None
        print(f"[STARTUP][REDIS] Initialization failed: {e}")

    # Drop stale hardcoded greeting cache entries (LLM greetings are cached per tenant).
    try:
        from nodes import prewarm_cache
        prewarm_cache()
        print("[STARTUP][CACHE] Stale greeting cache cleared")
    except Exception as e:
        print(f"[STARTUP][CACHE] prewarm_cache failed: {e}")

    # Pre-initialize LLM client settings
    try:
        from config import settings
        from services.llm_client import get_genai_client, get_model, is_llm_configured

        if is_llm_configured():
            get_genai_client()
            auth_mode = "api_key" if settings.VERTEX_API_KEY else "adc"
            print(
                f"[STARTUP][VERTEX] Ready model={get_model()} "
                f"use_vertex={settings.USE_VERTEX} auth={auth_mode}"
            )

            # Warm the connection BEFORE accepting traffic. Background warmup
            # raced the first user request and left embedding paying ~12s,
            # which blew the RAG budget and made the bot deny known docs.
            def _warm_genai():
                import time as _t
                from google.genai import types as _types
                _t0 = _t.time()
                get_genai_client().models.embed_content(
                    model="gemini-embedding-001",
                    contents="warmup",
                    config=_types.EmbedContentConfig(output_dimensionality=768),
                )
                return _t.time() - _t0

            try:
                import asyncio as _asyncio
                warm_s = await _asyncio.to_thread(_warm_genai)
                print(f"[STARTUP][VERTEX] Connection warmed in {warm_s:.1f}s")
            except Exception as _we:
                print(f"[STARTUP][VERTEX] warmup failed (non-fatal): {_we}")

            # Also warm the ASYNC httpx connection used by llm.astream — it is
            # separate from the sync one above, and the first streamed chat
            # otherwise pays the TLS handshake + cold generate (~3-8s).
            async def _warm_genai_async():
                import time as _t
                from google.genai import types as _types
                _t0 = _t.time()
                await get_genai_client().aio.models.generate_content(
                    model=os.getenv("VERTEX_MODEL", "gemini-2.5-flash"),
                    contents="ping",
                    config=_types.GenerateContentConfig(
                        max_output_tokens=1,
                        thinking_config=_types.ThinkingConfig(thinking_budget=0),
                    ),
                )
                return _t.time() - _t0

            try:
                warm_a = await _warm_genai_async()
                print(f"[STARTUP][VERTEX] Async stream path warmed in {warm_a:.1f}s")
            except Exception as _we:
                print(f"[STARTUP][VERTEX] async warmup failed (non-fatal): {_we}")
        else:
            print("[STARTUP][VERTEX] Not configured — Gemini paths will fallback or fail")
    except Exception as e:
        print(f"[STARTUP][VERTEX] Client pre-init failed: {e}")

    # Pre-import the LangGraph graph so the first request doesn't pay the
    # ~0.5-1s langgraph/langchain import + graph build cost.
    def _warm_graph():
        try:
            import time as _t
            _t0 = _t.time()
            from main import chat_router_stream  # noqa: F401 — triggers graph build
            print(f"[STARTUP][GRAPH] LangGraph pre-imported in {_t.time()-_t0:.1f}s")
        except Exception as _ge:
            print(f"[STARTUP][GRAPH] pre-import failed (non-fatal): {_ge}")

    import threading as _graph_threading
    _graph_threading.Thread(target=_warm_graph, daemon=True, name="graph-warmup").start()

    print("[STARTUP] Bot API dependency initialization complete")
    try:
        from services.concurrency import capacity_snapshot
        print(f"[STARTUP][CAPACITY] {capacity_snapshot()}")
    except Exception:
        pass
    yield
    # Clean up gracefully on shutdown
    async_pool = getattr(app.state, "async_db_pool", None)
    if async_pool is not None:
        try:
            await async_pool.close()
            print("[SHUTDOWN][DB] Async pool closed")
        except Exception as e:
            print(f"[SHUTDOWN][DB] Failed to close async pool: {e}")
    try:
        from db_config import _bg_pool
        if _bg_pool is not None:
            _bg_pool.closeall()
            print("[SHUTDOWN][DB] Background pool closed")
    except Exception as e:
        print(f"[SHUTDOWN][DB] Failed to close background pool: {e}")
    await app.state.http_client.aclose()


app = FastAPI(lifespan=lifespan)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _request_timing_middleware(request: Request, call_next):
    """Log entry point of every HTTP request for latency tracing."""
    import time as _time
    _t_mw = _time.time()
    logger.info(
        "[MW] %s %s — middleware entry %.3f",
        request.method, request.url.path, _t_mw
    )
    response = await call_next(request)
    logger.info(
        "[MW] %s %s — middleware exit %.3fs total",
        request.method, request.url.path, _time.time() - _t_mw
    )
    return response


@app.get("/health")
async def health_check():
    """Liveness probe — returns 200 if the process is running."""
    return {"status": "healthy", "timestamp": datetime.utcnow().isoformat() + "Z"}


@app.get("/internal/capacity")
async def capacity_check():
    """Per-worker admission gauges for horizontal scaling."""
    from services.concurrency import capacity_snapshot
    return capacity_snapshot()


@app.get("/ready")
async def readiness_check(request: Request):
    """Readiness probe — checks all critical dependencies."""
    checks = {}

    # Database connectivity
    try:
        pool = await get_pool()
        await pool.fetchval("SELECT 1")
        checks["database"] = "ok"
    except Exception as e:
        checks["database"] = f"error: {e}"

    # Redis connectivity
    rc = getattr(request.app.state, "redis_client", None)
    if rc:
        try:
            rc.ping()
            checks["redis"] = "ok"
        except Exception as e:
            checks["redis"] = f"error: {e}"
    else:
        checks["redis"] = "unavailable (in-memory fallback active)"

    # Circuit breaker health
    try:
        from core.circuit_breaker import get_all_circuit_health
        checks["circuit_breakers"] = get_all_circuit_health()
    except Exception:
        checks["circuit_breakers"] = "module_not_loaded"

    all_ok = all(
        v == "ok" for k, v in checks.items()
        if k not in ("circuit_breakers", "redis")
    )

    return JSONResponse(
        status_code=200 if all_ok else 503,
        content={
            "status": "ready" if all_ok else "degraded",
            "checks": checks,
            "timestamp": datetime.utcnow().isoformat() + "Z",
        },
    )


@app.post("/internal/flush-config-cache")
async def flush_config_cache(request: Request):
    """Flush in-memory bot config cache for a tenant."""
    try:
        body = await request.json()
        tenant_id = body.get("tenant_id")
        if not tenant_id:
            return JSONResponse({"status": "error", "message": "tenant_id required"}, status_code=400)

        from services.bot_config import _invalidate_bot_config_cache
        _invalidate_bot_config_cache(tenant_id)
        logger.info(f"[CACHE] Flushed in-memory config cache for tenant {tenant_id}")
        return JSONResponse({"status": "success", "tenant_id": tenant_id})
    except Exception as e:
        logger.error(f"[CACHE] Failed to flush config cache: {e}")
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


class InternalGenerateRequest(BaseModel):
    prompt: str
    model: str | None = None
    response_mime_type: str | None = "application/json"


@app.post("/internal/generate")
async def internal_generate(
    body: InternalGenerateRequest,
    x_api_key: str = Header(None),
):
    """Internal Vertex generate for backend modules (e.g. AI Insights)."""
    from config import settings as _settings
    from services.llm_client import get_genai_client, get_model, is_llm_configured, resolve_vertex_model
    from google.genai import types

    if not x_api_key or x_api_key != _settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized")

    if not is_llm_configured():
        raise HTTPException(status_code=503, detail="Vertex AI is not configured")

    model_name = resolve_vertex_model((body.model or get_model() or "gemini-2.5-flash").strip())
    if not model_name.lower().startswith("gemini"):
        model_name = "gemini-2.5-flash"

    client = get_genai_client()
    config_kwargs = {}
    if body.response_mime_type:
        config_kwargs["response_mime_type"] = body.response_mime_type

    try:
        response = await run_in_threadpool(
            lambda: client.models.generate_content(
                model=model_name,
                contents=body.prompt,
                config=types.GenerateContentConfig(**config_kwargs) if config_kwargs else None,
            )
        )
    except Exception as e:
        logger.error("[INTERNAL/GENERATE] Vertex call failed: %s", e)
        raise HTTPException(status_code=502, detail=f"Vertex generate failed: {e}") from e

    return {
        "success": True,
        "model": model_name,
        "text": (response.text or "").strip(),
    }


class TenantProbeRequest(BaseModel):
    tenant_id: str


@app.post("/internal/tenant-probe")
async def internal_tenant_probe(
    body: TenantProbeRequest,
    request: Request,
    x_api_key: str = Header(None),
):
    """No-LLM tenant readiness probe used by the ops health monitor."""
    import time as _time
    from config import settings as _settings
    from credit_engine import check_credits

    if not x_api_key or x_api_key != _settings.SUPER_ADMIN_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized")

    tenant_id = (body.tenant_id or "").strip()
    if not tenant_id:
        raise HTTPException(status_code=400, detail="tenant_id required")

    started = _time.perf_counter()
    checks: dict = {}
    error_class = None
    error_detail = None

    try:
        pool = getattr(request.app.state, "async_db_pool", None)
        if pool is None:
            pool = await get_pool()
        row = await pool.fetchrow(
            """
            SELECT tenant_id, status, api_key
            FROM tenants
            WHERE tenant_id = $1
            """,
            tenant_id,
        )
        if not row:
            error_class = "config_missing"
            error_detail = "tenant not found"
            checks["tenant"] = "missing"
        elif (row["status"] or "") != "active":
            error_class = "config_missing"
            error_detail = f"tenant status={row['status']}"
            checks["tenant"] = f"status:{row['status']}"
        elif not row["api_key"]:
            error_class = "config_missing"
            error_detail = "api_key missing"
            checks["tenant"] = "api_key_missing"
        else:
            checks["tenant"] = "ok"

        if not error_class:
            await pool.fetchval("SELECT 1")
            checks["database"] = "ok"
    except Exception as exc:
        checks["database"] = f"error: {exc}"
        if not error_class:
            error_class = "db_error"
            error_detail = str(exc)

    if not error_class:
        try:
            from services.bot_config import get_bot_config

            bot_config = await get_bot_config(tenant_id)
            if not bot_config:
                error_class = "config_missing"
                error_detail = "bot_config empty"
                checks["bot_config"] = "missing"
            else:
                checks["bot_config"] = "ok"
        except Exception as exc:
            checks["bot_config"] = f"error: {exc}"
            error_class = "config_missing"
            error_detail = str(exc)

    rc = getattr(request.app.state, "redis_client", None)
    if rc is None:
        checks["redis"] = "unavailable"
    else:
        try:
            await asyncio.to_thread(rc.ping)
            checks["redis"] = "ok"
        except Exception as exc:
            checks["redis"] = f"error: {exc}"
            if not error_class:
                error_class = "redis_error"
                error_detail = str(exc)

    if not error_class:
        try:
            wallet_status = await check_credits(tenant_id, "website_bot")
            if not wallet_status.get("allowed", True):
                error_class = "credits_exhausted"
                error_detail = wallet_status.get("status") or "insufficient_credits"
                checks["credits"] = error_detail
            else:
                checks["credits"] = "ok"
        except Exception as exc:
            checks["credits"] = f"error: {exc}"
            if not error_class:
                error_class = "http_5xx"
                error_detail = f"credit check failed: {exc}"

    latency_ms = int((_time.perf_counter() - started) * 1000)
    ok = error_class is None
    return {
        "ok": ok,
        "tenant_id": tenant_id,
        "latency_ms": latency_ms,
        "error_class": error_class,
        "error_detail": error_detail,
        "checks": checks,
        "timestamp": datetime.utcnow().isoformat() + "Z",
    }


@app.exception_handler(RequestValidationError)
async def request_validation_exception_handler(_: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": _json_safe(exc.errors())})


# Include all sub-routers
app.include_router(chat_router)
app.include_router(chat_stream_router)
app.include_router(websocket_router)
app.include_router(whatsapp_router)
app.include_router(instagram_router)
app.include_router(compliance_router)
