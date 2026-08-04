# This file exceeds 300 lines because splitting the Google Calendar orchestration logic and booking flows breaks logical cohesion.
import json as _json
from datetime import datetime, timedelta
from typing import cast

from state import State
from logger_config import logger
from langchain_core.messages import HumanMessage, SystemMessage

from core.cache import check_meeting_rate_limit
from nodes.confirmation_node import detect_confirmation

# Standard email regex definition
import re
EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")


def _extract_relative_meeting_fields(message: str) -> dict:
    """Parse tomorrow/today + 9 am style phrases into meeting_date/time."""
    from datetime import datetime as _dt, timedelta as _td
    import re as _re_rel

    raw = (message or "").strip()
    lower = raw.lower()
    out: dict = {}
    now = _dt.now()

    if _re_rel.search(r"\b(tommorrow|tomorow|tomorrow)\b", lower):
        out["meeting_date"] = (now + _td(days=1)).strftime("%Y-%m-%d")
    elif _re_rel.search(r"\btoday\b", lower) or _re_rel.search(r"\btonight\b", lower):
        out["meeting_date"] = now.strftime("%Y-%m-%d")

    time_match = _re_rel.search(
        r"\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b",
        lower,
    ) or _re_rel.search(r"\bat\s+(\d{1,2})(?::(\d{2}))?\b", lower)
    if time_match:
        try:
            groups = time_match.groups()
            hour = int(groups[0])
            minute = int(groups[1]) if groups[1] else 0
            ampm = (groups[2].replace(".", "").lower() if len(groups) > 2 and groups[2] else "")
            if ampm == "pm" and hour < 12:
                hour += 12
            elif ampm == "am" and hour == 12:
                hour = 0

            if not ampm and 1 <= hour <= 7:
                # Ambiguous business hour — ask AM/PM instead of assuming PM
                out["ambiguous_hour"] = hour
                out["ambiguous_minute"] = minute
            else:
                out["meeting_time"] = f"{hour:02d}:{minute:02d}"
        except Exception:
            pass

    email_match = EMAIL_REGEX.search(raw)
    if email_match:
        out["email_address"] = email_match.group(0)
    return out


async def schedule_meeting_node(state: State) -> State:
    from datetime import datetime, timedelta
    import json as _json
    
    intent_block = cast(
        dict, state.get("intent") or {}
    )
    meeting_block = cast(
        dict, intent_block.get("meeting") or {}
    )
    
    if "model_io" not in state or \
            state["model_io"] is None:
        state["model_io"] = {}
    model_io = cast(dict, state["model_io"])
    
    session_id = state.get(
        "session", {}
    ).get("session_id", "")
    
    # Use "default" tenant for now
    # Will be tenant_id in Phase 2
    tenant_id = state.get(
        "tenant_id", "default"
    )
    
    meeting_date = (
        meeting_block.get("meeting_date") or
        intent_block.get("meeting_date")
    )
    meeting_time = (
        meeting_block.get("meeting_time") or
        intent_block.get("meeting_time")
    )

    # Fill gaps from natural language ("tommorrow at 9 am")
    raw_for_parse = (
        state.get("input", {}) or {}
    ).get("raw_message") or ""
    _rel = _extract_relative_meeting_fields(raw_for_parse)
    if _rel.get("ambiguous_hour") and not meeting_time:
        from nodes.meeting_followups import ask_ampm_clarification
        hour = int(_rel["ambiguous_hour"])
        reply_text = ask_ampm_clarification(hour)
        if meeting_date or _rel.get("meeting_date"):
            kept_date = meeting_date or _rel.get("meeting_date")
            intent_block["meeting_date"] = kept_date
        preserved = {
            "intent": "missing_information",
            "reply": reply_text,
            "meeting_date": intent_block.get("meeting_date") or meeting_date,
            "meeting_time": None,
            "email_address": intent_block.get("email_address") or state.get("recipient"),
            "pending_action": intent_block.get("pending_action") or "schedule_meeting",
            "meeting_title": intent_block.get("meeting_title"),
            "participant_name": intent_block.get("participant_name"),
        }
        return {
            "intent": preserved,
            "model_io": {
                "api_response": {
                    "intent": "missing_information",
                    "reply": reply_text,
                }
            },
        }
    if not meeting_date and _rel.get("meeting_date"):
        meeting_date = _rel["meeting_date"]
        intent_block["meeting_date"] = meeting_date
    if not meeting_time and _rel.get("meeting_time"):
        meeting_time = _rel["meeting_time"]
        intent_block["meeting_time"] = meeting_time
    if not intent_block.get("email_address") and _rel.get("email_address"):
        intent_block["email_address"] = _rel["email_address"]

    # 1. STRICT VALIDATION: Check for missing time or literal "null" strings
    if not meeting_time or str(meeting_time).lower() == "null":
        print("[GUARDRAIL] Missing time detected. Routing back to user.")
        reply_text = f"I have the date set for {meeting_date}, but what time works best for you?" if meeting_date and str(meeting_date).lower() != "null" else "What time would you like to schedule the meeting?"
        preserved = {
            "intent": "missing_information",
            "reply": reply_text,
            "meeting_date": meeting_date,
            "meeting_time": None,
            "email_address": intent_block.get("email_address") or state.get("recipient"),
            "pending_action": intent_block.get("pending_action") or "schedule_meeting",
            "meeting_title": intent_block.get("meeting_title"),
            "participant_name": intent_block.get("participant_name"),
        }
        return {
            "intent": preserved,
            "model_io": {
                "api_response": {
                    "intent": "missing_information",
                    "reply": reply_text
                }
            }
        }

    if not meeting_date or str(meeting_date).lower() == "null":
        reply_text = "What date and time would you like to schedule the meeting?"
        preserved = {
            "intent": "missing_information",
            "reply": reply_text,
            "meeting_date": None,
            "meeting_time": meeting_time,
            "email_address": intent_block.get("email_address") or state.get("recipient"),
            "pending_action": intent_block.get("pending_action") or "schedule_meeting",
            "meeting_title": intent_block.get("meeting_title"),
            "participant_name": intent_block.get("participant_name"),
        }
        return {
            "intent": preserved,
            "model_io": {
                "api_response": {
                    "intent": "missing_information",
                    "reply": reply_text
                }
            }
        }

    # 2. Per-account booking policy runs during priority waterfall below.

    meeting_title = (
        meeting_block.get("meeting_title") or
        intent_block.get("meeting_title") or
        "Meeting with Frostrek LLP"
    )
    participant_name = (
        meeting_block.get("participant_name") or
        intent_block.get("participant_name") or
        "Guest"
    )
    attendee_email = (
        intent_block.get("email_address") or
        state.get("recipient") or
        intent_block.get(
            "email", {}
        ).get("email_address")
    )
    
    # Check calendar connected
    if not state.get("calendar_connected", False):
        reply = (
            "I'd love to book that meeting and email you a Google Calendar invite, "
            "but Google Calendar is not connected for this workspace yet. "
            "Please ask the admin to connect Google Calendar (with Gmail send) "
            "from the Integrations page — then I can send the invite instantly. "
            f"In the meantime you can email {state.get('bot_config', {}).get('contact_email') or 'our team'} directly."
        )
        model_io["api_response"] = {
            "intent": "schedule_meeting",
            "reply": reply
        }
        return state
    
    # Email confirmation stage for previously provided emails
    raw_message = state.get("input", {}).get("raw_message", "") or ""
    email_stage = intent_block.get("email_stage")

    # Slot click must run BEFORE confirm_previous_email (UI already chose the time)
    if raw_message.strip().startswith("__BOOK_SLOT__"):
        try:
            from tools.calendar_tool import create_meeting as _create_meeting_slot
            from nodes.meeting_followups import followup_after_meeting_booked
            from nodes.booking_executor import clear_booking_confirmation_flags
            from core.cache import check_meeting_rate_limit

            slot_payload = _json.loads(raw_message.strip()[len("__BOOK_SLOT__"):])
            slot_account_id = slot_payload.get("account_id")
            slot_start = slot_payload.get("start_iso")
            slot_end = slot_payload.get("end_iso")

            # Prefer email already on state; do not block on confirm_previous
            if not attendee_email:
                state["intent"]["email_stage"] = "ask_email"
                state["intent"]["pending_action"] = "schedule_meeting"
                state["pending_meeting"] = slot_payload
                model_io["api_response"] = {
                    "intent": "ask_email",
                    "reply": (
                        "I'd be happy to book that slot! "
                        "Could you share your email so I can send the invite?"
                    ),
                }
                return state

            if not check_meeting_rate_limit(tenant_id, str(attendee_email)):
                model_io["api_response"] = {
                    "intent": "rate_limit_exceeded",
                    "reply": (
                        "You have reached the maximum number of meetings that can be "
                        "scheduled online. Please contact our team directly."
                    ),
                }
                return state

            if slot_account_id and slot_start and slot_end:
                # Persist chosen slot onto intent so state stays consistent
                try:
                    from datetime import datetime as _dt
                    _start = _dt.fromisoformat(slot_start.replace("Z", ""))
                    intent_block["meeting_date"] = _start.strftime("%Y-%m-%d")
                    intent_block["meeting_time"] = _start.strftime("%H:%M")
                    state["intent"] = intent_block
                except Exception:
                    pass

                slot_result = _create_meeting_slot(
                    tenant_id=tenant_id,
                    title=meeting_title,
                    description=(
                        f"Meeting scheduled via Frosty AI\n"
                        f"Participant: {participant_name}\n"
                        f"Contact: {attendee_email}"
                    ),
                    start_iso=slot_start,
                    end_iso=slot_end,
                    attendee_email=attendee_email,
                    session_id=session_id,
                    account_id=slot_account_id,
                )
                if slot_result.get("success"):
                    meet_link = slot_result.get("meet_link", "")
                    owner_name = slot_payload.get("owner_name", "your host")
                    reply = f"Done! I've booked your meeting with {owner_name}. "
                    if meet_link:
                        reply += f"Google Meet link: {meet_link}. "
                    reply += f"A calendar invite was sent to {attendee_email}. "
                    reply += followup_after_meeting_booked()
                    clear_booking_confirmation_flags(state)
                    model_io["api_response"] = {
                        "intent": "meeting_scheduled",
                        "reply": reply,
                        "meet_link": meet_link,
                        "account_id": slot_account_id,
                    }
                    return state
        except Exception as slot_err:
            logger.warning("book_slot_payload_failed: %s", slot_err)

    # ── "confirm_previous_email" guard ──
    # True when this turn contains a real email address (typed or spoken).
    new_email_in_utterance = bool(EMAIL_REGEX.search(raw_message))
    if new_email_in_utterance:
        spoken_email = EMAIL_REGEX.search(raw_message).group(0)
        attendee_email = spoken_email
        intent_block["email_address"] = spoken_email
        state["recipient"] = spoken_email

    if attendee_email and email_stage in ("confirm_previous_email", "confirm_email") and not new_email_in_utterance:
        from nodes.meeting_followups import (
            ask_reuse_previous_email,
            is_strong_booking_decline,
        )
        from nodes.booking_executor import abort_meeting_booking

        if is_strong_booking_decline(raw_message):
            declined = abort_meeting_booking(state)
            model_io["api_response"] = declined
            return state

        confirmation = detect_confirmation(raw_message)
        if confirmation == "no":
            # They don't want to use the previous email. Ask for a new one.
            attendee_email = None
            intent_block["email_address"] = None
            state["recipient"] = None
            state["intent"]["email_stage"] = "ask_email"
            intent_block["email_stage"] = "ask_email"
        elif confirmation == "yes":
            intent_block["email_stage"] = None
            state["intent"]["email_stage"] = None
        else:
            # Unclear — never assume yes
            reply = ask_reuse_previous_email(attendee_email)
            state["intent"]["email_stage"] = "confirm_previous_email"
            state["intent"]["pending_action"] = "schedule_meeting"
            model_io["api_response"] = {
                "intent": "confirm_email",
                "reply": reply,
            }
            return state

    elif attendee_email and not new_email_in_utterance and email_stage not in ("confirm_previous_email", "confirm_email"):
        # Email exists from a previous turn but wasn't spoken now — ask to reuse.
        from nodes.meeting_followups import ask_reuse_previous_email
        state["intent"]["email_stage"] = "confirm_previous_email"
        state["intent"]["pending_action"] = "schedule_meeting"
        reply = ask_reuse_previous_email(attendee_email)
        model_io["api_response"] = {
            "intent": "confirm_email",
            "reply": reply
        }
        return state
    
    # Missing attendee email
    if not attendee_email:
        state["intent"][
            "email_stage"
        ] = "ask_email"
        state["awaiting_confirmation"] = False
        state["intent"][
            "pending_action"
        ] = "schedule_meeting"
        model_io["api_response"] = {
            "intent": "ask_email",
            "reply": (
                "I'd be happy to schedule "
                "that meeting! Could you "
                "please provide your email "
                "address so I can send the "
                "invite and meeting link?"
            )
        }
        return state

    import re as _re_email_val
    if not attendee_email or not _re_email_val.match(
        r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$',
        str(attendee_email).strip()
    ):
        state["intent"]["email_stage"] = "ask_email"
        state["intent"]["email_address"] = None
        state["recipient"] = None
        state["awaiting_confirmation"] = False
        state["intent"]["pending_action"] = "schedule_meeting"
        channel = state.get("channel", "website")
        if channel == "voice":
            ask_reply = (
                "Please spell out your email address letter by letter. "
                "Say 'at' for the at sign, 'dot' for a period, "
                "and 'done' when you're finished. "
                "For example: a... y... u... s... h... at... gmail... dot... com... done."
            )
        else:
            ask_reply = (
                "I couldn't catch a valid email address. "
                "Could you please share it again? "
                "For example: john@gmail.com"
            )
        model_io["api_response"] = {
            "intent": "ask_email",
            "reply": ask_reply,
        }
        return state

    # Sync meeting fields onto intent for the shared executor
    intent_block["meeting_date"] = meeting_date
    intent_block["meeting_time"] = meeting_time
    intent_block["meeting_title"] = meeting_title
    intent_block["participant_name"] = participant_name
    intent_block["email_address"] = attendee_email
    state["intent"] = intent_block

    from nodes.booking_executor import execute_meeting_booking
    booking_result = execute_meeting_booking(state)
    model_io["api_response"] = booking_result
    return state


async def cancel_meeting_node(state: dict) -> dict:
    """Handle meeting cancellation flow."""
    from tools.calendar_tool import (
        find_meeting_by_session, cancel_meeting
    )
    from services.email_service import send_cancellation_email
    from services.bot_config import get_bot_config
    from config import settings

    session_id = state.get("session", {}).get("session_id", "")
    config = await get_bot_config("default")
    admin_email = config.get("contact_email", settings.SMTP_FROM)

    try:
        result = find_meeting_by_session(tenant_id=state.get("tenant_id", "default"), session_id=session_id)

        if not result.get("success"):
            return {
                **state,
                "intent": {
                    "intent": "normal_chat",
                    "reply": "I could not find any upcoming meeting linked to this conversation. If you have a meeting booked, please reach us at " + admin_email + " and we will sort it out."
                }
            }

        event_id = result["event_id"]
        meeting_title = result["title"]
        meeting_time = result["start"]
        attendees = result["attendees"]

        cancel_result = cancel_meeting(tenant_id=state.get("tenant_id", "default"), event_id=event_id)

        if not cancel_result.get("success"):
            return {
                **state,
                "intent": {
                    "intent": "normal_chat",
                    "reply": "Something came up while cancelling your meeting. Please reach us directly at " + admin_email + " and we will handle it right away."
                }
            }

        user_profile = state.get("profile", {})
        user_email = user_profile.get("email", "")
        if not user_email and attendees:
            user_email = attendees[0]
        participant_name = user_profile.get("name", "there")

        try:
            from datetime import datetime
            dt = datetime.fromisoformat(
                meeting_time.replace('Z', '+00:00')
            )
            friendly_time = dt.strftime("%B %d, %Y at %I:%M %p")
        except Exception:
            friendly_time = meeting_time

        if user_email:
            send_cancellation_email(
                to_email=user_email,
                participant_name=participant_name,
                meeting_title=meeting_title,
                meeting_time=friendly_time,
                admin_email=admin_email,
                tenant_id=state.get("tenant_id", "default")
            )

        return {
            **state,
            "intent": {
                "intent": "cancel_meeting",
                "reply": f"Your meeting has been cancelled successfully. A confirmation has been sent to your email. If you would like to reschedule, just let me know and we will find a new time that works for you."
            }
        }

    except Exception as e:
        print(f"[cancel_meeting_node] Error: {e}")
        return {
            **state,
            "intent": {
                "intent": "normal_chat",
                "reply": "Something came up on our end. Please reach us at " + admin_email + " and we will take care of it."
            }
        }


def reschedule_meeting_node(
    state: State
) -> State:
    """
    Handles reschedule_meeting intent.
    1. Finds existing meeting for user
    2. Deletes it from Google Calendar
    3. Asks for new date/time
    OR if new date/time already provided,
    books directly.
    """
    
    intent_block = cast(
        dict, state.get("intent") or {}
    )
    
    if "model_io" not in state or \
            state["model_io"] is None:
        state["model_io"] = {}
    model_io = cast(dict, state["model_io"])
    
    session_id = state.get(
        "session", {}
    ).get("session_id", "")
    
    tenant_id = state.get(
        "tenant_id", "default"
    )
    
    attendee_email = (
        state.get("recipient") or
        intent_block.get("email_address") or
        state.get("intent", {})
        .get("email", {})
        .get("email_address")
    )
    
    from tools.calendar_tool import (
        find_event_by_attendee,
        delete_event,
        check_availability,
        create_meeting,
        find_free_slots
    )
    
    existing_event = None
    if attendee_email:
        existing_event = find_event_by_attendee(
            tenant_id, attendee_email
        )
    
    deleted_info = ""
    if existing_event:
        event_id = existing_event.get("id")
        old_start = existing_event.get(
            "start", {}
        ).get("dateTime", "")
        
        try:
            import pytz
            IST = pytz.timezone("Asia/Kolkata")
            old_dt = datetime.fromisoformat(
                old_start.replace("Z", "+00:00")
            ).astimezone(IST)
            old_nice = old_dt.strftime(
                "%B %d at %I:%M %p"
            )
        except Exception:
            old_nice = old_start
        
        if event_id:
            del_result = delete_event(
                tenant_id, event_id
            )
            if del_result.get("success"):
                deleted_info = (
                    f"I've cancelled your "
                    f"previous meeting "
                    f"({old_nice}). "
                )
                logger.info(
                    "reschedule_deleted "
                    "event_id=%s old=%s",
                    event_id, old_nice
                )
            else:
                logger.warning(
                    "reschedule_delete_failed"
                    " event_id=%s err=%s",
                    event_id,
                    del_result.get("error")
                )
    
    new_date = intent_block.get("meeting_date")
    new_time = intent_block.get("meeting_time")
    
    if not new_date or not new_time:
        reply = (
            deleted_info +
            "When would you like to "
            "reschedule? Please provide "
            "a new date and time."
        )
        model_io["api_response"] = {
            "intent": "reschedule_meeting",
            "reply": reply
        }
        state["intent"][
            "pending_action"
        ] = "reschedule_meeting"
        return state
    
    try:
        dt = datetime.strptime(
            f"{new_date} {new_time}",
            "%Y-%m-%d %H:%M"
        )
        from tools.workspace_settings import (
            get_workspace_rules,
            is_within_lookahead,
            is_within_min_notice,
            is_within_public_hours,
        )
        _rules = get_workspace_rules(tenant_id)
        _dur = int(_rules.get("meeting_duration_min") or 60)
        end_dt = dt + timedelta(minutes=_dur)
        start_iso = dt.strftime(
            "%Y-%m-%dT%H:%M:%S"
        )
        end_iso = end_dt.strftime(
            "%Y-%m-%dT%H:%M:%S"
        )
    except Exception as e:
        logger.error(
            "reschedule datetime parse: %s",
            e
        )
        model_io["api_response"] = {
            "intent": "reschedule_meeting",
            "reply": (
                deleted_info +
                "I had trouble with that "
                "date and time. Could you "
                "say it again? For example: "
                "March 15th at 2 PM."
            )
        }
        return state

    ok_look, look_msg = is_within_lookahead(tenant_id, str(new_date), str(new_time))
    if not ok_look:
        model_io["api_response"] = {
            "intent": "reschedule_meeting",
            "reply": deleted_info + look_msg,
        }
        return state
    ok_hours, hours_msg = is_within_public_hours(tenant_id, str(new_date), str(new_time))
    if not ok_hours:
        model_io["api_response"] = {
            "intent": "reschedule_meeting",
            "reply": deleted_info + hours_msg,
        }
        return state
    ok_notice, notice_msg = is_within_min_notice(tenant_id, str(new_date), str(new_time))
    if not ok_notice:
        model_io["api_response"] = {
            "intent": "reschedule_meeting",
            "reply": deleted_info + notice_msg,
        }
        return state

    avail = check_availability(
        tenant_id, start_iso, end_iso
    )
    
    if not avail.get("available"):
        slots = find_free_slots(
            tenant_id, new_date,
            duration_minutes=_dur, num_slots=3
        )
        if slots:
            slot_list = "\n".join([
                f"{i+1}. "
                f"{s['start_display']}"
                f" to {s['end_display']}"
                for i, s in enumerate(slots)
            ])
            try:
                from datetime import datetime as _fdt
                _nd = _fdt.strptime(
                    new_date, "%Y-%m-%d"
                )
                nice_new_date = _nd.strftime(
                    "%B %d, %Y"
                )
            except Exception:
                nice_new_date = new_date

            model_io["api_response"] = {
                "intent": "reschedule_meeting",
                "reply": (
                    deleted_info +
                    f"That slot is busy. "
                    f"Here are free times "
                    f"on {nice_new_date}:\n"
                    f"{slot_list}\n"
                    f"Which works for you?"
                )
            }
        else:
            model_io["api_response"] = {
                "intent": "reschedule_meeting",
                "reply": (
                    deleted_info +
                    "That slot is taken and "
                    "I couldn't find openings "
                    "that day. Try another date?"
                )
            }
        return state
    
    if not attendee_email:
        state["intent"][
            "email_stage"
        ] = "ask_email"
        state["intent"][
            "pending_action"
        ] = "reschedule_meeting"
        state["awaiting_confirmation"] = False
        model_io["api_response"] = {
            "intent": "ask_email",
            "reply": (
                deleted_info +
                "Could you share your email "
                "so I can send the new invite?"
            )
        }
        return state
    
    result = create_meeting(
        tenant_id=tenant_id,
        title="Meeting with Frostrek LLP",
        description=(
            "Rescheduled meeting via "
            "Frosty AI Assistant"
        ),
        start_iso=start_iso,
        end_iso=end_iso,
        attendee_email=attendee_email
    )
    
    if result.get("success"):
        meet_link = result.get(
            "meet_link", ""
        )
        nice_dt = dt.strftime(
            "%B %d, %Y at %I:%M %p"
        )
        try:
            from tools.email_tool import send_email
            email_subject = "Your Meeting with Frostrek LLP is Rescheduled"
            email_body = (
                f"Dear {attendee_email},\n\n"
                f"Your meeting with Frostrek LLP has been "
                f"rescheduled for {nice_dt}.\n\n"
            )
            if meet_link:
                email_body += (
                    f"New Google Meet Link: {meet_link}\n\n"
                )
            email_body += (
                f"Please update your calendar.\n\n"
                f"Looking forward to speaking with you!\n\n"
                f"Best regards,\n"
                f"Frosty | AI Assistant\n"
                f"Frostrek LLP"
            )
            send_email(attendee_email, email_subject, email_body, tenant_id=state.get("tenant_id", "default"))
            logger.info(
                "reschedule_confirmation_email_sent to=%s",
                attendee_email
            )
        except Exception as e:
            logger.warning(
                "reschedule_confirmation_email_failed: %s", e
            )

        reply = (
            deleted_info +
            f"Your meeting has been "
            f"rescheduled for {nice_dt}. "
        )
        if meet_link:
            reply += (
                f"New Google Meet link: {meet_link}. "
            )
        reply += (
            f"A confirmation email has been "
            f"sent to {attendee_email}. "
            f"Is there anything else I can help you with?"
        )
        
        state["awaiting_confirmation"] = False
        state["intent"]["email_stage"] = None
        state["intent"]["pending_action"] = None
        state["recipient"] = None
        
        logger.info(
            "meeting_rescheduled "
            "new=%s to=%s meet=%s",
            nice_dt, attendee_email,
            meet_link
        )

        try:
            from services.lead_service import upsert_lead
            upsert_lead(
                tenant_id=tenant_id,
                email=attendee_email,
                interest="Meeting rescheduled",
                session_id=state.get("session", {}).get("session_id", ""),
                source="meeting_rescheduled",
            )
            logger.info("lead_captured_from_reschedule email=%s", attendee_email)
        except Exception as _lead_err:
            logger.warning("lead_capture_after_reschedule_failed: %s", _lead_err)
        
        model_io["api_response"] = {
            "intent": "meeting_rescheduled",
            "reply": reply
        }
    else:
        model_io["api_response"] = {
            "intent": "normal_chat",
            "reply": (
                deleted_info +
                "I cancelled the old meeting "
                "but couldn't book the new "
                "one. Please try again or "
                "contact info@frostrek.com"
            )
        }
    
    return state


def _clear_meeting_state(state: dict) -> None:
    """Clear all meeting-related state fields."""
    intent = state.get("intent", {})
    fields_to_clear = [
        "meeting_date", "meeting_time",
        "meeting_title", "participant_name",
        "pending_action", "email_stage",
        "email_address",
    ]
    for f in fields_to_clear:
        intent[f] = None

    if "meeting" in intent:
        intent["meeting"] = {
            "meeting_date": None,
            "meeting_time": None,
            "meeting_title": None,
            "participant_name": None,
        }

    state["awaiting_confirmation"] = False
    state.pop("pending_slots", None)
    state.pop("pending_meeting", None)
