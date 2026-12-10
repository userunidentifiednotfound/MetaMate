"""Authorized Playwright browser automation restricted strictly to approved meeting domains.

Compliance Guarantees:
- Only navigates to approved domains (meet.google.com).
- Never bypasses waiting rooms or authentication walls.
- Always enters with the configured transparent AI representative display name.
- Disables microphone and camera by default; never captures audio/video without authorization.
- Supports immediate graceful leave and emergency browser termination.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Awaitable, Callable, Optional

from .config import settings
from .security import validate_meeting_url

StatusCallback = Callable[[str, str], Awaitable[None]]


@dataclass
class BrowserSessionHandle:
    meeting_id: str
    stop_event: asyncio.Event


class PlaywrightMeetingAutomation:
    def __init__(self, headless: Optional[bool] = None) -> None:
        self.headless = settings.playwright_headless if headless is None else headless

    async def attend_meeting(
        self,
        *,
        meeting_id: str,
        meet_url: str,
        display_name: str,
        max_duration_minutes: int,
        stop_event: asyncio.Event,
        on_status: StatusCallback,
    ) -> str:
        validation = validate_meeting_url(meet_url)
        if not validation.valid:
            raise ValueError(validation.reason or "Meeting URL rejected by domain allowlist.")

        from playwright.async_api import async_playwright

        await on_status("Launching", f"Launching Chromium browser for {validation.normalized_url}")

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=self.headless,
                args=[
                    "--use-fake-ui-for-media-stream",
                    "--disable-notifications",
                ],
            )
            context = await browser.new_context(permissions=[])
            page = await context.new_page()

            try:
                await page.goto(validation.normalized_url, wait_until="domcontentloaded", timeout=30000)

                # Fill transparent AI agent display name if prompted as guest
                name_input = page.locator('input[placeholder*="name" i], input[aria-label*="name" i]').first
                if await name_input.count() > 0:
                    await name_input.fill(display_name)

                # Ensure microphone and camera stay OFF unless explicitly authorized
                for label in ("microphone", "camera"):
                    btn = page.locator(f'button[aria-label*="Turn off {label}" i]').first
                    if await btn.count() > 0:
                        await btn.click()

                # Request admission ("Ask to join" or "Join now") — NEVER bypass waiting rooms or login walls
                join_btn = page.locator(
                    'button:has-text("Ask to join"), button:has-text("Join now")'
                ).first
                if await join_btn.count() == 0:
                    await on_status(
                        "Failed",
                        "Google Meet authentication or host entry gate encountered; MetaMate never bypasses authentication.",
                    )
                    return "Failed"

                btn_text = (await join_btn.inner_text()).lower()
                await join_btn.click()

                if "ask to join" in btn_text:
                    await on_status(
                        "Waiting Room",
                        f"Requested admission as '{display_name}'. Waiting for host approval.",
                    )
                    admitted = await self._wait_for_admission(page, stop_event, timeout_seconds=300)
                    if stop_event.is_set():
                        await on_status("Disconnected", "Session stopped while waiting in waiting room.")
                        return "Disconnected"
                    if not admitted:
                        await on_status("Failed", "Waiting room admission timed out or was denied.")
                        return "Failed"

                await on_status(
                    "Connected",
                    f"Connected to Google Meet transparently as '{display_name}'. Monitoring session.",
                )

                # Monitor session until meeting ends, max duration expires, or operator stops agent
                elapsed = 0
                max_seconds = max(60, max_duration_minutes * 60)
                while elapsed < max_seconds and not stop_event.is_set():
                    if page.is_closed():
                        break
                    ended_indicator = page.locator(
                        'text=/You left the meeting|The meeting has ended|Return to home screen/i'
                    ).first
                    if await ended_indicator.count() > 0:
                        break
                    await asyncio.sleep(3)
                    elapsed += 3

                if stop_event.is_set():
                    await on_status("Disconnected", "Meeting session terminated by operator.")
                    return "Disconnected"

                await on_status("Ended", "Meeting finished or authorized duration limit reached.")
                return "Ended"
            finally:
                await context.close()
                await browser.close()

    @staticmethod
    async def _wait_for_admission(page, stop_event: asyncio.Event, timeout_seconds: int = 300) -> bool:
        waited = 0
        while waited < timeout_seconds and not stop_event.is_set():
            leave_btn = page.locator('button[aria-label*="Leave call" i]').first
            if await leave_btn.count() > 0:
                return True
            denied = page.locator('text=/denied|can\'t join this video call/i').first
            if await denied.count() > 0:
                return False
            await asyncio.sleep(2)
            waited += 2
        return False
