"""APScheduler background meeting scheduler for calendar sync, pre-meeting briefings, and auto-join."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from .calendar_service import CalendarSyncService
from .database import Database
from .preparation import generate_pre_meeting_briefing
from .session_manager import MeetingSessionManager


class MeetingScheduler:
    def __init__(
        self,
        db: Database,
        calendar_service: CalendarSyncService,
        session_manager: MeetingSessionManager,
    ) -> None:
        self.db = db
        self.calendar_service = calendar_service
        self.session_manager = session_manager
        self.scheduler = AsyncIOScheduler(timezone="UTC")

    def start(self) -> None:
        if not self.scheduler.running:
            self.scheduler.add_job(
                self.check_scheduled_meetings,
                "interval",
                seconds=15,
                id="metamate_meeting_dispatch",
                replace_existing=True,
            )
            self.scheduler.add_job(
                self.sync_calendar_if_connected,
                "interval",
                minutes=5,
                id="metamate_calendar_sync",
                replace_existing=True,
            )
            self.scheduler.start()

    def shutdown(self) -> None:
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)

    async def sync_calendar_if_connected(self) -> None:
        try:
            if self.calendar_service.oauth.connection_status()["connected"]:
                events = self.calendar_service.sync_events()
                await self.session_manager.ws_hub.broadcast("calendar:synced", {"events": events})
        except Exception:
            pass

    async def check_scheduled_meetings(self, now_override: Optional[datetime] = None) -> list[str]:
        settings = self.db.get_agent_settings()
        if not settings["active"] or not settings["autoAttendEnabled"]:
            return []

        now = now_override or datetime.now(timezone.utc)
        launched_ids: list[str] = []

        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM meetings WHERE status = 'Scheduled' AND auto_attend = 1"
            ).fetchall()

        for row in rows:
            meeting = self.db.map_meeting(row)
            try:
                scheduled_dt = datetime.fromisoformat(meeting["dateTime"])
                if scheduled_dt.tzinfo is None:
                    scheduled_dt = scheduled_dt.replace(tzinfo=timezone.utc)
            except ValueError:
                continue

            seconds_until_start = (scheduled_dt - now).total_seconds()

            # Pre-meeting preparation 5 minutes prior
            if 0 < seconds_until_start <= 300 and meeting["connectionStatus"] == "Idle":
                briefing = meeting["briefing"] or generate_pre_meeting_briefing(
                    meeting_id=meeting["id"],
                    company=meeting["company"],
                    company_website=meeting["companyWebsite"],
                    purpose=meeting["purpose"],
                    role=meeting["agentRole"],
                    display_name=settings["displayName"],
                    intro_template=settings["introductionMessage"],
                )
                with self.db.connect() as conn:
                    conn.execute(
                        "UPDATE meetings SET connection_status = 'Preparing', briefing_json = ? WHERE id = ?",
                        (json.dumps(briefing), meeting["id"]),
                    )
                self.db.log_event(
                    meeting["id"],
                    "briefing_prepared",
                    f"Automated pre-meeting briefing ready for {meeting['company']}.",
                    "info",
                )

            # Launch at scheduled start time (within 120s catch-up window)
            if -120 <= seconds_until_start <= 0:
                if settings["requireHumanApproval"] and not meeting["humanApproved"]:
                    continue
                if not self.session_manager.is_session_active(meeting["id"]):
                    await self.session_manager.launch_session(meeting["id"], trigger="scheduler")
                    launched_ids.append(meeting["id"])

        return launched_ids
