from fastapi import APIRouter, Request, HTTPException, Depends, Header
from typing import Optional
from fastapi.responses import JSONResponse, RedirectResponse
import os, urllib.parse, logging, json, jwt
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from services.redis_client import get_redis_client
import google_auth_oauthlib.flow
from googleapiclient.discovery import build
from google.oauth2.credentials import Credentials

logger = logging.getLogger(__name__)

router = APIRouter()

_oauth_states_fallback = {}

@router.get("/auth/google")
async def google_auth_start(
    request: Request,
    tenant_id: Optional[str] = None,
    frontend_url: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    """
    Start Google OAuth flow.
    Frontend calls this to get auth URL.
    """
    try:
        resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
        from services.google_auth import get_authorization_url

        google_redirect_uri = _resolve_google_redirect_uri(request)
        url, state, code_verifier = get_authorization_url(
            redirect_uri=google_redirect_uri
        )
        print(f"DEBUG OAUTH URL: {url}")
        resolved_frontend_base = _resolve_frontend_base(
            request=request,
            frontend_url=frontend_url,
        )

        # Store state with tenant_id and code_verifier
        state_payload = {
            "tenant_id": resolved_tenant_id,
            "code_verifier": code_verifier,
            "frontend_url": resolved_frontend_base,
            "google_redirect_uri": google_redirect_uri,
            "return_to": request.query_params.get("return_to"),
        }
        rc = get_redis_client()
        saved_to_redis = False
        if rc:
            try:
                rc.setex(f"oauth_state:{state}", 3600, json.dumps(state_payload))
                saved_to_redis = True
            except Exception as e:
                logger.warning("Failed to save oauth state to Redis: %s", e)
        if not saved_to_redis:
            _oauth_states_fallback[state] = state_payload

        return JSONResponse({"success": True, "auth_url": url, "state": state})

    except Exception as e:
        logger.error("google_auth_start failed: %s", e)
        import traceback

        print(f"DEBUG OAUTH ERROR: {str(e)}")
        print(traceback.format_exc())
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


@router.get("/auth/google/callback")
async def google_auth_callback(code: str = None, state: str = None, error: str = None):
    """
    Google OAuth callback.
    Exchanges code for tokens and saves them.
    """
    try:
        # Get tenant_id and code_verifier from state
        rc = get_redis_client()
        state_data = {}
        retrieved_from_redis = False
        if state:
            if rc:
                try:
                    raw_state = rc.get(f"oauth_state:{state}")
                    if raw_state:
                        state_data = json.loads(raw_state)
                        rc.delete(f"oauth_state:{state}")
                        retrieved_from_redis = True
                except Exception as e:
                    logger.warning("Failed to retrieve oauth state from Redis: %s", e)
            if not retrieved_from_redis:
                state_data = _oauth_states_fallback.pop(state, {})
        
        if isinstance(state_data, str):
            tenant_id = state_data
            code_verifier = None
            frontend_base = _resolve_frontend_base()
            google_redirect_uri = _resolve_google_redirect_uri()
        else:
            tenant_id = state_data.get("tenant_id", "default")
            code_verifier = state_data.get("code_verifier")
            frontend_base = _resolve_frontend_base(
                frontend_url=state_data.get("frontend_url")
            )
            google_redirect_uri = (
                state_data.get("google_redirect_uri") or _resolve_google_redirect_uri()
            )

        if error:
            logger.warning("OAuth error: %s", error)
            from fastapi.responses import RedirectResponse
            return RedirectResponse(f"{frontend_base}/dashboard/integrations?error={error}")

        if not code or not state:
            return JSONResponse(
                {"success": False, "error": "Missing code or state"}, status_code=400
            )

        from services.google_auth import (
            exchange_code_for_tokens,
            get_user_email,
            save_tokens,
        )

        # Exchange code for tokens
        tokens = exchange_code_for_tokens(
            code,
            state,
            code_verifier=code_verifier,
            redirect_uri=google_redirect_uri,
        )

        # Get user email
        email = get_user_email(tokens["access_token"])

        # Save tokens to DB
        account_id = save_tokens(tenant_id, tokens, email)

        if account_id:
            logger.info("google_oauth_success tenant=%s email=%s account=%s", tenant_id, email, account_id)
            try:
                from services.google_workspace import sync_workspace

                sync_result = sync_workspace(tenant_id, account_id)
                if not sync_result.get("success"):
                    logger.warning(
                        "google_workspace_sync_after_oauth failed tenant=%s err=%s",
                        tenant_id,
                        sync_result.get("error"),
                    )
            except Exception as sync_err:
                logger.warning(
                    "google_workspace_sync_after_oauth exception tenant=%s err=%s",
                    tenant_id,
                    sync_err,
                )
            from fastapi.responses import RedirectResponse

            return_to = state_data.get("return_to")
            if return_to == "onboarding":
                return RedirectResponse(f"{frontend_base}/onboarding/profile")
            elif return_to:
                # Allow generic return_to if it starts with /
                path = return_to if return_to.startswith("/") else f"/{return_to}"
                return RedirectResponse(f"{frontend_base}{path}")
            
            return RedirectResponse(f"{frontend_base}/dashboard/integrations")
        else:
            return JSONResponse(
                {"success": False, "error": "Failed to save tokens"}, status_code=500
            )

    except Exception as e:
        logger.error("google_auth_callback failed: %s", e)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


@router.get("/auth/google/status")
async def google_auth_status(
    tenant_id: Optional[str] = None, authorization: Optional[str] = Header(None)
):
    """Check if Google Calendar is connected."""
    try:
        resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
        from services.google_auth import is_calendar_connected
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT email, connected
                FROM google_oauth_tokens
                WHERE tenant_id = %s
            """,
                (resolved_tenant_id,),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        if row and row[1]:
            return JSONResponse({"connected": True, "email": row[0]})
        return JSONResponse({"connected": False, "email": None})

    except Exception as e:
        logger.error("google_auth_status failed: %s", e)
        return JSONResponse({"connected": False, "email": None})


@router.delete("/auth/google/disconnect")
async def google_disconnect(
    tenant_id: Optional[str] = None, authorization: Optional[str] = Header(None)
):
    """Disconnect Google Calendar."""
    try:
        resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE google_oauth_tokens
                SET connected = FALSE,
                    updated_at = 
                        CURRENT_TIMESTAMP
                WHERE tenant_id = %s
            """,
                (resolved_tenant_id,),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        # Clear Redis cache immediately
        try:
            rc = get_redis_client()
            if rc:
                rc.delete(f"tenant_profile:{resolved_tenant_id}")
        except Exception as e:
            logger.error(f"Failed to clear redis cache on disconnect: {e}")

        return JSONResponse({"success": True, "message": "Calendar disconnected"})

    except Exception as e:
        logger.error("google_disconnect failed: %s", e)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


@router.get("/integrations/google")
async def integrations_google_start(
    request: Request,
    tenant_id: Optional[str] = None,
    frontend_url: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    """Compatibility route: starts Google OAuth and redirects to consent screen."""
    from services.google_auth import get_authorization_url

    resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
    resolved_frontend_base = _resolve_frontend_base(
        request=request,
        frontend_url=frontend_url,
    )
    resolved_google_redirect_uri = _resolve_google_redirect_uri(request)
    url, state, code_verifier = get_authorization_url(redirect_uri=resolved_google_redirect_uri)
    state_payload = {
        "tenant_id": resolved_tenant_id,
        "code_verifier": code_verifier,
        "frontend_url": resolved_frontend_base,
        "google_redirect_uri": resolved_google_redirect_uri,
        "return_to": request.query_params.get("return_to"),
    }
    rc = get_redis_client()
    saved_to_redis = False
    if rc:
        try:
            rc.setex(f"oauth_state:{state}", 3600, json.dumps(state_payload))
            saved_to_redis = True
        except Exception as e:
            logger.warning("Failed to save oauth state to Redis in integrations_google_start: %s", e)
    if not saved_to_redis:
        _oauth_states_fallback[state] = state_payload
    return RedirectResponse(url)


@router.get("/integrations/google/callback")
async def integrations_google_callback(
    code: str = None, state: str = None, error: str = None
):
    """Compatibility route: reuses existing OAuth callback processing."""
    return await google_auth_callback(code=code, state=state, error=error)


@router.get("/integrations/google/status")
async def integrations_google_status(
    tenant_id: Optional[str] = None, authorization: Optional[str] = Header(None)
):
    """Compatibility route: reuses existing Google status endpoint."""
    resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
    return await google_auth_status(
        tenant_id=resolved_tenant_id, authorization=authorization
    )


@router.delete("/integrations/google/disconnect")
async def integrations_google_disconnect(
    tenant_id: Optional[str] = None, authorization: Optional[str] = Header(None)
):
    """Compatibility route: reuses existing Google disconnect endpoint."""
    resolved_tenant_id = _resolve_tenant_id(tenant_id, authorization)
    return await google_disconnect(
        tenant_id=resolved_tenant_id, authorization=authorization
    )


# ════ SLACK OAUTH ════


def _sanitize_frontend_base(candidate: Optional[str]) -> Optional[str]:
    if not candidate:
        return None

    value = candidate.strip()
    if not value:
        return None

    parsed = urllib.parse.urlparse(value)
    if not parsed.scheme or not parsed.netloc:
        # Bare host like "localhost" → prefer http for local, https otherwise
        host_guess = value.split("/")[0].split(":")[0].lower()
        scheme = "http" if host_guess in {"localhost", "127.0.0.1"} else "https"
        parsed = urllib.parse.urlparse(f"{scheme}://{value}")

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None

    host = (parsed.hostname or "").lower()
    is_local = host in {"localhost", "127.0.0.1"}
    is_frostrek = (
        host == "frostrek.com"
        or host.endswith(".frostrek.com")
        or host == "frostrek.com.ng"
        or host.endswith(".frostrek.com.ng")
        or host == "frostyagent.com"
        or host.endswith(".frostyagent.com")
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

    # Prefer browser Origin/Referer on local OAuth so redirects hit :3000
    if request is not None:
        for header in ("origin", "referer"):
            candidate = request.headers.get(header)
            sanitized = _sanitize_frontend_base(candidate)
            if sanitized:
                return sanitized

    raw = (
        settings.FRONTEND_URL_PROD
        if os.getenv("ENVIRONMENT") == "production"
        else settings.FRONTEND_URL
    )
    sanitized = _sanitize_frontend_base(raw)
    if request:
        origin = request.headers.get("origin") or request.headers.get("referer")
        if origin:
            parsed = urllib.parse.urlparse(origin)
            if parsed.scheme and parsed.netloc:
                return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        host = request.headers.get("host")
        if host:
            scheme = "https" if request.headers.get("x-forwarded-proto") == "https" else "http"
            return f"{scheme}://{host}".rstrip("/")
    return "http://localhost:3000"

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


