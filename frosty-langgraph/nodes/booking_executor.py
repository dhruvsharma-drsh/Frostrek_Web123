"""
Shared meeting booking executor used by schedule_meeting_node and
handle_confirmation so both paths use the same calendar waterfall.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from logger_config import logger
from core.cache import check_meeting_rate_limit


def _format_nice_datetime(meeting_date: str, meeting_time: str) -> tuple[str, str]:
    try:
        _d = datetime.strptime(meeting_date, "%Y-%m-%d")
        _t = datetime.strptime(meeting_time, "%H:%M")
        nice_date = _d.strftime("%B %d, %Y")
        nice_time = _t.strftime("%I:%M %p").lstrip("0")
        return nice_date, nice_time
    except Exception:
        return meeting_date, meeting_time


def _parse_meeting_dt(meeting_date: str, meeting_time: str) -> datetime | None:
    date_str = str(meeting_date).strip()
    time_str = str(meeting_time).strip()
    current_year = datetime.now().year
    if date_str.startswith("2024") or date_str.startswith("2023"):
        date_str = date_str.replace(date_str[:4], str(current_year), 1)

    for fmt in (
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d %I:%M %p",
        "%d-%m-%Y %H:%M",
        "%d/%m/%Y %H:%M",
    ):
        try:
            return datetime.strptime(f"{date_str} {time_str}", fmt)
        except ValueError:
            continue

    try:
        parsed_date = datetime.strptime(date_str, "%Y-%m-%d")
    except ValueError:
        return None

    parsed_time = None
    for tfmt in ("%H:%M", "%I:%M %p", "%I%p", "%H:%M:%S"):
        try:
            parsed_time = datetime.strptime(time_str, tfmt)
            break
        except ValueError:
            continue
    if not parsed_time:
        return None
    return parsed_date.replace(hour=parsed_time.hour, minute=parsed_time.minute)


def clear_booking_confirmation_flags(state: dict) -> None:
    """Clear transient confirmation / pending booking flags after success or abort."""
    intent = state.setdefault("intent", {})
    state["awaiting_confirmation"] = False
    intent["email_stage"] = None
    intent["pending_action"] = None
    state["letter_collection"] = {"active": False, "letters": []}
    state.pop("pending_slots", None)
    state.pop("pending_meeting", None)


def abort_meeting_booking(state: dict, contact_email: str | None = None) -> dict:
    """Full abort of an in-progress meeting booking with a clean follow-up."""
    from nodes.meeting_followups import followup_after_decline_meeting

    # Inline clear to avoid circular import with meeting_node
    intent = state.setdefault("intent", {})
    for f in (
        "meeting_date", "meeting_time", "meeting_title",
        "participant_name", "pending_action", "email_stage", "email_address",
    ):
        intent[f] = None
    if "meeting" in intent and isinstance(intent["meeting"], dict):
        intent["meeting"] = {
            "meeting_date": None,
            "meeting_time": None,
            "meeting_title": None,
            "participant_name": None,
        }
    clear_booking_confirmation_flags(state)
    state["recipient"] = None
    state["subject"] = None
    state["body"] = None
    intent["intent"] = "normal_chat"

    cfg = state.get("bot_config") or {}
    contact = contact_email or cfg.get("contact_email")
    reply = followup_after_decline_meeting(contact)
    return {
        "intent": "booking_declined",
        "reply": reply,
        "continuous": False,
    }


def restart_email_collection(state: dict, *, letter_mode: bool | None = None) -> dict:
    """Ask for a new email (wrong-email path). Preserves meeting date/time/pending_action."""
    channel = state.get("channel", "website")
    use_letters = letter_mode if letter_mode is not None else (channel == "voice")

    state["awaiting_confirmation"] = False if not use_letters else True
    state["recipient"] = None
    state["subject"] = None
    state["body"] = None
    intent = state.setdefault("intent", {})
    intent["email_stage"] = "ask_email"
    intent["email_address"] = None
    # Keep pending_action + meeting_date/time so booking can resume
    if not intent.get("pending_action"):
        intent["pending_action"] = "schedule_meeting"
    state["email_attempts"] = 0
    state["letter_collection"] = {
        "active": bool(use_letters),
        "letters": [],
    }

    if use_letters:
        reply = (
            "No problem! Let's get that right. "
            "Please say each character one at a time. "
            "For example: A... Y... U... S... H. "
            "Say 'at' for the at sign, 'dot' for a period, "
            "'underscore' for underscore, "
            "and say 'done' or 'that is it' when finished. "
            "Go ahead!"
        )
    else:
        reply = (
            "No problem — what's the correct email address? "
            "For example: john@gmail.com"
        )
    return {
        "intent": "awaiting_confirmation" if use_letters else "ask_email",
        "reply": reply,
        "continuous": True,
    }


def execute_meeting_booking(state: dict) -> dict[str, Any]:
    """
    Book using multi-account waterfall. Expects meeting_date, meeting_time,
    and attendee email already validated on state.
    Mutates state on success/busy. Returns a chat api_response-style dict.
    """
    from tools.calendar_tool import (
        check_availability,
        find_free_slots,
        create_meeting,
    )
    from tools.stream_status import emit_status
    from tools.workspace_settings import (
        get_workspace_rules,
        is_within_lookahead,
        is_within_min_notice,
        is_within_public_hours,
        list_priority_accounts,
    )
    from nodes.meeting_followups import followup_after_meeting_booked

    intent_block = state.setdefault("intent", {})
    meeting_block = intent_block.get("meeting") or {}
    if not isinstance(meeting_block, dict):
        meeting_block = {}

    tenant_id = state.get("tenant_id", "default")
    session_id = (state.get("session") or {}).get("session_id", "") or "default"

    meeting_date = (
        meeting_block.get("meeting_date")
        or intent_block.get("meeting_date")
    )
    meeting_time = (
        meeting_block.get("meeting_time")
        or intent_block.get("meeting_time")
    )
    meeting_title = (
        meeting_block.get("meeting_title")
        or intent_block.get("meeting_title")
        or "Meeting with Frostrek LLP"
    )
    participant_name = (
        meeting_block.get("participant_name")
        or intent_block.get("participant_name")
        or "Guest"
    )
    attendee_email = (
        intent_block.get("email_address")
        or state.get("recipient")
        or (intent_block.get("email") or {}).get("email_address")
    )

    if not meeting_date or not meeting_time or not attendee_email:
        return {
            "intent": "schedule_meeting",
            "reply": (
                "I still need the meeting date, time, and your email "
                "before I can book. What works for you?"
            ),
            "continuous": True,
        }

    if not check_meeting_rate_limit(tenant_id, str(attendee_email)):
        clear_booking_confirmation_flags(state)
        return {
            "intent": "rate_limit_exceeded",
            "reply": (
                "You have reached the maximum number of meetings that can be "
                "scheduled online. Please contact our team directly at "
                "info@frostrek.com for further assistance."
            ),
            "continuous": False,
        }

    dt = _parse_meeting_dt(str(meeting_date), str(meeting_time))
    if not dt:
        return {
            "intent": "schedule_meeting",
            "reply": (
                "I had trouble understanding that date and time. Could you "
                "please say it again? For example: March 10th at 3 PM."
            ),
            "continuous": True,
        }

    start_iso = dt.strftime("%Y-%m-%dT%H:%M:%S")
    accounts = list_priority_accounts(tenant_id)
    if not accounts:
        return {
            "intent": "schedule_meeting",
            "reply": (
                "The calendar isn't connected yet. Please ask the admin to "
                "connect Google Calendar first."
            ),
            "continuous": False,
        }

    date_only = dt.strftime("%Y-%m-%d")
    selected_account_id = None
    selected_owner_name = None
    end_iso = start_iso
    policy_rejections: list[str] = []

    for idx, acc in enumerate(accounts):
        account_id = acc["id"]
        owner_label = acc.get("display_name") or acc.get("email") or "calendar owner"
        if idx == 0:
            emit_status(f"Checking calendar for {owner_label}...")
        else:
            emit_status("That slot isn't free. Checking another calendar for you...")

        ok_look, look_msg = is_within_lookahead(
            tenant_id, str(meeting_date), str(meeting_time), account_id
        )
        if not ok_look:
            if look_msg and look_msg not in policy_rejections:
                policy_rejections.append(look_msg)
            continue

        ok_hours, hours_msg = is_within_public_hours(
            tenant_id, str(meeting_date), str(meeting_time), account_id
        )
        if not ok_hours:
            if hours_msg and hours_msg not in policy_rejections:
                policy_rejections.append(hours_msg)
            continue

        ok_notice, notice_msg = is_within_min_notice(
            tenant_id, str(meeting_date), str(meeting_time), account_id
        )
        if not ok_notice:
            if notice_msg and notice_msg not in policy_rejections:
                policy_rejections.append(notice_msg)
            continue

        rules = get_workspace_rules(tenant_id, account_id)
        duration_min = int(rules.get("meeting_duration_min") or 60)
        end_iso = (dt + timedelta(minutes=duration_min)).strftime("%Y-%m-%dT%H:%M:%S")

        availability = check_availability(
            tenant_id, start_iso, end_iso, account_id
        )
        if availability.get("error") == "Calendar not connected":
            continue
        if availability.get("error"):
            return {
                "intent": "schedule_meeting",
                "reply": (
                    "I could not verify calendar availability right now due to a "
                    "temporary issue. Please try again in a moment."
                ),
                "continuous": True,
            }
        if availability.get("available"):
            selected_account_id = account_id
            selected_owner_name = owner_label
            break

    nice_date, nice_time = _format_nice_datetime(str(meeting_date), str(meeting_time))

    if not selected_account_id:
        slot_offers = []
        for acc in accounts:
            acc_id = acc["id"]
            ok_look, _ = is_within_lookahead(tenant_id, date_only, "12:00", acc_id)
            if not ok_look:
                continue
            rules = get_workspace_rules(tenant_id, acc_id)
            duration_min = int(rules.get("meeting_duration_min") or 60)
            slots = find_free_slots(
                tenant_id,
                date_only,
                duration_minutes=duration_min,
                num_slots=3,
                account_id=acc_id,
            )
            if slots:
                slot_offers.append(
                    {
                        "account_id": acc_id,
                        "owner_name": acc.get("display_name") or acc.get("email"),
                        "owner_email": acc.get("email"),
                        "slots": slots,
                    }
                )

        if slot_offers:
            reply = (
                f"I'm sorry, the {nice_time} slot isn't available with anyone. "
                f"Here are alternative times — pick one below:"
            )
        elif policy_rejections:
            # Duration / hours / notice / lookahead blocked every account
            reply = policy_rejections[0]
        else:
            reply = (
                f"I'm sorry, the {nice_time} slot on {meeting_date} isn't available "
                f"and there are no other free slots that day. Could you suggest another date?"
            )
        state["pending_slots"] = slot_offers
        state["awaiting_confirmation"] = False
        intent_block["email_stage"] = None
        return {
            "intent": "schedule_meeting",
            "reply": reply,
            "slot_offers": slot_offers,
            "continuous": True,
        }

    result = create_meeting(
        tenant_id=tenant_id,
        title=meeting_title,
        description=(
            f"Meeting scheduled via Frosty AI\n"
            f"Participant: {participant_name}\n"
            f"Contact: {attendee_email}"
        ),
        start_iso=start_iso,
        end_iso=end_iso,
        attendee_email=attendee_email,
        session_id=session_id,
        account_id=selected_account_id,
    )

    if not result.get("success"):
        return {
            "intent": "schedule_meeting",
            "reply": (
                "I'm sorry, I couldn't create the meeting right now. "
                f"Error: {result.get('error')}. Please try again."
            ),
            "continuous": True,
        }

    meet_link = result.get("meet_link", "")

    try:
        from services.email_service import send_meeting_confirmation
        send_meeting_confirmation(
            to_email=attendee_email,
            participant_name=participant_name,
            meeting_title=meeting_title,
            meeting_time=f"{nice_date} at {nice_time}",
            meet_link=meet_link,
            event_id=result.get("event_id", ""),
            tenant_id=tenant_id,
        )
        logger.info("meeting_confirmation_email_sent to=%s", attendee_email)
    except Exception as e:
        logger.warning("meeting_confirmation_email_failed: %s", e)

    reply = (
        f"Your meeting '{meeting_title}' has been scheduled for "
        f"{nice_date} at {nice_time} with {selected_owner_name or 'your host'}. "
    )
    if meet_link:
        reply += f"Google Meet link: {meet_link}. "
    reply += (
        f"A Google Calendar invite (and confirmation) was sent to {attendee_email}. "
        f"Please check inbox and spam. "
        f"{followup_after_meeting_booked()}"
    )

    clear_booking_confirmation_flags(state)
    state["recipient"] = None

    try:
        from services.slack_notifier import notify_meeting_booked
        notify_meeting_booked(
            tenant_id=tenant_id,
            name=participant_name if participant_name != "Guest" else None,
            email=attendee_email,
            meeting_time=f"{nice_date} at {nice_time}",
            meet_link=meet_link,
            summary=result.get("summary", ""),
        )
    except Exception as _se:
        logger.warning("slack meeting notify: %s", _se)

    try:
        from services.lead_service import upsert_lead
        upsert_lead(
            tenant_id=tenant_id,
            email=attendee_email,
            name=participant_name if participant_name != "Guest" else None,
            interest=f"Meeting: {meeting_title}",
            session_id=session_id,
            source="meeting_booked",
        )
        logger.info("lead_captured_from_meeting email=%s", attendee_email)
    except Exception as _lead_err:
        logger.warning("lead_capture_after_meeting_failed: %s", _lead_err)

    logger.info(
        "meeting_scheduled title=%s email=%s meet=%s",
        meeting_title,
        attendee_email,
        meet_link,
    )

    return {
        "intent": "meeting_scheduled",
        "reply": reply,
        "meet_link": meet_link,
        "account_id": selected_account_id,
        "continuous": False,
    }
