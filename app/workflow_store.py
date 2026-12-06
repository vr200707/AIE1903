"""SQLite-backed storage for the recruitment workflow.

This mirrors ``app/interview_store.py`` so the project keeps one storage
pattern: a local SQLite database under ``.cache/workflow`` with JSON fields
serialized with ``ensure_ascii=False`` and a re-entrant lock guarding writes.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator
from uuid import uuid4


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _id(prefix: str) -> str:
    return prefix + uuid4().hex[:12]


_MISSING = object()


class WorkflowStoreError(RuntimeError):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail


class WorkflowStore:
    """Local store for recruitment cases, reviews, feedback and versions."""

    def __init__(self, root: Path) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "workflow.sqlite3"
        self._lock = threading.RLock()
        self._initialize()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.db_path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS cases (
                    id TEXT PRIMARY KEY,
                    profile_id TEXT NOT NULL,
                    role_context TEXT,
                    candidate_name TEXT,
                    status TEXT NOT NULL DEFAULT 'created',
                    required_reviewers INTEGER NOT NULL DEFAULT 2,
                    reviewer_emails_json TEXT NOT NULL,
                    review_summary_json TEXT,
                    profile_snapshot_json TEXT,
                    timeline_json TEXT NOT NULL,
                    warnings_json TEXT NOT NULL,
                    error_json TEXT,
                    question_set_id TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS reviews (
                    id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
                    reviewer_email TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    comments TEXT,
                    review_token TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(case_id, reviewer_email)
                );

                CREATE TABLE IF NOT EXISTS question_feedback (
                    id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
                    question_set_id TEXT NOT NULL,
                    question_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    comment TEXT,
                    reviewer_email TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS question_versions (
                    id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
                    version INTEGER NOT NULL,
                    question_set_id TEXT NOT NULL,
                    feedback_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(case_id, version)
                );

                CREATE TABLE IF NOT EXISTS preinterviews (
                    case_id TEXT PRIMARY KEY REFERENCES cases(id),
                    snapshot TEXT NOT NULL,
                    report TEXT
                );
                CREATE TABLE IF NOT EXISTS interview_slots (
                    id TEXT PRIMARY KEY,
                    interviewer TEXT NOT NULL,
                    starts TEXT NOT NULL,
                    case_id TEXT UNIQUE REFERENCES cases(id)
                );
                CREATE INDEX IF NOT EXISTS idx_reviews_case
                    ON reviews(case_id);

                CREATE INDEX IF NOT EXISTS idx_question_feedback_case
                    ON question_feedback(case_id);

                CREATE INDEX IF NOT EXISTS idx_question_versions_case
                    ON question_versions(case_id);
                """
            )
            case_columns = {
                row["name"]
                for row in connection.execute("PRAGMA table_info(cases)").fetchall()
            }
            if "profile_snapshot_json" not in case_columns:
                connection.execute(
                    "ALTER TABLE cases ADD COLUMN profile_snapshot_json TEXT"
                )

    @staticmethod
    def _case_from_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "case_id": row["id"],
            "profile_id": row["profile_id"],
            "role_context": row["role_context"],
            "candidate_name": row["candidate_name"],
            "status": row["status"],
            "required_reviewers": row["required_reviewers"],
            "reviewer_emails": json.loads(row["reviewer_emails_json"]),
            "review_summary": (
                json.loads(row["review_summary_json"])
                if row["review_summary_json"]
                else None
            ),
            "profile_snapshot": (
                json.loads(row["profile_snapshot_json"])
                if row["profile_snapshot_json"]
                else None
            ),
            "timeline": json.loads(row["timeline_json"]),
            "warnings": json.loads(row["warnings_json"]),
            "error": json.loads(row["error_json"]) if row["error_json"] else None,
            "question_set_id": row["question_set_id"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def create_case(
        self,
        *,
        profile_id: str,
        role_context: str | None,
        candidate_name: str | None,
        required_reviewers: int,
        reviewer_emails: list[str],
        review_summary: dict[str, Any] | None,
        profile_snapshot: dict[str, Any],
        status: str,
    ) -> dict[str, Any]:
        case_id = _id("case_")
        created_at = _now()
        timeline: list[dict[str, Any]] = [
            {
                "at": created_at,
                "event": "case_created",
                "actor": "system",
                "from_status": None,
                "to_status": status,
                "payload": {},
            }
        ]
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO cases (
                    id, profile_id, role_context, candidate_name, status,
                    required_reviewers, reviewer_emails_json, review_summary_json,
                    profile_snapshot_json, timeline_json, warnings_json,
                    error_json, question_set_id, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    case_id,
                    profile_id,
                    role_context,
                    candidate_name,
                    status,
                    required_reviewers,
                    json.dumps(reviewer_emails, ensure_ascii=False),
                    json.dumps(review_summary, ensure_ascii=False)
                    if review_summary is not None
                    else None,
                    json.dumps(profile_snapshot, ensure_ascii=False),
                    json.dumps(timeline, ensure_ascii=False),
                    "[]",
                    None,
                    None,
                    created_at,
                    created_at,
                ),
            )
        return self.get_case(case_id)

    def get_case(self, case_id: str) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM cases WHERE id = ?",
                (case_id,),
            ).fetchone()
        return None if row is None else self._case_from_row(row)

    def list_cases(self, status: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as connection:
            if status:
                rows = connection.execute(
                    "SELECT * FROM cases WHERE status = ? ORDER BY created_at DESC",
                    (status,),
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT * FROM cases ORDER BY created_at DESC"
                ).fetchall()
        return [self._case_from_row(row) for row in rows]

    def update_case(
        self,
        case_id: str,
        *,
        status: str | None = None,
        question_set_id: str | None = None,
        review_summary: dict[str, Any] | None = None,
        warnings: list[dict[str, Any]] | None = None,
        error: dict[str, Any] | None | object = _MISSING,
        timeline: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        assignments = ["updated_at = ?"]
        values: list[Any] = [_now()]
        if status is not None:
            assignments.append("status = ?")
            values.append(status)
        if question_set_id is not None:
            assignments.append("question_set_id = ?")
            values.append(question_set_id)
        if review_summary is not None:
            assignments.append("review_summary_json = ?")
            values.append(json.dumps(review_summary, ensure_ascii=False))
        if warnings is not None:
            assignments.append("warnings_json = ?")
            values.append(json.dumps(warnings, ensure_ascii=False))
        if error is not _MISSING:
            assignments.append("error_json = ?")
            values.append(
                None if error is None else json.dumps(error, ensure_ascii=False)
            )
        if timeline is not None:
            assignments.append("timeline_json = ?")
            values.append(json.dumps(timeline, ensure_ascii=False))
        values.append(case_id)
        with self._lock, self._connect() as connection:
            cursor = connection.execute(
                f"UPDATE cases SET {', '.join(assignments)} WHERE id = ?",
                tuple(values),
            )
        if cursor.rowcount == 0:
            return None
        return self.get_case(case_id)

    def add_review(
        self,
        *,
        case_id: str,
        reviewer_email: str,
        decision: str,
        comments: str | None,
        review_token: str,
    ) -> dict[str, Any]:
        review_id = _id("rev_")
        created_at = _now()
        try:
            with self._lock, self._connect() as connection:
                connection.execute(
                    """
                    INSERT INTO reviews (
                        id, case_id, reviewer_email, decision, comments,
                        review_token, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        review_id,
                        case_id,
                        reviewer_email,
                        decision,
                        comments,
                        review_token,
                        created_at,
                    ),
                )
        except sqlite3.IntegrityError as exc:
            raise WorkflowStoreError(
                "review_already_submitted",
                "This reviewer has already submitted a review for this case.",
            ) from exc
        return {
            "review_id": review_id,
            "case_id": case_id,
            "reviewer_email": reviewer_email,
            "decision": decision,
            "comments": comments,
            "created_at": created_at,
        }

    def list_reviews(self, case_id: str) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM reviews WHERE case_id = ? ORDER BY created_at ASC",
                (case_id,),
            ).fetchall()
        return [
            {
                "review_id": row["id"],
                "case_id": row["case_id"],
                "reviewer_email": row["reviewer_email"],
                "decision": row["decision"],
                "comments": row["comments"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def add_question_feedback(
        self,
        *,
        case_id: str,
        question_set_id: str,
        question_id: str,
        action: str,
        comment: str | None,
        reviewer_email: str,
    ) -> dict[str, Any]:
        feedback_id = _id("fb_")
        created_at = _now()
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO question_feedback (
                    id, case_id, question_set_id, question_id, action, comment,
                    reviewer_email, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    feedback_id,
                    case_id,
                    question_set_id,
                    question_id,
                    action,
                    comment,
                    reviewer_email,
                    created_at,
                ),
            )
        return {
            "feedback_id": feedback_id,
            "case_id": case_id,
            "question_set_id": question_set_id,
            "question_id": question_id,
            "action": action,
            "comment": comment,
            "reviewer_email": reviewer_email,
            "created_at": created_at,
        }

    def list_question_feedback(self, case_id: str) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM question_feedback WHERE case_id = ? ORDER BY created_at ASC",
                (case_id,),
            ).fetchall()
        return [
            {
                "feedback_id": row["id"],
                "case_id": row["case_id"],
                "question_set_id": row["question_set_id"],
                "question_id": row["question_id"],
                "action": row["action"],
                "comment": row["comment"],
                "reviewer_email": row["reviewer_email"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def add_question_version(
        self,
        *,
        case_id: str,
        version: int,
        question_set_id: str,
        feedback_json: list[dict[str, Any]],
    ) -> dict[str, Any]:
        version_id = _id("qv_")
        created_at = _now()
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO question_versions (
                    id, case_id, version, question_set_id, feedback_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    version_id,
                    case_id,
                    version,
                    question_set_id,
                    json.dumps(feedback_json, ensure_ascii=False),
                    created_at,
                ),
            )
        return {
            "version_id": version_id,
            "case_id": case_id,
            "version": version,
            "question_set_id": question_set_id,
            "feedback": feedback_json,
            "created_at": created_at,
        }

    def list_question_versions(self, case_id: str) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM question_versions WHERE case_id = ? ORDER BY version ASC",
                (case_id,),
            ).fetchall()
        return [
            {
                "version": row["version"],
                "question_set_id": row["question_set_id"],
                "feedback_json": json.loads(row["feedback_json"]),
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def latest_question_version(self, case_id: str) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT * FROM question_versions
                WHERE case_id = ?
                ORDER BY version DESC
                LIMIT 1
                """,
                (case_id,),
            ).fetchone()
        if row is None:
            return None
        return {
            "version": row["version"],
            "question_set_id": row["question_set_id"],
            "feedback_json": json.loads(row["feedback_json"]),
            "created_at": row["created_at"],
        }
