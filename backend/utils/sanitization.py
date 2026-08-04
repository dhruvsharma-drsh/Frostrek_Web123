"""Text sanitization and PII masking utilities.

Provides helpers for cleaning text before database storage and masking
sensitive values (email, phone) for log output.
"""

import re


def sanitize_text(text: str) -> str:
    """Remove NUL bytes and control chars that PostgreSQL cannot store.

    Args:
        text: Raw text input.

    Returns:
        Cleaned text with NUL bytes and non-printable control characters
        (except newline, carriage return, tab) removed.
    """
    if not text:
        return ""
    text = text.replace("\x00", "")
    cleaned = ""
    for char in text:
        code = ord(char)
        if code == 0:
            continue
        elif code < 32 and char not in "\n\r\t":
            continue
        else:
            cleaned += char
    return cleaned.strip()


def mask_email_for_logs(value: str) -> str:
    """Mask an email address for safe log output.

    Args:
        value: An email address string.

    Returns:
        Masked email like ``ab***@domain.com``, or ``***`` on failure.
    """
    try:
        if "@" not in value:
            return "***"
        local, domain = value.split("@", 1)
        local_masked = (local[:2] + "***") if local else "***"
        return f"{local_masked}@{domain}"
    except Exception:
        return "***"


def mask_phone_for_logs(value: str) -> str:
    """Mask a phone number for safe log output.

    Args:
        value: A phone number string (may contain formatting).

    Returns:
        Masked phone like ``***1234``, or ``***`` if too short.
    """
    try:
        digits = re.sub(r"\D", "", value or "")
        if len(digits) <= 4:
            return "***"
        return f"***{digits[-4:]}"
    except Exception:
        return "***"
