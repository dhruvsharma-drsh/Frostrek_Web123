from datetime import datetime, timedelta
from datetime import timezone as _timezone
import zoneinfo
from logger_config import logger
from tools.workspace_settings import (
    get_tenant_timezone,
    get_tenant_tzinfo,
    get_workspace_rules,
    get_search_window_for_date,
    is_within_lookahead,
)

DEFAULT_MEETING_DURATION = 60  # minutes
DEFAULT_SEARCH_HOURS = 8  # hours to search


def _conflict_calendar_items(tenant_id: str, account_id: str | None = None) -> list[dict[str, str]]:
    rules = get_workspace_rules(tenant_id, account_id)
    ids = rules.get("conflict_calendar_ids") or ["primary"]
    return [{"id": cid} for cid in ids]


def _booking_calendar_id(tenant_id: str, account_id: str | None = None) -> str:
    rules = get_workspace_rules(tenant_id, account_id)
    return rules.get("booking_calendar_id") or "primary"


def _meeting_duration(
    tenant_id: str, duration_minutes: int | None = None, account_id: str | None = None
) -> int:
    if duration_minutes:
        return duration_minutes
    rules = get_workspace_rules(tenant_id, account_id)
    return int(rules.get("meeting_duration_min") or DEFAULT_MEETING_DURATION)


def check_availability(
    tenant_id: str,
    start_time: str,
    end_time: str,
    account_id: str | None = None,
) -> dict:
    """
    Check if time slot is free on
    company calendar.

    Returns:
        available: bool
        conflicts: list of event names
    """
    try:
        from services.google_auth import (
            get_calendar_service
        )
        service = get_calendar_service(tenant_id, account_id)
        if not service:
            return {
                "available": False,
                "conflicts": [],
                "error": "Calendar not connected"
            }
            
        # ── ALIAS ── some callers pass duration=
        logger.info(
            "check_availability_start "
            "tenant=%s account=%s start=%s end=%s",
            tenant_id, account_id, start_time, end_time
        )
        
        tz_str = get_tenant_timezone(tenant_id, account_id)
        IST = get_tenant_tzinfo(tz_str)
        
        # Parse the incoming start/end times
        # They come in as "2026-03-09T11:00:00"
        
        def to_utc_iso(dt_str: str) -> str:
            """Convert local datetime string to UTC ISO."""
            # Parse naive datetime
            naive_dt = datetime.fromisoformat(dt_str)
            if naive_dt.tzinfo is None:
                ist_dt = naive_dt.replace(tzinfo=IST)
            else:
                ist_dt = naive_dt.astimezone(IST)
            
            # Convert to UTC
            utc_dt = ist_dt.astimezone(_timezone.utc)
            
            # Return RFC3339 format for Google API
            return utc_dt.strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )
        
        body = {
            "timeMin": to_utc_iso(start_time),
            "timeMax": to_utc_iso(end_time),
            "timeZone": tz_str,
            "items": _conflict_calendar_items(tenant_id, account_id),
        }
        
        result = service.freebusy().query(
            body=body
        ).execute()

        logger.info(
            "freebusy_raw_result: %s",
            result
        )
        
        busy_slots = []
        for item in _conflict_calendar_items(tenant_id, account_id):
            cal_id = item["id"]
            busy_slots.extend(
                result.get("calendars", {}).get(cal_id, {}).get("busy", [])
            )
        
        logger.info(
            "busy_slots found: %s",
            busy_slots
        )
        
        conflicts = [
            "Busy" for _ in busy_slots
        ]

        return {
            "available": len(busy_slots) == 0,
            "conflicts": conflicts,
            "error": None
        }

    except Exception as e:
        logger.error(
            "check_availability failed: %s", e
        )
        return {
            "available": False,
            "conflicts": [],
            "error": str(e)
        }


def find_free_slots(
    tenant_id: str,
    date_str: str,
    duration_minutes: int = DEFAULT_MEETING_DURATION,
    num_slots: int = 3,
    duration: int = None,
    account_id: str | None = None,
) -> list:
    """
    Find multiple free slots on a given date.

    Returns list of dicts:
    [
      {
        "start": "09:00 AM",
        "end": "10:00 AM",
        "start_display": "9:00 AM",
        "end_display": "10:00 AM",
        "start_iso": "2026-03-08T09:00:00",
        "end_iso":   "2026-03-08T10:00:00"
      }
    ]
    """
    # Resolve duration alias
    if duration is not None:
        duration_minutes = duration

    duration_minutes = _meeting_duration(tenant_id, duration_minutes, account_id)

    try:
        from services.google_auth import (
            get_calendar_service
        )
        
        logger.info(
            "find_free_slots_start "
            "tenant=%s account=%s date=%s duration=%s",
            tenant_id, account_id, date_str, duration
        )
        
        service = get_calendar_service(tenant_id, account_id)
        if not service:
            return []

        tz_str = get_tenant_timezone(tenant_id, account_id)
        IST = get_tenant_tzinfo(tz_str)

        def to_utc_iso(dt_str: str) -> str:
            naive_dt = datetime.fromisoformat(
                dt_str
            )
            if naive_dt.tzinfo is None:
                ist_dt = naive_dt.replace(tzinfo=IST)
            else:
                ist_dt = naive_dt.astimezone(IST)
            utc_dt = ist_dt.astimezone(_timezone.utc)
            return utc_dt.strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )

        # Search window from workspace booking rules (None = day closed)
        window = get_search_window_for_date(
            tenant_id, date_str, account_id
        )
        if not window:
            logger.info(
                "find_free_slots_closed_day tenant=%s account=%s date=%s",
                tenant_id, account_id, date_str,
            )
            return []
        search_start, search_end = window

        # Respect lookahead — don't search closed-out dates
        ok_look, _ = is_within_lookahead(tenant_id, date_str, "12:00", account_id)
        if not ok_look:
            return []

        rules = get_workspace_rules(tenant_id, account_id)
        min_notice = int(rules.get("min_notice_min") or 0)
        earliest = datetime.now(IST).replace(tzinfo=None) + timedelta(minutes=min_notice)
        if search_start < earliest:
            search_start = max(search_start, earliest)

        if search_end <= search_start:
            return []

        body = {
            "timeMin": to_utc_iso(search_start.isoformat()),
            "timeMax": to_utc_iso(search_end.isoformat()),
            "timeZone": tz_str,
            "items": _conflict_calendar_items(tenant_id, account_id),
        }

        result = service.freebusy().query(
            body=body
        ).execute()

        busy_slots = []
        for item in _conflict_calendar_items(tenant_id, account_id):
            cal_id = item["id"]
            busy_slots.extend(
                result.get("calendars", {}).get(cal_id, {}).get("busy", [])
            )

        # Build busy periods
        busy = []
        for bs in busy_slots:
            s = bs.get("start")
            e = bs.get("end")
            if s and e:
                s_utc = datetime.fromisoformat(s.replace("Z", "+00:00"))
                e_utc = datetime.fromisoformat(e.replace("Z", "+00:00"))
                busy.append((
                    s_utc.astimezone(IST).replace(tzinfo=None),
                    e_utc.astimezone(IST).replace(tzinfo=None)
                ))

        busy.sort(key=lambda x: x[0])

        # Find free slots
        free_slots = []
        current = search_start
        dur = timedelta(minutes=duration_minutes)

        for busy_start, busy_end in busy:
            while (
                current + dur <= busy_start
                and len(free_slots) < num_slots
            ):
                slot_end = current + dur
                logger.info(
                    "checking_slot start=%s end=%s",
                    current, slot_end
                )
                free_slots.append(
                    _make_slot(current, slot_end)
                )
                current = slot_end
            current = max(current, busy_end)

        # Check remaining time after last event
        while (
            current + dur <= search_end
            and len(free_slots) < num_slots
        ):
            slot_end = current + dur
            logger.info(
                "checking_slot start=%s end=%s",
                current, slot_end
            )
            free_slots.append(
                _make_slot(current, slot_end)
            )
            current = slot_end

        return free_slots

    except Exception as e:
        logger.error(
            "find_free_slots failed: %s", e
        )
        return []


def _make_slot(
    start: datetime,
    end: datetime
) -> dict:
    """Build a consistent slot dict."""
    return {
        # 12-hour format for display
        "start": start.strftime("%I:%M %p"),
        "end": end.strftime("%I:%M %p"),
        # Friendly display (no leading zero)
        "start_display": start.strftime("%I:%M %p").lstrip("0"),
        "end_display": end.strftime("%I:%M %p").lstrip("0"),
        # ISO for further processing
        "start_iso": start.isoformat(),
        "end_iso": end.isoformat(),
    }


def create_meeting(
    tenant_id: str,
    title: str,
    description: str,
    start_iso: str,
    end_iso: str,
    attendee_email: str,
    session_id: str = None,
    account_id: str | None = None,
) -> dict:
    """
    Create Google Calendar event with
    Google Meet link and send invite
    to attendee email.

    Returns:
        success: bool
        meet_link: str
        event_link: str
        error: str
    """
    try:
        from services.google_auth import (
            get_calendar_service
        )
        service = get_calendar_service(tenant_id, account_id)
        if not service:
            return {
                "success": False,
                "meet_link": None,
                "event_link": None,
                "error": "Calendar not connected"
            }

        tz_str = get_tenant_timezone(tenant_id, account_id)

        event = {
            "summary": title,
            "description": description,
            "start": {
                "dateTime": start_iso,
                "timeZone": tz_str,
            },
            "end": {
                "dateTime": end_iso,
                "timeZone": tz_str,
            },
            "attendees": [
                {"email": attendee_email}
            ],
            "extendedProperties": {
                "private": {
                    "session_id": session_id
                }
            } if session_id else {},
            "conferenceData": {
                "createRequest": {
                    "requestId": (
                        f"frosty-{start_iso}"
                        .replace(":", "-")
                        .replace("T", "-")
                    ),
                    "conferenceSolutionKey": {
                        "type": "hangoutsMeet"
                    }
                }
            },
            "reminders": {
                "useDefault": False,
                "overrides": [
                    {
                        "method": "email",
                        "minutes": 60
                    },
                    {
                        "method": "popup",
                        "minutes": 15
                    }
                ]
            },
            "guestsCanModifyEvent": False,
            "guestsCanSeeOtherGuests": False,
            "sendUpdates": "all"
        }

        created = service.events().insert(
            calendarId=_booking_calendar_id(tenant_id, account_id),
            body=event,
            conferenceDataVersion=1,
            sendUpdates="all"
        ).execute()

        # Extract Meet link
        meet_link = None
        conference = created.get(
            "conferenceData", {}
        )
        entry_points = conference.get(
            "entryPoints", []
        )
        for ep in entry_points:
            if ep.get("entryPointType") == "video":
                meet_link = ep.get("uri")
                break

        event_link = created.get("htmlLink")

        logger.info(
            "meeting_created title=%s "
            "attendee=%s meet=%s",
            title, attendee_email, meet_link
        )

        return {
            "success": True,
            "meet_link": meet_link,
            "event_link": event_link,
            "event_id": created.get("id", ""),
            "account_id": account_id,
            "error": None
        }

    except Exception as e:
        logger.error(
            "create_meeting failed: %s", e
        )
        return {
            "success": False,
            "meet_link": None,
            "event_link": None,
            "error": str(e)
        }


def get_todays_events(tenant_id: str) -> list:
    """Get all events for today."""
    try:
        from services.google_auth import (
            get_calendar_service
        )
        service = get_calendar_service(tenant_id)
        if not service:
            return []

        tz_str = get_tenant_timezone(tenant_id)
        tenant_tz = get_tenant_tzinfo(tz_str)
        now_local = datetime.now(tenant_tz)

        start = datetime(now_local.year, now_local.month, now_local.day, 0, 0, 0, tzinfo=tenant_tz)
        end = datetime(now_local.year, now_local.month, now_local.day, 23, 59, 59, tzinfo=tenant_tz)

        result = service.events().list(
            calendarId=_booking_calendar_id(tenant_id),
            timeMin=start.isoformat(),
            timeMax=end.isoformat(),
            singleEvents=True,
            orderBy="startTime"
        ).execute()

        return result.get("items", [])

    except Exception as e:
        logger.error(
            "get_todays_events failed: %s", e
        )
        return []


def find_event_by_attendee(
    tenant_id: str,
    attendee_email: str,
    days_ahead: int = 30
) -> dict | None:
    """
    Find the most recently scheduled
    upcoming event for an attendee email.
    Returns event dict or None.
    """
    try:
        from services.google_auth import (
            get_calendar_service
        )
        service = get_calendar_service(tenant_id)
        if not service:
            return None
        tz_str = get_tenant_timezone(tenant_id)
        tenant_tz = get_tenant_tzinfo(tz_str)
        now = datetime.now(tenant_tz)
        future = now + timedelta(
            days=days_ahead
        )
        
        result = service.events().list(
            calendarId=_booking_calendar_id(tenant_id),
            timeMin=now.isoformat(),
            timeMax=future.isoformat(),
            singleEvents=True,
            orderBy="startTime",
            q=attendee_email
        ).execute()
        
        events = result.get("items", [])
        
        # Filter events that have this
        # attendee or were created by Frosty
        frosty_events = []
        for event in events:
            attendees = event.get(
                "attendees", []
            )
            attendee_emails = [
                a.get("email", "")
                for a in attendees
            ]
            desc = event.get(
                "description", ""
            ) or ""
            
            if (
                attendee_email in attendee_emails
                or "Frosty" in desc
                or "frosty" in desc.lower()
            ):
                frosty_events.append(event)
        
        if frosty_events:
            logger.info(
                "find_event_by_attendee "
                "found=%d for=%s",
                len(frosty_events),
                attendee_email
            )
            return frosty_events[0]
        
        # Return first upcoming event
        # if no Frosty-specific event found
        if events:
            return events[0]
        
        return None
    
    except Exception as e:
        logger.error(
            "find_event_by_attendee "
            "failed: %s", e
        )
        return None


def delete_event(
    tenant_id: str,
    event_id: str
) -> dict:
    """
    Delete a Google Calendar event by ID.
    Sends cancellation to all attendees.
    
    Returns:
        success: bool
        error: str
    """
    try:
        from services.google_auth import (
            get_calendar_service
        )
        service = get_calendar_service(
            tenant_id
        )
        if not service:
            return {
                "success": False,
                "error": "Calendar not connected"
            }
        
        service.events().delete(
            calendarId=_booking_calendar_id(tenant_id),
            eventId=event_id,
            sendUpdates="all"
        ).execute()
        
        logger.info(
            "event_deleted event_id=%s "
            "tenant=%s",
            event_id, tenant_id
        )
        
        return {
            "success": True,
            "error": None
        }
    except Exception as e:
        logger.error(
            "delete_event failed: %s", e
        )
        return {
            "success": False,
            "error": str(e)
        }

def find_meeting_by_session(tenant_id: str, session_id: str) -> dict:
    """Find upcoming meeting for a session."""
    try:
        from services.google_auth import get_calendar_service
        service = get_calendar_service(tenant_id)
        if not service:
            return {"success": False, "error": "Not authenticated"}
            
        now = datetime.utcnow().isoformat() + 'Z'
        events = service.events().list(
            calendarId=_booking_calendar_id(tenant_id),
            timeMin=now,
            maxResults=50,
            singleEvents=True,
            orderBy='startTime',
            privateExtendedProperty=f'session_id={session_id}'
        ).execute()
        items = events.get('items', [])
        if not items:
            return {"success": False, "error": "No upcoming meeting found"}
        event = items[0]
        return {
            "success": True,
            "event_id": event['id'],
            "title": event.get('summary', ''),
            "start": event['start'].get('dateTime', ''),
            "attendees": [
                a['email']
                for a in event.get('attendees', [])
            ]
        }
    except Exception as e:
        logger.error("find_meeting_by_session failed: %s", e)
        return {"success": False, "error": str(e)}

def cancel_meeting(tenant_id: str, event_id: str) -> dict:
    """Cancel a meeting by event ID."""
    try:
        from services.google_auth import get_calendar_service
        service = get_calendar_service(tenant_id)
        if not service:
            return {"success": False, "error": "Not authenticated"}
        service.events().delete(
            calendarId=_booking_calendar_id(tenant_id),
            eventId=event_id,
            sendUpdates='all'
        ).execute()
        return {"success": True}
    except Exception as e:
        logger.error("cancel_meeting failed: %s", e)
        return {"success": False, "error": str(e)}
