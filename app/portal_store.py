"""Persistence and session handling for the recruitment portal."""
import hashlib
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

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    role TEXT NOT NULL, name TEXT NOT NULL, company TEXT, phone TEXT,
    school TEXT, degree TEXT, stage TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id),
    expires INTEGER NOT NULL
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
CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY, reviewer TEXT NOT NULL REFERENCES accounts(id),
    package TEXT NOT NULL REFERENCES packages(id), status TEXT NOT NULL DEFAULT 'pending',
    activity TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, case_id TEXT,
    interview_at TEXT, location TEXT, booked INTEGER NOT NULL DEFAULT 0,
    UNIQUE(reviewer, package)
);
CREATE TABLE IF NOT EXISTS ratings (
    contact TEXT PRIMARY KEY REFERENCES contacts(id), rating REAL NOT NULL CHECK(rating BETWEEN 0 AND 10)
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY, contact TEXT NOT NULL REFERENCES contacts(id),
    sender TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
    if role == "reviewer" and company != "sy":
        raise HTTPException(422, "Enter a valid company code.")
    hashed = password_hash(password)
    try:
        conn.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?)",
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
