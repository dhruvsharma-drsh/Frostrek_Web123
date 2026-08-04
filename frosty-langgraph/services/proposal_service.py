"""
Persist sent proposal documents for the dashboard Proposals section.
"""

from __future__ import annotations

import logging
from typing import Optional

from db_config import get_connection, release_connection

logger = logging.getLogger("proposal_service")


def save_proposal(
    *,
    tenant_id: str,
    recipient_email: str,
    subject: str | None = None,
    filename: str | None = None,
    docx_bytes: bytes | None = None,
    plain_preview: str | None = None,
    recipient_name: str | None = None,
    session_id: str | None = None,
    source: str = "chat",
) -> Optional[int]:
    """Insert a sent proposal row. Returns new id or None on failure."""
    email = (recipient_email or "").strip()
    if not tenant_id or not email:
        logger.warning("save_proposal skipped — missing tenant_id or email")
        return None

    name = (recipient_name or "").strip() or None
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO proposals (
                tenant_id, session_id, recipient_name, recipient_email,
                subject, filename, docx_data, plain_preview, source
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                tenant_id,
                session_id,
                name,
                email,
                (subject or "").strip() or None,
                (filename or "").strip() or None,
                memoryview(docx_bytes) if docx_bytes else None,
                (plain_preview or "")[:4000] or None,
                source or "chat",
            ),
        )
        row = cur.fetchone()
        conn.commit()
        cur.close()
        proposal_id = int(row[0]) if row else None
        logger.info(
            "proposal_saved id=%s tenant=%s email=%s session=%s",
            proposal_id,
            tenant_id,
            email,
            session_id,
        )
        return proposal_id
    except Exception as e:
        logger.error("save_proposal failed: %s", e, exc_info=True)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        return None
    finally:
        if conn:
            release_connection(conn)
