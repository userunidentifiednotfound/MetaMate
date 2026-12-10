"""Automated test suite covering all 10 MetaMate Phase 2 test scenarios."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from cryptography.fernet import Fernet

from app.auth import GoogleOAuthManager
from app.calendar_service import CalendarSyncService
from app.database import Database
from app.preparation import generate_pre_meeting_briefing
from app.scheduler import MeetingScheduler
from app.security import TokenCipher, validate_meeting_url
from app.session_manager import MeetingSessionManager, WebSocketHub


@pytest.fixture()
def env_setup(tmp_path: Path):
    db = Database(str(tmp_path / "test_metamate.db"))
    cipher = TokenCipher(Fernet.generate_key().decode("utf-8"))
    oauth = GoogleOAuthManager(db, cipher)
    calendar = CalendarSyncService(db, oauth)
    ws_hub = WebSocketHub()
    manager = MeetingSessionManager(db, ws_hub)
    scheduler = MeetingScheduler(db, calendar, manager)
    return db, cipher, oauth, calendar, manager, scheduler


def test_01_google_calendar_connection_encrypts_refresh_token(env_setup):
    db, cipher, oauth, _, _, _ = env_setup
    raw_refresh_token = "1//0gEXAMPLE_REFRESH_TOKEN_SECRET"
    oauth.store_refresh_token(
        "elena.vance@metamate.ai",
        raw_refresh_token,
        ["https://www.googleapis.com/auth/calendar.events.readonly"],
    )

    status = oauth.connection_status()
    assert status["connected"] is True
    assert status["accountEmail"] == "elena.vance@metamate.ai"

    with db.connect() as conn:
        row = conn.execute("SELECT encrypted_refresh_token FROM oauth_tokens WHERE id = 1").fetchone()
    assert row is not None
    assert row["encrypted_refresh_token"] != raw_refresh_token
    assert cipher.decrypt(row["encrypted_refresh_token"]) == raw_refresh_token


def test_02_calendar_event_synchronization_extracts_meet_links(env_setup):
    _, _, _, calendar, _, _ = env_setup
    sample_google_events = [
        {
            "id": "gevt-1",
            "summary": "Acme SaaS Product Walkthrough",
            "organizer": {"email": "sales@metamate.ai"},
            "attendees": [{"email": "buyer@acme.io"}, {"email": "sales@metamate.ai"}],
            "start": {"dateTime": "2026-12-15T15:00:00Z", "timeZone": "UTC"},
            "end": {"dateTime": "2026-12-15T15:30:00Z", "timeZone": "UTC"},
            "hangoutLink": "https://meet.google.com/abc-defg-hij",
            "description": "Review enterprise workflow platform",
        },
        {
            "id": "gevt-2",
            "summary": "Internal Coffee Chat (No Meet)",
            "organizer": {"email": "sales@metamate.ai"},
            "start": {"dateTime": "2026-12-15T16:00:00Z", "timeZone": "UTC"},
            "end": {"dateTime": "2026-12-15T16:30:00Z", "timeZone": "UTC"},
        },
    ]

    synced = calendar.sync_events(raw_events_override=sample_google_events)
    assert len(synced) == 2
    assert synced[0]["meetLink"] == "https://meet.google.com/abc-defg-hij"
    assert synced[1]["meetLink"] is None

    selected = calendar.set_event_attendance(synced[0]["id"], True, "Sales Manager")
    assert selected["selectedForAttendance"] is True
    assert selected["scheduledMeetingId"] is not None


def test_03_manual_meet_link_validation_and_domain_restriction():
    ok = validate_meeting_url("https://meet.google.com/crx-mnhq-vtp")
    assert ok.valid is True
    assert ok.domain == "meet.google.com"

    bad_domain = validate_meeting_url("https://evil.example.com/crx-mnhq-vtp")
    assert bad_domain.valid is False

    bad_scheme = validate_meeting_url("http://meet.google.com/crx-mnhq-vtp")
    assert bad_scheme.valid is False


def test_04_meeting_scheduled_for_future_time_not_launched_early(env_setup):
    db, _, _, _, _, scheduler = env_setup
    future_iso = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-fut', 'Future Demo', 'Acme', 'https://meet.google.com/fut-ures-abc',
                'https://meet.google.com/fut-ures-abc', ?, 'UTC', 30, 'Scheduled', 'Idle',
                'Sales Manager', 'Demo', 'manual', 1, 1, ?)
            """,
            (future_iso, future_iso),
        )

    launched = asyncio.run(scheduler.check_scheduled_meetings())
    assert launched == []


def test_05_automatic_meeting_launch_at_scheduled_time(env_setup):
    db, _, _, _, manager, scheduler = env_setup
    now = datetime.now(timezone.utc)
    due_iso = (now - timedelta(seconds=10)).isoformat()

    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-due', 'Due Demo', 'Crestline', 'https://meet.google.com/due-demo-xyz',
                'https://meet.google.com/due-demo-xyz', ?, 'UTC', 30, 'Scheduled', 'Idle',
                'Sales Manager', 'Demo', 'manual', 1, 1, ?)
            """,
            (due_iso, due_iso),
        )

    async def fake_runner(**kwargs: Any) -> str:
        await kwargs["on_status"]("Connected", "Connected transparently.")
        return "Ended"

    async def _run():
        await manager.launch_session("mtg-due", trigger="scheduler", runner_override=fake_runner)
        await asyncio.sleep(0.05)

    asyncio.run(_run())
    updated = manager.get_meeting("mtg-due")
    assert updated is not None
    assert updated["status"] == "Completed"
    assert updated["connectionStatus"] == "Ended"


def test_06_waiting_room_handling_respects_admission(env_setup):
    db, _, _, _, manager, _ = env_setup
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-wait', 'Waiting Room Test', 'Meridian', 'https://meet.google.com/wai-ting-rmx',
                'https://meet.google.com/wai-ting-rmx', ?, 'UTC', 30, 'Scheduled', 'Idle',
                'Product Specialist', 'Review', 'manual', 1, 1, ?)
            """,
            (now_iso, now_iso),
        )

    observed_states: list[str] = []

    async def waiting_room_runner(**kwargs: Any) -> str:
        await kwargs["on_status"]("Waiting Room", "Waiting for host admission.")
        observed_states.append("Waiting Room")
        await kwargs["on_status"]("Connected", "Host admitted MetaMate AI Representative.")
        observed_states.append("Connected")
        return "Ended"

    async def _run():
        await manager.launch_session("mtg-wait", runner_override=waiting_room_runner)
        await asyncio.sleep(0.05)

    asyncio.run(_run())
    assert observed_states == ["Waiting Room", "Connected"]


def test_07_failed_meeting_connection_logs_error_and_marks_failed(env_setup):
    db, _, _, _, manager, _ = env_setup
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-fail', 'Network Failure Test', 'Halcyon', 'https://meet.google.com/fai-lure-net',
                'https://meet.google.com/fai-lure-net', ?, 'UTC', 30, 'Scheduled', 'Idle',
                'Sales Manager', 'Demo', 'manual', 1, 1, ?)
            """,
            (now_iso, now_iso),
        )

    async def failing_runner(**_kwargs: Any) -> str:
        raise ConnectionError("Simulated transient network timeout")

    async def _run():
        await manager.launch_session("mtg-fail", max_retries=0, runner_override=failing_runner)
        await asyncio.sleep(0.05)

    asyncio.run(_run())
    failed = manager.get_meeting("mtg-fail")
    assert failed is not None
    assert failed["status"] == "Failed"
    assert failed["connectionStatus"] == "Failed"
    assert "network timeout" in (failed["lastError"] or "").lower()


def test_08_duplicate_meeting_prevention(env_setup):
    db, _, _, _, manager, _ = env_setup
    now_iso = datetime.now(timezone.utc).isoformat()
    url = "https://meet.google.com/dup-meet-chk"
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-dup1', 'First Session', 'Kestrel', ?, ?, ?, 'UTC', 30,
                'Scheduled', 'Idle', 'Sales Manager', 'Demo', 'manual', 1, 1, ?)
            """,
            (url, url, now_iso, now_iso),
        )

    assert manager.has_duplicate_active_url(url) is True


def test_09_manual_agent_termination_and_emergency_stop(env_setup):
    db, _, _, _, manager, _ = env_setup
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, meet_link, normalized_meet_link, date_time,
                time_zone, duration_minutes, status, connection_status, agent_role,
                purpose, source, auto_attend, human_approved, created_at
            ) VALUES ('mtg-stop', 'Manual Stop Test', 'Northstar', 'https://meet.google.com/sto-pnow-xyz',
                'https://meet.google.com/sto-pnow-xyz', ?, 'UTC', 30, 'Scheduled', 'Idle',
                'Sales Manager', 'Demo', 'manual', 1, 1, ?)
            """,
            (now_iso, now_iso),
        )

    async def long_running_session(**kwargs: Any) -> str:
        await kwargs["on_status"]("Connected", "Session live.")
        await kwargs["stop_event"].wait()
        return "Disconnected"

    async def _run():
        await manager.launch_session("mtg-stop", runner_override=long_running_session)
        await asyncio.sleep(0.05)
        stopped = await manager.stop_session("mtg-stop", emergency=True)
        return stopped

    stopped_meeting = asyncio.run(_run())
    assert stopped_meeting is not None
    assert stopped_meeting["connectionStatus"] == "Disconnected"
    assert stopped_meeting["status"] == "Completed"


def test_10_calendar_disconnection_clears_tokens_and_cached_events(env_setup):
    _, _, oauth, calendar, _, _ = env_setup
    oauth.store_refresh_token(
        "elena.vance@metamate.ai",
        "1//0gTOKEN_TO_PURGE",
        ["https://www.googleapis.com/auth/calendar.events.readonly"],
    )
    calendar.sync_events(
        raw_events_override=[
            {
                "id": "gevt-purge",
                "summary": "Sync To Clear",
                "organizer": {"email": "sales@metamate.ai"},
                "start": {"dateTime": "2026-12-20T10:00:00Z", "timeZone": "UTC"},
                "end": {"dateTime": "2026-12-20T10:30:00Z", "timeZone": "UTC"},
                "hangoutLink": "https://meet.google.com/pur-geev-ent",
            }
        ]
    )
    assert len(calendar.list_events()) == 1

    oauth.disconnect()
    assert oauth.connection_status()["connected"] is False
    assert calendar.list_events() == []
