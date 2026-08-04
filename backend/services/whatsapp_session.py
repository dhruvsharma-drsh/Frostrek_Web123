"""
WhatsApp session helpers — canonical IDs, phone normalize, handoff (bot_paused).

Canonical session id: ``{tenant_id}--whatsapp--{normalized_phone}``
"""
from __future__ import annotations

from typing import Iterable, List, Optional, Sequence

from logger_config import logger


def normalize_phone(phone: str | None) -> str:
    """Digits only; Indian 10-digit mobiles get ``91`` prefix."""
    if not phone:
        return ""
    num = "".join(ch for ch in str(phone) if ch.isdigit())
    if len(num) == 10:
        num = "91" + num
    return num


def canonical_wa_session_id(tenant_id: str, phone: str | None) -> str:
    phone_n = normalize_phone(phone)
    return f"{tenant_id}--whatsapp--{phone_n}"


def phone_variants(phone: str | None) -> List[str]:
    """Phone forms that may appear in logs / session_state."""
    raw = "".join(ch for ch in str(phone or "") if ch.isdigit())
    variants: List[str] = []
    for candidate in (raw, normalize_phone(phone)):
        if candidate and candidate not in variants:
            variants.append(candidate)
    # With / without country code 91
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
    """
    All session_state keys that may hold handoff for this WhatsApp chat.
    Accepts raw phone, canonical id, or dashboard session_id (= phone).
    """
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


def is_bot_paused_sync(tenant_id: str, phone_or_session: str) -> bool:
    """True if ANY alias row has bot_paused=TRUE (HUMAN mode)."""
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
        logger.warning("is_bot_paused_sync failed tenant=%s: %s", tenant_id, e)
        return False
    finally:
        if conn:
            release_connection(conn)


def set_bot_paused_sync(tenant_id: str, phone_or_session: str, paused: bool) -> str:
    """
    Upsert bot_paused on canonical session id (+ phone-only alias for legacy).
    Returns the canonical session_id.
    No ALTER TABLE — column must exist from migrations / startup init.
    """
    from db_config import get_connection, release_connection

    phone = phone_or_session
    if "--whatsapp--" in str(phone_or_session or ""):
        phone = str(phone_or_session).split("--whatsapp--", 1)[-1]
    canonical = canonical_wa_session_id(tenant_id, phone)
    phone_n = normalize_phone(phone)
    targets = [canonical]
    if phone_n and phone_n != canonical:
        targets.append(phone_n)

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        for sid in targets:
            cur.execute(
                """
                INSERT INTO session_state (tenant_id, session_id, state_data, bot_paused, updated_at)
                VALUES (%s, %s, %s, %s, NOW())
                ON CONFLICT (session_id) DO UPDATE SET
                    tenant_id = EXCLUDED.tenant_id,
                    bot_paused = EXCLUDED.bot_paused,
                    updated_at = NOW()
                """,
                (tenant_id, sid, "{}", paused),
            )
        conn.commit()
        cur.close()
        return canonical
    except Exception as e:
        logger.error("set_bot_paused_sync failed tenant=%s: %s", tenant_id, e)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        raise
    finally:
        if conn:
            release_connection(conn)


async def set_bot_paused_async(conn, tenant_id: str, phone_or_session: str, paused: bool) -> str:
    """Asyncpg version of set_bot_paused (uses existing pool connection)."""
    phone = phone_or_session
    if "--whatsapp--" in str(phone_or_session or ""):
        phone = str(phone_or_session).split("--whatsapp--", 1)[-1]
    canonical = canonical_wa_session_id(tenant_id, phone)
    phone_n = normalize_phone(phone)
    targets = [canonical]
    if phone_n and phone_n != canonical:
        targets.append(phone_n)

    for sid in targets:
        await conn.execute(
            """
            INSERT INTO session_state (tenant_id, session_id, state_data, bot_paused, updated_at)
            VALUES ($1, $2, $3, $4, NOW())
            ON CONFLICT (session_id) DO UPDATE SET
                tenant_id = EXCLUDED.tenant_id,
                bot_paused = EXCLUDED.bot_paused,
                updated_at = NOW()
            """,
            tenant_id,
            sid,
            "{}",
            paused,
        )
    return canonical


async def is_bot_paused_async(conn, tenant_id: str, phone_or_session: str) -> bool:
    aliases = session_id_aliases(tenant_id, phone_or_session)
    if not aliases:
        return False
    row = await conn.fetchrow(
        """
        SELECT 1
        FROM session_state
        WHERE tenant_id = $1
          AND session_id = ANY($2::text[])
          AND COALESCE(bot_paused, FALSE) = TRUE
        LIMIT 1
        """,
        tenant_id,
        aliases,
    )
    return bool(row)
