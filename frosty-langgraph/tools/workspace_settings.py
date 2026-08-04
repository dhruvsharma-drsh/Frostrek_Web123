"""Booking rules and calendar helpers shared by LangGraph scheduling."""
from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import Any, Optional

import zoneinfo

from logger_config import logger
from services.google_accounts import get_primary_account_id, list_accounts

DEFAULT_RULES: dict[str, Any] = {
    "booking_calendar_id": "primary",
    "conflict_calendar_ids": ["primary"],
    "synced_timezone": None,
    "meeting_duration_min": 60,
    "buffer_before_min": 0,
    "buffer_after_min": 0,
    "min_notice_min": 120,
    "lookahead_days": 30,
    "public_hours_enabled": True,
    "public_hours_start": "09:00",
    "public_hours_end": "17:00",
    "public_hours_days": "1-5",
    "public_hours_schedule": {
        "1": {"start": "09:00", "end": "17:00"},
        "2": {"start": "09:00", "end": "17:00"},
        "3": {"start": "09:00", "end": "17:00"},
        "4": {"start": "09:00", "end": "17:00"},
        "5": {"start": "09:00", "end": "17:00"},
    },
}


def get_workspace_rules(tenant_id: str, account_id: Optional[str] = None) -> dict[str, Any]:
    from db_config import get_connection, release_connection

    if not account_id:
        account_id = get_primary_account_id(tenant_id)
    if not account_id:
        return dict(DEFAULT_RULES)

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT booking_calendar_id, conflict_calendar_ids, synced_timezone,
                   meeting_duration_min, buffer_before_min, buffer_after_min,
                   min_notice_min, lookahead_days, public_hours_enabled,
                   public_hours_start, public_hours_end, public_hours_days,
                   public_hours_schedule
            FROM tenant_google_workspace_account
            WHERE account_id = %s
            """,
            (account_id,),
        )
        row = cur.fetchone()
        cur.close()
        if not row:
            return dict(DEFAULT_RULES)
        try:
            conflict_ids = json.loads(row[1] or '["primary"]')
            if not isinstance(conflict_ids, list) or not conflict_ids:
                conflict_ids = ["primary"]
        except Exception:
            conflict_ids = ["primary"]

        start = row[9] or "09:00"
        end = row[10] or "17:00"
        days = row[11] or "1-5"
        schedule = _parse_schedule(row[12] if len(row) > 12 else None)
        if not schedule:
            schedule = _legacy_schedule_from_flat(start, end, days)
        else:
            start, end, days = _sync_flat_from_schedule(schedule)

        return {
            "booking_calendar_id": row[0] or "primary",
            "conflict_calendar_ids": conflict_ids,
            "synced_timezone": row[2],
            "meeting_duration_min": int(row[3] or 60),
            "buffer_before_min": int(row[4] or 0),
            "buffer_after_min": int(row[5] or 0),
            "min_notice_min": int(row[6] or 120),
            "lookahead_days": int(row[7] or 30),
            "public_hours_enabled": bool(row[8]),
            "public_hours_start": start,
            "public_hours_end": end,
            "public_hours_days": days,
            "public_hours_schedule": schedule,
        }
    except Exception as e:
        # Fallback if column missing
        try:
            if conn:
                conn.rollback()
                cur = conn.cursor()
                cur.execute(
                    """
                    SELECT booking_calendar_id, conflict_calendar_ids, synced_timezone,
                           meeting_duration_min, buffer_before_min, buffer_after_min,
                           min_notice_min, lookahead_days, public_hours_enabled,
                           public_hours_start, public_hours_end, public_hours_days
                    FROM tenant_google_workspace_account
                    WHERE account_id = %s
                    """,
                    (account_id,),
                )
                row = cur.fetchone()
                cur.close()
                if not row:
                    return dict(DEFAULT_RULES)
                try:
                    conflict_ids = json.loads(row[1] or '["primary"]')
                    if not isinstance(conflict_ids, list) or not conflict_ids:
                        conflict_ids = ["primary"]
                except Exception:
                    conflict_ids = ["primary"]
                start = row[9] or "09:00"
                end = row[10] or "17:00"
                days = row[11] or "1-5"
                schedule = _legacy_schedule_from_flat(start, end, days)
                return {
                    "booking_calendar_id": row[0] or "primary",
                    "conflict_calendar_ids": conflict_ids,
                    "synced_timezone": row[2],
                    "meeting_duration_min": int(row[3] or 60),
                    "buffer_before_min": int(row[4] or 0),
                    "buffer_after_min": int(row[5] or 0),
                    "min_notice_min": int(row[6] or 120),
                    "lookahead_days": int(row[7] or 30),
                    "public_hours_enabled": bool(row[8]),
                    "public_hours_start": start,
                    "public_hours_end": end,
                    "public_hours_days": days,
                    "public_hours_schedule": schedule,
                }
        except Exception:
            pass
        logger.error("get_workspace_rules failed tenant=%s account=%s err=%s", tenant_id, account_id, e)
        return dict(DEFAULT_RULES)
    finally:
        if conn:
            release_connection(conn)


def get_tenant_timezone(tenant_id: str, account_id: Optional[str] = None) -> str:
    rules = get_workspace_rules(tenant_id, account_id)
    if rules.get("synced_timezone"):
        return rules["synced_timezone"]
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("SELECT meeting_timezone FROM bot_config WHERE tenant_id = %s", (tenant_id,))
        row = cur.fetchone()
        cur.close()
        if row and row[0]:
            return row[0]
    except Exception as e:
        logger.error("get_tenant_timezone fallback failed: %s", e)
    finally:
        if conn:
            release_connection(conn)
    return "Asia/Kolkata"


def get_tenant_tzinfo(tz_str: str):
    try:
        return zoneinfo.ZoneInfo(tz_str)
    except Exception:
        return zoneinfo.ZoneInfo("Asia/Kolkata")


def _parse_public_days(days_str: str) -> set[int]:
    result: set[int] = set()
    for part in (days_str or "1-5").split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            try:
                start, end = int(a), int(b)
                for d in range(start, end + 1):
                    result.add(d)
            except ValueError:
                continue
        else:
            try:
                result.add(int(part))
            except ValueError:
                continue
    return result or {1, 2, 3, 4, 5}


def _parse_schedule(raw: Any) -> dict[str, dict[str, str]]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            raw = None
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, str]] = {}
    for key, val in raw.items():
        if not isinstance(val, dict):
            continue
        start = str(val.get("start") or "").strip()
        end = str(val.get("end") or "").strip()
        if not start or not end:
            continue
        try:
            day = str(int(key))
        except (TypeError, ValueError):
            continue
        if day not in {"1", "2", "3", "4", "5", "6", "7"}:
            continue
        out[day] = {"start": start[:5], "end": end[:5]}
    return out


def _legacy_schedule_from_flat(start: str, end: str, days_str: str) -> dict[str, dict[str, str]]:
    days = _parse_public_days(days_str)
    return {str(d): {"start": start or "09:00", "end": end or "17:00"} for d in sorted(days)}


def _sync_flat_from_schedule(schedule: dict[str, dict[str, str]]) -> tuple[str, str, str]:
    if not schedule:
        return "09:00", "17:00", ""
    ordered = sorted(schedule.keys(), key=lambda x: int(x))
    first = schedule[ordered[0]]
    return first.get("start", "09:00"), first.get("end", "17:00"), ",".join(ordered)


def resolve_day_window(rules: dict[str, Any], weekday: int) -> Optional[tuple[str, str]]:
    schedule = _parse_schedule(rules.get("public_hours_schedule"))
    if not schedule:
        schedule = _legacy_schedule_from_flat(
            rules.get("public_hours_start", "09:00"),
            rules.get("public_hours_end", "17:00"),
            rules.get("public_hours_days", "1-5"),
        )
    window = schedule.get(str(weekday))
    if not window:
        return None
    return window["start"], window["end"]


def is_within_public_hours(
    tenant_id: str,
    meeting_date: str,
    meeting_time: str,
    account_id: Optional[str] = None,
) -> tuple[bool, str]:
    rules = get_workspace_rules(tenant_id, account_id)
    if not rules.get("public_hours_enabled"):
        return True, ""

    tz_str = get_tenant_timezone(tenant_id, account_id)
    tz = get_tenant_tzinfo(tz_str)
    try:
        dt = datetime.strptime(f"{meeting_date} {meeting_time}", "%Y-%m-%d %H:%M")
        dt = dt.replace(tzinfo=tz)
    except ValueError:
        return False, "Invalid date or time format"

    weekday = dt.isoweekday()
    window = resolve_day_window(rules, weekday)
    if not window:
        import calendar as _cal
        day_name = _cal.day_name[dt.weekday()]
        return False, (
            f"Sorry, bookings aren't available on {day_name}s. "
            f"Please choose a business day (Monday–Friday) to schedule your meeting."
        )

    start_h, end_h = window
    start_t = datetime.strptime(start_h, "%H:%M").time()
    end_t = datetime.strptime(end_h, "%H:%M").time()
    duration_min = int(rules.get("meeting_duration_min") or 60)
    meeting_end = (dt + timedelta(minutes=duration_min)).time()
    if not (start_t <= dt.time() and meeting_end <= end_t):
        return False, (
            f"That time is outside public booking hours "
            f"({start_h}–{end_h} {tz_str}) for that day."
        )
    return True, ""


def is_within_min_notice(
    tenant_id: str,
    meeting_date: str,
    meeting_time: str,
    account_id: Optional[str] = None,
) -> tuple[bool, str]:
    rules = get_workspace_rules(tenant_id, account_id)
    min_notice = int(rules.get("min_notice_min") or 0)
    if min_notice <= 0:
        return True, ""

    tz_str = get_tenant_timezone(tenant_id, account_id)
    tz = get_tenant_tzinfo(tz_str)
    try:
        dt = datetime.strptime(f"{meeting_date} {meeting_time}", "%Y-%m-%d %H:%M")
        dt = dt.replace(tzinfo=tz)
    except ValueError:
        return False, "Invalid date or time"

    now = datetime.now(tz)
    if dt < now + timedelta(minutes=min_notice):
        hours = min_notice / 60
        if min_notice >= 60 and min_notice % 60 == 0:
            lead = f"{int(hours)} hour{'s' if hours != 1 else ''}"
        else:
            lead = f"{min_notice} minutes"
        return False, f"Please book at least {lead} in advance."
    return True, ""


def is_within_lookahead(
    tenant_id: str,
    meeting_date: str,
    meeting_time: str = "12:00",
    account_id: Optional[str] = None,
) -> tuple[bool, str]:
    """Reject bookings farther ahead than lookahead_days."""
    rules = get_workspace_rules(tenant_id, account_id)
    lookahead = int(rules.get("lookahead_days") or 0)
    if lookahead <= 0:
        return True, ""

    tz_str = get_tenant_timezone(tenant_id, account_id)
    tz = get_tenant_tzinfo(tz_str)
    try:
        dt = datetime.strptime(f"{meeting_date} {meeting_time}", "%Y-%m-%d %H:%M")
        dt = dt.replace(tzinfo=tz)
    except ValueError:
        try:
            dt = datetime.strptime(meeting_date, "%Y-%m-%d").replace(
                hour=12, minute=0, tzinfo=tz
            )
        except ValueError:
            return False, "Invalid date or time"

    now = datetime.now(tz)
    latest = (now + timedelta(days=lookahead)).replace(
        hour=23, minute=59, second=59, microsecond=0
    )
    if dt.date() < now.date():
        return False, "That date is in the past."
    if dt > latest:
        return False, (
            f"Bookings are only open for the next {lookahead} day"
            f"{'s' if lookahead != 1 else ''}. Please choose an earlier date."
        )
    return True, ""


def get_search_window_for_date(
    tenant_id: str, date_str: str, account_id: Optional[str] = None
) -> Optional[tuple[datetime, datetime]]:
    """Return search window for a date, or None if that weekday is closed."""
    rules = get_workspace_rules(tenant_id, account_id)
    if not rules.get("public_hours_enabled"):
        start_h, end_h = "08:00", "20:00"
    else:
        try:
            weekday = datetime.fromisoformat(f"{date_str}T12:00:00").isoweekday()
        except ValueError:
            return None
        window = resolve_day_window(rules, weekday)
        if not window:
            return None
        start_h, end_h = window
    search_start = datetime.fromisoformat(f"{date_str}T{start_h}:00")
    search_end = datetime.fromisoformat(f"{date_str}T{end_h}:00")
    if search_end <= search_start:
        return None
    return search_start, search_end


def list_priority_accounts(tenant_id: str) -> list[dict[str, Any]]:
    return list_accounts(tenant_id, connected_only=True)
