"""Structured, explainable recruitment recommendations."""
import re
import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Labels = Annotated[list[Label], Field(max_length=20)]
WorkMode = Literal["onsite", "hybrid", "remote"]


class Preferences(BaseModel):
    titles: Labels = Field(default_factory=list)
    skills: Labels = Field(default_factory=list)
    locations: Labels = Field(default_factory=list)
    work_modes: list[WorkMode] = Field(default_factory=list, max_length=3)


def preferences(conn, candidate_id):
    row = conn.execute("SELECT preferences FROM candidate_matching WHERE account_id=?", (candidate_id,)).fetchone()
    return Preferences.model_validate_json(row[0]) if row else Preferences()


def save_preferences(conn, candidate_id, value):
    conn.execute("""INSERT INTO candidate_matching (account_id, preferences) VALUES (?, ?)
                    ON CONFLICT(account_id) DO UPDATE SET preferences=excluded.preferences""",
                 (candidate_id, value.model_dump_json()))


def normal(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def title_matches(title, target):
    if title == target:
        return True
    title_words, target_words = (set(re.findall(r"\w+", value)) for value in (title, target))
    return bool(title_words and target_words and
                (target_words <= title_words or title_words <= target_words))


def match(preference, position):
    title = normal(position["title"])
    mode = position.get("work_mode")
    location = position.get("location")
    candidate_locations = {normal(term) for term in preference.locations}
    candidate_skills = {normal(term) for term in preference.skills}

    if mode and preference.work_modes and mode not in preference.work_modes:
        return None
    if location and mode != "remote" and candidate_locations and normal(location) not in candidate_locations:
        return None

    exact_title = any(normal(term) == title for term in preference.titles)
    related_title = any(title_matches(title, normal(term)) for term in preference.titles)
    required = position.get("required_skills", [])
    preferred = position.get("preferred_skills", [])
    required_matches = [term for term in required if normal(term) in candidate_skills]
    preferred_matches = [term for term in preferred if normal(term) in candidate_skills]
    if not (related_title or required_matches or preferred_matches):
        return None

    reasons = []
    if related_title:
        reasons.append("Target role matches" if exact_title else "Related target role")
    if required_matches:
        reasons.append("Required skills: " + ", ".join(required_matches))
    if preferred_matches:
        reasons.append("Preferred skills: " + ", ".join(preferred_matches))
    if mode in preference.work_modes:
        reasons.append("Work arrangement matches")
    if location and mode != "remote" and normal(location) in candidate_locations:
        reasons.append("Location matches")

    missing = [term for term in required if normal(term) not in candidate_skills]
    score = (2 if exact_title else int(related_title),
             len(required_matches), int(not missing), len(preferred_matches), len(reasons))
    return score, {"reasons": reasons, "unconfirmed_skills": missing}


def open_positions(conn, reviewer=None, position_id=None):
    from app.portal_store import position_details

    rows = conn.execute("""
        SELECT p.*, c.name AS company_name, c.website, c.description AS company_description
        FROM company_positions p JOIN companies c ON c.code=p.company_code
        WHERE EXISTS (SELECT 1 FROM company_managers WHERE company_code=c.code)
          AND (? IS NULL OR p.id=?)
          AND (? IS NULL OR EXISTS (
              SELECT 1 FROM accounts a WHERE a.id=? AND (a.company=c.code OR EXISTS (
                  SELECT 1 FROM company_managers WHERE company_code=c.code AND reviewer_id=a.id
              ))
          ))
        ORDER BY c.name COLLATE NOCASE, p.sort_order
    """, (position_id, position_id, reviewer, reviewer))
    return [{
        **position_details(row), "company_code": row["company_code"], "company_name": row["company_name"],
        "company_description": row["company_description"], "website": row["website"],
    } for row in rows]


def contacts_by_position(conn, candidate_id=None):
    rows = conn.execute("""
        SELECT c.id, c.reviewer, c.status, c.position_id, c.candidate_id, 0 AS legacy
        FROM contacts c WHERE c.position_id IS NOT NULL AND (? IS NULL OR c.candidate_id=?)
        UNION ALL
        SELECT c.id, c.reviewer, c.status, jp.id, p.owner, 1 AS legacy
        FROM contacts c JOIN packages p ON p.id=c.package
        JOIN messages m ON m.id=(
            SELECT id FROM messages WHERE contact=c.id AND contact_invitation_json IS NOT NULL
            ORDER BY id DESC LIMIT 1
        )
        JOIN json_each(m.contact_invitation_json, '$.positions') invited
        JOIN companies co ON co.code = COALESCE(json_extract(m.contact_invitation_json, '$.company_code'), (
            SELECT CASE WHEN count(*)=1 THEN min(code) END FROM companies
            WHERE name=json_extract(m.contact_invitation_json, '$.company.name')
              AND website=json_extract(m.contact_invitation_json, '$.company.website')
        ))
        JOIN company_positions jp ON jp.company_code=co.code AND jp.id=COALESCE(
            json_extract(m.contact_invitation_json, '$.position_ids[' || invited.key || ']'),
            (SELECT CASE WHEN count(*)=1 THEN min(id) END FROM company_positions
             WHERE company_code=co.code AND title=json_extract(invited.value, '$.title'))
        )
        WHERE c.position_id IS NULL AND (? IS NULL OR p.owner=?)
        ORDER BY legacy, id
    """, (candidate_id, candidate_id, candidate_id, candidate_id))
    contacts = {}
    for row in rows:
        contacts.setdefault((row["position_id"], row["candidate_id"]), row)
    return contacts


def candidate_recommendations(conn, candidate_id):
    preference = preferences(conn, candidate_id)
    contacts = contacts_by_position(conn, candidate_id)
    results = []
    for position in open_positions(conn):
        result = match(preference, position)
        if result is None:
            continue
        score, details = result
        contact = contacts.get((position["id"], candidate_id))
        results.append((score, {
            **position, **details, "position_id": position["id"],
            "contact_id": contact["id"] if contact else None, "status": contact["status"] if contact else None,
        }))
    return {"preferences": preference, "recommendations": ranked(results)}


def reviewer_recommendations(conn, reviewer_id):
    candidates = conn.execute("""
        SELECT a.id, a.name, m.preferences, (
            SELECT id FROM packages WHERE owner=a.id ORDER BY rowid DESC LIMIT 1
        ) AS package_id
        FROM candidate_matching m JOIN accounts a ON a.id=m.account_id
        WHERE a.role='candidate' ORDER BY a.name COLLATE NOCASE, a.id
    """).fetchall()
    candidates = [(row, Preferences.model_validate_json(row["preferences"])) for row in candidates if row["package_id"]]
    contacts = contacts_by_position(conn)
    groups = []
    for position in open_positions(conn, reviewer_id):
        results = []
        for candidate, preference in candidates:
            result = match(preference, position)
            if result is None:
                continue
            score, details = result
            contact = contacts.get((position["id"], candidate["id"]))
            results.append((score, {
                "package_id": candidate["package_id"], "name": candidate["name"], **details,
                "status": contact["status"] if contact else None,
                "contact_id": contact["id"] if contact and contact["reviewer"] == reviewer_id else None,
            }))
        groups.append({**position, "position_id": position["id"], "recommendations": ranked(results)})
    return {"positions": groups}


def ranked(results):
    return [item for _, item in sorted(results, key=lambda result: result[0], reverse=True)]
