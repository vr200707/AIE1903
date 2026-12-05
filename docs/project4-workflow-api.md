# Project 4 Recruitment Workflow API

Backend A owns the recruitment flow bus: cases, resume review, reviewer
notifications, question generation, question feedback/regeneration, and the
service-level state transitions used by Backend B.

All routes live under `/api/recruitment`.

## State machine

```text
created
  -> resume_review        (case created with an AI resume summary)
resume_review
  -> question_generation  (all reviewers submitted pass/pass_with_concerns)
  -> on_hold              (any reviewer submitted on_hold)
  -> rejected             (any reviewer submitted reject)
question_generation
  -> question_review      (question set generated with at least one question)
  -> on_hold              (question generation failed)
question_review
  -> pre_interview        (Backend B / Frontend C publishes or finalizes)
  -> on_hold
pre_interview
  -> scheduling           (Backend B: pre-interview report passed)
  -> on_hold
  -> rejected
scheduling
  -> scheduled            (Backend B: booking succeeded)
  -> on_hold
```

`on_hold`, `rejected`, and `completed` are terminal or manual states and do not
advance automatically in this release.

## Endpoints

### Create a case

`POST /api/recruitment/cases`

```json
{
  "profile_id": "prf_01J0ZYXWVU",
  "role_context": "Assistant Professor in Computer Science",
  "required_reviewers": 2,
  "reviewer_emails": ["alice@example.com", "bob@example.com"]
}
```

Returns `201` with `case_id`, `status: "resume_review"`, `candidate_name`,
`review_summary`, `reviewer_emails`, `notifications`, and `created_at`.

Behavior:

1. Resolve the profile with the existing profile resolver; missing profile
   returns `404`.
2. Generate the AI resume summary. On LLM failure the case still gets created
   using `candidate.overall_evaluation` and a
   `resume_summary_fallback` warning.
3. Queue one review email per reviewer and attempt real delivery when a sender
   account is saved.

### List cases

`GET /api/recruitment/cases?status=resume_review`

Returns `200` with `{ "cases": [...] }`. Each item includes `review_progress`
with `submitted` and `required`.

### Read a case

`GET /api/recruitment/cases/{case_id}`

Returns `200` with the case, its `reviews`, current `question_set`,
`question_versions`, `timeline`, `warnings`, and `error`.

### Submit a resume review

`POST /api/recruitment/cases/{case_id}/reviews`

```json
{
  "reviewer_email": "alice@example.com",
  "decision": "pass",
  "comments": "Strong research record."
}
```

Returns `201` with the review plus `case_status` and `auto_advanced`.

Errors: `404 case_not_found`, `409 review_already_submitted`,
`409 invalid_case_state`, `422 invalid_decision`,
`422 reviewer_not_assigned`.

### Generate questions manually

`POST /api/recruitment/cases/{case_id}/questions/generate`

```json
{ "question_count": 5 }
```

Returns `201` with the same shape as `POST /api/interview/question-sets` plus a
`version` field. This is the same service path used by automatic advancement.

### Submit question feedback

`POST /api/recruitment/cases/{case_id}/questions/{question_id}/feedback`

```json
{
  "action": "delete",
  "comment": "Question 4 is too generic.",
  "reviewer_email": "bob@example.com"
}
```

Returns `201` with the recorded feedback. Feedback does not modify the current
question set; it is consumed by regeneration.

### Regenerate questions from feedback

`POST /api/recruitment/cases/{case_id}/questions/regenerate`

Body may be `{}`. Returns `201` with the new question set plus `version` and
`regenerated: true`. On invalid model output the previous set is returned with
`regenerated: false` and a `question_regeneration_fallback` warning; no new
version is created.

Regeneration rules: only existing `question_id` values, no new questions, no
new facts, keep at least one question, renumber `order`, set `approved` to
`false`, preserve original `source_claims`, clamp `answer_seconds` to 45-180.

### Email outbox

`GET /api/recruitment/outbox?case_id=...`

Returns `200` with `{ "items": [...] }`. This is also the source of truth for
the "mail sent" proof during demos.

## SMTP sender settings

One sender account at a time. Saving a new account overwrites the previous one.

```text
GET    /api/recruitment/settings/smtp
PUT    /api/recruitment/settings/smtp
DELETE /api/recruitment/settings/smtp
POST   /api/recruitment/settings/smtp/test
```

`PUT` body:

```json
{
  "smtp_host": "smtp.qq.com",
  "smtp_port": 587,
  "username": "123456@qq.com",
  "password": "authorization-code",
  "from_email": "123456@qq.com",
  "tls": true
}
```

`PUT` saves the account, sends a test message to `from_email`, and returns the
masked settings plus the test result. `GET` never returns the password.
`DELETE` clears the saved account.

## Backend B service contract

Backend B imports these from `app.workflow_service` instead of calling HTTP:

```python
get_case(case_id)
require_case_status(case_id, allowed)
advance_case(case_id, target_status, actor=..., reason=...)
record_timeline_event(case_id, event_type, payload=None, actor="system")
get_current_question_set(case_id)
profile_snapshot_for_case(case_id)
```

`require_case_status` raises `WorkflowError("invalid_case_state", ...)` when the
case is not in an allowed state. `advance_case` validates the transition against
the allowed transition table.

## Error shape

Every error response uses:

```json
{ "detail": { "code": "case_not_found", "detail": "Case not found." } }
```

## Frontend C contract notes

- Reviewer decisions are recorded only when the reviewer submits the form.
- The case detail page must poll `GET /api/recruitment/cases/{case_id}` every
  3-5 seconds and update status/timeline/reviews/questions automatically; there
  is no manual refresh step in the demo.
- The review link is
  `{WORKFLOW_FRONTEND_BASE_URL}/recruitment/{case_id}/review?token={token}`.
