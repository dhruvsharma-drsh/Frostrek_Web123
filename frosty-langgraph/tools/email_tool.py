"""
Email sending tool for the LangGraph bot.

Credential resolution order (mirrors backend/services/email_service.py):
  1. tenant_google_accounts  — set via Integrations page, tokens are encrypted
  2. google_oauth_tokens     — legacy single-account row, tokens are plain-text

If neither table has a connected row the send is skipped and False is returned.
"""

import base64
import os
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.mime.base import MIMEBase
from email import encoders

from logger_config import logger


def _mask_email(value: str) -> str:
    try:
        if "@" not in value:
            return "***"
        local, domain = value.split("@", 1)
        local_masked = (local[:2] + "***") if local else "***"
        return f"{local_masked}@{domain}"
    except Exception:
        return "***"


def send_email_via_gmail_oauth(
    to_email: str,
    subject: str,
    body: str,
    tenant_id: str = "default",
    html_body: str | None = None,
    attachment_bytes: bytes | None = None,
    attachment_filename: str | None = None,
    attachment_mime: str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
) -> bool:
    """
    Send email via Gmail API using the tenant's connected Google account.

    Supports:
    - Plain text body
    - Optional HTML body (multipart/alternative)
    - Optional binary attachment (e.g. .docx)
    """
    result = send_email_via_gmail_oauth_detailed(
        to_email=to_email,
        subject=subject,
        body=body,
        tenant_id=tenant_id,
        html_body=html_body,
        attachment_bytes=attachment_bytes,
        attachment_filename=attachment_filename,
        attachment_mime=attachment_mime,
    )
    return bool(result.get("success"))


def send_email_via_gmail_oauth_detailed(
    to_email: str,
    subject: str,
    body: str,
    tenant_id: str = "default",
    html_body: str | None = None,
    attachment_bytes: bytes | None = None,
    attachment_filename: str | None = None,
    attachment_mime: str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
) -> dict:
    """Same as send_email_via_gmail_oauth but returns {success, error?} for UX."""
    try:
        from services.google_auth import get_gmail_service
        from services.google_accounts import list_accounts

        connected = list_accounts(tenant_id, connected_only=True)
        service, from_email = get_gmail_service(tenant_id)
        if not service:
            if connected:
                return {
                    "success": False,
                    "error": (
                        "Google is connected on Integrations, but Gmail send is not usable "
                        "(missing gmail.send scope, expired token, or ENCRYPTION_KEY mismatch). "
                        "Please Disconnect Google and Connect again on Integrations."
                    ),
                    "code": "gmail_unusable",
                }
            logger.info(
                "gmail_oauth_send_skipped: no connected account tenant=%s", tenant_id
            )
            return {
                "success": False,
                "error": "Gmail is not connected for this workspace. Connect Google on Integrations, then try again.",
                "code": "gmail_not_connected",
            }

        sender = (from_email or to_email).strip()

        if attachment_bytes and attachment_filename:
            # multipart/mixed wraps everything (text + html + attachment)
            root_msg = MIMEMultipart("mixed")
            root_msg["to"] = to_email
            root_msg["from"] = sender
            root_msg["subject"] = subject

            if html_body:
                alt = MIMEMultipart("alternative")
                alt.attach(MIMEText(body, "plain", "utf-8"))
                alt.attach(MIMEText(html_body, "html", "utf-8"))
                root_msg.attach(alt)
            else:
                root_msg.attach(MIMEText(body, "plain", "utf-8"))

            # Attach the .docx
            main_type, sub_type = attachment_mime.split("/", 1)
            att = MIMEBase(main_type, sub_type)
            att.set_payload(attachment_bytes)
            encoders.encode_base64(att)
            att.add_header(
                "Content-Disposition",
                "attachment",
                filename=attachment_filename,
            )
            root_msg.attach(att)
            message = root_msg

        elif html_body:
            message = MIMEMultipart("alternative")
            message["to"] = to_email
            message["from"] = sender
            message["subject"] = subject
            message.attach(MIMEText(body, "plain", "utf-8"))
            message.attach(MIMEText(html_body, "html", "utf-8"))

        else:
            message = MIMEMultipart()
            message["to"] = to_email
            message["from"] = sender
            message["subject"] = subject
            message.attach(MIMEText(body, "plain", "utf-8"))

        raw = base64.urlsafe_b64encode(message.as_bytes()).decode()
        service.users().messages().send(
            userId="me", body={"raw": raw}
        ).execute()

        logger.info(
            "gmail_oauth_send_ok tenant=%s from=%s to=%s attachment=%s",
            tenant_id,
            _mask_email(sender),
            _mask_email(to_email),
            attachment_filename or "none",
        )
        return {"success": True}

    except Exception as e:
        err = str(e)
        logger.error(
            "gmail_oauth_send_failed tenant=%s to=%s: %s",
            tenant_id, _mask_email(to_email), e,
        )
        if "insufficientPermissions" in err or "ACCESS_TOKEN_SCOPE_INSUFFICIENT" in err:
            return {
                "success": False,
                "error": (
                    "Google is connected, but this account is missing Gmail send permission. "
                    "Please Disconnect Google and Connect again on Integrations."
                ),
                "code": "gmail_scope_missing",
            }
        return {
            "success": False,
            "error": f"Gmail send failed: {err}",
            "code": "gmail_send_failed",
        }


def send_email(
    to_email: str,
    subject: str,
    body: str,
    tenant_id: str = "default",
    html_body: str | None = None,
) -> bool:
    """
    Primary email sender — Gmail OAuth only (no SMTP fallback).
    Returns True on success, False on failure.
    """
    if send_email_via_gmail_oauth(to_email, subject, body, tenant_id, html_body=html_body):
        return True

    logger.warning(
        "email_send_failed tenant=%s to=%s — Gmail not connected or send error.",
        tenant_id,
        _mask_email(to_email),
    )
    return False


async def send_quotation_email(
    *,
    to_email: str,
    tenant_id: str,
    company_name: str,
    bot_name: str,
    contact_email: str,
    draft_basis: str,
    tone: str = "Professional",
    persona: str = "",
    rag_context: str = "",
    recent_context: str = "",
) -> dict:
    """
    Full quotation flow:
      1. Build structured quotation content via LLM
      2. Generate a professional .docx attachment (python-docx — no extra OAuth)
      3. Send a rich HTML email with the .docx attached

    Returns:
        {"success": True,  "subject": str, "doc_url": "",
         "filename": str, "docx_bytes": bytes|None, "plain_text": str}
        {"success": False, "error": str}
    """
    from tools.quotation_builder import build_quotation
    from tools.gdocs_tool import build_quotation_docx

    # ── Step 1: Generate structured content ──────────────────────────────────
    try:
        quotation = await build_quotation(
            draft_basis=draft_basis,
            company_name=company_name,
            bot_name=bot_name,
            contact_email=contact_email,
            tone=tone,
            persona=persona,
            rag_context=rag_context,
            recent_context=recent_context,
            recipient_email=to_email,
            tenant_id=tenant_id,
        )
    except Exception as e:
        logger.error("send_quotation_email build_quotation failed: %s", e)
        return {"success": False, "error": f"Failed to generate quotation content: {e}"}

    subject = quotation["subject"]
    sections = quotation["sections"]
    plain_text = quotation["plain_text"]
    html_body = quotation["html_body"]

    # ── Step 2: Build .docx attachment ────────────────────────────────────────
    docx_bytes = build_quotation_docx(
        recipient_email=to_email,
        company_name=company_name,
        bot_name=bot_name,
        contact_email=contact_email,
        subject=subject,
        sections=sections,
    )

    # Inject attachment notice into email intro if docx was built
    if docx_bytes:
        attach_notice = (
            " A Word document (.docx) of this quotation is also attached "
            "for easy download and printing."
        )
        html_body = html_body.replace(
            "<!-- DOC_ATTACH_NOTICE -->",
            attach_notice,
        )
        plain_text += (
            "\n\nA Word document (.docx) of this quotation is attached to this email."
        )
    else:
        html_body = html_body.replace("<!-- DOC_ATTACH_NOTICE -->", "")

    # Safe filename from company name
    safe_company = "".join(
        c if c.isalnum() or c in (" ", "-", "_") else "" for c in company_name
    ).strip().replace(" ", "_") or "Frostrek"
    attachment_filename = f"Quotation_{safe_company}.docx"

    # ── Step 3: Send email with .docx attached ────────────────────────────────
    send_result = send_email_via_gmail_oauth_detailed(
        to_email=to_email,
        subject=subject,
        body=plain_text,
        tenant_id=tenant_id,
        html_body=html_body,
        attachment_bytes=docx_bytes,
        attachment_filename=attachment_filename if docx_bytes else None,
    )

    if send_result.get("success"):
        return {
            "success": True,
            "subject": subject,
            "doc_url": "",
            "filename": attachment_filename,
            "docx_bytes": docx_bytes,
            "plain_text": plain_text,
        }
    return {
        "success": False,
        "error": send_result.get("error")
        or "Email could not be sent. Please check Gmail is connected.",
        "code": send_result.get("code"),
    }
