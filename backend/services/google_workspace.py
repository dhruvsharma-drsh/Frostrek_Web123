"""Google Workspace settings, sync, and calendar CRUD — multi-account per tenant."""
from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Optional

from logger_config import logger
from services.google_accounts import (
    MAX_GOOGLE_ACCOUNTS,
    get_account,
    get_primary_account_id,
    list_accounts,
)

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
    # ISO weekday keys "1"=Mon … "7"=Sun; missing day = closed
    "public_hours_schedule": {
        "1": {"start": "09:00", "end": "17:00"},
        "2": {"start": "09:00", "end": "17:00"},
        "3": {"start": "09:00", "end": "17:00"},
        "4": {"start": "09:00", "end": "17:00"},
        "5": {"start": "09:00", "end": "17:00"},
    },
}


def _resolve_account_id(tenant_id: str, account_id: Optional[str]) -> Optional[str]:
    if account_id:
        return account_id
    return get_primary_account_id(tenant_id)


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


def _parse_public_days(days_str: str) -> set[int]:
    result: set[int] = set()
    for part in (days_str or "1-5").split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            try:
                start_i, end_i = int(a), int(b)
                for d in range(start_i, end_i + 1):
                    result.add(d)
            except ValueError:
                continue
        else:
            try:
                result.add(int(part))
            except ValueError:
                continue
    return result or {1, 2, 3, 4, 5}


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
    """Return (start HH:MM, end HH:MM) for ISO weekday, or None if closed."""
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


def _row_to_rules(row: tuple | None) -> dict[str, Any]:
    if not row:
        return dict(DEFAULT_RULES)
    (
        booking_calendar_id,
        conflict_raw,
        synced_timezone,
        _cal_json,
        meeting_duration_min,
        buffer_before_min,
        buffer_after_min,
        min_notice_min,
        lookahead_days,
        public_hours_enabled,
        public_hours_start,
        public_hours_end,
        public_hours_days,
        *rest,
    ) = row
    schedule_raw = rest[0] if rest else None
    try:
        conflict_ids = json.loads(conflict_raw or '["primary"]')
        if not isinstance(conflict_ids, list) or not conflict_ids:
            conflict_ids = ["primary"]
    except Exception:
        conflict_ids = ["primary"]

    start = public_hours_start or "09:00"
    end = public_hours_end or "17:00"
    days = public_hours_days or "1-5"
    schedule = _parse_schedule(schedule_raw)
    if not schedule:
        schedule = _legacy_schedule_from_flat(start, end, days)
    else:
        start, end, days = _sync_flat_from_schedule(schedule)

    return {
        "booking_calendar_id": booking_calendar_id or "primary",
        "conflict_calendar_ids": conflict_ids,
        "synced_timezone": synced_timezone,
        "meeting_duration_min": int(meeting_duration_min or 60),
        "buffer_before_min": int(buffer_before_min or 0),
        "buffer_after_min": int(buffer_after_min or 0),
        "min_notice_min": int(min_notice_min or 120),
        "lookahead_days": int(lookahead_days or 30),
        "public_hours_enabled": bool(public_hours_enabled),
        "public_hours_start": start,
        "public_hours_end": end,
        "public_hours_days": days,
        "public_hours_schedule": schedule,
    }


def get_booking_rules(tenant_id: str, account_id: Optional[str] = None) -> dict[str, Any]:
    from db_config import get_connection, release_connection

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return dict(DEFAULT_RULES)

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT booking_calendar_id, conflict_calendar_ids, synced_timezone,
                   calendar_list_json, meeting_duration_min, buffer_before_min,
                   buffer_after_min, min_notice_min, lookahead_days,
                   public_hours_enabled, public_hours_start, public_hours_end,
                   public_hours_days, public_hours_schedule
            FROM tenant_google_workspace_account
            WHERE account_id = %s
            """,
            (account_id,),
        )
        row = cur.fetchone()
        cur.close()
        return _row_to_rules(row)
    except Exception as e:
        # Older DBs may not have public_hours_schedule yet — retry without it
        try:
            if conn:
                conn.rollback()
                cur = conn.cursor()
                cur.execute(
                    """
                    SELECT booking_calendar_id, conflict_calendar_ids, synced_timezone,
                           calendar_list_json, meeting_duration_min, buffer_before_min,
                           buffer_after_min, min_notice_min, lookahead_days,
                           public_hours_enabled, public_hours_start, public_hours_end,
                           public_hours_days
                    FROM tenant_google_workspace_account
                    WHERE account_id = %s
                    """,
                    (account_id,),
                )
                row = cur.fetchone()
                cur.close()
                return _row_to_rules(row)
        except Exception:
            pass
        logger.error("get_booking_rules failed tenant=%s account=%s err=%s", tenant_id, account_id, e)
        return dict(DEFAULT_RULES)
    finally:
        if conn:
            release_connection(conn)


def update_booking_rules(
    tenant_id: str, patch: dict[str, Any], account_id: Optional[str] = None
) -> dict[str, Any]:
    from db_config import get_connection, release_connection

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        raise ValueError("No Google account connected")

    current = get_booking_rules(tenant_id, account_id)
    merged = {**current, **{k: v for k, v in patch.items() if v is not None}}

    conflict_ids = merged.get("conflict_calendar_ids") or ["primary"]
    if isinstance(conflict_ids, str):
        try:
            conflict_ids = json.loads(conflict_ids)
        except Exception:
            conflict_ids = ["primary"]
    if not conflict_ids:
        conflict_ids = ["primary"]

    schedule = _parse_schedule(merged.get("public_hours_schedule"))
    if not schedule and merged.get("public_hours_schedule") is None:
        # No schedule in patch/current — derive from flat fields
        schedule = _legacy_schedule_from_flat(
            merged.get("public_hours_start", "09:00"),
            merged.get("public_hours_end", "17:00"),
            merged.get("public_hours_days", "1-5"),
        )
    flat_start, flat_end, flat_days = _sync_flat_from_schedule(schedule)
    merged["public_hours_schedule"] = schedule
    merged["public_hours_start"] = flat_start
    merged["public_hours_end"] = flat_end
    merged["public_hours_days"] = flat_days

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        # Ensure column exists (idempotent)
        try:
            cur.execute(
                "ALTER TABLE tenant_google_workspace_account "
                "ADD COLUMN IF NOT EXISTS public_hours_schedule TEXT"
            )
            conn.commit()
        except Exception:
            conn.rollback()

        cur.execute(
            """
            INSERT INTO tenant_google_workspace_account (
                account_id, tenant_id, booking_calendar_id, conflict_calendar_ids,
                synced_timezone, meeting_duration_min, buffer_before_min,
                buffer_after_min, min_notice_min, lookahead_days,
                public_hours_enabled, public_hours_start, public_hours_end,
                public_hours_days, public_hours_schedule, updated_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,NOW())
            ON CONFLICT (account_id) DO UPDATE SET
                booking_calendar_id = EXCLUDED.booking_calendar_id,
                conflict_calendar_ids = EXCLUDED.conflict_calendar_ids,
                meeting_duration_min = EXCLUDED.meeting_duration_min,
                buffer_before_min = EXCLUDED.buffer_before_min,
                buffer_after_min = EXCLUDED.buffer_after_min,
                min_notice_min = EXCLUDED.min_notice_min,
                lookahead_days = EXCLUDED.lookahead_days,
                public_hours_enabled = EXCLUDED.public_hours_enabled,
                public_hours_start = EXCLUDED.public_hours_start,
                public_hours_end = EXCLUDED.public_hours_end,
                public_hours_days = EXCLUDED.public_hours_days,
                public_hours_schedule = EXCLUDED.public_hours_schedule,
                updated_at = NOW()
            """,
            (
                account_id,
                tenant_id,
                merged.get("booking_calendar_id", "primary"),
                json.dumps(conflict_ids),
                merged.get("synced_timezone"),
                int(merged.get("meeting_duration_min", 60)),
                int(merged.get("buffer_before_min", 0)),
                int(merged.get("buffer_after_min", 0)),
                int(merged.get("min_notice_min", 120)),
                int(merged.get("lookahead_days", 30)),
                bool(merged.get("public_hours_enabled", True)),
                flat_start,
                flat_end,
                flat_days,
                json.dumps(schedule),
            ),
        )
        conn.commit()
        cur.close()
        return get_booking_rules(tenant_id, account_id)
    except Exception as e:
        if conn:
            conn.rollback()
        logger.error("update_booking_rules failed tenant=%s account=%s err=%s", tenant_id, account_id, e)
        raise
    finally:
        if conn:
            release_connection(conn)


def clear_workspace(tenant_id: str, account_id: Optional[str] = None) -> None:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        if account_id:
            cur.execute(
                "DELETE FROM tenant_google_workspace_account WHERE account_id = %s",
                (account_id,),
            )
        else:
            cur.execute(
                "DELETE FROM tenant_google_workspace_account WHERE tenant_id = %s",
                (tenant_id,),
            )
            cur.execute("DELETE FROM tenant_google_workspace WHERE tenant_id = %s", (tenant_id,))
        conn.commit()
        cur.close()
    except Exception as e:
        logger.error("clear_workspace failed tenant=%s err=%s", tenant_id, e)
        if conn:
            conn.rollback()
    finally:
        if conn:
            release_connection(conn)


def sync_workspace(tenant_id: str, account_id: Optional[str] = None) -> dict[str, Any]:
    from services.google_auth import get_calendar_service, is_calendar_connected

    if not is_calendar_connected(tenant_id):
        return {"success": False, "error": "Calendar not connected"}

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return {"success": False, "error": "No Google account connected"}

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return {"success": False, "error": "Could not build calendar service"}

    primary = service.calendars().get(calendarId="primary").execute()
    synced_tz = primary.get("timeZone") or "UTC"

    cal_list = service.calendarList().list().execute()
    calendars = []
    for item in cal_list.get("items", []):
        calendars.append(
            {
                "id": item.get("id"),
                "summary": item.get("summary"),
                "primary": bool(item.get("primary")),
                "timeZone": item.get("timeZone"),
                "accessRole": item.get("accessRole"),
            }
        )

    rules = get_booking_rules(tenant_id, account_id)
    booking_id = rules.get("booking_calendar_id") or "primary"
    conflict_ids = rules.get("conflict_calendar_ids") or ["primary"]

    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO tenant_google_workspace_account (
                account_id, tenant_id, booking_calendar_id, conflict_calendar_ids,
                synced_timezone, calendar_list_json, last_synced_at, updated_at
            ) VALUES (%s, %s, %s, %s, %s, %s, NOW(), NOW())
            ON CONFLICT (account_id) DO UPDATE SET
                synced_timezone = EXCLUDED.synced_timezone,
                calendar_list_json = EXCLUDED.calendar_list_json,
                last_synced_at = NOW(),
                updated_at = NOW()
            """,
            (
                account_id,
                tenant_id,
                booking_id,
                json.dumps(conflict_ids),
                synced_tz,
                json.dumps(calendars),
            ),
        )
        cur.execute(
            "UPDATE bot_config SET meeting_timezone = %s, updated_at = NOW() WHERE tenant_id = %s",
            (synced_tz, tenant_id),
        )
        conn.commit()
        cur.close()
    except Exception as e:
        if conn:
            conn.rollback()
        logger.error("sync_workspace db failed tenant=%s err=%s", tenant_id, e)
        return {"success": False, "error": str(e)}
    finally:
        if conn:
            release_connection(conn)

    return {
        "success": True,
        "account_id": account_id,
        "synced_timezone": synced_tz,
        "calendars": calendars,
        "rules": get_booking_rules(tenant_id, account_id),
    }


def _account_workspace_meta(account_id: str) -> tuple[list[dict], Optional[str]]:
    from db_config import get_connection, release_connection

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            "SELECT calendar_list_json, last_synced_at FROM tenant_google_workspace_account WHERE account_id = %s",
            (account_id,),
        )
        ws = cur.fetchone()
        cur.close()
        calendars: list[dict] = []
        last_synced_at = None
        if ws and ws[0]:
            try:
                calendars = json.loads(ws[0])
            except Exception:
                calendars = []
        if ws and ws[1]:
            last_synced_at = ws[1].isoformat() if hasattr(ws[1], "isoformat") else str(ws[1])
        return calendars, last_synced_at
    finally:
        if conn:
            release_connection(conn)


def get_status(tenant_id: str) -> dict[str, Any]:
    from services.google_auth import is_calendar_connected

    connected = is_calendar_connected(tenant_id)
    accounts_out: list[dict[str, Any]] = []

    for acc in list_accounts(tenant_id, connected_only=True):
        rules = get_booking_rules(tenant_id, acc["id"])
        calendars, last_synced_at = _account_workspace_meta(acc["id"])
        accounts_out.append(
            {
                **acc,
                "synced_timezone": rules.get("synced_timezone"),
                "calendars": calendars,
                "rules": rules,
                "last_synced_at": last_synced_at,
            }
        )

    primary = accounts_out[0] if accounts_out else None
    return {
        "connected": connected,
        "account_count": len(accounts_out),
        "max_accounts": MAX_GOOGLE_ACCOUNTS,
        "accounts": accounts_out,
        # backward-compatible top-level fields (primary account)
        "email": primary["email"] if primary else None,
        "synced_timezone": primary["synced_timezone"] if primary else None,
        "calendars": primary["calendars"] if primary else [],
        "rules": primary["rules"] if primary else dict(DEFAULT_RULES),
        "last_synced_at": primary["last_synced_at"] if primary else None,
    }


def list_events(
    tenant_id: str,
    time_min: str,
    time_max: str,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = None,
) -> list[dict[str, Any]]:
    from services.google_auth import get_calendar_service

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return []

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return []

    rules = get_booking_rules(tenant_id, account_id)
    cal_id = calendar_id or rules.get("booking_calendar_id") or "primary"

    result = service.events().list(
        calendarId=cal_id,
        timeMin=time_min,
        timeMax=time_max,
        singleEvents=True,
        orderBy="startTime",
        maxResults=250,
    ).execute()

    events = []
    for e in result.get("items", []):
        start = e.get("start", {}).get("dateTime") or e.get("start", {}).get("date")
        end = e.get("end", {}).get("dateTime") or e.get("end", {}).get("date")
        meet_link = e.get("hangoutLink")
        if not meet_link:
            for ep in e.get("conferenceData", {}).get("entryPoints", []):
                if ep.get("entryPointType") == "video":
                    meet_link = ep.get("uri")
                    break
        events.append(
            {
                "id": e.get("id"),
                "account_id": account_id,
                "calendar_id": cal_id,
                "title": e.get("summary", "Untitled"),
                "description": e.get("description", ""),
                "start": start,
                "end": end,
                "meet_link": meet_link,
                "html_link": e.get("htmlLink"),
                "attendees": [a.get("email") for a in e.get("attendees", []) if a.get("email")],
            }
        )
    return events


def create_event(
    tenant_id: str,
    title: str,
    start_iso: str,
    end_iso: str,
    description: str = "",
    attendee_email: Optional[str] = None,
    add_meet: bool = True,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = None,
) -> dict[str, Any]:
    from services.google_auth import get_calendar_service

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return {"success": False, "error": "Calendar not connected"}

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return {"success": False, "error": "Calendar not connected"}

    rules = get_booking_rules(tenant_id, account_id)
    cal_id = calendar_id or rules.get("booking_calendar_id") or "primary"
    tz_str = rules.get("synced_timezone") or "UTC"

    body: dict[str, Any] = {
        "summary": title,
        "description": description,
        "start": {"dateTime": start_iso, "timeZone": tz_str},
        "end": {"dateTime": end_iso, "timeZone": tz_str},
    }
    if attendee_email:
        body["attendees"] = [{"email": attendee_email}]
    if add_meet:
        body["conferenceData"] = {
            "createRequest": {
                "requestId": f"frosty-{datetime.utcnow().timestamp()}",
                "conferenceSolutionKey": {"type": "hangoutsMeet"},
            }
        }

    created = service.events().insert(
        calendarId=cal_id,
        body=body,
        conferenceDataVersion=1 if add_meet else 0,
        sendUpdates="all" if attendee_email else "none",
    ).execute()

    meet_link = created.get("hangoutLink")
    acc = get_account(tenant_id, account_id)
    return {
        "success": True,
        "event_id": created.get("id"),
        "meet_link": meet_link,
        "html_link": created.get("htmlLink"),
        "account_id": account_id,
        "owner_email": acc["email"] if acc else None,
        "owner_display_name": acc["display_name"] if acc else None,
    }


def patch_event(
    tenant_id: str,
    event_id: str,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = None,
    **fields: Any,
) -> dict[str, Any]:
    from services.google_auth import get_calendar_service

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return {"success": False, "error": "Calendar not connected"}

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return {"success": False, "error": "Calendar not connected"}

    rules = get_booking_rules(tenant_id, account_id)
    cal_id = calendar_id or rules.get("booking_calendar_id") or "primary"
    tz_str = rules.get("synced_timezone") or "UTC"

    existing = service.events().get(calendarId=cal_id, eventId=event_id).execute()
    if fields.get("title"):
        existing["summary"] = fields["title"]
    if fields.get("description") is not None:
        existing["description"] = fields["description"]
    if fields.get("start_iso"):
        existing["start"] = {"dateTime": fields["start_iso"], "timeZone": tz_str}
    if fields.get("end_iso"):
        existing["end"] = {"dateTime": fields["end_iso"], "timeZone": tz_str}

    updated = service.events().update(
        calendarId=cal_id,
        eventId=event_id,
        body=existing,
        sendUpdates="all",
    ).execute()
    return {"success": True, "event_id": updated.get("id"), "account_id": account_id}


def delete_event(
    tenant_id: str,
    event_id: str,
    calendar_id: Optional[str] = None,
    account_id: Optional[str] = None,
) -> dict[str, Any]:
    from services.google_auth import get_calendar_service

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return {"success": False, "error": "Calendar not connected"}

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return {"success": False, "error": "Calendar not connected"}

    rules = get_booking_rules(tenant_id, account_id)
    cal_id = calendar_id or rules.get("booking_calendar_id") or "primary"
    service.events().delete(calendarId=cal_id, eventId=event_id, sendUpdates="all").execute()
    return {"success": True}


def query_freebusy(
    tenant_id: str,
    time_min: str,
    time_max: str,
    calendar_ids: Optional[list[str]] = None,
    account_id: Optional[str] = None,
) -> dict[str, Any]:
    from services.google_auth import get_calendar_service

    account_id = _resolve_account_id(tenant_id, account_id)
    if not account_id:
        return {"busy": [], "error": "Calendar not connected"}

    service = get_calendar_service(tenant_id, account_id)
    if not service:
        return {"busy": [], "error": "Calendar not connected"}

    rules = get_booking_rules(tenant_id, account_id)
    ids = calendar_ids or rules.get("conflict_calendar_ids") or ["primary"]
    tz_str = rules.get("synced_timezone") or "UTC"

    body = {
        "timeMin": time_min,
        "timeMax": time_max,
        "timeZone": tz_str,
        "items": [{"id": cid} for cid in ids],
    }
    result = service.freebusy().query(body=body).execute()

    merged: list[dict[str, str]] = []
    for cal_id in ids:
        for slot in result.get("calendars", {}).get(cal_id, {}).get("busy", []):
            merged.append({"start": slot.get("start"), "end": slot.get("end"), "calendar_id": cal_id})
    return {"busy": merged, "error": None, "account_id": account_id}
