"""Tenant bot health persistence and status rollup for ops monitoring."""

from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from typing import Any, Optional

from db_config import get_connection, release_connection

logger = logging.getLogger(__name__)

SLOW_LATENCY_MS = 8000
CHAT_WINDOW_MINUTES = 15
MIN_CHAT_SAMPLES_FOR_DOWN = 3
ERROR_RATE_DOWN_THRESHOLD = 0.5
RETENTION_DAYS = 7
MAX_ERROR_DETAIL_LEN = 200


def truncate_error_detail(detail: Any) -> Optional[str]:
    if detail is None:
        return None
    text = str(detail).strip()
    if not text:
        return None
    if len(text) > MAX_ERROR_DETAIL_LEN:
        return text[: MAX_ERROR_DETAIL_LEN - 3] + "..."
    return text


def classify_probe_status(latency_ms: Optional[int], error_class: Optional[str]) -> str:
    if error_class:
        return "error"
    if latency_ms is not None and latency_ms >= SLOW_LATENCY_MS:
        return "slow"
    return "ok"


def insert_health_check(
    *,
    tenant_id: str,
    source: str,
    status: str,
    latency_ms: Optional[int] = None,
    error_class: Optional[str] = None,
    error_detail: Optional[str] = None,
    http_status: Optional[int] = None,
) -> None:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO tenant_health_checks
                (tenant_id, source, status, latency_ms, error_class, error_detail, http_status)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                tenant_id,
                source,
                status,
                latency_ms,
                error_class,
                truncate_error_detail(error_detail),
                http_status,
            ),
        )
        conn.commit()
    except Exception as exc:
        if conn:
            conn.rollback()
        logger.warning("insert_health_check failed tenant=%s err=%s", tenant_id, exc)
        raise
    finally:
        if conn:
            release_connection(conn)


def _percentile_nearest_rank(sorted_values: list[int], percentile: float) -> Optional[int]:
    if not sorted_values:
        return None
    if len(sorted_values) == 1:
        return sorted_values[0]
    rank = max(1, math.ceil(percentile / 100.0 * len(sorted_values)))
    return sorted_values[min(rank - 1, len(sorted_values) - 1)]


def _most_common_error_class(rows: list[dict[str, Any]]) -> Optional[str]:
    counts: dict[str, int] = {}
    for row in rows:
        error_class = row.get("error_class")
        if not error_class:
            continue
        counts[error_class] = counts.get(error_class, 0) + 1
    if not counts:
        return None
    return max(counts.items(), key=lambda item: item[1])[0]


def compute_overall_status(
    latest_probe: Optional[dict[str, Any]],
    recent_chat_rows: list[dict[str, Any]],
) -> tuple[str, Optional[str], Optional[int], Optional[float]]:
    """Return (overall_status, primary_reason, p95_latency_ms, error_rate)."""
    chat_latencies = sorted(
        int(row["latency_ms"])
        for row in recent_chat_rows
        if row.get("latency_ms") is not None and row.get("status") in ("ok", "slow", "error")
    )
    p95 = _percentile_nearest_rank(chat_latencies, 95)

    error_count = sum(1 for row in recent_chat_rows if row.get("status") == "error")
    sample_count = len(recent_chat_rows)
    error_rate = (error_count / sample_count) if sample_count else None

    if latest_probe and latest_probe.get("status") == "error":
        return (
            "down",
            latest_probe.get("error_class") or "probe_unreachable",
            p95,
            error_rate,
        )

    if (
        sample_count >= MIN_CHAT_SAMPLES_FOR_DOWN
        and error_rate is not None
        and error_rate >= ERROR_RATE_DOWN_THRESHOLD
    ):
        reason = _most_common_error_class(
            [row for row in recent_chat_rows if row.get("status") == "error"]
        ) or "http_5xx"
        return "down", reason, p95, error_rate

    if p95 is not None and p95 >= SLOW_LATENCY_MS:
        return "slow", "slow_response", p95, error_rate

    if latest_probe and latest_probe.get("status") == "slow":
        return "slow", "slow_response", p95, error_rate

    if latest_probe and latest_probe.get("status") == "ok":
        return "up", None, p95, error_rate

    if sample_count > 0 and error_count == 0:
        return "up", None, p95, error_rate

    if sample_count == 0 and not latest_probe:
        return "unknown", None, p95, error_rate

    return "up", None, p95, error_rate


def recompute_tenant_snapshot(tenant_id: str) -> dict[str, Any]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT source, status, latency_ms, error_class, error_detail, http_status, created_at
            FROM tenant_health_checks
            WHERE tenant_id = %s
              AND created_at >= NOW() - (%s || ' minutes')::interval
            ORDER BY created_at DESC
            """,
            (tenant_id, str(CHAT_WINDOW_MINUTES)),
        )
        columns = [desc[0] for desc in cur.description]
        window_rows = [dict(zip(columns, row)) for row in cur.fetchall()]

        cur.execute(
            """
            SELECT source, status, latency_ms, error_class, error_detail, http_status, created_at
            FROM tenant_health_checks
            WHERE tenant_id = %s AND source = 'probe'
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (tenant_id,),
        )
        probe_row = cur.fetchone()
        latest_probe = None
        if probe_row:
            latest_probe = dict(zip([desc[0] for desc in cur.description], probe_row))

        recent_chat_rows = [row for row in window_rows if row.get("source") == "chat"]
        overall_status, primary_reason, p95, error_rate = compute_overall_status(
            latest_probe, recent_chat_rows
        )

        cur.execute(
            """
            SELECT MAX(created_at) FILTER (WHERE status IN ('ok', 'slow')) AS last_ok_at,
                   MAX(created_at) FILTER (WHERE status = 'error') AS last_error_at
            FROM tenant_health_checks
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )
        last_times = cur.fetchone()
        last_ok_at = last_times[0] if last_times else None
        last_error_at = last_times[1] if last_times else None

        cur.execute(
            """
            INSERT INTO tenant_health_snapshots
                (tenant_id, overall_status, primary_reason, p95_latency_ms, error_rate,
                 last_ok_at, last_error_at, updated_at)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s, NOW())
            ON CONFLICT (tenant_id) DO UPDATE SET
                overall_status = EXCLUDED.overall_status,
                primary_reason = EXCLUDED.primary_reason,
                p95_latency_ms = EXCLUDED.p95_latency_ms,
                error_rate = EXCLUDED.error_rate,
                last_ok_at = EXCLUDED.last_ok_at,
                last_error_at = EXCLUDED.last_error_at,
                updated_at = NOW()
            """,
            (
                tenant_id,
                overall_status,
                primary_reason,
                p95,
                error_rate,
                last_ok_at,
                last_error_at,
            ),
        )
        conn.commit()
        return {
            "tenant_id": tenant_id,
            "overall_status": overall_status,
            "primary_reason": primary_reason,
            "p95_latency_ms": p95,
            "error_rate": error_rate,
            "last_ok_at": last_ok_at,
            "last_error_at": last_error_at,
            "updated_at": datetime.now(timezone.utc),
        }
    except Exception as exc:
        if conn:
            conn.rollback()
        logger.warning("recompute_tenant_snapshot failed tenant=%s err=%s", tenant_id, exc)
        raise
    finally:
        if conn:
            release_connection(conn)


def prune_old_health_checks() -> int:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            DELETE FROM tenant_health_checks
            WHERE created_at < NOW() - (%s || ' days')::interval
            """,
            (str(RETENTION_DAYS),),
        )
        deleted = cur.rowcount or 0
        conn.commit()
        return deleted
    except Exception as exc:
        if conn:
            conn.rollback()
        logger.warning("prune_old_health_checks failed err=%s", exc)
        return 0
    finally:
        if conn:
            release_connection(conn)


def list_active_tenants_for_probe() -> list[dict[str, Any]]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT tenant_id, company_name, api_key, status
            FROM tenants
            WHERE status = 'active'
              AND api_key IS NOT NULL
              AND api_key <> ''
            ORDER BY company_name NULLS LAST, tenant_id
            """
        )
        columns = [desc[0] for desc in cur.description]
        return [dict(zip(columns, row)) for row in cur.fetchall()]
    finally:
        if conn:
            release_connection(conn)


def fetch_health_overview() -> dict[str, int]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                COUNT(*) FILTER (WHERE COALESCE(s.overall_status, 'unknown') = 'up') AS up_count,
                COUNT(*) FILTER (WHERE COALESCE(s.overall_status, 'unknown') = 'slow') AS slow_count,
                COUNT(*) FILTER (WHERE COALESCE(s.overall_status, 'unknown') = 'down') AS down_count,
                COUNT(*) FILTER (WHERE COALESCE(s.overall_status, 'unknown') = 'unknown') AS unknown_count,
                COUNT(*) AS total
            FROM tenants t
            LEFT JOIN tenant_health_snapshots s ON s.tenant_id = t.tenant_id
            WHERE t.status = 'active'
            """
        )
        row = cur.fetchone()
        return {
            "up": int(row[0] or 0),
            "slow": int(row[1] or 0),
            "down": int(row[2] or 0),
            "unknown": int(row[3] or 0),
            "total": int(row[4] or 0),
        }
    finally:
        if conn:
            release_connection(conn)


def _serialize_timestamp(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return str(value)


def fetch_health_tenants(
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
) -> list[dict[str, Any]]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        params: list[Any] = []
        clauses = ["t.status = 'active'"]

        if status_filter and status_filter != "all":
            clauses.append("COALESCE(s.overall_status, 'unknown') = %s")
            params.append(status_filter)

        if search:
            clauses.append(
                "(t.company_name ILIKE %s OR t.tenant_id ILIKE %s OR t.owner_email ILIKE %s)"
            )
            like = f"%{search.strip()}%"
            params.extend([like, like, like])

        where_sql = " AND ".join(clauses)
        cur.execute(
            f"""
            SELECT
                t.tenant_id,
                t.company_name,
                t.owner_email,
                COALESCE(s.overall_status, 'unknown') AS overall_status,
                s.primary_reason,
                s.p95_latency_ms,
                s.error_rate,
                s.last_ok_at,
                s.last_error_at,
                s.updated_at
            FROM tenants t
            LEFT JOIN tenant_health_snapshots s ON s.tenant_id = t.tenant_id
            WHERE {where_sql}
            ORDER BY
                CASE COALESCE(s.overall_status, 'unknown')
                    WHEN 'down' THEN 0
                    WHEN 'slow' THEN 1
                    WHEN 'unknown' THEN 2
                    ELSE 3
                END,
                t.company_name NULLS LAST,
                t.tenant_id
            """,
            tuple(params),
        )
        columns = [desc[0] for desc in cur.description]
        rows = []
        for raw in cur.fetchall():
            item = dict(zip(columns, raw))
            item["last_ok_at"] = _serialize_timestamp(item.get("last_ok_at"))
            item["last_error_at"] = _serialize_timestamp(item.get("last_error_at"))
            item["updated_at"] = _serialize_timestamp(item.get("updated_at"))
            if item.get("error_rate") is not None:
                item["error_rate"] = float(item["error_rate"])
            rows.append(item)
        return rows
    finally:
        if conn:
            release_connection(conn)


def fetch_tenant_health_detail(tenant_id: str, limit: int = 20) -> dict[str, Any]:
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                t.tenant_id,
                t.company_name,
                t.owner_email,
                COALESCE(s.overall_status, 'unknown') AS overall_status,
                s.primary_reason,
                s.p95_latency_ms,
                s.error_rate,
                s.last_ok_at,
                s.last_error_at,
                s.updated_at
            FROM tenants t
            LEFT JOIN tenant_health_snapshots s ON s.tenant_id = t.tenant_id
            WHERE t.tenant_id = %s
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        if not row:
            return {}
        columns = [desc[0] for desc in cur.description]
        snapshot = dict(zip(columns, row))
        snapshot["last_ok_at"] = _serialize_timestamp(snapshot.get("last_ok_at"))
        snapshot["last_error_at"] = _serialize_timestamp(snapshot.get("last_error_at"))
        snapshot["updated_at"] = _serialize_timestamp(snapshot.get("updated_at"))
        if snapshot.get("error_rate") is not None:
            snapshot["error_rate"] = float(snapshot["error_rate"])

        cur.execute(
            """
            SELECT id, source, status, latency_ms, error_class, error_detail,
                   http_status, created_at
            FROM tenant_health_checks
            WHERE tenant_id = %s
            ORDER BY created_at DESC
            LIMIT %s
            """,
            (tenant_id, max(1, min(limit, 100))),
        )
        check_columns = [desc[0] for desc in cur.description]
        checks = []
        for raw in cur.fetchall():
            item = dict(zip(check_columns, raw))
            item["created_at"] = _serialize_timestamp(item.get("created_at"))
            checks.append(item)

        snapshot["checks"] = checks
        return snapshot
    finally:
        if conn:
            release_connection(conn)
