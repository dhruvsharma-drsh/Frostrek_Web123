"""PII (Personally Identifiable Information) detection and masking.

Provides utilities to sanitize logs, audit records, and debug output
so that sensitive user data is never inadvertently leaked into
plain-text log files, error reports, or monitoring systems.

GDPR Article 25: Data Protection by Design and by Default
SOC2 CC6.7: Restriction and monitoring of PII in logs
"""

from __future__ import annotations

import re
from typing import Any, Dict


# ── Detection Patterns ──────────────────────────────────────────────

_EMAIL_PATTERN = re.compile(
    r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}"
)

_PHONE_PATTERN = re.compile(
    r"\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b"
)

# Credit card patterns (Visa, MC, Amex, Discover)
_CREDIT_CARD_PATTERN = re.compile(
    r"\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|6(?:011|5[0-9]{2})[0-9]{12})\b"
)

# IP addresses (v4)
_IPV4_PATTERN = re.compile(
    r"\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b"
)

# API keys / tokens (generic long hex/base64 strings)
_API_KEY_PATTERN = re.compile(
    r"\b(?:sk-|pk-|key-|token-|api-)?[A-Za-z0-9_\-]{32,}\b"
)

# PII-sensitive field names for dict masking
_PII_FIELD_NAMES = {
    "email",
    "email_address",
    "user_email",
    "phone",
    "phone_number",
    "password",
    "secret",
    "token",
    "access_token",
    "refresh_token",
    "api_key",
    "credit_card",
    "ssn",
    "social_security",
    "date_of_birth",
    "dob",
    "ip_address",
    "address",
    "recipient",
}


def mask_email(email: str) -> str:
    """Mask email: 'john.doe@gmail.com' → 'j***e@g***l.com'"""
    if "@" not in email:
        return "***@***.***"
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "***"
    else:
        masked_local = local[0] + "***" + local[-1]

    domain_parts = domain.split(".")
    if len(domain_parts) >= 2:
        d = domain_parts[0]
        masked_domain = d[0] + "***" + d[-1] if len(d) > 2 else d[0] + "***"
        masked_domain += "." + domain_parts[-1]
    else:
        masked_domain = "***"

    return f"{masked_local}@{masked_domain}"


def mask_phone(phone: str) -> str:
    """Mask phone: '+919876543210' → '+91****3210'"""
    digits = re.sub(r"\D", "", phone)
    if len(digits) <= 4:
        return "****"
    return digits[:2] + "****" + digits[-4:]


def mask_pii(text: str) -> str:
    """Mask all PII patterns in a text string.

    Used for sanitizing log messages and debug output.

    Parameters
    ----------
    text : str
        Raw text that may contain PII.

    Returns
    -------
    str
        Text with PII replaced by masked versions.
    """
    if not text:
        return text

    # Mask emails
    for match in _EMAIL_PATTERN.finditer(text):
        text = text.replace(match.group(), mask_email(match.group()))

    # Mask phone numbers
    for match in _PHONE_PATTERN.finditer(text):
        text = text.replace(match.group(), mask_phone(match.group()))

    # Mask credit cards
    text = _CREDIT_CARD_PATTERN.sub("[CARD-REDACTED]", text)

    return text


def mask_pii_in_dict(data: Dict[str, Any]) -> Dict[str, Any]:
    """Recursively mask PII values in a dictionary.

    Used for sanitizing audit log details and API responses.

    Parameters
    ----------
    data : dict
        Dictionary that may contain PII in values.

    Returns
    -------
    dict
        Copy of the dictionary with PII values masked.
    """
    if not isinstance(data, dict):
        return data

    result = {}
    for key, value in data.items():
        key_lower = key.lower()

        if key_lower in _PII_FIELD_NAMES:
            if isinstance(value, str):
                if "@" in value:
                    result[key] = mask_email(value)
                elif re.match(r"^[\d\+\-\s\(\)]+$", value):
                    result[key] = mask_phone(value)
                else:
                    result[key] = "***REDACTED***"
            else:
                result[key] = "***REDACTED***"
        elif isinstance(value, dict):
            result[key] = mask_pii_in_dict(value)
        elif isinstance(value, list):
            result[key] = [
                mask_pii_in_dict(item) if isinstance(item, dict) else item
                for item in value
            ]
        elif isinstance(value, str):
            result[key] = mask_pii(value)
        else:
            result[key] = value

    return result


def contains_pii(text: str) -> bool:
    """Check if a text string contains detectable PII.

    Parameters
    ----------
    text : str
        Text to check.

    Returns
    -------
    bool
        True if PII is detected.
    """
    if not text:
        return False
    return bool(
        _EMAIL_PATTERN.search(text)
        or _PHONE_PATTERN.search(text)
        or _CREDIT_CARD_PATTERN.search(text)
    )
