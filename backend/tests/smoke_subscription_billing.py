"""Subscription billing smoke + edge-case tests (local)."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid

from dotenv import load_dotenv

load_dotenv()

TENANT = os.getenv("SMOKE_TENANT_ID", "cf5ae3a1-c73a-41f4-94fb-17d27ad73792")
BACKEND = os.getenv("SMOKE_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/")
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LANGGRAPH = os.path.abspath(os.path.join(ROOT, "..", "frosty-langgraph"))
# Prefer backend modules over langgraph when names collide.
for path in (LANGGRAPH, ROOT):
    if path in sys.path:
        sys.path.remove(path)
sys.path.insert(0, LANGGRAPH)
sys.path.insert(0, ROOT)


def ok(name: str, cond: bool, detail: str = "") -> None:
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not cond:
        raise AssertionError(name)


async def test_meter_unit():
    sys.path.insert(0, LANGGRAPH)
    from services.conversation_meter import is_billable_session, register_conversation

    ok("prewarm excluded", is_billable_session(f"{TENANT}--website--__frosty_prewarm__") is False)
    ok("real session billable", is_billable_session(f"{TENANT}--website--sess_x") is True)

    sid = f"{TENANT}--website--sess_smoke_{uuid.uuid4().hex[:8]}"
    first = await register_conversation(tenant_id=TENANT, session_id=sid, channel="website")
    ok("first register allowed", first.get("allowed") is True, str(first))
    ok("first register new", first.get("is_new") is True, str(first))

    second = await register_conversation(tenant_id=TENANT, session_id=sid, channel="website")
    ok("second register idempotent", second.get("allowed") is True and second.get("is_new") is False, str(second))

    prewarm = await register_conversation(
        tenant_id=TENANT,
        session_id=f"{TENANT}--website--__frosty_prewarm__",
        channel="website",
    )
    ok("prewarm not counted", prewarm.get("reason") == "excluded", str(prewarm))
    # Restore backend-first import order for later tests.
    if LANGGRAPH in sys.path:
        sys.path.remove(LANGGRAPH)
    sys.path.insert(0, ROOT)


async def test_credit_engine_noop():
    from credit_engine import atomic_deduct, check_credits, allocate_to_bot, add_credits

    chk = await check_credits(TENANT, "website_bot")
    ok("check_credits always allows", chk.get("allowed") is True, str(chk))

    burn = await atomic_deduct(tenant_id=TENANT, tokens_used=5000, session_id="noop")
    ok("atomic_deduct noop success", burn.get("success") is True and burn.get("credits_burned") == 0, str(burn))

    alloc = await allocate_to_bot(TENANT, "website_bot", 100)
    ok("allocate retired", alloc.get("success") is False and alloc.get("reason") == "payg_retired", str(alloc))

    topup = await add_credits(TENANT, 1000)
    ok("add_credits retired", topup.get("success") is False and topup.get("reason") == "payg_retired", str(topup))


async def test_http_catalog():
    import urllib.error
    import urllib.request

    try:
        with urllib.request.urlopen(f"{BACKEND}/billing/plans", timeout=5) as resp:
            body = resp.read().decode()
            ok("GET /billing/plans 200", resp.status == 200, body[:120])
            ok("plans include growth", "growth" in body.lower())
            ok("plans include dominance", "dominance" in body.lower())
            return
    except (TimeoutError, urllib.error.URLError, OSError) as exc:
        print(f"[SKIP] live HTTP /billing/plans — backend unreachable ({exc})")

    # DB-level catalog check (avoids TestClient/asyncpg loop conflicts)
    import psycopg2

    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    cur = conn.cursor()
    cur.execute("SELECT code FROM subscription_plans WHERE is_active = TRUE")
    codes = {r[0] for r in cur.fetchall()}
    cur.close()
    conn.close()
    ok("DB plans include growth", "growth" in codes, str(codes))
    ok("DB plans include dominance", "dominance" in codes, str(codes))

    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from routes.billing import router as legacy_billing_router
    from routes.wallet_router import router as wallet_router

    mini = FastAPI()
    mini.include_router(legacy_billing_router)
    mini.include_router(wallet_router, prefix="/api/wallet")
    client = TestClient(mini)

    gone = client.post("/api/wallet/allocate", json={"bot_id": "website_bot", "credits": 100})
    ok("wallet allocate blocked", gone.status_code in (401, 410, 422), gone.text[:160])

    legacy = client.post("/billing/buy-credits", json={})
    ok("legacy buy-credits 410", legacy.status_code == 410, str(legacy.status_code))


async def test_entitlements_db():
    from db_config import get_pool
    from billing.entitlements import get_tenant_subscription, subscription_allows_chat, has_analytics

    pool = await get_pool()
    async with pool.acquire() as conn:
        sub = await get_tenant_subscription(conn, TENANT)
        ok("tenant has subscription row", sub is not None)
        allowed, reason = subscription_allows_chat(sub)
        ok("active subscription allows chat", allowed is True, reason)
        ok("growth analytics off", has_analytics(sub) is False if sub and sub.get("plan_code") == "growth" else True, str(sub.get("plan_code") if sub else None))


async def main():
    print("=== Subscription billing smoke tests ===")
    await test_credit_engine_noop()
    await test_meter_unit()
    await test_entitlements_db()
    await test_http_catalog()
    print("=== ALL PASSED ===")


if __name__ == "__main__":
    asyncio.run(main())
