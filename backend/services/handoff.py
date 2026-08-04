"""Human handoff service core (Stream A).

All business logic for the human handoff MVP lives here so
`backend/routes/admin_live.py` can stay a thin HTTP layer.

Public surface (import from `services.handoff`):

    - enqueue_handoff(...)     → idempotent create-or-return of a pending request
    - claim_session(...)       → single-transaction atomic claim + takeover
    - release_session(...)     → release + mark handoff row resolved
    - ClaimResult (TypedDict)  → outcome shape returned by claim_session

The claim path relies on a single row-level `UPDATE ... WHERE status='pending'
AND expires_at > NOW() RETURNING ...`. Postgres guarantees at most one
transaction wins that update, so we never need advisory locks or
`SELECT FOR UPDATE`. Concurrency losers get a zero-row result and are
disambiguated with a follow-up SELECT.

Side effects (Redis publish / WS notice / WhatsApp bot_paused flip) run
AFTER the DB commit in `_dispatch_claim_events`, each guarded by its own
try/except. If any of them fail the DB state remains authoritative and
the `human_mode_reconciler` cron heals the divergence.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime
from typing import Any, Literal, Optional, TypedDict

from db_config import get_connection, release_connection
from services.redis_client import get_async_redis_client, get_redis_client
from ws_manager import ws_manager

logger = logging.getLogger(__name__)


class ClaimResult(TypedDict):
    outcome: Literal[
        "claimed", "already_claimed", "expired", "cancelled", "not_found"
    ]
    request_id: str
    session_id: Optional[str]
    channel: Optional[str]
    claimed_by: Optional[str]
    claimed_at: Optional[str]


ChannelLiteral = Literal["web", "whatsapp"]


def _iso(value: Any) -> Optional[str]:
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        try:
            return value.isoformat()
        except Exception:
            return str(value)
    return str(value)


def _row_to_dict(cur: Any, row: Any) -> dict[str, Any]:
    if row is None:
        return {}
    cols = [d[0] for d in (cur.description or [])]
    out: dict[str, Any] = {}
    for idx, val in enumerate(row):
        if idx >= len(cols):
            break
        key = cols[idx]
        if hasattr(val, "isoformat"):
            out[key] = _iso(val)
        elif isinstance(val, (dict, list)):
            out[key] = val
        else:
            out[key] = val
    return out


def _admin_set_session_mode(
    cur: Any,
    *,
    session_id: str,
    tenant_id: str,
    mode: str,
    taken_over_by: Optional[str],
) -> Optional[dict[str, Any]]:
    """Update-or-insert chat_sessions.mode. Mirrors the helper in admin_live."""

    cur.execute(
        """
        UPDATE chat_sessions
        SET mode = %s,
            taken_over_by = %s,
            taken_over_at = CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            updated_at = NOW()
        WHERE session_id = %s
          AND tenant_id = %s
        RETURNING *
        """,
        (mode, taken_over_by, mode, session_id, tenant_id),
    )
    row = cur.fetchone()
    if row:
        return _row_to_dict(cur, row)

    cur.execute(
        """
        INSERT INTO chat_sessions (
            session_id, tenant_id, mode, taken_over_by, taken_over_at,
            user_email, created_at, updated_at
        )
        VALUES (
            %s, %s, %s, %s,
            CASE WHEN %s = 'human' THEN NOW() ELSE NULL END,
            (
                SELECT cm.user_email
                FROM conversation_memory cm
                WHERE cm.session_id = %s
                  AND cm.tenant_id = %s
                  AND cm.user_email IS NOT NULL
                  AND cm.user_email <> ''
                ORDER BY cm.created_at DESC
                LIMIT 1
            ),
            NOW(), NOW()
        )
        ON CONFLICT (session_id) DO UPDATE
        SET mode = EXCLUDED.mode,
            taken_over_by = EXCLUDED.taken_over_by,
            taken_over_at = EXCLUDED.taken_over_at,
            updated_at = NOW()
        WHERE chat_sessions.tenant_id = EXCLUDED.tenant_id
        RETURNING *
        """,
        (
            session_id, tenant_id, mode, taken_over_by, mode,
            session_id, tenant_id,
        ),
    )
    row = cur.fetchone()
    return _row_to_dict(cur, row) if row else None


# ── Feature flag helpers ────────────────────────────────────────────────────

FEATURE_KEY = "human_handoff"


def is_handoff_enabled(tenant_id: Optional[str] = None) -> bool:
    """Return True when this tenant has Human Handoff enabled in the dashboard.

    Source of truth: ``tenant_features`` row with ``feature='human_handoff'``.
    Missing row = off (opt-in). Manual takeover / claim endpoints stay available
    regardless — this gate only blocks bot-initiated enqueue.
    """
    if not tenant_id:
        return False

    # Short Redis cache so hot enqueue path doesn't hit Postgres every turn.
    try:
        rc = get_redis_client()
        if rc:
            cached = rc.get(f"feature:{FEATURE_KEY}:{tenant_id}")
            if cached is not None:
                val = (
                    cached.decode("utf-8")
                    if isinstance(cached, (bytes, bytearray))
                    else str(cached)
                )
                return val in {"1", "true", "True"}
    except Exception:
        pass

    enabled = False
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT is_enabled
            FROM tenant_features
            WHERE tenant_id = %s AND feature = %s
            LIMIT 1
            """,
            (tenant_id, FEATURE_KEY),
        )
        row = cur.fetchone()
        cur.close()
        enabled = bool(row[0]) if row else False
    except Exception as e:
        logger.warning("handoff_feature_lookup_failed tenant=%s: %s", tenant_id, e)
        enabled = False
    finally:
        if conn:
            release_connection(conn)

    try:
        rc = get_redis_client()
        if rc:
            rc.setex(
                f"feature:{FEATURE_KEY}:{tenant_id}",
                120,
                "1" if enabled else "0",
            )
    except Exception:
        pass

    return enabled


def invalidate_handoff_feature_cache(tenant_id: str) -> None:
    """Clear the Redis feature cache after a dashboard toggle."""
    if not tenant_id:
        return
    try:
        rc = get_redis_client()
        if rc:
            rc.delete(f"feature:{FEATURE_KEY}:{tenant_id}")
    except Exception as e:
        logger.warning(
            "handoff_feature_cache_invalidate_failed tenant=%s: %s",
            tenant_id, e,
        )


# ── Enqueue ────────────────────────────────────────────────────────────────

async def enqueue_handoff(
    *,
    tenant_id: str,
    session_id: str,
    channel: ChannelLiteral | str,
    trigger: str = "user_request",
    trigger_meta: Optional[dict[str, Any]] = None,
    request_key: Optional[str] = None,
    preview_text: Optional[str] = None,
    dispatch_email: bool = True,
) -> dict[str, Any]:
    """Idempotently create a `pending` handoff request.

    Idempotency ladder:
      1. `request_key` unique → same key returns the existing row.
      2. Otherwise, `uq_handoff_open_per_session` → an existing open row
         for the same (tenant, session) is returned without a new insert.

    Emits an SSE `handoff_request` event and (best-effort) an email to
    the tenant's connected Google Workspace address after commit.
    """
    if not tenant_id or not session_id:
        raise ValueError("tenant_id and session_id are required")

    channel = channel or "web"
    meta_json = json.dumps(trigger_meta or {})

    def _do() -> tuple[dict[str, Any], bool]:
        conn = None
        created = False
        try:
            conn = get_connection()
            cur = conn.cursor()

            if request_key:
                cur.execute(
                    """
                    SELECT id::text, status, session_id, channel,
                           claimed_by, claimed_at, expires_at, created_at
                    FROM handoff_requests
                    WHERE tenant_id = %s AND request_key = %s
                    LIMIT 1
                    """,
                    (tenant_id, request_key),
                )
                existing = cur.fetchone()
                if existing:
                    cols = [d[0] for d in cur.description]
                    row = dict(zip(cols, existing))
                    row["id"] = str(row["id"])
                    for k in ("claimed_at", "expires_at", "created_at"):
                        row[k] = _iso(row.get(k))
                    cur.close()
                    return row, False

            cur.execute(
                """
                SELECT id::text, status, session_id, channel,
                       claimed_by, claimed_at, expires_at, created_at
                FROM handoff_requests
                WHERE tenant_id = %s
                  AND session_id = %s
                  AND status IN ('pending', 'claimed')
                LIMIT 1
                """,
                (tenant_id, session_id),
            )
            open_row = cur.fetchone()
            if open_row:
                cols = [d[0] for d in cur.description]
                row = dict(zip(cols, open_row))
                row["id"] = str(row["id"])
                for k in ("claimed_at", "expires_at", "created_at"):
                    row[k] = _iso(row.get(k))
                cur.close()
                return row, False

            cur.execute(
                """
                INSERT INTO handoff_requests (
                    tenant_id, session_id, channel, trigger,
                    trigger_meta, request_key
                )
                VALUES (%s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (tenant_id, request_key)
                    WHERE request_key IS NOT NULL
                    DO UPDATE SET updated_at = NOW()
                RETURNING id::text, status, session_id, channel,
                          claimed_by, claimed_at, expires_at, created_at
                """,
                (
                    tenant_id,
                    session_id,
                    channel,
                    trigger,
                    meta_json,
                    request_key,
                ),
            )
            inserted = cur.fetchone()
            cols = [d[0] for d in cur.description]
            row = dict(zip(cols, inserted))
            row["id"] = str(row["id"])
            for k in ("claimed_at", "expires_at", "created_at"):
                row[k] = _iso(row.get(k))

            cur.execute(
                """
                INSERT INTO handoff_events (
                    tenant_id, session_id, event_type, admin_user_id, request_id
                )
                VALUES (%s, %s, 'handoff_requested', %s, %s)
                """,
                (tenant_id, session_id, "bot", row["id"]),
            )
            conn.commit()
            cur.close()
            created = True
            return row, created
        except Exception:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            if conn:
                release_connection(conn)

    row, created = await asyncio.to_thread(_do)

    # Post-commit dispatch: SSE + email. Never raise for side-effect failures.
    async def _dispatch() -> None:
        try:
            rc = get_async_redis_client()
            if rc:
                payload = {
                    "type": "handoff_request",
                    "request_id": row["id"],
                    "session_id": session_id,
                    "channel": row.get("channel") or channel,
                    "trigger": trigger,
                    "created_at": row.get("created_at")
                    or datetime.utcnow().isoformat() + "Z",
                    "expires_at": row.get("expires_at"),
                    "status": row.get("status") or "pending",
                }
                try:
                    await rc.publish(
                        f"live_events:{tenant_id}", json.dumps(payload)
                    )
                except Exception as pub_err:
                    logger.warning(
                        "handoff_sse_publish_failed tenant=%s request=%s: %s",
                        tenant_id, row["id"], pub_err,
                    )
        except Exception as e:
            logger.warning("handoff_dispatch_sse_failed: %s", e)

        if created and dispatch_email:
            try:
                from services.email_service import notify_handoff_request
                await asyncio.to_thread(
                    notify_handoff_request,
                    tenant_id=tenant_id,
                    request_id=row["id"],
                    session_id=session_id,
                    channel=row.get("channel") or channel,
                    preview_text=preview_text or "",
                )
            except Exception as e:
                logger.warning(
                    "handoff_dispatch_email_failed tenant=%s request=%s: %s",
                    tenant_id, row["id"], e,
                )

    asyncio.create_task(_dispatch())

    return {**row, "created": created}


# ── Claim (atomic) ─────────────────────────────────────────────────────────

async def claim_session(
    *,
    request_id: str,
    tenant_id: str,
    agent_id: str,
    agent_display: Optional[str] = None,
) -> ClaimResult:
    """Atomically claim a pending handoff request and flip the session to human.

    Runs in a single Postgres transaction:
      1. UPDATE handoff_requests ... WHERE status='pending' AND expires_at>NOW()
         RETURNING session_id, channel. Wins if exactly one row updated.
      2. Delegates to `_admin_set_session_mode(..., mode='human')`.
      3. Inserts a `handoff_events` audit row with the new `request_id`.
      4. Commits, then dispatches post-commit side effects.

    Never raises for concurrency losers — always returns a ClaimResult
    the frontend can branch on.
    """
    if not request_id or not tenant_id or not agent_id:
        raise ValueError("request_id, tenant_id, agent_id are required")

    def _do() -> tuple[ClaimResult, Optional[dict[str, Any]]]:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE handoff_requests
                SET status     = 'claimed',
                    claimed_by = %s,
                    claimed_at = NOW(),
                    updated_at = NOW()
                WHERE id = %s
                  AND tenant_id = %s
                  AND status = 'pending'
                  AND expires_at > NOW()
                RETURNING id::text, session_id, channel, claimed_by, claimed_at
                """,
                (agent_id, request_id, tenant_id),
            )
            claimed = cur.fetchone()

            if claimed:
                (
                    r_id,
                    session_id,
                    channel,
                    claimed_by,
                    claimed_at,
                ) = claimed

                _admin_set_session_mode(
                    cur,
                    session_id=session_id,
                    tenant_id=tenant_id,
                    mode="human",
                    taken_over_by=agent_id,
                )

                cur.execute(
                    """
                    INSERT INTO handoff_events (
                        tenant_id, session_id, event_type,
                        admin_user_id, request_id
                    )
                    VALUES (%s, %s, 'human_took_over', %s, %s)
                    """,
                    (tenant_id, session_id, agent_id, r_id),
                )
                conn.commit()
                cur.close()
                return (
                    ClaimResult(
                        outcome="claimed",
                        request_id=r_id,
                        session_id=session_id,
                        channel=channel,
                        claimed_by=claimed_by,
                        claimed_at=_iso(claimed_at),
                    ),
                    {
                        "session_id": session_id,
                        "channel": channel,
                        "agent_id": agent_id,
                    },
                )

            # No row updated → figure out why.
            cur.execute(
                """
                SELECT id::text, session_id, channel, status,
                       claimed_by, claimed_at, expires_at
                FROM handoff_requests
                WHERE id = %s AND tenant_id = %s
                LIMIT 1
                """,
                (request_id, tenant_id),
            )
            existing = cur.fetchone()
            conn.commit()
            cur.close()

            if not existing:
                return (
                    ClaimResult(
                        outcome="not_found",
                        request_id=request_id,
                        session_id=None,
                        channel=None,
                        claimed_by=None,
                        claimed_at=None,
                    ),
                    None,
                )

            (
                r_id,
                session_id,
                channel,
                status,
                claimed_by,
                claimed_at,
                expires_at,
            ) = existing

            if status == "claimed":
                outcome: Literal[
                    "claimed", "already_claimed", "expired", "cancelled", "not_found"
                ] = "already_claimed"
            elif status == "cancelled":
                outcome = "cancelled"
            elif status == "expired":
                outcome = "expired"
            elif status == "pending":
                # Only reason UPDATE didn't take is expired_at guard.
                outcome = "expired"
            elif status == "resolved":
                # Already released — treat as already_claimed to hide row.
                outcome = "already_claimed"
            else:
                outcome = "already_claimed"

            return (
                ClaimResult(
                    outcome=outcome,
                    request_id=r_id,
                    session_id=session_id,
                    channel=channel,
                    claimed_by=claimed_by,
                    claimed_at=_iso(claimed_at),
                ),
                None,
            )
        except Exception:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            if conn:
                release_connection(conn)

    result, side_effect_ctx = await asyncio.to_thread(_do)

    if result["outcome"] == "claimed" and side_effect_ctx:
        asyncio.create_task(
            _dispatch_claim_events(
                tenant_id=tenant_id,
                request_id=result["request_id"],
                session_id=side_effect_ctx["session_id"],
                channel=side_effect_ctx["channel"],
                agent_id=side_effect_ctx["agent_id"],
                agent_display=agent_display,
            )
        )

    return result


async def _dispatch_claim_events(
    *,
    tenant_id: str,
    request_id: str,
    session_id: str,
    channel: Optional[str],
    agent_id: str,
    agent_display: Optional[str],
) -> None:
    """Post-commit side effects for a successful claim.

    Each block is isolated so one failure doesn't cascade. The DB row is
    authoritative; `human_mode_reconciler` heals divergence.
    """
    try:
        rc = get_redis_client()
        if rc:
            try:
                rc.setex(
                    f"human_mode:{tenant_id}:{session_id}", 1800, "true"
                )
                rc.setex(
                    f"ht_mode:{tenant_id}:{session_id}", 3600, "human"
                )
            except Exception as e:
                logger.warning("handoff_claim_redis_failed: %s", e)
    except Exception as e:
        logger.warning("handoff_claim_redis_get_client_failed: %s", e)

    try:
        await ws_manager.send_to_user(
            session_id,
            {
                "role": "system",
                "text": "You are connected to a support agent.",
                "mode": "human",
            },
        )
    except Exception as e:
        logger.warning("handoff_claim_ws_notice_failed: %s", e)

    try:
        rc_async = get_async_redis_client()
        if rc_async:
            payload = {
                "type": "handoff_claimed",
                "request_id": request_id,
                "session_id": session_id,
                "channel": channel,
                "claimed_by": agent_id,
                "claimed_display": agent_display or agent_id,
                "timestamp": datetime.utcnow().isoformat() + "Z",
            }
            try:
                await rc_async.publish(
                    f"live_events:{tenant_id}", json.dumps(payload)
                )
            except Exception as e:
                logger.warning(
                    "handoff_claim_sse_publish_failed tenant=%s: %s",
                    tenant_id, e,
                )
    except Exception as e:
        logger.warning("handoff_claim_sse_client_failed: %s", e)

    if (channel or "").lower() == "whatsapp":
        try:
            from services.whatsapp_session import set_bot_paused_sync

            await asyncio.to_thread(
                set_bot_paused_sync, tenant_id, session_id, True
            )
        except Exception as e:
            logger.warning(
                "handoff_claim_wa_pause_failed tenant=%s session=%s: %s",
                tenant_id, session_id, e,
            )


# ── Release ────────────────────────────────────────────────────────────────

async def release_session(
    *,
    tenant_id: str,
    session_id: str,
    agent_id: str,
) -> dict[str, Any]:
    """Release a human-mode session back to the bot.

    Marks the matching open handoff_requests row `resolved` (if any),
    flips `chat_sessions.mode` back to `ai`, writes an audit row, and
    fires the post-commit side effects (Redis cleanup, WS notice, SSE).
    """
    if not tenant_id or not session_id:
        raise ValueError("tenant_id and session_id required")

    def _do() -> tuple[Optional[dict[str, Any]], Optional[str], Optional[str]]:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()

            updated = _admin_set_session_mode(
                cur,
                session_id=session_id,
                tenant_id=tenant_id,
                mode="ai",
                taken_over_by=None,
            )
            if not updated:
                conn.rollback()
                cur.close()
                return None, None, None

            cur.execute(
                """
                UPDATE handoff_requests
                SET status = 'resolved',
                    resolved_at = NOW(),
                    updated_at = NOW()
                WHERE tenant_id = %s
                  AND session_id = %s
                  AND status IN ('pending', 'claimed')
                RETURNING id::text, channel
                """,
                (tenant_id, session_id),
            )
            resolved_row = cur.fetchone()
            resolved_id = resolved_row[0] if resolved_row else None
            resolved_channel = resolved_row[1] if resolved_row else None

            cur.execute(
                """
                INSERT INTO handoff_events (
                    tenant_id, session_id, event_type,
                    admin_user_id, request_id
                )
                VALUES (%s, %s, 'bot_resumed', %s, %s)
                """,
                (tenant_id, session_id, agent_id, resolved_id),
            )
            conn.commit()
            cur.close()
            return updated, resolved_id, resolved_channel
        except Exception:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            if conn:
                release_connection(conn)

    session_row, resolved_id, resolved_channel = await asyncio.to_thread(_do)
    if not session_row:
        return {"released": False}

    async def _dispatch_release() -> None:
        try:
            rc = get_redis_client()
            if rc:
                try:
                    rc.delete(f"human_mode:{tenant_id}:{session_id}")
                    rc.setex(
                        f"ht_mode:{tenant_id}:{session_id}", 3600, "ai"
                    )
                except Exception as e:
                    logger.warning("release_redis_failed: %s", e)
        except Exception as e:
            logger.warning("release_redis_client_failed: %s", e)

        try:
            await ws_manager.send_to_user(
                session_id,
                {
                    "role": "system",
                    "text": "AI assistant is now active.",
                    "mode": "ai",
                },
            )
        except Exception as e:
            logger.warning("release_ws_notice_failed: %s", e)

        try:
            rc_async = get_async_redis_client()
            if rc_async:
                payload = {
                    "type": "handoff_resolved",
                    "request_id": resolved_id,
                    "session_id": session_id,
                    "timestamp": datetime.utcnow().isoformat() + "Z",
                }
                try:
                    await rc_async.publish(
                        f"live_events:{tenant_id}", json.dumps(payload)
                    )
                except Exception as e:
                    logger.warning("release_sse_publish_failed: %s", e)
        except Exception as e:
            logger.warning("release_sse_client_failed: %s", e)

        if resolved_channel and resolved_channel.lower() == "whatsapp":
            try:
                from services.whatsapp_session import set_bot_paused_sync
                await asyncio.to_thread(
                    set_bot_paused_sync, tenant_id, session_id, False
                )
            except Exception as e:
                logger.warning("release_wa_unpause_failed: %s", e)

    asyncio.create_task(_dispatch_release())

    return {
        "released": True,
        "request_id": resolved_id,
        "channel": resolved_channel,
        "session": session_row,
    }


# ── Cancel ─────────────────────────────────────────────────────────────────

async def cancel_request(
    *,
    request_id: str,
    tenant_id: str,
    agent_id: str,
) -> dict[str, Any]:
    """Mark a pending or claimed request as `cancelled` (agent dismissed).

    Does NOT flip chat_sessions.mode — cancelling only clears the queue.
    """
    def _do() -> dict[str, Any]:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE handoff_requests
                SET status = 'cancelled', updated_at = NOW()
                WHERE id = %s
                  AND tenant_id = %s
                  AND status IN ('pending', 'claimed')
                RETURNING id::text, session_id, status
                """,
                (request_id, tenant_id),
            )
            row = cur.fetchone()
            if not row:
                conn.rollback()
                cur.close()
                return {"cancelled": False, "request_id": request_id}

            r_id, session_id, status = row
            cur.execute(
                """
                INSERT INTO handoff_events (
                    tenant_id, session_id, event_type,
                    admin_user_id, request_id
                )
                VALUES (%s, %s, 'handoff_cancelled', %s, %s)
                """,
                (tenant_id, session_id, agent_id, r_id),
            )
            conn.commit()
            cur.close()
            return {
                "cancelled": True,
                "request_id": r_id,
                "session_id": session_id,
                "status": status,
            }
        except Exception:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            if conn:
                release_connection(conn)

    result = await asyncio.to_thread(_do)

    if result.get("cancelled"):
        try:
            rc = get_async_redis_client()
            if rc:
                payload = {
                    "type": "handoff_cancelled",
                    "request_id": result["request_id"],
                    "session_id": result.get("session_id"),
                    "timestamp": datetime.utcnow().isoformat() + "Z",
                }
                try:
                    await rc.publish(
                        f"live_events:{tenant_id}", json.dumps(payload)
                    )
                except Exception as e:
                    logger.warning("cancel_sse_publish_failed: %s", e)
        except Exception as e:
            logger.warning("cancel_sse_client_failed: %s", e)

    return result


# ── Listing ────────────────────────────────────────────────────────────────

def list_requests_sync(
    *,
    tenant_id: str,
    status: Optional[str] = "pending",
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Fetch handoff requests for a tenant (dashboard inbox)."""
    if limit <= 0 or limit > 500:
        limit = 50

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        params: list[Any] = [tenant_id]
        where = "hr.tenant_id = %s"
        if status:
            statuses = [s.strip() for s in status.split(",") if s.strip()]
            if statuses:
                where += " AND hr.status = ANY(%s)"
                params.append(statuses)

        cur.execute(
            f"""
            SELECT hr.id::text, hr.tenant_id, hr.session_id, hr.channel,
                   hr.trigger, hr.trigger_meta, hr.status,
                   hr.claimed_by, hr.claimed_at, hr.resolved_at,
                   hr.expires_at, hr.created_at,
                   up.name AS user_name,
                   up.email AS user_email,
                   (
                     SELECT cm.content
                     FROM conversation_memory cm
                     WHERE cm.session_id = hr.session_id
                       AND cm.tenant_id = hr.tenant_id
                       AND cm.role = 'user'
                     ORDER BY cm.created_at DESC
                     LIMIT 1
                   ) AS last_user_message
            FROM handoff_requests hr
            LEFT JOIN user_profile up
              ON up.session_id = hr.session_id
             AND up.tenant_id = hr.tenant_id
            WHERE {where}
            ORDER BY hr.created_at DESC
            LIMIT %s
            """,
            (*params, limit),
        )
        rows = cur.fetchall()
        cols = [d[0] for d in cur.description]
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(zip(cols, row))
            for k in ("claimed_at", "resolved_at", "expires_at", "created_at"):
                item[k] = _iso(item.get(k))
            out.append(item)
        cur.close()
        return out
    finally:
        if conn:
            release_connection(conn)


async def list_requests(
    *, tenant_id: str, status: Optional[str] = "pending", limit: int = 50
) -> list[dict[str, Any]]:
    return await asyncio.to_thread(
        list_requests_sync,
        tenant_id=tenant_id,
        status=status,
        limit=limit,
    )


# ── Sweeper crons (Stream F) ───────────────────────────────────────────────

async def run_handoff_expirer_once() -> int:
    """Mark `pending` rows past `expires_at` as expired and notify SSE.

    Runs once per cron tick. Idempotent: no-ops when nothing has expired.
    """
    def _do() -> list[tuple[str, str, str]]:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE handoff_requests
                SET status = 'expired', updated_at = NOW()
                WHERE status = 'pending' AND expires_at < NOW()
                RETURNING id::text, tenant_id, session_id
                """
            )
            rows = cur.fetchall()
            conn.commit()
            cur.close()
            return [(r[0], r[1], r[2]) for r in rows]
        except Exception:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            if conn:
                release_connection(conn)

    try:
        expired = await asyncio.to_thread(_do)
    except Exception as e:
        logger.warning("handoff_expirer_failed: %s", e)
        return 0

    if not expired:
        return 0

    rc = get_async_redis_client()
    if rc:
        for req_id, tenant_id, session_id in expired:
            try:
                payload = {
                    "type": "handoff_expired",
                    "request_id": req_id,
                    "session_id": session_id,
                    "timestamp": datetime.utcnow().isoformat() + "Z",
                }
                await rc.publish(
                    f"live_events:{tenant_id}", json.dumps(payload)
                )
            except Exception as e:
                logger.warning(
                    "handoff_expirer_publish_failed request=%s: %s",
                    req_id, e,
                )

    logger.info("handoff_expirer_swept count=%d", len(expired))
    return len(expired)


async def run_human_mode_reconciler_once() -> int:
    """Heal divergence between chat_sessions.mode and Redis flags.

    For every row where `chat_sessions.mode = 'human'` we make sure the
    corresponding `human_mode:` and `ht_mode:` Redis keys are set. When
    the DB says `ai` we remove them. Fixes the case where the DB commit
    succeeded but Redis writes failed (or Redis was flushed).
    """
    def _fetch() -> list[tuple[str, str, str]]:
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                SELECT tenant_id, session_id, mode
                FROM chat_sessions
                WHERE COALESCE(updated_at, created_at)
                        > NOW() - INTERVAL '6 hours'
                LIMIT 5000
                """
            )
            rows = cur.fetchall()
            cur.close()
            return [(r[0], r[1], str(r[2] or "ai")) for r in rows]
        finally:
            if conn:
                release_connection(conn)

    try:
        rows = await asyncio.to_thread(_fetch)
    except Exception as e:
        logger.warning("human_mode_reconciler_fetch_failed: %s", e)
        return 0

    rc = get_redis_client()
    if not rc or not rows:
        return 0

    healed = 0
    for tenant_id, session_id, mode in rows:
        try:
            hm_key = f"human_mode:{tenant_id}:{session_id}"
            ht_key = f"ht_mode:{tenant_id}:{session_id}"
            if mode == "human":
                current = None
                try:
                    current = rc.get(hm_key)
                except Exception:
                    current = None
                if current != "true":
                    try:
                        rc.setex(hm_key, 1800, "true")
                        rc.setex(ht_key, 3600, "human")
                        healed += 1
                    except Exception as e:
                        logger.warning(
                            "reconciler_setex_failed tenant=%s session=%s: %s",
                            tenant_id, session_id, e,
                        )
            else:
                try:
                    if rc.get(hm_key) is not None:
                        rc.delete(hm_key)
                        rc.setex(ht_key, 3600, "ai")
                        healed += 1
                except Exception as e:
                    logger.warning(
                        "reconciler_delete_failed tenant=%s session=%s: %s",
                        tenant_id, session_id, e,
                    )
        except Exception as e:
            logger.warning(
                "reconciler_loop_error tenant=%s session=%s: %s",
                tenant_id, session_id, e,
            )

    if healed:
        logger.info("human_mode_reconciler_healed rows=%d", healed)
    return healed


async def handoff_expirer_loop(interval_seconds: int = 60) -> None:
    """Background task: sweeps expired handoff rows on a fixed cadence."""
    await asyncio.sleep(interval_seconds)
    while True:
        try:
            await run_handoff_expirer_once()
        except Exception as e:
            logger.warning("handoff_expirer_loop_error: %s", e)
        await asyncio.sleep(interval_seconds)


async def human_mode_reconciler_loop(interval_seconds: int = 300) -> None:
    """Background task: reconciles Redis with DB every 5 minutes."""
    await asyncio.sleep(interval_seconds)
    while True:
        try:
            await run_human_mode_reconciler_once()
        except Exception as e:
            logger.warning("human_mode_reconciler_loop_error: %s", e)
        await asyncio.sleep(interval_seconds)
