"""Email and SMS notification services.

Centralizes all outbound notification logic: SMTP email, Twilio SMS,
and Gmail OAuth-based email sending via the Google API.
"""

import base64
import logging
import os
import smtplib
import urllib.parse
from email.message import EmailMessage

import requests

from config import settings
from db_config import get_connection, release_connection
from utils.sanitization import mask_email_for_logs, mask_phone_for_logs

logger = logging.getLogger("backend")


def get_phone_otp_provider() -> str:
    """Return the configured phone OTP delivery channel.

    Returns:
        Currently always ``"sms"``.
    """
    return "sms"


def send_phone_otp_sms(to_phone: str, otp_code: str) -> bool:
    """Send a phone OTP via Twilio SMS.

    Args:
        to_phone: Recipient phone number in E.164 format.
        otp_code: The OTP code string to send.

    Returns:
        ``True`` if the SMS was accepted by Twilio, ``False`` otherwise.
    """
    provider = (settings.SMS_PROVIDER or os.getenv("SMS_PROVIDER", "")).strip().lower()
    if provider != "twilio":
        logger.warning("sms_provider_not_configured")
        return False

    account_sid = (settings.TWILIO_ACCOUNT_SID or os.getenv("TWILIO_ACCOUNT_SID", "")).strip()
    auth_token = (settings.TWILIO_AUTH_TOKEN or os.getenv("TWILIO_AUTH_TOKEN", "")).strip()
    from_number = (settings.TWILIO_FROM_NUMBER or os.getenv("TWILIO_FROM_NUMBER", "")).strip()

    if not (account_sid and auth_token and from_number and to_phone and otp_code):
        logger.warning("twilio_sms_config_missing")
        return False

    body = (
        f"Your Frosty OTP to confirm phone number change is {otp_code}. "
        "It expires in 10 minutes."
    )
    url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"

    try:
        resp = requests.post(
            url,
            data={
                "From": from_number,
                "To": to_phone,
                "Body": body,
            },
            auth=(account_sid, auth_token),
            timeout=25,
        )
        if 200 <= resp.status_code < 300:
            logger.info("twilio_sms_sent to=%s", mask_phone_for_logs(to_phone))
            return True

        logger.warning(
            "twilio_sms_send_failed to=%s status=%s body=%s",
            mask_phone_for_logs(to_phone),
            resp.status_code,
            (resp.text or "")[:200],
        )
        return False
    except Exception as exc:
        logger.warning(
            "twilio_sms_send_error to=%s err=%s",
            mask_phone_for_logs(to_phone),
            exc,
        )
        return False


def send_system_email(
    to_email: str,
    subject: str,
    body: str,
    html_body: str | None = None,
) -> bool:
    """Send an email via the system SMTP server.

    Args:
        to_email: Recipient email address.
        subject: Email subject line.
        body: Plain-text email body.
        html_body: Optional HTML alternative body.

    Returns:
        ``True`` if the email was sent successfully, ``False`` otherwise.
    """
    smtp_host = (settings.SMTP_HOST or os.getenv("SMTP_HOST", "")).strip()
    smtp_port = int(os.getenv("SMTP_PORT", str(settings.SMTP_PORT or 587)))
    smtp_user = (settings.SMTP_USER or os.getenv("SMTP_USER", "")).strip()
    smtp_password = (
        settings.SMTP_PASSWORD
        or os.getenv("SMTP_PASSWORD", "")
        or os.getenv("SMTP_PASS", "")
    ).strip()
    smtp_from = (settings.SMTP_FROM or os.getenv("SMTP_FROM", "") or smtp_user).strip()
    smtp_from_name = (settings.SMTP_FROM_NAME or os.getenv("SMTP_FROM_NAME", "Frosty")).strip()

    if not (smtp_host and smtp_port and smtp_user and smtp_password and smtp_from):
        logger.warning("system_email_config_missing")
        return False

    msg = EmailMessage()
    msg["From"] = f"{smtp_from_name} <{smtp_from}>"
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")

    try:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=25) as server:
            server.starttls()
            server.login(smtp_user, smtp_password)
            server.send_message(msg)
        logger.info(
            "system_email_sent to=%s subject=%s",
            mask_email_for_logs(to_email),
            subject[:60],
        )
        return True
    except Exception as exc:
        logger.warning(
            "system_email_send_failed to=%s err=%s",
            mask_email_for_logs(to_email),
            exc,
        )
        return False


def send_tenant_gmail_oauth_email(
    tenant_id: str,
    to_email: str,
    subject: str,
    body: str,
) -> bool:
    """Send an email using the tenant's connected Gmail OAuth credentials.

    Falls back gracefully if Google API libraries are not installed or
    if no valid OAuth tokens exist for the tenant.

    Args:
        tenant_id: The tenant whose Gmail OAuth tokens to use.
        to_email: Recipient email address.
        subject: Email subject line.
        body: Plain-text email body.

    Returns:
        ``True`` if the email was sent, ``False`` otherwise.
    """
    if not tenant_id:
        return False

    try:
        from google.oauth2.credentials import Credentials
        from google.auth.transport.requests import Request as GoogleRequest
        from googleapiclient.discovery import build
    except Exception:
        logger.warning("gmail_oauth_dependencies_missing")
        return False

    conn = None
    row = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT access_token, refresh_token, email
            FROM google_oauth_tokens
            WHERE tenant_id = %s
              AND connected = TRUE
            ORDER BY updated_at DESC NULLS LAST
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
    except Exception as exc:
        logger.warning("gmail_oauth_lookup_failed tenant=%s err=%s", tenant_id, exc)
        row = None
    finally:
        if conn is not None:
            release_connection(conn)

    if not row:
        return False

    access_token, refresh_token, auth_email = row
    if not access_token:
        return False

    try:
        creds = Credentials(
            token=access_token,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=settings.GOOGLE_CLIENT_ID,
            client_secret=settings.GOOGLE_CLIENT_SECRET,
            scopes=["https://www.googleapis.com/auth/gmail.send"],
        )

        if creds.expired and creds.refresh_token:
            creds.refresh(GoogleRequest())

            conn_upd = None
            try:
                conn_upd = get_connection()
                cur_upd = conn_upd.cursor()
                cur_upd.execute(
                    """
                    UPDATE google_oauth_tokens
                    SET access_token = %s,
                        updated_at = NOW()
                    WHERE tenant_id = %s
                    """,
                    (creds.token, tenant_id),
                )
                conn_upd.commit()
                cur_upd.close()
            except Exception:
                if conn_upd is not None:
                    conn_upd.rollback()
            finally:
                if conn_upd is not None:
                    release_connection(conn_upd)

        service = build("gmail", "v1", credentials=creds, cache_discovery=False)
        msg = EmailMessage()
        msg["To"] = to_email
        msg["From"] = auth_email or to_email
        msg["Subject"] = subject
        msg.set_content(body)

        raw_message = base64.urlsafe_b64encode(msg.as_bytes()).decode()
        service.users().messages().send(
            userId="me",
            body={"raw": raw_message},
        ).execute()
        logger.info(
            "gmail_oauth_email_sent tenant=%s to=%s",
            tenant_id,
            mask_email_for_logs(to_email),
        )
        return True
    except Exception as exc:
        logger.warning(
            "gmail_oauth_email_send_failed tenant=%s to=%s err=%s",
            tenant_id,
            mask_email_for_logs(to_email),
            exc,
        )
        return False


def build_profile_email_confirmation_link(token: str) -> str:
    """Build the URL for profile email confirmation.

    Args:
        token: The confirmation token to embed in the URL.

    Returns:
        The full confirmation URL, or ``""`` if BASE_URL is not configured.
    """
    base = (settings.BASE_URL or "").strip().rstrip("/")
    if not base:
        return ""
    return f"{base}/auth/profile/confirm-email?token={urllib.parse.quote(token, safe='')}"


def send_profile_email_change_emails(
    tenant_id: str,
    owner_name: str,
    old_email: str,
    new_email: str,
    otp_code: str,
) -> bool:
    """Send the OTP confirmation email for a profile email change.

    Tries the system SMTP first, then falls back to the tenant's Gmail
    OAuth credentials.

    Args:
        tenant_id: The tenant requesting the change.
        owner_name: Display name for the greeting.
        old_email: Current email address (receives the OTP).
        new_email: Requested new email address (mentioned in the body).
        otp_code: The OTP code to include.

    Returns:
        ``True`` if the email was sent by either method.
    """
    if not old_email:
        logger.warning("email_change_old_email_missing")
        return False

    display_name = owner_name or "there"
    confirm_subject = "Your OTP to confirm email change"
    confirm_body = f"""Hi {display_name},

We received a request to change your Frosty account email from {old_email} to {new_email}.

Use this OTP to confirm the change:
{otp_code}

This OTP expires in 10 minutes.

If you did not request this, please ignore this email and your account email will remain unchanged.

Best regards,
Frosty Team"""

    sent = send_system_email(old_email, confirm_subject, confirm_body)
    if not sent:
        sent = send_tenant_gmail_oauth_email(
            tenant_id=tenant_id,
            to_email=old_email,
            subject=confirm_subject,
            body=confirm_body,
        )

    return sent
