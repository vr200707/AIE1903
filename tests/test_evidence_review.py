import unittest
from unittest.mock import patch

from app.evidence_review import build_review, rate_gap_importance


class EvidenceReviewTests(unittest.TestCase):
    def test_importance_uses_fixed_weights_and_orders_high_priority_first(self):
        candidates = [
            {"id": "minor", "claim": "Event attendance", "focus": "collaboration", "sources": []},
            {"id": "core", "claim": "Personally led the validation experiment", "focus": "evidence_clarity", "sources": []},
        ]
        output = {"ratings": [
            {"id": "g1", "role_relevance": 0, "clarification_impact": 0, "evidence_gap": 0, "reason": "Attendance adds no evidence about the selected work."},
            {"id": "g2", "role_relevance": 4, "clarification_impact": 3, "evidence_gap": 2, "reason": "The claim directly concerns the role’s core validation work."},
        ]}
        with patch("app.evidence_review.chat_json", return_value=output) as model:
            ranked = rate_gap_importance(candidates, ["collaboration", "evidence_clarity"], "Validation researcher")
        self.assertEqual([(row["id"], row["importance"]) for row in ranked], [("core", 10), ("minor", 1)])
        self.assertIn("Validation researcher", model.call_args.args[1])
        self.assertEqual(model.call_args.kwargs["stage"], "evidence_importance")

    def test_invalid_or_missing_ai_rating_does_not_display_a_made_up_score(self):
        candidates = [{"id":"one", "claim":"Independent contribution", "focus":"ownership_leadership", "sources":[]}]
        for result in ({"ratings":[]}, {"ratings":[
            {"id":"g1", "role_relevance":5, "clarification_impact":3, "evidence_gap":2, "reason":"Out of range"},
        ]}):
            with self.subTest(result=result), patch("app.evidence_review.chat_json", return_value=result):
                with self.assertRaises(ValueError):
                    rate_gap_importance(candidates, ["ownership_leadership"], "")

    def test_offline_review_excludes_resolved_and_minor_items_and_limits_duplicates(self):
        def publication(title, status):
            return {"title": title, "year": 2024, "author_role": "Co-author",
                    "evidence": [{"evidence": title, "evidence_status": status}]}

        profile = {"candidate": {
            "awards_funding": {"awards": [{
                "name": "Conference Registration Scholarship",
                "evidence": [{"evidence": "Registration award", "evidence_status": "not_found_public"}],
            }]},
            "publications_impact": {"publications": [
                publication("Verified project", "confirmed"),
                publication("Project 0", "not_found_public"),
                publication("project 0", "not_found_public"),
                *(publication(f"Project {index}", "not_found_public") for index in range(1, 11)),
            ]},
        }}
        review = build_review(profile, ["research_impact", "ownership_leadership", "teaching"], [], [], [], use_ai=False)
        self.assertEqual(len(review["items"]), 8)
        labels = [item["claim"].lower() for item in review["items"]]
        self.assertEqual(sum("project 0" in label for label in labels), 1)
        self.assertFalse(any("verified project" in label or "registration" in label for label in labels))
        self.assertTrue(all(item["question"].endswith("?") for item in review["items"]))

    def test_linked_claims_and_incomplete_searches_are_excluded_even_if_also_marked_missing(self):
        def publication(title, *sources):
            return {"title": title, "year": 2024, "evidence": [
                {"source_type": "resume", "evidence_status": "confirmed", "evidence": title},
                *sources,
            ]}

        not_found = {"source": "ExternalVerifier", "evidence_status": "not_found_public"}
        profile = {"candidate": {"publications_impact": {"publications": [
            publication("Missing project", not_found),
            publication("Linked project", not_found, {"source_url": "https://example.test/source", "evidence_status": "to_verify"}),
            publication("Confirmed project", not_found, {"source_type": "bibliographic_database", "evidence_status": "confirmed"}),
            publication("Conflicting project", not_found, {"evidence_status": "conflict"}),
            publication("Search unavailable", {"source": "ExternalVerifier", "evidence_status": "to_verify"}),
        ]}}}
        review = build_review(profile, ["research_impact", "ownership_leadership", "teaching"], [], [], [], use_ai=False)
        self.assertEqual([item["claim"] for item in review["items"]], ["Publication: Missing project (2024)"])

    def test_ai_can_leave_a_short_list_after_considering_written_answers(self):
        profile = {"candidate": {"publications_impact": {"publications": [
            {"title": "Experiment A", "year": 2024, "evidence": [{"evidence_status": "not_found_public"}]},
            {"title": "Experiment B", "year": 2024, "evidence": [{"evidence_status": "not_found_public"}]},
        ]}}}
        materials = [{"type": "written answer", "answer": "I independently designed the control in Experiment A."}]
        response = {"items": [
            {"claim_id": "C2", "focus": "research_impact", "group": "Experiment B", "priority": 3,
             "support": "A result was reported.", "gap": "Replication is unclear.",
             "question": "How did you replicate the result from Experiment B?"},
            {"claim_id": "C99", "focus": "research_impact", "group": "Unknown", "priority": 3,
             "support": "Unknown", "gap": "Unknown", "question": "What did you do?"},
        ]}
        with patch("app.evidence_review.chat_json", return_value=response) as model:
            result = build_review(profile, ["research_impact", "ownership_leadership", "teaching"],
                                  materials, [], [], use_ai=True)
        self.assertIn(materials[0]["answer"], model.call_args.args[1])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual([item["claim"] for item in result["items"]], ["Publication: Experiment B (2024)"])
