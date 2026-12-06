"""Seed one fictional question-review case in the regular recruitment store."""
from app import interview_service, workflow_service as workflow

PROFILE = {"candidate": {"basic_info": {"name": "An Lin (sample candidate)"}}}
QUESTIONS = [
    "Choose one project. How did you define the research question and measure the outcome?",
    "Which part of that project did you own? Describe one decision you made.",
    "What would you give a colleague so they could reproduce your results?",
]


def sample():
    name = PROFILE["candidate"]["basic_info"]["name"]
    role = "Research Assistant"
    questions = [dict(question_id=f"q{i}", text=text, order=i) for i, text in enumerate(QUESTIONS, 1)]
    qs = interview_service.STORE.create_question_set(
        profile_id="preview_profile", profile_snapshot=PROFILE, language="en", role_context=role,
        candidate_name=name, questions=questions, document_markdown="", generation={"source": "demo"}, warnings=[])
    case = workflow.STORE.create_case(profile_id="preview_profile", profile_snapshot=PROFILE,
                                      role_context=role, candidate_name=name, required_reviewers=2,
                                      reviewer_emails=[], review_summary=None, status="question_review")
    cid = case["case_id"]
    workflow.STORE.update_case(cid, question_set_id=qs["question_set_id"])
    workflow.STORE.add_question_version(case_id=cid, version=1, question_set_id=qs["question_set_id"], feedback_json=[])
    return {"case_id": cid}


if __name__ == "__main__":
    print(sample()["case_id"])
