"""FastAPI routes for the recruitment workflow under ``/api/recruitment``."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from app import notifications, workflow_service
from app import question_feedback
from app import review_service


ProfileResolver = Callable[[str], dict[str, Any]]


def _http_error(status: int, code: str, detail: str) -> HTTPException:
    return HTTPException(
        status_code=status,
        detail={"code": code, "detail": detail},
    )


def _workflow_status(code: str) -> int:
    if code.endswith("_not_found"):
        return 404
    if code in {
        "review_already_submitted",
        "invalid_case_state",
        "invalid_transition",
        "smtp_not_configured",
    }:
        return 409
    return 422


def _error_from(exc: Exception) -> HTTPException:
    code = getattr(exc, "code", "workflow_error")
    detail = getattr(exc, "detail", str(exc))
    return _http_error(_workflow_status(code), code, detail)


def _require_string(body: dict[str, Any], key: str) -> str:
    value = body.get(key)
    if not isinstance(value, str) or not value.strip():
        raise _http_error(422, f"missing_{key}", f"Provide a non-empty {key}.")
    return value.strip()


def _clean_reviewer_emails(value: Any) -> list[str]:
    if value is None:
        value = workflow_service._default_reviewers()
    if not isinstance(value, list):
        raise _http_error(
            422,
            "invalid_reviewer_emails",
            "reviewer_emails must be a list of email addresses.",
        )
    emails: list[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip() or "@" not in item:
            raise _http_error(
                422,
                "invalid_reviewer_emails",
                "reviewer_emails must contain valid email addresses.",
            )
        email = item.strip()
        if email not in emails:
            emails.append(email)
    if not emails:
        raise _http_error(
            422,
            "invalid_reviewer_emails",
            "At least one reviewer email is required.",
        )
    return emails


def create_workflow_router(profile_resolver: ProfileResolver) -> APIRouter:
    router = APIRouter(prefix="/api/recruitment")

    @router.post("/cases")
    def create_case(body: dict[str, Any]) -> JSONResponse:
        profile_id = _require_string(body, "profile_id")
        role_context = body.get("role_context")
        if role_context is not None and not isinstance(role_context, str):
            raise _http_error(
                422,
                "invalid_role_context",
                "role_context must be a string when provided.",
            )
        raw_reviewers = body.get("required_reviewers", 2)
        if (
            isinstance(raw_reviewers, bool)
            or not isinstance(raw_reviewers, int)
            or raw_reviewers < 1
        ):
            raise _http_error(
                422,
                "invalid_required_reviewers",
                "required_reviewers must be a positive integer.",
            )
        reviewer_emails = _clean_reviewer_emails(body.get("reviewer_emails"))
        if len(reviewer_emails) < raw_reviewers:
            raise _http_error(
                422,
                "not_enough_reviewers",
                "reviewer_emails has fewer entries than required_reviewers.",
            )
        profile = profile_resolver(profile_id)
        try:
            case = workflow_service.create_case(
                profile_id=profile_id,
                profile=profile,
                role_context=role_context.strip() if role_context else None,
                required_reviewers=raw_reviewers,
                reviewer_emails=reviewer_emails,
            )
        except workflow_service.WorkflowError as exc:
            raise _error_from(exc) from exc
        return JSONResponse(status_code=201, content=case)

    @router.get("/cases")
    def list_cases(status: str | None = None) -> dict[str, Any]:
        return {"cases": workflow_service.list_cases(status or None)}

    @router.get("/cases/{case_id}")
    def read_case(case_id: str) -> dict[str, Any]:
        case = workflow_service.get_case(case_id)
        if case is None:
            raise _http_error(404, "case_not_found", "Case not found.")
        return {
            "schema_version": "1.0.0",
            "case_id": case["case_id"],
            "profile_id": case["profile_id"],
            "candidate_name": case["candidate_name"],
            "role_context": case["role_context"],
            "status": case["status"],
            "required_reviewers": case["required_reviewers"],
            "reviewer_emails": case["reviewer_emails"],
            "review_summary": case["review_summary"],
            "reviews": workflow_service.STORE.list_reviews(case_id),
            "question_set": workflow_service.get_current_question_set(case_id),
            "question_versions": workflow_service.STORE.list_question_versions(
                case_id
            ),
            "timeline": case["timeline"],
            "warnings": case["warnings"],
            "error": case["error"],
            "created_at": case["created_at"],
            "updated_at": case["updated_at"],
        }

    @router.post("/cases/{case_id}/reviews")
    def submit_review(case_id: str, body: dict[str, Any]) -> JSONResponse:
        reviewer_email = _require_string(body, "reviewer_email")
        decision = _require_string(body, "decision")
        comments = body.get("comments")
        if comments is not None and not isinstance(comments, str):
            raise _http_error(
                422,
                "invalid_comments",
                "comments must be a string when provided.",
            )
        try:
            review = review_service.submit_review(
                case_id,
                reviewer_email,
                decision,
                comments,
            )
        except workflow_service.WorkflowError as exc:
            raise _error_from(exc) from exc
        return JSONResponse(status_code=201, content=review)

    @router.post("/cases/{case_id}/questions/generate")
    def generate_questions(case_id: str, body: dict[str, Any]) -> JSONResponse:
        raw_count = body.get("question_count", workflow_service.DEFAULT_QUESTION_COUNT)
        if (
            isinstance(raw_count, bool)
            or not isinstance(raw_count, int)
            or not (
                workflow_service.QUESTION_COUNT_MIN
                <= raw_count
                <= workflow_service.QUESTION_COUNT_MAX
            )
        ):
            raise _http_error(
                422,
                "invalid_question_count",
                f"question_count must be between "
                f"{workflow_service.QUESTION_COUNT_MIN} and "
                f"{workflow_service.QUESTION_COUNT_MAX}.",
            )
        try:
            question_set = workflow_service.generate_case_questions(
                case_id,
                raw_count,
            )
        except workflow_service.WorkflowError as exc:
            raise _error_from(exc) from exc
        return JSONResponse(status_code=201, content=question_set)

    @router.post("/cases/{case_id}/questions/{question_id}/feedback")
    def submit_feedback(
        case_id: str,
        question_id: str,
        body: dict[str, Any],
    ) -> JSONResponse:
        action = _require_string(body, "action")
        reviewer_email = _require_string(body, "reviewer_email")
        comment = body.get("comment")
        if comment is not None and not isinstance(comment, str):
            raise _http_error(
                422,
                "invalid_comment",
                "comment must be a string when provided.",
            )
        try:
            feedback = question_feedback.submit_question_feedback(
                case_id,
                question_id,
                action=action,
                comment=comment,
                reviewer_email=reviewer_email,
            )
        except workflow_service.WorkflowError as exc:
            raise _error_from(exc) from exc
        return JSONResponse(status_code=201, content=feedback)

    @router.post("/cases/{case_id}/questions/regenerate")
    def regenerate_questions(case_id: str, body: dict[str, Any]) -> JSONResponse:
        try:
            question_set = question_feedback.regenerate_case_questions(case_id)
        except workflow_service.WorkflowError as exc:
            raise _error_from(exc) from exc
        return JSONResponse(status_code=201, content=question_set)

    @router.get("/cases/{case_id}/invitation")
    def resolve_invitation(case_id: str, token: str) -> dict[str, str]:
        from urllib.parse import parse_qs, urlsplit

        for item in notifications.list_outbox(case_id):
            if item.get("kind") != "review_request":
                continue
            link = item["body_text"].splitlines()[-1]
            if token and parse_qs(urlsplit(link).query).get("token") == [token]:
                return {"reviewer_email": item["to"]}
        raise _http_error(404, "invitation_not_found", "Review invitation not found.")

    @router.get("/outbox")
    def read_outbox(case_id: str | None = None) -> dict[str, Any]:
        return {"items": notifications.list_outbox(case_id or None)}

    @router.get("/settings/smtp")
    def read_smtp_settings() -> dict[str, Any]:
        return notifications.get_smtp_settings_masked()

    @router.put("/settings/smtp")
    def save_smtp_settings(body: dict[str, Any]) -> dict[str, Any]:
        try:
            settings = notifications.save_smtp_settings(body)
            test_send = notifications.send_test_email()
        except ValueError as exc:
            raise _http_error(422, "invalid_smtp_settings", str(exc)) from exc
        except RuntimeError as exc:
            raise _http_error(409, "smtp_not_configured", str(exc)) from exc
        return {"settings": settings, "test_send": test_send}

    @router.delete("/settings/smtp")
    def clear_smtp_settings() -> dict[str, Any]:
        notifications.clear_smtp_settings()
        return {"cleared": True}

    @router.post("/settings/smtp/test")
    def test_smtp_settings() -> dict[str, Any]:
        try:
            return notifications.send_test_email()
        except RuntimeError as exc:
            raise _http_error(409, "smtp_not_configured", str(exc)) from exc

    from app.preinterview import router as interview_router
    router.include_router(interview_router)
    return router
