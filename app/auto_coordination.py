"""Pool-scoped seminar coordination. Only round creation and final approval require a manager."""
import json
import logging
from datetime import datetime,timedelta

from fastapi import HTTPException

from app import coordination as flow, faculty
from app.portal_store import db, uid


def window():
    start=(datetime.fromtimestamp(flow.clock(),flow.KL)+timedelta(days=1)).replace(hour=0,minute=0,second=0,microsecond=0)
    return int(start.timestamp()),int((start+timedelta(days=7)).timestamp())


def create(manager, body):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        prior=conn.execute("SELECT round_id FROM auto_rounds WHERE manager=? AND nonce=?",(manager,body.nonce)).fetchone()
        if prior:
            return {"id":prior[0]}
        ident=uid()
        start,end=window()
        conn.execute("""INSERT INTO seminar_rounds(id,manager,name,window_start,window_end,minutes,capacity,retries)
                     VALUES (?,?,?,?,?,60,3,3)""",(ident,manager,body.name or "Research seminar",start,end))
        conn.execute("INSERT INTO auto_rounds VALUES (?,?,?)",(ident,manager,body.nonce))
        for c in dict.fromkeys(body.candidates):
            pkg=conn.execute("SELECT id FROM packages WHERE owner=? ORDER BY rowid DESC LIMIT 1",(c,)).fetchone()
            if not pkg:
                raise HTTPException(422,"Each selected candidate needs a resume.")
            conn.execute("INSERT INTO auto_candidates VALUES (?,?,?,NULL)",(ident,c,pkg[0]))
        for r in dict.fromkeys(body.reviewers):
            if not conn.execute("SELECT 1 FROM accounts WHERE id=? AND role='reviewer'",(r,)).fetchone():
                raise HTTPException(422,"Select registered reviewers.")
            conn.execute("INSERT INTO auto_reviewers VALUES (?,?)",(ident,r))
        conn.execute("INSERT INTO seminar_generation VALUES (?,'generating')",(ident,))
    return {"id":ident}


def choose(conn, rid, ranking, excluded=()):
    for reviewer,reason,confidence in ranking:
        if reviewer in excluded:
            continue
        count=conn.execute("""SELECT count(*) FROM seminar_requests WHERE round_id=? AND reviewer=?
                   AND status NOT IN ('closed','declined')""",(rid,reviewer)).fetchone()[0]
        if count<3:
            return reviewer,reason,confidence
    return None,("No eligible reviewer remains in the selected pool." if not any(
        r[0] not in excluded for r in ranking) else "Selected reviewers are at capacity."),"low"


def propose(conn,rid,candidate,pkg,ranking,attempt,excluded=()):
    reviewer,reason,conf=choose(conn,rid,ranking,excluded)
    ident=uid()
    conn.execute("""INSERT INTO seminar_requests(id,round_id,candidate,reviewer,package,reason,confidence,status,attempt)
                 VALUES (?,?,?,?,?,?,?,?,?)""",(ident,rid,candidate,reviewer,pkg,reason,conf,
                 "proposed" if reviewer else "closed",attempt))
    if attempt:
        conn.execute("INSERT INTO seminar_request_windows VALUES (?,?,?)",(ident,*window()))


def match_one():
    with db() as conn:
        job=conn.execute("""SELECT c.*,p.analysis FROM auto_candidates c JOIN packages p ON p.id=c.package
            WHERE c.ranking IS NULL AND p.analysis_status IN ('ready','failed')
            AND NOT EXISTS (SELECT 1 FROM ended_rounds e WHERE e.round_id=c.round_id) ORDER BY c.rowid LIMIT 1""").fetchone()
        if not job:
            return False
        rid=job["round_id"]
        pool={r[0] for r in conn.execute("SELECT reviewer FROM auto_reviewers WHERE round_id=?",(rid,))}
        reviewers=[r for r in flow.reviewer_list(conn) if r["id"] in pool]
    try:
        profile=json.loads(job["analysis"] or "{}").get("profile",{}).get("candidate",{})
        basic=profile.get("basic_info") or {}
        research=" ".join(str(t) for t in [*(basic.get("research_interests") or []),*(basic.get("skills") or []),
                           *((p.get("title") or "") for p in (profile.get("publications_impact") or {}).get("publications",[])),
                           (profile.get("overall_evaluation") or {}).get("summary") or ""] if t)
        ranking=faculty.rank(research,reviewers) if research else [
            (r["id"],"Candidate research evidence unavailable; research fit is unknown.","low") for r in reviewers]
    except (ValueError,TypeError,AttributeError):
        logging.getLogger(__name__).exception("Unreadable research evidence in %s",job["package"])
        ranking=[(r["id"],"Candidate profile could not be interpreted; research fit is unknown.","low") for r in reviewers]
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT 1 FROM ended_rounds WHERE round_id=?",(rid,)).fetchone():
            return True
        updated=conn.execute("UPDATE auto_candidates SET ranking=? WHERE round_id=? AND candidate=? AND ranking IS NULL",
                             (json.dumps(ranking),rid,job["candidate"])).rowcount
        if updated:
            propose(conn,rid,job["candidate"],job["package"],ranking,0)
        if not conn.execute("SELECT 1 FROM auto_candidates WHERE round_id=? AND ranking IS NULL",(rid,)).fetchone():
            conn.execute("UPDATE seminar_generation SET status='ready' WHERE round_id=?",(rid,))
    return True


def advance_request(conn,row):
    ident,rid=row["id"],row["round_id"]
    if row["status"]=="proposed":
        conn.execute("UPDATE seminar_requests SET status='invitations_sent' WHERE id=?",(ident,))
        conn.execute("INSERT INTO auto_deadlines VALUES (?,?)",(ident,flow.clock()+48*3600))
        flow.notify_pair(conn,row,"invitation")
        return
    if row["status"]=="responses_collected" and flow.options(conn,row):
        return
    if row["status"]=="invitations_sent":
        due=conn.execute("SELECT due FROM auto_deadlines WHERE request_id=?",(ident,)).fetchone()[0]
        if min(due,row["window_end"])>flow.clock():
            return
    votes=flow.decisions(conn,ident)
    reason=("Candidate declined." if votes.get(row["candidate"])=="decline" else
            "Reviewer declined." if votes.get(row["reviewer"])=="decline" else
            "Response deadline expired." if row["status"]=="invitations_sent" else "No common available time.")
    exhausted=row["attempt"]>=row["retries"]
    conn.execute("UPDATE seminar_requests SET status='closed' WHERE id=?",(ident,))
    conn.execute("INSERT INTO auto_closures VALUES (?,?)",(ident,reason+(" Re-invitation limit reached." if exhausted else "")))
    if votes.get(row["candidate"])=="decline" or exhausted:
        return
    excluded={r[0] for r in conn.execute("""SELECT q.reviewer FROM seminar_requests q JOIN seminar_responses s
               ON s.request_id=q.id AND s.account=q.reviewer WHERE q.round_id=? AND q.candidate=? AND s.decision='decline'""",
               (rid,row["candidate"]))}
    ranking=json.loads(conn.execute("SELECT ranking FROM auto_candidates WHERE round_id=? AND candidate=?",
                      (rid,row["candidate"])).fetchone()[0])
    propose(conn,rid,row["candidate"],row["package"],ranking,row["attempt"]+1,excluded)


def advance():
    pending="""JOIN auto_rounds ar ON ar.round_id=q.round_id JOIN seminar_generation g ON g.round_id=q.round_id
        WHERE g.status='ready' AND q.status IN ('proposed','declined','needs_rescheduling','invitations_sent','responses_collected')
        AND NOT EXISTS (SELECT 1 FROM ended_rounds e WHERE e.round_id=q.round_id)
        AND (q.status<>'invitations_sent' OR EXISTS (SELECT 1 FROM auto_deadlines d WHERE d.request_id=q.id
        AND d.due<=?) OR COALESCE(w.window_end,r.window_end)<=?)"""
    now=flow.clock()
    with db() as conn:
        ids=[r["id"] for r in conn.execute(flow.JOIN+pending,(now,now))]
    for ident in ids:
        try:
            with db() as conn:
                conn.execute("BEGIN IMMEDIATE")
                row=conn.execute(flow.JOIN+pending+" AND q.id=?",(now,now,ident)).fetchone()
                if row:
                    advance_request(conn,row)
        except Exception:
            logging.getLogger(__name__).exception("Could not advance seminar request %s",ident)
    # Finish only reservations already explicitly approved by their manager.
    with db() as conn:
        reservations=conn.execute("""SELECT r.manager,q.id,q.scheduled FROM seminar_requests q JOIN seminar_rounds r
                           ON r.id=q.round_id WHERE q.status='schedule_approved' AND
                           (EXISTS(SELECT 1 FROM auto_rounds WHERE round_id=r.id) OR
                            EXISTS(SELECT 1 FROM ended_rounds WHERE round_id=r.id))""").fetchall()
    for item in reservations:
        try:
            flow.schedule(*item)
        except Exception:
            logging.getLogger(__name__).exception("Could not complete approved seminar %s",item["id"])
