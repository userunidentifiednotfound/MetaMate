"""
MetaMate Phase 4 — Automated Reporting, Sales Analytics & APScheduler Module (Python FastAPI)

Provides modular scheduled reporting via APScheduler, immutable audit logging,
and strict Human Decision Control guardrails for the local Python backend.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROHIBITED_AUTONOMOUS_ACTIONS = (
    "confirm_deal",
    "accept_contract",
    "commit_pricing",
    "approve_discount",
    "promise_delivery_date",
    "financial_commitment",
    "send_binding_proposal",
    "confirm_order",
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def assert_human_decision_control(action_name: str, is_human_verified: bool) -> None:
    """Enforces Module 11: MetaMate may never independently execute consequential decisions."""
    normalized = action_name.strip().lower()
    if normalized in PROHIBITED_AUTONOMOUS_ACTIONS and not is_human_verified:
        raise PermissionError(
            f"Human Decision Control blocked autonomous '{action_name}'. "
            "An authorized human operator must approve and confirm this action."
        )


def append_immutable_audit(
    db_path: str | Path,
    actor: str,
    actor_role: str,
    origin_type: str,
    action: str,
    entity_type: str,
    entity_id: str,
    outcome: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Append-only audit record stored in the shared MetaMate SQLite database."""
    record_id = f"aud-{uuid.uuid4().hex[:10]}"
    created_at = now_iso()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            INSERT INTO immutable_audit_logs (
                id, actor, actor_role, origin_type, action, entity_type, entity_id, outcome, details_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record_id,
                actor[:80],
                actor_role[:40],
                origin_type,
                action[:140],
                entity_type[:60],
                entity_id[:80],
                outcome[:120],
                json.dumps(details or {}),
                created_at,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    return {
        "id": record_id,
        "actor": actor,
        "actor_role": actor_role,
        "origin_type": origin_type,
        "action": action,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "outcome": outcome,
        "created_at": created_at,
    }


def register_scheduled_report_jobs(scheduler: Any, db_path: str | Path) -> int:
    """Registers enabled report schedules onto an APScheduler AsyncIOScheduler instance."""
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    registered = 0
    try:
        rows = conn.execute(
            "SELECT id, name, report_type, cadence, export_format, delivery_email, email_authorized "
            "FROM report_schedules WHERE enabled = 1"
        ).fetchall()
    except sqlite3.OperationalError:
        return 0
    finally:
        conn.close()

    for row in rows:
        cadence = str(row["cadence"]).lower()
        interval_hours = 24 if cadence == "daily" else 168 if cadence == "weekly" else 720
        job_id = f"phase4_report_{row['id']}"

        def _run_job(sched_row: dict[str, Any] = dict(row)) -> None:
            append_immutable_audit(
                db_path=db_path,
                actor="APScheduler Report Engine",
                actor_role="System",
                origin_type="System Guardrail",
                action=f"Executed scheduled report '{sched_row['name']}'",
                entity_type="report_schedule",
                entity_id=str(sched_row["id"]),
                outcome=f"{sched_row['report_type']} ({sched_row['export_format']})",
                details={"email_authorized": bool(sched_row["email_authorized"])},
            )

        scheduler.add_job(
            _run_job,
            trigger="interval",
            hours=interval_hours,
            id=job_id,
            replace_existing=True,
        )
        registered += 1
    return registered
