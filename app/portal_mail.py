"""Verified delivery addresses, single-use registration codes and recruitment mail."""
import hashlib
import hmac
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from app import notifications, portal_store

SCHEMA = """
CREATE TABLE IF NOT EXISTS mail_binding(
 account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 address TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, generation TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mail_code(
 scope TEXT, address TEXT, salt TEXT, digest TEXT, expires INTEGER, tries INTEGER,
 PRIMARY KEY(scope,address));
CREATE TABLE IF NOT EXISTS mail_limit(address TEXT, source TEXT, sent INTEGER DEFAULT(unixepoch()));
CREATE TABLE IF NOT EXISTS recruitment_outbox(
 id TEXT PRIMARY KEY REFERENCES portal_notices(id) ON DELETE CASCADE, generation TEXT NOT NULL,
 state TEXT DEFAULT 'queued', attempts INTEGER DEFAULT 0, due INTEGER DEFAULT(unixepoch()), created INTEGER DEFAULT(unixepoch()));
CREATE INDEX IF NOT EXISTS mail_due ON recruitment_outbox(state,due);
"""


def settings():
    try:
        cfg=json.loads((portal_store.ROOT/"gmail.json").read_text())
        return dict(smtp_host="smtp.gmail.com",smtp_port=465,tls=True,username=cfg["sender"],
                    from_email=cfg["sender"],password=cfg["password"])
    except (OSError,KeyError,ValueError,TypeError):
        return None


def address(value):
    value=value.strip().lower()
    if len(value)>254 or not re.fullmatch(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}",value):
        raise HTTPException(422,"Enter a valid email address.")
    return value


def send(to, subject, text):
    cfg=settings()
    if not cfg:
        raise HTTPException(503,"The sender is not configured yet.")
    notifications._send_with_settings(cfg,to=to,subject="AIE1903 · "+subject,body_text=text)


def digest(salt, code):
    return hashlib.pbkdf2_hmac("sha256",code.encode(),bytes.fromhex(salt),150000).hex()


def issue(scope, value, source):
    email=address(value)
    if not settings():
        raise HTTPException(503,"Gmail sender setup is pending.")
    code=f"{secrets.randbelow(1000000):06d}"
    salt=secrets.token_hex(16)
    with portal_store.db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM mail_limit WHERE sent<=unixepoch()-3600")
        conn.execute("DELETE FROM mail_code WHERE expires<=unixepoch()")
        if conn.execute("""SELECT 1 FROM mail_limit WHERE address=? AND sent>unixepoch()-60""",(email,)).fetchone():
            raise HTTPException(429,"Wait one minute before requesting another code.")
        if conn.execute("SELECT count(*) FROM mail_limit WHERE address=?",(email,)).fetchone()[0]>=5 or conn.execute(
                "SELECT count(*) FROM mail_limit WHERE source=?",(source,)).fetchone()[0]>=30:
            raise HTTPException(429,"Too many requests. Try again later.")
        conn.execute("INSERT INTO mail_limit(address,source) VALUES (?,?)",(email,source))
        conn.execute("INSERT OR REPLACE INTO mail_code VALUES(?,?,?,?,unixepoch()+600,5)",(scope,email,salt,digest(salt,code)))
    try:
        send(email,"Verify your email",f"Your verification code is {code}.\n\nIt expires in 10 minutes. Do not share it. If you didn’t request this code, ignore this email.")
    except Exception:
        with portal_store.db() as conn:
            conn.execute("DELETE FROM mail_code WHERE salt=?",(salt,))
        raise HTTPException(503,"Gmail could not send the code. Please try again later.") from None
    return {"ok":True}


def verify(conn,scope,email,code):
    conn.execute("BEGIN IMMEDIATE")
    row=conn.execute("SELECT * FROM mail_code WHERE scope=? AND address=? AND expires>unixepoch() AND tries>0",
                     (scope,email)).fetchone()
    if not row or not re.fullmatch("[0-9]{6}",code) or not hmac.compare_digest(row["digest"],digest(row["salt"],code)):
        if row:
            conn.execute("UPDATE mail_code SET tries=tries-1 WHERE salt=?",(row["salt"],))
            conn.commit()
        raise HTTPException(422,"Invalid or expired code. Check the address or request another code.")
    conn.execute("DELETE FROM mail_code WHERE salt=?",(row["salt"],))


def bind(conn,account,email):
    conn.execute("INSERT OR REPLACE INTO mail_binding VALUES(?,?,1,?)",(account,email,secrets.token_hex(16)))


def enqueue(conn,ident,account):
    conn.execute("""INSERT OR IGNORE INTO recruitment_outbox(id,generation)
        SELECT ?,generation FROM mail_binding WHERE account=? AND enabled=1""",(ident,account))


def tick():
    with portal_store.db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        job=conn.execute("""SELECT o.*,n.subject,n.path,n.account,b.address FROM recruitment_outbox o
          JOIN portal_notices n ON n.id=o.id LEFT JOIN mail_binding b ON b.account=n.account
           AND b.generation=o.generation AND b.enabled=1
          WHERE o.state='queued' AND o.due<=unixepoch() ORDER BY o.due LIMIT 1""").fetchone()
        if not job:
            return False
        subject=" ".join(job["subject"].split())[:150]
        ident=job["id"]
        stale=not job["address"] or conn.execute("SELECT unixepoch()-?>?",(job["created"],600 if subject=="Interview starting soon" else 86400)).fetchone()[0]
        if stale:
            conn.execute("UPDATE recruitment_outbox SET state='skipped' WHERE id=?",(ident,))
            return True
        details=""
        if subject in ("Interview confirmed","Interview starting soon","Interview link ready"):
            match=re.search(r"[?&]contact=([a-zA-Z0-9_-]+)",job["path"])
            row=conn.execute("SELECT interview_at FROM contacts WHERE id=? AND booked=1",(match[1],)).fetchone() if match else None
            if not row or not row[0]:
                conn.execute("UPDATE recruitment_outbox SET state='skipped' WHERE id=?",(ident,))
                return True
            start=datetime.fromisoformat(row[0]).astimezone(timezone(timedelta(hours=8)))
            if start<=datetime.now(timezone.utc) or (subject=="Interview starting soon" and start>datetime.now(timezone.utc)+timedelta(minutes=15)):
                conn.execute("UPDATE recruitment_outbox SET state='skipped' WHERE id=?",(ident,))
                return True
            details=start.strftime("%d %b %Y · %H:%M UTC+8 · 45 min\n\n")
        conn.execute("UPDATE recruitment_outbox SET state='sending',attempts=attempts+1 WHERE id=?",(ident,))
    origin=os.getenv("PORTAL_PUBLIC_URL","").strip().rstrip("/")
    path=job["path"]
    url=origin+path if origin.startswith("https://") and path.startswith("/") else ""
    text=f"{subject}\n\n{details}Open AIE1903 and sign in to review the latest update.\n{url}\n\nManage email alerts in your workspace."
    try:
        send(job["address"],subject,text)
        status="sent"
    except Exception:
        status="failed" if job["attempts"]>=2 else "queued"
    with portal_store.db() as conn:
        conn.execute("UPDATE recruitment_outbox SET state=?,due=unixepoch()+? WHERE id=?",
                     (status,60*(job["attempts"]+1),ident))
    return True


def recover():
    with portal_store.db() as conn:
        conn.execute("UPDATE recruitment_outbox SET state='uncertain' WHERE state='sending'")
