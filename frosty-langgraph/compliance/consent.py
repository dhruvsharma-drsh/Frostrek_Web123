"""User Consent Tracking — GDPR Article 7.

Tracks explicit consent for data processing activities.
Each consent record is versioned and timestamped, with
full audit trail integration.

Consent Types:
- data_processing: General data processing consent
- analytics: Usage analytics and profiling
- marketing: Marketing communications
- data_sharing: Third-party data sharing
- voice_recording: Voice input recording/storage
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from logger_config import logger


CONSENT_TYPES = {
    "data_processing",
    "analytics",
    "marketing",
    "data_sharing",
    "voice_recording",
}


def record_consent(
    session_id: str,
    consent_type: str,
    granted: bool,
    tenant_id: str = "default",
    ip_address: str = "",
    user_agent: str = "",
    consent_text: str = "",
) -> bool:
    """Record a user's consent decision.

    Parameters
    ----------
    session_id : str
        User/session identifier.
    consent_type : str
        Type of consent (must be in CONSENT_TYPES).
    granted : bool
        True if consent was granted, False if revoked.
    tenant_id : str
        Tenant scope.
    ip_address : str
        IP from which consent was given (proof of consent).
    user_agent : str
        Browser/device info (proof of consent).
    consent_text : str
        The exact text the user agreed to (version tracking).

    Returns
    -------
    bool
        True if consent was recorded successfully.
    """
    if consent_type not in CONSENT_TYPES:
        logger.warning("invalid_consent_type type=%s", consent_type)
        return False

    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection
        from compliance.audit import audit_log, AuditAction

        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            INSERT INTO user_consent (
                session_id, tenant_id, consent_type,
                granted, consent_text, ip_address, user_agent,
                created_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                session_id,
                tenant_id,
                consent_type,
                granted,
                consent_text,
                ip_address,
                user_agent,
                datetime.now(timezone.utc),
            ),
        )
        conn.commit()

        # Audit trail
        audit_log(
            action=AuditAction.CONSENT_GRANTED if granted else AuditAction.CONSENT_REVOKED,
            actor_id=session_id,
            actor_type="user",
            tenant_id=tenant_id,
            resource_type="consent",
            resource_id=consent_type,
            details={"granted": granted, "consent_text_hash": str(hash(consent_text))[:12]},
            ip_address=ip_address,
            user_agent=user_agent,
        )

        return True

    except Exception as e:
        logger.error("record_consent_failed session=%s type=%s: %s", session_id, consent_type, e)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        return False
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


def get_consent_status(
    session_id: str,
    tenant_id: str = "default",
) -> Dict[str, Any]:
    """Get current consent status for all consent types.

    Returns the most recent decision for each consent type.

    Returns
    -------
    dict
        Mapping of consent_type -> {granted, timestamp}.
    """
    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT DISTINCT ON (consent_type)
                consent_type, granted, created_at
            FROM user_consent
            WHERE session_id = %s AND tenant_id = %s
            ORDER BY consent_type, created_at DESC
            """,
            (session_id, tenant_id),
        )
        rows = cur.fetchall()

        status = {}
        for consent_type, granted, created_at in rows:
            status[consent_type] = {
                "granted": granted,
                "timestamp": created_at.isoformat() if created_at else None,
            }

        # Fill in missing consent types as not-yet-decided
        for ct in CONSENT_TYPES:
            if ct not in status:
                status[ct] = {"granted": None, "timestamp": None}

        return status

    except Exception as e:
        logger.error("get_consent_status_failed session=%s: %s", session_id, e)
        return {ct: {"granted": None, "timestamp": None} for ct in CONSENT_TYPES}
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


def check_consent(
    session_id: str,
    consent_type: str,
    tenant_id: str = "default",
) -> bool:
    """Check if a specific consent has been granted.

    Returns False if consent was never given or was revoked.
    """
    status = get_consent_status(session_id, tenant_id)
    entry = status.get(consent_type, {})
    return bool(entry.get("granted"))
