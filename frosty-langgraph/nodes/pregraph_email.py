"""
Shared pre-graph email / letter-collection turn handling.

Used by both chat_router (JSON) and chat_router_stream (SSE) so website
and voice stay in parity for ask_email, decline, and letter mode.
"""
from __future__ import annotations

from typing import Any, Optional

from session_store import save_session_state


async def handle_pregraph_email_turn(
    state: dict,
    user_message: str,
    session_id: str,
    tenant_id: str = "default",
) -> Optional[dict[str, Any]]:
    """
    Handle letter collection + ask_email stages before the LangGraph runs.
    Returns a response dict if the turn was fully handled, else None.
    """
    current_email_stage = (
        state.get("intent", {}) or {}
    ).get("email_stage", "")
    letter_collection = state.get("letter_collection") or {}

    # ── Letter-by-letter collection ──
    if isinstance(letter_collection, dict) and letter_collection.get("active"):
        from nodes.email_node import (
            is_done_signal,
            is_correction_signal,
            build_email_from_letters,
            format_email_for_speech,
        )
        from nodes.meeting_followups import (
            is_booking_decline,
            is_strong_booking_decline,
        )
        from nodes.booking_executor import abort_meeting_booking

        pending_action = (state.get("intent") or {}).get("pending_action", "")
        if pending_action == "schedule_meeting" and (
            is_strong_booking_decline(user_message)
            or is_booking_decline(user_message)
        ):
            result = abort_meeting_booking(state)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return result

        letters = letter_collection.get("letters", [])
        current_display = "".join(letters)

        if is_correction_signal(user_message):
            state["letter_collection"] = {"active": True, "letters": []}
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {
                "intent": "awaiting_confirmation",
                "reply": (
                    "No problem, let's start over. "
                    "Say each letter one at a time. "
                    "Say 'at' for the at sign, 'dot' for a period, "
                    "and 'done' when finished."
                ),
            }

        if is_done_signal(user_message):
            email = build_email_from_letters(letters)
            if not email:
                state["letter_collection"] = {"active": True, "letters": []}
                save_session_state(session_id, state, tenant_id=tenant_id)
                return {
                    "intent": "awaiting_confirmation",
                    "reply": (
                        f"I have: {current_display} but that doesn't look "
                        f"like a valid email. Let's try again. "
                        f"Say each letter one at a time, 'at' for @, "
                        f"'dot' for period, 'done' when finished."
                    ),
                }
            state["letter_collection"] = {"active": False, "letters": []}
            state["recipient"] = email
            state.setdefault("intent", {})["email_address"] = email
            state["intent"]["email_stage"] = "confirm_email"
            state["awaiting_confirmation"] = True
            state["email_attempts"] = 0
            if isinstance(state.get("scratch"), dict):
                state["scratch"].pop("pending_email", None)
            spoken = format_email_for_speech(email)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {"intent": "awaiting_confirmation", "reply": spoken}

        from utils.voice_utils import parse_utterance_letters
        new_chars, is_done, is_reset = parse_utterance_letters(user_message)

        if is_reset:
            state["letter_collection"] = {"active": True, "letters": []}
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {
                "intent": "awaiting_confirmation",
                "reply": (
                    "No problem, let's start over. "
                    "Say each letter one at a time, 'at' for the at sign, "
                    "'dot' for a period, and 'done' when finished."
                ),
            }

        if new_chars:
            letters.extend(new_chars)
            state["letter_collection"]["letters"] = letters

        current = "".join(letters)

        if is_done or (new_chars and "@" in current and "." in current.split("@")[-1]):
            email = build_email_from_letters(letters)
            if not email:
                state["letter_collection"] = {"active": True, "letters": []}
                save_session_state(session_id, state, tenant_id=tenant_id)
                return {
                    "intent": "awaiting_confirmation",
                    "reply": (
                        f"I have '{current}' but that doesn't look like a valid email. "
                        f"Let's try again. Say each letter one at a time, "
                        f"'at' for the at sign, 'dot' for a period, 'done' when finished."
                    ),
                }
            state["letter_collection"] = {"active": False, "letters": []}
            state["recipient"] = email
            state.setdefault("intent", {})["email_address"] = email
            state["intent"]["email_stage"] = "confirm_email"
            state["awaiting_confirmation"] = True
            state["email_attempts"] = 0
            if isinstance(state.get("scratch"), dict):
                state["scratch"].pop("pending_email", None)
            spoken = format_email_for_speech(email)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {"intent": "awaiting_confirmation", "reply": spoken}

        if new_chars:
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {
                "intent": "awaiting_confirmation",
                "reply": f"Email so far: {current}. Continue or say done.",
            }

        save_session_state(session_id, state, tenant_id=tenant_id)
        return {
            "intent": "awaiting_confirmation",
            "reply": (
                f"I didn't catch that. Email so far: {current or 'nothing yet'}. "
                f"Say each letter one at a time or say 'correction' to start over."
            ),
        }

    # ── ask_email stage ──
    if current_email_stage == "ask_email":
        from nodes.email_node import (
            extract_email_with_llm,
            extract_email_from_text,
            format_email_for_speech,
        )
        from nodes.meeting_followups import (
            is_booking_decline,
            is_strong_booking_decline,
        )
        from nodes.booking_executor import abort_meeting_booking

        pending_action = (state.get("intent") or {}).get("pending_action", "")

        # ── Intent-escape guard ──────────────────────────────────────────────
        # If the user has pivoted to a completely different request (WhatsApp,
        # meeting, human handoff, etc.) while we were waiting for their email,
        # clear the stale ask_email stage and let the full LangGraph pipeline
        # handle the new intent.  Without this guard the pregraph hook would
        # keep demanding an email address for a flow the user has abandoned.
        try:
            from nodes.whatsapp_node import _message_wants_whatsapp
            _msg_lower_esc = (user_message or "").lower()
            _is_new_whatsapp_intent = _message_wants_whatsapp(user_message)
            _OTHER_ESCAPE_KEYWORDS = (
                "book", "schedule", "meeting", "appointment",
                "cancel", "reschedule", "human", "agent", "talk to",
                "connect me", "call me", "summary", "tell me", "what is",
                "how do", "price", "pricing",
            )
            _is_other_new_intent = any(
                kw in _msg_lower_esc for kw in _OTHER_ESCAPE_KEYWORDS
            )
            if _is_new_whatsapp_intent or (
                _is_other_new_intent and pending_action != "schedule_meeting"
            ):
                # Clear stale email collection state and fall through to graph
                state.setdefault("intent", {})["email_stage"] = None
                state["awaiting_confirmation"] = False
                save_session_state(session_id, state, tenant_id=tenant_id)
                return None
        except Exception:
            pass  # Safety: never block on escape-guard failure

        if pending_action == "schedule_meeting" and (
            is_booking_decline(user_message)
            or is_strong_booking_decline(user_message)
        ):
            result = abort_meeting_booking(state)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return result

        # Always try a full email first (typed or clean STT)
        extracted = extract_email_from_text(user_message)
        if not extracted:
            extracted = await extract_email_with_llm(
                user_message,
                tenant_id=tenant_id,
            )

        if extracted:
            state["email_attempts"] = 0
            state["letter_collection"] = {"active": False, "letters": []}
            state["recipient"] = extracted
            state.setdefault("intent", {})["email_address"] = extracted
            state["intent"]["email_stage"] = "confirm_email"
            state["awaiting_confirmation"] = True
            if isinstance(state.get("scratch"), dict):
                state["scratch"].pop("pending_email", None)
                state["scratch"]["offered_language"] = None
            spoken = format_email_for_speech(extracted)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {"intent": "awaiting_confirmation", "reply": spoken}

        # Voice fallback: letter mode only when no email could be extracted
        if state.get("channel") == "voice":
            state["letter_collection"] = {"active": True, "letters": []}
            state["awaiting_confirmation"] = True
            save_session_state(session_id, state, tenant_id=tenant_id)
            return {
                "intent": "awaiting_confirmation",
                "reply": (
                    "Please spell out your email address letter by letter. "
                    "Say 'at' for the at sign, 'dot' for a period, "
                    "and 'done' when you're finished. "
                    "For example: a... y... u... s... h... at... gmail... dot... com... done."
                ),
            }

        attempts = state.get("email_attempts", 0) + 1
        state["email_attempts"] = attempts
        state.setdefault("intent", {})["email_stage"] = "ask_email"
        state["awaiting_confirmation"] = True
        save_session_state(session_id, state, tenant_id=tenant_id)
        return {
            "intent": "awaiting_confirmation",
            "reply": (
                "I didn't quite catch that. "
                "Could you share your email address? "
                "For example: john@gmail.com"
            ),
        }

    return None
