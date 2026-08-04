"""SOC2-compliant immutable audit trail logger.

Every sensitive operation (data access, deletion, export, config change,
auth event) is recorded in the `audit_log` table with:
- WHO performed the action (actor_id, actor_type)
- WHAT they did (action, resource_type, resource_id)
- WHEN it happened (created_at — DB default)
- WHERE they were (ip_address, user_agent)
- WHY/HOW (details JSON — context-specific metadata)

Audit records are append-only. The table has no UPDATE/DELETE grants
in production (enforced at DB role level, documented in runbook).

SOC2 Trust Service Criteria:
- CC6.1: Logical access controls — auth events logged
- CC7.2: System monitoring — all data operations tracked
- CC8.1: Change management — config changes logged
"""

from __future__ import annotations

import json
import traceback
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, Optional

from logger_config import logger


class AuditAction(str, Enum):
    """Enumerated audit actions for SOC2 compliance."""

    # --- Authentication & Access ---
    AUTH_LOGIN = "auth.login"
    AUTH_LOGOUT = "auth.logout"
    AUTH_FAILED = "auth.failed"
    AUTH_API_KEY_USED = "auth.api_key_used"

    # --- Data Access (GDPR Article 15 — Right of Access) ---
    DATA_READ = "data.read"
    DATA_EXPORT = "data.export"

    # --- Data Modification ---
    DATA_CREATE = "data.create"
    DATA_UPDATE = "data.update"

    # --- Data Deletion (GDPR Article 17 — Right to Erasure) ---
    DATA_DELETE = "data.delete"
    DATA_ANONYMIZE = "data.anonymize"
    DATA_RETENTION_PURGE = "data.retention_purge"

    # --- Consent (GDPR Article 7) ---
    CONSENT_GRANTED = "consent.granted"
    CONSENT_REVOKED = "consent.revoked"

    # --- Configuration Changes ---
    CONFIG_UPDATE = "config.update"
    BOT_CONFIG_CHANGE = "config.bot_config"
    MODEL_CHANGE = "config.model_change"

    # --- Credit / Billing ---
    CREDIT_DEDUCT = "billing.deduct"
    CREDIT_TOPUP = "billing.topup"

    # --- Compliance Operations ---
    GDPR_REQUEST = "compliance.gdpr_request"
    DATA_BREACH_DETECTED = "compliance.breach_detected"


def audit_log(
    action: AuditAction | str,
    actor_id: str = "system",
    actor_type: str = "system",
    tenant_id: str = "system",
    resource_type: str = "",
    resource_id: str = "",
    details: Optional[Dict[str, Any]] = None,
    ip_address: str = "",
    user_agent: str = "",
    status: str = "success",
) -> None:
    """Write an immutable audit record to the database.

    This function NEVER raises exceptions — audit failures are logged
    but must not disrupt business operations (SOC2 availability).

    Parameters
    ----------
    action : AuditAction or str
        The action being audited.
    actor_id : str
        Identifier of who performed the action (user_id, api_key hash, "system").
    actor_type : str
        Type of actor: "user", "admin", "system", "api_key".
    tenant_id : str
        The tenant this action belongs to.
    resource_type : str
        What kind of resource was affected ("session", "user_profile", "bot_config", etc.).
    resource_id : str
        Specific resource identifier (session_id, user_email, etc.).
    details : dict, optional
        Additional structured context (changes made, reason, etc.).
    ip_address : str
        Client IP address for access tracking.
    user_agent : str
        Client user agent string.
    status : str
        "success", "failure", "denied".
    """
    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        action_str = action.value if isinstance(action, AuditAction) else str(action)

        # Sanitize details — remove any PII from audit metadata
        safe_details = None
        if details:
            try:
                from compliance.pii import mask_pii_in_dict

                safe_details = json.dumps(mask_pii_in_dict(details))
            except Exception:
                safe_details = json.dumps(details)

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO audit_log (
                action, actor_id, actor_type, tenant_id,
                resource_type, resource_id, details,
                ip_address, user_agent, status,
                created_at
            ) VALUES (
                %s, %s, %s, %s,
                %s, %s, %s::jsonb,
                %s, %s, %s,
                %s
            )
            """,
            (
                action_str,
                actor_id,
                actor_type,
                tenant_id,
                resource_type,
                resource_id,
                safe_details,
                ip_address,
                user_agent,
                status,
                datetime.now(timezone.utc),
            ),
        )
        conn.commit()

    except Exception as e:
        # Audit failures must NEVER break business logic
        logger.warning(
            "audit_log_write_failed action=%s tenant=%s: %s",
            action if isinstance(action, str) else getattr(action, "value", action),
            tenant_id,
            e,
        )
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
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


def get_audit_trail(
    tenant_id: str,
    limit: int = 100,
    action_filter: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> list[dict]:
    """Retrieve audit trail for a tenant (SOC2 reporting).

    Returns
    -------
    list[dict]
        Audit records in reverse chronological order.
    """
    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()

        query = """
            SELECT action, actor_id, actor_type, resource_type,
                   resource_id, details, ip_address, status, created_at
            FROM audit_log
            WHERE tenant_id = %s
        """
        params: list = [tenant_id]

        if action_filter:
            query += " AND action LIKE %s"
            params.append(f"{action_filter}%")

        if start_date:
            query += " AND created_at >= %s"
            params.append(start_date)

        if end_date:
            query += " AND created_at <= %s"
            params.append(end_date)

        query += " ORDER BY created_at DESC LIMIT %s"
        params.append(min(limit, 1000))

        cur.execute(query, tuple(params))
        rows = cur.fetchall()

        return [
            {
                "action": r[0],
                "actor_id": r[1],
                "actor_type": r[2],
                "resource_type": r[3],
                "resource_id": r[4],
                "details": json.loads(r[5]) if r[5] else None,
                "ip_address": r[6],
                "status": r[7],
                "timestamp": r[8].isoformat() if r[8] else None,
            }
            for r in rows
        ]
    except Exception as e:
        logger.error("get_audit_trail failed tenant=%s: %s", tenant_id, e)
        return []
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
