"""
User profile memory module.
Extracts name/email from messages,
stores to DB, and tracks whether
bot has already asked for them
to avoid asking repeatedly.
"""
import re
from typing import Optional
from logger_config import logger

_NAME_PATTERN = re.compile(
    r"(?i)(?:my name is|i am|i'm|"
    r"call me|this is)\s+"
    r"([a-zA-Z][a-zA-Z\s]{1,30})"
)
_EMAIL_PATTERN = re.compile(
    r"[a-zA-Z0-9._%+-]+"
    r"@[a-zA-Z0-9.-]+"
    r"\.[a-zA-Z]{2,}"
)
_PHONE_PATTERN = re.compile(
    r"(?:\+?\d{1,3}[- ]?)?\(?\d{3}\)?[- ]?\d{3}[- ]?\d{4}"
)


def looks_like_contact_info(msg: str) -> bool:
    if not msg:
        return False
    if _EMAIL_PATTERN.search(msg):
        return True
    if _NAME_PATTERN.search(msg):
        return True
    if _PHONE_PATTERN.search(msg):
        return True
    msg_low = msg.lower()
    if "my phone" in msg_low or "my number" in msg_low or "call me" in msg_low:
        return True
    return False


def get_user_profile(
    session_id: str,
    tenant_id: str = "default"
) -> dict:
    """Get profile from DB."""
    if not session_id:
        return {}
    try:
        from session_store import (
            get_user_profile as _db_get
        )
        return _db_get(session_id, tenant_id=tenant_id)
    except Exception as e:
        logger.error(
            "get_user_profile failed "
            "session=%s: %s",
            session_id, e
        )
        return {}


def update_user_profile(
    session_id: str,
    name: Optional[str] = None,
    email: Optional[str] = None,
    phone: Optional[str] = None,
    tenant_id: str = "default"
) -> None:
    """Update profile in DB."""
    if not session_id:
        return
    updates: dict = {}
    if name is not None:
        updates["name"] = name
    if email is not None:
        updates["email"] = email
    if phone is not None:
        updates["phone"] = phone
    if not updates:
        return
    try:
        from session_store import (
            update_user_profile as _db_update
        )
        _db_update(session_id, updates, tenant_id=tenant_id)
        logger.info(
            "profile_updated session=%s "
            "keys=%s",
            session_id, list(updates.keys())
        )
    except Exception as e:
        logger.error(
            "update_user_profile failed "
            "session=%s: %s",
            session_id, e
        )


def extract_and_save_profile(
    session_id: str,
    message: str,
    tenant_id: str = "default"
) -> dict:
    """
    Detect name/email/phone from user message.
    Saves to DB if found.
    Returns dict of what was extracted.
    """
    if not session_id or not message:
        return {}

    updates: dict = {}

    name_match = _NAME_PATTERN.search(
        message
    )
    if name_match:
        raw = name_match.group(1)
        name = " ".join(
            raw.strip().split()[:2]
        ).strip(".,!? ")
        if name and len(name) > 1 and name.lower() not in ("yes", "no", "hi", "hello"):
            updates["name"] = name

    email_match = _EMAIL_PATTERN.search(
        message
    )
    if email_match:
        updates["email"] = (
            email_match.group(0)
            .strip().lower()
        )

    phone_match = _PHONE_PATTERN.search(
        message
    )
    if phone_match:
        updates["phone"] = (
            phone_match.group(0)
            .strip()
        )

    if updates:
        update_user_profile(
            session_id, tenant_id=tenant_id, **updates
        )
        logger.info(
            "profile_extracted "
            "session=%s keys=%s",
            session_id,
            list(updates.keys())
        )

    return updates


# --- Contact ask state (per session) ---
# Tracks which fields were already asked and the turn of the last ask so
# asks never repeat and never fire on consecutive turns (1-turn cooldown).

_ASK_STATE_TTL = 86400
_ask_state_memory: dict = {}


def _ask_state_key(session_id: str, tenant_id: str) -> str:
    return f"frosty:contact_ask:{tenant_id}:{session_id}"


def get_contact_ask_state(
    session_id: str,
    tenant_id: str = "default"
) -> dict:
    """Returns {"asked": {field: turn}, "last_ask_turn": int|None}."""
    default = {"asked": {}, "last_ask_turn": None}
    if not session_id:
        return default
    key = _ask_state_key(session_id, tenant_id)
    try:
        from core.cache import get_redis_client
        client = get_redis_client()
        if client:
            import json
            raw = client.get(key)
            if raw:
                return json.loads(raw)
            return default
    except Exception as e:
        logger.warning("contact_ask_state read failed: %s", e)
    return _ask_state_memory.get(key, default)


def record_contact_ask(
    session_id: str,
    field: str,
    turn: int,
    tenant_id: str = "default"
) -> None:
    """Persist that we asked for `field` on `turn`."""
    if not session_id:
        return
    key = _ask_state_key(session_id, tenant_id)
    state = get_contact_ask_state(session_id, tenant_id=tenant_id)
    state.setdefault("asked", {})[field] = turn
    state["last_ask_turn"] = turn
    try:
        from core.cache import get_redis_client
        client = get_redis_client()
        if client:
            import json
            client.setex(key, _ASK_STATE_TTL, json.dumps(state))
            return
    except Exception as e:
        logger.warning("contact_ask_state write failed: %s", e)
    _ask_state_memory[key] = state


def _ask_allowed(
    field: str,
    message_count: int,
    ask_state: dict
) -> bool:
    """Never re-ask a field; enforce a 1-turn cooldown between any two asks."""
    asked = ask_state.get("asked") or {}
    if field in asked:
        return False
    last_turn = ask_state.get("last_ask_turn")
    if last_turn is not None and (message_count - int(last_turn)) <= 1:
        return False
    return True


def should_ask_name(
    session_id: str,
    message_count: int,
    tenant_id: str = "default",
    lead_category: str = "cold",
    intent: str = "",
    ask_state: Optional[dict] = None,
) -> bool:
    """
    Soft name ask: only when name is unknown and either some rapport is
    built (3+ messages) or the lead is already warm/hot. Never repeats,
    respects the shared 1-turn cooldown.
    """
    if not session_id:
        return False
    if message_count < 3 and lead_category not in ("warm", "hot"):
        return False
    state = ask_state if ask_state is not None else get_contact_ask_state(
        session_id, tenant_id=tenant_id
    )
    if not _ask_allowed("name", message_count, state):
        return False
    try:
        profile = get_user_profile(
            session_id, tenant_id=tenant_id
        )
        return not profile.get("name")
    except Exception:
        return False


_EMAIL_INTENTS = ("schedule_meeting", "send_email", "send_proposal", "send_letter")
_PHONE_INTENTS = ("send_whatsapp",)


def should_ask_email(
    session_id: str,
    message_count: int,
    tenant_id: str = "default",
    lead_category: str = "cold",
    intent: str = "",
    ask_state: Optional[dict] = None,
) -> bool:
    """
    Soft email ask: only when email is unknown and the user shows real
    interest — warm/hot lead or a schedule/proposal/email intent.
    """
    if not session_id:
        return False
    if lead_category not in ("warm", "hot") and intent not in _EMAIL_INTENTS:
        return False
    state = ask_state if ask_state is not None else get_contact_ask_state(
        session_id, tenant_id=tenant_id
    )
    if not _ask_allowed("email", message_count, state):
        return False
    try:
        profile = get_user_profile(
            session_id, tenant_id=tenant_id
        )
        return not profile.get("email")
    except Exception:
        return False


def should_ask_phone(
    session_id: str,
    message_count: int,
    tenant_id: str = "default",
    lead_category: str = "cold",
    intent: str = "",
    ask_state: Optional[dict] = None,
    known_phone: str = "",
) -> bool:
    """
    Soft phone ask: only when phone is unknown and the lead is hot or the
    user wants WhatsApp.
    """
    if not session_id or known_phone:
        return False
    if lead_category != "hot" and intent not in _PHONE_INTENTS:
        return False
    state = ask_state if ask_state is not None else get_contact_ask_state(
        session_id, tenant_id=tenant_id
    )
    if not _ask_allowed("phone", message_count, state):
        return False
    return True
