"""
WhatsApp Business API tool — production multitenant version.
Each tenant has their own credentials stored in Supabase.
Credentials are resolved per-request, never from .env.
"""

import os
import requests
from logger_config import logger


# ─────────────────────────────────────────
# CREDENTIAL RESOLUTION
# ─────────────────────────────────────────


def get_whatsapp_credentials(tenant_id: str) -> dict | None:
    """
    Fetch tenant's WhatsApp credentials from DB (decrypt token for Meta use).
    Returns dict with access_token, phone_number_id, waba_id
    or None if not connected.
    """
    from db_config import get_connection, release_connection
    from services.token_crypto import resolve_whatsapp_token

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT 
                whatsapp_access_token,
                whatsapp_phone_number_id,
                whatsapp_business_account_id,
                display_phone_number
            FROM whatsapp_credentials
            WHERE tenant_id = %s AND is_active = TRUE
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        if not row:
            return None
        return {
            "access_token": resolve_whatsapp_token(row[0]),
            "phone_number_id": row[1],
            "waba_id": row[2],
            "display_phone_number": row[3] or "",
        }
    except Exception as e:
        logger.error("get_whatsapp_credentials failed tenant=%s: %s", tenant_id, e)
        return None
    finally:
        if cur:
            try:
                cur.close()
            except:
                pass
        if conn:
            release_connection(conn)


def get_tenant_by_phone_number_id(phone_number_id: str) -> dict | None:
    """
    Reverse lookup — given a Meta phone_number_id from
    an incoming webhook, find which tenant it belongs to.
    Returns dict with tenant_id or None.
    """
    from db_config import get_connection, release_connection

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT tenant_id, whatsapp_access_token
            FROM whatsapp_credentials
            WHERE whatsapp_phone_number_id = %s
              AND is_active = TRUE
            ORDER BY updated_at DESC NULLS LAST
            LIMIT 1
            """,
            (phone_number_id,),
        )
        row = cur.fetchone()
        if not row:
            return None
        from services.token_crypto import resolve_whatsapp_token

        return {
            "tenant_id": str(row[0]),
            "access_token": resolve_whatsapp_token(row[1]),
        }
    except Exception as e:
        logger.error(
            "get_tenant_by_phone_number_id failed phone_id=%s: %s", phone_number_id, e
        )
        return None
    finally:
        if cur:
            try:
                cur.close()
            except:
                pass
        if conn:
            release_connection(conn)


# ─────────────────────────────────────────
# SEND MESSAGE
# ─────────────────────────────────────────


async def send_whatsapp_message(
    recipient_phone: str,
    message_body: str,
    tenant_id: str = "default",
    use_template: bool = True,
    template_user_name: str | None = None,
    template_bot_name: str | None = None,
    sender_type: str = "bot",
) -> dict:
    """
    Send a WhatsApp message using tenant's own credentials.
    Never uses .env — always resolves from Supabase.

    Template frosty_ai expects two body params:
      {{1}} = user/recipient name
      {{2}} = bot name
    """
    # ── Channel enablement guard ──
    # Block at tool level even if the LLM tries to invoke this
    # on a website-only tenant.
    bot_config = {}
    try:
        from services.bot_config import get_bot_config
        from utils.channels import is_channel_enabled

        bot_config = await get_bot_config(tenant_id) or {}
        if not is_channel_enabled(bot_config, "whatsapp"):
            logger.info(
                "whatsapp_send_blocked tenant=%s channel_not_enabled", tenant_id
            )
            return {
                "success": False,
                "error": "WhatsApp is not enabled for this tenant",
            }
    except Exception as e:
        logger.warning("whatsapp_channel_check_failed tenant=%s: %s", tenant_id, e)
        # Fail open — fall through to credential check which will also guard

    # Resolve tenant credentials
    creds = get_whatsapp_credentials(tenant_id)
    if not creds:
        logger.error(
            "whatsapp_send_failed: no credentials found for tenant=%s", tenant_id
        )
        return {
            "success": False,
            "error": (
                "WhatsApp not connected. "
                "Please connect your WhatsApp "
                "Business account in Integrations."
            ),
        }

    access_token = creds["access_token"]
    phone_number_id = creds["phone_number_id"]

    # Validate and clean phone number (shared normalizer)
    try:
        from services.whatsapp_session import normalize_phone

        recipient_phone = normalize_phone(recipient_phone)
    except Exception:
        recipient_phone = str(recipient_phone).strip()
        recipient_phone = recipient_phone.replace("+", "").replace(" ", "").replace("-", "")

    if not recipient_phone.isdigit():
        return {
            "success": False,
            "error": "Invalid phone number format. Use: 919876543210",
        }

    url = f"https://graph.facebook.com/v19.0/{phone_number_id}/messages"

    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }

    template_name = os.getenv("WHATSAPP_TEMPLATE_NAME", "frosty_ai")
    language_code = os.getenv("WHATSAPP_LANGUAGE_CODE", "en")
    log_body = message_body
    user_param = "there"
    bot_param = "our team"

    if use_template:
        # {{1}} user name, {{2}} bot name — Meta rejects wrong param counts (#132000)
        user_param = (template_user_name or "").strip() or "there"
        bot_param = (
            (template_bot_name or "").strip()
            or str(bot_config.get("bot_name") or "").strip()
            or str(bot_config.get("company_name") or "").strip()
            or "our team"
        )
        # Meta body params must be non-empty and cannot contain newlines / tabs
        user_param = " ".join(user_param.split())[:60] or "there"
        bot_param = " ".join(bot_param.split())[:60] or "our team"
        log_body = message_body or f"[template:{template_name}] hi {user_param}, from {bot_param}"

        payload = {
            "messaging_product": "whatsapp",
            "to": recipient_phone,
            "type": "template",
            "template": {
                "name": template_name,
                "language": {"code": language_code},
                "components": [
                    {
                        "type": "body",
                        "parameters": [
                            {"type": "text", "text": user_param},
                            {"type": "text", "text": bot_param},
                        ],
                    }
                ],
            },
        }
        logger.info(
            "whatsapp_template_send name=%s lang=%s {{1}}=%s {{2}}=%s",
            template_name,
            language_code,
            user_param,
            bot_param,
        )
    else:
        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": recipient_phone,
            "type": "text",
            "text": {"preview_url": False, "body": message_body},
        }

    _sender = (sender_type or "bot").strip().lower() or "bot"

    try:
        response = requests.post(url, json=payload, headers=headers, timeout=10)

        if response.status_code in [200, 201]:
            response_data = response.json()
            message_id = response_data.get("messages", [{}])[0].get("id", "unknown")
            logger.info(
                "whatsapp_send_success tenant=%s to=%s msg_id=%s sender=%s",
                tenant_id,
                recipient_phone,
                message_id,
                _sender,
            )
            # from_number = ALWAYS customer phone (inbox groups by from_number)
            log_whatsapp_message(
                tenant_id=tenant_id,
                from_number=recipient_phone,
                to_number=phone_number_id,
                direction="outbound",
                message_id=message_id,
                message_body=log_body,
                status="sent",
                sender_type=_sender,
            )
            return {"success": True, "message_id": message_id, "phone": recipient_phone}
        else:
            error_msg = response.text
            try:
                error_data = response.json()
                error_msg = error_data.get("error", {}).get("message", error_msg)
            except Exception:
                pass
            logger.error(
                "whatsapp_send_failed tenant=%s status=%s error=%s",
                tenant_id,
                response.status_code,
                error_msg,
            )
            log_whatsapp_message(
                tenant_id=tenant_id,
                from_number=recipient_phone,
                to_number=phone_number_id,
                direction="outbound",
                message_body=log_body,
                status="failed",
                sender_type=_sender,
            )
            return {
                "success": False,
                "error": f"WhatsApp API error: {error_msg}",
                "status_code": response.status_code,
            }

    except requests.Timeout:
        logger.error("whatsapp_send_timeout tenant=%s", tenant_id)
        log_whatsapp_message(
            tenant_id=tenant_id,
            from_number=recipient_phone,
            to_number=phone_number_id,
            direction="outbound",
            message_body=log_body,
            status="failed",
            sender_type=_sender,
        )
        return {"success": False, "error": "Request timeout"}
    except requests.ConnectionError as e:
        logger.error("whatsapp_send_connection_error tenant=%s: %s", tenant_id, e)
        log_whatsapp_message(
            tenant_id=tenant_id,
            from_number=recipient_phone,
            to_number=phone_number_id,
            direction="outbound",
            message_body=log_body,
            status="failed",
            sender_type=_sender,
        )
        return {"success": False, "error": f"Connection error: {e}"}
    except Exception as e:
        logger.error("whatsapp_send_error tenant=%s: %s", tenant_id, e)
        try:
            log_whatsapp_message(
                tenant_id=tenant_id,
                from_number=recipient_phone,
                to_number=phone_number_id,
                direction="outbound",
                message_body=log_body,
                status="failed",
                sender_type=_sender,
            )
        except Exception:
            pass
        return {"success": False, "error": str(e)}


# ─────────────────────────────────────────
# WEBHOOK PAYLOAD PARSING
# ─────────────────────────────────────────


def extract_whatsapp_payload(payload: dict) -> dict | None:
    """
    Extract message details from Meta webhook payload.
    Supports text + non-text (logged as placeholders). Status-only payloads → None.
    """
    try:
        entry = payload.get("entry", [{}])[0]
        changes = entry.get("changes", [{}])[0]
        value = changes.get("value", {})

        messages = value.get("messages", [])
        if not messages:
            return None

        msg = messages[0]
        msg_type = msg.get("type", "") or "unknown"

        contacts = value.get("contacts", [{}])
        display_name = (
            contacts[0].get("profile", {}).get("name", "") if contacts else ""
        )

        metadata = value.get("metadata", {})
        phone_number_id = metadata.get("phone_number_id", "")

        if msg_type == "text":
            message_text = msg.get("text", {}).get("body", "") or ""
        elif msg_type == "audio":
            message_text = "[Voice Message]"
        elif msg_type == "image":
            caption = (msg.get("image") or {}).get("caption") or ""
            message_text = f"[Image]{(' ' + caption) if caption else ''}".strip()
        elif msg_type == "document":
            filename = (msg.get("document") or {}).get("filename") or "file"
            message_text = f"[Document: {filename}]"
        elif msg_type == "button":
            message_text = (msg.get("button") or {}).get("text") or "[Button]"
        elif msg_type == "interactive":
            interactive = msg.get("interactive") or {}
            message_text = (
                (interactive.get("button_reply") or {}).get("title")
                or (interactive.get("list_reply") or {}).get("title")
                or "[Interactive reply]"
            )
        else:
            message_text = f"[{msg_type} message received]"

        return {
            "from_number": msg.get("from", ""),
            "message_text": message_text,
            "message_id": msg.get("id", ""),
            "display_name": display_name,
            "phone_number_id": phone_number_id,
            "timestamp": msg.get("timestamp", ""),
            "msg_type": msg_type,
        }

    except Exception as e:
        logger.error("whatsapp_payload_parse_error: %s", e)
        return None


# ─────────────────────────────────────────
# SESSION BRIDGE (website ↔ WhatsApp context)
# ─────────────────────────────────────────


def create_session_bridge(
    website_session_id: str,
    wa_session_id: str,
    tenant_id: str,
    user_phone: str,
) -> bool:
    """Link website chat → WhatsApp session and copy context.

    Copies conversation summary, recent turns, and user profile so inbound
    WhatsApp replies continue with full website context.
    """
    from db_config import get_connection, release_connection
    from memory.summary import get_conversation_summary
    from session_store import (
        get_session_history,
        save_session_state,
        update_conversation_summary,
        _save_message_sync,
    )

    if not website_session_id or not wa_session_id or not tenant_id:
        return False

    conn = None
    cur = None
    try:
        # ── Summary ────────────────────────────────────────────────────
        website_summary = (get_conversation_summary(website_session_id, tenant_id) or "").strip()
        recent = get_session_history(website_session_id, tenant_id=tenant_id) or []

        if not website_summary and recent:
            bits = []
            for turn in recent[-12:]:
                role = "Visitor" if turn.get("role") == "user" else "Bot"
                bits.append(f"{role}: {str(turn.get('content') or '')[:220]}")
            website_summary = "\n".join(bits)

        bridged_summary = ""
        if website_summary:
            bridged_summary = (
                "[Continued from website chat]\n" + website_summary
            )[:8000]

        # Ensure WA session_state row exists, then write summary.
        save_session_state(
            wa_session_id,
            {
                "tenant_id": tenant_id,
                "channel": "whatsapp",
                "bridged_from": website_session_id,
                "wa_phone": user_phone,
            },
            tenant_id=tenant_id,
        )
        if bridged_summary:
            update_conversation_summary(
                wa_session_id,
                bridged_summary,
                last_id=0,
                tenant_id=tenant_id,
            )
            logger.info(
                "session_bridge_summary_copied website=%s wa=%s len=%s",
                website_session_id,
                wa_session_id,
                len(bridged_summary),
            )

        # ── Recent turns into WA conversation_memory ───────────────────
        # Seed so LLM history on WhatsApp includes website context.
        for turn in recent[-10:]:
            role = turn.get("role") or "user"
            content = str(turn.get("content") or "").strip()
            if not content:
                continue
            if role not in ("user", "assistant", "admin", "system"):
                role = "user"
            try:
                _save_message_sync(
                    wa_session_id,
                    role,
                    content,
                    tenant_id=tenant_id,
                    metadata={"bridged_from": website_session_id},
                )
            except Exception as copy_err:
                logger.warning("session_bridge_msg_copy_failed: %s", copy_err)

        # ── User profile ───────────────────────────────────────────────
        try:
            from memory.user_profile import get_user_profile, update_user_profile

            profile = get_user_profile(website_session_id, tenant_id=tenant_id) or {}
            if any(profile.get(k) for k in ("name", "email", "phone")):
                update_user_profile(
                    wa_session_id,
                    name=profile.get("name"),
                    email=profile.get("email"),
                    phone=profile.get("phone") or user_phone,
                    tenant_id=tenant_id,
                )
        except Exception as prof_err:
            logger.warning("session_bridge_profile_copy_failed: %s", prof_err)

        # ── Bridge row ─────────────────────────────────────────────────
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO whatsapp_session_bridge
                (website_session_id, wa_session_id, tenant_id, user_phone)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (wa_session_id) DO UPDATE SET
                website_session_id = EXCLUDED.website_session_id,
                tenant_id = EXCLUDED.tenant_id,
                user_phone = EXCLUDED.user_phone
            """,
            (website_session_id, wa_session_id, tenant_id, user_phone),
        )
        conn.commit()
        logger.info(
            "session_bridge_created website=%s wa=%s phone=%s",
            website_session_id,
            wa_session_id,
            user_phone,
        )
        return True
    except Exception as e:
        logger.error("create_session_bridge failed: %s", e, exc_info=True)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        return False
    finally:
        if cur:
            try:
                cur.close()
            except Exception:
                pass
        if conn:
            release_connection(conn)


def ensure_wa_context_from_bridge(
    tenant_id: str,
    wa_session_id: str,
    user_phone: str | None = None,
) -> bool:
    """If this WA session is bridged from website, hydrate missing context.

    Safe to call on every inbound WhatsApp message (idempotent).
    """
    from db_config import get_connection, release_connection
    from memory.summary import get_conversation_summary
    from session_store import get_session_history

    if not tenant_id or not wa_session_id:
        return False

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT website_session_id, user_phone
            FROM whatsapp_session_bridge
            WHERE tenant_id = %s AND wa_session_id = %s
            LIMIT 1
            """,
            (tenant_id, wa_session_id),
        )
        row = cur.fetchone()
        # Also try by phone aliases if canonical miss
        if not row and user_phone:
            cur.execute(
                """
                SELECT website_session_id, user_phone, wa_session_id
                FROM whatsapp_session_bridge
                WHERE tenant_id = %s AND user_phone = %s
                ORDER BY created_at DESC NULLS LAST
                LIMIT 1
                """,
                (tenant_id, "".join(ch for ch in str(user_phone) if ch.isdigit())),
            )
            row = cur.fetchone()
            if row and row[2] and row[2] != wa_session_id:
                # Re-link under canonical id
                create_session_bridge(
                    website_session_id=str(row[0]),
                    wa_session_id=wa_session_id,
                    tenant_id=tenant_id,
                    user_phone=str(row[1] or user_phone),
                )
                return True
        cur.close()
        cur = None
        release_connection(conn)
        conn = None

        if not row:
            return False

        website_session_id = str(row[0])
        phone = str(row[1] or user_phone or "")

        wa_summary = (get_conversation_summary(wa_session_id, tenant_id) or "").strip()
        wa_history = get_session_history(wa_session_id, tenant_id=tenant_id) or []
        if wa_summary or len(wa_history) >= 2:
            return True  # already hydrated

        return create_session_bridge(
            website_session_id=website_session_id,
            wa_session_id=wa_session_id,
            tenant_id=tenant_id,
            user_phone=phone,
        )
    except Exception as e:
        logger.warning(
            "ensure_wa_context_from_bridge failed tenant=%s wa=%s: %s",
            tenant_id,
            wa_session_id,
            e,
        )
        return False
    finally:
        if cur:
            try:
                cur.close()
            except Exception:
                pass
        if conn:
            release_connection(conn)


# ─────────────────────────────────────────
# VALIDATION
# ─────────────────────────────────────────


def validate_whatsapp_phone(phone_number: str) -> tuple[bool, str]:
    """Validate WhatsApp phone number format."""
    phone_number = str(phone_number).strip()
    phone_number = phone_number.replace("+", "").replace(" ", "").replace("-", "")

    if not phone_number:
        return False, "Phone number is empty"
    if not phone_number.isdigit():
        return False, "Phone number must contain only digits"
    if len(phone_number) < 10:
        return False, "Phone number too short (min 10 digits)"
    if len(phone_number) > 15:
        return False, "Phone number too long (max 15 digits)"

    return True, ""


def is_whatsapp_connected(tenant_id: str) -> bool:
    """Quick check if tenant has WhatsApp connected."""
    creds = get_whatsapp_credentials(tenant_id)
    return creds is not None


# ─────────────────────────────────────────
# SESSION WINDOW UTILITIES
# ─────────────────────────────────────────


def is_within_24hr_window(tenant_id: str, from_number: str) -> bool:
    """
    Check if the user messaged us within the last 24 hours.
    If yes, we can reply with free-form text.
    If no, we must use an approved template.
    """
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
    except Exception as e:
        logger.error(f"is_within_24hr_window DB init failed: {e}")
        return False

    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT created_at FROM whatsapp_log
            WHERE tenant_id = %s 
            AND from_number = %s 
            AND direction = 'inbound'
            ORDER BY created_at DESC
            LIMIT 1
        """,
            (tenant_id, from_number),
        )
        row = cur.fetchone()
        cur.close()
    except Exception as e:
        logger.error(f"is_within_24hr_window fetch error: {e}")
        return False
    finally:
        try:
            release_connection(conn)
        except Exception:
            pass

    if not row:
        return False

    from datetime import datetime, timezone, timedelta

    last_inbound = row[0]
    if last_inbound.tzinfo is None:
        last_inbound = last_inbound.replace(tzinfo=timezone.utc)

    window = datetime.now(timezone.utc) - timedelta(hours=24)
    return last_inbound > window


# ─────────────────────────────────────────
# MESSAGE LOGGING
# ─────────────────────────────────────────


def log_whatsapp_message(
    tenant_id: str,
    from_number: str,
    to_number: str | None,
    direction: str,
    message_id: str | None = None,
    message_body: str | None = None,
    status: str = "sent",
    sender_type: str | None = None,
) -> bool:
    """
    Append-only WhatsApp transcript row (tenant-scoped).

    Convention:
      from_number = ALWAYS the customer phone (both inbound and outbound)
      direction   = inbound | outbound
      sender_type = user | bot | human | system
    """
    from db_config import get_connection, release_connection

    if not tenant_id or not from_number:
        logger.error("log_whatsapp_message skipped: missing tenant_id or from_number")
        return False

    try:
        from services.whatsapp_session import normalize_phone
        from_number = normalize_phone(from_number)
    except Exception:
        from_number = str(from_number).strip().replace("+", "").replace(" ", "").replace("-", "")

    direction = (direction or "").strip().lower()
    if direction not in ("inbound", "outbound"):
        direction = "inbound"

    if not sender_type:
        sender_type = "user" if direction == "inbound" else "bot"
    sender_type = str(sender_type).strip().lower()

    mid = (message_id or "").strip() or None
    if mid in ("unknown",):
        mid = None

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        if mid:
            cur.execute(
                """
                INSERT INTO whatsapp_log
                (tenant_id, from_number, to_number, direction, message_id, message_body, status, sender_type)
                SELECT %s, %s, %s, %s, %s, %s, %s, %s
                WHERE NOT EXISTS (
                    SELECT 1 FROM whatsapp_log
                    WHERE tenant_id = %s AND message_id = %s
                )
                """,
                (
                    tenant_id,
                    from_number,
                    to_number,
                    direction,
                    mid,
                    message_body,
                    status,
                    sender_type,
                    tenant_id,
                    mid,
                ),
            )
        else:
            cur.execute(
                """
                INSERT INTO whatsapp_log
                (tenant_id, from_number, to_number, direction, message_id, message_body, status, sender_type)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    tenant_id,
                    from_number,
                    to_number,
                    direction,
                    mid,
                    message_body,
                    status,
                    sender_type,
                ),
            )
        conn.commit()
        logger.debug(
            "whatsapp_log_saved tenant=%s direction=%s sender=%s from=%s",
            tenant_id,
            direction,
            sender_type,
            from_number,
        )
        return True
    except Exception as e:
        try:
            if conn:
                conn.rollback()
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO whatsapp_log
                (tenant_id, from_number, to_number, direction, message_id, message_body, status)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    tenant_id,
                    from_number,
                    to_number,
                    direction,
                    mid,
                    message_body,
                    status,
                ),
            )
            conn.commit()
            return True
        except Exception as e2:
            logger.error("log_whatsapp_message failed: %s / fallback: %s", e, e2)
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            return False
    finally:
        if cur:
            try:
                cur.close()
            except Exception:
                pass
        if conn:
            release_connection(conn)
