"""Google OAuth 2.0 Authentication module with Fernet-encrypted refresh token persistence."""

from __future__ import annotations

import json
import secrets
from typing import Any, Optional

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow

from .config import settings
from .database import Database, utc_now_iso
from .security import TokenCipher


class GoogleOAuthManager:
    def __init__(self, db: Database, cipher: TokenCipher) -> None:
        self.db = db
        self.cipher = cipher
        self._pending_states: set[str] = set()

    def _build_client_config(self) -> dict[str, Any]:
        if not settings.google_client_id or not settings.google_client_secret:
            raise RuntimeError(
                "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured in environment variables."
            )
        return {
            "web": {
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
                "redirect_uris": [settings.google_redirect_uri],
            }
        }

    def create_authorization_url(self) -> tuple[str, str]:
        state = secrets.token_urlsafe(32)
        self._pending_states.add(state)
        flow = Flow.from_client_config(
            self._build_client_config(),
            scopes=list(settings.oauth_scopes),
            redirect_uri=settings.google_redirect_uri,
        )
        auth_url, _ = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
            state=state,
        )
        return auth_url, state

    def complete_oauth_callback(self, code: str, state: str, account_email: str = "authorized@google") -> dict[str, Any]:
        if state not in self._pending_states:
            raise ValueError("Invalid or expired OAuth CSRF state parameter.")
        self._pending_states.discard(state)

        flow = Flow.from_client_config(
            self._build_client_config(),
            scopes=list(settings.oauth_scopes),
            redirect_uri=settings.google_redirect_uri,
            state=state,
        )
        flow.fetch_token(code=code)
        creds = flow.credentials
        if not creds.refresh_token:
            raise ValueError("Google OAuth did not return a refresh token. Re-authorize with prompt=consent.")

        self.store_refresh_token(account_email, creds.refresh_token, list(creds.scopes or settings.oauth_scopes))
        return {"connected": True, "accountEmail": account_email, "scopes": list(settings.oauth_scopes)}

    def store_refresh_token(self, account_email: str, refresh_token: str, scopes: list[str]) -> None:
        encrypted = self.cipher.encrypt(refresh_token)
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO oauth_tokens (id, account_email, encrypted_refresh_token, scopes_json, updated_at)
                VALUES (1, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    account_email = excluded.account_email,
                    encrypted_refresh_token = excluded.encrypted_refresh_token,
                    scopes_json = excluded.scopes_json,
                    updated_at = excluded.updated_at
                """,
                (account_email, encrypted, json.dumps(scopes), utc_now_iso()),
            )
        self.db.log_event(
            "google-oauth",
            "calendar_synced",
            f"Google Calendar connected for {account_email} (refresh token encrypted at rest).",
            "success",
        )

    def get_credentials(self) -> Optional[Credentials]:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM oauth_tokens WHERE id = 1").fetchone()
        if not row:
            return None
        refresh_token = self.cipher.decrypt(row["encrypted_refresh_token"])
        scopes = json.loads(row["scopes_json"])
        creds = Credentials(
            token=None,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            scopes=scopes,
        )
        if not creds.valid:
            creds.refresh(Request())
        return creds

    def connection_status(self) -> dict[str, Any]:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT account_email, scopes_json, updated_at FROM oauth_tokens WHERE id = 1"
            ).fetchone()
        if not row:
            return {"connected": False, "accountEmail": None, "scopes": []}
        return {
            "connected": True,
            "accountEmail": row["account_email"],
            "scopes": json.loads(row["scopes_json"]),
            "updatedAt": row["updated_at"],
        }

    def disconnect(self) -> None:
        with self.db.connect() as conn:
            conn.execute("DELETE FROM oauth_tokens WHERE id = 1")
            conn.execute("DELETE FROM calendar_events")
        self.db.log_event(
            "google-oauth",
            "calendar_synced",
            "Google Calendar disconnected and encrypted OAuth tokens purged.",
            "info",
        )
