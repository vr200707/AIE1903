"""Persistence and session handling for the recruitment portal."""
import hashlib
import json
import os
import re
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException, Request

ROOT = Path(os.getenv("PORTAL_DATA_DIR", Path(__file__).resolve().parents[1] / ".cache" / "portal"))
COOKIE = "aie1903_session"
STAGES = ("Studying", "Employed", "Seeking work", "Other")

CONTACTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY, reviewer TEXT NOT NULL REFERENCES accounts(id),
    package TEXT NOT NULL REFERENCES packages(id), status TEXT NOT NULL DEFAULT 'pending',
    activity TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, case_id TEXT,
    interview_at TEXT, location TEXT, booked INTEGER NOT NULL DEFAULT 0,
    position_id TEXT, candidate_id TEXT REFERENCES accounts(id), position_title TEXT,
    position_company TEXT, position_snapshot TEXT, initiated_by TEXT NOT NULL DEFAULT 'reviewer'
        CHECK(initiated_by IN ('candidate', 'reviewer'))
);
"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS companies (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position TEXT NOT NULL,
    position_description TEXT NOT NULL,
    website TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS company_positions (
    company_code TEXT NOT NULL REFERENCES companies(code),
    sort_order INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    id TEXT NOT NULL,
    matching TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (company_code, sort_order)
);
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    role TEXT NOT NULL, name TEXT NOT NULL, company TEXT, phone TEXT,
    school TEXT, degree TEXT, stage TEXT,
    avatar_model_id TEXT CHECK(avatar_model_id IN ('intro3d', 'male2', 'female'))
);
CREATE TABLE IF NOT EXISTS candidate_matching (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    preferences TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS company_managers (
    company_code TEXT NOT NULL REFERENCES companies(code),
    reviewer_id TEXT NOT NULL REFERENCES accounts(id),
    PRIMARY KEY (company_code, reviewer_id)
);
CREATE INDEX IF NOT EXISTS idx_company_managers_reviewer ON company_managers(reviewer_id);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id),
    expires INTEGER NOT NULL, recruitment_guide_presented INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS recruitment_guide_preferences (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS candidate_personal_profiles (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    axes_json TEXT NOT NULL,
    introduction TEXT NOT NULL CHECK(length(introduction) <= 100)
);
CREATE TABLE IF NOT EXISTS packages (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), filename TEXT NOT NULL,
    analysis TEXT, analysis_status TEXT NOT NULL DEFAULT 'idle', analysis_error TEXT,
    source TEXT
);
CREATE TABLE IF NOT EXISTS favorites (
    reviewer TEXT NOT NULL REFERENCES accounts(id), package TEXT NOT NULL REFERENCES packages(id),
    PRIMARY KEY(reviewer, package)
);
""" + CONTACTS_SCHEMA + """
CREATE TABLE IF NOT EXISTS interview_proposal_history (
    id INTEGER PRIMARY KEY,
    contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    interview_at TEXT NOT NULL, location TEXT, booked INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interview_proposal_contact ON interview_proposal_history(contact, id);
CREATE TABLE IF NOT EXISTS ratings (
    contact TEXT PRIMARY KEY REFERENCES contacts(id), rating REAL NOT NULL CHECK(rating BETWEEN 0 AND 10)
);
CREATE TABLE IF NOT EXISTS evidence_review_focus (
    contact TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
    focuses_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY, contact TEXT NOT NULL REFERENCES contacts(id),
    sender TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    evidence_quote TEXT, evidence_id TEXT,
    written_invitation INTEGER NOT NULL DEFAULT 0,
    contact_invitation_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_contact ON messages(contact, id);
CREATE TABLE IF NOT EXISTS evidence (
    package TEXT NOT NULL REFERENCES packages(id),
    id TEXT NOT NULL, label TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
    url TEXT, image TEXT, PRIMARY KEY(package, id)
);
"""


@contextmanager
def db():
    ROOT.mkdir(exist_ok=True, parents=True)
    connection = sqlite3.connect(ROOT / "portal.sqlite3", timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    with db() as conn:
        conn.executescript(SCHEMA)
        migrate_contacts(conn)
        conn.execute("""CREATE TABLE IF NOT EXISTS meeting_reviews (
            contact TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE, stamp TEXT, link TEXT,
            state TEXT NOT NULL, meeting_id TEXT, transcript TEXT, report TEXT, due INTEGER, attempts INTEGER DEFAULT 0)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS candidate_times (
            contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
            slot TEXT NOT NULL, PRIMARY KEY(contact, slot))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS interview_options (
            contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
            slot TEXT NOT NULL, PRIMARY KEY(contact, slot))""")
        account_columns = {column["name"] for column in conn.execute("PRAGMA table_info(accounts)")}
        if "avatar_model_id" not in account_columns:
            conn.execute("""ALTER TABLE accounts ADD COLUMN avatar_model_id TEXT CHECK(avatar_model_id IN ('intro3d', 'male2', 'female'))""")
        message_columns = {column["name"] for column in conn.execute("PRAGMA table_info(messages)")}
        if "evidence_quote" not in message_columns:
            conn.execute("ALTER TABLE messages ADD COLUMN evidence_quote TEXT")
        if "evidence_id" not in message_columns:
            conn.execute("ALTER TABLE messages ADD COLUMN evidence_id TEXT")
            conn.execute("""UPDATE messages SET evidence_id=(
                SELECT CASE WHEN count(*)=1 THEN min(e.id) END
                FROM contacts c JOIN evidence e ON e.package=c.package
                WHERE c.id=messages.contact AND c.reviewer=messages.sender AND e.label=messages.evidence_quote
            ) WHERE evidence_quote IS NOT NULL""")
        if "written_invitation" not in message_columns:
            conn.execute("ALTER TABLE messages ADD COLUMN written_invitation INTEGER NOT NULL DEFAULT 0")
        if "contact_invitation_json" not in message_columns:
            conn.execute("ALTER TABLE messages ADD COLUMN contact_invitation_json TEXT")
        company_columns = {column["name"] for column in conn.execute("PRAGMA table_info(companies)")}
        if "description" not in company_columns:
            conn.execute("ALTER TABLE companies ADD COLUMN description TEXT NOT NULL DEFAULT ''")
        session_columns = {column["name"] for column in conn.execute("PRAGMA table_info(sessions)")}
        if "recruitment_guide_presented" not in session_columns:
            conn.execute("ALTER TABLE sessions ADD COLUMN recruitment_guide_presented INTEGER NOT NULL DEFAULT 0")
        columns = {column["name"] for column in conn.execute("PRAGMA table_info(company_positions)")}
        if "description" not in columns:
            conn.execute("ALTER TABLE company_positions ADD COLUMN description TEXT NOT NULL DEFAULT ''")
            conn.execute("""UPDATE company_positions
                            SET description = (SELECT position_description FROM companies
                                               WHERE code = company_positions.company_code)""")
        if "id" not in columns:
            conn.execute("ALTER TABLE company_positions ADD COLUMN id TEXT")
        if "matching" not in columns:
            conn.execute("ALTER TABLE company_positions ADD COLUMN matching TEXT NOT NULL DEFAULT '{}'")
        conn.execute("UPDATE company_positions SET id=lower(hex(randomblob(16))) WHERE id IS NULL")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_company_positions_id ON company_positions(id)")
        conn.execute("""INSERT OR IGNORE INTO company_positions (company_code, sort_order, title, description, id)
                        SELECT c.code, 0, c.position, c.position_description, lower(hex(randomblob(16)))
                        FROM companies c WHERE c.position <> '' AND NOT EXISTS (
                            SELECT 1 FROM company_positions p WHERE p.company_code=c.code
                        )""")
        conn.executescript(Path(__file__).with_name("coordination.sql").read_text(encoding="utf-8"))
        from app.portal_mail import SCHEMA as mail_schema
        conn.executescript(mail_schema)
        # After a server restart no worker owns an in-progress matching round.
        conn.execute("""UPDATE seminar_generation SET status='failed' WHERE status='generating'
                        AND round_id NOT IN (SELECT round_id FROM auto_rounds)""")


def migrate_contacts(conn):
    # Rebuild the legacy table to replace its pairwise constraint while preserving references.
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("BEGIN IMMEDIATE")
    columns = {column["name"] for column in conn.execute("PRAGMA table_info(contacts)")}
    if "position_id" not in columns:
        conn.execute(CONTACTS_SCHEMA.replace("IF NOT EXISTS contacts", "contacts_next"))
        legacy = "id, reviewer, package, status, activity, case_id, interview_at, location, booked"
        conn.execute(f"INSERT INTO contacts_next ({legacy}) SELECT {legacy} FROM contacts")
        conn.execute("DROP TABLE contacts")
        conn.execute("ALTER TABLE contacts_next RENAME TO contacts")
        if conn.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Invalid foreign keys after contact migration")
    elif "position_snapshot" not in columns:
        conn.execute("ALTER TABLE contacts ADD COLUMN position_snapshot TEXT")
    conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_legacy
                     ON contacts(reviewer, package) WHERE position_id IS NULL""")
    conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_position
                     ON contacts(position_id, candidate_id) WHERE position_id IS NOT NULL""")
    conn.commit()
    conn.execute("PRAGMA foreign_keys = ON")


def replace_company_positions(conn, code, positions):
    available = {entry["id"]: entry for entry in company_positions(conn, code)}
    submitted = {position["id"] for position in positions if position.get("id")}
    rows = []
    for index, position in enumerate(positions):
        position_id = position.get("id")
        if position_id and position_id not in available:
            raise HTTPException(409, "Hiring positions changed. Reload company settings.")
        if not position_id:
            position_id = next((entry["id"] for entry in available.values()
                                if entry["id"] not in submitted and entry["title"] == position["title"]), None)
        previous = available.pop(position_id, {})
        matching = {key: position.get(key, previous.get(key)) for key in
                    ("location", "work_mode", "required_skills", "preferred_skills")
                    if key in position or key in previous}
        rows.append((code, index, position["title"], position["description"], position_id or uid(), json.dumps(matching)))
    conn.execute("DELETE FROM company_positions WHERE company_code=?", (code,))
    conn.executemany("""INSERT INTO company_positions (company_code, sort_order, title, description, id, matching)
                        VALUES (?, ?, ?, ?, ?, ?)""", rows)


def create_company(conn, *, code, name, positions, website, reviewer_ids, description=None):
    reviewers = {row["id"] for row in conn.execute(
        f"SELECT id FROM accounts WHERE role='reviewer' AND id IN ({','.join('?' for _ in reviewer_ids)})",
        reviewer_ids,
    )}
    if reviewers != set(reviewer_ids):
        raise HTTPException(422, "Choose existing Reviewer accounts as company managers.")
    inserted = conn.execute(
        """INSERT INTO companies (code, name, position, position_description, website, description)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO NOTHING""",
        (code, name, positions[0]["title"], positions[0]["description"], website, description or ""),
    )
    if not inserted.rowcount:
        raise HTTPException(409, "This company code is already in use.")
    replace_company_positions(conn, code, positions)
    conn.executemany("INSERT INTO company_managers VALUES (?, ?)",
                     [(code, reviewer_id) for reviewer_id in reviewer_ids])


    conn.executemany("""UPDATE accounts SET company=?
                        WHERE id=? AND (company IS NULL OR company='')""",
                     [(code, reviewer_id) for reviewer_id in reviewer_ids])


def company_manager(conn, code, reviewer_id):
    return conn.execute("SELECT 1 FROM company_managers WHERE company_code=? AND reviewer_id=?",
                        (code, reviewer_id)).fetchone() is not None


def company_positions(conn, code):
    return [position_details(position) for position in conn.execute(
        "SELECT id, title, description, matching FROM company_positions WHERE company_code=? ORDER BY sort_order", (code,)
    )]


def position_details(position):
    return {"id": position["id"], "title": position["title"], "description": position["description"],
            **json.loads(position["matching"])}


def reviewer_companies(conn, reviewer_id):
    rows = conn.execute("""SELECT c.code, c.name, c.website, c.description, m.reviewer_id IS NOT NULL AS can_manage
                           FROM companies c LEFT JOIN company_managers m
                           ON m.company_code=c.code AND m.reviewer_id=?
                           WHERE m.reviewer_id IS NOT NULL OR c.code=(SELECT company FROM accounts WHERE id=?)
                           ORDER BY c.name, c.code""", (reviewer_id, reviewer_id))
    result = []
    for row in rows:
        code = row["code"]
        company = {**dict(row), "can_manage": bool(row["can_manage"]), "positions": company_positions(conn, code)}
        if company["can_manage"]:
            members = conn.execute("""SELECT id, name, email,
                 EXISTS(SELECT 1 FROM company_managers WHERE company_code=? AND reviewer_id=accounts.id) AS manager
                 FROM accounts WHERE role='reviewer' AND (
                    company=? OR EXISTS(SELECT 1 FROM company_managers WHERE company_code=? AND reviewer_id=accounts.id)
                 ) ORDER BY name COLLATE NOCASE, email""", (code, code, code))
            company["reviewers"] = [dict(member) for member in members]
        result.append(company)
    return result


def add_company_reviewer(conn, code, manager_id, reviewer_id):
    if not company_manager(conn, code, manager_id):
        raise HTTPException(403, "Only this company's managers can add reviewers.")
    updated = conn.execute("""UPDATE accounts SET company=? WHERE id=? AND role='reviewer'
                              AND (company IS NULL OR company='' OR company=?)""",
                           (code, reviewer_id, code))
    if not updated.rowcount:
        raise HTTPException(409, "This Reviewer is unavailable or already belongs to another company.")


def update_company(conn, code, reviewer_id, *, name, positions, website, description=None):
    updated = conn.execute("""UPDATE companies SET name=?, position=?, position_description=?, website=?,
                              description=COALESCE(?, description)
                              WHERE code=? AND EXISTS (
                                  SELECT 1 FROM company_managers WHERE company_code=companies.code AND reviewer_id=?
                              )""", (name, positions[0]["title"], positions[0]["description"], website, description, code, reviewer_id))
    if not updated.rowcount:
        raise HTTPException(403, "Only this company's managers can edit its information.")
    replace_company_positions(conn, code, positions)


def uid():
    return secrets.token_hex(16)


def password_hash(password, salt=None):
    salt = bytes.fromhex(salt) if salt else secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)
    return salt.hex() + ":" + digest.hex()


def account(conn, email):
    return conn.execute("SELECT * FROM accounts WHERE email=?", (email.lower().strip(),)).fetchone()


def public_account(row):
    return {key: row[key] for key in ("id", "role", "email", "name", "company", "phone", "school", "degree", "stage")}


def create_account(conn, *, email, password, role, name, company=None, phone=None, school=None, degree=None, stage=None):
    email, name = email.strip().lower(), name.strip()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or not name or len(name)>120 or not 10<=len(password)<=256:
        raise HTTPException(422, "Enter a valid name, email, and password of at least 10 characters.")
    if role == "candidate" and (not all(v and v.strip() for v in (phone, school, degree)) or stage not in STAGES):
        raise HTTPException(422, "Enter a phone number, school, highest qualification, and current stage.")
    if role == "reviewer":
        company = (company or "").strip().lower() or None
        if company and not conn.execute("SELECT 1 FROM companies WHERE code=?", (company,)).fetchone():
            raise HTTPException(422, "Enter a registered company code.")
    hashed = password_hash(password)
    try:
        conn.execute("""INSERT INTO accounts(id,email,password,role,name,company,phone,school,degree,stage)
                     VALUES (?,?,?,?,?,?,?,?,?,?)""",
                     (uid(),email,hashed,role,name,company,phone,school,degree,stage))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(409, "An account already uses this email.") from exc
    return account(conn,email)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def current_user(request: Request):
    token=request.cookies.get(COOKIE)
    if token:
        with db() as conn:
            user=conn.execute("""SELECT accounts.* FROM sessions JOIN accounts ON accounts.id=sessions.account
                               WHERE token=? AND expires>unixepoch()""", (token_hash(token),)).fetchone()
        if user:
            return public_account(user)
    raise HTTPException(401, "Sign in to continue.")


def role_required(user, role):
    if user["role"] != role:
        raise HTTPException(403, "This action is unavailable for your role.")
