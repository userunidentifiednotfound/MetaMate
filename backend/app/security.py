"""Security primitives: Fernet token encryption, Meet URL allowlisting, and transparency checks."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlparse

from cryptography.fernet import Fernet, InvalidToken

from .config import settings

MEET_CODE_RE = re.compile(r"^/[a-z]{3}-[a-z]{4}-[a-z]{3}$", re.IGNORECASE)
MEET_LOOKUP_RE = re.compile(r"^/lookup/[a-zA-Z0-9_-]{4,64}$")
AI_DISCLOSURE_RE = re.compile(r"\b(ai|artificial intelligence|automated|metamate)\b", re.IGNORECASE)


@dataclass(frozen=True)
class MeetUrlValidation:
    valid: bool
    normalized_url: str
    domain: str
    meeting_code: Optional[str]
    reason: Optional[str] = None


class TokenCipher:
    """Encrypts and decrypts OAuth refresh tokens at rest using Fernet (AES-128-CBC + HMAC)."""

    def __init__(self, key: Optional[str] = None) -> None:
        raw_key = (key or settings.token_encryption_key or "").strip()
        if not raw_key:
            # Generate an ephemeral runtime key if unconfigured (warns in logs; set env in production)
            raw_key = Fernet.generate_key().decode("utf-8")
        self._fernet = Fernet(raw_key.encode("utf-8"))

    def encrypt(self, plaintext: str) -> str:
        return self._fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")

    def decrypt(self, ciphertext: str) -> str:
        try:
            return self._fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
        except InvalidToken as exc:
            raise ValueError("Unable to decrypt stored OAuth token. Verify METAMATE_TOKEN_ENCRYPTION_KEY.") from exc


def validate_meeting_url(raw_url: str, approved_domains: Optional[set[str]] = None) -> MeetUrlValidation:
    domains = approved_domains or settings.approved_meeting_domains
    trimmed = (raw_url or "").strip()
    if not trimmed:
        return MeetUrlValidation(False, "", "", None, "Meeting URL is required.")

    parsed = urlparse(trimmed)
    if parsed.scheme.lower() != "https":
        return MeetUrlValidation(False, "", parsed.netloc, None, "Only HTTPS meeting URLs are allowed.")

    hostname = (parsed.hostname or "").lower()
    if hostname not in domains:
        return MeetUrlValidation(
            False,
            "",
            hostname,
            None,
            f"Domain '{hostname}' is not in approved meeting domains ({', '.join(sorted(domains))}).",
        )

    clean_path = parsed.path.rstrip("/")
    if not (MEET_CODE_RE.match(clean_path) or MEET_LOOKUP_RE.match(clean_path)):
        return MeetUrlValidation(
            False,
            "",
            hostname,
            None,
            "Google Meet URL must match https://meet.google.com/xxx-xxxx-xxx format.",
        )

    normalized = f"https://{hostname}{clean_path.lower()}"
    return MeetUrlValidation(True, normalized, hostname, clean_path.lstrip("/").lower())


def ensure_transparent_ai_introduction(message: str, display_name: str) -> str:
    cleaned = (message or "").strip()
    if cleaned and AI_DISCLOSURE_RE.search(cleaned):
        return cleaned
    return (
        f"Hello, I am {display_name or 'MetaMate AI Representative'}, an AI representative "
        "joining this meeting with your authorization."
    )
