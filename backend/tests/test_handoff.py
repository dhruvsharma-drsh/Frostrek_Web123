"""Smoke tests for the human handoff MVP.

Run against a live Postgres (backend/.env or `DATABASE_URL`). These are
integration smoke tests — they need a real DB because the atomicity of
`claim_session` is a property of the Postgres row-level lock. Skip in CI
if DATABASE_URL isn't reachable.

    pytest backend/tests/test_handoff.py -v -s
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path

import pytest
from dotenv import load_dotenv

_BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(_BACKEND_DIR / ".env")
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))


TEST_TENANT_ENV = "HANDOFF_SMOKE_TENANT_ID"


def _tenant_id() -> str:
    return os.getenv(TEST_TENANT_ENV, "handoff-smoke")


def _db_available() -> bool:
    if not os.getenv("DATABASE_URL"):
        return False
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        release_connection(conn)
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not _db_available(), reason="DATABASE_URL not reachable"
)


def _ensure_tables() -> None:
    """Guarantee the migration ran locally before smoke tests hit the table."""
    from db_config import get_connection, release_connection

    conn = get_connection()
    try:
        cur = conn.cursor()
        migration = _BACKEND_DIR / "sql" / "20260723_handoff_requests.sql"
        cur.execute(migration.read_text(encoding="utf-8"))
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)


def _fresh_session_id() -> str:
    return f"{_tenant_id()}--test--{uuid.uuid4().hex[:12]}"


def _cleanup(tenant_id: str, session_id: str) -> None:
    from db_config import get_connection, release_connection

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "DELETE FROM handoff_events WHERE tenant_id = %s AND session_id = %s",
            (tenant_id, session_id),
        )
        cur.execute(
            "DELETE FROM handoff_requests WHERE tenant_id = %s AND session_id = %s",
            (tenant_id, session_id),
        )
        cur.execute(
            "DELETE FROM chat_sessions WHERE tenant_id = %s AND session_id = %s",
            (tenant_id, session_id),
        )
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)


@pytest.fixture(autouse=True)
def _tables_and_cleanup():
    _ensure_tables()
    yield


def test_handoff_enqueue_idempotent():
    from services.handoff import enqueue_handoff

    tenant = _tenant_id()
    sid = _fresh_session_id()
    key = f"key-{uuid.uuid4().hex[:8]}"

    try:
        first = asyncio.run(
            enqueue_handoff(
                tenant_id=tenant,
                session_id=sid,
                channel="web",
                trigger="user_request",
                request_key=key,
                dispatch_email=False,
            )
        )
        second = asyncio.run(
            enqueue_handoff(
                tenant_id=tenant,
                session_id=sid,
                channel="web",
                trigger="user_request",
                request_key=key,
                dispatch_email=False,
            )
        )
        assert first["id"] == second["id"], "same request_key must return same row"
        assert first.get("created") is True
        assert second.get("created") is False
    finally:
        _cleanup(tenant, sid)


def test_handoff_claim_atomic():
    from services.handoff import claim_session, enqueue_handoff

    tenant = _tenant_id()
    sid = _fresh_session_id()

    async def _run():
        row = await enqueue_handoff(
            tenant_id=tenant,
            session_id=sid,
            channel="web",
            trigger="user_request",
            dispatch_email=False,
        )
        request_id = row["id"]

        agents = [f"agent{i}@example.com" for i in range(20)]
        results = await asyncio.gather(
            *[
                claim_session(
                    request_id=request_id,
                    tenant_id=tenant,
                    agent_id=agent,
                )
                for agent in agents
            ]
        )
        return request_id, results

    try:
        request_id, results = asyncio.run(_run())
        winners = [r for r in results if r["outcome"] == "claimed"]
        losers = [r for r in results if r["outcome"] == "already_claimed"]
        assert len(winners) == 1, f"expected 1 winner, got {len(winners)}"
        assert len(losers) == 19, f"expected 19 losers, got {len(losers)}"
        assert all(r["request_id"] == request_id for r in results)
    finally:
        _cleanup(tenant, sid)


def test_handoff_expired():
    from db_config import get_connection, release_connection
    from services.handoff import claim_session, enqueue_handoff

    tenant = _tenant_id()
    sid = _fresh_session_id()

    async def _run():
        row = await enqueue_handoff(
            tenant_id=tenant,
            session_id=sid,
            channel="web",
            trigger="user_request",
            dispatch_email=False,
        )
        request_id = row["id"]

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE handoff_requests
                SET expires_at = NOW() - INTERVAL '1 minute'
                WHERE id = %s
                """,
                (request_id,),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        return await claim_session(
            request_id=request_id,
            tenant_id=tenant,
            agent_id="tester@example.com",
        )

    try:
        result = asyncio.run(_run())
        assert result["outcome"] == "expired", result
    finally:
        _cleanup(tenant, sid)


def test_handoff_release_marks_resolved():
    from db_config import get_connection, release_connection
    from services.handoff import (
        claim_session,
        enqueue_handoff,
        release_session,
    )

    tenant = _tenant_id()
    sid = _fresh_session_id()

    async def _run():
        row = await enqueue_handoff(
            tenant_id=tenant,
            session_id=sid,
            channel="web",
            trigger="user_request",
            dispatch_email=False,
        )
        await claim_session(
            request_id=row["id"],
            tenant_id=tenant,
            agent_id="agent@example.com",
        )
        await release_session(
            tenant_id=tenant,
            session_id=sid,
            agent_id="agent@example.com",
        )
        return row["id"]

    try:
        request_id = asyncio.run(_run())
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT status, resolved_at FROM handoff_requests WHERE id = %s",
                (request_id,),
            )
            status, resolved_at = cur.fetchone()
            cur.execute(
                "SELECT mode FROM chat_sessions WHERE session_id = %s AND tenant_id = %s",
                (sid, tenant),
            )
            row = cur.fetchone()
            mode = row[0] if row else None
            cur.close()
        finally:
            release_connection(conn)

        assert status == "resolved"
        assert resolved_at is not None
        assert mode == "ai"
    finally:
        _cleanup(tenant, sid)


def test_email_falls_back_to_owner_email(monkeypatch):
    """When no Google account is connected, the notifier still resolves
    a recipient by walking the tenants.owner_email fallback.
    """
    from services.email_service import _resolve_handoff_recipient
    from db_config import get_connection, release_connection

    tenant = f"handoff-fallback-{uuid.uuid4().hex[:8]}"
    fake_email = f"{uuid.uuid4().hex[:8]}@example.com"

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO tenants (
                tenant_id, owner_name, owner_email, password_hash,
                company_name, api_key, status, plan
            )
            VALUES (%s, 'Smoke Owner', %s, 'x', 'SmokeCo',
                    concat('smoke_', %s), 'active', 'starter')
            ON CONFLICT (tenant_id) DO UPDATE SET owner_email = EXCLUDED.owner_email
            """,
            (tenant, fake_email, tenant),
        )
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)

    try:
        recipient, source = _resolve_handoff_recipient(tenant)
        assert recipient == fake_email
        assert source == "tenant_owner"
    finally:
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("DELETE FROM tenants WHERE tenant_id = %s", (tenant,))
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)


def test_email_prefers_integrations_google(monkeypatch):
    """Recipient must be the primary Integrations Google account
    (tenant_google_accounts priority 1), not owner_email — exactly one inbox.
    """
    from services.email_service import _resolve_handoff_recipient
    from db_config import get_connection, release_connection

    tenant = f"handoff-integ-{uuid.uuid4().hex[:8]}"
    owner_email = f"owner-{uuid.uuid4().hex[:6]}@example.com"
    integ_email = f"integ-{uuid.uuid4().hex[:6]}@example.com"

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO tenants (
                tenant_id, owner_name, owner_email, password_hash,
                company_name, api_key, status, plan
            )
            VALUES (%s, 'Smoke Owner', %s, 'x', 'SmokeCo',
                    concat('smoke_', %s), 'active', 'starter')
            ON CONFLICT (tenant_id) DO UPDATE SET owner_email = EXCLUDED.owner_email
            """,
            (tenant, owner_email, tenant),
        )
        cur.execute(
            """
            INSERT INTO tenant_google_accounts (
                id, tenant_id, email, access_token, refresh_token,
                connected, priority, created_at, updated_at
            )
            VALUES (%s, %s, %s, 'tok', 'ref', TRUE, 1, NOW(), NOW())
            """,
            (str(uuid.uuid4()), tenant, integ_email),
        )
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)

    try:
        recipient, source = _resolve_handoff_recipient(tenant)
        assert recipient == integ_email
        assert source == "integrations_google"
    finally:
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("DELETE FROM tenant_google_accounts WHERE tenant_id = %s", (tenant,))
            cur.execute("DELETE FROM tenants WHERE tenant_id = %s", (tenant,))
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)
