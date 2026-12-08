"""Seminar coordination, scheduling constraints and the idempotent handoff to P3."""
import json
from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from app import faculty, manager_mail, seminar_store
from app.portal_store import db, public_account, uid

KL = timezone(timedelta(hours=8), "Asia/Kuala_Lumpur")
STEP = 1800
JOIN = """SELECT q.*, r.manager,r.name AS round_name,r.minutes,r.capacity,r.retries,
          COALESCE(w.window_start,r.window_start) AS window_start,COALESCE(w.window_end,r.window_end) AS window_end,
          c.name AS candidate_name,v.name AS reviewer_name FROM seminar_requests q
          JOIN seminar_rounds r ON r.id=q.round_id JOIN accounts c ON c.id=q.candidate
          LEFT JOIN accounts v ON v.id=q.reviewer LEFT JOIN seminar_request_windows w ON w.request_id=q.id """


def clock():
    return int(datetime.now(KL).timestamp())


def label(slot):
    return datetime.fromtimestamp(slot, KL).strftime("%Y-%m-%d %H:%M UTC+8")


def owned(conn, ident, manager):
    row = conn.execute(JOIN + "WHERE q.id=? AND r.manager=?", (ident, manager)).fetchone()
    if row is None:
        raise HTTPException(404, "Seminar request not found.")
    return row


def require(row, *states):
    if row["status"] not in states:
        raise HTTPException(409, "This action is no longer available. Refresh the request.")


def reviewer_list(conn):
    rows = conn.execute("""SELECT a.*,p.url,p.status,p.title,p.summary,p.keywords,f.institution,f.position,f.directions FROM accounts a
                          LEFT JOIN faculty_profiles p ON p.reviewer=a.id LEFT JOIN faculty_cards f ON f.reviewer=a.id
                          WHERE role='reviewer' ORDER BY a.name,a.id""")
    return [{**public_account(r), "url": r["url"], "status": r["status"] or "missing", "title": r["title"],
             "summary": r["summary"] or "", "keywords": json.loads(r["keywords"] or "[]"),
             "institution": r["institution"] or "", "position":r["position"] or "",
             "directions": json.loads(r["directions"] or "[]")} for r in rows]


def candidate_list(conn, *, with_analysis=False):
    people = []
    for row in conn.execute("SELECT * FROM accounts WHERE role='candidate' ORDER BY name,id"):
        columns = "id,filename,analysis_status,analysis_error" + (",analysis" if with_analysis else "")
        pkgs = [dict(p) for p in conn.execute(f"SELECT {columns} FROM packages WHERE owner=? ORDER BY rowid DESC",(row["id"],))]
        if with_analysis:
            for pkg in pkgs:
                pkg["analysis"]=json.loads(pkg["analysis"]) if pkg["analysis"] else None
        people.append({**public_account(row), "packages": pkgs})
    return people


def validate_window(start, end, minutes):
    if (start % STEP or end % STEP or minutes % 30 or start < clock()
            or not minutes * 60 <= end - start <= 31 * 86400):
        raise HTTPException(422, "Choose a future window of up to 31 days and multiples of 30 minutes.")


def create_round(manager, config):
    validate_window(config.window_start, config.window_end, config.minutes)
    ident = uid()
    with db() as conn:
        for role in ("candidate", "reviewer"):
            if not conn.execute("SELECT 1 FROM accounts WHERE role=? LIMIT 1", (role,)).fetchone():
                raise HTTPException(409, "Register at least one candidate and reviewer first.")
        conn.execute("""INSERT INTO seminar_rounds(id,manager,name,window_start,window_end,minutes,capacity,retries)
                        VALUES (?,?,?,?,?,?,?,?)""", (ident, manager, config.name.strip(), config.window_start,
                        config.window_end, config.minutes, config.capacity, config.retries))
        conn.execute("INSERT INTO seminar_generation VALUES (?,'generating')", (ident,))
    return {"id": ident}


def generate_round(ident):
    try:
        with db() as conn:
            capacity = conn.execute("SELECT capacity FROM seminar_rounds WHERE id=?", (ident,)).fetchone()[0]
            candidates, reviewers = candidate_list(conn,with_analysis=True), reviewer_list(conn)
        proposals = build_proposals(ident, capacity, candidates, reviewers)
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM ended_rounds WHERE round_id=?",(ident,)).fetchone():
                return
            conn.executemany("""INSERT INTO seminar_requests(id,round_id,candidate,reviewer,package,reason,confidence,
                                status,attempt) VALUES (?,?,?,?,?,?,?,'proposed',0)""", proposals)
            conn.execute("UPDATE seminar_generation SET status='ready' WHERE round_id=?", (ident,))
    except Exception:
        with db() as conn:
            conn.execute("UPDATE seminar_generation SET status='failed' WHERE round_id=? AND status='generating'", (ident,))


def build_proposals(ident, capacity, candidates, reviewers):
    counts, proposals = Counter(), []
    for candidate in candidates:
        package = next(iter(candidate["packages"]), {})
        profile = (package.get("analysis") or {}).get("profile", {}).get("candidate", {})
        basic = profile.get("basic_info", {})
        research = " ".join(str(t) for k in ("research_interests", "skills") for t in (basic.get(k) or []))
        ranked = faculty.rank(research, [v for v in reviewers if counts[v["id"]] < capacity])
        reviewer, reason, confidence = ranked[0] if ranked else (None, "No remaining reviewer capacity.", "low")
        counts[reviewer] += 1
        proposals.append((uid(), ident, candidate["id"], reviewer, package.get("id"), reason, confidence))
    return proposals


def decisions(conn, ident):
    return {r["account"]: r["decision"] for r in conn.execute(
        "SELECT account,decision FROM seminar_responses WHERE request_id=?", (ident,))}


def options(conn, row):
    slots = {r[0] for r in conn.execute("""SELECT slot FROM seminar_availability WHERE request_id=?
             AND slot>? GROUP BY slot HAVING COUNT(*)=2""", (row["id"], clock()))}
    busy = conn.execute("""SELECT q.scheduled,q.scheduled + r.minutes*60 FROM seminar_requests q
        JOIN seminar_rounds r ON r.id=q.round_id WHERE q.status IN ('confirmed','schedule_approved')
        AND (q.candidate=? OR q.reviewer=?) AND q.id<>? AND q.scheduled<? AND q.scheduled+r.minutes*60>?""",
        (row["candidate"], row["reviewer"], row["id"], row["window_end"], row["window_start"])).fetchall()
    duration = row["minutes"] * 60
    return sorted(s for s in slots if all(i in slots for i in range(s, s + duration, STEP))
                  and not any(s < end and s + duration > start for start, end in busy))


def list_requests(conn, manager):
    closures=dict(conn.execute("""SELECT x.request_id,x.explanation FROM auto_closures x JOIN seminar_requests q
                                ON q.id=x.request_id JOIN seminar_rounds r ON r.id=q.round_id WHERE r.manager=?""",(manager,)))
    rows = conn.execute(JOIN + "WHERE r.manager=? ORDER BY r.rowid DESC,c.name,q.attempt DESC", (manager,))
    entries = []
    for row in rows:
        times = options(conn, row) if row["status"] in {"responses_collected", "needs_rescheduling"} else []
        votes = decisions(conn, row["id"])
        entries.append({**dict(row), "closure":closures.get(row["id"]), "candidate_response": votes.get(row["candidate"]),
                        "reviewer_response": votes.get(row["reviewer"]), "expired":row["window_end"]<=clock(),
                        "options": times, "recommended": None})
    # Hold provisional times for the most constrained pairs first. Final approval rechecks all managers' bookings.
    held = []
    for e in sorted((e for e in entries if e["options"]), key=lambda e: len(e["options"])):
        for start in e["options"]:
            end = start + e["minutes"] * 60
            if not any((c == e["candidate"] or r == e["reviewer"]) and start < b and end > a for c,r,a,b in held):
                e["recommended"] = start
                held.append((e["candidate"], e["reviewer"], start, end))
                break
    return entries


def notify_pair(conn, row, kind):
    ids = []
    for role, other in (("candidate", "reviewer"), ("reviewer", "candidate")):
        person = conn.execute("SELECT id,name,email FROM accounts WHERE id=?", (row[role],)).fetchone()
        topic = f"{row['round_name']} seminar with {row[other + '_name']}"
        if kind == "invitation":
            subject, path = "Seminar invitation: " + row["round_name"], "/requests/" + row["id"]
            body = (f"You are invited to the {topic}.\nMatch rationale: {row['reason']}\n"
                    f"Please accept or decline and select available half-hour slots between "
                    f"{label(row['window_start'])} and {label(row['window_end'])}. Duration: {row['minutes']} minutes.")
        else:
            subject, path = "Seminar confirmed: " + row["round_name"], "/seminar?session=" + row["seminar_id"]
            body = f"Your {topic} is confirmed for {label(row['scheduled'])} ({row['minutes']} minutes)."
        ids.append(manager_mail.queue(conn, row["manager"], person, subject, body, path, kind, row["id"]))
    return ids


def approve_or_invite(manager, ids, send):
    outbox = []
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for ident in dict.fromkeys(ids):
            row = owned(conn, ident, manager)
            legacy_only(conn,row)
            require(row, "match_approved" if send else "proposed")
            if not row["reviewer"] or row["window_end"] <= clock():
                raise HTTPException(409, "A reviewer and an open scheduling window are required.")
            conn.execute("UPDATE seminar_requests SET status=? WHERE id=?",
                         ("invitations_sent" if send else "match_approved", ident))
            if send:
                outbox.extend(notify_pair(conn, row, "invitation"))
    return outbox


def legacy_only(conn,row):
    if conn.execute("SELECT 1 FROM auto_rounds WHERE round_id=?",(row["round_id"],)).fetchone():
        raise HTTPException(409,"This round is coordinated automatically.")


def reassign(conn, row, reviewer, start=None, end=None):
    legacy_only(conn,row)
    if row["status"] not in {"invitations_sent","match_approved"} or row["window_end"] > clock():
        require(row, "proposed", "declined", "needs_rescheduling", "responses_collected")
    if (start is None) != (end is None):
        raise HTTPException(422, "Specify both ends of the replacement window.")
    if start is not None:
        validate_window(start, end, row["minutes"])
    elif row["window_end"] <= clock():
        raise HTTPException(422, "Choose a new future window for this invitation.")
    if not conn.execute("SELECT 1 FROM accounts WHERE id=? AND role='reviewer'", (reviewer,)).fetchone():
        raise HTTPException(422, "Select a reviewer.")
    usage = conn.execute("""SELECT count(*) FROM seminar_requests WHERE round_id=? AND reviewer=? AND id<>?
                          AND status NOT IN ('closed','declined')""",(row["round_id"],reviewer,row["id"])).fetchone()[0]
    if usage >= row["capacity"]:
        raise HTTPException(409, "Reviewer is at the round capacity.")
    reuse = row["status"] in {"proposed","match_approved"}
    if not reuse and row["attempt"] >= row["retries"]:
        raise HTTPException(409, "The round's re-request limit has been reached.")
    reason = row["reason"] if reviewer == row["reviewer"] else "Reviewer selected by the seminar manager."
    conf = row["confidence"] if reviewer == row["reviewer"] else "manual"
    if reuse:
        conn.execute("UPDATE seminar_requests SET reviewer=?,reason=?,confidence=?,status='proposed' WHERE id=?",
                     (reviewer,reason,conf,row["id"]))
        ident = row["id"]
    else:
        ident = uid()
        conn.execute("UPDATE seminar_requests SET status='closed' WHERE id=?", (row["id"],))
        conn.execute("""INSERT INTO seminar_requests(id,round_id,candidate,reviewer,package,reason,confidence,status,attempt)
                        VALUES (?,?,?,?,?,?,?,'proposed',?)""", (ident,row["round_id"],row["candidate"],reviewer,
                        row["package"],reason,conf,row["attempt"]+1))
    conn.execute("INSERT OR REPLACE INTO seminar_request_windows VALUES (?,?,?)",
                 (ident, start if start is not None else row["window_start"], end if end is not None else row["window_end"]))
    return {"id": ident}


INVITED = """? IN (q.candidate,q.reviewer) AND EXISTS
    (SELECT 1 FROM manager_outbox o WHERE o.request_id=q.id AND o.kind='invitation')"""


def participant(conn, ident, user):
    row = conn.execute(JOIN + "WHERE q.id=? AND "+INVITED, (ident, user)).fetchone()
    if not row:
        raise HTTPException(404, "Invitation not found.")
    return row


def respond(conn, row, user, decision, slots):
    require(row, "invitations_sent")
    due=conn.execute("SELECT due FROM auto_deadlines WHERE request_id=?",(row["id"],)).fetchone()
    if clock()>=min(row["window_end"],due[0] if due else row["window_end"]):
        raise HTTPException(410,"This invitation has expired.")
    if user in decisions(conn, row["id"]):
        raise HTTPException(409, "You have already responded.")
    if decision == "accept" and (not slots or any(s % STEP or s < max(clock(),row["window_start"])
                                                   or s >= row["window_end"] for s in slots)):
        raise HTTPException(422, "Choose future half-hour slots within the scheduling window.")
    conn.execute("INSERT INTO seminar_responses VALUES (?,?,?)", (row["id"],user,decision))
    if decision == "accept":
        conn.executemany("INSERT INTO seminar_availability VALUES (?,?,?)",
                         [(row["id"],user,s) for s in set(slots)])
    if decision == "decline":
        status = "declined"
    elif len(decisions(conn, row["id"])) == 2:
        status = "responses_collected" if options(conn, row) else "needs_rescheduling"
    else:
        status = "invitations_sent"
    conn.execute("UPDATE seminar_requests SET status=? WHERE id=?", (status,row["id"]))
    return {"status": status}


def schedule(manager, ident, start):
    # Reserve in SQLite before filesystem I/O. A retry after interruption uses the same P3 ID.
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = owned(conn, ident, manager)
        if row["status"] == "confirmed":
            return []
        if row["status"] == "schedule_approved":
            if start != row["scheduled"]:
                raise HTTPException(409, "Finish the existing reservation first.")
        else:
            require(row, "responses_collected", "needs_rescheduling")
            if start not in options(conn, row):
                raise HTTPException(409, "That time is unavailable or conflicts with another seminar.")
            conn.execute("UPDATE seminar_requests SET status='schedule_approved',scheduled=?,seminar_id=? WHERE id=?",
                         (start, "sem_" + ident, ident))
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = owned(conn, ident, manager)
        if row["status"] == "confirmed":
            return []
        with seminar_store.lock:
            if not (seminar_store.directory(row["seminar_id"]) / "session.json").exists():
                seminar_store.create(row["package"] or row["candidate"], row["round_name"],
                    session_id=row["seminar_id"], link=dict(candidate_id=row["candidate"], reviewer_id=row["reviewer"],
                    candidate_name=row["candidate_name"], reviewer_name=row["reviewer_name"], contact_id=None,
                    coordination_request=ident, scheduled_at=label(start), accepted=True))
        outbox = notify_pair(conn, row, "confirmation")
        conn.execute("UPDATE seminar_requests SET status='confirmed' WHERE id=?", (ident,))
        return outbox
