"""Recruitment workflow orchestration and the case state machine."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from app import notifications
from app.interview_service import generate_question_set, get_question_set
from app.review_service import summarize_profile
from app.workflow_store import WorkflowStore


PROJECT_ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_ROOT = Path(
    os.getenv("WORKFLOW_DATA_DIR", str(PROJECT_ROOT / ".cache" / "workflow"))
)
STORE = WorkflowStore(WORKFLOW_ROOT)

PASS_DECISIONS = {"pass", "pass_with_concerns"}
QUESTION_COUNT_MIN = 5
QUESTION_COUNT_MAX = 7
DEFAULT_QUESTION_COUNT = 5

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "created": {"resume_review"},
    "resume_review": {"question_generation", "on_hold", "rejected"},
    "question_generation": {"question_review", "on_hold"},
    "question_review": {"pre_interview", "on_hold"},
    "pre_interview": {"scheduling", "on_hold", "rejected"},
    "scheduling": {"scheduled", "on_hold"},
}


class WorkflowError(RuntimeError):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_review_token() -> str:
    return uuid4().hex


def _candidate_name(profile: dict[str, Any]) -> str | None:
    candidate = profile.get("candidate", {})
    basic = candidate.get("basic_info", {}) if isinstance(candidate, dict) else {}
    name = basic.get("name") if isinstance(basic, dict) else None
    return str(name).strip() if name else None


def _default_reviewers() -> list[str]:
    raw = os.getenv("WORKFLOW_DEFAULT_REVIEWERS", "")
    return [item.strip() for item in raw.split(",") if item.strip()]


def get_case(case_id: str) -> dict[str, Any] | None:
    return STORE.get_case(case_id)


def require_case_status(
    case_id: str,
    allowed: set[str] | list[str],
) -> dict[str, Any]:
    case = STORE.get_case(case_id)
    if case is None:
        raise WorkflowError("case_not_found", "Case not found.")
    allowed_set = set(allowed)
    if case["status"] not in allowed_set:
        raise WorkflowError(
            "invalid_case_state",
            f"Case is in state {case['status']}; expected one of "
            f"{sorted(allowed_set)}.",
        )
    return case


def list_cases(status: str | None = None) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = []
    for case in STORE.list_cases(status):
        reviews = STORE.list_reviews(case["case_id"])
        cases.append(
            {
                "case_id": case["case_id"],
                "profile_id": case["profile_id"],
                "candidate_name": case["candidate_name"],
                "status": case["status"],
                "review_progress": {
                    "submitted": len(reviews),
                    "required": case["required_reviewers"],
                },
                "created_at": case["created_at"],
                "updated_at": case["updated_at"],
            }
        )
    return cases


def record_timeline_event(
    case_id: str,
    event_type: str,
    payload: dict[str, Any] | None = None,
    actor: str = "system",
    to_status: str | None = None,
) -> dict[str, Any]:
    case = STORE.get_case(case_id)
    if case is None:
        raise WorkflowError("case_not_found", "Case not found.")
    event = {
        "at": _now(),
        "event": event_type,
        "actor": actor,
        "from_status": case["status"],
        "to_status": to_status or case["status"],
        "payload": payload or {},
    }
    timeline = list(case.get("timeline") or []) + [event]
    STORE.update_case(case_id, timeline=timeline)
    return event


def advance_case(
    case_id: str,
    target_status: str,
    *,
    actor: str,
    reason: str,
) -> dict[str, Any]:
    case = STORE.get_case(case_id)
    if case is None:
        raise WorkflowError("case_not_found", "Case not found.")
    allowed = ALLOWED_TRANSITIONS.get(case["status"], set())
    if target_status not in allowed:
        raise WorkflowError(
            "invalid_transition",
            f"Cannot move case from {case['status']} to {target_status}.",
        )
    updated = STORE.update_case(case_id, status=target_status)
    record_timeline_event(
        case_id,
        "status_changed",
        {"from": case["status"], "to": target_status, "reason": reason},
        actor=actor,
        to_status=target_status,
    )
    return updated


def _next_version(case_id: str) -> int:
    latest = STORE.latest_question_version(case_id)
    return 1 if latest is None else int(latest["version"]) + 1


def create_case(
    *,
    profile_id: str,
    profile: dict[str, Any],
    role_context: str | None,
    required_reviewers: int,
    reviewer_emails: list[str],
) -> dict[str, Any]:
    candidate_name = _candidate_name(profile)
    summary, warnings = summarize_profile(profile)
    case = STORE.create_case(
        profile_id=profile_id,
        role_context=role_context,
        candidate_name=candidate_name,
        required_reviewers=required_reviewers,
        reviewer_emails=reviewer_emails,
        review_summary=summary,
        profile_snapshot=profile,
        status="resume_review",
    )
    if warnings:
        STORE.update_case(case["case_id"], warnings=warnings)

    notification_items = []
    for email in reviewer_emails:
        item = notifications.queue_review_request(
            case_id=case["case_id"],
            reviewer_email=email,
            review_token=new_review_token(),
            candidate_name=candidate_name,
        )
        notification_items.append(
            {
                "reviewer_email": email,
                "outbox_id": item["outbox_id"],
                "status": item["status"],
            }
        )

    case = STORE.get_case(case["case_id"])
    return {
        "schema_version": "1.0.0",
        "case_id": case["case_id"],
        "profile_id": case["profile_id"],
        "status": case["status"],
        "candidate_name": case["candidate_name"],
        "review_summary": case["review_summary"],
        "reviewer_emails": case["reviewer_emails"],
        "notifications": notification_items,
        "created_at": case["created_at"],
    }


def generate_case_questions(
    case_id: str,
    question_count: int = DEFAULT_QUESTION_COUNT,
) -> dict[str, Any]:
    case = require_case_status(case_id, {"question_generation", "question_review"})
    if (
        isinstance(question_count, bool)
        or not isinstance(question_count, int)
        or not (QUESTION_COUNT_MIN <= question_count <= QUESTION_COUNT_MAX)
    ):
        raise WorkflowError(
            "invalid_question_count",
            f"question_count must be between {QUESTION_COUNT_MIN} and "
            f"{QUESTION_COUNT_MAX}.",
        )
    snapshot = case.get("profile_snapshot") or {
        "schema_version": "1.0.0",
        "candidate": {},
    }
    question_set = generate_question_set(
        profile_id=case["profile_id"],
        profile_snapshot=snapshot,
        role_context=case["role_context"],
        question_count=question_count,
    )
    version = _next_version(case_id)
    STORE.update_case(case_id, question_set_id=question_set["question_set_id"])
    STORE.add_question_version(
        case_id=case_id,
        version=version,
        question_set_id=question_set["question_set_id"],
        feedback_json=[],
    )
    return {**question_set, "version": version}


def maybe_advance_after_reviews(case_id: str) -> bool:
    case = STORE.get_case(case_id)
    if case is None or case["status"] != "resume_review":
        return False
    reviews = STORE.list_reviews(case_id)
    if len(reviews) < case["required_reviewers"]:
        return False

    decisions = {review["decision"] for review in reviews}
    if decisions <= PASS_DECISIONS:
        advance_case(
            case_id,
            "question_generation",
            actor="system",
            reason="reviews_approved",
        )
        try:
            generate_case_questions(case_id, question_count=DEFAULT_QUESTION_COUNT)
            advance_case(
                case_id,
                "question_review",
                actor="system",
                reason="questions_generated",
            )
        except Exception as exc:
            STORE.update_case(
                case_id,
                error={
                    "code": "question_generation_failed",
                    "detail": str(exc),
                },
            )
            advance_case(
                case_id,
                "on_hold",
                actor="system",
                reason="question_generation_failed",
            )
        return True

    if "reject" in decisions:
        advance_case(case_id, "rejected", actor="system", reason="review_rejected")
    else:
        advance_case(case_id, "on_hold", actor="system", reason="review_on_hold")
    return True


def get_current_question_set(case_id: str) -> dict[str, Any] | None:
    case = STORE.get_case(case_id)
    if case is None or not case["question_set_id"]:
        return None
    return get_question_set(case["question_set_id"])


def profile_snapshot_for_case(case_id: str) -> dict[str, Any]:
    case = STORE.get_case(case_id)
    if case is None:
        raise WorkflowError("case_not_found", "Case not found.")
    return case.get("profile_snapshot") or {
        "schema_version": "1.0.0",
        "candidate": {},
    }
