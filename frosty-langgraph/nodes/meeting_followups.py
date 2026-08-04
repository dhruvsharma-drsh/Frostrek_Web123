"""Deterministic follow-up replies for meeting booking outcomes."""

from __future__ import annotations

import re

# Explicit abort / defer while mid booking (ask_email, confirm_send, etc.)
_DECLINE_PHRASES = (
    "no thanks",
    "no thank you",
    "no need",
    "not now",
    "maybe later",
    "never mind",
    "nevermind",
    "forget it",
    "cancel that",
    "cancel the meeting",
    "don't book",
    "dont book",
    "do not book",
    "don't schedule",
    "dont schedule",
    "do not schedule",
    "don't want to schedule",
    "dont want to schedule",
    "don't want a meeting",
    "dont want a meeting",
    "i don't want to",
    "i dont want to",
    "i do not want to",
    "stop",
    "abort",
)

_WRONG_EMAIL_PHRASES = (
    "wrong email",
    "incorrect email",
    "different email",
    "change email",
    "other email",
    "new email",
    "not my email",
    "that's not my email",
    "thats not my email",
)


def _normalize_decline_text(text: str) -> str:
    cleaned = (text or "").lower().strip()
    cleaned = cleaned.replace(",", " ").replace(".", " ").replace("!", " ").replace("?", " ")
    return re.sub(r"\s+", " ", cleaned).strip()


def is_strong_booking_decline(text: str) -> bool:
    """
    Explicit abort phrases (not bare 'no').
    Use at confirm_email where bare 'no' means wrong address.
    """
    cleaned = _normalize_decline_text(text)
    if not cleaned or is_wrong_email_request(cleaned):
        return False
    for phrase in _DECLINE_PHRASES:
        if phrase in cleaned:
            return True
    return False


def is_booking_decline(text: str) -> bool:
    """True when aborting / deferring booking. Includes bare no/nope for confirm_send."""
    cleaned = _normalize_decline_text(text)
    if not cleaned:
        return False
    if is_wrong_email_request(cleaned):
        return False
    if is_strong_booking_decline(cleaned):
        return True
    # Bare short refusals — safe at final go-ahead / ask_email stages
    if cleaned in {"no", "nope", "nah", "cancel", "skip", "later"}:
        return True
    return False


def is_wrong_email_request(text: str) -> bool:
    cleaned = (text or "").lower().strip()
    return any(p in cleaned for p in _WRONG_EMAIL_PHRASES)


def followup_after_decline_meeting(contact_email: str | None = None) -> str:
    contact = (contact_email or "").strip() or "our team"
    return (
        "No problem — I won't schedule a meeting right now. "
        f"I can still answer questions about our services, or you can reach {contact} anytime. "
        "What would you like help with instead?"
    )


def followup_after_cancel_email() -> str:
    return (
        "No problem — I cancelled that email. "
        "I can help with scheduling a meeting, answering questions, or anything else. "
        "What would you like to do next?"
    )


def followup_after_meeting_booked() -> str:
    return "Is there anything else I can help you with?"


def ask_confirm_meeting_go_ahead(
    nice_date: str,
    nice_time: str,
    recipient: str,
) -> str:
    return (
        f"Perfect! I'll book your meeting on {nice_date} at {nice_time} "
        f"and send the Google Meet link to {recipient}. "
        "Shall I go ahead? Please say yes to book, no to cancel, "
        "or 'wrong email' if the address is incorrect."
    )


def ask_unclear_meeting_confirm(
    recipient: str | None = None,
    nice_date: str | None = None,
    nice_time: str | None = None,
) -> str:
    when = ""
    if nice_date and nice_time:
        when = f" for {nice_date} at {nice_time}"
    addr = f" to {recipient}" if recipient else ""
    return (
        f"I didn't catch that. Should I go ahead and book the meeting{when}"
        f" and send the invite{addr}? "
        "Please say yes or no. If the email is wrong, say 'wrong email'."
    )


def ask_unclear_email_confirm(recipient: str | None = None) -> str:
    return (
        f"I didn't catch that. Should I send the email to "
        f"{recipient or 'your address'}? Please say yes or no. "
        "Or say 'wrong email' if the address is incorrect."
    )


def ask_reuse_previous_email(email: str) -> str:
    return (
        f"Should I use the email you provided previously: {email}? "
        "Please say yes to use it, or no to enter a new one."
    )


def ask_ampm_clarification(hour: int) -> str:
    return (
        f"Just to confirm — did you mean {hour} AM or {hour} PM?"
    )
