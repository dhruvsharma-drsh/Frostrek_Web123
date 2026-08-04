from __future__ import annotations

import base64
import html
import logging
import os
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Optional

from db_config import get_connection, release_connection

logger = logging.getLogger(__name__)


# ── Backward-compatible send_email import ──────────────────────────────────
# Legacy meeting flows still import `from services.email_service import
# send_cancellation_email` etc. The original `from tools.email_tool import
# send_email` line was broken (backend has no `tools/` package) — replace
# it with a local shim that uses the primary Google Workspace account.
def send_email(
    to_email: str,
    subject: str,
    body: str,
    tenant_id: str = "default",
) -> bool:
    return _send_gmail_email(
        tenant_id=tenant_id,
        to_email=to_email,
        subject=subject,
        text_body=body,
        html_body=None,
    )


def _get_gmail_creds_for_tenant(
    tenant_id: str,
) -> Optional[tuple[str, str, str, Optional[str]]]:
    """Fetch (access_token, refresh_token, from_email, expiry_iso) for tenant.

    Prefer ``tenant_google_accounts`` (Integrations primary). Legacy
    ``google_oauth_tokens`` is a last resort only.
    """
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT access_token, refresh_token, email, token_expiry
            FROM tenant_google_accounts
            WHERE tenant_id = %s AND connected = TRUE
              AND COALESCE(refresh_token, '') <> ''
            ORDER BY priority ASC, created_at ASC
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        if row:
            cur.close()
            access, refresh, email, expiry = row
            return access, refresh, email, expiry.isoformat() if hasattr(expiry, "isoformat") else expiry

        cur.execute(
            """
            SELECT access_token, refresh_token, email, token_expiry
            FROM google_oauth_tokens
            WHERE tenant_id = %s AND connected = TRUE
              AND COALESCE(refresh_token, '') <> ''
            ORDER BY updated_at DESC NULLS LAST
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if not row:
            return None
        access, refresh, email, expiry = row
        return access, refresh, email, expiry.isoformat() if hasattr(expiry, "isoformat") else expiry
    except Exception as e:
        logger.warning("gmail_creds_lookup_failed tenant=%s: %s", tenant_id, e)
        return None
    finally:
        if conn:
            release_connection(conn)


def _send_gmail_email(
    *,
    tenant_id: str,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: Optional[str] = None,
) -> bool:
    """Send via Gmail API using the Integrations Google account only.

    No SMTP. Mail is sent FROM the connected Integrations inbox TO ``to_email``
    (normally the same address — self-notify the admin).
    """
    if not to_email or not subject:
        logger.warning(
            "gmail_send_missing_args tenant=%s to=%s subject=%s",
            tenant_id, to_email, subject,
        )
        return False

    try:
        from services.google_auth import get_gmail_service

        service, from_email = get_gmail_service(tenant_id)
        if not service:
            logger.info(
                "gmail_send_skipped_no_creds tenant=%s to=%s",
                tenant_id, to_email,
            )
            return False

        sender = (from_email or to_email).strip()

        if html_body:
            message: Any = MIMEMultipart("alternative")
            message.attach(MIMEText(text_body or "", "plain", "utf-8"))
            message.attach(MIMEText(html_body, "html", "utf-8"))
        else:
            message = MIMEText(text_body or "", "plain", "utf-8")

        message["to"] = to_email
        message["from"] = sender
        message["subject"] = subject

        raw = base64.urlsafe_b64encode(message.as_bytes()).decode()
        service.users().messages().send(
            userId="me", body={"raw": raw}
        ).execute()

        logger.info(
            "gmail_send_ok tenant=%s from=%s to=%s subject=%s",
            tenant_id, sender, to_email, subject[:60],
        )
        return True
    except Exception as e:
        logger.error(
            "gmail_send_failed tenant=%s to=%s: %s",
            tenant_id, to_email, e,
        )
        return False


# ── Recipient resolution for handoff notifier ──────────────────────────────

def _resolve_handoff_recipient(tenant_id: str) -> tuple[Optional[str], Optional[str]]:
    """Return (recipient_email, source) for the admin handoff alert.

    Priority matches Dashboard → Integrations (primary Google account):
      1. ``tenant_google_accounts.email`` (priority ASC — current Integrations)
      2. ``google_oauth_tokens.email`` (legacy single-account row)
      3. ``tenants.owner_email`` (registration email fallback)

    Exactly one recipient — never fans out to multiple inboxes.
    """
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT email
            FROM tenant_google_accounts
            WHERE tenant_id = %s
              AND connected = TRUE
              AND COALESCE(email, '') <> ''
            ORDER BY priority ASC, created_at ASC
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        if row and row[0]:
            cur.close()
            return str(row[0]).strip(), "integrations_google"

        # Legacy Integrations row (shown as tenant.google_email in /auth/me).
        cur.execute(
            """
            SELECT email
            FROM google_oauth_tokens
            WHERE tenant_id = %s
              AND connected = TRUE
              AND COALESCE(email, '') <> ''
            ORDER BY updated_at DESC NULLS LAST
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        if row and row[0]:
            cur.close()
            return str(row[0]).strip(), "legacy_oauth"

        cur.execute(
            "SELECT owner_email FROM tenants WHERE tenant_id = %s LIMIT 1",
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row and row[0]:
            return str(row[0]).strip(), "tenant_owner"

        return None, None
    except Exception as e:
        logger.warning(
            "handoff_recipient_lookup_failed tenant=%s: %s", tenant_id, e
        )
        return None, None
    finally:
        if conn:
            release_connection(conn)


def _fetch_last_turns(tenant_id: str, session_id: str, limit: int = 3) -> list[dict[str, Any]]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT role, content, created_at
            FROM conversation_memory
            WHERE tenant_id = %s AND session_id = %s
            ORDER BY created_at DESC
            LIMIT %s
            """,
            (tenant_id, session_id, limit),
        )
        rows = cur.fetchall()
        cur.close()
        out: list[dict[str, Any]] = []
        for role, content, created_at in reversed(rows):
            out.append({
                "role": role or "user",
                "content": (content or "").strip(),
                "created_at": (
                    created_at.isoformat()
                    if hasattr(created_at, "isoformat") else str(created_at)
                ) if created_at else None,
            })
        return out
    except Exception as e:
        logger.warning("handoff_turns_lookup_failed tenant=%s: %s", tenant_id, e)
        return []
    finally:
        if conn:
            release_connection(conn)


def _frontend_base() -> str:
    """Best-guess base URL for the deep-link claim button."""
    env = str(os.getenv("ENVIRONMENT", os.getenv("ENV", ""))).lower()
    prod_url = str(os.getenv("FRONTEND_URL_PROD", "")).strip().rstrip("/")
    dev_url = str(os.getenv("FRONTEND_URL", "")).strip().rstrip("/")
    if env in {"production", "prod"} and prod_url:
        return prod_url if prod_url.startswith("http") else f"https://{prod_url}"
    if dev_url:
        return dev_url if dev_url.startswith("http") else f"http://{dev_url}"
    return "http://localhost:3000"


def notify_handoff_request(
    *,
    tenant_id: str,
    request_id: str,
    session_id: str,
    channel: str = "web",
    preview_text: Optional[str] = None,
    dashboard_url: Optional[str] = None,
) -> None:
    """Fire the handoff notification email. Never raises.

    Runs inside `asyncio.create_task(asyncio.to_thread(...))` from the
    handoff service so SMTP/OAuth work off the visitor's response path.
    """
    try:
        recipient, source = _resolve_handoff_recipient(tenant_id)
    except Exception as e:
        logger.warning("handoff_notify_recipient_failed tenant=%s: %s", tenant_id, e)
        return

    if not recipient:
        logger.info(
            "handoff_notify_skipped_no_recipient tenant=%s request=%s",
            tenant_id, request_id,
        )
        return

    turns = _fetch_last_turns(tenant_id, session_id, limit=3)
    base = (dashboard_url or _frontend_base()).rstrip("/")
    # Auto-claim deep link (conversation) + inbox for browsing the queue.
    claim_link = (
        f"{base}/dashboard/conversations/{session_id}?claim={request_id}"
    )
    inbox_link = f"{base}/dashboard/handoffs"
    deep_link = claim_link

    channel_pretty = {"web": "Website chat", "whatsapp": "WhatsApp"}.get(
        channel or "web", (channel or "web").title()
    )

    # ── Plaintext body ────────────────────────────────────────────────
    text_lines = [
        "A visitor is asking to speak with a human.",
        "",
        f"Channel:    {channel_pretty}",
        f"Session:    {session_id}",
        f"Request ID: {request_id}",
        "",
    ]
    if preview_text:
        text_lines.append(f"Latest message: {preview_text.strip()[:400]}")
        text_lines.append("")

    if turns:
        text_lines.append("Recent conversation:")
        for turn in turns:
            role = "Visitor" if turn.get("role") == "user" else "Bot"
            text_lines.append(f"- {role}: {turn.get('content', '')[:280]}")
        text_lines.append("")

    text_lines.append("Claim this conversation (opens chat & takes over):")
    text_lines.append(claim_link)
    text_lines.append("")
    text_lines.append("Or open the Human Handoff inbox:")
    text_lines.append(inbox_link)
    text_lines.append("")
    text_lines.append(
        "The request expires in 15 minutes if no one claims it. "
        "The visitor stays with the bot until you take over."
    )
    text_body = "\n".join(text_lines)

    # ── HTML body ─────────────────────────────────────────────────────
    turn_html = ""
    if turns:
        rows_html = []
        for turn in turns:
            is_user = turn.get("role") == "user"
            role_label = "Visitor" if is_user else "Bot"
            bg = "#eff6ff" if is_user else "#f8fafc"
            border = "#bfdbfe" if is_user else "#e2e8f0"
            content_html = html.escape(turn.get("content", "")[:280])
            rows_html.append(
                f'<div style="margin:6px 0;padding:10px 12px;border-radius:10px;'
                f'background:{bg};border:1px solid {border};font-size:14px;'
                f'color:#0f172a;">'
                f'<div style="font-weight:600;font-size:12px;color:#475569;'
                f'text-transform:uppercase;letter-spacing:0.03em;margin-bottom:4px;">'
                f'{role_label}</div>'
                f'<div>{content_html}</div>'
                f'</div>'
            )
        turn_html = (
            '<div style="margin:16px 0;">'
            '<div style="font-size:12px;text-transform:uppercase;'
            'letter-spacing:0.05em;color:#64748b;margin-bottom:6px;'
            'font-weight:600;">Recent conversation</div>'
            + "".join(rows_html)
            + '</div>'
        )

    preview_html = (
        f'<p style="margin:12px 0 0;color:#0f172a;font-size:14px;">'
        f'<strong>Latest message:</strong> {html.escape(preview_text.strip()[:400])}'
        f'</p>'
        if preview_text else ""
    )

    html_body = f"""<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
        <span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#f59e0b;"></span>
        <span style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#f59e0b;">Human handoff requested</span>
      </div>
      <h1 style="margin:0 0 8px;font-size:20px;color:#0f172a;">A visitor is asking to speak with a human</h1>
      <p style="margin:0;color:#475569;font-size:14px;">Someone on your team should claim this conversation to take over.</p>

      <table style="width:100%;margin:20px 0 8px;border-collapse:collapse;font-size:13px;">
        <tr>
          <td style="padding:6px 0;color:#64748b;width:110px;">Channel</td>
          <td style="padding:6px 0;color:#0f172a;font-weight:600;">{html.escape(channel_pretty)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#64748b;">Session</td>
          <td style="padding:6px 0;color:#0f172a;font-family:monospace;">{html.escape(session_id)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#64748b;">Request ID</td>
          <td style="padding:6px 0;color:#0f172a;font-family:monospace;font-size:12px;">{html.escape(request_id)}</td>
        </tr>
      </table>

      {preview_html}
      {turn_html}

      <div style="margin-top:24px;text-align:center;">
        <a href="{html.escape(claim_link)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:12px 22px;border-radius:10px;font-weight:600;font-size:14px;text-decoration:none;">
          Claim conversation
        </a>
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#94a3b8;text-align:center;">
        Or open the <a href="{html.escape(inbox_link)}" style="color:#2563eb;">Human Handoff inbox</a>.
        The request expires in 15 minutes if unclaimed.
      </p>
    </div>
  </body>
</html>"""

    subject = "Visitor is asking for a human — claim in dashboard"

    # Exactly one email: Integrations Google Gmail API only (no SMTP).
    try:
        sent = bool(
            _send_gmail_email(
                tenant_id=tenant_id,
                to_email=recipient,
                subject=subject,
                text_body=text_body,
                html_body=html_body,
            )
        )
    except Exception as e:
        logger.warning(
            "handoff_notify_gmail_failed tenant=%s request=%s: %s",
            tenant_id, request_id, e,
        )
        sent = False

    if sent:
        logger.info(
            "handoff_notify_sent tenant=%s request=%s to=%s source=%s via=integrations_gmail",
            tenant_id, request_id, recipient, source,
        )
    else:
        logger.warning(
            "handoff_notify_gmail_failed tenant=%s request=%s to=%s source=%s "
            "(falling back to SMTP)",
            tenant_id, request_id, recipient, source,
        )
        try:
            from services.notification import send_system_email
            sent = send_system_email(
                to_email=recipient,
                subject=subject,
                body=text_body,
                html_body=html_body,
            )
            if sent:
                logger.info(
                    "handoff_notify_sent tenant=%s request=%s to=%s source=%s via=smtp_fallback",
                    tenant_id, request_id, recipient, source,
                )
            else:
                logger.error(
                    "handoff_notify_failed_both_methods tenant=%s request=%s to=%s source=%s",
                    tenant_id, request_id, recipient, source,
                )
        except Exception as smtp_err:
            logger.error(
                "handoff_notify_smtp_exception tenant=%s request=%s: %s",
                tenant_id, request_id, smtp_err,
            )


def send_cancellation_email(
    to_email: str,
    participant_name: str,
    meeting_title: str,
    meeting_time: str,
    admin_email: str,
    tenant_id: str = "default"
) -> bool:
    """Send cancellation email to user and admin."""
    try:
        user_body = f"""
Dear {participant_name},

Your meeting has been successfully cancelled.

Meeting: {meeting_title}
Scheduled Time: {meeting_time}

If you would like to reschedule, simply start a
new conversation and we will find a suitable time.

We look forward to connecting with you soon.

Best regards,
Frosty
        """.strip()

        admin_body = f"""
Meeting Cancelled

A meeting has been cancelled by a user.

Participant: {participant_name}
Email: {to_email}
Meeting: {meeting_title}
Scheduled Time: {meeting_time}

No action required unless you wish to follow up.
        """.strip()

        send_email(to_email, f"Meeting Cancelled: {meeting_title}", user_body, tenant_id=tenant_id)
        send_email(admin_email, f"[Admin] Meeting Cancelled: {meeting_title}", admin_body, tenant_id=tenant_id)
        return True
    except Exception as e:
        print(f"[cancellation_email] Failed: {e}")
        return False

def send_meeting_confirmation(
    to_email: str,
    participant_name: str,
    meeting_title: str,
    meeting_time: str,
    meet_link: str = "",
    event_id: str = "",
    tenant_id: str = "default"
) -> bool:
    """Send meeting confirmation with a cancellation link."""
    from config import settings

    email_subject = "Your Meeting with Frostrek LLP is Confirmed"
    email_body = (
        f"Dear {participant_name},\n\n"
        f"Your meeting with Frostrek LLP has been "
        f"scheduled for {meeting_time}.\n\n"
    )
    if meet_link:
        email_body += (
            f"Google Meet Link: {meet_link}\n\n"
        )
    
    email_body += (
        f"Need to cancel? Click here:\n"
        f"{settings.BASE_URL}/cancel-meeting?event_id={event_id}&email={to_email}&name={participant_name}&title={meeting_title}\n\n"
        f"Please add this to your calendar.\n\n"
        f"Looking forward to speaking with you!\n\n"
        f"Best regards,\n"
        f"Frosty | AI Assistant\n"
        f"Frostrek LLP"
    )
    
    try:
        send_email(to_email, email_subject, email_body, tenant_id=tenant_id)
        return True
    except Exception as e:
        print(f"[meeting_confirmation] Failed: {e}")
        return False
