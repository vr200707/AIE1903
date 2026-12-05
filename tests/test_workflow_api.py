import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app import notifications, workflow_service
from app.workflow_api import create_workflow_router
from app.workflow_store import WorkflowStore


PROFILE = {
    "schema_version": "1.0.0",
    "candidate": {
        "basic_info": {"name": "Alice Example"},
        "overall_evaluation": {
            "summary": "Strong candidate.",
            "strengths": ["Research leadership"],
            "risks": [],
        },
    },
}

SUMMARY = {
    "summary": "Strong candidate with independent research.",
    "strengths": ["Research leadership"],
    "risks": ["Graduation year needs verification"],
    "recommended_focus_areas": ["Personal contribution"],
}

QUESTION_SET = {
    "schema_version": "1.0.0",
    "question_set_id": "qset_1",
    "profile_id": "prf_1",
    "status": "draft",
    "candidate_token": None,
    "language": "en",
    "role_context": "Assistant Professor",
    "candidate_name": "Alice Example",
    "questions": [
        {
            "question_id": "q_01",
            "order": 1,
            "text": "Walk us through your flagship research.",
            "competency": "research_impact",
            "objective": "Clarify personal contribution",
            "why_it_matters": "Ownership matters",
            "answer_seconds": 90,
            "source_claims": [],
            "approved": False,
        }
    ],
    "generation": {"model": "deepseek-chat"},
    "warnings": [],
    "created_at": "2026-12-03T10:00:00+00:00",
}


def _resolver(profile_id: str) -> dict:
    if profile_id == "missing":
        raise HTTPException(
            status_code=404,
            detail={"code": "not_found", "detail": "profile_id not found"},
        )
    return PROFILE


class WorkflowApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.original_store = workflow_service.STORE
        workflow_service.STORE = WorkflowStore(root / "workflow")
        self.original_outbox = notifications.MAIL_OUTBOX_DIR
        self.original_settings_path = notifications.SMTP_SETTINGS_PATH
        notifications.MAIL_OUTBOX_DIR = root / "mail_outbox"
        notifications.SMTP_SETTINGS_PATH = root / "workflow" / "smtp_settings.json"

        app = FastAPI()
        app.include_router(create_workflow_router(_resolver))
        self.client = TestClient(app)

        self.summary_patch = mock.patch(
            "app.review_service.chat_json",
            return_value=SUMMARY,
        )
        self.summary_patch.start()
        self.questions_patch = mock.patch(
            "app.workflow_service.generate_question_set",
            return_value=QUESTION_SET,
        )
        self.questions_patch.start()
        self.question_get_patch = mock.patch(
            "app.workflow_service.get_question_set",
            return_value=QUESTION_SET,
        )
        self.question_get_patch.start()

    def tearDown(self) -> None:
        self.summary_patch.stop()
        self.questions_patch.stop()
        self.question_get_patch.stop()
        workflow_service.STORE = self.original_store
        notifications.MAIL_OUTBOX_DIR = self.original_outbox
        notifications.SMTP_SETTINGS_PATH = self.original_settings_path
        self.tmp.cleanup()

    def _create_case(self) -> str:
        response = self.client.post(
            "/api/recruitment/cases",
            json={
                "profile_id": "prf_1",
                "role_context": "Assistant Professor",
                "reviewer_emails": ["a@example.com", "b@example.com"],
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["case_id"]

    def _submit_review(self, case_id: str, email: str, decision: str) -> dict:
        response = self.client.post(
            f"/api/recruitment/cases/{case_id}/reviews",
            json={"reviewer_email": email, "decision": decision, "comments": "ok"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_create_case_with_missing_profile_returns_404(self) -> None:
        response = self.client.post(
            "/api/recruitment/cases",
            json={
                "profile_id": "missing",
                "reviewer_emails": ["a@example.com", "b@example.com"],
            },
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["detail"]["code"], "not_found")

    def test_all_pass_reviews_auto_advance_to_question_review(self) -> None:
        case_id = self._create_case()
        self._submit_review(case_id, "a@example.com", "pass")
        second = self._submit_review(case_id, "b@example.com", "pass")
        self.assertTrue(second["auto_advanced"])
        self.assertEqual(second["case_status"], "question_review")

        detail = self.client.get(f"/api/recruitment/cases/{case_id}").json()
        self.assertEqual(detail["status"], "question_review")
        self.assertEqual(detail["question_set"]["question_set_id"], "qset_1")
        self.assertEqual(detail["question_versions"][0]["version"], 1)

    def test_pass_and_on_hold_advance_to_on_hold(self) -> None:
        case_id = self._create_case()
        self._submit_review(case_id, "a@example.com", "pass")
        second = self._submit_review(case_id, "b@example.com", "on_hold")
        self.assertTrue(second["auto_advanced"])
        self.assertEqual(second["case_status"], "on_hold")

    def test_unassigned_reviewer_returns_422(self) -> None:
        case_id = self._create_case()
        response = self.client.post(
            f"/api/recruitment/cases/{case_id}/reviews",
            json={
                "reviewer_email": "c@example.com",
                "decision": "pass",
                "comments": "ok",
            },
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["code"], "reviewer_not_assigned")

    def test_feedback_on_missing_question_returns_404(self) -> None:
        case_id = self._create_case()
        self._submit_review(case_id, "a@example.com", "pass")
        self._submit_review(case_id, "b@example.com", "pass")
        response = self.client.post(
            f"/api/recruitment/cases/{case_id}/questions/q_99/feedback",
            json={
                "action": "delete",
                "comment": "remove",
                "reviewer_email": "a@example.com",
            },
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["detail"]["code"], "question_not_found")

    def test_regenerate_falls_back_on_invalid_model_output(self) -> None:
        case_id = self._create_case()
        self._submit_review(case_id, "a@example.com", "pass")
        self._submit_review(case_id, "b@example.com", "pass")
        with mock.patch(
            "app.question_feedback.chat_json",
            return_value={"questions": []},
        ):
            response = self.client.post(
                f"/api/recruitment/cases/{case_id}/questions/regenerate",
                json={},
            )
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        self.assertFalse(body["regenerated"])
        self.assertEqual(body["version"], 1)
        self.assertTrue(
            any(
                warning["code"] == "question_regeneration_fallback"
                for warning in body["warnings"]
            )
        )


if __name__ == "__main__":
    unittest.main()
