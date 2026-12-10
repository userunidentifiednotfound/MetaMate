"""Environment-based configuration for MetaMate Phase 2 FastAPI backend."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Set

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    google_client_id: str = field(default_factory=lambda: os.getenv("GOOGLE_CLIENT_ID", ""))
    google_client_secret: str = field(default_factory=lambda: os.getenv("GOOGLE_CLIENT_SECRET", ""))
    google_redirect_uri: str = field(
        default_factory=lambda: os.getenv(
            "GOOGLE_REDIRECT_URI", "http://localhost:8000/api/auth/google/callback"
        )
    )
    token_encryption_key: str = field(
        default_factory=lambda: os.getenv("METAMATE_TOKEN_ENCRYPTION_KEY", "")
    )
    frontend_origin: str = field(
        default_factory=lambda: os.getenv("METAMATE_FRONTEND_ORIGIN", "http://localhost:3000")
    )
    db_path: str = field(
        default_factory=lambda: os.getenv("METAMATE_DB_PATH", "./metamate_phase2.db")
    )
    playwright_headless: bool = field(
        default_factory=lambda: os.getenv("PLAYWRIGHT_HEADLESS", "false").lower() == "true"
    )
    approved_meeting_domains: Set[str] = field(
        default_factory=lambda: {
            d.strip().lower()
            for d in os.getenv("METAMATE_APPROVED_MEETING_DOMAINS", "meet.google.com").split(",")
            if d.strip()
        }
    )
    # Least-privilege minimum scope: read-only access to calendar events
    oauth_scopes: tuple[str, ...] = (
        "https://www.googleapis.com/auth/calendar.events.readonly",
    )


settings = Settings()
