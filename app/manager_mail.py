"""Manager-owned durable delivery intents; SMTP never runs inside a DB transaction."""
import os
import re
import smtplib
import threading
from urllib.parse import urlsplit

from fastapi import HTTPException

from app import notifications
from app.portal_store import db, uid

_delivery = threading.Lock()

def address(value):
    return value if isinstance(value,str) and re.fullmatch(r"[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+",value) else ""


def sender(conn, manager_id, username):
    saved=conn.execute("SELECT address FROM manager_sender WHERE manager=?", (manager_id,)).fetchone()
    return address(saved[0] if saved else username)


def settings(conn, manager):
    row = conn.execute("SELECT smtp_host,smtp_port,username,tls FROM manager_smtp WHERE manager=?",
                       (manager["id"],)).fetchone()
    mailbox=sender(conn,manager["id"],row["username"]) if row else ""
    return {"configured": bool(row and mailbox), "from_email":mailbox, "frontend_url":public_base(),
            **(dict(row) if row else {"smtp_host": "", "smtp_port": 587, "username": "", "tls": True})}


def public_base():
    base=os.getenv("PORTAL_FRONTEND_BASE_URL") or os.getenv("WORKFLOW_FRONTEND_BASE_URL","http://localhost:3000")
    try:
        url=urlsplit(base)
        if url.scheme in ("http","https") and url.hostname and not (url.username or url.password or url.query or url.fragment):
            return base.rstrip("/")
    except ValueError:
        pass
    return ""


def queue(conn, manager, person, subject, body, path, kind, request_id=None):
    if kind != "test":
        conn.execute("INSERT INTO portal_notices(id,account,subject,body,path) VALUES (?,?,?,?,?)",
                     (uid(), person["id"], subject, body, path))
    ident = uid()
    greeting = f"Dear {person['name']},\n\n{body}"
    conn.execute("""INSERT INTO manager_outbox(id,manager,recipient,subject,body,kind,request_id)
                    VALUES (?,?,?,?,?,?,?)""", (ident, manager, person["email"], subject,
                    greeting, kind, request_id))
    conn.execute("INSERT INTO manager_mail_links VALUES (?,?,?)",(ident,greeting,path))
    return ident


def deliver(ident, manager, *, retry=False):
    with _delivery:
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            item = conn.execute("SELECT * FROM manager_outbox WHERE id=? AND manager=?", (ident, manager)).fetchone()
            if not item:
                raise HTTPException(404, "Message not found.")
            if item["status"] not in (("failed", "queued") if retry else ("queued",)):
                raise HTTPException(409, "This message is not awaiting delivery.")
            if item["kind"] == "invitation":
                state = conn.execute("SELECT status FROM seminar_requests WHERE id=?", (item["request_id"],)).fetchone()
                if state[0] != "invitations_sent":
                    if retry:
                        raise HTTPException(409, "This invitation is no longer open.")
                    conn.execute("UPDATE manager_outbox SET status='failed', error='Invitation is no longer open.' WHERE id=?",(ident,))
                    return {"id":ident,"status":"failed"}
            smtp = conn.execute("SELECT * FROM manager_smtp WHERE manager=?", (manager,)).fetchone()
            if smtp:
                smtp={**dict(smtp),"from_email":sender(conn,manager,smtp["username"])}
            link = conn.execute("SELECT body,path FROM manager_mail_links WHERE outbox=?",(ident,)).fetchone()
            base = public_base()
            body = (f"{link['body']}\n\nOpen the seminar portal: {base}{link['path']}" if link else item["body"])
            # A crash after SMTP acceptance cannot be distinguished from an interrupted send.
            conn.execute("UPDATE manager_outbox SET status='sending',attempts=attempts+1 WHERE id=?",(ident,))
        error = None
        if link and not base:
            error = "Configure PORTAL_FRONTEND_BASE_URL and retry."
        elif smtp is None:
            error = "Configure your SMTP account and retry."
        elif not smtp["from_email"]:
            error = "Configure the authorized sender email address and retry."
        else:
            try:
                notifications._send_with_settings(dict(smtp), to=item["recipient"],
                                                  subject=item["subject"], body_text=body)
            except (OSError, smtplib.SMTPException, ValueError, UnicodeError) as exc:
                error = notifications.delivery_error(exc)
        status = "failed" if error else "sent"
        with db() as conn:
            conn.execute("UPDATE manager_outbox SET status=?,error=? WHERE id=?",
                         (status, error, ident))
        return {"id": ident, "status": status, "error": error}
