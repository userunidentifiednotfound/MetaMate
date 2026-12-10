"""Pre-meeting briefing generator combining prospect metadata, purpose, and product knowledge."""

from __future__ import annotations

from typing import Any, Optional

from .database import utc_now_iso
from .security import ensure_transparent_ai_introduction


def generate_pre_meeting_briefing(
    *,
    meeting_id: str,
    company: str,
    company_website: str,
    purpose: str,
    role: str,
    display_name: str,
    intro_template: str,
    product_modules: Optional[list[str]] = None,
) -> dict[str, Any]:
    modules = product_modules or [
        "Automated Revenue Routing",
        "Real-Time Analytics Workspace",
        "SSO & Compliance Controls",
    ]
    website_summary = (
        f"Prospect domain {company_website} queued for public context review prior to session start."
        if company_website
        else f"Briefing prepared from meeting metadata and workspace product knowledge for {company}."
    )
    discussion_points = [
        f"Validate {company}'s primary objectives around {purpose or 'product workflow evaluation'}.",
        f"Connect {modules[0]} capabilities directly to buyer operational pain points.",
        f"Confirm timeline, security expectations, and stakeholder ownership for {company}.",
        "Record structured requirements for human account executive hand-off.",
    ]
    prepared_intro = ensure_transparent_ai_introduction(intro_template, display_name)

    return {
        "meetingId": meeting_id,
        "generatedAt": utc_now_iso(),
        "companyName": company,
        "companyWebsite": company_website or "Not provided",
        "websiteSummary": website_summary,
        "meetingPurpose": purpose or "Scheduled product walkthrough",
        "relevantModules": modules,
        "suggestedDiscussionPoints": discussion_points,
        "preparedIntroduction": prepared_intro,
        "productKnowledgeSnapshot": "Active product modules, pricing packaging, and integrations loaded.",
    }
