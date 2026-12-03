import tempfile
import unittest
from pathlib import Path

from app.workflow_store import WorkflowStore, WorkflowStoreError


class WorkflowStoreTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = WorkflowStore(Path(self.tmp.name))

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _create_case(self, case_id_override: str | None = None) -> dict:
        return self.store.create_case(
            profile_id="prf_1",
            role_context="Assistant Professor",
            candidate_name="Alice",
            required_reviewers=2,
            reviewer_emails=["a@example.com", "b@example.com"],
            review_summary={"summary": "Strong"},
            profile_snapshot={"schema_version": "1.0.0", "candidate": {}},
            status="resume_review",
        )

    def test_create_get_and_update_case(self) -> None:
        case = self._create_case()
        self.assertEqual(case["status"], "resume_review")
        self.assertEqual(case["candidate_name"], "Alice")

        updated = self.store.update_case(case["case_id"], status="on_hold")
        self.assertIsNotNone(updated)
        self.assertEqual(updated["status"], "on_hold")
        self.assertEqual(len(updated["timeline"]), 1)

    def test_list_cases_filters_by_status(self) -> None:
        case = self._create_case()
        self.store.update_case(case["case_id"], status="rejected")
        self.assertEqual(self.store.list_cases("rejected")[0]["case_id"], case["case_id"])
        self.assertEqual(self.store.list_cases("resume_review"), [])

    def test_duplicate_review_is_rejected(self) -> None:
        case = self._create_case()
        self.store.add_review(
            case_id=case["case_id"],
            reviewer_email="a@example.com",
            decision="pass",
            comments=None,
            review_token="token-a",
        )
        with self.assertRaises(WorkflowStoreError) as raised:
            self.store.add_review(
                case_id=case["case_id"],
                reviewer_email="a@example.com",
                decision="pass",
                comments=None,
                review_token="token-a-2",
            )
        self.assertEqual(raised.exception.code, "review_already_submitted")

    def test_timeline_is_appended_through_update(self) -> None:
        case = self._create_case()
        updated = self.store.update_case(
            case["case_id"],
            timeline=case["timeline"] + [{"event": "review_submitted"}],
        )
        self.assertEqual(len(updated["timeline"]), 2)

    def test_question_feedback_append_and_list(self) -> None:
        case = self._create_case()
        feedback = self.store.add_question_feedback(
            case_id=case["case_id"],
            question_set_id="qset_1",
            question_id="q_01",
            action="delete",
            comment="Too generic",
            reviewer_email="a@example.com",
        )
        self.assertEqual(feedback["action"], "delete")
        self.assertEqual(len(self.store.list_question_feedback(case["case_id"])), 1)

    def test_question_version_uniqueness(self) -> None:
        case = self._create_case()
        self.store.add_question_version(
            case_id=case["case_id"],
            version=1,
            question_set_id="qset_1",
            feedback_json=[],
        )
        with self.assertRaises(Exception):
            self.store.add_question_version(
                case_id=case["case_id"],
                version=1,
                question_set_id="qset_2",
                feedback_json=[],
            )


if __name__ == "__main__":
    unittest.main()
