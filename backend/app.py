import logging
import re

logger = logging.getLogger("backend")
logger.setLevel(logging.INFO)
import asyncio
import ipaddress
import os
import tempfile
import urllib.parse
from pathlib import Path
from dotenv import load_dotenv

# Ensure backend/.env is loaded before other imports, regardless of launch cwd.
_BACKEND_ENV = Path(__file__).resolve().parent / ".env"
if _BACKEND_ENV.exists():
    load_dotenv(dotenv_path=_BACKEND_ENV, override=True)
else:
    load_dotenv(override=True)

import time
import uuid
from collections import defaultdict
from typing import Any, Dict, Optional
import base64
import json
import jwt
import bcrypt
import secrets
import smtplib
import razorpay
import requests
from datetime import datetime, timedelta
from email.message import EmailMessage

from fastapi import (
    FastAPI,
    Request,
    Header,
    HTTPException,
    UploadFile,
    File,
    Form,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    JSONResponse,
    Response,
    FileResponse,
    HTMLResponse,
    RedirectResponse,
)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from config import settings
from db_config import init_conversation_table, get_connection, release_connection
from middleware.credit_guard import check_credits, burn_credits, add_credits
from routes.billing import router as legacy_billing_router
from billing.routes import router as subscription_billing_router
from routes.wallet_router import router as wallet_router
from scraper_router import router as scraper_router
from ws_manager import ws_manager
from fastapi.responses import StreamingResponse
from services.redis_client import get_redis_client, get_async_redis_client
from utils.sanitization import sanitize_text, mask_email_for_logs, mask_phone_for_logs
from utils.auth import get_tenant_id as _get_tenant_id
from utils.model_provider import (
    OPENAI_MODEL_PREFIXES,
    GEMINI_DEFAULT_MODEL,
    infer_provider_from_model as _infer_provider_from_model,
    normalize_provider_model as _normalize_provider_model,
)
from services.notification import (
    get_phone_otp_provider as _get_phone_otp_provider,
    send_phone_otp_sms as _send_phone_otp_sms,
    send_system_email as _send_system_email,
    send_tenant_gmail_oauth_email as _send_tenant_gmail_oauth_email,
    build_profile_email_confirmation_link as _build_profile_email_confirmation_link,
    send_profile_email_change_emails as _send_profile_email_change_emails,
)

_WS_GEO_CACHE_TTL_SECONDS = 60 * 60 * 6
_WS_GEO_CACHE_MAX_ITEMS = 2048
_ws_geo_cache: Dict[str, Dict[str, Any]] = {}
from routes.whatsapp_dashboard import router as whatsapp_dashboard_router
from routes.whatsapp_webhook import router as whatsapp_webhook_router
from routes.service_onboarding_router import router as service_onboarding_router
from routes.ai_insights import router as ai_insights_router
from routes.super_health import router as super_health_router
from routes.google_workspace import router as google_workspace_router


# sanitize_text imported from utils.sanitization


# _mask_email_for_logs, _mask_phone_for_logs imported from utils.sanitization
_mask_email_for_logs = mask_email_for_logs
_mask_phone_for_logs = mask_phone_for_logs


# Notification functions imported from services.notification
# Backward-compatible aliases are set at the top of this file via imports.



# ---- Startup environment validation ----

_REQUIRED_ENV_VARS = [
    "DATABASE_URL",
]

_missing = [v for v in _REQUIRED_ENV_VARS if not os.getenv(v)]
if _missing:
    raise RuntimeError(
        f"Missing required environment variables: {', '.join(_missing)}. "
        "Please set them in your .env file before starting the server."
    )


app = FastAPI()

# Keep Razorpay client initialized for credits purchase flows.
razorpay_client = razorpay.Client(
    auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET)
)

ALLOWED_ORIGINS = list(getattr(settings, "BACKEND_CORS_ORIGINS", []) or [])
for origin in (
    o.strip().rstrip("/")
    for o in os.getenv("ALLOWED_ORIGINS", "").split(",")
    if o.strip()
):
    if origin not in ALLOWED_ORIGINS:
        ALLOWED_ORIGINS.append(origin)

if not ALLOWED_ORIGINS:
    ALLOWED_ORIGINS = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
        "https://frostyagent.com",
        "http://frostyagent.com",
        "https://www.frostyagent.com",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ]


@app.middleware("http")
async def email_verification_guard(request: Request, call_next):
    path = request.url.path
    exclusions = [
        "/auth/verify-email-otp",
        "/auth/resend-email-otp",
        "/auth/logout",
        "/auth/register",
        "/auth/login",
        "/auth/social-login",
        "/auth/google",
        "/auth/check-email",
        "/docs",
        "/openapi.json",
    ]
    if any(path.startswith(ex) for ex in exclusions) or path == "/":
        return await call_next(request)

    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if token == "undefined" or token == "null":
        token = ""

    if token:
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
            tenant_id = payload.get("tenant_id")
            scope = payload.get("scope")

            if scope == "verification":
                return JSONResponse(
                    status_code=403,
                    content={"success": False, "error": "Email verification required"},
                )

            if tenant_id:
                rc = get_redis_client()
                is_verified = None
                if rc:
                    try:
                        val = rc.get(f"email_verified:{tenant_id}")
                        if val == "true":
                            is_verified = True
                        # Do not trust cached "false" — DB may have been grandfathered.
                    except Exception:
                        pass

                if is_verified is None:
                    conn = get_connection()
                    try:
                        cur = conn.cursor()
                        cur.execute(
                            """
                            SELECT email_verified, registration_otp_hash, registration_otp_last_sent_at
                            FROM tenants WHERE tenant_id = %s
                            """,
                            (tenant_id,),
                        )
                        row = cur.fetchone()
                        if row:
                            db_verified, otp_hash, last_sent = row
                            # Accounts created before OTP verification never got OTP fields set.
                            if db_verified:
                                is_verified = True
                            elif otp_hash is None and last_sent is None:
                                is_verified = True
                                cur.execute(
                                    "UPDATE tenants SET email_verified = TRUE WHERE tenant_id = %s",
                                    (tenant_id,),
                                )
                                conn.commit()
                            else:
                                is_verified = False
                        else:
                            is_verified = False
                        cur.close()
                    finally:
                        release_connection(conn)

                    if rc:
                        try:
                            rc.setex(
                                f"email_verified:{tenant_id}",
                                3600,
                                "true" if is_verified else "false",
                            )
                        except Exception:
                            pass

                if not is_verified:
                    return JSONResponse(
                        status_code=403,
                        content={"success": False, "error": "Email verification required"},
                    )
        except Exception:
            pass

    try:
        return await call_next(request)
    except Exception as e:
        logger.error("middleware_unhandled_error path=%s error=%s", request.url.path, e, exc_info=True)
        return JSONResponse(
            status_code=500,
            content={"success": False, "error": "Internal Server Error", "detail": str(e)},
        )


# CORS must be registered after other middleware so it wraps all responses (including 403).
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=os.getenv(
        "CORS_ORIGIN_REGEX",
        r"https?://(localhost|127\.0\.0\.1)(:\d+)?$"
        r"|https?://\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$"
        r"|https?://([a-z0-9-]+\.)*frostrek\.com(\.ng)?$"
        r"|https?://([a-z0-9-]+\.)*frostyagent\.com$"
        r"|https?://[a-z0-9-]+\.ngrok-free\.dev$"
        r"|https?://[a-z0-9-]+\.ngrok\.io$"
        r"|https?://[a-z0-9-]+\.trycloudflare\.com$",
    ),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["*"],
    expose_headers=["*"],
)


from routes.auth import router as auth_router
app.include_router(auth_router)
from routes.profile import router as profile_router
app.include_router(profile_router)
from routes.whatsapp_auth import router as whatsapp_auth_router
app.include_router(whatsapp_auth_router)
from routes.google_oauth import router as google_oauth_router
app.include_router(google_oauth_router)
from routes.slack_oauth import router as slack_oauth_router
app.include_router(slack_oauth_router)
from routes.tenant import router as tenant_router
app.include_router(tenant_router)
from routes.bot_config_routes import router as bot_config_router
app.include_router(bot_config_router)
from routes.analytics import router as analytics_router
app.include_router(analytics_router)
from routes.super_admin import router as super_admin_router
app.include_router(super_admin_router)
from routes.admin_live import (
    router as admin_live_router,
    _ws_get_session_tenant_id,
    _ws_get_client_ip,
    _ws_lookup_location_sync,
    _ws_insert_conversation_message,
    _ws_get_chat_mode,
    _ws_run_ai_chat,
)
app.include_router(admin_live_router)
from routes.handoff_routes import router as handoff_router
app.include_router(handoff_router)
app.include_router(subscription_billing_router)
app.include_router(legacy_billing_router)
app.include_router(wallet_router, prefix="/api/wallet")
app.include_router(wallet_router, prefix="/wallet")
app.include_router(scraper_router, prefix="/api/scraper")
app.include_router(whatsapp_dashboard_router)
app.include_router(whatsapp_webhook_router)
app.include_router(service_onboarding_router, prefix="/api/onboarding")
app.include_router(ai_insights_router, prefix="/api/tenant/ai-insights")
app.include_router(super_health_router)
app.include_router(google_workspace_router)
from routes.crm import router as crm_router
app.include_router(crm_router)

# Static files
os.makedirs("uploads", exist_ok=True)
app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")
os.makedirs("static", exist_ok=True)
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/download-widget", include_in_schema=False)
async def download_widget_proxy(request: Request):
    """Proxy /api/download-widget → frontend Next.js API route.

    Nginx sends all /api/* traffic to this backend, but the download-widget
    logic lives in the Next.js frontend.  This endpoint forwards the request
    so we don't need an nginx reload to fix routing.
    """
    # In Docker compose, the frontend service is reachable by service name.
    # On local dev, it's at localhost:3000.
    _default = "http://frontend:3000" if os.getenv("ENVIRONMENT") == "production" else "http://127.0.0.1:3000"
    frontend_base = os.getenv("FRONTEND_INTERNAL_URL", _default)
    # Pass all query params through
    qs = str(request.query_params)
    target_url = f"{frontend_base}/api/download-widget"
    if qs:
        target_url += f"?{qs}"

    try:
        resp = await asyncio.to_thread(requests.get, target_url, timeout=30)

        return Response(
            content=resp.content,
            status_code=resp.status_code,
            headers={
                k: v for k, v in resp.headers.items()
                if k.lower() in ("content-type", "content-disposition")
            },
        )
    except Exception as e:
        logger.error("download-widget proxy failed: %s", e)
        raise HTTPException(status_code=502, detail=f"Frontend proxy error: {e}")


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return Response(status_code=204)


async def _monitor_human_mode_ttl():
    # Wait initially to allow startup sequence
    await asyncio.sleep(10)
    while True:
        try:
            rc = get_async_redis_client()
            if rc:
                cursor = 0
                while True:
                    cursor, keys = await rc.scan(cursor, match="human_mode:*", count=100)
                    for key in keys:
                        ttl = await rc.ttl(key)
                        if 0 <= ttl <= 300:
                            parts = key.split(":")
                            if len(parts) == 3:
                                tenant_id = parts[1]
                                session_id = parts[2]
                                payload = {
                                    "type": "human_mode_expiring_soon",
                                    "session_id": session_id,
                                    "tenant_id": tenant_id,
                                    "expires_in_seconds": ttl
                                }
                                await rc.publish(f"live_events:{tenant_id}", json.dumps(payload))
                    if cursor == 0:
                        break
        except Exception as e:
            logger.error(f"TTL Monitor error: {e}")
            
        await asyncio.sleep(300)  # Check every 5 minutes

async def _listen_human_mode_expired():
    # Allow connections to settle
    await asyncio.sleep(5)
    while True:
        try:
            rc = get_async_redis_client()
            if not rc:
                await asyncio.sleep(5)
                continue
                
            try:
                await rc.config_set("notify-keyspace-events", "KEA")
            except Exception as e:
                logger.warning(f"Failed to config notify-keyspace-events: {e}")
                
            pubsub = rc.pubsub()
            await pubsub.psubscribe("__keyevent@0__:expired")
            
            async for message in pubsub.listen():
                if message and message["type"] == "pmessage":
                    key = str(message["data"])
                    if key.startswith("human_mode:"):
                        parts = key.split(":")
                        if len(parts) == 3:
                            tenant_id = parts[1]
                            session_id = parts[2]
                            
                            conn = None
                            try:
                                conn = get_connection()
                                cur = conn.cursor()
                                cur.execute(
                                    "UPDATE chat_sessions SET mode='ai', taken_over_by=NULL "
                                    "WHERE session_id=%s AND tenant_id=%s",
                                    (session_id, tenant_id)
                                )
                                cur.execute(
                                    "INSERT INTO handoff_events (tenant_id, session_id, event_type) "
                                    "VALUES (%s, %s, 'auto_resumed_ttl')",
                                    (tenant_id, session_id)
                                )
                                conn.commit()
                                cur.close()
                            except Exception as dbe:
                                logger.error(f"DB update failed on expiry: {dbe}")
                            finally:
                                if conn:
                                    release_connection(conn)

                            try:
                                payload = {
                                    "type": "bot_resumed",
                                    "session_id": session_id,
                                    "tenant_id": tenant_id,
                                    "timestamp": datetime.utcnow().isoformat() + "Z"
                                }
                                await rc.publish(f"live_events:{tenant_id}", json.dumps(payload))
                            except Exception as pe:
                                logger.error(f"Failed to publish bot_resumed: {pe}")
        except Exception as e:
            logger.error(f"Expired listener error: {e}. Reconnecting in 5s...")
            await asyncio.sleep(5)

@app.on_event("startup")
async def startup_event():
    # Do NOT block uvicorn startup on DB — a hung Supabase connect makes
    # /health return nothing and CI deploy fail with 502 for minutes.
    async def _bg_db_init():
        try:
            logger.info("startup_db_init_begin")
            await asyncio.to_thread(init_conversation_table)
            await asyncio.to_thread(_run_tenant_column_migrations)
            logger.info("startup_db_init_complete")
        except Exception as e:
            logger.error("startup_db_init_failed: %s", e)

    asyncio.create_task(_bg_db_init())
    asyncio.create_task(_monitor_human_mode_ttl())
    asyncio.create_task(_listen_human_mode_expired())

    # Human handoff sweepers (Stream F).
    try:
        from services.handoff import (
            handoff_expirer_loop,
            human_mode_reconciler_loop,
        )
        asyncio.create_task(handoff_expirer_loop(60))
        asyncio.create_task(human_mode_reconciler_loop(300))
    except Exception as e:
        logger.warning("handoff_sweepers_start_failed: %s", e)


def _run_tenant_column_migrations():
    """
    Safe additive migrations — adds missing columns to the tenants table.
    All statements use IF NOT EXISTS so they are fully idempotent and
    will never fail on a fresh DB or a DB that already has these columns.
    """
    migrations = [
        "ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_plan_check",
        "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS tokens_used BIGINT DEFAULT 0",
        # Subscription plan
        "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'free'",
        # Backfill nulls so existing rows return clean values
        "UPDATE tenants SET tokens_used = 0 WHERE tokens_used IS NULL",
        "UPDATE tenants SET plan = 'free' WHERE plan IS NULL",
    ]
    try:
        conn = get_connection()
        cur = conn.cursor()
        for stmt in migrations:
            try:
                cur.execute(stmt)
            except Exception as col_err:
                logger.warning("tenant_migration_skipped: %s | %s", stmt[:60], col_err)
                conn.rollback()
        conn.commit()
        cur.close()
        logger.info("tenant_column_migrations_complete")
    except Exception as e:
        logger.error("tenant_column_migrations_failed: %s", e)
    finally:
        try:
            release_connection(conn)
        except Exception:
            pass


# ---- Redis-backed rate limiter (20 requests/minute per session_id) ----
import time
from fastapi import HTTPException

RATE_LIMIT_MAX = 20
RATE_LIMIT_WINDOW = 60  # seconds

async def check_rate_limit(tenant_id: str, limit: int, window_seconds: int):
    try:
        current_minute = int(time.time() // window_seconds)
        cache_key = f"rate_limit:{tenant_id}:{current_minute}"
        
        rc = get_async_redis_client()
        if not rc:
            return True

        # Atomic increment + expiry in one pipeline
        async with rc.pipeline() as pipe:
            pipe.incr(cache_key)
            pipe.expire(cache_key, window_seconds * 2)  # 2x window for safety
            results = await pipe.execute()
        
        request_count = results[0]
        
        if request_count > limit:
            return False  # Rate limit exceeded
        return True       # Request allowed
    except Exception as e:
        logger.warning("Rate limit Redis error: %s - failing open", e)
        return True



# ---- Exception handler ----


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled_exception path=%s", request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "success": False,
            "error": "Internal Server Error",
            "detail": str(exc),
            "intent": "error",
            "reply": "An unexpected internal error occurred.",
        },
    )


def save_lead(tenant_id: str, session_id: str, lead_data: dict) -> None:
    """Save or update a lead captured by the bot."""
    name = lead_data.get("name") or ""
    email = lead_data.get("email") or ""
    phone = lead_data.get("phone") or ""
    interest = lead_data.get("interest") or ""
    if not email and not phone and not name:
        return  # Nothing worth saving
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        # Upsert: if same email+tenant exists, update it
        if email:
            cur.execute(
                """
                INSERT INTO leads 
                    (tenant_id, session_id, name, email, phone, 
                     interest, source, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, 'chat', NOW(), NOW())
                ON CONFLICT DO NOTHING
            """,
                (tenant_id, session_id, name, email, phone, interest),
            )
        else:
            cur.execute(
                """
                INSERT INTO leads 
                    (tenant_id, session_id, name, email, phone,
                     interest, source, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, 'chat', NOW(), NOW())
            """,
                (tenant_id, session_id, name, email, phone, interest),
            )
        conn.commit()
        cur.close()
        logger.info("lead_saved tenant=%s email=%s name=%s", tenant_id, email, name)
    except Exception as e:
        logger.error("save_lead failed: %s", e)
        if conn:
            try:
                conn.rollback()
            except:
                pass
    finally:
        if conn:
            release_connection(conn)


@app.get("/admin.html")
async def serve_admin_panel():
    return FileResponse("docs/admin/admin.html")


# ---- Health check endpoint ----


@app.get("/")
def root():
    return {"message": "Frosty bot running "}


@app.get("/health")
def health():
    return {"status": "ok"}


import secrets

# Store OAuth states temporarily in Redis to prevent CSRF attacks and persist across reloads
# _oauth_states: dict = {}


def _sanitize_frontend_base(candidate: Optional[str]) -> Optional[str]:
    if not candidate:
        return None

    value = candidate.strip()
    if not value:
        return None

    parsed = urllib.parse.urlparse(value)
    if not parsed.scheme or not parsed.netloc:
        parsed = urllib.parse.urlparse(f"https://{value}")

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None

    host = (parsed.hostname or "").lower()
    is_local = host in {"localhost", "127.0.0.1"}
    is_frostrek = (
        host == "frostrek.com"
        or host.endswith(".frostrek.com")
        or host == "frostrek.com.ng"
        or host.endswith(".frostrek.com.ng")
    )
    if not (is_local or is_frostrek):
        return None

    return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")


def _resolve_frontend_base(
    request: Optional[Request] = None,
    frontend_url: Optional[str] = None,
) -> str:
    """Return the frontend base URL, fully driven by env vars via settings."""
    if frontend_url:
        sanitized = _sanitize_frontend_base(frontend_url)
        if sanitized:
            return sanitized
    if os.getenv("ENVIRONMENT") == "production":
        return settings.FRONTEND_URL_PROD or settings.FRONTEND_URL
    return settings.FRONTEND_URL


def _resolve_google_redirect_uri(request: Optional[Request] = None) -> str:
    """Return Google OAuth redirect URI, fully driven by env vars via settings."""
    if settings.GOOGLE_REDIRECT_URI:
        return settings.GOOGLE_REDIRECT_URI
    if os.getenv("ENVIRONMENT") == "production":
        return settings.GOOGLE_REDIRECT_URI_PROD
    return settings.GOOGLE_REDIRECT_URI_LOCAL


def _resolve_tenant_id(tenant_id: Optional[str], authorization: Optional[str]) -> str:
    """Resolve tenant_id from query param first, then JWT bearer token."""
    if tenant_id:
        return tenant_id
    if authorization:
        try:
            token = authorization.replace("Bearer ", "").strip()
            if token:
                payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
                from_token = payload.get("tenant_id")
                if from_token:
                    return str(from_token)
        except Exception:
            pass
    return "default"


# ---- Chat endpoint ----


class ChatRequest(BaseModel):
    session_id: str
    message: Optional[str] = None
    audio: Optional[str] = None
    voice_response: Optional[bool] = False
    continuous_mode: Optional[bool] = False


YES_PHRASES = [
    "yes",
    "yeah",
    "yep",
    "yup",
    "sure",
    "okay",
    "ok",
    "confirm",
    "confirmed",
    "send it",
    "go ahead",
    "do it",
    "please",
    "send",
    "yes please",
    "absolutely",
    "correct",
    "right",
    "affirmative",
]

NO_PHRASES = [
    "no",
    "nope",
    "nah",
    "cancel",
    "stop",
    "don't",
    "do not",
    "never mind",
    "nevermind",
    "abort",
    "skip",
    "negative",
    "not now",
]


from fastapi.responses import StreamingResponse
import asyncio


async def _validate_api_key(request: Request) -> str:
    """
    Validates X-API-Key header against tenants table.
    Returns tenant_id on success. Raises 401/403 on failure.
    Used by the public /chat endpoint for widget embeds.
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
        async with pool.acquire() as conn:
            sub = await get_tenant_subscription(conn, tid)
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


# ---- Admin endpoints ----




@app.get("/widget.js")
@app.get("/static/widget.js")
async def serve_widget():
    import os as _os
    from fastapi.responses import FileResponse

    widget_path = _os.path.join(_os.path.dirname(__file__), "static", "widget.js")
    if not _os.path.exists(widget_path):
        from fastapi.responses import Response

        return Response("Widget file not found", status_code=404)
    with open(widget_path, "r", encoding="utf-8") as f:
        content = f.read()

    # Browsers on customer sites must call the public bot-api URL, not Docker internals.
    bot_api_url = (
        _os.getenv("PUBLIC_BOT_API_URL", "").strip()
        or _os.getenv("NEXT_PUBLIC_BOT_URL", "").strip()
        or _os.getenv("BOT_API_URL", "").strip()
        or "https://frostyagent.com/bot-api"
    ).rstrip("/")
    if any(
        token in bot_api_url
        for token in ("langgraph", "127.0.0.1", "localhost", ":8001", ":8012")
    ):
        frontend = _os.getenv("FRONTEND_URL_PROD", _os.getenv("FRONTEND_URL", "")).strip().rstrip("/")
        bot_api_url = f"{frontend or 'https://frostyagent.com'}/bot-api"

    content = content.replace("{{BOT_API_URL}}", f"{bot_api_url}/chat")

    from fastapi.responses import Response

    return Response(
        content,
        media_type="application/javascript",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
            "Access-Control-Allow-Origin": "*",
        },
    )


@app.get("/widget/config")
async def widget_config(request: Request):
    api_key = request.headers.get("x-api-key", "")
    tenant_id = "default"
    if api_key:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute("SELECT tenant_id FROM tenants WHERE api_key = %s", (api_key,))
            row = cur.fetchone()
            cur.close()
            if row:
                tenant_id = row[0]
        except Exception:
            pass
        finally:
            if conn:
                release_connection(conn)
    from services.bot_config import get_bot_config

    config = get_bot_config(tenant_id)
    return JSONResponse(
        {
            "bot_name": config.get("bot_name") or "",
            "tone": config.get("tone", "Professional"),
            "language": config.get("language", "English"),
            "fallback": config.get("fallback_message", ""),
            "company": config.get("company_name", ""),
            "widget_welcome": config.get("widget_welcome") or "",
            "widget_quick_replies": config.get("widget_quick_replies") or "",
            "widget_placeholder": config.get("widget_placeholder")
            or "Type your message...",
        }
    )


def _admin_serialize_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "isoformat") and callable(value.isoformat):
        try:
            return value.isoformat()
        except Exception:
            pass
    try:
        from decimal import Decimal

        if isinstance(value, Decimal):
            return float(value)
    except Exception:
        pass
    return value


def _admin_row_to_dict(cursor: Any, row: Any) -> dict[str, Any]:
    columns = [d[0] for d in (cursor.description or [])]
    return {
        columns[idx]: _admin_serialize_value(value)
        for idx, value in enumerate(row)
    }


def _admin_rows_to_dicts(cursor: Any, rows: list[Any]) -> list[dict[str, Any]]:
    columns = [d[0] for d in (cursor.description or [])]
    out: list[dict[str, Any]] = []
    for row in rows:
        out.append(
            {
                columns[idx]: _admin_serialize_value(value)
                for idx, value in enumerate(row)
            }
        )
    return out


def _admin_set_session_mode(
    cur: Any,
    *,
    session_id: str,
    tenant_id: str,
    mode: str,
    taken_over_by: Optional[str],
) -> Optional[dict[str, Any]]:
    # First try to update an existing session row.
    cur.execute(
        """
        UPDATE chat_sessions
        SET mode = %s,
            taken_over_by = %s,
            taken_over_at = CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            updated_at = NOW()
        WHERE session_id = %s
          AND tenant_id = %s
        RETURNING *
        """,
        (mode, taken_over_by, mode, session_id, tenant_id),
    )
    row = cur.fetchone()
    if row:
        return _admin_row_to_dict(cur, row)

    # If missing, create from known conversation context and set requested mode.
    cur.execute(
        """
        INSERT INTO chat_sessions (
            session_id,
            tenant_id,
            mode,
            taken_over_by,
            taken_over_at,
            user_email,
            created_at,
            updated_at
        )
        VALUES (
            %s,
            %s,
            %s,
            %s,
            CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            (
                SELECT cm.user_email
                FROM conversation_memory cm
                WHERE cm.session_id = %s
                  AND cm.tenant_id = %s
                  AND cm.user_email IS NOT NULL
                  AND cm.user_email <> ''
                ORDER BY cm.created_at DESC
                LIMIT 1
            ),
            NOW(),
            NOW()
        )
        ON CONFLICT (session_id) DO UPDATE
        SET mode = EXCLUDED.mode,
            taken_over_by = EXCLUDED.taken_over_by,
            taken_over_at = EXCLUDED.taken_over_at,
            updated_at = NOW()
        WHERE chat_sessions.tenant_id = EXCLUDED.tenant_id
        RETURNING *
        """,
        (
            session_id,
            tenant_id,
            mode,
            taken_over_by,
            mode,
            session_id,
            tenant_id,
        ),
    )
    row = cur.fetchone()
    if row:
        return _admin_row_to_dict(cur, row)
    return None


@app.websocket("/ws/admin/{tenant_id}")
async def websocket_admin(tenant_id: str, ws: WebSocket):
    await ws.accept()
    await ws_manager.connect_admin(tenant_id, ws)
    try:
        while True:
            payload = await ws.receive_json()
            if not isinstance(payload, dict):
                continue

            session_id = str(payload.get("session_id") or "").strip()
            text = str(payload.get("text") or "").strip()
            if not session_id or not text:
                continue

            await _ws_insert_conversation_message(
                role="admin",
                content=text,
                session_id=session_id,
                tenant_id=tenant_id,
            )
            try:
                rc_async = get_async_redis_client()
                if rc_async:
                    admin_evt = {
                        "type": "new_message",
                        "session_id": session_id,
                        "tenant_id": tenant_id,
                        "message": {
                            "session_id": session_id,
                            "role": "admin",
                            "content": text,
                            "created_at": datetime.utcnow().isoformat() + "Z",
                        },
                    }
                    await rc_async.publish(f"live_events:{tenant_id}", json.dumps(admin_evt))
            except Exception as _pe:
                logger.warning("ws_admin_pub_failed: %s", _pe)

            # WhatsApp handoff: admin replies must also go out via Meta Graph API.
            is_wa = (
                "--whatsapp--" in session_id.lower()
                or ":whatsapp:" in session_id.lower()
                or bool(re.fullmatch(r"\d{10,15}", session_id))
            )
            if is_wa:
                try:
                    from services.whatsapp_session import (
                        normalize_phone,
                        set_bot_paused_sync,
                    )
                    from services.whatsapp_service import send_whatsapp_message as wa_send

                    phone = session_id
                    if "--whatsapp--" in session_id:
                        phone = session_id.split("--whatsapp--", 1)[-1]
                    phone = normalize_phone(phone)
                    wa_result = await wa_send(
                        tenant_id, phone, text, sender_type="human"
                    )
                    if wa_result.get("success"):
                        await asyncio.to_thread(
                            set_bot_paused_sync, tenant_id, phone, True
                        )
                        logger.info(
                            "ws_admin_whatsapp_delivered tenant=%s phone=%s",
                            tenant_id,
                            phone,
                        )
                    else:
                        logger.warning(
                            "ws_admin_whatsapp_send_failed tenant=%s phone=%s err=%s",
                            tenant_id,
                            phone,
                            wa_result.get("error"),
                        )
                except Exception as wa_err:
                    logger.warning(
                        "ws_admin_whatsapp_route_failed tenant=%s session=%s: %s",
                        tenant_id,
                        session_id,
                        wa_err,
                    )

            await ws_manager.send_to_user(
                session_id,
                {"role": "admin", "text": text},
            )
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.error("ws_admin_loop_error tenant_id=%s err=%s", tenant_id, exc)
    finally:
        await ws_manager.disconnect_admin(tenant_id, ws)


@app.websocket("/ws/chat/{session_id}")
async def websocket_chat(session_id: str, ws: WebSocket):
    await ws.accept()
    await ws_manager.connect_user(session_id, ws)
    session_tenant_id = await _ws_get_session_tenant_id(session_id)
    client_ip = _ws_get_client_ip(ws)
    client_location = await asyncio.to_thread(_ws_lookup_location_sync, client_ip)
    try:
        while True:
            payload = await ws.receive_json()
            if not isinstance(payload, dict):
                continue

            text = str(payload.get("text") or "").strip()
            if not session_tenant_id:
                session_tenant_id = await _ws_get_session_tenant_id(session_id)

            payload_tenant_id = str(payload.get("tenant_id") or "").strip()
            tenant_id = session_tenant_id or payload_tenant_id or "default"

            if session_tenant_id and payload_tenant_id and payload_tenant_id != session_tenant_id:
                logger.warning(
                    "ws_chat_payload_tenant_mismatch session_id=%s payload_tenant=%s session_tenant=%s",
                    session_id,
                    payload_tenant_id,
                    session_tenant_id,
                )

            if not session_tenant_id and tenant_id != "default":
                session_tenant_id = tenant_id

            user_email_raw = payload.get("user_email")
            user_email = str(user_email_raw).strip() if user_email_raw else None

            if not text:
                continue

            # ---- Redis rate limit (20 req/min per session) ----
            # Key: session_id  |  Limit: RATE_LIMIT_MAX / RATE_LIMIT_WINDOW
            # Fails open if Redis is unavailable (check_rate_limit returns True)
            allowed = await check_rate_limit(
                tenant_id=session_id,
                limit=RATE_LIMIT_MAX,
                window_seconds=RATE_LIMIT_WINDOW,
            )
            if not allowed:
                logger.warning(
                    "ws_chat_rate_limited session_id=%s tenant_id=%s",
                    session_id,
                    tenant_id,
                )
                await ws.send_json({
                    "role": "assistant",
                    "text": "You're sending messages too quickly. Please wait a moment before trying again.",
                    "rate_limited": True,
                })
                continue

            metadata = {
                "ip": client_ip,
                "location": client_location,
            }

            await _ws_insert_conversation_message(
                role="user",
                content=text,
                session_id=session_id,
                tenant_id=tenant_id,
                user_email=user_email,
                metadata=metadata,
            )

            mode = await _ws_get_chat_mode(session_id, tenant_id)

            if mode == "human":
                await ws_manager.send_to_admin(
                    tenant_id,
                    {
                        "session_id": session_id,
                        "role": "user",
                        "text": text,
                        "mode": "human",
                        "metadata": metadata,
                    },
                )
                # Also publish to Redis so admin SSE stream receives the message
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
                        await rc_async.publish(f"live_events:{tenant_id}", json.dumps(user_evt))
                except Exception as _pub_err:
                    logger.warning("ws_chat_human_pub_failed: %s", _pub_err)
                continue

            reply = await _ws_run_ai_chat(session_id=session_id, tenant_id=tenant_id, text=text)
            # Only send and persist a reply when there is actual content.
            # An empty reply signals a transient human-takeover race — stay silent.
            if reply:
                await ws.send_json({"role": "assistant", "text": reply})
                await _ws_insert_conversation_message(
                    role="assistant",
                    content=reply,
                    session_id=session_id,
                    tenant_id=tenant_id,
                    user_email=user_email,
                )
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.error("ws_chat_loop_error session_id=%s err=%s", session_id, exc)
    finally:
        await ws_manager.disconnect_user(session_id, ws)
