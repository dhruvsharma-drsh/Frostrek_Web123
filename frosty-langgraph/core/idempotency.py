"""Idempotency Layer — CAP Theorem Consistency Enforcement.

For CP subsystems (billing, email, calendar), we must ensure that
network retries and partition recovery do not cause duplicate
operations. This module provides idempotency key tracking.

How it works:
1. Client sends a request with an idempotency key (or we generate one)
2. Before executing, we check if this key has been processed
3. If yes, return the cached result (no re-execution)
4. If no, execute and store the result with the key

Storage: Redis (fast) with PostgreSQL fallback (durable).

CAP Theorem Context:
- This module enforces CONSISTENCY for CP subsystems
- Prevents duplicate emails, double calendar bookings, double billing
"""

from __future__ import annotations

import hashlib
import json
import time
from typing import Any, Dict, Optional

from logger_config import logger


# Default idempotency window: 24 hours
IDEMPOTENCY_TTL_SECONDS = 86400


def generate_idempotency_key(
    tenant_id: str,
    session_id: str,
    action: str,
    payload_hash: str = "",
) -> str:
    """Generate a deterministic idempotency key.

    Parameters
    ----------
    tenant_id : str
        Tenant context.
    session_id : str
        Session context.
    action : str
        The action type (e.g., "send_email", "create_meeting").
    payload_hash : str
        Hash of the action payload for uniqueness.

    Returns
    -------
    str
        A deterministic idempotency key.
    """
    raw = f"{tenant_id}:{session_id}:{action}:{payload_hash}"
    return f"idem:{hashlib.sha256(raw.encode()).hexdigest()[:24]}"


def check_idempotency(key: str) -> Optional[Dict[str, Any]]:
    """Check if an idempotency key has already been processed.

    Parameters
    ----------
    key : str
        The idempotency key to check.

    Returns
    -------
    dict or None
        Cached result if key was already processed, None otherwise.
    """
    # Try Redis first (fast path)
    try:
        from nodes import get_redis_client

        rc = get_redis_client()
        if rc:
            cached = rc.get(key)
            if cached:
                logger.info("[IDEMPOTENCY] Cache hit for key=%s", key[:20])
                return json.loads(cached)
    except Exception as e:
        logger.warning("[IDEMPOTENCY] Redis check failed: %s", e)

    # Fallback: PostgreSQL
    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT result_data, created_at
            FROM idempotency_keys
            WHERE idempotency_key = %s
            AND created_at > NOW() - INTERVAL '%s seconds'
            """,
            (key, IDEMPOTENCY_TTL_SECONDS),
        )
        row = cur.fetchone()
        if row and row[0]:
            logger.info("[IDEMPOTENCY] DB hit for key=%s", key[:20])
            return json.loads(row[0])
        return None
    except Exception as e:
        # Table might not exist yet — that's OK
        logger.debug("[IDEMPOTENCY] DB check failed (may be normal): %s", e)
        return None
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


def store_idempotency(
    key: str,
    result: Dict[str, Any],
    ttl: int = IDEMPOTENCY_TTL_SECONDS,
) -> None:
    """Store the result of a processed idempotency key.

    Parameters
    ----------
    key : str
        The idempotency key.
    result : dict
        The result to cache.
    ttl : int
        Time-to-live in seconds.
    """
    result_json = json.dumps(result)

    # Store in Redis (fast, TTL-based expiry)
    try:
        from nodes import get_redis_client

        rc = get_redis_client()
        if rc:
            rc.setex(key, ttl, result_json)
            logger.info("[IDEMPOTENCY] Stored in Redis key=%s", key[:20])
    except Exception as e:
        logger.warning("[IDEMPOTENCY] Redis store failed: %s", e)

    # Store in PostgreSQL (durable, for audit trail)
    conn = None
    cur = None
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO idempotency_keys (idempotency_key, result_data, created_at)
            VALUES (%s, %s, NOW())
            ON CONFLICT (idempotency_key) DO UPDATE
            SET result_data = EXCLUDED.result_data,
                created_at = NOW()
            """,
            (key, result_json),
        )
        conn.commit()
    except Exception as e:
        logger.debug("[IDEMPOTENCY] DB store failed (may be normal): %s", e)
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


def idempotent_execute(
    key: str,
    func,
    *args,
    **kwargs,
) -> Dict[str, Any]:
    """Execute a function with idempotency guarantees.

    If the key has been processed before, returns the cached result.
    Otherwise, executes the function and caches the result.

    Parameters
    ----------
    key : str
        Idempotency key.
    func : callable
        Function to execute. Must return a dict.

    Returns
    -------
    dict
        Result of execution (new or cached).
    """
    # Check if already processed
    cached = check_idempotency(key)
    if cached is not None:
        cached["_idempotent_replay"] = True
        return cached

    # Execute the function
    result = func(*args, **kwargs)
    if not isinstance(result, dict):
        result = {"result": result}

    result["_idempotent_replay"] = False

    # Store for future deduplication
    store_idempotency(key, result)

    return result
