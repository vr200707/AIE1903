"""Persistent avatar assignment and résumé cards for career models."""
import json
import re
from functools import lru_cache
from pathlib import Path
from secrets import randbelow
from urllib.parse import urlsplit

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from app.portal_store import ROOT

SAMPLES = json.loads(Path(__file__).with_name("career_model_samples.json").read_text(encoding="utf-8"))


def sample_model(name, package):
    if not package["source"]:
        return None
    return next((sample for sample in SAMPLES
                 if sample["name"] == name and sample["filename"] == package["filename"]), None)


@lru_cache(maxsize=128)
def resume_avatar_variant(path):
    aliases = {"female": "woman", "woman": "woman", "女": "woman",
               "male": "man", "man": "man", "男": "man"}
    try:
        reader = PdfReader(path)
        text = "\n".join(page.extract_text() or "" for page in reader.pages[:3])
    except (OSError, ValueError, PdfReadError):
        return None

    gender_fields = re.findall(
        r"(?im)(?:^|[|｜])[^\S\n]*(?:gender|sex|性别)[^\S\n]*[:：][^\S\n]*([^|｜\n]+)",
        text,
    )
    if gender_fields:
        variants = {aliases.get(field.strip().lower()) for field in gender_fields}
        return variants.pop() if len(variants) == 1 else None

    declarations = re.findall(r"(?im)^[^\S\n]*pronouns[^\S\n]*[:：][^\S\n]*([^\n]+)", text)
    if not declarations:
        identity_lines = "\n".join(line for line in text.splitlines() if line.strip()).split("\n", 4)[:4]
        declarations = re.findall(
            r"\(((?:he|she|they)(?:[ \t]*/[ \t]*[a-z]+)+)\)", "\n".join(identity_lines), re.IGNORECASE,
        )
    pronouns = {"he": "man", "him": "man", "his": "man", "she": "woman", "her": "woman", "hers": "woman"}
    variants = {pronouns.get(part.strip().lower())
                for field in declarations for part in field.split("/")}
    return variants.pop() if len(variants) == 1 else None


def candidate_avatar_variant(conn, owner):
    packages = conn.execute(
        "SELECT id FROM packages WHERE owner=? ORDER BY rowid", (owner,)
    ).fetchall()
    for package in packages:
        variant = resume_avatar_variant(ROOT / "pdf" / (package["id"] + ".pdf"))
        if variant is not None:
            return variant
    return None


def assign_avatar_model(conn, owner):
    account = conn.execute("SELECT name, avatar_model_id FROM accounts WHERE id=?", (owner,)).fetchone()
    if account["avatar_model_id"]:
        return account["avatar_model_id"]

    variant = candidate_avatar_variant(conn, owner)
    if variant is None:
        packages = conn.execute(
            "SELECT filename, source FROM packages WHERE owner=? ORDER BY rowid", (owner,)
        )
        sample = next((model for package in packages
                       if (model := sample_model(account["name"], package))), None)
        variant = sample["avatar"] if sample else None

    model_id = "female" if variant == "woman" else "intro3d"
    if variant == "man":
        model_id = "male2" if randbelow(4) == 0 else "intro3d"

    conn.execute(
        "UPDATE accounts SET avatar_model_id=? WHERE id=? AND avatar_model_id IS NULL",
        (model_id, owner),
    )
    return conn.execute("SELECT avatar_model_id FROM accounts WHERE id=?", (owner,)).fetchone()[0]


SECTION_TITLES = {
    "identity": "Identity",
    "research": "Research & Projects",
    "education": "Education",
    "internships": "Internships & Industry Experience",
    "publications": "Publications & Recognition",
    "skills": "Skills & Methods",
    "teaching": "Teaching & Mentoring",
    "service": "Academic Service",
}


def unique_text(values):
    return list(dict.fromkeys(text.strip() for text in values if isinstance(text, str) and text.strip()))


def public_url(value):
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
        if url.scheme in {"http", "https"} and url.hostname and not url.username and not url.password:
            return value
    except ValueError:
        pass
    return None


def detail(record, *, title="", organization="", dates=(), paragraphs=(), repository=None):
    evidence = record.get("evidence") or []
    cv_evidence = [item for item in evidence if item.get("source_type") == "resume" or not item.get("source_type")]
    page = next((item["page"] for item in cv_evidence
                 if isinstance(item.get("page"), int) and item["page"] > 0), None)
    links = {}
    for item in evidence:
        url = public_url(item.get("source_url"))
        if url and item.get("evidence_status") == "confirmed":
            links.setdefault(url, item.get("source") or "External source")
    if repository := public_url(repository):
        links.setdefault(repository, "Code repository")
    text = unique_text(paragraphs)
    if not text:
        excerpt = next((item.get("evidence") for item in cv_evidence if item.get("evidence")), "")
        text = unique_text([excerpt])
    date = " – ".join(str(value) for value in dates if value)
    return {"title": title, "date": date, "organization": organization or "", "paragraphs": text,
            "sourcePage": page, "links": [{"url": url, "label": label} for url, label in list(links.items())[:3]]}


def display_cards(candidate, sample=None):
    if not candidate and not sample:
        return []
    candidate = candidate or {}
    groups = {key: {} for key in SECTION_TITLES}

    def add(section, title, entry, *, summary=""):
        key = " ".join(title.lower().split())
        row = groups[section].setdefault(key, {"title": title, "summary": summary, "details": []})
        if entry not in row["details"]:
            row["details"].append(entry)

    basic = candidate.get("basic_info", {})
    history = candidate.get("education_employment", {})
    for entry in history.get("employment", []):
        title = entry.get("position") or "Professional experience"
        organization = entry.get("institution") or ""
        paragraphs = unique_text((entry.get("responsibilities") or []) + (entry.get("projects") or [])
                                 + (entry.get("outcomes") or []))
        record = detail(entry, title=title, organization=organization,
                        dates=(entry.get("start_date"), entry.get("end_date")), paragraphs=paragraphs)
        normalized = title.casefold()
        if re.search(r"\bintern(?:ship)?\b", normalized):
            add("internships", title, record)
        elif re.search(r"\b(teaching|lecturer|instructor|mentor)\b", normalized):
            add("teaching", title, record)
        elif any(term in normalized for term in ("research", "fellow", "doctoral")):
            add("identity", title, record, summary=organization)
        else:
            add("internships", title, record, summary=organization)

        if "intern" not in normalized and "research" in normalized:
            for project in unique_text(entry.get("projects") or []):
                add("research", project, detail(entry, organization=organization, paragraphs=[project]))

    position = basic.get("position")
    if position and " ".join(position.lower().split()) not in groups["identity"]:
        add("identity", position, detail(basic, organization=basic.get("institution")),
            summary=basic.get("institution") or "")

    for entry in history.get("education", []):
        title = entry.get("degree") or entry.get("field") or "Degree"
        institution = entry.get("institution") or ""
        add("education", title, detail(entry, title=entry.get("field") or "", organization=institution,
            dates=(entry.get("start_date"), entry.get("end_date")),
            paragraphs=[*([f"Advisor: {entry['advisor']}"] if entry.get("advisor") else []),
                        *(entry.get("projects") or []), *(entry.get("outcomes") or [])]), summary=institution)

    interests = unique_text(basic.get("research_interests") or [])
    if interests:
        add("research", "Research interests", detail(basic, paragraphs=interests), summary=" · ".join(interests))

    for paper in candidate.get("publications_impact", {}).get("publications", []):
        if title := paper.get("title"):
            author = (paper.get("author_role") or "").replace("_", " ")
            add("publications", title, detail(paper, organization=paper.get("venue"), dates=[paper.get("year")],
                paragraphs=[f"Author role: {author}" if author not in {"", "unknown"} else ""],
                repository=paper.get("code_repository")), summary=paper.get("venue") or "")
    recognition = candidate.get("awards_funding", {})
    for award in recognition.get("awards", []):
        if title := award.get("name"):
            add("publications", title, detail(award, title="Award", organization=award.get("awarding_body"),
                dates=[award.get("year")]))
    for grant in recognition.get("funding", []):
        if title := grant.get("project_name"):
            add("publications", title, detail(grant, title="Research funding", organization=grant.get("funder"),
                dates=(grant.get("start_date"), grant.get("end_date")), paragraphs=[grant.get("role")]))

    skills = unique_text(basic.get("skills") or [])
    if skills:
        add("skills", "Skills", detail(basic, paragraphs=skills), summary=" · ".join(skills))

    for record in candidate.get("academic_service", {}).get("services", []):
        role = record.get("role") or (record.get("service_type") or "Service").replace("_", " ").capitalize()
        venue = record.get("organization_or_venue") or ""
        add("service", role, detail(record, organization=venue,
            dates=(record.get("start_year"), record.get("end_year")), paragraphs=record.get("research_areas") or []))

    if sample:
        for milestone in sample["milestones"]:
            add("research", milestone["title"], detail({}, title=milestone["role"],
                dates=[milestone["date"]], organization=milestone["organization"],
                paragraphs=[milestone["outcome"], *milestone["methods"]]), summary=milestone["organization"])

    return [{"title": SECTION_TITLES[key], "items": list(rows.values())}
            for key, rows in groups.items() if rows]
