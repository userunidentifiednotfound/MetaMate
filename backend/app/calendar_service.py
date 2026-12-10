"""Google Calendar synchronization and Meet link extraction service."""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from googleapiclient.discovery import build

from .auth import GoogleOAuthManager
from .database import Database, utc_now_iso
from .preparation import generate_pre_meeting_briefing
from .security import validate_meeting_url

MEET_URL_IN_TEXT_RE = re.compile(r"https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}", re.IGNORECASE)


def extract_google_meet_link(event: dict[str, Any]) -> Optional[str]:
    hangout_link = event.get("hangoutLink")
    if isinstance(hangout_link, str):
        v = validate_meeting_url(hangout_link)
        if v.valid:
            return v.normalized_url

    conf = event.get("conferenceData") or {}
    for entry in conf.get("entryPoints") or []:
        uri = entry.get("uri")
        if isinstance(uri, str) and "meet.google.com" in uri:
            v = validate_meeting_url(uri)
            if v.valid:
                return v.normalized_url

    text_pool = f"{event.get('location', '')} {event.get('description', '')}"
    match = MEET_URL_IN_TEXT_RE.search(text_pool)
    if match:
        v = validate_meeting_url(match.group(0))
        if v.valid:
            return v.normalized_url
    return None


class CalendarSyncService:
    def __init__(self, db: Database, oauth: GoogleOAuthManager) -> None:
        self.db = db
        self.oauth = oauth

    def sync_events(self, raw_events_override: Optional[list[dict[str, Any]]] = None) -> list[dict[str, Any]]:
        if raw_events_override is not None:
            raw_items = raw_events_override
        else:
            creds = self.oauth.get_credentials()
            if not creds:
                raise PermissionError("Google Calendar is not connected.")
            service = build("calendar", "v3", credentials=creds, cache_discovery=False)
            now = datetime.now(timezone.utc)
            time_min = now.isoformat()
            time_max = (now + timedelta(days=30)).isoformat()
            result = (
                service.events()
                .list(
                    calendarId="primary",
                    timeMin=time_min,
                    timeMax=time_max,
                    singleEvents=True,
                    orderBy="startTime",
                    maxResults=50,
                )
                .execute()
            )
            raw_items = result.get("items", [])

        synced_at = utc_now_iso()
        meet_count = 0

        with self.db.connect() as conn:
            for ev in raw_items:
                if ev.get("status") == "cancelled":
                    continue
                google_event_id = str(ev.get("id") or "")
                if not google_event_id:
                    continue
                start_obj = ev.get("start") or {}
                end_obj = ev.get("end") or {}
                start_time = start_obj.get("dateTime") or start_obj.get("date") or ""
                end_time = end_obj.get("dateTime") or end_obj.get("date") or ""
                if not start_time:
                    continue

                organizer_obj = ev.get("organizer") or {}
                organizer = organizer_obj.get("displayName") or organizer_obj.get("email") or "Unknown"
                attendees = [
                    a.get("email") or a.get("displayName")
                    for a in (ev.get("attendees") or [])
                    if a.get("email") or a.get("displayName")
                ]
                meet_link = extract_google_meet_link(ev)
                if meet_link:
                    meet_count += 1

                local_id = f"cal-{hashlib.sha256(google_event_id.encode('utf-8')).hexdigest()[:12]}"
                conn.execute(
                    """
                    INSERT INTO calendar_events (
                        id, google_event_id, title, organizer, attendees_json,
                        start_time, end_time, time_zone, meet_link, description,
                        selected_for_attendance, synced_at, scheduled_meeting_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
                    ON CONFLICT(google_event_id) DO UPDATE SET
                        title = excluded.title,
                        organizer = excluded.organizer,
                        attendees_json = excluded.attendees_json,
                        start_time = excluded.start_time,
                        end_time = excluded.end_time,
                        time_zone = excluded.time_zone,
                        meet_link = excluded.meet_link,
                        description = excluded.description,
                        synced_at = excluded.synced_at
                    """,
                    (
                        local_id,
                        google_event_id,
                        str(ev.get("summary") or "Untitled Calendar Event"),
                        organizer,
                        json.dumps(attendees),
                        start_time,
                        end_time,
                        start_obj.get("timeZone") or "UTC",
                        meet_link,
                        str(ev.get("description") or "")[:1000],
                        synced_at,
                    ),
                )

        events = self.list_events()
        self.db.log_event(
            "calendar-sync",
            "calendar_synced",
            f"Synchronized {len(events)} Google Calendar event(s) ({meet_count} with Meet links).",
            "success",
        )
        return events

    def list_events(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM calendar_events ORDER BY start_time ASC").fetchall()
        return [
            {
                "id": r["id"],
                "googleEventId": r["google_event_id"],
                "title": r["title"],
                "organizer": r["organizer"],
                "attendees": json.loads(r["attendees_json"] or "[]"),
                "startTime": r["start_time"],
                "endTime": r["end_time"],
                "timeZone": r["time_zone"],
                "meetLink": r["meet_link"],
                "description": r["description"],
                "selectedForAttendance": bool(r["selected_for_attendance"]),
                "syncedAt": r["synced_at"],
                "scheduledMeetingId": r["scheduled_meeting_id"],
            }
            for r in rows
        ]

    def set_event_attendance(self, event_id: str, selected: bool, agent_role: Optional[str] = None) -> dict[str, Any]:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM calendar_events WHERE id = ?", (event_id,)).fetchone()
            if not row:
                raise KeyError("Calendar event not found.")

            if selected:
                meet_link = row["meet_link"]
                if not meet_link:
                    raise ValueError("Calendar event does not have a valid Google Meet link.")
                validation = validate_meeting_url(meet_link)
                if not validation.valid:
                    raise ValueError(validation.reason or "Invalid Meet URL.")

                existing_dup = conn.execute(
                    """
                    SELECT id FROM meetings
                    WHERE normalized_meet_link = ?
                    AND status IN ('Scheduled', 'In Progress')
                    """,
                    (validation.normalized_url,),
                ).fetchone()
                if existing_dup and existing_dup["id"] != row["scheduled_meeting_id"]:
                    raise RuntimeError("Duplicate meeting prevented for this Google Meet link.")

                settings = self.db.get_agent_settings()
                meeting_id = row["scheduled_meeting_id"] or f"mtg-{uuid.uuid4().hex[:8]}"
                attendees = json.loads(row["attendees_json"] or "[]")
                company_name = row["title"]
                role = agent_role or settings["role"]
                briefing = generate_pre_meeting_briefing(
                    meeting_id=meeting_id,
                    company=company_name,
                    company_website="",
                    purpose=row["description"] or row["title"],
                    role=role,
                    display_name=settings["displayName"],
                    intro_template=settings["introductionMessage"],
                )

                conn.execute(
                    """
                    INSERT OR REPLACE INTO meetings (
                        id, title, company, company_website, organizer, attendees_json,
                        meet_link, normalized_meet_link, date_time, time_zone, duration_minutes,
                        status, connection_status, agent_role, purpose, source, calendar_event_id,
                        auto_attend, human_approved, briefing_json, created_at
                    ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, 30, 'Scheduled', 'Idle', ?, ?, 'google_calendar', ?, 1, ?, ?, ?)
                    """,
                    (
                        meeting_id,
                        row["title"],
                        company_name,
                        row["organizer"],
                        json.dumps(attendees),
                        validation.normalized_url,
                        validation.normalized_url,
                        row["start_time"][:16],
                        row["time_zone"],
                        role,
                        row["description"] or row["title"],
                        event_id,
                        0 if settings["requireHumanApproval"] else 1,
                        json.dumps(briefing),
                        utc_now_iso(),
                    ),
                )
                conn.execute(
                    "UPDATE calendar_events SET selected_for_attendance = 1, scheduled_meeting_id = ? WHERE id = ?",
                    (meeting_id, event_id),
                )
                self.db.log_event(
                    meeting_id,
                    "session_scheduled",
                    f"Selected Google Calendar meeting '{row['title']}' for MetaMate attendance.",
                    "success",
                )
            else:
                conn.execute(
                    "UPDATE calendar_events SET selected_for_attendance = 0 WHERE id = ?", (event_id,)
                )
                if row["scheduled_meeting_id"]:
                    conn.execute(
                        "UPDATE meetings SET status = 'Cancelled', auto_attend = 0 WHERE id = ? AND status = 'Scheduled'",
                        (row["scheduled_meeting_id"],),
                    )

        return next(e for e in self.list_events() if e["id"] == event_id)
