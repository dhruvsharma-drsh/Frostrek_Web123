import os

from datetime import datetime, timedelta

from google.oauth2.credentials import Credentials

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

def get_calendar_service(tenant_id: str, account_id: str | None = None):

    """Build Google Calendar service for tenant (optional specific account)."""

    from db_config import get_connection, release_connection

    from services.google_accounts import get_account, get_primary_account_id, save_refreshed_tokens

    conn = None

    cur = None

    try:

        if not account_id:

            account_id = get_primary_account_id(tenant_id)

        if not account_id:

            logger.warning("get_calendar_service: no account for tenant=%s", tenant_id)

            return None

        account = get_account(tenant_id, account_id)

        if not account:

            logger.warning(

                "get_calendar_service: account missing tenant=%s account=%s",

                tenant_id,

                account_id,

            )

            return None

        access_token = decrypt_secret(account["access_token"]) if account["access_token"] else None

        refresh_token = decrypt_secret(account["refresh_token"]) if account["refresh_token"] else None

        token_expiry = account["token_expiry"]

        if not access_token:
            logger.warning("get_calendar_service: empty token tenant=%s", tenant_id)
            return None

        creds = Credentials(
            token=access_token,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=os.getenv("GOOGLE_CLIENT_ID"),
            client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
            # Omit scopes if we have a refresh token, otherwise Google throws invalid_scope
            # if the codebase SCOPES list has changed since the user originally authorized.
            scopes=SCOPES if not refresh_token else None,
        )

        if token_expiry:

            expiry_dt = token_expiry

            if isinstance(expiry_dt, str):

                expiry_dt = datetime.fromisoformat(expiry_dt.replace("Z", ""))

            if getattr(expiry_dt, "tzinfo", None):

                expiry_dt = expiry_dt.replace(tzinfo=None)

            if datetime.utcnow() >= expiry_dt:

                from google.auth.transport.requests import Request

                creds.refresh(Request())

                save_refreshed_tokens(account_id, creds.token, creds.refresh_token)

        if hasattr(creds, "expired") and creds.expired:

            try:

                from google.auth.transport.requests import Request

                creds.refresh(Request())

                save_refreshed_tokens(account_id, creds.token, creds.refresh_token)

            except Exception as e:

                logger.error("token_refresh_failed tenant=%s error=%s", tenant_id, e)

                return None

        return build("calendar", "v3", credentials=creds)

    except Exception as e:

        logger.error("get_calendar_service failed tenant=%s error=%s", tenant_id, e)

        return None

    finally:

        if cur is not None:

            try:

                cur.close()

            except Exception:

                pass

        if conn is not None:

            release_connection(conn)

def is_calendar_connected(tenant_id: str) -> bool:

    from services.google_accounts import list_accounts

    return len(list_accounts(tenant_id, connected_only=True)) > 0

def _account_has_gmail_send_scope(scope_value: str | None) -> bool:
    """True if stored OAuth scope includes gmail.send (or is unknown/legacy)."""
    if not scope_value:
        # Older rows may omit scope — allow attempt; API will fail clearly if missing
        return True
    return "gmail.send" in scope_value or "mail.google.com" in scope_value


def get_gmail_service(tenant_id: str, account_id: str | None = None):
    """
    Build Gmail API service using the same Integrations account path as Calendar.

    Returns (service, from_email) or (None, None) if not connected / unusable.
    """
    try:
        from services.google_accounts import (
            get_account,
            get_primary_account_id,
            save_refreshed_tokens,
        )

        if not account_id:
            account_id = get_primary_account_id(tenant_id)
        if not account_id:
            logger.warning("get_gmail_service: no Google account tenant=%s", tenant_id)
            return None, None

        account = get_account(tenant_id, account_id)
        if not account:
            logger.warning(
                "get_gmail_service: account missing tenant=%s account=%s",
                tenant_id,
                account_id,
            )
            return None, None

        if not _account_has_gmail_send_scope(account.get("scope")):
            logger.error(
                "get_gmail_service: connected account missing gmail.send scope "
                "tenant=%s email=%s — reconnect Google on Integrations",
                tenant_id,
                account.get("email"),
            )
            return None, None

        access_token = (
            decrypt_secret(account["access_token"]) if account.get("access_token") else None
        )
        refresh_token = (
            decrypt_secret(account["refresh_token"]) if account.get("refresh_token") else None
        )
        token_expiry = account.get("token_expiry")
        from_email = (account.get("email") or "").strip()

        if not access_token:
            logger.warning("get_gmail_service: empty access_token tenant=%s", tenant_id)
            return None, None

        # If decrypt failed, ciphertext is returned as-is — reject clearly
        if isinstance(access_token, str) and access_token.startswith("gAAAAA"):
            logger.error(
                "get_gmail_service: token decrypt failed tenant=%s "
                "(ENCRYPTION_KEY mismatch between backend and langgraph?)",
                tenant_id,
            )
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
            expiry_dt = token_expiry
            if isinstance(expiry_dt, str):
                expiry_dt = datetime.fromisoformat(expiry_dt.replace("Z", ""))
            if getattr(expiry_dt, "tzinfo", None):
                expiry_dt = expiry_dt.replace(tzinfo=None)
            creds.expiry = expiry_dt
            if datetime.utcnow() >= expiry_dt:
                from google.auth.transport.requests import Request

                creds.refresh(Request())
                save_refreshed_tokens(account_id, creds.token, creds.refresh_token)

        if getattr(creds, "expired", False) and refresh_token:
            try:
                from google.auth.transport.requests import Request

                creds.refresh(Request())
                save_refreshed_tokens(account_id, creds.token, creds.refresh_token)
            except Exception as e:
                logger.error(
                    "get_gmail_service token_refresh_failed tenant=%s: %s",
                    tenant_id,
                    e,
                )
                return None, None

        service = build("gmail", "v1", credentials=creds, cache_discovery=False)
        logger.info(
            "gmail_service_created tenant=%s email=%s",
            tenant_id,
            from_email,
        )
        return service, from_email

    except Exception as e:
        logger.error("get_gmail_service failed tenant=%s: %s", tenant_id, e)
        return None, None
