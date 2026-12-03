"""Question-level feedback recording and feedback-driven regeneration."""

from __future__ import annotations

import json
from typing import Any

from app import workflow_service
from app.interview_llm import chat_json, model_name
from app.interview_questions import COMPETENCIES, render_question_document
from app.interview_service import STORE as INTERVIEW_STORE
from app.resilience import warning


VALID_ACTIONS = {"keep", "edit", "delete"}
ANSWER_SECONDS_MIN = 45
ANSWER_SECONDS_MAX = 180

SYSTEM_PROMPT = """\
You are a hiring committee question editor.
You receive the current interview questions and reviewer feedback.
Return the revised question list as one JSON object:

{"questions": [
  {
    "question_id": "q_01",
    "text": "...",
    "competency": "research_impact",
    "objective": "...",
    "why_it_matters": "...",
    "answer_seconds": 90
  }
]}

Rules:
1. Only use question_id values that exist in the current list.
2. Feedback with action "delete" means omit that question.
3. Feedback with action "edit" means revise that question.
4. Feedback with action "keep" means keep that question as-is or with minor polish.
5. Do not invent new question_id values.
6. Keep at least one question.
7. Do not add facts, achievements, numbers, or evidence beyond the current questions.
"""


def _next_version(case_id: str) -> int:
    latest = workflow_service.STORE.latest_question_version(case_id)
    return 1 if latest is None else int(latest["version"]) + 1


def submit_question_feedback(
    case_id: str,
    question_id: str,
    *,
    action: str,
    comment: str | None,
    reviewer_email: str,
) -> dict[str, Any]:
    workflow_service.require_case_status(case_id, {"question_review"})
    normalized_action = str(action or "").strip()
    if normalized_action not in VALID_ACTIONS:
        raise workflow_service.WorkflowError(
            "invalid_action",
            f"action must be one of {sorted(VALID_ACTIONS)}.",
        )
    current = workflow_service.get_current_question_set(case_id)
    if current is None:
        raise workflow_service.WorkflowError(
            "question_set_not_found",
            "This case has no current question set.",
        )
    if not any(
        question.get("question_id") == question_id
        for question in current.get("questions", [])
    ):
        raise workflow_service.WorkflowError(
            "question_not_found",
            "Question not found in the current question set.",
        )
    return workflow_service.STORE.add_question_feedback(
        case_id=case_id,
        question_set_id=current["question_set_id"],
        question_id=question_id,
        action=normalized_action,
        comment=str(comment).strip() if comment else None,
        reviewer_email=str(reviewer_email or "").strip(),
    )


def _editable_questions(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "question_id": question.get("question_id"),
            "text": question.get("text"),
            "competency": question.get("competency"),
            "objective": question.get("objective"),
            "why_it_matters": question.get("why_it_matters"),
            "answer_seconds": question.get("answer_seconds"),
        }
        for question in questions
    ]


def _regenerate_questions(
    current_questions: list[dict[str, Any]],
    feedback_items: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], bool]:
    by_id = {question.get("question_id"): question for question in current_questions}
    delete_ids = {
        item["question_id"]
        for item in feedback_items
        if item.get("action") == "delete"
    }
    # Keep at least one question even when reviewers asked to delete all of them.
    if len(delete_ids) >= len(current_questions) and delete_ids:
        delete_ids = set(list(delete_ids)[1:])

    user_prompt = (
        "Current questions:\n"
        + json.dumps(_editable_questions(current_questions), ensure_ascii=False, indent=1)
        + "\n\nReviewer feedback:\n"
        + json.dumps(feedback_items, ensure_ascii=False, indent=1)
        + "\n\nReturn the revised question list now."
    )
    try:
        payload = chat_json(
            SYSTEM_PROMPT,
            user_prompt,
            temperature=0.2,
            stage="question_regeneration",
        )
        raw_questions = payload.get("questions")
        if not isinstance(raw_questions, list) or not raw_questions:
            raise ValueError("model returned no questions")

        seen: set[str] = set()
        revised: list[dict[str, Any]] = []
        for raw in raw_questions:
            if not isinstance(raw, dict):
                raise ValueError("question entry must be an object")
            question_id = raw.get("question_id")
            original = by_id.get(question_id)
            if question_id is None or original is None or question_id in seen:
                raise ValueError("model returned an invalid question_id")
            if question_id in delete_ids:
                continue
            if not str(raw.get("text") or "").strip():
                raise ValueError("model returned an empty question text")
            competency = raw.get("competency")
            if competency not in COMPETENCIES:
                raise ValueError("model returned an invalid competency")
            answer_seconds = raw.get("answer_seconds")
            if isinstance(answer_seconds, bool) or not isinstance(
                answer_seconds, (int, float)
            ):
                raise ValueError("model returned an invalid answer_seconds")
            clamped_seconds = int(
                max(
                    ANSWER_SECONDS_MIN,
                    min(ANSWER_SECONDS_MAX, int(answer_seconds)),
                )
            )
            seen.add(question_id)
            revised.append(
                {
                    **original,
                    "text": str(raw["text"]).strip(),
                    "competency": competency,
                    "objective": str(raw.get("objective") or original.get("objective") or ""),
                    "why_it_matters": str(
                        raw.get("why_it_matters") or original.get("why_it_matters") or ""
                    ),
                    "answer_seconds": clamped_seconds,
                    "approved": False,
                }
            )

        if not revised:
            raise ValueError("model deleted every question")
        for index, question in enumerate(revised, start=1):
            question["order"] = index
        return revised, [], True
    except Exception:
        fallback_warning = warning(
            "question_regeneration_fallback",
            "question_review",
            "Question regeneration failed; keeping the previous question set.",
            retryable=True,
            source=None,
        ).as_dict()
        return current_questions, [fallback_warning], False


def regenerate_case_questions(case_id: str) -> dict[str, Any]:
    case = workflow_service.require_case_status(case_id, {"question_review"})
    current = workflow_service.get_current_question_set(case_id)
    if current is None:
        raise workflow_service.WorkflowError(
            "question_set_not_found",
            "This case has no current question set.",
        )
    feedback_items = workflow_service.STORE.list_question_feedback(case_id)
    revised, warnings, is_new = _regenerate_questions(
        current.get("questions", []),
        feedback_items,
    )
    if not is_new:
        latest = workflow_service.STORE.latest_question_version(case_id)
        return {
            **current,
            "version": None if latest is None else latest["version"],
            "warnings": list(current.get("warnings") or []) + warnings,
            "regenerated": False,
        }

    document = render_question_document(
        profile_id=case["profile_id"],
        candidate_name=case.get("candidate_name"),
        role_context=case.get("role_context"),
        questions=revised,
        generation={"model": model_name(), "feedback_count": len(feedback_items)},
    )
    created = INTERVIEW_STORE.create_question_set(
        profile_id=case["profile_id"],
        profile_snapshot=workflow_service.profile_snapshot_for_case(case_id),
        language="en",
        role_context=case.get("role_context"),
        candidate_name=case.get("candidate_name"),
        questions=revised,
        document_markdown=document,
        generation={"model": model_name(), "feedback_count": len(feedback_items)},
        warnings=[],
    )
    version = _next_version(case_id)
    workflow_service.STORE.add_question_version(
        case_id=case_id,
        version=version,
        question_set_id=created["question_set_id"],
        feedback_json=feedback_items,
    )
    workflow_service.STORE.update_case(
        case_id,
        question_set_id=created["question_set_id"],
    )
    return {**created, "version": version, "regenerated": True}
