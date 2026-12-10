"""SQLite persistence layer with strictly parameterized queries."""

from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator, Optional

from .config import settings


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path or settings.db_path
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                PRAGMA journal_mode = WAL;

                CREATE TABLE IF NOT EXISTS oauth_tokens (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    account_email TEXT NOT NULL,
                    encrypted_refresh_token TEXT NOT NULL,
                    scopes_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS agent_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    display_name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    voice_profile TEXT NOT NULL,
                    preferred_language TEXT NOT NULL,
                    introduction_message TEXT NOT NULL,
                    participation_mode TEXT NOT NULL,
                    max_duration_minutes INTEGER NOT NULL,
                    auto_attend_enabled INTEGER NOT NULL,
                    require_human_approval INTEGER NOT NULL,
                    active INTEGER NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS calendar_events (
                    id TEXT PRIMARY KEY,
                    google_event_id TEXT UNIQUE NOT NULL,
                    title TEXT NOT NULL,
                    organizer TEXT NOT NULL,
                    attendees_json TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    time_zone TEXT NOT NULL,
                    meet_link TEXT,
                    description TEXT NOT NULL DEFAULT '',
                    selected_for_attendance INTEGER NOT NULL DEFAULT 0,
                    synced_at TEXT NOT NULL,
                    scheduled_meeting_id TEXT
                );

                CREATE TABLE IF NOT EXISTS meetings (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    company TEXT NOT NULL,
                    company_website TEXT NOT NULL DEFAULT '',
                    organizer TEXT NOT NULL DEFAULT '',
                    attendees_json TEXT NOT NULL DEFAULT '[]',
                    meet_link TEXT NOT NULL,
                    normalized_meet_link TEXT NOT NULL,
                    date_time TEXT NOT NULL,
                    time_zone TEXT NOT NULL DEFAULT 'UTC',
                    duration_minutes INTEGER NOT NULL DEFAULT 30,
                    status TEXT NOT NULL,
                    connection_status TEXT NOT NULL,
                    agent_role TEXT NOT NULL,
                    purpose TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'manual',
                    calendar_event_id TEXT,
                    auto_attend INTEGER NOT NULL DEFAULT 1,
                    human_approved INTEGER NOT NULL DEFAULT 1,
                    started_at TEXT,
                    ended_at TEXT,
                    last_error TEXT,
                    briefing_json TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS meeting_events (
                    id TEXT PRIMARY KEY,
                    meeting_id TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    message TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            existing = conn.execute("SELECT id FROM agent_settings WHERE id = 1").fetchone()
            if not existing:
                conn.execute(
                    """
                    INSERT INTO agent_settings (
                        id, display_name, role, voice_profile, preferred_language,
                        introduction_message, participation_mode, max_duration_minutes,
                        auto_attend_enabled, require_human_approval, active, updated_at
                    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "MetaMate AI Representative",
                        "Sales Manager",
                        "Clear Neutral (US)",
                        "English (US)",
                        "Hello, I am MetaMate, an AI sales and product demonstration representative joining with your permission.",
                        "Transparent Attendee",
                        45,
                        1,
                        0,
                        1,
                        utc_now_iso(),
                    ),
                )

    def log_event(
        self, meeting_id: str, event_type: str, message: str, severity: str = "info"
    ) -> dict[str, Any]:
        evt = {
            "id": f"evt-{uuid.uuid4().hex[:8]}",
            "meetingId": meeting_id,
            "eventType": event_type,
            "message": message,
            "severity": severity,
            "createdAt": utc_now_iso(),
        }
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO meeting_events (id, meeting_id, event_type, message, severity, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    evt["id"],
                    evt["meetingId"],
                    evt["eventType"],
                    evt["message"],
                    evt["severity"],
                    evt["createdAt"],
                ),
            )
        return evt

    def get_agent_settings(self) -> dict[str, Any]:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM agent_settings WHERE id = 1").fetchone()
        assert row is not None
        return {
            "displayName": row["display_name"],
            "role": row["role"],
            "voiceProfile": row["voice_profile"],
            "preferredLanguage": row["preferred_language"],
            "introductionMessage": row["introduction_message"],
            "participationMode": row["participation_mode"],
            "maxDurationMinutes": row["max_duration_minutes"],
            "autoAttendEnabled": bool(row["auto_attend_enabled"]),
            "requireHumanApproval": bool(row["require_human_approval"]),
            "active": bool(row["active"]),
        }

    def list_logs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM meeting_events ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [
            {
                "id": r["id"],
                "meetingId": r["meeting_id"],
                "eventType": r["event_type"],
                "message": r["message"],
                "severity": r["severity"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]

    @staticmethod
    def map_meeting(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "title": row["title"],
            "company": row["company"],
            "companyWebsite": row["company_website"],
            "organizer": row["organizer"],
            "attendees": json.loads(row["attendees_json"] or "[]"),
            "meetLink": row["meet_link"],
            "dateTime": row["date_time"],
            "timeZone": row["time_zone"],
            "durationMinutes": row["duration_minutes"],
            "status": row["status"],
            "connectionStatus": row["connection_status"],
            "agentRole": row["agent_role"],
            "purpose": row["purpose"],
            "source": row["source"],
            "calendarEventId": row["calendar_event_id"],
            "autoAttend": bool(row["auto_attend"]),
            "humanApproved": bool(row["human_approved"]),
            "startedAt": row["started_at"],
            "endedAt": row["ended_at"],
            "lastError": row["last_error"],
            "briefing": json.loads(row["briefing_json"]) if row["briefing_json"] else None,
        }
