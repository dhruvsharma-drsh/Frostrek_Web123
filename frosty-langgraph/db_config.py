import re
from typing import Any
import os
import asyncpg
from dotenv import load_dotenv

from config import settings
from logger_config import logger

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")
_pool = None

async def get_pool():
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            DATABASE_URL,
            min_size=int(os.getenv("DB_ASYNC_POOL_MIN", "5")),
            max_size=int(os.getenv("DB_ASYNC_POOL_MAX", "30")),
            statement_cache_size=0,
            command_timeout=30,
        )
    return _pool

def _mask_db_url(url: str) -> str:
    if not url:
        return ""
    # masks postgresql://user:password@host...
    return re.sub(r"://([^:]+):([^@]+)@", r"://\1:***@", url)

def init_conversation_table() -> None:
    """
    Create the conversation_memory table if it does not exist.
    Safe to call multiple times (idempotent).
    """
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        # ?????? Conversation / Chat Tables ???????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS conversation_memory (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                metadata JSONB DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS session_state (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                state_data TEXT NOT NULL,
                conversation_summary TEXT,
                last_tool_used TEXT,
                action_pending BOOLEAN DEFAULT FALSE,
                pending_action_data JSONB,
                last_summarized_msg_id INTEGER DEFAULT 0,
                bot_paused BOOLEAN DEFAULT FALSE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_profile (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                name TEXT,
                email TEXT,
                preferred_language TEXT,
                timezone TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS conversation_summary (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                summary TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS chat_sessions (
                session_id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
                tenant_id TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'ai',
                taken_over_by TEXT,
                taken_over_at TIMESTAMPTZ,
                channel TEXT NOT NULL DEFAULT 'website',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS chat_logs (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                user_id TEXT DEFAULT '',
                role TEXT NOT NULL,
                message TEXT NOT NULL,
                intent TEXT DEFAULT '',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS leads (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT,
                name TEXT,
                email TEXT,
                phone TEXT,
                interest TEXT,
                source TEXT DEFAULT 'chat',
                follow_up_sent BOOLEAN DEFAULT FALSE,
                channel TEXT DEFAULT 'website',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS proposals (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT,
                recipient_name TEXT,
                recipient_email TEXT NOT NULL,
                subject TEXT,
                filename TEXT,
                docx_data BYTEA,
                plain_preview TEXT,
                source TEXT DEFAULT 'chat',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? Integration Tables ???????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS google_oauth_tokens (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL UNIQUE,
                email TEXT,
                access_token TEXT,
                refresh_token TEXT,
                token_expiry TIMESTAMPTZ,
                scope TEXT,
                connected BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? WhatsApp Tables ????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_credentials (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL UNIQUE,
                whatsapp_access_token TEXT NOT NULL,
                whatsapp_phone_number_id TEXT NOT NULL,
                whatsapp_business_account_id TEXT NOT NULL,
                display_phone_number TEXT,
                is_active BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_session_bridge (
                id SERIAL PRIMARY KEY,
                website_session_id TEXT NOT NULL,
                wa_session_id TEXT NOT NULL UNIQUE,
                tenant_id TEXT NOT NULL,
                user_phone TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_log (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                from_number TEXT NOT NULL,
                to_number TEXT,
                direction TEXT NOT NULL,
                message_id TEXT,
                message_body TEXT,
                status TEXT DEFAULT 'sent',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)


        # ?????? Compliance Tables (GDPR / SOC2 / CAP) ???????????????????????????????????????????????????????????????

        # SOC2 Immutable Audit Trail ??? append-only log of all
        # sensitive operations. In production, the DB role should
        # have INSERT-only privileges (no UPDATE/DELETE).
        cur.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id BIGSERIAL PRIMARY KEY,
                action TEXT NOT NULL,
                actor_id TEXT NOT NULL DEFAULT 'system',
                actor_type TEXT NOT NULL DEFAULT 'system',
                tenant_id TEXT NOT NULL DEFAULT 'system',
                resource_type TEXT DEFAULT '',
                resource_id TEXT DEFAULT '',
                details JSONB DEFAULT NULL,
                ip_address TEXT DEFAULT '',
                user_agent TEXT DEFAULT '',
                status TEXT DEFAULT 'success',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        # Indexes for efficient SOC2 audit trail queries
        for idx_stmt in [
            "CREATE INDEX IF NOT EXISTS idx_audit_log_tenant ON audit_log(tenant_id, created_at DESC);",
            "CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log(action, created_at DESC);",
            "CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_id, created_at DESC);",
        ]:
            try:
                cur.execute(idx_stmt)
            except Exception:
                conn.rollback()
                pass

        # GDPR Article 7 ??? Consent Tracking
        # Records every consent grant/revocation with proof-of-consent
        # metadata (IP, user agent, exact consent text).
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_consent (
                id BIGSERIAL PRIMARY KEY,
                session_id TEXT NOT NULL,
                tenant_id TEXT NOT NULL DEFAULT 'default',
                consent_type TEXT NOT NULL,
                granted BOOLEAN NOT NULL,
                consent_text TEXT DEFAULT '',
                ip_address TEXT DEFAULT '',
                user_agent TEXT DEFAULT '',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        try:
            cur.execute(
                "CREATE INDEX IF NOT EXISTS idx_user_consent_session "
                "ON user_consent(session_id, tenant_id, consent_type, created_at DESC);"
            )
        except Exception:
            conn.rollback()
            pass

        # CAP Theorem ??? Idempotency Keys for CP subsystems
        # Prevents duplicate emails, double calendar bookings,
        # and double billing on network retries.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS idempotency_keys (
                idempotency_key TEXT PRIMARY KEY,
                result_data TEXT NOT NULL,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        try:
            cur.execute(
                "CREATE INDEX IF NOT EXISTS idx_idempotency_created "
                "ON idempotency_keys(created_at);"
            )
        except Exception:
            conn.rollback()
            pass

        conn.commit()

        for col_stmt in [
            "ALTER TABLE leads ADD COLUMN IF NOT EXISTS score INTEGER;",
            "ALTER TABLE leads ADD COLUMN IF NOT EXISTS category TEXT;",
            "ALTER TABLE whatsapp_log ADD COLUMN IF NOT EXISTS sender_type TEXT DEFAULT NULL;",
            "ALTER TABLE tenant_google_workspace_account ADD COLUMN IF NOT EXISTS public_hours_schedule TEXT;",
            "ALTER TABLE tenant_google_workspace ADD COLUMN IF NOT EXISTS public_hours_schedule TEXT;",
        ]:
            try:
                cur.execute(col_stmt)
            except Exception:
                conn.rollback()

        for idx_stmt in [
            "CREATE INDEX IF NOT EXISTS idx_leads_tenant_score ON leads (tenant_id, score DESC);",
            "CREATE INDEX IF NOT EXISTS idx_proposals_tenant_created ON proposals (tenant_id, created_at DESC);",
            """
                CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_direction
                ON whatsapp_log(tenant_id, from_number, direction, created_at DESC)
            """,
            "CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_id ON whatsapp_log(tenant_id, created_at DESC);",
            """
                CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_created
                ON whatsapp_log(tenant_id, from_number, created_at DESC)
            """,
            """
                CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_log_tenant_message_id
                ON whatsapp_log (tenant_id, message_id)
                WHERE message_id IS NOT NULL AND message_id <> '' AND message_id <> 'unknown'
            """,
        ]:
            try:
                cur.execute(idx_stmt)
            except Exception as e:
                logger.warning("Index creation skipped: %s", e)
                conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_workspace (
                tenant_id TEXT PRIMARY KEY,
                booking_calendar_id TEXT NOT NULL DEFAULT 'primary',
                conflict_calendar_ids TEXT NOT NULL DEFAULT '["primary"]',
                synced_timezone TEXT,
                calendar_list_json TEXT,
                meeting_duration_min INTEGER NOT NULL DEFAULT 60,
                buffer_before_min INTEGER NOT NULL DEFAULT 0,
                buffer_after_min INTEGER NOT NULL DEFAULT 0,
                min_notice_min INTEGER NOT NULL DEFAULT 120,
                lookahead_days INTEGER NOT NULL DEFAULT 30,
                public_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                public_hours_start TEXT NOT NULL DEFAULT '09:00',
                public_hours_end TEXT NOT NULL DEFAULT '17:00',
                public_hours_days TEXT NOT NULL DEFAULT '1-5',
                last_synced_at TIMESTAMPTZ,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_accounts (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                email TEXT NOT NULL,
                display_name TEXT,
                access_token TEXT,
                refresh_token TEXT,
                token_expiry TIMESTAMPTZ,
                scope TEXT,
                connected BOOLEAN NOT NULL DEFAULT TRUE,
                priority INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (tenant_id, email)
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_workspace_account (
                account_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                booking_calendar_id TEXT NOT NULL DEFAULT 'primary',
                conflict_calendar_ids TEXT NOT NULL DEFAULT '["primary"]',
                synced_timezone TEXT,
                calendar_list_json TEXT,
                meeting_duration_min INTEGER NOT NULL DEFAULT 60,
                buffer_before_min INTEGER NOT NULL DEFAULT 0,
                buffer_after_min INTEGER NOT NULL DEFAULT 0,
                min_notice_min INTEGER NOT NULL DEFAULT 120,
                lookahead_days INTEGER NOT NULL DEFAULT 30,
                public_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                public_hours_start TEXT NOT NULL DEFAULT '09:00',
                public_hours_end TEXT NOT NULL DEFAULT '17:00',
                public_hours_days TEXT NOT NULL DEFAULT '1-5',
                public_hours_schedule TEXT,
                last_synced_at TIMESTAMPTZ,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        conn.commit()
    except Exception as e:
        logger.error("Failed to initialize database tables: %s", e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

_db_pool = None
_bg_pool = None

import threading as _threading

_pool_lock = _threading.Lock()

# Pool sizing — env-tunable so production can scale without code changes.
# Supabase's pgbouncer pooler (port 6543, transaction mode) multiplexes these
# cheaply server-side, so a generous client-side max is safe.
# For 100×100: size pools for *in-flight messages per worker*, not idle sessions.
# Example: 4 uvicorn workers × DB_POOL_MAX=40 ≈ 160 client conns → pgbouncer.
_DB_POOL_MIN = int(os.getenv("DB_POOL_MIN", "5"))
_DB_POOL_MAX = int(os.getenv("DB_POOL_MAX", "40"))
_BG_POOL_MIN = int(os.getenv("DB_BG_POOL_MIN", "2"))
_BG_POOL_MAX = int(os.getenv("DB_BG_POOL_MAX", "15"))
_GETCONN_TIMEOUT_S = float(os.getenv("DB_GETCONN_TIMEOUT", "8"))
_DB_POOL_PREWARM = int(os.getenv("DB_POOL_PREWARM", "15"))

_POOL_KWARGS = dict(
    connect_timeout=10,
    keepalives=1,
    keepalives_idle=30,
    keepalives_interval=10,
    keepalives_count=5,
)


def _create_pool(min_size: int, max_size: int, label: str) -> Any:
    database_url = settings.DATABASE_URL
    if not database_url:
        logger.error("Database connection failed: Missing DATABASE_URL.")
        raise ValueError("Missing DATABASE_URL in environment configuration.")

    try:
        from psycopg2 import pool  # type: ignore
    except ImportError as e:
        logger.error("psycopg2 driver not installed.")
        raise RuntimeError("Import error: psycopg2 driver is required.") from e

    masked_url = _mask_db_url(database_url)
    try:
        # ThreadedConnectionPool: connections are checked out from many
        # threads (asyncio.to_thread helpers, background lead capture,
        # summarization) — SimpleConnectionPool is not thread-safe.
        new_pool = pool.ThreadedConnectionPool(
            min_size, max_size, database_url, **_POOL_KWARGS
        )
        if not new_pool:
            raise RuntimeError("Failed to create ThreadedConnectionPool.")
        # psycopg2 putconn CLOSES any returned connection once the idle list
        # exceeds minconn, causing constant connect/close churn (~2s per new
        # connection to a remote pooler). Raising minconn after init keeps
        # the eager-connect count low at startup but lets the pool retain
        # (and reuse) up to max_size idle connections.
        new_pool.minconn = max_size
        logger.info(
            "[DB] %s connection pool initialized (min=%d, max=%d) -> %s",
            label, min_size, max_size, masked_url,
        )
        return new_pool
    except Exception as e:
        logger.error(
            "Connection pool creation failed for %s. Exception: %s", masked_url, e
        )
        raise RuntimeError(f"Pool creation failure: {e}") from e


def _prewarm_pool(db_pool: Any, target: int, label: str) -> None:
    """
    Open `target` real connections in a background thread so bursty traffic
    hits a warm pool. psycopg2 creates connections lazily INSIDE the pool
    lock (~2s each to a remote Supabase pooler), so a cold burst otherwise
    serializes checkout for everyone.
    """
    def _warm():
        held = []
        try:
            for _ in range(target):
                try:
                    held.append(db_pool.getconn())
                except Exception:
                    break
        finally:
            for c in held:
                try:
                    db_pool.putconn(c)
                except Exception:
                    pass
            logger.info("[DB] %s pool prewarmed with %d connections", label, len(held))

    _threading.Thread(target=_warm, daemon=True, name=f"db-prewarm-{label}").start()


def _getconn_healthy(db_pool: Any, timeout_s: float = _GETCONN_TIMEOUT_S) -> Any:
    """
    Checkout with resilience:
    - Waits up to timeout_s when the pool is momentarily exhausted instead
      of failing instantly (psycopg2 raises PoolError immediately). The
      timer starts at the FIRST failure, so time spent blocked on the pool
      lock (e.g. behind slow connection creation) doesn't burn the budget.
    - Discards dead/stale connections (pgbouncer and Supabase drop idle
      sockets) and transparently checks out a fresh one.
    """
    import time as _time
    deadline = None
    while True:
        try:
            conn = db_pool.getconn()
        except Exception as e:
            if "exhausted" not in str(e).lower():
                raise
            now = _time.monotonic()
            if deadline is None:
                deadline = now + timeout_s
            elif now >= deadline:
                raise
            _time.sleep(0.05)
            continue

        if getattr(conn, "closed", 0):
            # Stale connection — drop it from the pool and try again.
            try:
                db_pool.putconn(conn, close=True)
            except Exception:
                pass
            continue
        return conn


def _release_to_pool(db_pool: Any, conn: Any, label: str) -> None:
    if db_pool is None or conn is None:
        return
    try:
        if getattr(conn, "closed", 0):
            db_pool.putconn(conn, close=True)
            return
        # Never return a connection mid-transaction: an uncommitted error
        # state would poison the next checkout and hold locks server-side.
        try:
            import psycopg2.extensions as _ext  # type: ignore
            if conn.get_transaction_status() != _ext.TRANSACTION_STATUS_IDLE:
                conn.rollback()
        except Exception:
            db_pool.putconn(conn, close=True)
            return
        db_pool.putconn(conn)
    except Exception as e:
        logger.warning("Failed to release %s connection to pool: %s", label, e)
        try:
            conn.close()
        except Exception:
            pass


def get_connection() -> Any:
    """
    Return a healthy DB connection from the main connection pool.
    Initializes the pool on the first call (thread-safe).
    """
    global _db_pool

    if _db_pool is None:
        with _pool_lock:
            if _db_pool is None:
                _db_pool = _create_pool(_DB_POOL_MIN, _DB_POOL_MAX, "Main")
                _prewarm_pool(
                    _db_pool, min(_DB_POOL_PREWARM, _DB_POOL_MAX), "Main"
                )

    try:
        return _getconn_healthy(_db_pool)
    except Exception as e:
        logger.error("Failed to get connection from pool. Exception: %s", e)
        raise RuntimeError(f"Connection pool getconn failure: {e}") from e

def release_connection(conn: Any) -> None:
    """
    Return a DB connection back to the connection pool.
    Rolls back any open transaction and drops dead connections.
    """
    _release_to_pool(_db_pool, conn, "main")

def get_bg_connection() -> Any:
    """
    Return a DB connection from the background-task pool.
    Used by summarization and other non-critical async tasks so they
    cannot starve the main request pool.
    Initializes _bg_pool lazily on first call (thread-safe).
    """
    global _bg_pool

    if _bg_pool is None:
        with _pool_lock:
            if _bg_pool is None:
                _bg_pool = _create_pool(_BG_POOL_MIN, _BG_POOL_MAX, "Background")
                _prewarm_pool(_bg_pool, min(3, _BG_POOL_MAX), "Background")

    try:
        return _getconn_healthy(_bg_pool)
    except Exception as e:
        logger.error("Failed to get bg connection from pool: %s", e)
        raise RuntimeError(f"Background pool getconn failure: {e}") from e

def release_bg_connection(conn: Any) -> None:
    """
    Return a connection back to the background-task pool.
    """
    _release_to_pool(_bg_pool, conn, "background")

async def get_db_connection() -> Any:
    """Return an asyncpg connection for async router/database operations."""
    database_url = settings.DATABASE_URL
    if not database_url:
        logger.error("Database connection failed: Missing DATABASE_URL.")
        raise ValueError("Missing DATABASE_URL in environment configuration.")

    try:
        import asyncpg  # type: ignore
    except ImportError as e:
        logger.error("asyncpg driver not installed.")
        raise RuntimeError("Import error: asyncpg driver is required.") from e

    try:
        return await asyncpg.connect(database_url, statement_cache_size=0)
    except Exception as e:
        masked_url = _mask_db_url(database_url)
        logger.error("Async DB connection failed for %s. Exception: %s", masked_url, e)
        raise RuntimeError(f"Async connection failure: {e}") from e
