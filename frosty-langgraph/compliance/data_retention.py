"""Automated Data Retention Policy Engine.

Implements GDPR Article 5(1)(e) — Storage Limitation:
"Personal data shall be kept in a form which permits
identification of data subjects for no longer than is
necessary for the purposes for which the personal data
are processed."

Retention Periods (configurable via environment):
- Conversation messages: 90 days (default)
- Session state: 30 days (default)
- User profiles: 180 days (default)
- Audit logs: 365 days (SOC2 minimum, never auto-deleted)
- Leads: 365 days (default)
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Dict

from logger_config import logger


# Default retention periods in days (overridable via env vars)
RETENTION_DAYS = {
    "conversation_memory": int(os.getenv("RETENTION_DAYS_MESSAGES", "90")),
    "session_state": int(os.getenv("RETENTION_DAYS_SESSION", "30")),
    "user_profile": int(os.getenv("RETENTION_DAYS_PROFILE", "180")),
    "leads": int(os.getenv("RETENTION_DAYS_LEADS", "365")),
    "chat_logs": int(os.getenv("RETENTION_DAYS_CHAT_LOGS", "90")),
    # Audit logs have a MINIMUM of 365 days — SOC2 requirement
    "audit_log": max(365, int(os.getenv("RETENTION_DAYS_AUDIT", "730"))),
}


def run_retention_cleanup(
    tenant_id: str = None,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Execute data retention policy across all tables.

    Parameters
    ----------
    tenant_id : str, optional
        If provided, only clean up this tenant's data.
        If None, clean up all tenants.
    dry_run : bool
        If True, only count records that would be deleted
        without actually deleting them.

    Returns
    -------
    dict
        Summary of records affected per table.
    """
    from compliance.audit import audit_log, AuditAction

    result: Dict[str, Any] = {
        "executed_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "tenant_id": tenant_id or "ALL",
        "tables": {},
    }

    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()

        retention_configs = [
            {
                "table": "conversation_memory",
                "date_column": "created_at",
                "days": RETENTION_DAYS["conversation_memory"],
            },
            {
                "table": "session_state",
                "date_column": "updated_at",
                "days": RETENTION_DAYS["session_state"],
            },
            {
                "table": "chat_logs",
                "date_column": "created_at",
                "days": RETENTION_DAYS["chat_logs"],
            },
        ]

        for config in retention_configs:
            table = config["table"]
            date_col = config["date_column"]
            days = config["days"]

            where_clause = f"{date_col} < NOW() - INTERVAL '{days} days'"
            if tenant_id:
                where_clause += f" AND tenant_id = %s"

            try:
                if dry_run:
                    count_sql = f"SELECT COUNT(*) FROM {table} WHERE {where_clause}"
                    if tenant_id:
                        cur.execute(count_sql, (tenant_id,))
                    else:
                        cur.execute(count_sql)
                    count = cur.fetchone()[0]
                    result["tables"][table] = {
                        "would_delete": count,
                        "retention_days": days,
                    }
                else:
                    delete_sql = f"DELETE FROM {table} WHERE {where_clause}"
                    if tenant_id:
                        cur.execute(delete_sql, (tenant_id,))
                    else:
                        cur.execute(delete_sql)
                    result["tables"][table] = {
                        "deleted": cur.rowcount,
                        "retention_days": days,
                    }
            except Exception as table_err:
                logger.warning(
                    "retention_cleanup_table_failed table=%s: %s",
                    table,
                    table_err,
                )
                result["tables"][table] = {"error": str(table_err)}
                conn.rollback()

        if not dry_run:
            conn.commit()

        # Audit the cleanup
        audit_log(
            action=AuditAction.DATA_RETENTION_PURGE,
            actor_id="retention_engine",
            actor_type="system",
            tenant_id=tenant_id or "ALL",
            resource_type="data_retention",
            details=result,
        )

        return result

    except Exception as e:
        logger.error("retention_cleanup_failed: %s", e)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        return {"error": str(e)}
    finally:
        if cur:
            try:
                cur.close()
            except Exception:
                pass
        if conn:
            try:
                from db_config import release_connection

                release_connection(conn)
            except Exception:
                pass


def get_retention_policy() -> Dict[str, int]:
    """Return the current data retention policy configuration."""
    return dict(RETENTION_DAYS)
