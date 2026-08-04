import re
from typing import cast

from state import State
from logger_config import logger
from tools.whatsapp_tool import (
    send_whatsapp_message,
    validate_whatsapp_phone,
    is_within_24hr_window,
)
from services.bot_config import get_bot_config
from utils.channels import is_channel_enabled


def _extract_whatsapp_phone(text: str) -> str:
    """Pull an Indian-style or E.164-ish phone from free text."""
    if not text:
        return ""
    m = re.search(r"\b(?:\+?91[\s\-]*)?[6-9]\d{9}\b", text)
    if not m:
        m = re.search(r"\b(?:\+?\d[\d\s\-]{9,16}\d)\b", text)
    if not m:
        return ""
    digits = re.sub(r"\D", "", m.group(0))
    if len(digits) == 10:
        digits = "91" + digits
    return digits


def _message_wants_whatsapp(message: str) -> bool:
    lower = (message or "").lower()
    if re.search(r"\bwhat+a?s+app?\b", lower):
        return True
    triggers = (
        "send on whatsapp", "whatsapp me", "send to whatsapp",
        "message on whatsapp", "msg on whatsapp", "msg on my",
        "continue on whatsapp", "send via whatsapp", "share on whatsapp",
        "send whatsapp", "contact on whatsapp", "on my whatsapp",
        "on whatsapp", "via wa", "on wa",
    )
    return any(t in lower for t in triggers)


async def send_whatsapp_node(state: State) -> State:
    """LangGraph node: Send a WhatsApp message via Meta Cloud API."""
    intent_block = cast(dict, state.get("intent") or {})
    if "model_io" not in state or state["model_io"] is None:
        state["model_io"] = {}  # type: ignore[assignment]
    model_io = cast(dict, state["model_io"])

    tenant_id = state.get("tenant_id", "default")

    # Extract fields set by classify_intent_node
    phone = (
        intent_block.get("whatsapp_phone")
        or ""
    )

    try:
        _cfg = await get_bot_config(tenant_id)
        _cfg = dict(_cfg or {})
        _cfg["tenant_id"] = tenant_id
        if not is_channel_enabled(_cfg, "whatsapp"):
            if "model_io" not in state or state["model_io"] is None:
                state["model_io"] = {}
            state["model_io"]["api_response"] = {  # type: ignore
                "intent": "send_whatsapp",
                "reply": (
                    "WhatsApp messaging is not enabled for this account yet. "
                    "Please email us or continue here in chat."
                ),
            }
            return state
    except Exception as _ch_err:
        logger.warning("whatsapp_channel_gate_failed: %s", _ch_err)

    message_body = (
        intent_block.get("whatsapp_message")
        or ""
    )

    # Clean "null" strings from LLM
    if str(phone).lower() in ("null", "none", ""):
        phone = ""
    if str(message_body).lower() in ("null", "none", ""):
        message_body = ""

    # --- Known-phone reuse confirmation (mirrors meeting confirm_previous_email) ---
    raw_message = str(state.get("input", {}).get("raw_message") or "")
    phone_stage = intent_block.get("email_stage")
    phone_spoken_now = bool(_extract_whatsapp_phone(raw_message))

    if phone_stage == "confirm_previous_phone" and not phone_spoken_now:
        from nodes.confirmation_node import detect_confirmation
        confirmation = detect_confirmation(raw_message)
        if confirmation == "no":
            # They don't want the stored number — clear it and ask for a new one.
            phone = ""
            intent_block["whatsapp_phone"] = None
            state["intent"]["whatsapp_phone"] = None
            state["intent"]["email_stage"] = None
            state["intent"]["pending_action"] = "send_whatsapp"
            model_io["api_response"] = {
                "intent": "send_whatsapp",
                "reply": (
                    "No problem — what number should I use instead? "
                    "Please include the country code, for example: 919876543210"
                ),
            }
            return state
        # "yes" or assumed yes — proceed with the stored number
        state["intent"]["email_stage"] = None
        state["intent"]["pending_action"] = None
    elif not phone and not phone_spoken_now:
        # No phone this turn — check earlier-collected phone (lead/profile)
        import asyncio as _asyncio
        session_id = str(state.get("session", {}).get("session_id") or "")
        stored_phone = ""
        try:
            from services.lead_service import get_lead_snapshot
            if session_id:
                _lead = await _asyncio.to_thread(
                    get_lead_snapshot, tenant_id, session_id
                )
                stored_phone = str(_lead.get("phone") or "").strip()
        except Exception as _lp_err:
            logger.warning("whatsapp_lead_phone_lookup_failed: %s", _lp_err)
        if stored_phone:
            digits = re.sub(r"\D", "", stored_phone)
            masked = ("•" * max(len(digits) - 4, 0)) + digits[-4:]
            intent_block["whatsapp_phone"] = digits
            state["intent"]["whatsapp_phone"] = digits
            state["intent"]["email_stage"] = "confirm_previous_phone"
            state["intent"]["pending_action"] = "send_whatsapp"
            model_io["api_response"] = {
                "intent": "send_whatsapp",
                "reply": (
                    f"I already have your number ending in {masked[-4:]} — "
                    "should I use that, or a different number?"
                ),
            }
            return state
    elif phone and not phone_spoken_now and phone_stage not in (
        "confirm_previous_phone",
        "ask_whatsapp_message",
    ):
        # Phone carried over from a previous turn but not spoken now — confirm reuse.
        digits = re.sub(r"\D", "", str(phone))
        state["intent"]["email_stage"] = "confirm_previous_phone"
        state["intent"]["pending_action"] = "send_whatsapp"
        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                f"I already have your number ending in {digits[-4:]} — "
                "should I use that, or a different number?"
            ),
        }
        return state

    phone = intent_block.get("whatsapp_phone") or phone
    if str(phone).lower() in ("null", "none", ""):
        phone = ""

    # --- Missing phone ---
    if not phone:
        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                "I'd be happy to send you a WhatsApp message! "
                "Could you please share your phone number "
                "with country code? For example: 919876543210"
            ),
        }
        return state

    # --- Clean phone (remove +, spaces, dashes) ---
    phone = str(phone).strip().replace("+", "").replace(" ", "").replace("-", "")

    # --- Validate phone ---
    is_valid, error_msg = validate_whatsapp_phone(phone)
    if not is_valid:
        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                f"That phone number doesn't look right — {error_msg}. "
                f"Please share your number with country code, "
                f"for example: 919876543210"
            ),
        }
        return state

    # Refresh stage after phone confirmation may have cleared it.
    phone_stage = (state.get("intent") or {}).get("email_stage") or intent_block.get("email_stage")

    # --- Message body: ask once, then send ---
    if phone_stage == "ask_whatsapp_message":
        # User's reply IS the message to send (unless it's just another WA request).
        candidate = raw_message
        if candidate and not _message_wants_whatsapp(candidate):
            message_body = candidate
            intent_block["whatsapp_message"] = candidate
            state["intent"]["whatsapp_message"] = candidate
            state["intent"]["email_stage"] = None
            state["intent"]["pending_action"] = None
        elif not message_body:
            model_io["api_response"] = {
                "intent": "send_whatsapp",
                "reply": (
                    "What message should I send on WhatsApp? "
                    "Please type the exact text you want delivered."
                ),
            }
            state["intent"]["email_stage"] = "ask_whatsapp_message"
            state["intent"]["pending_action"] = "send_whatsapp"
            return state

    if not message_body:
        # Ask for message content instead of inventing a default.
        state["intent"]["email_stage"] = "ask_whatsapp_message"
        state["intent"]["pending_action"] = "send_whatsapp"
        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                f"Got it — I'll message {phone} on WhatsApp. "
                "What should the message say?"
            ),
        }
        return state

    profile = state.get("profile") or {}
    user_name = (
        intent_block.get("whatsapp_name")
        or intent_block.get("name")
        or profile.get("name")
        or state.get("participant_name")
        or state.get("display_name")
        or "there"
    )

    bot_name = "our team"
    company = "our team"
    try:
        _cfg = await get_bot_config(tenant_id)
        company = _cfg.get("company_name") or "our team"
        bot_name = (_cfg.get("bot_name") or "").strip() or company
    except Exception:
        pass

    inside_window = is_within_24hr_window(tenant_id, phone)
    use_template = not inside_window

    logger.info(
        "send_whatsapp_node: sending to=%s msg_len=%d use_template=%s user=%s bot=%s",
        phone, len(message_body), use_template, user_name, bot_name
    )
    result = await send_whatsapp_message(
        recipient_phone=phone,
        message_body=message_body,
        tenant_id=tenant_id,
        use_template=use_template,
        template_user_name=str(user_name),
        template_bot_name=str(bot_name),
    )

    if result.get("success"):
        logger.info(
            "whatsapp_sent to=%s message_id=%s",
            phone, result.get("message_id")
        )

        # Bridge website session → WhatsApp session so inbound WA replies
        # carry the full website conversation context (summary, lead data).
        session_id = str(state.get("session", {}).get("session_id") or "")
        if session_id and phone:
            try:
                from services.whatsapp_session import canonical_wa_session_id
                from tools.whatsapp_tool import create_session_bridge
                wa_sid = canonical_wa_session_id(tenant_id, phone)
                create_session_bridge(
                    website_session_id=session_id,
                    wa_session_id=wa_sid,
                    tenant_id=tenant_id,
                    user_phone=phone,
                )
                logger.info(
                    "session_bridge_created_from_node website=%s wa=%s",
                    session_id, wa_sid,
                )
            except Exception as _bridge_err:
                logger.warning("session_bridge_failed: %s", _bridge_err)

        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                f"Done! I've sent a WhatsApp message to {phone}. "
                + (
                    "Feel free to continue the conversation directly on WhatsApp — "
                    "I'll be available there as well to assist you further!"
                    if use_template else
                    "Is there anything else I can help you with?"
                )
            ),
        }
    else:
        error = result.get("error", "Unknown error")
        logger.error("whatsapp_send_failed to=%s error=%s", phone, error)
        model_io["api_response"] = {
            "intent": "send_whatsapp",
            "reply": (
                f"I'm sorry, I wasn't able to send the WhatsApp message "
                f"right now. {error}. Please try again later."
            ),
        }

    return state
