"""
WhatsApp session helpers for frosty-langgraph (mirror of backend helpers).
Canonical: ``{tenant_id}--whatsapp--{normalized_phone}``
"""
from __future__ import annotations

from typing import List

from logger_config import logger


def normalize_phone(phone: str | None) -> str:
    if not phone:
        return ""
    num = "".join(ch for ch in str(phone) if ch.isdigit())
    if len(num) == 10:
        num = "91" + num
    return num


def canonical_wa_session_id(tenant_id: str, phone: str | None) -> str:
    return f"{tenant_id}--whatsapp--{normalize_phone(phone)}"


def phone_variants(phone: str | None) -> List[str]:
    raw = "".join(ch for ch in str(phone or "") if ch.isdigit())
    variants: List[str] = []
    for candidate in (raw, normalize_phone(phone)):
        if candidate and candidate not in variants:
            variants.append(candidate)
    if raw.startswith("91") and len(raw) > 10:
        short = raw[2:]
        if short and short not in variants:
            variants.append(short)
    if len(raw) == 10:
        long = "91" + raw
        if long not in variants:
            variants.append(long)
    return variants


def session_id_aliases(tenant_id: str, phone_or_session: str | None) -> List[str]:
    text = str(phone_or_session or "").strip()
    aliases: List[str] = []

    def _add(value: str) -> None:
        if value and value not in aliases:
            aliases.append(value)

    if "--whatsapp--" in text:
        _add(text)
        phone_part = text.split("--whatsapp--", 1)[-1]
        for p in phone_variants(phone_part):
            _add(p)
            _add(canonical_wa_session_id(tenant_id, p))
    else:
        for p in phone_variants(text):
            _add(p)
            _add(canonical_wa_session_id(tenant_id, p))
        _add(canonical_wa_session_id(tenant_id, text))
    return aliases


def is_bot_paused(tenant_id: str, phone_or_session: str) -> bool:
    """HUMAN mode if any alias has bot_paused=TRUE."""
    from db_config import get_connection, release_connection

    aliases = session_id_aliases(tenant_id, phone_or_session)
    if not aliases:
        return False
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT 1
            FROM session_state
            WHERE tenant_id = %s
              AND session_id IN %s
              AND COALESCE(bot_paused, FALSE) = TRUE
            LIMIT 1
            """,
            (tenant_id, tuple(aliases)),
        )
        row = cur.fetchone()
        cur.close()
        return bool(row)
    except Exception as e:
        logger.warning("is_bot_paused failed tenant=%s: %s", tenant_id, e)
        return False
    finally:
        if conn:
            release_connection(conn)
