"""Authenticated marketplace, messages and one-to-one recruitment."""
import hmac
import json
import os
from functools import lru_cache
from datetime import datetime
from io import BytesIO
from typing import Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from pypdf import PdfReader

from app import interview_service, preinterview, workflow_service as workflow
from app.extractor import extract_profile
from app.parser import parse_document
from app.portal_store import (COOKIE, ROOT, account, create_account, current_user, db,
                              password_hash, public_account, role_required, token_hash, uid)
from app.verify import verify_profile

router = APIRouter(prefix="/api/portal")
User = Depends(current_user)


class Login(BaseModel):
    role: Literal["candidate", "reviewer"]
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)


class Text(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class InterviewInvite(BaseModel):
    time: datetime
    location: str = Field(min_length=1, max_length=300)


def set_session(response, user, request=None):
    import secrets
    raw=secrets.token_urlsafe(32)
    with db() as conn:
        conn.execute("DELETE FROM sessions WHERE expires<=unixepoch()")
        conn.execute("INSERT INTO sessions VALUES (?,?,unixepoch()+43200)", (token_hash(raw),user["id"]))
    response.set_cookie(COOKIE,raw,httponly=True,samesite="strict",max_age=43200,
                        secure=os.getenv("PORTAL_SECURE_COOKIE")=="1" or bool(request and request.url.scheme=="https"))
    return public_account(user)


@router.post("/login")
def login(body: Login, request: Request, response: Response):
    with db() as conn:
        user=account(conn,body.email)
    expected=user["password"] if user else "00"*16+":"+"00"*32
    if not hmac.compare_digest(password_hash(body.password,expected.split(":")[0]),expected) or user is None:
        raise HTTPException(401,"Invalid email or password.")
    if user["role"] != body.role:
        raise HTTPException(403, f"This account is registered as a {user['role']}. Choose the matching sign-in option.")
    return set_session(response,user,request)


@router.post("/logout")
def logout(request: Request,response: Response):
    token=request.cookies.get(COOKIE)
    if token:
        with db() as conn:
            conn.execute("DELETE FROM sessions WHERE token=?",(token_hash(token),))
    response.delete_cookie(COOKIE)
    return {"ok":True}


@router.get("/me")
def me(user=User):
    return user


def pdf_bytes(upload):
    data=upload.file.read(20_000_001)
    if len(data)>20_000_000:
        raise HTTPException(413,"The PDF exceeds 20 MB.")
    try:
        reader=PdfReader(BytesIO(data))
        if not data.startswith(b"%PDF-") or not reader.pages:
            raise ValueError
    except Exception as exc:
        raise HTTPException(422,"Choose a readable PDF résumé.") from exc
    return data


def store_pdf(conn,owner,filename,data,source=None):
    ident=uid()
    folder=ROOT/"pdf"; folder.mkdir(exist_ok=True)
    path=folder/(ident+".pdf")
    path.write_bytes(data)
    conn.execute("INSERT INTO packages(id,owner,filename,source) VALUES (?,?,?,?)",
                 (ident,owner,os.path.basename(filename or "Resume.pdf"),source))
    return ident


@router.post("/register")
def register(request: Request,response: Response,name: str=Form(...),email: str=Form(...),
             password: str=Form(...),role: str=Form(...),company: str=Form(""),
             phone: str=Form(""),school: str=Form(""),degree: str=Form(""),stage: str=Form(""),
             cv: UploadFile | None=File(None)):
    if role not in {"candidate","reviewer"}:
        raise HTTPException(422,"Choose an account type.")
    if role=="candidate" and cv is None:
        raise HTTPException(422,"Upload your first résumé.")
    data=pdf_bytes(cv) if role=="candidate" else None
    with db() as conn:
        user=create_account(conn,email=email,password=password,role=role,name=name,
                            company=company.strip().lower() if role=="reviewer" else None,
                            phone=phone,school=school,degree=degree,stage=stage)
        if data is not None:
            store_pdf(conn,user["id"],cv.filename,data)
    return set_session(response,user,request)


@router.put("/me")
def update_details(body: dict,user=User):
    role_required(user,"candidate")
    keys=("name","phone","school","degree","stage")
    values=[str(body.get(k,"")).strip() for k in keys]
    from app.portal_store import STAGES
    if not all(0<len(v)<=120 for v in values) or values[-1] not in STAGES:
        raise HTTPException(422,"Complete all candidate details.")
    with db() as conn:
        conn.execute("UPDATE accounts SET name=?,phone=?,school=?,degree=?,stage=? WHERE id=?",(*values,user["id"]))
        return public_account(account(conn,user["email"]))


@router.post("/packages")
def package_add(cv: UploadFile=File(...),user=User):
    role_required(user,"candidate")
    data=pdf_bytes(cv)
    with db() as conn:
        return {"id":store_pdf(conn,user["id"],cv.filename,data)}


@router.get("/packages")
def packages(user=User):
    with db() as conn:
        rows=conn.execute("""SELECT p.id,p.filename,a.name,a.school,a.degree,a.stage,
            EXISTS(SELECT 1 FROM favorites f WHERE f.package=p.id AND f.reviewer=?) AS favorite,
            (SELECT status FROM contacts c WHERE c.package=p.id AND c.reviewer=?) AS contact_status
            FROM packages p JOIN accounts a ON p.owner=a.id
            WHERE ?='reviewer' OR p.owner=? ORDER BY a.name,p.filename""",
                          (user["id"],user["id"],user["role"],user["id"]))
        return [dict(r) for r in rows]


def get_package(conn,ident,user):
    row=conn.execute("SELECT * FROM packages WHERE id=?",(ident,)).fetchone()
    if not row or (user["role"]=="candidate" and row["owner"]!=user["id"]):
        raise HTTPException(404,"Résumé not found.")
    return row


@router.get("/packages/{ident}/pdf")
def pdf(ident: str,user=User):
    with db() as conn:
        row=get_package(conn,ident,user)
    return FileResponse(ROOT/"pdf"/(row["id"]+".pdf"),media_type="application/pdf",headers={"Cache-Control":"private, no-store"})


@lru_cache(maxsize=64)
def resume_cover(path):
    from pdf2image import convert_from_path
    pages = convert_from_path(path, first_page=1, last_page=1, size=640, timeout=15)
    with pages[0] as page, BytesIO() as output:
        page.convert("RGB").save(output, "JPEG", quality=82)
        return output.getvalue()


@router.get("/packages/{ident}/cover")
def package_cover(ident: str, user=User):
    with db() as conn:
        package = get_package(conn, ident, user)
    return Response(resume_cover(ROOT / "pdf" / (package["id"] + ".pdf")),
                    media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.put("/packages/{ident}/favorite")
def favorite(ident: str,enabled: bool,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        get_package(conn,ident,user)
        if enabled:
            conn.execute("INSERT OR IGNORE INTO favorites VALUES (?,?)",(user["id"],ident))
        else:
            conn.execute("DELETE FROM favorites WHERE reviewer=? AND package=?",(user["id"],ident))
    return {"favorite":enabled}


def contact_for(conn,ident,user,status=None):
    row=conn.execute("""SELECT c.*,p.owner,p.filename,r.name AS reviewer_name,r.email AS reviewer_email,
          r.company,a.name AS candidate_name FROM contacts c JOIN packages p ON p.id=c.package
          JOIN accounts r ON r.id=c.reviewer JOIN accounts a ON a.id=p.owner
          WHERE c.id=? AND (c.reviewer=? OR p.owner=?)""",(ident,user["id"],user["id"])).fetchone()
    if row is None:
        raise HTTPException(404,"Contact not found.")
    if status and row["status"]!=status:
        raise HTTPException(409,"This action requires an accepted invitation.")
    return row


def contact_progress(row):
    if row["status"] != "accepted":
        return "invitation_" + row["status"]
    if row["booked"]:
        return "interview_confirmed"
    if row["interview_at"]:
        return "interview_invited"
    case = workflow.get_case(row["case_id"]) if row["case_id"] else None
    if not case:
        return "profile_" + row["analysis_status"]
    if case["status"] == "pre_interview":
        record = preinterview.details(case["case_id"])
        return "answers_submitted" if record["report"] else "awaiting_answers"
    return case["status"]


@router.get("/contacts")
def contacts(user=User):
    with db() as conn:
        rows = conn.execute("""
            SELECT c.*, p.owner, p.filename, p.analysis_status, r.name AS reviewer_name,
                   r.email AS reviewer_email, r.company, a.name AS candidate_name
            FROM contacts c JOIN packages p ON p.id=c.package
            JOIN accounts r ON r.id=c.reviewer JOIN accounts a ON a.id=p.owner
            WHERE c.reviewer=? OR p.owner=? ORDER BY c.activity DESC, c.id
        """, (user["id"], user["id"])).fetchall()
    return [{**dict(row), "progress": contact_progress(row)} for row in rows]


@router.get("/workspace")
def recruitment_workspace(response: Response, user=User):
    response.headers["Cache-Control"] = "private, no-store"
    return {"user": user, "packages": packages(user), "contacts": contacts(user)}


@router.post("/packages/{ident}/invite")
def invite(ident: str,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        get_package(conn,ident,user)
        conn.execute("INSERT OR IGNORE INTO contacts(id,reviewer,package) VALUES (?,?,?)",(uid(),user["id"],ident))
        row=conn.execute("SELECT id FROM contacts WHERE reviewer=? AND package=?",(user["id"],ident)).fetchone()
        return dict(contact_for(conn,row["id"],user))


@router.post("/contacts/{ident}/respond")
def respond(ident: str,accept: bool,user=User):
    role_required(user,"candidate")
    with db() as conn:
        contact_for(conn,ident,user)
        if not conn.execute("""UPDATE contacts SET status=?,activity=CURRENT_TIMESTAMP
                               WHERE id=? AND status='pending'""",("accepted" if accept else "declined",ident)).rowcount:
            raise HTTPException(409,"This invitation has already been answered.")
        return dict(contact_for(conn,ident,user))


@router.get("/contacts/{ident}/messages")
def messages(ident: str,user=User):
    with db() as conn:
        contact_for(conn,ident,user,"accepted")
        return [dict(r) for r in conn.execute("""SELECT m.id,a.name,m.sender,m.body,m.created FROM messages m
                    JOIN accounts a ON a.id=m.sender WHERE m.contact=? ORDER BY m.id""",(ident,))]


def record_message(conn, contact_id, user, text):
    text = text.strip()
    if not text:
        raise HTTPException(422, "Enter a message.")
    cursor = conn.execute("INSERT INTO messages(contact,sender,body) VALUES (?,?,?)",
                          (contact_id, user["id"], text))
    conn.execute("UPDATE contacts SET activity=CURRENT_TIMESTAMP WHERE id=?", (contact_id,))
    return dict(conn.execute("SELECT id,sender,body,created FROM messages WHERE id=?",
                             (cursor.lastrowid,)).fetchone())


@router.post("/contacts/{ident}/messages")
def send(ident: str, body: Text, user=User):
    with db() as conn:
        contact_for(conn, ident, user, "accepted")
        record_message(conn, ident, user, body.text)
    return {"ok": True}


def conversation_contacts(conn, user, person_id=None):
    """Return accepted contact IDs and their peer account, including multiple résumés."""
    return conn.execute("""
        SELECT c.id, c.activity, peer.id AS peer_id, peer.name AS peer_name
        FROM contacts c JOIN packages p ON p.id=c.package
        JOIN accounts peer ON peer.id=CASE WHEN c.reviewer=? THEN p.owner ELSE c.reviewer END
        WHERE c.status='accepted' AND (c.reviewer=? OR p.owner=?)
          AND (? IS NULL OR peer.id=?)
        ORDER BY c.activity DESC, c.id
    """, (user["id"], user["id"], user["id"], person_id, person_id)).fetchall()


@router.get("/messages/conversations")
def conversation_list(user=User):
    with db() as conn:
        conversations = {}
        for contact in conversation_contacts(conn, user):
            peer_id = contact["peer_id"]
            conversation = conversations.setdefault(peer_id, {
                "id": peer_id, "name": contact["peer_name"], "last_message": None,
            })
            latest = conn.execute("""
                SELECT id, sender, body, created FROM messages WHERE contact=? ORDER BY id DESC LIMIT 1
            """, (contact["id"],)).fetchone()
            previous = conversation["last_message"]
            if latest and (previous is None or latest["id"] > previous["id"]):
                conversation["last_message"] = dict(latest)
    return sorted(conversations.values(), key=lambda c: (c["last_message"] or {}).get("id", 0), reverse=True)


@router.get("/messages/conversations/{person_id}")
def conversation_history(person_id: str, user=User):
    with db() as conn:
        contacts = conversation_contacts(conn, user, person_id)
        if not contacts:
            raise HTTPException(404, "Conversation not found.")
        return [dict(row) for row in conn.execute("""
            SELECT m.id, m.sender, m.body, m.created
            FROM messages m JOIN contacts c ON c.id=m.contact JOIN packages p ON p.id=c.package
            WHERE c.status='accepted'
              AND ((c.reviewer=? AND p.owner=?) OR (c.reviewer=? AND p.owner=?))
            ORDER BY m.id
        """, (user["id"], person_id, person_id, user["id"]))]


@router.post("/messages/conversations/{person_id}")
def send_direct_message(person_id: str, body: Text, user=User):
    with db() as conn:
        contacts = conversation_contacts(conn, user, person_id)
        if not contacts:
            raise HTTPException(404, "Conversation not found.")
        return record_message(conn, contacts[0]["id"], user, body.text)


def unverified_claims(node):
    if isinstance(node, dict):
        for item in node.get("evidence", []):
            if isinstance(item, dict) and item.get("evidence_status") == "not_found_public":
                yield item.get("evidence", "")
        for key,value in node.items():
            if key!="evidence":
                yield from unverified_claims(value)
    elif isinstance(node,list):
        for item in node:
            yield from unverified_claims(item)


def analyze_package(package_id):
    from app.scorer import score_candidate

    with db() as conn:
        row=conn.execute("SELECT * FROM packages WHERE id=?",(package_id,)).fetchone()
    try:
        if row["source"]:
            result=json.loads(row["source"])
        else:
            doc=parse_document(ROOT/"pdf"/(package_id+".pdf"))
            profile,_=extract_profile([doc])
            profile=verify_profile(profile,verify_web=True)
            candidate=profile["candidate"]
            score=score_candidate(candidate)
            result={"profile":profile,"assessment":score,"score":score["overall"] if score else None,"mode":"AI-assisted analysis",
                    "claims":list(dict.fromkeys(c for c in unverified_claims(candidate) if c))}
        with db() as conn:
            for label in result.pop("claims",[]):
                key=token_hash(label)[:24]
                conn.execute("INSERT OR IGNORE INTO evidence(package,id,label) VALUES (?,?,?)",(package_id,key,label))
            conn.execute("UPDATE packages SET analysis=?,analysis_status='ready',analysis_error=NULL WHERE id=?",
                         (json.dumps(result,ensure_ascii=False),package_id))
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Résumé analysis failed")
        with db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed',analysis_error=? WHERE id=?",
                         ("Analysis failed. Check the configured AI and verification services, then retry.",package_id))


@router.post("/contacts/{ident}/analyze")
def analyze(ident: str,tasks: BackgroundTasks,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        row=contact_for(conn,ident,user,"accepted")
        changed=conn.execute("""UPDATE packages SET analysis_status='running' WHERE id=?
                                AND analysis_status IN ('idle','failed')""",(row["package"],)).rowcount
        if changed:
            tasks.add_task(analyze_package,row["package"])
    return {"queued":bool(changed)}


@router.get("/contacts/{ident}/profile")
def profile(ident: str,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        contact=contact_for(conn,ident,user,"accepted")
        row=get_package(conn,contact["package"],user)
        peers=conn.execute("""SELECT r.name,c.status,c.activity,c.case_id,(SELECT rating FROM ratings WHERE contact=c.id) AS rating
                              FROM contacts c JOIN accounts r ON r.id=c.reviewer
                              JOIN packages p ON p.id=c.package
                              WHERE c.package=? AND r.company=? AND r.id!=?""",
                           (row["id"],user["company"],user["id"])).fetchall()
        own=conn.execute("SELECT rating FROM ratings WHERE contact=?",(ident,)).fetchone()
    colleagues=[]
    for peer in peers:
        case=workflow.get_case(peer["case_id"]) if peer["case_id"] else None
        colleagues.append({"name":peer["name"],"status":peer["status"],"activity":peer["activity"],
                           "progress":case["status"] if case else None,"rating":peer["rating"]})
    return {"status":row["analysis_status"],"error":row["analysis_error"],
            "result":json.loads(row["analysis"]) if row["analysis"] else None,"colleagues":colleagues,"rating":own["rating"] if own else None}


def accepted_analysis(ident, user):
    role_required(user, "reviewer")
    with db() as conn:
        contact = contact_for(conn, ident, user, "accepted")
        return get_package(conn, contact["package"], user)


def profile_candidate(candidate):
    """Supply the full Profile contract for older, minimal trial records."""
    basic = candidate.get("basic_info", {})
    history = candidate.get("education_employment", {})
    empty_education = dict(degree=None, field=None, institution=None, advisor=None,
                           start_date=None, end_date=None, projects=[], outcomes=[], evidence=[])
    return {
        **candidate,
        "basic_info": {**dict(name=None, institution=None, position=None, research_interests=[],
                              highest_degree=None, skills=[], strengths=[], to_verify=[], evidence=[]), **basic},
        "education_employment": {
            "education": [{**empty_education, **entry} for entry in history.get("education", [])],
            "employment": history.get("employment", []),
        },
        "awards_funding": {"awards": [], "funding": [], **candidate.get("awards_funding", {})},
        "publications_impact": {"publications": [], "total_citations": None, "citation_query_date": None,
                                **candidate.get("publications_impact", {})},
        "academic_service": {"services": [], **candidate.get("academic_service", {})},
        "overall_evaluation": {"summary": None, "strengths": [], "risks": [], "dimensions": [],
                               **candidate.get("overall_evaluation", {})},
    }


@router.get("/contacts/{ident}/analysis")
def analysis_snapshot(ident: str, user=User):
    row = accepted_analysis(ident, user)
    state = row["analysis_status"]
    if state == "failed":
        return {"status": "failed", "error": {"detail": row["analysis_error"]}}
    if not row["analysis"]:
        return {"status": "processing" if state == "running" else "pending"}
    result = json.loads(row["analysis"])
    profile = result["profile"]
    assessment = result.get("assessment")
    if assessment is None and result.get("score") is not None:
        assessment = {"overall": result["score"], "modules": {}}
    return {
        "status": "completed", "schema_version": profile["schema_version"], "assessment": assessment,
        "candidate": profile_candidate(profile["candidate"]),
    }


@router.post("/contacts/{ident}/analysis/questions")
def ask_about_analysis(ident: str, body: Text, user=User):
    from app.qa import answer_question

    row = accepted_analysis(ident, user)
    if not row["analysis"]:
        raise HTTPException(409, "Analyze this résumé before asking questions.")
    if not body.text.strip():
        raise HTTPException(422, "Enter a question.")
    try:
        return answer_question(json.loads(row["analysis"])["profile"], body.text)
    except ValueError as exc:
        raise HTTPException(502, str(exc)) from exc


def evidence_allowed(conn,package,user):
    row=get_package(conn,package,user)
    if user["role"]=="reviewer" and not conn.execute(
        "SELECT 1 FROM contacts WHERE package=? AND reviewer=? AND status='accepted'",(package,user["id"])
    ).fetchone():
        raise HTTPException(403,"This action requires an accepted invitation.")
    return row


@router.get("/packages/{package}/evidence")
def evidence(package: str,user=User):
    with db() as conn:
        evidence_allowed(conn,package,user)
        rows=conn.execute("SELECT * FROM evidence WHERE package=? ORDER BY label",(package,))
        return [dict(r) for r in rows if not (user["role"]=="candidate" and r["state"] in {"unverifiable","verified"})]


@router.post("/packages/{package}/evidence/{ident}")
def add_evidence(package: str,ident: str,url: str=Form(""),unavailable: bool=Form(False),
                 image: UploadFile | None=File(None),user=User):
    role_required(user,"candidate")
    if sum((bool(url),bool(image),unavailable))!=1:
        raise HTTPException(422,"Choose one evidence option.")
    if url and (len(url)>2048 or urlsplit(url).scheme not in {"https","http"} or not urlsplit(url).hostname):
        raise HTTPException(422,"Enter a valid HTTP or HTTPS link.")
    data=None
    if image:
        data=image.file.read(8_000_001)
        if len(data)>8_000_000:
            raise HTTPException(413,"The image exceeds 8 MB.")
        try:
            with Image.open(BytesIO(data)) as img:
                if img.format not in {"PNG","JPEG","WEBP"} or img.width*img.height>16_000_000:
                    raise ValueError
                img.verify()
        except (ValueError,UnidentifiedImageError,OSError,Image.DecompressionBombError) as exc:
            raise HTTPException(422,"Upload a readable PNG, JPEG, or WebP image.") from exc
    with db() as conn:
        get_package(conn,package,user)
        item=conn.execute("SELECT state FROM evidence WHERE package=? AND id=?",(package,ident)).fetchone()
        if item is None or item["state"] not in {"pending","resubmit","submitted"}:
            raise HTTPException(409,"This item is closed.")
        name=uid() if data else None
        if name:
            folder=ROOT/"images"; folder.mkdir(exist_ok=True)
            (folder/name).write_bytes(data)
        conn.execute("UPDATE evidence SET state=?,url=?,image=? WHERE package=? AND id=?",
                     ("unverifiable" if unavailable else "submitted",url or None,name,package,ident))
    return {"ok":True}


@router.get("/packages/{package}/evidence/{ident}/image")
def evidence_image(package: str,ident: str,user=User):
    with db() as conn:
        evidence_allowed(conn,package,user)
        row=conn.execute("SELECT image FROM evidence WHERE package=? AND id=?",(package,ident)).fetchone()
    if not row or not row["image"]:
        raise HTTPException(404,"Image not found.")
    path=ROOT/"images"/row["image"]
    with Image.open(path) as image:
        media=Image.MIME[image.format]
    return FileResponse(path,media_type=media,headers={"X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store"})


@router.post("/packages/{package}/evidence/{ident}/review")
def review_evidence(package: str,ident: str,verified: bool,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        evidence_allowed(conn,package,user)
        if not conn.execute("UPDATE evidence SET state=? WHERE package=? AND id=? AND state='submitted'",
                            ("verified" if verified else "resubmit",package,ident)).rowcount:
            raise HTTPException(409,"This item has no pending submission.")
    return {"ok":True}


@router.post("/contacts/{ident}/start")
def start(ident: str,user=User):
    from app.interview_questions import _normalize_questions, collect_claim_candidates

    role_required(user,"reviewer")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=contact_for(conn,ident,user,"accepted")
        if row["case_id"]:
            return {"case_id":row["case_id"]}
        pkg=get_package(conn,row["package"],user)
        if not pkg["analysis"]:
            raise HTTPException(409,"Analyze the résumé before starting recruitment.")
        profile=json.loads(pkg["analysis"])["profile"]
        claims=collect_claim_candidates(profile,"")
        if not claims:
            raise HTTPException(409,"The profile has no usable claims for questions.")
        questions,warnings=_normalize_questions({},claims,5)
        question_set=interview_service.STORE.create_question_set(
            profile_id=row["package"],profile_snapshot=profile,language="en",role_context=None,
            candidate_name=row["candidate_name"],questions=questions,document_markdown="",
            generation={"source":"profile-grounded templates"},warnings=warnings)
        case=workflow.STORE.create_case(profile_id=row["package"],role_context=None,
            candidate_name=row["candidate_name"],required_reviewers=1,reviewer_emails=[user["email"]],
            review_summary=None,profile_snapshot=profile,status="question_review")
        cid=case["case_id"]
        workflow.STORE.update_case(cid,question_set_id=question_set["question_set_id"])
        workflow.STORE.add_question_version(case_id=cid,version=1,question_set_id=question_set["question_set_id"],feedback_json=[])
        conn.execute("UPDATE contacts SET case_id=?,activity=CURRENT_TIMESTAMP WHERE id=?",(cid,ident))
    return {"case_id":cid}


def linked_case(ident,user):
    with db() as conn:
        row=contact_for(conn,ident,user,"accepted")
    if not row["case_id"]:
        raise HTTPException(404,"Recruitment has not started.")
    return row


@router.get("/contacts/{ident}/recruitment")
def recruitment(ident: str,user=User):
    row=linked_case(ident,user)
    cid=row["case_id"]
    stage=workflow.get_case(cid)["status"]
    result={"stage":stage,"interview_at":row["interview_at"],"location":row["location"],"booked":bool(row["booked"])}
    if stage=="question_review" and user["role"]=="reviewer":
        result["questions"]=workflow.get_current_question_set(cid)["questions"]
    if stage in {"pre_interview","scheduling","scheduled"}:
        record=preinterview.details(cid)
        result["questions"]=record["questions"]
        result["submitted"]=bool(record["report"])
        if user["role"]=="reviewer":
            result["report"]=record["report"]
    return result


@router.post("/contacts/{ident}/recruitment/finalize")
def finalize(ident: str,user=User):
    role_required(user,"reviewer")
    return preinterview.finalize(linked_case(ident,user)["case_id"])


@router.post("/contacts/{ident}/recruitment/answers")
def submit_answers(ident: str,body: preinterview.Submission,user=User):
    role_required(user,"candidate")
    preinterview.submit(linked_case(ident,user)["case_id"],body)
    return {"submitted":True}


@router.post("/contacts/{ident}/recruitment/interview")
def interview(ident: str,body: InterviewInvite,user=User):
    role_required(user,"reviewer")
    row=linked_case(ident,user)
    cid=row["case_id"]
    if not body.location.strip() or body.time.tzinfo is None or body.time<=datetime.now(ZoneInfo("Asia/Kuala_Lumpur")):
        raise HTTPException(422,"Enter a future interview time and a location.")
    if workflow.get_case(cid)["status"]=="pre_interview":
        preinterview.approve(cid)
    with db() as conn:
        if not conn.execute("""UPDATE contacts SET interview_at=?,location=?,activity=CURRENT_TIMESTAMP
                               WHERE id=? AND booked=0""",
                            (body.time.isoformat(),body.location.strip(),ident)).rowcount:
            raise HTTPException(409,"This interview has already been accepted.")
    return {"ok":True}


@router.post("/contacts/{ident}/recruitment/confirm")
def confirm(ident: str,user=User):
    role_required(user,"candidate")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=contact_for(conn,ident,user,"accepted")
        if row["booked"]:
            return {"ok":True}
        if not row["interview_at"] or datetime.fromisoformat(row["interview_at"])<=datetime.now(ZoneInfo("Asia/Kuala_Lumpur")):
            raise HTTPException(409,"There is no upcoming interview to accept.")
        case=workflow.get_case(row["case_id"])
        if case["status"]=="scheduling":
            workflow.advance_case(row["case_id"],"scheduled",actor=user["email"],reason="interview_accepted")
        elif case["status"]!="scheduled":
            raise HTTPException(409,"The case is not ready for scheduling.")
        conn.execute("UPDATE contacts SET booked=1,activity=CURRENT_TIMESTAMP WHERE id=?",(ident,))
    return {"ok":True}


@router.post("/contacts/{ident}/rating")
def rate(ident: str,rating: float,user=User):
    role_required(user,"reviewer")
    if not 0<=rating<=10:
        raise HTTPException(422,"Enter a score between 0 and 10.")
    with db() as conn:
        contact_for(conn,ident,user,"accepted")
        conn.execute("INSERT INTO ratings VALUES (?,?) ON CONFLICT(contact) DO UPDATE SET rating=excluded.rating",
                     (ident,rating))
    return {"rating":rating}


@router.patch("/contacts/{ident}/recruitment/questions/{question_id}")
@router.delete("/contacts/{ident}/recruitment/questions/{question_id}")
def edit_question(ident: str,question_id: str,request: Request,body: Text | None=None,user=User):
    role_required(user,"reviewer")
    cid=linked_case(ident,user)["case_id"]
    with preinterview.transaction() as conn:
        case=preinterview.case_at(conn,cid,"question_review")
        try:
            if request.method=="DELETE":
                interview_service.delete_question(case["question_set_id"],question_id)
            elif body and body.text.strip() and len(body.text)<=1200:
                interview_service.update_question(case["question_set_id"],question_id,{"text":body.text.strip()})
            else:
                raise HTTPException(422,"Enter a question with 1 to 1,200 characters.")
        except interview_service.InterviewWorkflowError as exc:
            raise HTTPException(409,exc.detail) from exc
    return {"ok":True}
