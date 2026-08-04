"""
Run all Frosty backend migrations in safe order (idempotent).
"""
from __future__ import annotations

import os
import sys
import traceback
from pathlib import Path

import psycopg2
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env")

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import db_config  # noqa: E402
from db_config import init_conversation_table  # noqa: E402
from app import _run_tenant_column_migrations  # noqa: E402


def _run_python_migrations() -> None:
    print("\n=== [1/4] db_config.init_conversation_table ===")
    init_conversation_table()
    print("OK")

    print("\n=== [2/4] app._run_tenant_column_migrations ===")
    _run_tenant_column_migrations()
    print("OK")

    print("\n=== [3/4] run_migrations.py (feature columns) ===")
    conn = db_config.get_connection()
    cur = conn.cursor()
    queries = [
        "ALTER TABLE tenant_features ADD COLUMN IF NOT EXISTS ai_insights_enabled BOOLEAN DEFAULT FALSE;",
    ]
    for q in queries:
        try:
            cur.execute(q)
            conn.commit()
            print("OK:", q)
        except psycopg2.Error as e:
            conn.rollback()
            print("SKIP:", q)
            print("     ", e)
    cur.close()
    db_config.release_connection(conn)

    print("\n=== [4/4] registration OTP columns + legacy tenant backfill ===")
    conn = db_config.get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            ALTER TABLE tenants ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT FALSE;
            ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_hash TEXT;
            ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_expires_at TIMESTAMP;
            ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_attempts INTEGER DEFAULT 0;
            ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_last_sent_at TIMESTAMP;
            """
        )
        cur.execute(
            """
            UPDATE tenants
            SET email_verified = TRUE
            WHERE email_verified IS NOT TRUE
              AND registration_otp_hash IS NULL
              AND registration_otp_last_sent_at IS NULL;
            """
        )
        conn.commit()
        print("OK: OTP columns + legacy tenant backfill")
    except Exception as e:
        conn.rollback()
        print("FAILED:", e)
        raise
    finally:
        cur.close()
        db_config.release_connection(conn)


def _split_sql_statements(sql: str) -> list[str]:
    """Split SQL script on semicolons, respecting $$ ... $$ blocks."""
    statements: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(sql)
    in_dollar = False

    while i < n:
        if not in_dollar and sql.startswith("$$", i):
            in_dollar = True
            buf.append("$$")
            i += 2
            continue
        if in_dollar and sql.startswith("$$", i):
            in_dollar = False
            buf.append("$$")
            i += 2
            continue
        if not in_dollar and sql[i] == ";":
            stmt = "".join(buf).strip()
            if stmt and not stmt.startswith("--"):
                statements.append(stmt)
            buf = []
            i += 1
            continue
        buf.append(sql[i])
        i += 1

    tail = "".join(buf).strip()
    if tail and not tail.startswith("--"):
        statements.append(tail)
    return statements


def _read_sql_file(path: Path) -> str:
    raw_bytes = path.read_bytes()
    if raw_bytes.startswith(b"\xff\xfe") or raw_bytes.startswith(b"\xfe\xff"):
        return raw_bytes.decode("utf-16")
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        return raw_bytes.decode("utf-8-sig")
    return raw_bytes.decode("utf-8")


def _run_sql_file(conn: psycopg2.extensions.connection, path: Path) -> None:
    print(f"\n--- SQL: {path.name} ---")
    raw = _read_sql_file(path)
    # Drop standalone verification/report SELECT blocks after final COMMIT when present.
    lines = raw.splitlines()
    cleaned: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("-- Verify") or stripped.startswith("-- Q"):
            break
        cleaned.append(line)
    sql = "\n".join(cleaned)

    cur = conn.cursor()
    for idx, stmt in enumerate(_split_sql_statements(sql), start=1):
        stmt = stmt.strip()
        if not stmt:
            continue
        # Skip pure comment blocks
        if all(not ln.strip() or ln.strip().startswith("--") for ln in stmt.splitlines()):
            continue
        try:
            cur.execute(stmt)
            conn.commit()
        except psycopg2.Error as e:
            conn.rollback()
            preview = " ".join(stmt.split())[:120]
            print(f"  stmt {idx} WARN: {preview}...")
            print(f"           {e.pgerror or e}")
    cur.close()
    print(f"OK: {path.name}")


def _run_sql_migrations() -> None:
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        raise RuntimeError("DATABASE_URL is not set in backend/.env")

    conn = psycopg2.connect(db_url)
    conn.autocommit = False

    combined = BACKEND_DIR / "all_sql_migrations_combined.sql"
    if combined.exists():
        _run_sql_file(conn, combined)

    sql_dir = BACKEND_DIR / "sql"
    if sql_dir.exists():
        for path in sorted(sql_dir.glob("*.sql")):
            # Combined file already includes the dated 20260319 migrations.
            if path.name.startswith("20260319_"):
                continue
            _run_sql_file(conn, path)

    conn.close()


def main() -> None:
    print("Frosty migration runner")
    print("DATABASE_URL:", db_config._mask_db_url(os.getenv("DATABASE_URL", "")))

    _run_python_migrations()
    _run_sql_migrations()

    print("\nAll migrations finished.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
