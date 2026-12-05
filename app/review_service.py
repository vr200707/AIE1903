"""AI resume summarization and reviewer submission for recruitment cases."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from app.interview_llm import chat_json, model_name
from app.resilience import warning


SYSTEM_PROMPT = """\
You are a hiring committee assistant. The input is a structured candidate profile.
Produce a concise resume review summary in JSON.

Return one JSON object with this exact shape:
{
  "summary": "one paragraph",
  "strengths": ["..."],
  "risks": ["..."],
  "recommended_focus_areas": ["..."]
}

Do not invent facts. Base every statement on the supplied profile.
Do not use markdown fences.
"""

VALID_DECISIONS = {"pass", "pass_with_concerns", "on_hold", "reject"}


def _strip_evidence(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _strip_evidence(item) for key, item in value.items() if key != "evidence"}
    if isinstance(value, list):
        return [_strip_evidence(item) for item in value]
    return value


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def summarize_profile(profile: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Return (review_summary, warnings)."""
    compact = _strip_evidence(profile)
    try:
        payload = chat_json(
            SYSTEM_PROMPT,
            "Candidate profile:\n"
            + json.dumps(compact, ensure_ascii=False, indent=1),
            temperature=0.1,
            stage="resume_review",
        )
        summary = {
            "summary": str(payload.get("summary") or "").strip() or None,
            "strengths": payload.get("strengths")
            if isinstance(payload.get("strengths"), list)
            else [],
            "risks": payload.get("risks")
            if isinstance(payload.get("risks"), list)
            else [],
            "recommended_focus_areas": payload.get("recommended_focus_areas")
            if isinstance(payload.get("recommended_focus_areas"), list)
            else [],
            "generated_by": model_name(),
            "generated_at": _now(),
        }
        if not summary["summary"]:
            raise ValueError("resume summary was empty")
        return summary, []
    except Exception:
        overall = profile.get("candidate", {}).get("overall_evaluation")
        if not isinstance(overall, dict):
            overall = {}
        summary = {
            "summary": overall.get("summary")
            or "Candidate profile could not be summarized automatically.",
            "strengths": overall.get("strengths")
            if isinstance(overall.get("strengths"), list)
            else [],
            "risks": overall.get("risks")
            if isinstance(overall.get("risks"), list)
            else [],
            "recommended_focus_areas": [],
            "generated_by": "fallback",
            "generated_at": _now(),
        }
        warnings = [
            warning(
                "resume_summary_fallback",
                "resume_review",
                "DeepSeek summary failed; using profile overall_evaluation.",
                retryable=True,
                source=None,
            ).as_dict()
        ]
        return summary, warnings


def validate_decision(decision: str) -> str:
    normalized = str(decision or "").strip()
    if normalized not in VALID_DECISIONS:
        from app.workflow_service import WorkflowError

        raise WorkflowError(
            "invalid_decision",
            f"decision must be one of {sorted(VALID_DECISIONS)}.",
        )
    return normalized


def submit_review(
    case_id: str,
    reviewer_email: str,
    decision: str,
    comments: str | None,
) -> dict[str, Any]:
    from app import workflow_service

    case = workflow_service.require_case_status(case_id, {"resume_review"})
    normalized_decision = validate_decision(decision)
    normalized_email = str(reviewer_email or "").strip()
    if normalized_email not in case["reviewer_emails"]:
        from app.workflow_service import WorkflowError

        raise WorkflowError(
            "reviewer_not_assigned",
            "This email is not in the case reviewer list.",
        )

    review_token = workflow_service.new_review_token()
    try:
        review = workflow_service.STORE.add_review(
            case_id=case_id,
            reviewer_email=normalized_email,
            decision=normalized_decision,
            comments=str(comments).strip() if comments else None,
            review_token=review_token,
        )
    except Exception as exc:
        if getattr(exc, "code", None) == "review_already_submitted":
            from app.workflow_service import WorkflowError

            raise WorkflowError(
                "review_already_submitted",
                "This reviewer has already submitted a review for this case.",
            ) from exc
        raise

    workflow_service.record_timeline_event(
        case_id,
        "review_submitted",
        {"decision": normalized_decision, "reviewer_email": normalized_email},
        actor=normalized_email,
    )
    auto_advanced = workflow_service.maybe_advance_after_reviews(case_id)
    updated_case = workflow_service.STORE.get_case(case_id)
    return {
        **review,
        "case_status": updated_case["status"],
        "auto_advanced": auto_advanced,
    }
