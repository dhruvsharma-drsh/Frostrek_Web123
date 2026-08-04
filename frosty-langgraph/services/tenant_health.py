"""Record per-tenant chat health samples (no LLM, no secrets)."""

from __future__ import annotations

import logging
from typing import Any, Optional

logger = logging.getLogger(__name__)

SLOW_LATENCY_MS = 8000
MAX_ERROR_DETAIL_LEN = 200


def classify_http_status(http_status: int, detail: Any = None) -> Optional[str]:
    """Map an HTTP status (and optional detail) to a stable error_class."""
    if http_status == 401:
        return "auth_failed"
    if http_status == 402:
        return "credits_exhausted"
    if http_status == 403:
        detail_text = _detail_to_text(detail).lower()
        if "channel" in detail_text:
            return "channel_disabled"
        return "auth_failed"
    if http_status == 408 or http_status == 504:
        return "timeout"
    if http_status == 429:
        return "http_5xx"
    if http_status >= 500:
        detail_text = _detail_to_text(detail).lower()
        if "llm" in detail_text or "ai execution" in detail_text or "vertex" in detail_text:
            return "llm_error"
        if "redis" in detail_text:
            return "redis_error"
        if "database" in detail_text or "db " in detail_text or "asyncpg" in detail_text:
            return "db_error"
        if "config" in detail_text:
            return "config_missing"
        return "http_5xx"
    return None


def classify_check_status(latency_ms: Optional[int], error_class: Optional[str]) -> str:
    if error_class:
        return "error"
    if latency_ms is not None and latency_ms >= SLOW_LATENCY_MS:
        return "slow"
    return "ok"


def truncate_error_detail(detail: Any) -> Optional[str]:
    text = _detail_to_text(detail)
    if not text:
        return None
    if len(text) > MAX_ERROR_DETAIL_LEN:
        return text[: MAX_ERROR_DETAIL_LEN - 3] + "..."
    return text


def _detail_to_text(detail: Any) -> str:
    if detail is None:
        return ""
    if isinstance(detail, str):
        return detail
    if isinstance(detail, dict):
        for key in ("error", "message", "detail"):
            value = detail.get(key)
            if isinstance(value, str) and value:
                return value
        return str(detail)
    return str(detail)


async def record_chat_health(
    tenant_id: str,
    latency_ms: int,
    http_status: int = 200,
    error_class: Optional[str] = None,
    error_detail: Optional[str] = None,
) -> None:
    """Insert one chat health row. Safe to call from BackgroundTasks."""
    if not tenant_id or tenant_id == "default":
        return

    resolved_error_class = error_class or classify_http_status(http_status, error_detail)
    status = classify_check_status(latency_ms, resolved_error_class)
    detail = truncate_error_detail(error_detail)

    try:
        from db_config import get_pool

        pool = await get_pool()
        await pool.execute(
            """
            INSERT INTO tenant_health_checks
                (tenant_id, source, status, latency_ms, error_class, error_detail, http_status)
            VALUES
                ($1, 'chat', $2, $3, $4, $5, $6)
            """,
            tenant_id,
            status,
            int(latency_ms),
            resolved_error_class,
            detail,
            int(http_status) if http_status is not None else None,
        )
    except Exception as exc:
        logger.warning(
            "tenant_health_record_failed tenant=%s err=%s",
            tenant_id,
            exc,
        )
