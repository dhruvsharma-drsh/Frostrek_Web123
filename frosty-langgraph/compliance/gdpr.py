"""GDPR Compliance Module — Data Subject Rights Implementation.

Implements the core GDPR data subject rights required for processing
personal data within the EU/EEA:

- Article 15: Right of Access (data export)
- Article 17: Right to Erasure ("right to be forgotten")
- Article 20: Right to Data Portability (structured export)
- Article 25: Data Protection by Design (anonymization)

All operations are atomic and audit-logged via the SOC2 audit trail.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from logger_config import logger


def export_user_data(
    session_id: str,
    tenant_id: str = "default",
    actor_id: str = "system",
    ip_address: str = "",
) -> Dict[str, Any]:
    """GDPR Article 15/20: Export all data associated with a session.

    Returns a structured JSON-serializable dict containing:
    - Conversation history
    - Session state
    - User profile
    - Conversation summary
    - Lead records

    Parameters
    ----------
    session_id : str
        The session identifier to export data for.
    tenant_id : str
        The tenant this session belongs to.
    actor_id : str
        Who requested the export (for audit trail).
    ip_address : str
        Requester's IP (for audit trail).

    Returns
    -------
    dict
        Complete data export package with metadata.
    """
    from compliance.audit import audit_log, AuditAction

    export_data: Dict[str, Any] = {
        "export_metadata": {
            "gdpr_article": "Article 15/20 — Right of Access / Data Portability",
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "session_id": session_id,
            "tenant_id": tenant_id,
            "format": "JSON",
            "schema_version": "1.0",
        },
        "conversation_history": [],
        "session_state": {},
        "user_profile": {},
        "conversation_summary": "",
        "lead_records": [],
    }

    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()

        # 1. Conversation history
        cur.execute(
            """
            SELECT role, content, user_email, created_at
            FROM conversation_memory
            WHERE session_id = %s AND tenant_id = %s
            ORDER BY id ASC
            """,
            (session_id, tenant_id),
        )
        rows = cur.fetchall()
        export_data["conversation_history"] = [
            {
                "role": r[0],
                "content": r[1],
                "user_email": r[2],
                "timestamp": r[3].isoformat() if r[3] else None,
            }
            for r in rows
        ]

        # 2. Session state
        cur.execute(
            """
            SELECT state_data, updated_at
            FROM session_state
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        state_row = cur.fetchone()
        if state_row and state_row[0]:
            export_data["session_state"] = json.loads(state_row[0])

        # 3. User profile
        cur.execute(
            """
            SELECT name, email, preferred_language, timezone, updated_at
            FROM user_profile
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        profile_row = cur.fetchone()
        if profile_row:
            export_data["user_profile"] = {
                "name": profile_row[0],
                "email": profile_row[1],
                "preferred_language": profile_row[2],
                "timezone": profile_row[3],
                "last_updated": profile_row[4].isoformat() if profile_row[4] else None,
            }

        # 4. Conversation summary
        cur.execute(
            """
            SELECT conversation_summary
            FROM session_state
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        summary_row = cur.fetchone()
        if summary_row and summary_row[0]:
            export_data["conversation_summary"] = summary_row[0]

        # 5. Lead records
        cur.execute(
            """
            SELECT name, email, phone, interest, created_at
            FROM leads
            WHERE session_id = %s AND tenant_id = %s
            ORDER BY created_at ASC
            """,
            (session_id, tenant_id),
        )
        lead_rows = cur.fetchall()
        export_data["lead_records"] = [
            {
                "name": r[0],
                "email": r[1],
                "phone": r[2],
                "interest": r[3],
                "created_at": r[4].isoformat() if r[4] else None,
            }
            for r in lead_rows
        ]

        cur.close()
        release_connection(conn)
        conn = None

        # Audit the export
        audit_log(
            action=AuditAction.DATA_EXPORT,
            actor_id=actor_id,
            actor_type="user" if actor_id != "system" else "system",
            tenant_id=tenant_id,
            resource_type="session",
            resource_id=session_id,
            details={
                "records_exported": {
                    "messages": len(export_data["conversation_history"]),
                    "leads": len(export_data["lead_records"]),
                    "has_profile": bool(export_data["user_profile"]),
                }
            },
            ip_address=ip_address,
        )

        return export_data

    except Exception as e:
        logger.error("gdpr_export_failed session=%s: %s", session_id, e)
        return {"error": str(e), "session_id": session_id}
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


def delete_user_data(
    session_id: str,
    tenant_id: str = "default",
    actor_id: str = "system",
    ip_address: str = "",
    hard_delete: bool = False,
) -> Dict[str, Any]:
    """GDPR Article 17: Right to Erasure — delete all user data.

    By default performs anonymization (soft delete) which preserves
    aggregate analytics while removing PII. Set `hard_delete=True`
    for complete removal.

    Parameters
    ----------
    session_id : str
        Session to erase.
    tenant_id : str
        Tenant scope.
    actor_id : str
        Who requested deletion.
    ip_address : str
        Requester IP for audit.
    hard_delete : bool
        If True, completely removes records. If False, anonymizes.

    Returns
    -------
    dict
        Summary of deletion operation.
    """
    from compliance.audit import audit_log, AuditAction

    result: Dict[str, Any] = {
        "session_id": session_id,
        "tenant_id": tenant_id,
        "action": "hard_delete" if hard_delete else "anonymize",
        "deleted_at": datetime.now(timezone.utc).isoformat(),
        "records_affected": {},
    }

    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()

        if hard_delete:
            # Complete removal — GDPR Article 17 strict interpretation
            tables_to_purge = [
                ("conversation_memory", "session_id = %s AND tenant_id = %s"),
                ("session_state", "session_id = %s AND tenant_id = %s"),
                ("user_profile", "session_id = %s AND tenant_id = %s"),
                ("conversation_summary", "session_id = %s AND tenant_id = %s"),
                ("leads", "session_id = %s AND tenant_id = %s"),
                ("chat_logs", "session_id = %s AND tenant_id = %s"),
            ]

            for table, where_clause in tables_to_purge:
                try:
                    cur.execute(
                        f"DELETE FROM {table} WHERE {where_clause}",
                        (session_id, tenant_id),
                    )
                    result["records_affected"][table] = cur.rowcount
                except Exception as table_err:
                    logger.warning(
                        "gdpr_delete_table_failed table=%s session=%s: %s",
                        table,
                        session_id,
                        table_err,
                    )
                    result["records_affected"][table] = f"error: {table_err}"
                    conn.rollback()
        else:
            # Anonymization — preserves aggregate data, removes PII
            try:
                cur.execute(
                    """
                    UPDATE conversation_memory
                    SET content = '[GDPR-ANONYMIZED]',
                        user_email = NULL
                    WHERE session_id = %s AND tenant_id = %s
                    """,
                    (session_id, tenant_id),
                )
                result["records_affected"]["conversation_memory"] = cur.rowcount
            except Exception:
                conn.rollback()

            try:
                cur.execute(
                    """
                    UPDATE user_profile
                    SET name = '[ANONYMIZED]',
                        email = NULL,
                        preferred_language = NULL,
                        timezone = NULL
                    WHERE session_id = %s AND tenant_id = %s
                    """,
                    (session_id, tenant_id),
                )
                result["records_affected"]["user_profile"] = cur.rowcount
            except Exception:
                conn.rollback()

            try:
                cur.execute(
                    """
                    UPDATE leads
                    SET name = '[ANONYMIZED]',
                        email = NULL,
                        phone = NULL
                    WHERE session_id = %s AND tenant_id = %s
                    """,
                    (session_id, tenant_id),
                )
                result["records_affected"]["leads"] = cur.rowcount
            except Exception:
                conn.rollback()

            try:
                cur.execute(
                    """
                    UPDATE session_state
                    SET state_data = '{}',
                        conversation_summary = NULL
                    WHERE session_id = %s AND tenant_id = %s
                    """,
                    (session_id, tenant_id),
                )
                result["records_affected"]["session_state"] = cur.rowcount
            except Exception:
                conn.rollback()

        conn.commit()

        # Drop Redis-cached copies so erased/anonymized data is not served
        # from cache for the remainder of its TTL.
        try:
            from session_store import _get_redis

            rc = _get_redis()
            if rc:
                for key in (
                    f"session_state:{session_id}",
                    f"summary:{session_id}",
                    f"history:{session_id}",
                    f"user_profile:{session_id}",
                ):
                    try:
                        rc.delete(key)
                    except Exception:
                        pass
        except Exception:
            pass

        # Audit the deletion
        audit_log(
            action=AuditAction.DATA_DELETE if hard_delete else AuditAction.DATA_ANONYMIZE,
            actor_id=actor_id,
            actor_type="user" if actor_id != "system" else "system",
            tenant_id=tenant_id,
            resource_type="session",
            resource_id=session_id,
            details=result["records_affected"],
            ip_address=ip_address,
        )

        return result

    except Exception as e:
        logger.error("gdpr_delete_failed session=%s: %s", session_id, e)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        return {"error": str(e), "session_id": session_id}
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
