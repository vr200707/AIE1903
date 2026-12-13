"""Independent, restartable queues. SQLite releases each worker election on process exit."""
import logging
from datetime import datetime, timedelta, timezone
import sqlite3
import threading
from contextlib import contextmanager

from app import portal_mail, meeting_review, auto_coordination, coordination, manager_mail, portal_api, portal_store
from app.portal_store import db

log = logging.getLogger(__name__)


def recover_profiles():
    with db() as conn:
        conn.execute("""UPDATE packages SET analysis_status='queued' WHERE analysis IS NULL
                     AND analysis_status IN ('running','idle')""")
        conn.execute("UPDATE packages SET analysis_status='ready' WHERE analysis IS NOT NULL AND analysis_status<>'ready'")


def analyze_one():
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=conn.execute("SELECT id FROM packages WHERE analysis_status='queued' AND analysis IS NULL ORDER BY rowid LIMIT 1").fetchone()
        if not row:
            return False
        conn.execute("UPDATE packages SET analysis_status='running' WHERE id=?", (row[0],))
    portal_api.analyze_package(row[0])
    return True


def remind_interviews(now):
    # Use the appointment as the deduplication key, including after restarts.
    with db() as conn:
        rows = conn.execute('''SELECT c.id, c.reviewer, c.interview_at, p.owner,
                                 a.name AS candidate_name, r.name AS reviewer_name
                              FROM contacts c JOIN packages p ON p.id=c.package
                              JOIN accounts a ON a.id=p.owner JOIN accounts r ON r.id=c.reviewer
                              WHERE c.booked=1 AND c.status='accepted' AND c.interview_at IS NOT NULL''')
        for row in rows:
            when = portal_api.stored_interview_time(row["interview_at"])
            if not timedelta(0) < when - now <= timedelta(minutes=15):
                continue
            label = when.astimezone(timezone(timedelta(hours=8))).strftime("%H:%M UTC+8")
            for recipient, other in ((row["reviewer"], row["candidate_name"]), (row["owner"], row["reviewer_name"])):
                portal_api.notice(conn, recipient, "Interview starting soon",
                                  "/recruitment?contact=" + row["id"] + "#interview",
                                  f"interview-reminder:{row['id']}:{when.isoformat()}", f"{other} · {label}")


def interviews():
    remind_interviews(datetime.now(timezone.utc))
    with db() as conn:
        rows=conn.execute("""SELECT c.id,c.reviewer FROM contacts c JOIN packages p ON p.id=c.package
                          WHERE c.status='accepted' AND c.case_id IS NULL AND p.analysis_status IN ('ready','failed')""").fetchall()
    for ident, reviewer in rows:
        try:
            with db() as conn:
                conn.execute("BEGIN IMMEDIATE")
                portal_api.prepare_interview(conn,portal_api.contact_for(conn,ident,{"id":reviewer}))
        except Exception:
            log.exception("Could not prepare interview for contact %s",ident)


def send_one():
    with db() as conn:
        item=conn.execute("""SELECT o.id,o.manager FROM manager_outbox o JOIN seminar_requests q ON q.id=o.request_id
           LEFT JOIN auto_rounds a ON a.round_id=q.round_id WHERE o.status='queued'
           AND (a.round_id IS NOT NULL OR o.kind LIKE 'report:%') ORDER BY o.rowid LIMIT 1""").fetchone()
    if item:
        manager_mail.deliver(*item)
        return True


def _run(stop, name, tick, recover):
    while not stop.is_set():
        lock=sqlite3.connect(portal_store.ROOT / (name+".lock.sqlite3"),timeout=0)
        try:
            lock.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError:
            lock.close()
            stop.wait(2)
            continue
        try:
            if recover:
                try:
                    recover()
                except Exception:
                    log.exception("Could not recover %s; retrying",name)
                    stop.wait(2)
                    continue
            while not stop.is_set():
                try:
                    worked=tick()
                except Exception:
                    log.exception("Portal worker %s failed",name)
                    worked=False
                stop.wait(0.05 if worked else 2)
        finally:
            lock.close()


@contextmanager
def workers():
    stop=threading.Event()
    jobs=[("recruitment-mail",portal_mail.tick,portal_mail.recover),("debrief",meeting_review.tick,None),("profiles",analyze_one,recover_profiles),("interviews",interviews,None),
          ("matching",auto_coordination.match_one,None),("coordination",auto_coordination.advance,None),
          ("outbox",send_one,None)]
    threads=[threading.Thread(target=_run,args=(stop,*job),daemon=True,name=job[0]) for job in jobs]
    for thread in threads:
        thread.start()
    try:
        yield
    finally:
        stop.set()
        for thread in threads:
            thread.join(timeout=3)
