# This file exceeds 300 lines because splitting the unified confirmation routing logic breaks its cohesion.
import re as _re_confirm

from logger_config import logger
from session_store import save_session_state

YES_PHRASES_MULTI = [
    "send it", "do it", "go ahead", "yes please",
    "please send", "that's correct", "thats correct",
    "looks good", "of course", "yes yes",
]
YES_WORDS = [
    "yes", "yeah", "yep", "sure", "okay", "ok",
    "confirm", "confirmed", "correct", "absolutely",
    "affirmative", "good",
]

NO_PHRASES_MULTI = [
    "no thanks", "no thank you", "no need",
    "not now", "maybe later", "never mind", "nevermind",
    "don't book", "dont book", "don't schedule", "dont schedule",
    "cancel that", "forget it",
]
NO_WORDS = [
    "no", "nope", "cancel", "stop",
    "decline", "negative", "skip",
]


def detect_confirmation(text: str) -> str:
    cleaned = text.lower().strip()
    cleaned = cleaned.replace(",", "").replace(".", "")
    cleaned = cleaned.replace("!", "").replace("?", "")
    
    # Multi-word phrases: substring match is safe
    for phrase in YES_PHRASES_MULTI:
        if phrase in cleaned:
            return "yes"
    for phrase in NO_PHRASES_MULTI:
        if phrase in cleaned:
            return "no"
    
    # Single words: require word boundaries
    for word in YES_WORDS:
        if _re_confirm.search(r'\b' + _re_confirm.escape(word) + r'\b', cleaned):
            return "yes"
    for word in NO_WORDS:
        if _re_confirm.search(r'\b' + _re_confirm.escape(word) + r'\b', cleaned):
            return "no"
    
    return "unclear"


async def handle_confirmation(state: dict) -> dict:
    """
    Handles yes/no confirmation for email.
    Called from chat_router before graph runs.
    Returns a plain dict with intent and reply.
    """
    raw_message = (
        state.get("input", {})
            .get("raw_message", "")
            .strip()
    )

    user_response = detect_confirmation(raw_message)

    email_stage = (
        state.get("intent", {})
            .get("email_stage", "")
    )

    recipient = (
        state.get("recipient") or
        state.get("intent", {})
            .get("email_address") or
        state.get("intent", {})
            .get("email", {})
            .get("email_address") or
        ""
    )

    subject = (
        state.get("subject") or
        state.get("intent", {})
            .get("email_subject") or
        "Information from Frostrek LLP"
    )

    body = (
        state.get("body") or
        state.get("intent", {})
            .get("email_body") or
        state.get("intent", {})
            .get("email", {})
            .get("email_body") or
        ""
    )

    if user_response == "yes":

        if email_stage == "confirm_email":
            
            pending_action = state.get(
                "intent", {}
            ).get("pending_action", "")
            
            state["intent"][
                "email_stage"
            ] = "confirm_send"
            state["awaiting_confirmation"] = True
            recipient = (
                state.get("recipient") or
                state.get("intent", {})
                .get("email_address", "")
            )
            
            # Different confirmation message
            # for meeting vs email
            if pending_action == "schedule_meeting":
                from nodes.booking_executor import _format_nice_datetime
                from nodes.meeting_followups import ask_confirm_meeting_go_ahead

                meeting_date = (
                    state.get("intent", {})
                    .get("meeting_date", "")
                )
                meeting_time = (
                    state.get("intent", {})
                    .get("meeting_time", "")
                )
                nice_date, nice_time = _format_nice_datetime(
                    str(meeting_date or ""),
                    str(meeting_time or ""),
                )
                reply = ask_confirm_meeting_go_ahead(
                    nice_date, nice_time, recipient
                )
            else:
                # Get what the user originally
                # wanted — use LLM subject as hint
                subject = state.get(
                    "subject", "information"
                )
                
                # Build natural confirm message
                reply = (
                    f"Perfect! I'll send that over "
                    f"to {recipient} right away. "
                    f"Shall I go ahead?"
                )
            
            save_session_state(
                state["session"]["session_id"],
                state,
                tenant_id=state.get("tenant_id", "default")
            )
            
            return {
                "intent": "awaiting_confirmation",
                "reply": reply,
                "continuous": True
            }

        elif email_stage in [
            "confirm_send", "", None
        ]:
            
            # ── MEETING CHECK FIRST ──
            # If pending_action is
            # schedule_meeting, we should
            # book the meeting, NOT send email
            pending_action = state.get(
                "intent", {}
            ).get("pending_action", "")
            
            meeting_date = (
                state.get("intent", {})
                .get("meeting_date") or
                state.get("intent", {})
                .get("meeting", {})
                .get("meeting_date")
            )
            meeting_time = (
                state.get("intent", {})
                .get("meeting_time") or
                state.get("intent", {})
                .get("meeting", {})
                .get("meeting_time")
            )
            attendee_email = (
                state.get("recipient") or
                state.get("intent", {})
                .get("email_address")
            )
            
            if (
                pending_action == "schedule_meeting"
                and meeting_date
                and meeting_time
                and attendee_email
            ):
                logger.info(
                    "handle_confirmation: "
                    "routing to shared booking executor "
                    "date=%s time=%s to=%s",
                    meeting_date,
                    meeting_time,
                    attendee_email
                )
                try:
                    from nodes.booking_executor import (
                        execute_meeting_booking,
                    )
                    # Keep email on intent for executor
                    state.setdefault("intent", {})
                    state["intent"]["email_address"] = attendee_email
                    state["intent"]["meeting_date"] = meeting_date
                    state["intent"]["meeting_time"] = meeting_time
                    return execute_meeting_booking(state)
                except Exception as e:
                    logger.error(
                        "meeting_booking_failed: %s",
                        e,
                        exc_info=True,
                    )
                    return {
                        "intent": "normal_chat",
                        "reply": (
                            "I ran into an issue "
                            "booking the meeting. "
                            "Please contact us at "
                            "info@frostrek.com and "
                            "we'll get it sorted."
                        ),
                        "continuous": False,
                    }

            # If not a meeting, check if it's a proposal
            if pending_action == "send_proposal":
                from nodes.email_node import email_flow_node
                state["intent"]["email_stage"] = "confirm_previous_email"
                try:
                    state = await email_flow_node(state)
                    reply = state.get("intent", {}).get("reply", "Proposal sent successfully.")
                    return {
                        "intent": "proposal_sent",
                        "reply": reply,
                        "continuous": False,
                    }
                except Exception as e:
                    logger.error("proposal_send_failed: %s", e)
                    return {
                        "intent": "error",
                        "reply": "I'm sorry, I was unable to send the proposal."
                    }

            # If not a meeting or proposal, continue with
            # normal email send below...
            # (existing email send code unchanged)
            if not recipient:
                state["awaiting_confirmation"] = False
                state["intent"][
                    "email_stage"
                ] = "ask_email"
                return {
                    "intent": "awaiting_confirmation",
                    "reply": (
                        "Could you please provide "
                        "your email address?"
                    )
                }
            try:
                from tools.email_tool import send_email
                sent = send_email(recipient, subject, body,
                                  tenant_id=state.get("tenant_id", "default"))
                if not sent:
                    return {
                        "intent": "error",
                        "reply": (
                            "I'm sorry, I was unable to "
                            "send the email right now. "
                            "Please check your SMTP "
                            "settings or try again "
                            "in a moment."
                        )
                    }
                state["awaiting_confirmation"] = False
                state["recipient"] = None
                state["subject"] = None
                state["body"] = None
                state["intent"][
                    "email_stage"
                ] = None
                state["intent"][
                    "email_address"
                ] = None
                state["original_email_request"] = None
                
                try:
                    from services.slack_notifier import notify_email_sent
                    intent = state.get("intent", {})
                    notify_email_sent(
                        tenant_id=state.get(
                            "tenant_id", "default"
                        ),
                        name=state.get("recipient"),
                        email=intent.get(
                            "email_address"
                        ),
                        subject=intent.get(
                            "subject", ""
                        ),
                        query=state.get(
                            "last_user_message", ""
                        ),
                        interest=intent.get(
                            "interest", ""
                        ),
                    )
                except Exception as _se:
                    logger.warning(
                        "slack email notify: %s",
                        _se
                    )

                return {
                    "intent": "email_sent",
                    "reply": (
                        f"Done! Your email has been"
                        f" sent to {recipient} "
                        f"successfully. Is there "
                        f"anything else I can help "
                        f"you with?"
                    )
                }
            except Exception as e:
                logger.error(
                    "email_send_failed: %s", e
                )
                return {
                    "intent": "error",
                    "reply": (
                        "I'm sorry, there was an "
                        "error sending the email."
                        " Please try again."
                    )
                }

        else:
            if recipient and body:
                try:
                    from tools.email_tool import send_email
                    sent = send_email(
                        recipient, subject, body,
                        tenant_id=state.get("tenant_id", "default")
                    )
                    if not sent:
                        return {
                            "intent": "error",
                            "reply": (
                                "I'm sorry, I couldn't "
                                "send the email. Please "
                                "try again."
                            )
                        }
                    state[
                        "awaiting_confirmation"
                    ] = False
                    state["recipient"] = None
                    state["subject"] = None
                    state["body"] = None
                    state["intent"][
                        "email_stage"
                    ] = None
                    state["original_email_request"] = None

                    return {
                        "intent": "email_sent",
                        "reply": (
                            "Done! Email sent "
                            "successfully."
                        )
                    }
                except Exception as e:
                    logger.error(
                        "email_send_failed: %s", e
                    )
            return {
                "intent": "awaiting_confirmation",
                "reply": (
                    f"Should I send the email to "
                    f"{recipient or 'your address'}"
                    f"? Please say yes or no."
                )
            }

    elif user_response == "no":
        from nodes.booking_executor import (
            abort_meeting_booking,
            restart_email_collection,
        )
        from nodes.meeting_followups import (
            followup_after_cancel_email,
            is_strong_booking_decline,
            is_wrong_email_request,
        )

        pending_action = state.get("intent", {}).get("pending_action", "")
        is_meeting = pending_action == "schedule_meeting"

        # Explicit abort of the whole booking (even at email confirm)
        if is_meeting and is_strong_booking_decline(raw_message):
            result = abort_meeting_booking(state)
            save_session_state(
                state["session"]["session_id"],
                state,
                tenant_id=state.get("tenant_id", "default"),
            )
            return result

        if email_stage == "confirm_email":
            # User rejected the email address readback
            return restart_email_collection(state)

        if email_stage == "confirm_send" or (
            email_stage in ("", None) and recipient
        ):
            # Final go-ahead: "no" aborts; "wrong email" corrects address
            if is_wrong_email_request(raw_message):
                return restart_email_collection(state)

            if is_meeting:
                result = abort_meeting_booking(state)
                save_session_state(
                    state["session"]["session_id"],
                    state,
                    tenant_id=state.get("tenant_id", "default"),
                )
                return result

            # Email send cancelled
            state["awaiting_confirmation"] = False
            state["recipient"] = None
            state["subject"] = None
            state["body"] = None
            state["intent"]["email_stage"] = None
            state["intent"]["email_address"] = None
            state["intent"]["pending_action"] = None
            state["letter_collection"] = {
                "active": False,
                "letters": [],
            }
            return {
                "intent": "cancelled",
                "reply": followup_after_cancel_email(),
                "continuous": False,
            }

        # Fallback full cancel
        if is_meeting:
            result = abort_meeting_booking(state)
            save_session_state(
                state["session"]["session_id"],
                state,
                tenant_id=state.get("tenant_id", "default"),
            )
            return result

        state["awaiting_confirmation"] = False
        state["recipient"] = None
        state["subject"] = None
        state["body"] = None
        state["intent"]["email_stage"] = None
        state["intent"]["email_address"] = None
        state["intent"]["pending_action"] = None
        state["letter_collection"] = {
            "active": False,
            "letters": [],
        }
        return {
            "intent": "cancelled",
            "reply": followup_after_cancel_email(),
            "continuous": False,
        }

    else:
        # Check if user is correcting
        # the email instead of saying yes/no
        from nodes.booking_executor import (
            abort_meeting_booking,
            restart_email_collection,
            _format_nice_datetime,
        )
        from nodes.meeting_followups import (
            ask_unclear_email_confirm,
            ask_unclear_meeting_confirm,
            is_strong_booking_decline,
            is_wrong_email_request,
        )

        pending_action = state.get("intent", {}).get("pending_action", "")
        is_meeting = pending_action == "schedule_meeting"

        correction_triggers = [
            "wrong", "incorrect", "not right",
            "that's not", "thats not",
            "change", "different", "other",
            "no my email", "no the email",
            "letter", "spell", "one by one",
            "letter by letter",
        ]

        msg_lower = raw_message.lower()
        wants_letter_mode = any(
            w in msg_lower
            for w in [
                "letter", "spell",
                "one by one",
                "letter by letter",
            ]
        )

        wants_correction = any(
            w in msg_lower
            for w in correction_triggers
        ) or is_wrong_email_request(raw_message)

        if is_meeting and is_strong_booking_decline(raw_message):
            result = abort_meeting_booking(state)
            save_session_state(
                state["session"]["session_id"],
                state,
                tenant_id=state.get("tenant_id", "default"),
            )
            return result

        if wants_letter_mode:
            return restart_email_collection(state, letter_mode=True)

        if wants_correction:
            return restart_email_collection(
                state,
                letter_mode=(state.get("channel") == "voice"),
            )

        # Genuinely unclear yes/no — re-ask, never assume yes
        if is_meeting:
            meeting_date = state.get("intent", {}).get("meeting_date", "")
            meeting_time = state.get("intent", {}).get("meeting_time", "")
            nice_date, nice_time = _format_nice_datetime(
                str(meeting_date or ""),
                str(meeting_time or ""),
            )
            result = {
                "intent": "awaiting_confirmation",
                "reply": ask_unclear_meeting_confirm(
                    recipient, nice_date, nice_time
                ),
                "continuous": True,
            }
        else:
            result = {
                "intent": "awaiting_confirmation",
                "reply": ask_unclear_email_confirm(recipient),
                "continuous": True,
            }

    # Safety: never return empty reply
    result = result if isinstance(
        result, dict
    ) else {}
    
    if not result.get("reply", "").strip():
        result["reply"] = (
            "I'm processing your request. "
            "Could you please say that again?"
        )
    
    return result
