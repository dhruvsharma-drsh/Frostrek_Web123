"""
Token encryption helpers for secrets at rest (WhatsApp, etc.).

Uses ENCRYPTION_KEY / Fernet scheme for WhatsApp credentials.
Legacy plaintext WhatsApp tokens remain readable until re-saved.
"""
from __future__ import annotations

import os
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken
from dotenv import load_dotenv

load_dotenv()

_ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")
if not _ENCRYPTION_KEY:
    # Dev-only fallback — production MUST set ENCRYPTION_KEY in .env
    _ENCRYPTION_KEY = Fernet.generate_key().decode()

_cipher = Fernet(_ENCRYPTION_KEY.encode() if isinstance(_ENCRYPTION_KEY, str) else _ENCRYPTION_KEY)


def encrypt_secret(value: str) -> str:
    if not value:
        return ""
    # Avoid double-encrypting an already-Fernet token
    if _looks_encrypted(value):
        return value
    return _cipher.encrypt(value.encode()).decode()


def decrypt_secret(stored: str) -> str:
    """Decrypt Fernet ciphertext; pass through legacy plaintext."""
    if not stored:
        return ""
    try:
        return _cipher.decrypt(stored.encode()).decode()
    except (InvalidToken, Exception):
        return stored


def mask_secret(stored_or_plain: str, visible: int = 4) -> str:
    """UI-safe mask. Never returns a usable token."""
    plain = decrypt_secret(stored_or_plain) if stored_or_plain else ""
    if not plain:
        return ""
    if len(plain) <= visible:
        return "•" * len(plain)
    return f"{'•' * 8}{plain[-visible:]}"


def _looks_encrypted(value: str) -> bool:
    """Fernet tokens are urlsafe-base64 and typically start with gAAAAA."""
    if not value or len(value) < 40:
        return False
    if value.startswith("gAAAAA"):
        try:
            _cipher.decrypt(value.encode())
            return True
        except Exception:
            return False
    return False


def resolve_whatsapp_token(stored: Optional[str]) -> str:
    """Decrypt credential for Meta API calls."""
    return decrypt_secret(stored or "")
