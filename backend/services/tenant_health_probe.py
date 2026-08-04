"""Periodic no-LLM probes of all active tenant bots."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Optional

import httpx

from config import settings
from services.tenant_health import (
    classify_probe_status,
    insert_health_check,
    list_active_tenants_for_probe,
    prune_old_health_checks,
    recompute_tenant_snapshot,
)

logger = logging.getLogger(__name__)

PROBE_INTERVAL_SECONDS = 120
PROBE_TIMEOUT_SECONDS = 10.0
PROBE_CONCURRENCY = 5


def _bot_api_base_url() -> str:
    return (settings.BOT_API_URL or "http://127.0.0.1:8001").rstrip("/")


async def probe_single_tenant(tenant_id: str, client: httpx.AsyncClient) -> dict[str, Any]:
    """Call langgraph internal probe and persist + roll up the result."""
    started = time.perf_counter()
    error_class: Optional[str] = None
    error_detail: Optional[str] = None
    http_status: Optional[int] = None
    latency_ms: Optional[int] = None

    try:
        response = await client.post(
            f"{_bot_api_base_url()}/internal/tenant-probe",
            headers={"x-api-key": settings.SUPER_ADMIN_KEY},
            json={"tenant_id": tenant_id},
            timeout=PROBE_TIMEOUT_SECONDS,
        )
        http_status = response.status_code
        latency_ms = int((time.perf_counter() - started) * 1000)
        payload: dict[str, Any] = {}
        try:
            payload = response.json()
        except Exception:
            payload = {}

        if response.status_code != 200 or not payload.get("ok"):
            error_class = payload.get("error_class") or (
                "probe_unreachable" if response.status_code >= 500 else "http_5xx"
            )
            error_detail = payload.get("error_detail") or payload.get("detail") or response.text[:200]
            if payload.get("latency_ms") is not None:
                latency_ms = int(payload["latency_ms"])
        else:
            if payload.get("latency_ms") is not None:
                latency_ms = int(payload["latency_ms"])
            error_class = payload.get("error_class")
            error_detail = payload.get("error_detail")
    except httpx.TimeoutException:
        latency_ms = int((time.perf_counter() - started) * 1000)
        http_status = 504
        error_class = "timeout"
        error_detail = "tenant probe timed out"
    except Exception as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        http_status = 503
        error_class = "probe_unreachable"
        error_detail = str(exc)

    status = classify_probe_status(latency_ms, error_class)
    await asyncio.to_thread(
        insert_health_check,
        tenant_id=tenant_id,
        source="probe",
        status=status,
        latency_ms=latency_ms,
        error_class=error_class,
        error_detail=error_detail,
        http_status=http_status,
    )
    snapshot = await asyncio.to_thread(recompute_tenant_snapshot, tenant_id)
    return snapshot


async def run_probe_cycle() -> None:
    tenants = await asyncio.to_thread(list_active_tenants_for_probe)
    if not tenants:
        return

    semaphore = asyncio.Semaphore(PROBE_CONCURRENCY)

    async with httpx.AsyncClient() as client:

        async def _bounded_probe(tenant_id: str) -> None:
            async with semaphore:
                try:
                    await probe_single_tenant(tenant_id, client)
                except Exception as exc:
                    logger.warning("probe_cycle_tenant_failed tenant=%s err=%s", tenant_id, exc)

        await asyncio.gather(
            *[_bounded_probe(str(tenant["tenant_id"])) for tenant in tenants]
        )

    deleted = await asyncio.to_thread(prune_old_health_checks)
    if deleted:
        logger.info("tenant_health_pruned rows=%s", deleted)


async def monitor_tenant_bot_health() -> None:
    """Startup background loop: probe all active tenants every PROBE_INTERVAL_SECONDS."""
    await asyncio.sleep(15)
    while True:
        try:
            await run_probe_cycle()
        except Exception as exc:
            logger.error("tenant_health_probe_cycle_failed err=%s", exc)
        await asyncio.sleep(PROBE_INTERVAL_SECONDS)
