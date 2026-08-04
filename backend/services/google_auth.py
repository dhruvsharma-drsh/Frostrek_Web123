import os
import json
from datetime import datetime, timedelta
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from logger_config import logger
from services.token_crypto import decrypt_secret, encrypt_secret

SCOPES = [
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.events",
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/drive.file",
]

def resolve_google_redirect_uri(override: str | None = None) -> str:
    """Resolve the Google OAuth redirect URI from environment variables.
    Priority: override arg → GOOGLE_REDIRECT_URI → env-specific fallbacks.
    No frostrek.com strings are hardcoded here — all URLs live in .env files.
    """
    if override:
        return override
    # Single unified key takes priority (simplest prod setup)
    unified = os.getenv("GOOGLE_REDIRECT_URI", "").strip()
    if unified:
        return unified
    # Fall back to environment-specific keys
    if os.getenv("ENVIRONMENT") == "production":
        return os.getenv("GOOGLE_REDIRECT_URI_PROD", "")
    return os.getenv("GOOGLE_REDIRECT_URI_LOCAL", "http://localhost:8000/auth/google/callback")


def _get_client_config(redirect_uri: str) -> dict:
    return {
        "web": {
            "client_id": os.getenv("GOOGLE_CLIENT_ID"),
            "client_secret": os.getenv("GOOGLE_CLIENT_SECRET"),
            "redirect_uris": [redirect_uri],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }


def get_oauth_flow(
    state: str = None,
    redirect_uri: str | None = None,
) -> Flow:
    """Create and return OAuth flow."""
    resolved_redirect_uri = resolve_google_redirect_uri(redirect_uri)
    flow = Flow.from_client_config(
        _get_client_config(resolved_redirect_uri),
        scopes=SCOPES,
        state=state
    )
    flow.redirect_uri = resolved_redirect_uri
    return flow


def get_authorization_url(
    redirect_uri: str | None = None,
) -> tuple[str, str, str]:
    """
    Generate Google OAuth authorization URL.
    Returns (url, state, code_verifier) tuple.
    """
    flow = get_oauth_flow(redirect_uri=redirect_uri)
    url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent"
    )
    code_verifier = getattr(flow, 'code_verifier', None)
    return url, state, code_verifier


def exchange_code_for_tokens(
    code: str,
    state: str,
    code_verifier: str = None,
    redirect_uri: str | None = None,
) -> dict:
    """
    Exchange authorization code for tokens.
    Returns token dict.
    """
    flow = get_oauth_flow(
        state=state,
        redirect_uri=redirect_uri,
    )
    if code_verifier:
        flow.code_verifier = code_verifier
    flow.fetch_token(code=code)
    credentials = flow.credentials
    
    return {
        "access_token": credentials.token,
        "refresh_token": credentials.refresh_token,
        "token_expiry": (
            datetime.utcnow() + timedelta(hours=1)
        ).isoformat(),
        "scope": " ".join(SCOPES)
    }


def get_user_email(access_token: str) -> str:
    """Get Google account email from token."""
    try:
        from google.oauth2.credentials import (
            Credentials
        )
        creds = Credentials(token=access_token)
        service = build(
            "oauth2", "v2",
            credentials=creds
        )
        info = service.userinfo().get().execute()
        return info.get("email", "")
    except Exception as e:
        logger.error(
            "get_user_email failed: %s", e
        )
        return ""


def _encrypt_token(value: str | None) -> str | None:
    if not value:
        return None
    return encrypt_secret(value)


def _decrypt_token(value: str | None) -> str | None:
    if not value:
        return None
    return decrypt_secret(value)


def save_tokens(
    tenant_id: str,
    tokens: dict,
    email: str,
    display_name: str | None = None,
) -> str | None:
    """Save OAuth tokens to tenant_google_accounts. Returns account_id."""
    try:
        from services.google_accounts import upsert_account_tokens

        account_id = upsert_account_tokens(
            tenant_id, email, tokens, display_name=display_name
        )
        if not account_id:
            return None

        try:
            from services.redis_client import get_redis_client
            rc = get_redis_client()
            if rc:
                rc.delete(f"tenant_profile:{tenant_id}")
        except Exception as e:
            logger.error("Failed to clear redis cache after save_tokens: %s", e)

        return account_id
    except Exception as e:
        logger.error("save_tokens failed: %s", e)
        return None


def get_calendar_service(tenant_id: str, account_id: str | None = None):
    """
    Build Google Calendar service for tenant (optionally a specific account).
    Automatically refreshes token if expired.
    Returns service or None if not connected.
    """
    try:
        from services.google_accounts import get_account, get_primary_account_id

        if not account_id:
            account_id = get_primary_account_id(tenant_id)
        if not account_id:
            logger.warning("No Google account for tenant=%s", tenant_id)
            return None

        account = get_account(tenant_id, account_id)
        if not account:
            logger.warning("Google account not found tenant=%s account=%s", tenant_id, account_id)
            return None

        access_token = _decrypt_token(account["access_token"])
        refresh_token = _decrypt_token(account["refresh_token"])
        token_expiry = account["token_expiry"]
        
        if not access_token:
            logger.warning("No usable OAuth token for tenant=%s", tenant_id)
            return None
        
        # Build credentials
        creds = Credentials(
            token=access_token,
            refresh_token=refresh_token,
            token_uri=(
                "https://oauth2.googleapis"
                ".com/token"
            ),
            client_id=os.getenv(
                "GOOGLE_CLIENT_ID"
            ),
            client_secret=os.getenv(
                "GOOGLE_CLIENT_SECRET"
            ),
            scopes=SCOPES
        )
        
        # Refresh if expired
        # Handle both string and datetime
        if token_expiry:
            if isinstance(token_expiry, str):
                token_expiry = datetime.fromisoformat(
                    token_expiry.replace("Z", "")
                )
            # Strip timezone if present
            if hasattr(token_expiry, 'tzinfo') \
                    and token_expiry.tzinfo:
                from datetime import timezone
                token_expiry = token_expiry.replace(
                    tzinfo=None
                )
            if datetime.utcnow() >= token_expiry:
                from google.auth.transport.requests\
                    import Request
                creds.refresh(Request())
            
            # Save refreshed token
                from services.google_accounts import save_refreshed_tokens
                save_refreshed_tokens(
                    account_id,
                    creds.token,
                    creds.refresh_token,
                )
        
        from datetime import datetime as _dt
        if hasattr(creds, 'expiry') and creds.expiry:
            logger.info(
                "token_expiry=%s now=%s expired=%s",
                creds.expiry,
                _dt.utcnow(),
                creds.expired
            )
        if hasattr(creds, 'expired') and creds.expired:
            logger.warning(
                "google_token_expired "
                "tenant=%s attempting_refresh",
                tenant_id
            )
            try:
                from google.auth.transport.requests \
                    import Request
                creds.refresh(Request())
                logger.info(
                    "token_refreshed_successfully "
                    "tenant=%s",
                    tenant_id
                )
            except Exception as e:
                logger.error(
                    "token_refresh_failed "
                    "tenant=%s error=%s",
                    tenant_id, e
                )
                return None

        logger.info(
            "calendar_service_created "
            "tenant=%s token_valid=%s",
            tenant_id,
            True
        )
        return build(
            "calendar", "v3",
            credentials=creds
        )
    
    except Exception as e:
        logger.error(
            "get_calendar_service failed "
            "tenant=%s error=%s",
            tenant_id, e
        )
        return None


def get_gmail_service(tenant_id: str, account_id: str | None = None):
    """Build Gmail API service using the Integrations Google account.

    Same OAuth tokens / refresh path as Calendar. Returns
    ``(service, from_email)`` or ``(None, None)`` when not connected.
    """
    try:
        from services.google_accounts import get_account, get_primary_account_id

        if not account_id:
            account_id = get_primary_account_id(tenant_id)
        if not account_id:
            logger.warning("No Google account for Gmail send tenant=%s", tenant_id)
            return None, None

        account = get_account(tenant_id, account_id)
        if not account:
            logger.warning(
                "Google account not found for Gmail tenant=%s account=%s",
                tenant_id, account_id,
            )
            return None, None

        access_token = _decrypt_token(account["access_token"])
        refresh_token = _decrypt_token(account["refresh_token"])
        token_expiry = account["token_expiry"]
        from_email = (account.get("email") or "").strip()

        if not access_token:
            logger.warning("No usable OAuth token for Gmail tenant=%s", tenant_id)
            return None, None

        creds = Credentials(
            token=access_token,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=os.getenv("GOOGLE_CLIENT_ID"),
            client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
            scopes=SCOPES,
        )

        if token_expiry:
            if isinstance(token_expiry, str):
                token_expiry = datetime.fromisoformat(
                    token_expiry.replace("Z", "")
                )
            if hasattr(token_expiry, "tzinfo") and token_expiry.tzinfo:
                token_expiry = token_expiry.replace(tzinfo=None)
            creds.expiry = token_expiry
            if datetime.utcnow() >= token_expiry:
                from google.auth.transport.requests import Request

                creds.refresh(Request())
                from services.google_accounts import save_refreshed_tokens

                save_refreshed_tokens(
                    account_id,
                    creds.token,
                    creds.refresh_token,
                )

        if hasattr(creds, "expired") and creds.expired and creds.refresh_token:
            from google.auth.transport.requests import Request

            creds.refresh(Request())
            from services.google_accounts import save_refreshed_tokens

            save_refreshed_tokens(
                account_id,
                creds.token,
                creds.refresh_token,
            )

        service = build("gmail", "v1", credentials=creds, cache_discovery=False)
        logger.info(
            "gmail_service_created tenant=%s email=%s",
            tenant_id, from_email,
        )
        return service, from_email
    except Exception as e:
        logger.error(
            "get_gmail_service failed tenant=%s error=%s",
            tenant_id, e,
        )
        return None, None


def is_calendar_connected(
    tenant_id: str
) -> bool:
    """Check if tenant has at least one connected Google calendar account."""
    try:
        from services.google_accounts import count_connected_accounts
        return count_connected_accounts(tenant_id) > 0
    except Exception as e:
        logger.error("is_calendar_connected failed: %s", e)
        return False
