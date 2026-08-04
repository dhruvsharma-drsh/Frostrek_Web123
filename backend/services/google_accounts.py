"""Multi-Google account management (max 5 per tenant, priority ordering)."""
from __future__ import annotations

import json
import uuid
from typing import Any, Optional

from logger_config import logger

MAX_GOOGLE_ACCOUNTS = 5


def _default_display_name(email: str) -> str:
    if not email:
        return "Calendar owner"
    local = email.split("@")[0]
    return local.replace(".", " ").replace("_", " ").title()


def migrate_legacy_google_accounts() -> None:
    """Migrate single-account google_oauth_tokens + tenant_google_workspace rows."""
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM tenant_google_accounts")
        if cur.fetchone()[0] > 0:
            cur.close()
            return

        cur.execute(
            """
            SELECT tenant_id, email, access_token, refresh_token, token_expiry, scope, connected
            FROM google_oauth_tokens
            WHERE connected = TRUE AND COALESCE(email, '') <> ''
            """
        )
        token_rows = cur.fetchall()
        for tenant_id, email, access_token, refresh_token, token_expiry, scope, connected in token_rows:
            account_id = str(uuid.uuid4())
            display_name = _default_display_name(email)
            cur.execute(
                """
                INSERT INTO tenant_google_accounts (
                    id, tenant_id, email, display_name,
                    access_token, refresh_token, token_expiry, scope,
                    connected, priority, created_at, updated_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,1,NOW(),NOW())
                ON CONFLICT (tenant_id, email) DO NOTHING
                """,
                (
                    account_id,
                    tenant_id,
                    email,
                    display_name,
                    access_token,
                    refresh_token,
                    token_expiry,
                    scope,
                    bool(connected),
                ),
            )
            cur.execute(
                "SELECT id FROM tenant_google_accounts WHERE tenant_id = %s AND email = %s",
                (tenant_id, email),
            )
            acc_row = cur.fetchone()
            if not acc_row:
                continue
            account_id = acc_row[0]

            cur.execute(
                """
                SELECT booking_calendar_id, conflict_calendar_ids, synced_timezone,
                       calendar_list_json, meeting_duration_min, buffer_before_min,
                       buffer_after_min, min_notice_min, lookahead_days,
                       public_hours_enabled, public_hours_start, public_hours_end,
                       public_hours_days, last_synced_at
                FROM tenant_google_workspace
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            ws = cur.fetchone()
            if ws:
                cur.execute(
                    """
                    INSERT INTO tenant_google_workspace_account (
                        account_id, tenant_id, booking_calendar_id, conflict_calendar_ids,
                        synced_timezone, calendar_list_json, meeting_duration_min,
                        buffer_before_min, buffer_after_min, min_notice_min, lookahead_days,
                        public_hours_enabled, public_hours_start, public_hours_end,
                        public_hours_days, last_synced_at, updated_at
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,NOW())
                    ON CONFLICT (account_id) DO NOTHING
                    """,
                    (account_id, tenant_id, *ws),
                )

        conn.commit()
        cur.close()
        logger.info("migrate_legacy_google_accounts complete rows=%s", len(token_rows))
    except Exception as e:
        logger.error("migrate_legacy_google_accounts failed: %s", e)
        if conn:
            conn.rollback()
    finally:
        if conn:
            release_connection(conn)


def count_connected_accounts(tenant_id: str) -> int:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT COUNT(*) FROM tenant_google_accounts
            WHERE tenant_id = %s AND connected = TRUE
            """,
            (tenant_id,),
        )
        n = int(cur.fetchone()[0] or 0)
        cur.close()
        return n
    finally:
        if conn:
            release_connection(conn)


def list_accounts(tenant_id: str, connected_only: bool = True) -> list[dict[str, Any]]:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        sql = """
            SELECT id, email, display_name, connected, priority, token_expiry, created_at
            FROM tenant_google_accounts
            WHERE tenant_id = %s
        """
        params: list[Any] = [tenant_id]
        if connected_only:
            sql += " AND connected = TRUE"
        sql += " ORDER BY priority ASC, created_at ASC"
        cur.execute(sql, params)
        rows = cur.fetchall()
        cur.close()
        return [
            {
                "id": r[0],
                "email": r[1],
                "display_name": r[2] or _default_display_name(r[1] or ""),
                "connected": bool(r[3]),
                "priority": int(r[4] or 1),
                "token_expiry": r[5].isoformat() if r[5] and hasattr(r[5], "isoformat") else r[5],
                "created_at": r[6].isoformat() if r[6] and hasattr(r[6], "isoformat") else r[6],
            }
            for r in rows
        ]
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


def next_priority(tenant_id: str) -> int:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT COALESCE(MAX(priority), 0) + 1
            FROM tenant_google_accounts
            WHERE tenant_id = %s AND connected = TRUE
            """,
            (tenant_id,),
        )
        n = int(cur.fetchone()[0] or 1)
        cur.close()
        return min(n, MAX_GOOGLE_ACCOUNTS)
    finally:
        if conn:
            release_connection(conn)


def upsert_account_tokens(
    tenant_id: str,
    email: str,
    tokens: dict[str, Any],
    display_name: Optional[str] = None,
) -> Optional[str]:
    """Insert or update account tokens. Returns account_id or None on failure."""
    from db_config import get_connection, release_connection
    from services.google_auth import _encrypt_token

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, connected FROM tenant_google_accounts WHERE tenant_id = %s AND email = %s",
            (tenant_id, email),
        )
        existing = cur.fetchone()
        if existing:
            account_id = existing[0]
            cur.execute(
                """
                UPDATE tenant_google_accounts
                SET access_token = %s,
                    refresh_token = COALESCE(%s, refresh_token),
                    token_expiry = %s,
                    scope = %s,
                    display_name = COALESCE(%s, display_name),
                    connected = TRUE,
                    updated_at = NOW()
                WHERE id = %s
                """,
                (
                    _encrypt_token(tokens["access_token"]),
                    _encrypt_token(tokens.get("refresh_token")),
                    tokens["token_expiry"],
                    tokens.get("scope"),
                    display_name,
                    account_id,
                ),
            )
        else:
            if count_connected_accounts(tenant_id) >= MAX_GOOGLE_ACCOUNTS:
                cur.close()
                return None
            account_id = str(uuid.uuid4())
            priority = next_priority(tenant_id)
            cur.execute(
                """
                INSERT INTO tenant_google_accounts (
                    id, tenant_id, email, display_name,
                    access_token, refresh_token, token_expiry, scope,
                    connected, priority, created_at, updated_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,TRUE,%s,NOW(),NOW())
                """,
                (
                    account_id,
                    tenant_id,
                    email,
                    display_name or _default_display_name(email),
                    _encrypt_token(tokens["access_token"]),
                    _encrypt_token(tokens.get("refresh_token")),
                    tokens["token_expiry"],
                    tokens.get("scope"),
                    priority,
                ),
            )

        # Legacy mirror for older code paths
        cur.execute(
            """
            INSERT INTO google_oauth_tokens
            (tenant_id, email, access_token, refresh_token, token_expiry, scope, connected, updated_at)
            VALUES (%s,%s,%s,%s,%s,%s,TRUE,NOW())
            ON CONFLICT (tenant_id) DO UPDATE SET
                email = EXCLUDED.email,
                access_token = EXCLUDED.access_token,
                refresh_token = EXCLUDED.refresh_token,
                token_expiry = EXCLUDED.token_expiry,
                scope = EXCLUDED.scope,
                connected = TRUE,
                updated_at = NOW()
            """,
            (
                tenant_id,
                email,
                _encrypt_token(tokens["access_token"]),
                _encrypt_token(tokens.get("refresh_token")),
                tokens["token_expiry"],
                tokens.get("scope"),
            ),
        )
        conn.commit()
        cur.close()
        return account_id
    except Exception as e:
        logger.error("upsert_account_tokens failed tenant=%s email=%s err=%s", tenant_id, email, e)
        if conn:
            conn.rollback()
        return None
    finally:
        if conn:
            release_connection(conn)


def disconnect_account(tenant_id: str, account_id: str) -> bool:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE tenant_google_accounts
            SET connected = FALSE,
                access_token = NULL,
                refresh_token = NULL,
                updated_at = NOW()
            WHERE tenant_id = %s AND id = %s
            """,
            (tenant_id, account_id),
        )
        cur.execute(
            "DELETE FROM tenant_google_workspace_account WHERE account_id = %s",
            (account_id,),
        )
        # Re-pack priorities
        cur.execute(
            """
            SELECT id FROM tenant_google_accounts
            WHERE tenant_id = %s AND connected = TRUE
            ORDER BY priority ASC, created_at ASC
            """,
            (tenant_id,),
        )
        ids = [r[0] for r in cur.fetchall()]
        for idx, aid in enumerate(ids, start=1):
            cur.execute(
                "UPDATE tenant_google_accounts SET priority = %s WHERE id = %s",
                (idx, aid),
            )
        remaining = len(ids)
        if remaining == 0:
            cur.execute(
                """
                UPDATE google_oauth_tokens
                SET connected = FALSE, access_token = NULL, refresh_token = NULL, updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            cur.execute("DELETE FROM tenant_google_workspace WHERE tenant_id = %s", (tenant_id,))
        else:
            primary = get_account(tenant_id, ids[0])
            if primary:
                cur.execute(
                    """
                    UPDATE google_oauth_tokens
                    SET email = %s, connected = TRUE, updated_at = NOW()
                    WHERE tenant_id = %s
                    """,
                    (primary["email"], tenant_id),
                )
        conn.commit()
        cur.close()
        return True
    except Exception as e:
        logger.error("disconnect_account failed: %s", e)
        if conn:
            conn.rollback()
        return False
    finally:
        if conn:
            release_connection(conn)


def reorder_accounts(tenant_id: str, account_ids: list[str]) -> list[dict[str, Any]]:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        for idx, account_id in enumerate(account_ids, start=1):
            cur.execute(
                """
                UPDATE tenant_google_accounts
                SET priority = %s, updated_at = NOW()
                WHERE tenant_id = %s AND id = %s AND connected = TRUE
                """,
                (idx, tenant_id, account_id),
            )
        conn.commit()
        cur.close()
        return list_accounts(tenant_id)
    except Exception as e:
        logger.error("reorder_accounts failed: %s", e)
        if conn:
            conn.rollback()
        return list_accounts(tenant_id)
    finally:
        if conn:
            release_connection(conn)


def save_refreshed_tokens(account_id: str, access_token: str, refresh_token: Optional[str]) -> None:
    from db_config import get_connection, release_connection
    from services.google_auth import _encrypt_token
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
                _encrypt_token(access_token),
                _encrypt_token(refresh_token) if refresh_token else None,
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
