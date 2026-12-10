"""
MetaMate — Real-Time Autonomous Meeting Execution Engine (Windows / Local Desktop)

Integrates:
1. Visible Playwright Chromium joining actual Google Meet URLs without bypassing auth or waiting rooms.
2. Bidirectional 16kHz/24kHz PCM audio streaming via sounddevice (VB-Cable / virtual audio devices) + Gemini Live API (`gemini-4-live`, v1beta).
3. Remote shared-screen capture directly from Google Meet's active presentation `<video>` track with pixel-diff change detection + Gemini multimodal analysis.
4. Authorized Playwright software demonstrations (`AutonomousDemoBrowserRunner`) with strict domain allowlists and Human-in-the-Loop approval gates.
5. Automatic meeting termination detection, SQLite transcript/event persistence, and Gemini post-meeting report generation.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import os
import queue
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Coroutine, Optional

from .config import settings
from .database import Database, utc_now_iso
from .phase3_demo_playwright import AutonomousDemoBrowserRunner, DemoStep, DESTRUCTIVE_KEYWORDS
from .phase4_reporting import append_immutable_audit
from .security import validate_meeting_url

logger = logging.getLogger("metamate.live_runner")

MANDATORY_AI_INTRODUCTION = (
    "Hello everyone! I'm MetaMate, an AI-powered product demonstration assistant. "
    "I'll be helping with today's discussion and demonstrating the relevant product features."
)

AVAILABLE_LIVE_VOICES = [
    {"id": "Kore", "label": "Kore — Clear Executive (US)", "gender": "Female"},
    {"id": "Zephyr", "label": "Zephyr — Warm Consultative (US)", "gender": "Female"},
    {"id": "Charon", "label": "Charon — Articulate Specialist (UK/US)", "gender": "Male"},
    {"id": "Puck", "label": "Puck — Energetic Sales Advisor", "gender": "Male"},
    {"id": "Fenrir", "label": "Fenrir — Deep Authoritative Lead", "gender": "Male"},
    {"id": "Aoede", "label": "Aoede — Friendly Customer Partner", "gender": "Female"},
]

ROLE_STRATEGIES: dict[str, dict[str, str]] = {
    "Sales Manager": {
        "focus": "Discovery, business value, ROI framing, objection handling, and lead qualification.",
        "tone": "Warm, confident, consultative executive advisor — concise and natural.",
        "instructions": (
            "Lead with business outcomes, ask sharp follow-up qualification questions, handle objections "
            "using verified knowledge, and escalate pricing discounts or deal terms to a human."
        ),
    },
    "Product Specialist": {
        "focus": "Software workflows, technical architecture, APIs, integrations, and live demonstrations.",
        "tone": "Articulate, precise, helpful solutions engineer.",
        "instructions": (
            "Deliver technically accurate product answers strictly grounded in verified product knowledge "
            "and offer live module walkthroughs when relevant."
        ),
    },
    "Operations Manager": {
        "focus": "Process rollout, SLA governance, implementation milestones, and cross-team workflows.",
        "tone": "Structured, pragmatic, dependable operational leader.",
        "instructions": (
            "Focus on implementation clarity, workflow handoffs, RBAC permissions, audit trails, and rollout readiness."
        ),
    },
    "Customer Success Representative": {
        "focus": "Onboarding, adoption best practices, team enablement, and value realization.",
        "tone": "Empathetic, patient, encouraging customer partner.",
        "instructions": (
            "Focus on smooth onboarding, user adoption, training guidance, and resolving day-to-day questions clearly."
        ),
    },
}

QUESTION_RE = re.compile(r"\?$|^(how|what|why|when|where|can|does|do|is|are|will|would|could)\b", re.IGNORECASE)
SENSITIVE_RE = re.compile(
    r"\b(discount|custom pricing|sign contract|confirm deal|finalize deal|approve contract|refund|delete account|payment terms|wire transfer)\b",
    re.IGNORECASE,
)


def probe_live_diagnostics(db_path: str) -> dict[str, Any]:
    """Inspect real local environment capabilities without faking readiness."""
    gemini_key_set = bool((os.getenv("GEMINI_API_KEY") or "").strip())

    genai_available = False
    try:
        import google.genai  # noqa: F401
        genai_available = True
    except Exception:
        genai_available = False

    playwright_available = False
    playwright_reason = ""
    try:
        import playwright.async_api  # noqa: F401
        playwright_available = True
    except Exception as exc:
        playwright_reason = f"Playwright not installed ({exc}). Run: pip install playwright && playwright install chromium"

    audio_available = False
    audio_reason = ""
    input_devices: list[dict[str, Any]] = []
    output_devices: list[dict[str, Any]] = []
    vb_cable_input_id: Optional[int] = None
    vb_cable_output_id: Optional[int] = None

    try:
        import sounddevice as sd

        devices = sd.query_devices()
        audio_available = True
        for idx, dev in enumerate(devices):
            name = str(dev.get("name", f"Device {idx}"))
            max_in = int(dev.get("max_input_channels", 0))
            max_out = int(dev.get("max_output_channels", 0))
            if max_in > 0:
                input_devices.append({"id": idx, "name": name, "channels": max_in})
                if "cable output" in name.lower() and vb_cable_input_id is None:
                    vb_cable_input_id = idx
            if max_out > 0:
                output_devices.append({"id": idx, "name": name, "channels": max_out})
                if "cable input" in name.lower() and vb_cable_output_id is None:
                    vb_cable_output_id = idx
    except Exception as exc:
        audio_reason = (
            f"Local audio routing unavailable ({exc}). Install sounddevice + VB-Audio Virtual Cable on Windows."
        )

    return {
        "runtime": "python-fastapi-desktop",
        "platform": os.name,
        "geminiApiConfigured": gemini_key_set,
        "genaiSdkInstalled": genai_available,
        "geminiLiveModel": "gemini-4-live",
        "playwrightDesktopAvailable": playwright_available,
        "playwrightReason": playwright_reason or "Playwright ready (visible Chromium window enabled).",
        "virtualAudioRoutingAvailable": audio_available and (vb_cable_input_id is not None or vb_cable_output_id is not None),
        "audioSubsystemAvailable": audio_available,
        "audioReason": (
            audio_reason
            if not audio_available
            else (
                "VB-Cable virtual audio devices detected and ready for bidirectional Google Meet audio."
                if (vb_cable_input_id is not None and vb_cable_output_id is not None)
                else "Standard OS audio devices detected. Install VB-Audio Virtual Cable (CABLE Input / CABLE Output) for isolated Google Meet audio routing."
            )
        ),
        "inputDevices": input_devices[:24],
        "outputDevices": output_devices[:24],
        "recommendedInputDeviceId": vb_cable_input_id,
        "recommendedOutputDeviceId": vb_cable_output_id,
        "availableVoices": AVAILABLE_LIVE_VOICES,
        "mandatoryIntroduction": MANDATORY_AI_INTRODUCTION,
        "dbPath": str(Path(db_path).resolve()),
        "timestamp": utc_now_iso(),
    }


def _query_company_product(db_path: str, company_id: str) -> dict[str, Any]:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        row = conn.execute(
            "SELECT * FROM companies_products WHERE id = ?", (company_id,)
        ).fetchone()
        if not row:
            row = conn.execute("SELECT * FROM companies_products LIMIT 1").fetchone()
        if not row:
            return {
                "id": company_id,
                "name": "MetaMate",
                "websiteUrl": "https://metamate.ai",
                "profile": {
                    "companyName": "MetaMate",
                    "productName": "MetaMate AI",
                    "overview": "Autonomous AI sales and product demonstration platform.",
                    "softwareModules": [],
                    "pricingPlans": [],
                },
            }
        return {
            "id": str(row["id"]),
            "name": str(row["name"]),
            "websiteUrl": str(row["website_url"]),
            "profile": json.loads(str(row["profile_json"] or "{}")),
        }
    except sqlite3.OperationalError:
        return {
            "id": company_id,
            "name": "MetaMate",
            "websiteUrl": "https://metamate.ai",
            "profile": {"companyName": "MetaMate", "productName": "MetaMate AI", "overview": "", "softwareModules": [], "pricingPlans": []},
        }
    finally:
        conn.close()


def _search_rag_chunks(db_path: str, company_id: str, query: str, top_k: int = 4) -> list[dict[str, Any]]:
    terms = [t.lower() for t in re.findall(r"[a-zA-Z0-9]{3,}", query)]
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            "SELECT id, source_url, page_title, section, content FROM product_chunks WHERE company_id = ?",
            (company_id,),
        ).fetchall()
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()

    scored: list[tuple[float, dict[str, Any]]] = []
    for r in rows:
        haystack = f"{r['page_title']} {r['section']} {r['content']}".lower()
        hits = sum(1 for t in terms if t in haystack) if terms else 1
        score = min(0.99, 0.25 + (hits / max(1, len(terms))) * 0.72) if hits > 0 else 0.1
        scored.append(
            (
                score,
                {
                    "id": str(r["id"]),
                    "url": str(r["source_url"]),
                    "title": str(r["page_title"]),
                    "section": str(r["section"]),
                    "content": str(r["content"])[:900],
                    "score": round(score, 2),
                },
            )
        )
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored[:top_k]]


def _list_demo_apps_sqlite(db_path: str) -> list[dict[str, Any]]:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute("SELECT * FROM demo_apps ORDER BY created_at ASC").fetchall()
        return [
            {
                "id": str(r["id"]),
                "name": str(r["name"]),
                "companyId": str(r["company_id"]),
                "approvedDomain": str(r["approved_domain"]),
                "startUrl": str(r["start_url"]),
                "loginUrl": str(r["login_url"]),
            }
            for r in rows
        ]
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()


def _insert_transcript_turn(
    db_path: str,
    meeting_id: str,
    speaker: str,
    speaker_role: str,
    text: str,
    source_mode: str = "gemini_live_audio",
) -> dict[str, Any]:
    turn_id = f"trn-{uuid.uuid4().hex[:8]}"
    created_at = utc_now_iso()
    cleaned = text.strip()
    is_question = speaker_role == "prospect" and bool(QUESTION_RE.search(cleaned))
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS live_transcripts (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                speaker TEXT NOT NULL,
                speaker_role TEXT NOT NULL,
                text TEXT NOT NULL,
                is_question INTEGER NOT NULL DEFAULT 0,
                source_mode TEXT NOT NULL DEFAULT 'audio',
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO live_transcripts (id, meeting_id, speaker, speaker_role, text, is_question, source_mode, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (turn_id, meeting_id, speaker[:80], speaker_role, cleaned, 1 if is_question else 0, source_mode, created_at),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "id": turn_id,
        "meetingId": meeting_id,
        "speaker": speaker[:80],
        "speakerRole": speaker_role,
        "text": cleaned,
        "isQuestion": is_question,
        "sourceMode": source_mode,
        "createdAt": created_at,
    }


def _create_approval_sqlite(
    db_path: str, meeting_id: str, category: str, summary: str, role: str
) -> dict[str, Any]:
    apr_id = f"apr-{uuid.uuid4().hex[:8]}"
    created_at = utc_now_iso()
    proposed = "I have flagged this request for our human specialist so they can confirm these exact terms with you."
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS approval_queue (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                category TEXT NOT NULL,
                summary TEXT NOT NULL,
                proposed_response TEXT NOT NULL,
                requested_by_role TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending',
                resolved_by TEXT,
                resolution_note TEXT,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            )
            """
        )
        conn.execute(
            """
            INSERT INTO approval_queue (id, meeting_id, category, summary, proposed_response, requested_by_role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)
            """,
            (apr_id, meeting_id, category[:80], summary[:500], proposed, role, created_at),
        )
        conn.commit()
    finally:
        conn.close()
    return {
        "id": apr_id,
        "meetingId": meeting_id,
        "category": category[:80],
        "summary": summary[:500],
        "proposedResponse": proposed,
        "requestedByRole": role,
        "status": "Pending",
        "createdAt": created_at,
    }


@dataclass
class LiveMeetingState:
    session_id: str
    meeting_id: str
    meeting_name: str
    meet_url: str
    company_id: str
    company_name: str
    role: str
    voice_name: str
    input_device_id: Optional[int] = None
    output_device_id: Optional[int] = None
    connection_status: str = "Initializing"
    gemini_status: str = "Idle"
    audio_status: str = "Inactive"
    audio_input_rms: float = 0.0
    screen_status: str = "Idle"
    ai_state: str = "Idle"  # Idle | Listening | Speaking | Paused | Human Takeover
    muted: bool = False
    paused: bool = False
    human_takeover: bool = False
    browser_stopped: bool = False
    intro_delivered: bool = False
    last_latency_ms: Optional[int] = None
    current_context: str = "Initializing session..."
    current_demo_module: str = "None"
    last_error: Optional[str] = None
    started_at: str = field(default_factory=utc_now_iso)
    ended_at: Optional[str] = None
    transcripts: list[dict[str, Any]] = field(default_factory=list)
    detected_questions: list[dict[str, Any]] = field(default_factory=list)
    rag_sources: list[dict[str, Any]] = field(default_factory=list)
    latest_screen: Optional[dict[str, Any]] = None
    demo_logs: list[dict[str, Any]] = field(default_factory=list)
    approvals: list[dict[str, Any]] = field(default_factory=list)
    report: Optional[dict[str, Any]] = None

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "sessionId": self.session_id,
            "meetingId": self.meeting_id,
            "meetingName": self.meeting_name,
            "meetUrl": self.meet_url,
            "companyId": self.company_id,
            "companyName": self.company_name,
            "role": self.role,
            "voiceName": self.voice_name,
            "connectionStatus": self.connection_status,
            "geminiStatus": self.gemini_status,
            "audioStatus": self.audio_status,
            "audioInputRms": round(self.audio_input_rms, 4),
            "screenStatus": self.screen_status,
            "aiState": self.ai_state,
            "muted": self.muted,
            "paused": self.paused,
            "humanTakeover": self.human_takeover,
            "browserStopped": self.browser_stopped,
            "introDelivered": self.intro_delivered,
            "lastLatencyMs": self.last_latency_ms,
            "currentContext": self.current_context,
            "currentDemoModule": self.current_demo_module,
            "lastError": self.last_error,
            "startedAt": self.started_at,
            "endedAt": self.ended_at,
            "transcripts": self.transcripts[-100:],
            "detectedQuestions": self.detected_questions[-30:],
            "ragSources": self.rag_sources[-12:],
            "latestScreen": self.latest_screen,
            "demoLogs": self.demo_logs[-40:],
            "approvals": self.approvals[-25:],
            "report": self.report,
        }


class RealTimeMeetingSession:
    """Manages one real Google Meet Playwright + Gemini Live + Audio + Screen + Demo session."""

    def __init__(
        self,
        *,
        db: Database,
        state: LiveMeetingState,
        emit: Callable[[str, Any], Coroutine[Any, Any, None]],
    ) -> None:
        self.db = db
        self.state = state
        self.emit = emit
        self.stop_event = asyncio.Event()
        self._task: Optional[asyncio.Task[Any]] = None
        self._live_session: Any = None
        self._demo_runner: Optional[AutonomousDemoBrowserRunner] = None
        self._audio_out_queue: queue.Queue[bytes] = queue.Queue(maxsize=250)
        self._audio_in_async_queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=120)
        self._prev_frame_array: Any = None
        self._last_user_audio_ts: float = time.monotonic()
        self._awaiting_first_audio: bool = False
        self._in_transcript_buf: str = ""
        self._out_transcript_buf: str = ""
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._task = asyncio.create_task(self._run_lifecycle())

    async def _broadcast_state(self) -> None:
        await self.emit("state:snapshot", self.state.to_snapshot())

    async def handle_control(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        s = self.state
        if action == "mute":
            s.muted = True
            self._flush_audio_output()
        elif action == "unmute":
            s.muted = False
        elif action == "pause":
            s.paused = True
            s.ai_state = "Paused"
            self._flush_audio_output()
        elif action == "resume":
            s.paused = False
            s.human_takeover = False
            s.ai_state = "Listening"
        elif action == "human_takeover":
            s.human_takeover = True
            s.muted = True
            s.ai_state = "Human Takeover"
            self._flush_audio_output()
        elif action == "release_takeover":
            s.human_takeover = False
            s.muted = False
            s.ai_state = "Listening"
        elif action == "stop_browser":
            s.browser_stopped = True
            if self._demo_runner:
                await self._demo_runner.emergency_stop()
                self._demo_runner = None
            s.current_demo_module = "Stopped"
        elif action == "send_intro":
            await self._trigger_spoken_intro()
        elif action == "trigger_demo":
            module_name = str(payload.get("moduleName") or "Core Product Workspace")
            action_label = str(payload.get("actionLabel") or f"Walkthrough {module_name}")
            target_url = str(payload.get("targetUrl") or "")
            selector = str(payload.get("selector") or "")
            await self._execute_demo_module(module_name, action_label, target_url=target_url, selector=selector)
        elif action == "text_turn":
            text = str(payload.get("text") or "").strip()
            if text:
                await self._inject_text_turn(text, str(payload.get("speaker") or "Prospect"))
        elif action == "end_meeting":
            self.stop_event.set()

        self.db.log_event(s.meeting_id, f"control_{action}", f"Live console operator executed: {action}", "info")
        await self._broadcast_state()
        return s.to_snapshot()

    def _flush_audio_output(self) -> None:
        while not self._audio_out_queue.empty():
            try:
                self._audio_out_queue.get_nowait()
            except queue.Empty:
                break

    async def _trigger_spoken_intro(self) -> None:
        if not self._live_session or self.state.paused or self.state.human_takeover:
            return
        from google.genai import types

        self._last_user_audio_ts = time.monotonic()
        self._awaiting_first_audio = True
        await self._live_session.send_client_content(
            turns=types.Content(
                role="user",
                parts=[
                    types.Part(
                        text=(
                            "You have just been admitted to the Google Meet session. "
                            f'Speak this exact transparent AI introduction naturally now: "{MANDATORY_AI_INTRODUCTION}"'
                        )
                    )
                ],
            ),
            turn_complete=True,
        )
        self.state.intro_delivered = True
        self.state.current_context = "Delivered mandatory AI participant disclosure introduction."
        await self._broadcast_state()

    async def _inject_text_turn(self, text: str, speaker: str) -> None:
        if self.state.human_takeover:
            turn = _insert_transcript_turn(self.db.db_path, self.state.meeting_id, "Human Operator", "human_rep", text, "takeover")
            self.state.transcripts.append(turn)
            await self.emit("transcript:turn", turn)
            return

        turn = _insert_transcript_turn(self.db.db_path, self.state.meeting_id, speaker, "prospect", text, "live_text")
        self.state.transcripts.append(turn)
        if turn["isQuestion"]:
            self.state.detected_questions.append(turn)
        await self.emit("transcript:turn", turn)

        if self._live_session and not self.state.paused:
            from google.genai import types

            self._last_user_audio_ts = time.monotonic()
            self._awaiting_first_audio = True
            await self._live_session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text=text)]),
                turn_complete=True,
            )

    def _build_system_instruction(self) -> str:
        company = _query_company_product(self.db.db_path, self.state.company_id)
        profile = company.get("profile", {})
        role_spec = ROLE_STRATEGIES.get(self.state.role, ROLE_STRATEGIES["Sales Manager"])
        modules = "\n".join(
            f"- {m.get('name', '')}: {m.get('summary', '')}"
            for m in profile.get("softwareModules", [])
        )
        return (
            f"You are MetaMate, an autonomous AI {self.state.role} participating in a real Google Meet "
            f"('{self.state.meeting_name}') representing {profile.get('companyName', company['name'])}.\n"
            f"Mandatory AI Introduction: \"{MANDATORY_AI_INTRODUCTION}\"\n"
            f"Role Focus: {role_spec['focus']}\n"
            f"Tone: {role_spec['tone']}\n"
            f"Instructions: {role_spec['instructions']}\n"
            f"Product Overview: {profile.get('overview', '')}\n"
            f"Software Modules:\n{modules}\n"
            "Rules:\n"
            "1. Always disclose you are an AI assistant when asked.\n"
            "2. Keep verbal responses concise (2-4 natural sentences) and avoid interrupting casual side-talk.\n"
            "3. Call search_product_knowledge before answering detailed product or pricing questions; never invent features or prices.\n"
            "4. Call trigger_software_demo when the prospect asks to see a feature live.\n"
            "5. Never confirm deals, commit custom discounts, or perform destructive actions — call escalate_to_human instead."
        )

    async def _run_lifecycle(self) -> None:
        s = self.state
        playwright_ctx = None
        browser_context = None
        meet_page = None
        sd_in_stream = None
        sd_out_stream = None

        try:
            validation = validate_meeting_url(s.meet_url)
            if not validation.valid:
                raise ValueError(validation.reason or "Invalid Google Meet URL.")

            # 1. Connect to user's real signed-in Chrome via CDP (CHROME_CDP_URL=http://127.0.0.1:9222)
            #    OR launch installed Google Chrome persistent context. Never bypass auth or waiting rooms.
            from playwright.async_api import async_playwright

            cdp_url = os.getenv("CHROME_CDP_URL", "").strip()
            attached_over_cdp = False
            cdp_browser = None

            s.connection_status = "Launching Browser"
            playwright_ctx = await async_playwright().start()

            if cdp_url:
                s.current_context = f"Attaching to your real signed-in Chrome at {cdp_url}..."
                await self._broadcast_state()
                cdp_browser = await playwright_ctx.chromium.connect_over_cdp(cdp_url)
                attached_over_cdp = True
                browser_context = (
                    cdp_browser.contexts[0]
                    if cdp_browser.contexts
                    else await cdp_browser.new_context(viewport={"width": 1366, "height": 840})
                )
                meet_page = await browser_context.new_page()
            else:
                s.current_context = f"Opening {validation.normalized_url} in visible Chrome/Chromium..."
                await self._broadcast_state()
                profile_dir = str((Path.cwd() / ".playwright_metamate_profile").resolve())
                launch_kwargs: dict[str, Any] = {
                    "user_data_dir": profile_dir,
                    "headless": False,  # Visible browser for real live testing & debugging
                    "viewport": {"width": 1366, "height": 840},
                    "args": [
                        "--disable-notifications",
                        "--autoplay-policy=no-user-gesture-required",
                    ],
                    "permissions": ["microphone"],
                }
                try:
                    browser_context = await playwright_ctx.chromium.launch_persistent_context(
                        channel="chrome",
                        **launch_kwargs,
                    )
                except Exception:
                    browser_context = await playwright_ctx.chromium.launch_persistent_context(
                        **launch_kwargs,
                    )
                meet_page = browser_context.pages[0] if browser_context.pages else await browser_context.new_page()

            await meet_page.goto(validation.normalized_url, wait_until="domcontentloaded", timeout=35000)

            # Turn camera OFF, keep microphone ready if host permits
            await asyncio.sleep(2.0)
            cam_btn = meet_page.locator('button[aria-label*="Turn off camera" i]').first
            if await cam_btn.count() > 0:
                await cam_btn.click()

            # Fill transparent AI identity if guest name prompt appears
            ai_display_name = f"MetaMate AI ({s.role})"
            name_input = meet_page.locator('input[placeholder*="name" i], input[aria-label*="name" i]').first
            if await name_input.count() > 0:
                await name_input.fill(ai_display_name)

            # Locate real join button ("Ask to join" or "Join now") — never bypass login
            join_btn = meet_page.locator('button:has-text("Ask to join"), button:has-text("Join now")').first
            waited_for_ui = 0
            while await join_btn.count() == 0 and waited_for_ui < 60 and not self.stop_event.is_set():
                s.connection_status = "Awaiting Sign-In / Pre-Join"
                s.current_context = (
                    "Google Meet pre-join screen or Google Sign-In detected in visible Chromium. "
                    "Complete sign-in if prompted (MetaMate never bypasses authentication)."
                )
                await self._broadcast_state()
                await asyncio.sleep(2.0)
                waited_for_ui += 2

            if self.stop_event.is_set():
                s.connection_status = "Disconnected"
                return

            if await join_btn.count() == 0:
                raise RuntimeError("Could not find 'Ask to join' or 'Join now' button after 60s. Verify Google sign-in in the Chromium window.")

            btn_label = (await join_btn.inner_text()).lower()
            await join_btn.click()

            if "ask to join" in btn_label:
                s.connection_status = "Waiting Room"
                s.current_context = f"Requested admission as '{ai_display_name}'. Waiting for host approval..."
                self.db.log_event(s.meeting_id, "waiting_room_entered", s.current_context, "warning")
                await self._broadcast_state()

                admitted = False
                waited = 0
                while waited < 300 and not self.stop_event.is_set():
                    if meet_page.is_closed():
                        break
                    leave_btn = meet_page.locator('button[aria-label*="Leave call" i]').first
                    if await leave_btn.count() > 0:
                        admitted = True
                        break
                    denied = meet_page.locator('text=/denied|can\'t join this video call|removed/i').first
                    if await denied.count() > 0:
                        raise RuntimeError("Meeting host denied admission or entry was refused.")
                    await asyncio.sleep(2.0)
                    waited += 2
                if not admitted:
                    raise RuntimeError("Waiting room admission timed out before host admitted MetaMate.")
            else:
                await asyncio.sleep(2.0)
                leave_btn = meet_page.locator('button[aria-label*="Leave call" i]').first
                if await leave_btn.count() == 0:
                    await asyncio.sleep(3.0)

            s.connection_status = "Connected"
            s.current_context = f"Admitted to Google Meet as '{ai_display_name}'."
            self.db.log_event(s.meeting_id, "admitted_to_meeting", s.current_context, "success")
            await self._broadcast_state()

            # 2. Start Real Audio Devices (sounddevice 16kHz in / 24kHz out)
            sd_in_stream, sd_out_stream = self._start_local_audio_streams()
            await self._broadcast_state()

            # 3. Connect Gemini Live API (`gemini-4-live`, v1beta) & Concurrent Loops
            api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
            if not api_key:
                raise RuntimeError("GEMINI_API_KEY is not set in the Python backend environment.")

            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})

            live_tools = [
                types.Tool(
                    function_declarations=[
                        types.FunctionDeclaration(
                            name="search_product_knowledge",
                            description="Retrieve verified product features, workflows, integrations, and pricing policies.",
                            parameters=types.Schema(
                                type=types.Type.OBJECT,
                                properties={"query": types.Schema(type=types.Type.STRING)},
                                required=["query"],
                            ),
                        ),
                        types.FunctionDeclaration(
                            name="trigger_software_demo",
                            description="Open and demonstrate an authorized software module in Playwright.",
                            parameters=types.Schema(
                                type=types.Type.OBJECT,
                                properties={
                                    "moduleName": types.Schema(type=types.Type.STRING),
                                    "actionLabel": types.Schema(type=types.Type.STRING),
                                },
                                required=["moduleName", "actionLabel"],
                            ),
                        ),
                        types.FunctionDeclaration(
                            name="escalate_to_human",
                            description="Escalate pricing discounts, contract commitments, or sensitive actions to human approval.",
                            parameters=types.Schema(
                                type=types.Type.OBJECT,
                                properties={
                                    "category": types.Schema(type=types.Type.STRING),
                                    "summary": types.Schema(type=types.Type.STRING),
                                },
                                required=["category", "summary"],
                            ),
                        ),
                    ]
                )
            ]

            live_config = types.LiveConnectConfig(
                response_modalities=["AUDIO"],
                speech_config=types.SpeechConfig(
                    voice_config=types.VoiceConfig(
                        prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=s.voice_name)
                    )
                ),
                input_audio_transcription=types.AudioTranscriptionConfig(),
                output_audio_transcription=types.AudioTranscriptionConfig(),
                tools=live_tools,
                system_instruction=types.Content(
                    parts=[types.Part(text=self._build_system_instruction())]
                ),
            )

            s.gemini_status = "Connecting"
            await self._broadcast_state()

            async with client.aio.live.connect(model="gemini-4-live", config=live_config) as live_session:
                self._live_session = live_session
                s.gemini_status = "Connected"
                s.ai_state = "Listening"
                await self._broadcast_state()

                # Deliver mandatory AI disclosure intro upon admission
                await self._trigger_spoken_intro()

                # Run audio uplink, Gemini downlink, remote shared-screen monitor, and Meet termination watcher concurrently
                tasks = [
                    asyncio.create_task(self._audio_uplink_loop(live_session)),
                    asyncio.create_task(self._gemini_receive_loop(live_session)),
                    asyncio.create_task(self._remote_screen_share_loop(meet_page, live_session, client)),
                    asyncio.create_task(self._meet_termination_watcher(meet_page)),
                ]
                done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                self.stop_event.set()
                for t in pending:
                    t.cancel()
                await asyncio.gather(*pending, return_exceptions=True)
                for t in done:
                    if not t.cancelled() and t.exception():
                        logger.warning("Sub-task ended with error: %s", t.exception())

        except Exception as exc:
            s.last_error = str(exc)
            s.connection_status = "Failed"
            s.gemini_status = "Error"
            s.ai_state = "Idle"
            self.db.log_event(s.meeting_id, "live_console_error", str(exc), "error")
            await self._broadcast_state()
        finally:
            self._live_session = None
            self._flush_audio_output()
            for stream in (sd_in_stream, sd_out_stream):
                if stream is not None:
                    try:
                        stream.stop()
                        stream.close()
                    except Exception:
                        pass
            if self._demo_runner:
                try:
                    await self._demo_runner.emergency_stop()
                except Exception:
                    pass
                self._demo_runner = None
            if attached_over_cdp:
                if meet_page and not meet_page.is_closed():
                    try:
                        await meet_page.close()
                    except Exception:
                        pass
                if cdp_browser:
                    try:
                        await cdp_browser.close()
                    except Exception:
                        pass
            elif browser_context:
                try:
                    await browser_context.close()
                except Exception:
                    pass
            if playwright_ctx:
                try:
                    await playwright_ctx.stop()
                except Exception:
                    pass

            if s.connection_status != "Failed":
                s.connection_status = "Ended"
            s.gemini_status = "Ended"
            s.audio_status = "Stopped"
            s.screen_status = "Stopped"
            s.ai_state = "Idle"
            s.ended_at = utc_now_iso()
            await self._broadcast_state()

            # Module 7: Automatically finalize & persist post-meeting report
            await self._finalize_meeting_and_generate_report()

    def _start_local_audio_streams(self) -> tuple[Any, Any]:
        s = self.state
        try:
            import numpy as np
            import sounddevice as sd
        except Exception as exc:
            s.audio_status = f"Unavailable ({exc})"
            return None, None

        loop = self._loop

        def _in_callback(indata: Any, _frames: int, _time_info: Any, status: Any) -> None:
            if status:
                logger.debug("Audio input status: %s", status)
            pcm_bytes = bytes(indata)
            samples = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
            rms = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
            s.audio_input_rms = rms
            if s.paused or s.human_takeover or self.stop_event.is_set():
                return
            if loop is not None:
                try:
                    loop.call_soon_threadsafe(self._audio_in_async_queue.put_nowait, pcm_bytes)
                except Exception:
                    pass

        leftover = bytearray()

        def _out_callback(outdata: Any, frames: int, _time_info: Any, _status: Any) -> None:
            needed = frames * 2  # int16 mono = 2 bytes/sample
            while len(leftover) < needed:
                try:
                    chunk = self._audio_out_queue.get_nowait()
                    leftover.extend(chunk)
                except queue.Empty:
                    break
            if len(leftover) >= needed:
                outdata[:] = np.frombuffer(bytes(leftover[:needed]), dtype=np.int16).reshape(-1, 1)
                del leftover[:needed]
            elif len(leftover) > 0:
                padded = bytes(leftover) + b"\x00" * (needed - len(leftover))
                outdata[:] = np.frombuffer(padded, dtype=np.int16).reshape(-1, 1)
                leftover.clear()
            else:
                outdata.fill(0)

        try:
            in_stream = sd.RawInputStream(
                samplerate=16000,
                channels=1,
                dtype="int16",
                blocksize=1600,
                device=s.input_device_id,
                callback=_in_callback,
            )
            out_stream = sd.OutputStream(
                samplerate=24000,
                channels=1,
                dtype="int16",
                blocksize=2400,
                device=s.output_device_id,
                callback=_out_callback,
            )
            in_stream.start()
            out_stream.start()
            s.audio_status = "Active (16kHz In / 24kHz Out)"
            return in_stream, out_stream
        except Exception as exc:
            s.audio_status = f"Audio device open failed: {exc}"
            return None, None

    async def _audio_uplink_loop(self, live_session: Any) -> None:
        from google.genai import types

        while not self.stop_event.is_set():
            try:
                pcm_chunk = await asyncio.wait_for(self._audio_in_async_queue.get(), timeout=0.5)
            except asyncio.TimeoutError:
                continue
            if self.state.paused or self.state.human_takeover:
                continue
            self._last_user_audio_ts = time.monotonic()
            await live_session.send_realtime_input(
                audio=types.Blob(data=pcm_chunk, mime_type="audio/pcm;rate=16000")
            )

    async def _gemini_receive_loop(self, live_session: Any) -> None:
        from google.genai import types

        s = self.state
        async for response in live_session.receive():
            if self.stop_event.is_set():
                break

            server_content = getattr(response, "server_content", None)
            if server_content is not None:
                in_tr = getattr(server_content, "input_transcription", None)
                if in_tr and getattr(in_tr, "text", None):
                    self._in_transcript_buf += str(in_tr.text)
                    self._last_user_audio_ts = time.monotonic()
                    self._awaiting_first_audio = True
                    await self.emit("transcript:interim", {"speakerRole": "prospect", "text": self._in_transcript_buf})

                out_tr = getattr(server_content, "output_transcription", None)
                if out_tr and getattr(out_tr, "text", None):
                    if self._in_transcript_buf.strip():
                        await self._flush_transcripts()
                    self._out_transcript_buf += str(out_tr.text)
                    await self.emit("transcript:interim", {"speakerRole": "agent", "text": self._out_transcript_buf})

                if getattr(server_content, "interrupted", False):
                    self._flush_audio_output()
                    s.ai_state = "Listening"
                    await self._flush_transcripts()
                    await self.emit("audio:interrupted", {"interrupted": True})

                model_turn = getattr(server_content, "model_turn", None)
                if model_turn and getattr(model_turn, "parts", None):
                    for part in model_turn.parts:
                        inline = getattr(part, "inline_data", None)
                        if inline and getattr(inline, "data", None):
                            if self._awaiting_first_audio:
                                s.last_latency_ms = max(1, int((time.monotonic() - self._last_user_audio_ts) * 1000))
                                self._awaiting_first_audio = False
                                await self.emit("telemetry:latency", {"latencyMs": s.last_latency_ms})
                            if not s.muted and not s.paused and not s.human_takeover:
                                s.ai_state = "Speaking"
                                raw_audio = (
                                    inline.data
                                    if isinstance(inline.data, (bytes, bytearray))
                                    else base64.b64decode(inline.data)
                                )
                                try:
                                    self._audio_out_queue.put_nowait(bytes(raw_audio))
                                except queue.Full:
                                    pass

                if getattr(server_content, "turn_complete", False):
                    await self._flush_transcripts()
                    if not s.paused and not s.human_takeover:
                        s.ai_state = "Listening"
                    await self._broadcast_state()

            tool_call = getattr(response, "tool_call", None)
            if tool_call and getattr(tool_call, "function_calls", None):
                responses_out = []
                for call in tool_call.function_calls:
                    fn_name = str(call.name or "")
                    args = dict(call.args or {})
                    result_obj: dict[str, Any] = {"ok": True}
                    if fn_name == "search_product_knowledge":
                        q = str(args.get("query", ""))
                        matches = _search_rag_chunks(self.db.db_path, s.company_id, q, 4)
                        s.rag_sources = matches
                        s.current_context = f"Retrieved {len(matches)} verified product citations for: {q}"
                        result_obj = {"query": q, "matches": matches}
                        await self.emit("rag:cited", {"query": q, "sources": matches})
                    elif fn_name == "trigger_software_demo":
                        mod = str(args.get("moduleName", "Core Product"))
                        lbl = str(args.get("actionLabel", f"Walkthrough {mod}"))
                        result_obj = await self._execute_demo_module(mod, lbl)
                    elif fn_name == "escalate_to_human":
                        cat = str(args.get("category", "Commercial Escalation"))
                        summ = str(args.get("summary", "Sensitive prospect request"))
                        apr = _create_approval_sqlite(self.db.db_path, s.meeting_id, cat, summ, s.role)
                        s.approvals.insert(0, apr)
                        result_obj = {"escalated": True, "approvalId": apr["id"]}
                        await self.emit("approval:created", apr)

                    responses_out.append(
                        types.FunctionResponse(id=call.id, name=fn_name, response=result_obj)
                    )
                await live_session.send_tool_response(function_responses=responses_out)
                await self._broadcast_state()

    async def _flush_transcripts(self) -> None:
        s = self.state
        if self._in_transcript_buf.strip():
            turn = _insert_transcript_turn(
                self.db.db_path, s.meeting_id, "Prospect", "prospect", self._in_transcript_buf, "gemini_live_audio"
            )
            self._in_transcript_buf = ""
            s.transcripts.append(turn)
            if turn["isQuestion"]:
                s.detected_questions.append(turn)
            if SENSITIVE_RE.search(turn["text"]):
                apr = _create_approval_sqlite(
                    self.db.db_path, s.meeting_id, "Sensitive Commercial Mention", turn["text"], s.role
                )
                s.approvals.insert(0, apr)
                await self.emit("approval:created", apr)
            await self.emit("transcript:turn", turn)

        if self._out_transcript_buf.strip():
            turn = _insert_transcript_turn(
                self.db.db_path, s.meeting_id, f"MetaMate ({s.role})", "agent", self._out_transcript_buf, "gemini_live_audio"
            )
            self._out_transcript_buf = ""
            s.transcripts.append(turn)
            await self.emit("transcript:turn", turn)

    async def _remote_screen_share_loop(self, meet_page: Any, live_session: Any, genai_client: Any) -> None:
        """
        Module 3: Inspects Google Meet DOM `<video>` tracks specifically for remote participant
        screen-sharing streams (filtering out small camera tiles & self-view), runs pixel-diff
        change detection, streams changed frames <= 1 FPS to Gemini Live API, and runs structured
        multimodal screen analysis connected to product knowledge.
        """
        from google.genai import types
        import numpy as np
        from PIL import Image

        s = self.state
        s.screen_status = "Monitoring Google Meet video tracks for remote screen shares"
        await self._broadcast_state()

        while not self.stop_event.is_set():
            await asyncio.sleep(2.5)
            if meet_page.is_closed():
                break
            try:
                frame_info = await meet_page.evaluate(
                    """() => {
                        const videos = Array.from(document.querySelectorAll('video'))
                            .filter(v => v.readyState >= 2 && v.videoWidth >= 640 && v.videoHeight >= 360);
                        if (videos.length === 0) return null;
                        // Prioritize the largest visible presentation stream (remote screen shares render at highest pixel area)
                        videos.sort((a, b) => {
                            const rectA = a.getBoundingClientRect();
                            const rectB = b.getBoundingClientRect();
                            const areaA = (rectA.width * rectA.height) + (a.videoWidth * a.videoHeight * 0.25);
                            const areaB = (rectB.width * rectB.height) + (b.videoWidth * b.videoHeight * 0.25);
                            return areaB - areaA;
                        });
                        const target = videos[0];
                        const canvas = document.createElement('canvas');
                        const maxW = 960;
                        const scale = Math.min(1, maxW / target.videoWidth);
                        canvas.width = Math.round(target.videoWidth * scale);
                        canvas.height = Math.round(target.videoHeight * scale);
                        const ctx = canvas.getContext('2d');
                        if (!ctx) return null;
                        ctx.drawImage(target, 0, 0, canvas.width, canvas.height);
                        return {
                            width: target.videoWidth,
                            height: target.videoHeight,
                            jpegDataUrl: canvas.toDataURL('image/jpeg', 0.72),
                        };
                    }"""
                )
            except Exception:
                continue

            if not frame_info or not frame_info.get("jpegDataUrl"):
                s.screen_status = "No remote high-resolution shared screen detected yet"
                continue

            b64 = str(frame_info["jpegDataUrl"]).split(",", 1)[-1]
            raw_bytes = base64.b64decode(b64)
            img = Image.open(io.BytesIO(raw_bytes)).convert("RGB").resize((160, 90))
            arr = np.asarray(img, dtype=np.int16)

            change_pct = 100.0
            if self._prev_frame_array is not None and self._prev_frame_array.shape == arr.shape:
                diff = np.abs(arr - self._prev_frame_array).sum(axis=2)
                change_pct = float((diff > 42).mean() * 100.0)

            if change_pct < 5.5:
                s.screen_status = f"Remote screen active ({frame_info['width']}x{frame_info['height']}) — static ({change_pct:.1f}% delta skipped)"
                continue

            self._prev_frame_array = arr
            s.screen_status = f"Analyzing remote screen change ({change_pct:.1f}% delta)"
            await self._broadcast_state()

            # 1. Stream directly into Gemini Live API multimodal video channel
            await live_session.send_realtime_input(
                video=types.Blob(data=raw_bytes, mime_type="image/jpeg")
            )

            # 2. Run structured screen analysis via gemini-4-hydrogen
            try:
                company = _query_company_product(self.db.db_path, s.company_id)
                resp = await genai_client.aio.models.generate_content(
                    model="gemini-4-hydrogen",
                    contents=[
                        types.Part.from_bytes(data=raw_bytes, mime_type="image/jpeg"),
                        (
                            f"Analyze this shared screen from a live meeting for {company['name']}. "
                            "Return strict JSON with keys: activeApplication, pageSummary, visibleElements (array of strings), "
                            "detectedWorkflow, productAlignment, suggestedTalkingPoint."
                        ),
                    ],
                    config=types.GenerateContentConfig(response_mime_type="application/json"),
                )
                parsed = json.loads(resp.text or "{}")
                s.latest_screen = {
                    "id": f"scr-{uuid.uuid4().hex[:8]}",
                    "changePercent": round(change_pct, 1),
                    "activeApplication": str(parsed.get("activeApplication", "Shared Screen")),
                    "pageSummary": str(parsed.get("pageSummary", "")),
                    "visibleElements": list(parsed.get("visibleElements", []))[:10],
                    "detectedWorkflow": str(parsed.get("detectedWorkflow", "")),
                    "productAlignment": str(parsed.get("productAlignment", "")),
                    "suggestedTalkingPoint": str(parsed.get("suggestedTalkingPoint", "")),
                    "createdAt": utc_now_iso(),
                }
                s.screen_status = f"Analyzed: {s.latest_screen['activeApplication']} ({change_pct:.1f}% delta)"
                await self.emit("screen:analyzed", s.latest_screen)
                await self._broadcast_state()
            except Exception as exc:
                logger.warning("Structured screen analysis error: %s", exc)

    async def _execute_demo_module(
        self,
        module_name: str,
        action_label: str,
        target_url: str = "",
        selector: str = "",
    ) -> dict[str, Any]:
        s = self.state
        if s.browser_stopped:
            return {"executed": False, "reason": "Demo browser automation is currently stopped."}
        if DESTRUCTIVE_KEYWORDS.search(f"{module_name} {action_label} {selector}"):
            apr = _create_approval_sqlite(
                self.db.db_path,
                s.meeting_id,
                "Consequential Demo Action Gate",
                f"Blocked potentially consequential demo action '{action_label}' on '{module_name}'.",
                s.role,
            )
            s.approvals.insert(0, apr)
            await self.emit("approval:created", apr)
            return {"executed": False, "blockedByGuardrail": True, "approvalId": apr["id"]}

        apps = _list_demo_apps_sqlite(self.db.db_path)
        app = next((a for a in apps if a["companyId"] == s.company_id), apps[0] if apps else None)
        if not app:
            return {"executed": False, "reason": "No approved demo app configured in Demo Control Center."}

        nav_url = target_url or app["startUrl"]
        if self._demo_runner is None:
            self._demo_runner = AutonomousDemoBrowserRunner(app["id"], app["approvedDomain"])
            await self._demo_runner.start(nav_url, headless=False)

        step = DemoStep(
            action_type="click" if selector else "navigate",
            target_label=f"{module_name} — {action_label}",
            target_url=nav_url,
            selector=selector,
            voice_narration=f"Demonstrating {module_name}: {action_label}",
        )
        record = await self._demo_runner.execute_step(step)
        s.current_demo_module = module_name
        s.demo_logs.insert(0, record)
        await self.emit("demo:activity", record)
        await self._broadcast_state()
        return {"executed": True, "record": record}

    async def _meet_termination_watcher(self, meet_page: Any) -> None:
        while not self.stop_event.is_set():
            await asyncio.sleep(2.5)
            if meet_page.is_closed():
                self.db.log_event(self.state.meeting_id, "meeting_ended_detected", "Google Meet browser window closed.", "info")
                return
            try:
                ended = meet_page.locator(
                    'text=/You left the meeting|The meeting has ended|Return to home screen|removed from the meeting/i'
                ).first
                if await ended.count() > 0:
                    self.db.log_event(self.state.meeting_id, "meeting_ended_detected", "Detected Google Meet termination screen.", "info")
                    return
            except Exception:
                return

    async def _finalize_meeting_and_generate_report(self) -> None:
        s = self.state
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE meetings SET status = ?, connection_status = ?, ended_at = ? WHERE id = ?",
                ("Failed" if s.connection_status == "Failed" else "Completed", s.connection_status, utc_now_iso(), s.meeting_id),
            )

        if not s.transcripts:
            return

        api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
        if not api_key:
            return

        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            transcript_text = "\n".join(f"[{t['speaker']}]: {t['text']}" for t in s.transcripts)
            prompt = (
                f"Generate a factual post-meeting sales & product demonstration report for '{s.meeting_name}' "
                f"(Company/Product: {s.company_name}, Role: {s.role}).\n"
                "NEVER fabricate budgets, deal values, or confirmed deals.\n"
                "Return strict JSON with keys: executiveSummary, prospectRequirements (array), "
                "questionsAsked (array), featuresDemonstrated (array), objectionsRaised (array), "
                "buyingSignals (array), customerSentiment, followUpRecommendations (array), leadQuality.\n\n"
                f"TRANSCRIPT:\n{transcript_text}"
            )
            resp = await client.aio.models.generate_content(
                model="gemini-4-hydrogen",
                contents=prompt,
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            report_data = json.loads(resp.text or "{}")
            report_id = f"rep-{uuid.uuid4().hex[:8]}"
            created_at = utc_now_iso()
            report_data["id"] = report_id
            report_data["meetingId"] = s.meeting_id
            report_data["meetingTitle"] = s.meeting_name
            report_data["generatedAt"] = created_at
            s.report = report_data

            # Persist into phase4_meeting_reports if table exists
            conn = sqlite3.connect(self.db.db_path)
            try:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS phase4_meeting_reports (
                        id TEXT PRIMARY KEY,
                        meeting_id TEXT NOT NULL,
                        report_json TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                conn.execute(
                    "INSERT INTO phase4_meeting_reports (id, meeting_id, report_json, created_at) VALUES (?, ?, ?, ?)",
                    (report_id, s.meeting_id, json.dumps(report_data), created_at),
                )
                conn.commit()
            finally:
                conn.close()

            append_immutable_audit(
                db_path=self.db.db_path,
                actor="MetaMate Live Execution Engine",
                actor_role=s.role,
                origin_type="AI Recommendation",
                action=f"Generated post-meeting report for {s.meeting_name}",
                entity_type="meeting_report",
                entity_id=report_id,
                outcome="Persisted to SQLite (no autonomous commitments)",
            )
            await self.emit("report:ready", {"report": report_data})
            await self._broadcast_state()
        except Exception as exc:
            logger.error("Failed to generate post-meeting report: %s", exc)
            await self.emit("report:error", {"error": str(exc)})


class LiveMeetingOrchestrator:
    def __init__(self, db: Database) -> None:
        self.db = db
        self.sessions: dict[str, RealTimeMeetingSession] = {}
        self.sockets: dict[str, set[Any]] = {}

    async def register_socket(self, session_id: str, ws: Any) -> None:
        self.sockets.setdefault(session_id, set()).add(ws)
        sess = self.sessions.get(session_id)
        if sess:
            await ws.send_json({"event": "state:snapshot", "payload": sess.state.to_snapshot(), "timestamp": utc_now_iso()})

    def unregister_socket(self, session_id: str, ws: Any) -> None:
        conns = self.sockets.get(session_id)
        if conns:
            conns.discard(ws)

    async def _emit(self, session_id: str, event: str, payload: Any) -> None:
        dead = []
        msg = {"event": event, "payload": payload, "timestamp": utc_now_iso()}
        for ws in list(self.sockets.get(session_id, set())):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.unregister_socket(session_id, ws)

    async def start_session(
        self,
        *,
        meet_url: str,
        meeting_name: str,
        company_id: str,
        agent_role: str,
        voice_name: str,
        input_device_id: Optional[int] = None,
        output_device_id: Optional[int] = None,
    ) -> dict[str, Any]:
        validation = validate_meeting_url(meet_url)
        if not validation.valid:
            raise ValueError(validation.reason or "Invalid Google Meet URL.")

        company = _query_company_product(self.db.db_path, company_id)
        session_id = f"live-{uuid.uuid4().hex[:8]}"
        meeting_id = f"mtg-live-{uuid.uuid4().hex[:8]}"
        started_at = utc_now_iso()

        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO meetings (
                    id, title, company, company_website, organizer, attendees_json,
                    meet_link, normalized_meet_link, date_time, time_zone, duration_minutes,
                    status, connection_status, agent_role, purpose, source, calendar_event_id,
                    auto_attend, human_approved, started_at, created_at
                ) VALUES (?, ?, ?, ?, 'Live Meeting Console', '[]', ?, ?, ?, 'UTC', 45, 'In Progress', 'Launching Browser', ?, ?, 'live_console', NULL, 0, 1, ?, ?)
                """,
                (
                    meeting_id,
                    meeting_name,
                    company["name"],
                    company["websiteUrl"],
                    validation.normalized_url,
                    validation.normalized_url,
                    started_at[:16],
                    agent_role,
                    meeting_name,
                    started_at,
                    started_at,
                ),
            )

        state = LiveMeetingState(
            session_id=session_id,
            meeting_id=meeting_id,
            meeting_name=meeting_name,
            meet_url=validation.normalized_url,
            company_id=company["id"],
            company_name=company["name"],
            role=agent_role if agent_role in ROLE_STRATEGIES else "Sales Manager",
            voice_name=voice_name,
            input_device_id=input_device_id,
            output_device_id=output_device_id,
        )

        async def _emitter(ev: str, payload: Any) -> None:
            await self._emit(session_id, ev, payload)

        session = RealTimeMeetingSession(db=self.db, state=state, emit=_emitter)
        self.sessions[session_id] = session
        session.start()
        return state.to_snapshot()

    async def stop_all(self) -> None:
        for sess in list(self.sessions.values()):
            sess.stop_event.set()
