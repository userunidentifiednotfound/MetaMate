"""Meeting session lifecycle manager: duplicate prevention, retries, WebSockets, and emergency stop."""

from __future__ import annotations

import asyncio
from typing import Any, Callable, Coroutine, Optional

from fastapi import WebSocket

from .browser_automation import PlaywrightMeetingAutomation
from .database import Database, utc_now_iso
from .security import validate_meeting_url


class WebSocketHub:
    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._connections.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self._connections.discard(ws)

    async def broadcast(self, event: str, payload: Any) -> None:
        dead: list[WebSocket] = []
        message = {"event": event, "payload": payload, "timestamp": utc_now_iso()}
        for ws in list(self._connections):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._connections.discard(ws)


class MeetingSessionManager:
    def __init__(
        self,
        db: Database,
        ws_hub: WebSocketHub,
        automation: Optional[PlaywrightMeetingAutomation] = None,
    ) -> None:
        self.db = db
        self.ws_hub = ws_hub
        self.automation = automation or PlaywrightMeetingAutomation()
        self._active_tasks: dict[str, asyncio.Task[Any]] = {}
        self._stop_events: dict[str, asyncio.Event] = {}

    def is_session_active(self, meeting_id: str) -> bool:
        task = self._active_tasks.get(meeting_id)
        return task is not None and not task.done()

    def has_duplicate_active_url(self, normalized_url: str, exclude_id: Optional[str] = None) -> bool:
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT id FROM meetings
                WHERE normalized_meet_link = ?
                AND status IN ('Scheduled', 'In Progress')
                """,
                (normalized_url,),
            ).fetchall()
        return any(r["id"] != exclude_id for r in rows)

    def get_meeting(self, meeting_id: str) -> Optional[dict[str, Any]]:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
        return self.db.map_meeting(row) if row else None

    async def launch_session(
        self,
        meeting_id: str,
        *,
        trigger: str = "manual",
        max_retries: int = 2,
        runner_override: Optional[Callable[..., Coroutine[Any, Any, str]]] = None,
    ) -> dict[str, Any]:
        meeting = self.get_meeting(meeting_id)
        if not meeting:
            raise KeyError("Meeting not found.")
        if meeting["status"] == "Cancelled":
            raise ValueError("Cannot launch a cancelled meeting.")
        if self.is_session_active(meeting_id) or meeting["status"] == "In Progress":
            raise RuntimeError("Duplicate session prevented: meeting is already in progress.")

        validation = validate_meeting_url(meeting["meetLink"])
        if not validation.valid:
            self._update_meeting_state(meeting_id, "Failed", "Failed", last_error=validation.reason)
            evt = self.db.log_event(meeting_id, "connection_failed", validation.reason or "Invalid URL", "error")
            await self.ws_hub.broadcast("meeting:event", evt)
            raise ValueError(validation.reason or "Invalid Meet URL.")

        settings = self.db.get_agent_settings()
        if settings["requireHumanApproval"] and not meeting["humanApproved"]:
            raise PermissionError("Human approval is required before launching this meeting session.")

        # Check concurrent session lock on the same Meet link
        with self.db.connect() as conn:
            concurrent = conn.execute(
                "SELECT id FROM meetings WHERE normalized_meet_link = ? AND status = 'In Progress' AND id != ?",
                (validation.normalized_url, meeting_id),
            ).fetchone()
        if concurrent:
            raise RuntimeError("Duplicate active session detected for this Google Meet link.")

        stop_event = asyncio.Event()
        self._stop_events[meeting_id] = stop_event
        self._update_meeting_state(meeting_id, "In Progress", "Launching", started_at=utc_now_iso())
        evt = self.db.log_event(
            meeting_id,
            "browser_launched",
            f"Launching session for {meeting['company']} as '{settings['displayName']}' ({trigger}).",
            "info",
        )
        await self.ws_hub.broadcast("meeting:event", evt)
        updated = self.get_meeting(meeting_id)
        await self.ws_hub.broadcast("meeting:updated", updated)

        async def _run_with_retries() -> None:
            runner = runner_override or self.automation.attend_meeting
            attempt = 0
            last_exc: Optional[Exception] = None
            while attempt <= max_retries and not stop_event.is_set():
                attempt += 1
                try:
                    async def on_status(conn_status: str, message: str) -> None:
                        severity = (
                            "warning"
                            if conn_status in ("Waiting Room", "Disconnected")
                            else "error"
                            if conn_status == "Failed"
                            else "success"
                            if conn_status in ("Connected", "Ended")
                            else "info"
                        )
                        event_type = (
                            "waiting_room_entered"
                            if conn_status == "Waiting Room"
                            else "admitted_to_meeting"
                            if conn_status == "Connected"
                            else "connection_failed"
                            if conn_status == "Failed"
                            else "session_completed"
                            if conn_status == "Ended"
                            else "manual_stop"
                        )
                        self._update_meeting_state(meeting_id, "In Progress", conn_status)
                        log_item = self.db.log_event(meeting_id, event_type, message, severity)
                        await self.ws_hub.broadcast("meeting:event", log_item)
                        await self.ws_hub.broadcast("meeting:updated", self.get_meeting(meeting_id))

                    final_conn = await runner(
                        meeting_id=meeting_id,
                        meet_url=validation.normalized_url,
                        display_name=settings["displayName"],
                        max_duration_minutes=min(
                            settings["maxDurationMinutes"], meeting["durationMinutes"]
                        ),
                        stop_event=stop_event,
                        on_status=on_status,
                    )
                    final_status = "Failed" if final_conn == "Failed" else "Completed"
                    self._update_meeting_state(
                        meeting_id, final_status, final_conn, ended_at=utc_now_iso()
                    )
                    await self.ws_hub.broadcast("meeting:updated", self.get_meeting(meeting_id))
                    return
                except Exception as exc:
                    last_exc = exc
                    if attempt <= max_retries and not stop_event.is_set():
                        retry_log = self.db.log_event(
                            meeting_id,
                            "connection_retry",
                            f"Network/browser error ({exc}); retrying attempt {attempt}/{max_retries}...",
                            "warning",
                        )
                        await self.ws_hub.broadcast("meeting:event", retry_log)
                        await asyncio.sleep(min(2 * attempt, 5))
                    else:
                        break

            if last_exc is not None:
                self._update_meeting_state(
                    meeting_id, "Failed", "Failed", ended_at=utc_now_iso(), last_error=str(last_exc)
                )
                err_log = self.db.log_event(
                    meeting_id,
                    "connection_failed",
                    f"Session failed after retries: {last_exc}",
                    "error",
                )
                await self.ws_hub.broadcast("meeting:event", err_log)
                await self.ws_hub.broadcast("meeting:updated", self.get_meeting(meeting_id))

        task = asyncio.create_task(_run_with_retries())
        self._active_tasks[meeting_id] = task
        task.add_done_callback(lambda _t: self._cleanup_task(meeting_id))
        return updated  # type: ignore[return-value]

    def _cleanup_task(self, meeting_id: str) -> None:
        self._active_tasks.pop(meeting_id, None)
        self._stop_events.pop(meeting_id, None)

    async def stop_session(self, meeting_id: str, emergency: bool = False) -> Optional[dict[str, Any]]:
        stop_event = self._stop_events.get(meeting_id)
        if stop_event:
            stop_event.set()
        task = self._active_tasks.get(meeting_id)
        if task and not task.done():
            try:
                await asyncio.wait_for(task, timeout=2.0)
            except asyncio.TimeoutError:
                task.cancel()

        meeting = self.get_meeting(meeting_id)
        if not meeting:
            return None

        self._update_meeting_state(
            meeting_id,
            "Completed" if meeting["status"] == "In Progress" else meeting["status"],
            "Disconnected" if emergency else "Ended",
            ended_at=utc_now_iso(),
        )
        evt = self.db.log_event(
            meeting_id,
            "emergency_disconnect" if emergency else "manual_stop",
            f"{'Emergency disconnect' if emergency else 'Manual stop'} executed for {meeting['company']}.",
            "warning",
        )
        await self.ws_hub.broadcast("meeting:event", evt)
        updated = self.get_meeting(meeting_id)
        await self.ws_hub.broadcast("meeting:updated", updated)
        return updated

    async def emergency_stop_all(self) -> int:
        active_ids = list(self._stop_events.keys())
        with self.db.connect() as conn:
            rows = conn.execute("SELECT id FROM meetings WHERE status = 'In Progress'").fetchall()
            for r in rows:
                if r["id"] not in active_ids:
                    active_ids.append(r["id"])
            conn.execute("UPDATE agent_settings SET auto_attend_enabled = 0, updated_at = ? WHERE id = 1", (utc_now_iso(),))

        for mid in active_ids:
            await self.stop_session(mid, emergency=True)

        await self.ws_hub.broadcast("session:emergency_stop", {"count": len(active_ids)})
        return len(active_ids)

    def _update_meeting_state(
        self,
        meeting_id: str,
        status: str,
        connection_status: str,
        *,
        started_at: Optional[str] = None,
        ended_at: Optional[str] = None,
        last_error: Optional[str] = None,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE meetings
                SET status = ?,
                    connection_status = ?,
                    started_at = COALESCE(?, started_at),
                    ended_at = COALESCE(?, ended_at),
                    last_error = ?
                WHERE id = ?
                """,
                (status, connection_status, started_at, ended_at, last_error, meeting_id),
            )
