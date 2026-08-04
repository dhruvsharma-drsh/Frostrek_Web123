"""Read Google accounts for LangGraph scheduling (shared DB with backend)."""
from __future__ import annotations

from typing import Any, Optional

from logger_config import logger

MAX_GOOGLE_ACCOUNTS = 5


def _default_display_name(email: str) -> str:
    if not email:
        return "Calendar owner"
    local = email.split("@")[0]
    return local.replace(".", " ").replace("_", " ").title()


def list_accounts(tenant_id: str, connected_only: bool = True) -> list[dict[str, Any]]:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        sql = """
            SELECT id, email, display_name, connected, priority
            FROM tenant_google_accounts
            WHERE tenant_id = %s
        """
        if connected_only:
            sql += " AND connected = TRUE"
        sql += " ORDER BY priority ASC, created_at ASC"
        cur.execute(sql, (tenant_id,))
        rows = cur.fetchall()
        cur.close()
        return [
            {
                "id": r[0],
                "email": r[1],
                "display_name": r[2] or _default_display_name(r[1] or ""),
                "connected": bool(r[3]),
                "priority": int(r[4] or 1),
            }
            for r in rows
        ]
    except Exception as e:
        logger.error("list_accounts failed tenant=%s err=%s", tenant_id, e)
        return []
    finally:
        if conn:
            release_connection(conn)


def get_account(tenant_id: str, account_id: str) -> Optional[dict[str, Any]]:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, email, display_name, connected, priority,
                   access_token, refresh_token, token_expiry, scope
            FROM tenant_google_accounts
            WHERE tenant_id = %s AND id = %s AND connected = TRUE
            """,
            (tenant_id, account_id),
        )
        row = cur.fetchone()
        cur.close()
        if not row:
            return None
        return {
            "id": row[0],
            "email": row[1],
            "display_name": row[2] or _default_display_name(row[1] or ""),
            "connected": bool(row[3]),
            "priority": int(row[4] or 1),
            "access_token": row[5],
            "refresh_token": row[6],
            "token_expiry": row[7],
            "scope": row[8],
        }
    finally:
        if conn:
            release_connection(conn)


def get_primary_account_id(tenant_id: str) -> Optional[str]:
    accounts = list_accounts(tenant_id, connected_only=True)
    return accounts[0]["id"] if accounts else None


def save_refreshed_tokens(account_id: str, access_token: str, refresh_token: Optional[str]) -> None:
    from db_config import get_connection, release_connection
    from services.token_crypto import encrypt_secret
    from datetime import datetime, timedelta

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE tenant_google_accounts
            SET access_token = %s,
                refresh_token = COALESCE(%s, refresh_token),
                token_expiry = %s,
                updated_at = NOW()
            WHERE id = %s
            """,
            (
                encrypt_secret(access_token),
                encrypt_secret(refresh_token) if refresh_token else None,
                (datetime.utcnow() + timedelta(hours=1)).isoformat(),
                account_id,
            ),
        )
        conn.commit()
        cur.close()
    except Exception as e:
        logger.warning("save_refreshed_tokens failed account=%s err=%s", account_id, e)
        if conn:
            conn.rollback()
    finally:
        if conn:
            release_connection(conn)
