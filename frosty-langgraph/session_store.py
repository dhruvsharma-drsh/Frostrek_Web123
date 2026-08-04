from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from typing import List, Dict, Any

from db_config import get_connection, release_connection
from logger_config import logger
from services.slack_notifier import notify_new_lead
from config import settings
from datetime import datetime
import redis

_redis_client = None
def _get_redis():
    global _redis_client
    if _redis_client is None:
        try:
            _redis_client = redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            _redis_client.ping()
        except Exception:
            _redis_client = None
    return _redis_client


# Max messages fetched from DB for LLM context.
# The sliding window in nodes.py trims this to 5 for the prompt.
# All messages are still stored in DB.
_LLM_HISTORY_LIMIT = 10

def get_session_history(session_id: str, tenant_id: str = "default") -> List[dict]:
    """
    Retrieve the last messages for a session from the database,
    returned in chronological (oldest-first) order.
    """
    if not session_id:
        return []

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT role, content
            FROM (
                SELECT id, role, content
                FROM conversation_memory
                WHERE session_id = %s AND tenant_id = %s
                ORDER BY id DESC
                LIMIT %s
            ) recent
            ORDER BY id ASC
            """,
            (session_id, tenant_id, _LLM_HISTORY_LIMIT),
        )
        rows = cur.fetchall()
        return [
            {"role": r[0], "content": r[1]}
            for r in rows
        ]
    except Exception as e:
        logger.error("get_session_history failed for session %s: %s", session_id, e)
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


_save_message_executor = ThreadPoolExecutor(max_workers=5)

def _save_message_sync(
    session_id: str,
    role: str,
    content: str,
    user_email: str | None = None,
    tenant_id: str = "default",
    metadata: Dict[str, Any] | None = None,
) -> None:
    """
    Synchronous inner function to persist a single message to the DB.
    """
    if not session_id or not content:
        return

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        # Auto-fetch email from session
        # state if not explicitly passed
        if not user_email:
            try:
                state = get_session_state(
                    session_id, tenant_id=tenant_id
                )
                user_email = (
                    state.get("recipient") or
                    state.get(
                        "intent", {}
                    ).get("email_address")
                )
            except Exception:
                pass

        metadata_json = None
        if isinstance(metadata, dict) and metadata:
            try:
                metadata_json = json.dumps(metadata)
            except Exception:
                metadata_json = None

        # Backward-compatible write path:
        # use metadata column when present, fallback otherwise.
        try:
            cur.execute(
                """
                INSERT INTO conversation_memory
                (session_id, tenant_id, role, content,
                 user_email, metadata)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                """,
                (session_id, tenant_id, role,
                 content, user_email, metadata_json),
            )
        except Exception:
            conn.rollback()
            cur.execute(
                """
                INSERT INTO conversation_memory
                (session_id, tenant_id, role, content,
                 user_email)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (session_id, tenant_id, role,
                 content, user_email),
            )
        conn.commit()

    except Exception as e:
        logger.error(
            "save_message failed "
            "session=%s: %s",
            session_id, e
        )
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

    # Invalidate unsummarized history cache on new message
    rc = _get_redis()
    if rc:
        try:
            rc.delete(f"history:{session_id}")
        except Exception:
            pass
            
    mem_key = f"{tenant_id}:{session_id}"
    _history_summary_memory.pop(mem_key, None)

def save_message(
    session_id: str,
    role: str,
    content: str,
    user_email: str | None = None,
    tenant_id: str = "default",
    metadata: Dict[str, Any] | None = None,
) -> None:
    """
    Fire-and-forget wrapper for persisting a single message to the DB.
    Tags message with email if provided
    or if email exists in session state.
    ALL messages kept forever in DB.
    LLM only sees last 20 via
    get_session_history.
    """
    _save_message_executor.submit(
        _save_message_sync,
        session_id,
        role,
        content,
        user_email,
        tenant_id,
        metadata,
    )


def get_full_history(
    session_id: str,
    tenant_id: str = "default"
) -> List[dict]:
    """
    Retrieve ALL messages for a session.
    Used for audit logs and admin panel.
    Never limited.
    """
    if not session_id:
        return []

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT role, content,
                   created_at, user_email
            FROM conversation_memory
            WHERE session_id = %s AND tenant_id = %s
            ORDER BY id ASC
            """,
            (session_id, tenant_id),
        )
        rows = cur.fetchall()
        return [
            {
                "role": r[0],
                "content": r[1],
                "timestamp": str(r[2]),
                "user_email": r[3]
            }
            for r in rows
        ]
    except Exception as e:
        logger.error(
            "get_full_history failed "
            "session=%s: %s",
            session_id, e
        )
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


def get_sessions_by_email(
    email: str,
    tenant_id: str = "default"
) -> List[dict]:
    """
    Get all sessions for a given email.
    Used by admin panel.
    """
    if not email:
        return []

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                session_id,
                COUNT(*) as message_count,
                MIN(created_at) as first_seen,
                MAX(created_at) as last_seen
            FROM conversation_memory
            WHERE user_email = %s AND tenant_id = %s
            GROUP BY session_id
            ORDER BY last_seen DESC
            """,
            (email, tenant_id),
        )
        rows = cur.fetchall()
        return [
            {
                "session_id": r[0],
                "message_count": r[1],
                "first_seen": str(r[2]),
                "last_seen": str(r[3]),
                "email": email
            }
            for r in rows
        ]
    except Exception as e:
        logger.error(
            "get_sessions_by_email "
            "failed email=%s: %s",
            email, e
        )
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


def get_all_sessions_summary(tenant_id: str = "default") -> List[dict]:
    """
    Get all sessions overview.
    Used by admin panel.
    """
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                session_id,
                MAX(user_email) as user_email,
                COUNT(*) as message_count,
                MIN(created_at) as first_seen,
                MAX(created_at) as last_seen
            FROM conversation_memory
            WHERE tenant_id = %s
            GROUP BY session_id
            ORDER BY last_seen DESC
            LIMIT 500
            """,
            (tenant_id,),
        )
        rows = cur.fetchall()
        return [
            {
                "session_id": r[0],
                "email": r[1] or "Anonymous",
                "message_count": r[2],
                "first_seen": str(r[3]),
                "last_seen": str(r[4])
            }
            for r in rows
        ]
    except Exception as e:
        logger.error(
            "get_all_sessions_summary "
            "failed: %s", e
        )
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

# In-memory fallback when Redis is unavailable (60s TTL, mirrors Redis cache)
_session_state_memory: dict[str, tuple[float, dict]] = {}
_SESSION_STATE_MEM_TTL = 60

# Redis TTL for session_state. Safe to keep long: save_session_state is
# write-through on every turn, so the cache never goes stale mid-conversation.
_SESSION_STATE_REDIS_TTL = 600


def get_session_state(session_id: str, tenant_id: str = "default") -> Dict[str, Any]:
    """
    Retrieve the serialized dictionary state associated with the session.
    Uses Redis as a write-through cache (60s TTL) to avoid DB round-trips.
    """
    if not session_id:
        return {}

    # ── Redis cache check ──
    rc = _get_redis()
    cache_key = f"session_state:{session_id}"
    if rc:
        try:
            cached = rc.get(cache_key)
            if cached:
                return json.loads(cached)
        except Exception:
            pass

    mem_key = f"{tenant_id}:{session_id}"
    mem_entry = _session_state_memory.get(mem_key)
    if mem_entry:
        ts, data = mem_entry
        if time.time() - ts < _SESSION_STATE_MEM_TTL:
            return data
        _session_state_memory.pop(mem_key, None)

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT state_data
            FROM session_state
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        row = cur.fetchone()
        if row and row[0]:
            result = json.loads(row[0])
            # ── Write-through: populate cache ──
            if rc:
                try:
                    rc.setex(cache_key, _SESSION_STATE_REDIS_TTL, row[0])
                except Exception:
                    pass
            _session_state_memory[mem_key] = (time.time(), result)
            return result
        return {}
    except Exception as e:
        logger.error("get_session_state failed for session %s: %s", session_id, e)
        return {}
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def save_session_state(session_id: str, state_dict: Dict[str, Any], tenant_id: str = "default") -> None:
    """
    Persist the python dict state into the DB associated with the session.
    Write-through: also updates the Redis cache so subsequent reads are instant.
    """
    if not session_id:
        return
        
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        state_json = json.dumps(state_dict)
        cur.execute(
            """
            INSERT INTO session_state (session_id, tenant_id, state_data)
            VALUES (%s, %s, %s)
            ON CONFLICT (session_id) 
            DO UPDATE SET 
                state_data = EXCLUDED.state_data, 
                tenant_id = EXCLUDED.tenant_id,
                updated_at = CURRENT_TIMESTAMP
            """,
            (session_id, tenant_id, state_json),
        )
        conn.commit()

        # ── Write-through: update Redis cache immediately ──
        rc = _get_redis()
        if rc:
            try:
                rc.setex(f"session_state:{session_id}", _SESSION_STATE_REDIS_TTL, state_json)
            except Exception:
                pass
        _session_state_memory[f"{tenant_id}:{session_id}"] = (time.time(), state_dict)
    except Exception as e:
        logger.error("save_session_state failed for session %s: %s", session_id, e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def update_last_message_metadata(
    session_id: str,
    metadata: Dict[str, Any],
    tenant_id: str = "default",
) -> None:
    """
    Retroactively patch metadata (e.g. geo location) into the most recent
    user message for this session.  Called after the stream completes so it
    never blocks latency.
    """
    if not session_id or not metadata:
        return
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE conversation_memory
            SET metadata = %s::jsonb
            WHERE id = (
                SELECT id FROM conversation_memory
                WHERE session_id = %s AND tenant_id = %s AND role = 'user'
                ORDER BY id DESC LIMIT 1
            )
            AND (metadata IS NULL OR metadata = '{}'::jsonb)
            """,
            (json.dumps(metadata), session_id, tenant_id),
        )
        conn.commit()
    except Exception as e:
        logger.debug("update_last_message_metadata failed: %s", e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


def get_conversation_summary(session_id: str, tenant_id: str = "default") -> dict:
    """
    Retrieve the running conversation summary and the last summarized message ID.
    """
    if not session_id:
        return {"summary": "", "last_id": 0}

    rc = _get_redis()
    cache_key = f"summary:{session_id}"
    if rc:
        try:
            cached = rc.get(cache_key)
            if cached:
                return json.loads(cached)
        except Exception:
            pass

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT conversation_summary, last_summarized_msg_id
            FROM session_state
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        row = cur.fetchone()
        result = {"summary": "", "last_id": 0}
        if row:
            result = {"summary": row[0] if row[0] else "", "last_id": row[1] if row[1] else 0}
            
        if rc:
            try:
                rc.setex(cache_key, 300, json.dumps(result))
            except Exception:
                pass
        return result
    except Exception as e:
        logger.error("get_conversation_summary failed for session %s: %s", session_id, e)
        return {"summary": "", "last_id": 0}
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def update_conversation_summary(session_id: str, new_summary: str, last_id: int, tenant_id: str = "default") -> None:
    """
    Update the running conversation summary and last summarized msg ID in the database safely.
    """
    if not session_id or not new_summary:
        return
        
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE session_state
            SET conversation_summary = %s, last_summarized_msg_id = %s, updated_at = CURRENT_TIMESTAMP
            WHERE session_id = %s AND tenant_id = %s
            """,
            (new_summary, last_id, session_id, tenant_id),
        )
        conn.commit()
        
        rc = _get_redis()
        if rc:
            try:
                # Write-through: populate cache with fresh value immediately
                # so the next request hits Redis instead of Supabase
                fresh = json.dumps({"summary": new_summary, "last_id": last_id})
                rc.setex(f"summary:{session_id}", 300, fresh)
            except Exception:
                pass
    except Exception as e:
        logger.error("update_conversation_summary failed for session %s: %s", session_id, e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def get_unsummarized_history(session_id: str, last_id: int, tenant_id: str = "default") -> List[dict]:
    """
    Retrieve all messages that happened AFTER the last summarized message.
    """
    if not session_id:
        return []

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, role, content
            FROM conversation_memory
            WHERE session_id = %s AND tenant_id = %s AND id > %s
            ORDER BY id ASC
            """,
            (session_id, tenant_id, last_id),
        )
        rows = cur.fetchall()
        return [
            {"id": r[0], "role": r[1], "content": r[2]}
            for r in rows
        ]
    except Exception as e:
        logger.error("get_unsummarized_history failed for session %s: %s", session_id, e)
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

_history_summary_memory: dict[str, tuple[float, tuple]] = {}
_HISTORY_SUMMARY_MEM_TTL = 30


def get_history_and_summary_concurrent(
    session_id: str,
    tenant_id: str = "default",
) -> tuple:
    """
    Fetch BOTH the conversation summary AND the unsummarized history in a
    single DB connection.

    Returns a tuple: (summary_dict, history_list) where
      summary_dict = {"summary": str, "last_id": int}
      history_list = [{"id": int, "role": str, "content": str}, ...]

    Redis cache is checked for each piece independently so that warm-cache
    hits skip the DB entirely.  On a cold cache both queries run in one
    psycopg2 connection, halving the pool handshake overhead vs calling
    get_conversation_summary + get_unsummarized_history_concurrent separately.
    """
    if not session_id:
        return {"summary": "", "last_id": 0}, []

    mem_key = f"{tenant_id}:{session_id}"
    mem_entry = _history_summary_memory.get(mem_key)
    if mem_entry:
        ts, data = mem_entry
        if time.time() - ts < _HISTORY_SUMMARY_MEM_TTL:
            return data
        _history_summary_memory.pop(mem_key, None)

    rc = _get_redis()

    # --- Fast path: both pieces cached in Redis ---
    summary_cached = None
    history_cached = None
    if rc:
        try:
            summary_cached = rc.get(f"summary:{session_id}")
            history_cached = rc.get(f"history:{session_id}")
        except Exception:
            pass

    if summary_cached is not None and history_cached is not None:
        try:
            result = (json.loads(summary_cached), json.loads(history_cached))
            _history_summary_memory[mem_key] = (time.time(), result)
            return result
        except Exception:
            pass  # fall through to DB on parse error

    # --- DB path: acquire one connection for both queries ---
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        # Query 1: summary (only if not already cached)
        summary_result = {"summary": "", "last_id": 0}
        if summary_cached is not None:
            try:
                summary_result = json.loads(summary_cached)
            except Exception:
                pass
        else:
            cur.execute(
                """
                SELECT conversation_summary, last_summarized_msg_id
                FROM session_state
                WHERE session_id = %s AND tenant_id = %s
                """,
                (session_id, tenant_id),
            )
            row = cur.fetchone()
            if row:
                summary_result = {
                    "summary": row[0] if row[0] else "",
                    "last_id": row[1] if row[1] else 0,
                }
            if rc:
                try:
                    rc.setex(
                        f"summary:{session_id}", 300,
                        json.dumps(summary_result)
                    )
                except Exception:
                    pass

        # Query 2: unsummarized history (only if not already cached)
        history_result: List[dict] = []
        if history_cached is not None:
            try:
                history_result = json.loads(history_cached)
            except Exception:
                pass
        else:
            cur.execute(
                """
                SELECT id, role, content
                FROM conversation_memory
                WHERE session_id = %s AND tenant_id = %s
                  AND id > COALESCE((
                      SELECT last_summarized_msg_id
                      FROM session_state
                      WHERE session_id = %s AND tenant_id = %s
                  ), 0)
                ORDER BY id ASC
                """,
                (session_id, tenant_id, session_id, tenant_id),
            )
            rows = cur.fetchall()
            history_result = [
                {"id": r[0], "role": r[1], "content": r[2]}
                for r in rows
            ]
            if rc:
                try:
                    rc.setex(
                        f"history:{session_id}", 60,
                        json.dumps(history_result)
                    )
                except Exception:
                    pass

        result = (summary_result, history_result)
        _history_summary_memory[mem_key] = (time.time(), result)
        return result

    except Exception as e:
        logger.error(
            "get_history_and_summary_concurrent failed session=%s: %s",
            session_id, e,
        )
        return {"summary": "", "last_id": 0}, []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


def get_unsummarized_history_concurrent(session_id: str, tenant_id: str = "default") -> List[dict]:
    """
    Retrieve all messages that happened AFTER the last summarized message, 
    but fetches the last_id dynamically in SQL so it can be run concurrently.
    """
    if not session_id:
        return []

    rc = _get_redis()
    cache_key = f"history:{session_id}"
    if rc:
        try:
            cached = rc.get(cache_key)
            if cached:
                return json.loads(cached)
        except Exception:
            pass

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, role, content
            FROM conversation_memory
            WHERE session_id = %s AND tenant_id = %s 
            AND id > COALESCE((
                SELECT last_summarized_msg_id 
                FROM session_state 
                WHERE session_id = %s AND tenant_id = %s
            ), 0)
            ORDER BY id ASC
            """,
            (session_id, tenant_id, session_id, tenant_id),
        )
        rows = cur.fetchall()
        result = [
            {"id": r[0], "role": r[1], "content": r[2]}
            for r in rows
        ]
        
        if rc:
            try:
                rc.setex(cache_key, 60, json.dumps(result))
            except Exception:
                pass
        return result
    except Exception as e:
        logger.error("get_unsummarized_history_concurrent failed for session %s: %s", session_id, e)
        return []
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def get_user_profile(session_id: str, tenant_id: str = "default") -> dict:
    """
    Retrieve the user profile for the session.
    """
    if not session_id:
        return {}

    rc = _get_redis()
    cache_key = f"profile:{session_id}"
    if rc:
        try:
            cached = rc.get(cache_key)
            if cached:
                return json.loads(cached)
        except Exception:
            pass

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT name, email, preferred_language, timezone
            FROM user_profile
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        row = cur.fetchone()
        result = {}
        if row:
            result = {
                "name": row[0],
                "email": row[1],
                "preferred_language": row[2],
                "timezone": row[3]
            }
            
        if rc and result:
            try:
                rc.setex(cache_key, 1800, json.dumps(result))
            except Exception:
                pass
        return result
    except Exception as e:
        logger.error("get_user_profile failed for session %s: %s", session_id, e)
        return {}
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

def update_user_profile(session_id: str, profile_data: dict, tenant_id: str = "default") -> None:
    """
    Update the user profile for the session safely.
    """
    if not session_id or not profile_data:
        return
        
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        
        # Get existing to merge
        cur.execute(
            "SELECT name, email, phone, preferred_language, timezone FROM user_profile WHERE session_id = %s AND tenant_id = %s", 
            (session_id, tenant_id)
        )
        row = cur.fetchone()
        existing = {"name": None, "email": None, "phone": None, "preferred_language": None, "timezone": None}
        if row:
            existing = {"name": row[0], "email": row[1], "phone": row[2], "preferred_language": row[3], "timezone": row[4]}
        
        # Merge
        for k, v in profile_data.items():
            if v is not None:
                existing[k] = v
                
        cur.execute(
            """
            INSERT INTO user_profile (tenant_id, session_id, name, email, phone, preferred_language, timezone)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (session_id) 
            DO UPDATE SET 
                name = EXCLUDED.name,
                email = EXCLUDED.email,
                phone = EXCLUDED.phone,
                preferred_language = EXCLUDED.preferred_language,
                timezone = EXCLUDED.timezone,
                tenant_id = EXCLUDED.tenant_id,
                updated_at = CURRENT_TIMESTAMP
            """,
            (tenant_id, session_id, existing.get("name"), existing.get("email"), existing.get("phone"), existing.get("preferred_language"), existing.get("timezone")),
        )
        conn.commit()

        try:
            notify_new_lead(
                tenant_id=tenant_id,
                name=existing.get("name"),
                email=existing.get("email"),
                phone=None,
                interest=None,
                query="Profile extracted from conversation",
            )
        except Exception as _se:
            logger.warning(
                "slack lead notify: %s",
                _se
            )
            
        rc = _get_redis()
        if rc:
            try:
                rc.delete(f"profile:{session_id}")
            except Exception:
                pass
            
    except Exception as e:
        logger.error("update_user_profile failed for session %s: %s", session_id, e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)


def set_pending_action(session_id: str, tool_name: str, action_data: Dict[str, Any], tenant_id: str = "default") -> None:
    """
    Store a pending action for the session.
    Sets action_pending=True, last_tool_used, and pending_action_data.
    """
    if not session_id:
        return

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE session_state
            SET last_tool_used = %s,
                action_pending = TRUE,
                pending_action_data = %s,
                tenant_id = %s,
                updated_at = CURRENT_TIMESTAMP
            WHERE session_id = %s
            """,
            (tool_name, json.dumps(action_data), tenant_id, session_id),
        )
        conn.commit()
        logger.info("set_pending_action session=%s tool=%s", session_id, tool_name)
    except Exception as e:
        logger.error("set_pending_action failed for session %s: %s", session_id, e)
    finally:
        if cur:
            try: cur.close()
            except Exception: pass
        if conn:
            release_connection(conn)


def get_pending_action(session_id: str, tenant_id: str = "default") -> Dict[str, Any]:
    """
    Retrieve pending action data for the session.
    Returns dict with 'tool', 'pending', and 'data' keys.
    """
    if not session_id:
        return {"tool": None, "pending": False, "data": None}

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT last_tool_used, action_pending, pending_action_data
            FROM session_state
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        row = cur.fetchone()
        if row:
            data = row[2]
            if isinstance(data, str):
                data = json.loads(data)
            return {
                "tool": row[0],
                "pending": bool(row[1]) if row[1] is not None else False,
                "data": data,
            }
        return {"tool": None, "pending": False, "data": None}
    except Exception as e:
        logger.error("get_pending_action failed for session %s: %s", session_id, e)
        return {"tool": None, "pending": False, "data": None}
    finally:
        if cur:
            try: cur.close()
            except Exception: pass
        if conn:
            release_connection(conn)


def clear_pending_action(session_id: str, tenant_id: str = "default") -> None:
    """Clear the pending action for the session."""
    if not session_id:
        return

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE session_state
            SET action_pending = FALSE,
                pending_action_data = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE session_id = %s AND tenant_id = %s
            """,
            (session_id, tenant_id),
        )
        conn.commit()
        logger.info("clear_pending_action session=%s", session_id)
    except Exception as e:
        logger.error("clear_pending_action failed for session %s: %s", session_id, e)
    finally:
        if cur:
            try: cur.close()
            except Exception: pass
        if conn:
            release_connection(conn)
