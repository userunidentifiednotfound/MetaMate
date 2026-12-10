"""MetaMate Phase 2 FastAPI application entrypoint."""

from __future__ import annotations

import json
import uuid
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .auth import GoogleOAuthManager
from .calendar_service import CalendarSyncService
from .config import settings
from .database import Database, utc_now_iso
from .preparation import generate_pre_meeting_briefing
from .scheduler import MeetingScheduler
from .security import TokenCipher, ensure_transparent_ai_introduction, validate_meeting_url
from .session_manager import MeetingSessionManager, WebSocketHub
from .live_meeting_runner import LiveMeetingOrchestrator, probe_live_diagnostics

db = Database()
cipher = TokenCipher()
oauth_manager = GoogleOAuthManager(db, cipher)
calendar_service = CalendarSyncService(db, oauth_manager)
ws_hub = WebSocketHub()
session_manager = MeetingSessionManager(db, ws_hub)
scheduler = MeetingScheduler(db, calendar_service, session_manager)
live_orchestrator = LiveMeetingOrchestrator(db)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    scheduler.start()
    yield
    await live_orchestrator.stop_all()
    await session_manager.emergency_stop_all()
    scheduler.shutdown()


app = FastAPI(title="MetaMate Live Meeting & Autonomous Sales API", version="5.0.0", lifespan=lifespan)

allowed_origins = list(
    {
        settings.frontend_origin,
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
    }
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-MetaMate-Role"],
)


class TestLinkPayload(BaseModel):
    meetLink: str


class CreateMeetingPayload(BaseModel):
    title: str = Field(..., min_length=2, max_length=160)
    company: str = Field(..., min_length=1, max_length=120)
    companyWebsite: str = ""
    meetLink: str
    dateTime: str
    timeZone: str = "UTC"
    durationMinutes: int = Field(30, ge=10, le=180)
    purpose: str = ""
    agentRole: str = "Sales Manager"
    productModules: Optional[list[str]] = None


class UpdateMeetingPayload(BaseModel):
    status: Optional[str] = None
    humanApproved: Optional[bool] = None
    autoAttend: Optional[bool] = None


class CalendarSelectPayload(BaseModel):
    selected: bool
    agentRole: Optional[str] = None


class AgentConfigPayload(BaseModel):
    displayName: Optional[str] = None
    role: Optional[str] = None
    voiceProfile: Optional[str] = None
    preferredLanguage: Optional[str] = None
    introductionMessage: Optional[str] = None
    participationMode: Optional[str] = None
    maxDurationMinutes: Optional[int] = Field(None, ge=5, le=180)
    autoAttendEnabled: Optional[bool] = None
    requireHumanApproval: Optional[bool] = None
    active: Optional[bool] = None


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "service": "metamate-phase2-fastapi", "timestamp": utc_now_iso()}


# --- Google OAuth 2.0 & Calendar ---

@app.get("/api/auth/google/status")
async def google_status() -> dict[str, Any]:
    return oauth_manager.connection_status()


@app.get("/api/auth/google/url")
async def google_auth_url() -> dict[str, str]:
    try:
        url, state = oauth_manager.create_authorization_url()
        return {"authorizationUrl": url, "state": state}
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/auth/google/callback")
async def google_callback(code: str, state: str) -> dict[str, Any]:
    try:
        return oauth_manager.complete_oauth_callback(code=code, state=state)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/calendar/sync")
async def sync_calendar() -> dict[str, Any]:
    try:
        events = calendar_service.sync_events()
        await ws_hub.broadcast("calendar:synced", {"events": events, "syncedAt": utc_now_iso()})
        return {"events": events, "syncedAt": utc_now_iso()}
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


@app.get("/api/calendar/events")
async def get_calendar_events() -> dict[str, Any]:
    return {"events": calendar_service.list_events()}


@app.post("/api/calendar/events/{event_id}/select")
async def select_calendar_event(event_id: str, payload: CalendarSelectPayload) -> dict[str, Any]:
    try:
        ev = calendar_service.set_event_attendance(
            event_id, payload.selected, agent_role=payload.agentRole
        )
        return {"event": ev}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/calendar/disconnect")
async def disconnect_calendar() -> dict[str, bool]:
    oauth_manager.disconnect()
    await ws_hub.broadcast("calendar:synced", {"events": [], "syncedAt": None})
    return {"ok": True}


# --- Manual Meetings, Validation & Pre-Meeting Briefing ---

@app.post("/api/meetings/test-link")
async def test_meeting_link(payload: TestLinkPayload) -> dict[str, Any]:
    validation = validate_meeting_url(payload.meetLink)
    if not validation.valid:
        raise HTTPException(status_code=400, detail=validation.reason)
    dup = session_manager.has_duplicate_active_url(validation.normalized_url)
    return {
        "valid": True,
        "approvedDomain": True,
        "normalizedUrl": validation.normalized_url,
        "meetingCode": validation.meeting_code,
        "duplicateDetected": dup,
        "message": (
            "Valid Meet URL, but an active or scheduled session already exists for this link."
            if dup
            else "Approved Google Meet URL validated and ready for scheduling."
        ),
    }


@app.get("/api/meetings")
async def list_meetings() -> dict[str, Any]:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM meetings ORDER BY date_time DESC").fetchall()
    return {"meetings": [db.map_meeting(r) for r in rows]}


@app.post("/api/meetings", status_code=201)
async def create_meeting(payload: CreateMeetingPayload) -> dict[str, Any]:
    validation = validate_meeting_url(payload.meetLink)
    if not validation.valid:
        raise HTTPException(status_code=400, detail=validation.reason)
    if session_manager.has_duplicate_active_url(validation.normalized_url):
        raise HTTPException(
            status_code=409,
            detail="Duplicate meeting prevented: an active or scheduled session already exists for this Meet link.",
        )

    agent = db.get_agent_settings()
    meeting_id = f"mtg-{uuid.uuid4().hex[:8]}"
    briefing = generate_pre_meeting_briefing(
        meeting_id=meeting_id,
        company=payload.company,
        company_website=payload.companyWebsite,
        purpose=payload.purpose,
        role=payload.agentRole,
        display_name=agent["displayName"],
        intro_template=agent["introductionMessage"],
        product_modules=payload.productModules,
    )

    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO meetings (
                id, title, company, company_website, organizer, attendees_json,
                meet_link, normalized_meet_link, date_time, time_zone, duration_minutes,
                status, connection_status, agent_role, purpose, source, calendar_event_id,
                auto_attend, human_approved, briefing_json, created_at
            ) VALUES (?, ?, ?, ?, 'Manual Entry', '[]', ?, ?, ?, ?, ?, 'Scheduled', 'Idle', ?, ?, 'manual', NULL, 1, ?, ?, ?)
            """,
            (
                meeting_id,
                payload.title.strip(),
                payload.company.strip(),
                payload.companyWebsite.strip(),
                validation.normalized_url,
                validation.normalized_url,
                payload.dateTime.strip(),
                payload.timeZone.strip(),
                payload.durationMinutes,
                payload.agentRole,
                payload.purpose.strip(),
                0 if agent["requireHumanApproval"] else 1,
                json.dumps(briefing),
                utc_now_iso(),
            ),
        )

    evt = db.log_event(
        meeting_id,
        "session_scheduled",
        f"Scheduled MetaMate ({payload.agentRole}) for '{payload.title}' with {payload.company}.",
        "success",
    )
    created = session_manager.get_meeting(meeting_id)
    await ws_hub.broadcast("meeting:event", evt)
    await ws_hub.broadcast("meeting:updated", created)
    return {"meeting": created}


@app.patch("/api/meetings/{meeting_id}")
async def update_meeting(meeting_id: str, payload: UpdateMeetingPayload) -> dict[str, Any]:
    existing = session_manager.get_meeting(meeting_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Meeting not found.")

    if payload.status == "Cancelled":
        await session_manager.stop_session(meeting_id)
        with db.connect() as conn:
            conn.execute(
                "UPDATE meetings SET status = 'Cancelled', connection_status = 'Idle', auto_attend = 0 WHERE id = ?",
                (meeting_id,),
            )
        db.log_event(meeting_id, "meeting_cancelled", f"Cancelled '{existing['title']}'.", "warning")
    else:
        with db.connect() as conn:
            conn.execute(
                "UPDATE meetings SET status = ?, human_approved = ?, auto_attend = ? WHERE id = ?",
                (
                    payload.status or existing["status"],
                    1 if (payload.humanApproved if payload.humanApproved is not None else existing["humanApproved"]) else 0,
                    1 if (payload.autoAttend if payload.autoAttend is not None else existing["autoAttend"]) else 0,
                    meeting_id,
                ),
            )

    updated = session_manager.get_meeting(meeting_id)
    await ws_hub.broadcast("meeting:updated", updated)
    return {"meeting": updated}


@app.post("/api/meetings/{meeting_id}/launch")
async def launch_meeting(meeting_id: str) -> dict[str, Any]:
    try:
        meeting = await session_manager.launch_session(meeting_id, trigger="manual")
        return {"meeting": meeting}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/meetings/{meeting_id}/stop")
async def stop_meeting(meeting_id: str) -> dict[str, Any]:
    updated = await session_manager.stop_session(meeting_id, emergency=False)
    if not updated:
        raise HTTPException(status_code=404, detail="Meeting not found.")
    return {"meeting": updated}


@app.post("/api/meetings/emergency-stop")
async def emergency_stop_all() -> dict[str, Any]:
    count = await session_manager.emergency_stop_all()
    return {"stoppedCount": count, "autoAttendDisabled": True}


# --- Agent Config & Logs ---

@app.get("/api/agent/config")
async def get_agent_config() -> dict[str, Any]:
    return db.get_agent_settings()


@app.put("/api/agent/config")
async def update_agent_config(payload: AgentConfigPayload) -> dict[str, Any]:
    cur = db.get_agent_settings()
    display_name = (payload.displayName or cur["displayName"]).strip()
    intro = ensure_transparent_ai_introduction(
        payload.introductionMessage if payload.introductionMessage is not None else cur["introductionMessage"],
        display_name,
    )
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE agent_settings SET
                display_name = ?, role = ?, voice_profile = ?, preferred_language = ?,
                introduction_message = ?, participation_mode = ?, max_duration_minutes = ?,
                auto_attend_enabled = ?, require_human_approval = ?, active = ?, updated_at = ?
            WHERE id = 1
            """,
            (
                display_name,
                payload.role or cur["role"],
                payload.voiceProfile or cur["voiceProfile"],
                payload.preferredLanguage or cur["preferredLanguage"],
                intro,
                payload.participationMode or cur["participationMode"],
                payload.maxDurationMinutes or cur["maxDurationMinutes"],
                1 if (payload.autoAttendEnabled if payload.autoAttendEnabled is not None else cur["autoAttendEnabled"]) else 0,
                1 if (payload.requireHumanApproval if payload.requireHumanApproval is not None else cur["requireHumanApproval"]) else 0,
                1 if (payload.active if payload.active is not None else cur["active"]) else 0,
                utc_now_iso(),
            ),
        )
    updated = db.get_agent_settings()
    await ws_hub.broadcast("agent:updated", updated)
    return updated


@app.get("/api/logs")
async def get_logs() -> dict[str, Any]:
    return {"logs": db.list_logs(60)}


@app.websocket("/ws/meetings")
async def meetings_ws(websocket: WebSocket) -> None:
    await ws_hub.connect(websocket)
    try:
        with db.connect() as conn:
            meetings = [db.map_meeting(r) for r in conn.execute("SELECT * FROM meetings ORDER BY date_time DESC").fetchall()]
        await websocket.send_json(
            {
                "event": "init",
                "payload": {
                    "meetings": meetings,
                    "calendarEvents": calendar_service.list_events(),
                    "logs": db.list_logs(40),
                    "agentConfig": db.get_agent_settings(),
                },
                "timestamp": utc_now_iso(),
            }
        )
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_hub.disconnect(websocket)


# --- Real-Time Autonomous Live Meeting Console (Playwright + Gemini Live + Audio) ---

class StartLiveConsolePayload(BaseModel):
    meetLink: str
    meetingName: str = Field("Live Product Demonstration", min_length=2, max_length=160)
    companyId: str = "co-metamate-self"
    agentRole: str = "Sales Manager"
    voiceName: str = "Kore"
    inputDeviceId: Optional[int] = None
    outputDeviceId: Optional[int] = None


class LiveConsoleControlPayload(BaseModel):
    action: str
    payload: dict[str, Any] = Field(default_factory=dict)


@app.get("/api/live-console/diagnostics")
async def live_console_diagnostics() -> dict[str, Any]:
    return probe_live_diagnostics(db.db_path)


@app.post("/api/live-console/sessions", status_code=201)
async def start_live_console_session(payload: StartLiveConsolePayload) -> dict[str, Any]:
    try:
        snapshot = await live_orchestrator.start_session(
            meet_url=payload.meetLink,
            meeting_name=payload.meetingName,
            company_id=payload.companyId,
            agent_role=payload.agentRole,
            voice_name=payload.voiceName,
            input_device_id=payload.inputDeviceId,
            output_device_id=payload.outputDeviceId,
        )
        return {"session": snapshot}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/live-console/sessions/{session_id}")
async def get_live_console_session(session_id: str) -> dict[str, Any]:
    sess = live_orchestrator.sessions.get(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live meeting session not found.")
    return {"session": sess.state.to_snapshot()}


@app.post("/api/live-console/sessions/{session_id}/control")
async def control_live_console_session(session_id: str, body: LiveConsoleControlPayload) -> dict[str, Any]:
    sess = live_orchestrator.sessions.get(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live meeting session not found.")
    snapshot = await sess.handle_control(body.action, body.payload)
    return {"session": snapshot}


@app.websocket("/ws/live-console/{session_id}")
async def live_console_ws(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()
    await live_orchestrator.register_socket(session_id, websocket)
    try:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            sess = live_orchestrator.sessions.get(session_id)
            if sess and data.get("action"):
                await sess.handle_control(str(data["action"]), dict(data.get("payload") or {}))
    except WebSocketDisconnect:
        live_orchestrator.unregister_socket(session_id, websocket)

