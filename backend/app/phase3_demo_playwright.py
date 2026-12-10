"""
MetaMate Phase 3 — Local Desktop Autonomous Software Demonstration Runner (Playwright)

Provides an isolated, non-destructive Playwright Chromium session restricted strictly
to user-approved demo domains. Never performs destructive mutations, financial
transactions, or unapproved external navigation.
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

DESTRUCTIVE_KEYWORDS = re.compile(
    r"\b(delete|drop|destroy|purge|terminate|charge|payment|wire|transfer|checkout|purchase|billing|wipe)\b",
    re.IGNORECASE,
)


@dataclass
class DemoStep:
    action_type: str  # navigate | click | highlight | scroll
    target_label: str
    target_url: str
    selector: str = ""
    voice_narration: str = ""


@dataclass
class DemoSessionState:
    demo_app_id: str
    approved_domain: str
    status: str = "Idle"
    current_url: str = ""
    history: list[dict[str, Any]] = field(default_factory=list)


class AutonomousDemoBrowserRunner:
    """Isolated Playwright demo runner with strict approved-domain & safety guardrails."""

    def __init__(self, demo_app_id: str, approved_domain: str) -> None:
        self.state = DemoSessionState(
            demo_app_id=demo_app_id,
            approved_domain=approved_domain.lower().strip(),
        )
        self._playwright: Any = None
        self._browser: Any = None
        self._context: Any = None
        self._page: Any = None
        self._stopped = False

    def validate_target_url(self, url: str) -> None:
        parsed = urlparse(url)
        if parsed.scheme != "https":
            raise ValueError("Only HTTPS URLs are permitted for autonomous software demonstrations.")
        host = (parsed.hostname or "").lower()
        if host != self.state.approved_domain and not host.endswith(f".{self.state.approved_domain}"):
            raise PermissionError(
                f"Blocked navigation to '{host}'. Only approved domain '{self.state.approved_domain}' is allowed."
            )

    def validate_step_safety(self, step: DemoStep) -> None:
        self.validate_target_url(step.target_url)
        if DESTRUCTIVE_KEYWORDS.search(f"{step.action_type} {step.target_label} {step.selector}"):
            raise PermissionError(
                f"Non-destructive safety policy blocked step '{step.target_label}'."
            )

    async def start(self, start_url: str, headless: bool = False) -> None:
        self.validate_target_url(start_url)
        from playwright.async_api import async_playwright

        self._stopped = False
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.launch(headless=headless)
        self._context = await self._browser.new_context(viewport={"width": 1366, "height": 840})
        self._page = await self._context.new_page()
        await self._page.goto(start_url, wait_until="domcontentloaded", timeout=20000)
        self.state.status = "Running Demo"
        self.state.current_url = self._page.url

    async def execute_step(self, step: DemoStep) -> dict[str, Any]:
        if self._stopped or self._page is None:
            raise RuntimeError("Demo browser session is stopped or not started.")
        self.validate_step_safety(step)

        if step.action_type == "navigate":
            await self._page.goto(step.target_url, wait_until="domcontentloaded", timeout=20000)
        elif step.action_type == "click" and step.selector:
            await self._page.locator(step.selector).first.click(timeout=8000)
        elif step.action_type == "scroll":
            await self._page.mouse.wheel(0, 480)
        elif step.action_type == "highlight" and step.selector:
            await self._page.locator(step.selector).first.scroll_into_view_if_needed(timeout=6000)

        self.state.current_url = self._page.url
        record = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "action_type": step.action_type,
            "target_label": step.target_label,
            "url": self.state.current_url,
            "voice_narration": step.voice_narration,
            "status": "Executed",
        }
        self.state.history.append(record)
        await asyncio.sleep(0.4)
        return record

    async def emergency_stop(self) -> None:
        self._stopped = True
        self.state.status = "Stopped (Emergency)"
        try:
            if self._context:
                await self._context.close()
            if self._browser:
                await self._browser.close()
            if self._playwright:
                await self._playwright.stop()
        finally:
            self._context = None
            self._browser = None
            self._playwright = None
            self._page = None
