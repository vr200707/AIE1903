"""Authenticated coordination. Participant links are identifiers, not credentials."""
import json
import re
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app import auto_coordination, coordination as flow, faculty, manager_mail, seminar_store
from app.portal_api import enqueue_analysis, notice
from app.portal_store import current_user, db, role_required

router = APIRouter(prefix="/api/portal")
User = Depends(current_user)


def manager(user=User):
    role_required(user, "manager")
    return user


Manager = Depends(manager)


class Round(BaseModel):
    name: str = Field(min_length=1, max_length=120, pattern=r"\S")
    window_start: int
    window_end: int
    minutes: int = Field(default=60, ge=30, le=480)
    capacity: int = Field(default=3, ge=1, le=100)
    retries: int = Field(default=3, ge=0, le=20)


class Selection(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)


class AutoRound(BaseModel):
    candidates: list[str] = Field(min_length=1,max_length=500)
    reviewers: list[str] = Field(min_length=1,max_length=500)
    name: str = Field(default="Research seminar",max_length=120)
    nonce: str = Field(min_length=8,max_length=100)


class Assignment(BaseModel):
    reviewer: str
    window_start: int | None = None
    window_end: int | None = None


class Schedule(BaseModel):
    start: int


class Answer(BaseModel):
    decision: Literal["accept", "decline"]
    slots: list[int] = Field(default_factory=list, max_length=1488)


class Profile(BaseModel):
    url: str = Field(max_length=2048)


@router.get("/manager/email")
def email_settings(user=Manager):
    with db() as conn:
        return manager_mail.settings(conn, user)


@router.put("/manager/email")
def configure_email(body: dict, user=Manager):
    # Do not reflect SMTP secrets in validation errors.
    host, port, username, password, tls = (body.get(k) for k in ("smtp_host","smtp_port","username","password","tls"))
    if (not isinstance(host, str) or not re.fullmatch(r"[a-zA-Z0-9.-]{1,253}",host)
            or type(port) is not int or not 1 <= port <= 65535 or type(tls) is not bool
            or not isinstance(username,str) or not 0 < len(username.strip()) <= 254
            or not isinstance(password,str) or len(password) > 1024):
        raise HTTPException(422, "Enter the SMTP host, port, username, password and TLS setting.")
    with db() as conn:
        raw_sender=body.get("from_email") or username
        mailbox=manager_mail.address(raw_sender.strip() if isinstance(raw_sender,str) else "")
        if not mailbox:
            raise HTTPException(422,"Enter the authorized sender email address.")
        if not password:
            old=conn.execute("SELECT password FROM manager_smtp WHERE manager=? AND smtp_host=? AND username=?",
                             (user["id"],host,username.strip())).fetchone()
            if not old:
                raise HTTPException(422,"Enter the app password for this SMTP account.")
            password=old[0]
        conn.execute("INSERT OR REPLACE INTO manager_smtp VALUES (?,?,?,?,?,?)",
                     (user["id"],host,port,username.strip(),password,tls))
        conn.execute("INSERT OR REPLACE INTO manager_sender VALUES (?,?)",(user["id"],mailbox))
        return manager_mail.settings(conn, user)


@router.post("/manager/email/test")
def test_email(user=Manager):
    with db() as conn:
        mailbox=manager_mail.settings(conn,user)["from_email"]
        if not mailbox:
            raise HTTPException(422,"Configure the SMTP sender address first.")
        ident = manager_mail.queue(conn,user["id"],{**dict(user),"email":mailbox},"Seminar portal SMTP test",
            "This test was requested from your manager email settings.", "/manager/email", "test")
    return manager_mail.deliver(ident, user["id"])


@router.get("/manager/outbox")
def outbox(user=Manager):
    with db() as conn:
        return [dict(r) for r in conn.execute("""SELECT id,recipient,subject,status,error,attempts,created FROM
            manager_outbox WHERE manager=? ORDER BY rowid DESC""",(user["id"],))]


@router.post("/manager/outbox/{ident}/retry")
def retry_mail(ident: str, user=Manager):
    return manager_mail.deliver(ident, user["id"], retry=True)


@router.get("/notifications")
def notifications(user=User):
    with db() as conn:
        return [dict(r) for r in conn.execute("""SELECT id,subject,body,path,seen,created FROM portal_notices
            WHERE account=? ORDER BY rowid DESC""",(user["id"],))]


@router.post("/notifications/read-all")
def read_all_notices(user=User):
    with db() as conn:
        conn.execute("UPDATE portal_notices SET seen=1 WHERE account=? AND seen=0", (user["id"],))
    return {"ok": True}


@router.post("/notifications/{ident}/read")
def read_notice(ident: str, user=User):
    with db() as conn:
        if not conn.execute("UPDATE portal_notices SET seen=1 WHERE id=? AND account=?", (ident,user["id"])).rowcount:
            raise HTTPException(404, "Notification not found.")
    return {"ok": True}


@router.get("/faculty/{ident}")
def faculty_profile(ident: str, user=User):
    with db() as conn:
        person = conn.execute("SELECT id,name FROM accounts WHERE id=? AND role='reviewer'", (ident,)).fetchone()
        if not person:
            raise HTTPException(404, "Reviewer not found.")
        row = conn.execute("SELECT * FROM faculty_profiles WHERE reviewer=?", (ident,)).fetchone()
        card=conn.execute("SELECT * FROM faculty_cards WHERE reviewer=?",(ident,)).fetchone()
        error=conn.execute("SELECT error FROM faculty_errors WHERE reviewer=?",(ident,)).fetchone()
        return {**dict(person), "url": "", "status": "failed" if error else "missing", "summary": "", "title": "",
                **(dict(row) if row else {}), "keywords": json.loads(row["keywords"]) if row else [],
                "institution":card["institution"] if card else "", "position":card["position"] if card else "",
                "directions":json.loads(card["directions"]) if card else [],"last_error":error[0] if error else ""}


@router.put("/faculty")
def update_faculty(body: Profile, user=User):
    return save_faculty(body.url,None,user)


@router.get("/faculty")
def directory(user=User):
    with db() as conn:
        return [{k:r[k] for k in ("id","name","summary","title","status","keywords","position","institution","directions")} for r in flow.reviewer_list(conn)]


@router.post("/faculty")
def upload_faculty(url: str=Form("",max_length=2048), document: list[UploadFile]|None=File(None),
                   supplement: bool=Form(False),user=User):
    return save_faculty(url,document,user,supplement=supplement)


def save_faculty(url,document,user,*,supplement=False):
    role_required(user, "reviewer")
    url = url.strip()
    if not url and not document:
        raise HTTPException(422,"Provide a faculty website or a document.")
    try:
        if url:
            faculty.validate_url(url)
    except ValueError as exc:
        raise HTTPException(422, "Enter a valid faculty webpage URL.") from exc
    try:
        title,text,terms=faculty.extract_page(url) if url else ("","",[])
        if document:
            if len(document)==1 and (document[0].filename or "").lower().endswith((".docx",".pdf")):
                source=faculty.document_text(document[0])
            else:
                from app.profile_pages import image_pages
                _,source=image_pages(document,8_000_000)
                source=source[:16000]
            text=source+"\n"+text
            terms=faculty.keywords(source)+terms
        institution,position,summary,directions,terms=faculty.make_card(text,terms)
    except HTTPException:
        raise
    except Exception:
        with db() as conn:
            conn.execute("INSERT OR REPLACE INTO faculty_errors VALUES (?,?)",(user["id"],"Could not read the submitted source."))
        return faculty_profile(user["id"],user)
    with db() as conn:
        if supplement and document:
            conn.execute("BEGIN IMMEDIATE")
            previous = conn.execute("""SELECT p.url,p.title,p.summary,p.keywords,c.institution,c.position,c.directions
                                      FROM faculty_profiles p LEFT JOIN faculty_cards c ON c.reviewer=p.reviewer
                                      WHERE p.reviewer=? AND p.status='ready'""",(user["id"],)).fetchone()
            if previous:
                url = url or previous["url"]
                title = title or previous["title"]
                institution = institution or previous["institution"] or ""
                position = position or previous["position"] or ""
                summary = "\n".join(dict.fromkeys(filter(None, [*previous["summary"].splitlines(), summary])))
                directions = list(dict.fromkeys([*json.loads(previous["directions"] or "[]"), *directions]))
                terms = list(dict.fromkeys([*terms, *json.loads(previous["keywords"])]))
        conn.execute("""INSERT OR REPLACE INTO faculty_profiles(reviewer,url,status,title,summary,keywords)
                     VALUES (?,?,?,?,?,?)""", (user["id"],url,"ready",title,summary,json.dumps(terms)))
        conn.execute("INSERT OR REPLACE INTO faculty_cards VALUES (?,?,?,?)",(user["id"],institution,position,json.dumps(directions)))
        conn.execute("DELETE FROM faculty_errors WHERE reviewer=?",(user["id"],))
    return faculty_profile(user["id"],user)


@router.get("/manager/candidates")
def candidates(user=Manager):
    with db() as conn:
        return flow.candidate_list(conn)


@router.post("/manager/packages/{ident}/analyze")
def analyze(ident: str, tasks: BackgroundTasks, user=Manager):
    with db() as conn:
        if not conn.execute("SELECT 1 FROM packages WHERE id=?", (ident,)).fetchone():
            raise HTTPException(404, "Resume not found.")
        return enqueue_analysis(conn,ident)


@router.get("/manager/reviewers")
def reviewers(user=Manager):
    with db() as conn:
        return flow.reviewer_list(conn)


@router.post("/manager/rounds", status_code=201)
def new_round(body: Round, tasks: BackgroundTasks, user=Manager):
    result = flow.create_round(user["id"], body)
    tasks.add_task(flow.generate_round, result["id"])
    return result


@router.post("/manager/auto-rounds",status_code=201)
def new_auto_round(body:AutoRound,user=Manager):
    return auto_coordination.create(user["id"],body)


@router.post("/manager/rounds/{ident}/retry")
def retry_round(ident: str, tasks: BackgroundTasks, user=Manager):
    with db() as conn:
        if not conn.execute("SELECT 1 FROM seminar_rounds WHERE id=? AND manager=?", (ident,user["id"])).fetchone():
            raise HTTPException(404, "Round not found.")
        if conn.execute("SELECT 1 FROM auto_rounds WHERE round_id=?",(ident,)).fetchone():
            raise HTTPException(409,"Matching resumes automatically within the selected pool.")
        if not conn.execute("""UPDATE seminar_generation SET status='generating'
                               WHERE round_id=? AND status='failed'""", (ident,)).rowcount:
            raise HTTPException(409, "Only unsuccessful matching runs can be retried.")
    tasks.add_task(flow.generate_round, ident)
    return {"id": ident}


@router.get("/manager/rounds")
def rounds(user=Manager):
    with db() as conn:
        return [dict(r) for r in conn.execute("""SELECT r.*,COALESCE(g.status,'ready') AS generation,
            EXISTS(SELECT 1 FROM ended_rounds WHERE round_id=r.id) AS ended,
            (g.status IN ('ready','ended') AND NOT EXISTS(SELECT 1 FROM seminar_requests q WHERE q.round_id=r.id
                AND q.status NOT IN ('closed','confirmed'))) AS finished
            FROM seminar_rounds r LEFT JOIN seminar_generation g ON g.round_id=r.id
            WHERE r.manager=? ORDER BY r.rowid DESC""", (user["id"],))]


@router.post("/manager/rounds/{ident}/end")
def end_round(ident:str,user=Manager):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if not conn.execute("SELECT 1 FROM seminar_rounds WHERE id=? AND manager=?",(ident,user["id"])).fetchone():
            raise HTTPException(404,"Round not found.")
        conn.execute("INSERT OR IGNORE INTO ended_rounds(round_id) VALUES (?)",(ident,))
        conn.execute("UPDATE seminar_generation SET status='ended' WHERE round_id=?",(ident,))
        for row in conn.execute(flow.JOIN+"WHERE q.round_id=? AND q.status NOT IN ('closed','confirmed','schedule_approved')",(ident,)).fetchall():
            if row["status"]=="invitations_sent":
                voted=flow.decisions(conn,row["id"])
                for account in (row["candidate"],row["reviewer"]):
                    if account and account not in voted:
                        notice(conn,account,"Seminar coordination ended","/requests/"+row["id"],row["id"]+":ended",
                               "The manager closed this round. No response is needed.")
            conn.execute("UPDATE seminar_requests SET status='closed' WHERE id=?",(row["id"],))
            conn.execute("INSERT OR IGNORE INTO auto_closures VALUES (?,?)",(row["id"],"Coordination ended by manager."))
    return {"id":ident}


@router.get("/manager/requests")
def requests(user=Manager):
    with db() as conn:
        return flow.list_requests(conn, user["id"])


@router.post("/manager/matches/approve")
def approve_matches(body: Selection, user=Manager):
    flow.approve_or_invite(user["id"], body.ids, False)
    return {"ok": True}


def dispatch(tasks, ids, manager_id):
    for ident in ids:
        tasks.add_task(manager_mail.deliver, ident, manager_id)
    return {"queued": len(ids)}


@router.post("/manager/invitations/approve")
def approve_send(body: Selection, tasks: BackgroundTasks, user=Manager):
    return dispatch(tasks, flow.approve_or_invite(user["id"],body.ids,True), user["id"])


@router.post("/manager/requests/{ident}/assign")
def assign(ident: str, body: Assignment, user=Manager):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        return flow.reassign(conn, flow.owned(conn,ident,user["id"]), body.reviewer, body.window_start, body.window_end)


@router.post("/manager/requests/{ident}/close")
def close(ident: str, user=Manager):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = flow.owned(conn,ident,user["id"])
        flow.legacy_only(conn,row)
        flow.require(row, "proposed", "declined", "match_approved", "needs_rescheduling", "responses_collected",
                     "invitations_sent")
        conn.execute("UPDATE seminar_requests SET status='closed' WHERE id=?", (ident,))
    return {"ok": True}


@router.post("/manager/requests/{ident}/schedule")
def schedule(ident: str, body: Schedule, tasks: BackgroundTasks, user=Manager):
    ids=flow.schedule(user["id"],ident,body.start)
    with db() as conn:
        if conn.execute("SELECT 1 FROM auto_rounds a JOIN seminar_requests q ON q.round_id=a.round_id WHERE q.id=?",(ident,)).fetchone():
            return {"queued":len(ids)}
    return dispatch(tasks, ids, user["id"])


@router.get("/manager/results")
def results(round_id:str|None=None,user=Manager):
    with db() as conn:
        from app.seminar_api import request_summary
        rows=[]
        for r in flow.list_requests(conn,user["id"]):
            if r["status"]=="confirmed" and (not round_id or r["round_id"]==round_id):
                rows.append({**r,"session":request_summary(conn,seminar_store.read(r["seminar_id"]),True)})
        return rows


@router.get("/manager/results/{ident}/report")
def report(ident: str, user=Manager):
    with db() as conn:
        row = flow.owned(conn,ident,user["id"])
        flow.require(row,"confirmed")
    record = seminar_store.read(row["seminar_id"])
    return {"round_id":row["round_id"],**{key: record.get(key) for key in ("id","title","candidate_name","reviewer_name","stage","status",
                                             "recordings_submitted","observations","warnings","updated_at")}}


@router.get("/requests")
def participant_requests(user=User):
    with db() as conn:
        return [{**{k:r[k] for k in ("id","round_name","candidate_name","reviewer_name","status","scheduled")},
                 "decision":flow.decisions(conn,r["id"]).get(user["id"])}
                for r in conn.execute(flow.JOIN+"WHERE "+flow.INVITED+" ORDER BY q.rowid DESC",(user["id"],))]


@router.get("/requests/{ident}")
def invitation(ident: str, user=User):
    with db() as conn:
        row = flow.participant(conn, ident, user["id"])
        return {**dict(row), "decision": flow.decisions(conn,ident).get(user["id"]),
                "slots": [r[0] for r in conn.execute("SELECT slot FROM seminar_availability WHERE request_id=? "
                    "AND account=? ORDER BY slot", (ident,user["id"]))]}


@router.post("/requests/{ident}")
def answer(ident: str, body: Answer, user=User):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        return flow.respond(conn, flow.participant(conn,ident,user["id"]),user["id"],body.decision,body.slots)
