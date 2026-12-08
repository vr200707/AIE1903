"""Authenticated marketplace, messages and one-to-one recruitment."""
import hmac
import json
import logging
import os
from functools import lru_cache
from datetime import datetime, timedelta, timezone
from io import BytesIO
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAIError
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator
from pypdf import PdfReader

from app import evidence_review, interview_service, personal_profile, preinterview, seminar_store, workflow_service as workflow
from app.career_model import assign_avatar_model, candidate_avatar_variant, display_cards, sample_model
from app.cv_images import extract_cv_images
from app.extractor import extract_profile
from app.parser import parse_document
from app.portal_store import (COOKIE, ROOT, account, add_company_reviewer, company_manager, company_positions, create_account, create_company, current_user, db,
                              password_hash, public_account, reviewer_companies, role_required, token_hash, uid, update_company)
from app.resilience import collect_retryable_verification_warnings, warning
from app.verify import mark_verification_incomplete, verify_profile

router = APIRouter(prefix="/api/portal")
User = Depends(current_user)


class Login(BaseModel):
    role: Literal["candidate", "reviewer", "manager"]
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)


class HiringPosition(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=4000)


class CompanyDetails(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    positions: list[HiringPosition] = Field(min_length=1)
    website: HttpUrl
    description: str | None = Field(default=None, max_length=4000)

    @field_validator("website")
    @classmethod
    def website_without_credentials(cls, website):
        if website.username is not None or website.password is not None:
            raise ValueError("Enter a company website without login credentials.")
        return website

    def store_fields(self):
        return {"name": self.name, "website": str(self.website), "description": self.description,
                "positions": [(position.title, position.description) for position in self.positions]}


class CompanyRegistration(CompanyDetails):
    code: str = Field(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    reviewer_ids: list[str] = Field(min_length=1, max_length=3)

    @field_validator("reviewer_ids")
    @classmethod
    def unique_reviewers(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("Choose different Reviewer accounts.")
        return ids


@router.get("/companies/reviewer-search")
def search_company_reviewers(response: Response, q: str = Query(max_length=120)):
    response.headers["Cache-Control"] = "private, no-store"
    query = q.strip().lower()
    if len(query) < 2:
        return []
    with db() as conn:
        rows = conn.execute("""SELECT id, name, email FROM accounts
                               WHERE role='reviewer' AND instr(lower(name), ?) > 0
                               ORDER BY name COLLATE NOCASE, email LIMIT 8""", (query,))
        return [dict(row) for row in rows]


@router.post("/companies", status_code=201)
def register_company(body: CompanyRegistration):
    code = body.code.lower()
    with db() as conn:
        create_company(conn, code=code, reviewer_ids=body.reviewer_ids, **body.store_fields())
    return {"name": body.name, "code": code}


@router.get("/companies/workspace")
def list_reviewer_companies(response: Response, user=User):
    role_required(user, "reviewer")
    response.headers["Cache-Control"] = "private, no-store"
    with db() as conn:
        return reviewer_companies(conn, user["id"])


@router.get("/companies/{code}/reviewer-search")
def search_available_reviewers(code: str, response: Response, q: str = Query(max_length=120), user=User):
    role_required(user, "reviewer")
    response.headers["Cache-Control"] = "private, no-store"
    query = q.strip().lower()
    with db() as conn:
        if not company_manager(conn, code, user["id"]):
            raise HTTPException(403, "Only this company's managers can add reviewers.")
        if len(query) < 2:
            return []
        rows = conn.execute("""SELECT id, name, email FROM accounts
                               WHERE role='reviewer' AND (company IS NULL OR company='')
                                 AND instr(lower(name), ?) > 0
                               ORDER BY name COLLATE NOCASE, email LIMIT 8""", (query,))
        return [dict(row) for row in rows]


class ReviewerMembership(BaseModel):
    reviewer_id: str = Field(min_length=1, max_length=64)


@router.post("/companies/{code}/reviewers")
def join_company_reviewer(code: str, body: ReviewerMembership, user=User):
    role_required(user, "reviewer")
    with db() as conn:
        add_company_reviewer(conn, code, user["id"], body.reviewer_id)
    return {"ok": True}


@router.put("/companies/{code}")
def save_company(code: str, body: CompanyDetails, user=User):
    role_required(user, "reviewer")
    with db() as conn:
        update_company(conn, code, user["id"], **body.store_fields())
    return {"ok": True}


class Text(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class InvitationPosition(HiringPosition):
    index: int = Field(ge=0, strict=True)


class ContactInvitation(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    company_code: str = Field(min_length=1, max_length=32)
    company_description: str | None = Field(default=None, min_length=1, max_length=4000)
    positions: list[InvitationPosition] = Field(min_length=1)


class InterviewInvite(BaseModel):
    time: datetime
    location: str = Field(min_length=1, max_length=300)


def set_session(response, user, request=None):
    import secrets
    raw=secrets.token_urlsafe(32)
    with db() as conn:
        conn.execute("DELETE FROM sessions WHERE expires<=unixepoch()")
        conn.execute("INSERT INTO sessions (token,account,expires) VALUES (?,?,unixepoch()+43200)", (token_hash(raw),user["id"]))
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


@router.get("/me/personal-profile")
def personal_profile_form(user=User):
    role_required(user, "candidate")
    with db() as conn:
        row = conn.execute("SELECT introduction FROM candidate_personal_profiles WHERE account_id=?",
                           (user["id"],)).fetchone()
    return {"completed": row is not None, "introduction": row["introduction"] if row else "",
            "prompts": [] if row else personal_profile.PROMPTS}


@router.post("/me/personal-profile", status_code=201)
def submit_personal_profile(body: personal_profile.Submission, user=User):
    role_required(user, "candidate")
    axes = personal_profile.axes_for(body.ratings)
    with db() as conn:
        added = conn.execute("""INSERT INTO candidate_personal_profiles(account_id,axes_json,introduction) VALUES (?,?,?)
                                ON CONFLICT(account_id) DO NOTHING""",
                             (user["id"], json.dumps(axes), body.introduction)).rowcount
        if not added:
            raise HTTPException(409, "You have already submitted this questionnaire.")
    return {"completed": True, "introduction": body.introduction, "prompts": []}


@router.put("/me/personal-profile/introduction")
def edit_personal_introduction(body: personal_profile.Introduction, user=User):
    role_required(user, "candidate")
    with db() as conn:
        updated = conn.execute("UPDATE candidate_personal_profiles SET introduction=? WHERE account_id=?",
                               (body.introduction, user["id"])).rowcount
        if not updated:
            raise HTTPException(409, "Complete your questionnaire before editing your introduction.")
    return {"completed": True, "introduction": body.introduction, "prompts": []}


class RecruitmentGuidePreference(BaseModel):
    hidden: bool


@router.post("/me/recruitment-guide/presentation")
def recruitment_guide_presentation(request: Request, user=User):
    with db() as conn:
        presented = conn.execute("""UPDATE sessions SET recruitment_guide_presented=1
                                    WHERE token=? AND account=? AND recruitment_guide_presented=0""",
                                 (token_hash(request.cookies[COOKIE]), user["id"])).rowcount
        hidden = conn.execute("SELECT 1 FROM recruitment_guide_preferences WHERE account_id=?",
                              (user["id"],)).fetchone() is not None
    return {"hidden": hidden, "show_automatically": bool(presented) and not hidden}


@router.put("/me/recruitment-guide")
def save_recruitment_guide_preference(body: RecruitmentGuidePreference, user=User):
    with db() as conn:
        if body.hidden:
            conn.execute("INSERT OR IGNORE INTO recruitment_guide_preferences VALUES (?)", (user["id"],))
        else:
            conn.execute("DELETE FROM recruitment_guide_preferences WHERE account_id=?", (user["id"],))
    return {"hidden": body.hidden}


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


def resume_upload(files):
    from pathlib import Path
    from app.profile_pages import image_pages
    if len(files)==1 and (files[0].filename or "").lower().endswith(".pdf"):
        return files[0].filename,pdf_bytes(files[0])
    data,_=image_pages(files,20_000_000)
    return Path(files[0].filename).stem+f" ({len(files)} pages).pdf",data


def store_pdf(conn,owner,filename,data,source=None):
    ident=uid()
    folder=ROOT/"pdf"; folder.mkdir(exist_ok=True)
    path=folder/(ident+".pdf")
    path.write_bytes(data)
    conn.execute("INSERT INTO packages(id,owner,filename,source,analysis_status) VALUES (?,?,?,?,'queued')",
                 (ident,owner,os.path.basename(filename or "Resume.pdf"),source))
    assign_avatar_model(conn, owner)
    return ident


@router.post("/register")
def register(request: Request,response: Response,name: str=Form(...),email: str=Form(...),
             password: str=Form(...),role: str=Form(...),company: str=Form(""),
             phone: str=Form(""),school: str=Form(""),degree: str=Form(""),stage: str=Form(""),
             cv: list[UploadFile] | None=File(None)):
    if role not in {"candidate","reviewer","manager"}:
        raise HTTPException(422,"Choose an account type.")
    if role=="candidate" and not cv:
        raise HTTPException(422,"Upload your first résumé.")
    document=resume_upload(cv) if role=="candidate" else None
    with db() as conn:
        user=create_account(conn,email=email,password=password,role=role,name=name,
                            company=company.strip().lower() if role=="reviewer" else None,
                            phone=phone,school=school,degree=degree,stage=stage)
        if document:
            store_pdf(conn,user["id"],*document)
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
def package_add(cv: list[UploadFile]=File(...),user=User):
    role_required(user,"candidate")
    document=resume_upload(cv)
    with db() as conn:
        return {"id":store_pdf(conn,user["id"],*document)}


@router.get("/packages")
def packages(user=User):
    with db() as conn:
        rows=conn.execute("""SELECT p.id,p.filename,p.analysis_status,a.name,a.school,a.degree,a.stage,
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


def notice(conn, recipient, subject, path, event=None, body=""):
    ident = token_hash(f"{recipient}:{event}") if event else uid()
    conn.execute("INSERT OR IGNORE INTO portal_notices(id,account,subject,body,path) VALUES (?,?,?,?,?)",
                 (ident, recipient, subject, body, path))


def contact_notice(conn, row, actor, subject, event=None, section=""):
    recipient = row["reviewer"] if actor["id"] == row["owner"] else row["owner"]
    notice(conn, recipient, subject, "/recruitment?contact=" + row["id"] + section,
           f"{row['id']}:{event}" if event else None, actor["name"] + " · " + row["filename"])


def contact_progress(row):
    if row["status"] != "accepted":
        return "invitation_" + row["status"]
    if row["booked"]:
        return "interview_confirmed"
    if row["interview_at"]:
        return "interview_invited"
    case = workflow.get_case(row["case_id"]) if row["case_id"] else None
    if not case:
        return "preparing_questions"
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


@router.get("/contacts/{ident}/company")
def contact_company(ident: str, response: Response, user=User):
    role_required(user, "candidate")
    response.headers["Cache-Control"] = "private, no-store"
    with db() as conn:
        contact = contact_for(conn, ident, user, "accepted")
        invitation = conn.execute("""SELECT contact_invitation_json FROM messages WHERE contact=?
                                   AND contact_invitation_json IS NOT NULL ORDER BY id DESC LIMIT 1""", (ident,)).fetchone()
        if invitation:
            snapshot = json.loads(invitation["contact_invitation_json"])
            return {**snapshot["company"], "positions": snapshot["positions"]}
        company = conn.execute("SELECT name, website, description FROM companies WHERE code=?", (contact["company"],)).fetchone()
        if company is None:
            return None
        return {**dict(company), "positions": company_positions(conn, contact["company"])}


def invitation_snapshot(conn, body, user):
    company = conn.execute("SELECT name, website, description FROM companies WHERE code=?",
                           (body.company_code,)).fetchone()
    if not company or (body.company_code != user["company"] and
                       not company_manager(conn, body.company_code, user["id"])):
        raise HTTPException(403, "Choose a company you belong to.")
    positions = company_positions(conn, body.company_code)
    indices = {position.index for position in body.positions}
    if len(indices) != len(body.positions):
        raise HTTPException(422, "Choose each position only once.")
    if any(position.index >= len(positions) or positions[position.index]["title"] != position.title
           for position in body.positions):
        raise HTTPException(409, "The hiring positions changed. Reopen the invitation and choose again.")
    description = body.company_description or company["description"]
    if not description:
        raise HTTPException(422, "Enter a short company description for the invitation.")
    return {"company": {**dict(company), "description": description},
            "positions": [position.model_dump(exclude={"index"}) for position in body.positions]}


@router.post("/packages/{ident}/invite")
def invite(ident: str, body: ContactInvitation | None = None, reinvite: bool = False, user=User):
    role_required(user,"reviewer")
    if reinvite and body is None:
        raise HTTPException(422, "Choose hiring positions for the new invitation.")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        get_package(conn,ident,user)
        added = not reinvite and conn.execute("INSERT OR IGNORE INTO contacts(id,reviewer,package) VALUES (?,?,?)",
                                               (uid(),user["id"],ident)).rowcount
        row=conn.execute("SELECT id FROM contacts WHERE reviewer=? AND package=?",(user["id"],ident)).fetchone()
        if row is None:
            raise HTTPException(404, "Contact not found.")
        contact=contact_for(conn,row["id"],user)
        retry = reinvite and contact["status"] == "declined"
        if (added or retry) and body:
            snapshot = invitation_snapshot(conn, body, user)
            if retry:
                conn.execute("UPDATE contacts SET status='pending' WHERE id=?", (contact["id"],))
            record_message(conn, contact["id"], user,
                           "I’m interested in your profile and think you could be a good fit for the following positions at our company.",
                           contact_invitation=snapshot)
        elif added:
            contact_notice(conn, contact, user, "Recruitment contact invitation", "invite")
        return dict(contact_for(conn, contact["id"], user))


@router.post("/contacts/{ident}/respond")
def respond(ident: str, accept: bool, message_id: int | None = None, user=User):
    role_required(user,"candidate")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        contact_for(conn,ident,user)
        latest = conn.execute("""SELECT id FROM messages WHERE contact=?
                              AND contact_invitation_json IS NOT NULL ORDER BY id DESC LIMIT 1""", (ident,)).fetchone()
        if message_id is not None and (latest is None or latest["id"] != message_id):
            raise HTTPException(409, "This invitation has already been answered.")
        if not conn.execute("""UPDATE contacts SET status=?,activity=CURRENT_TIMESTAMP
                               WHERE id=? AND status='pending'""",("accepted" if accept else "declined",ident)).rowcount:
            raise HTTPException(409,"This invitation has already been answered.")
        row=contact_for(conn,ident,user)
        event = f"response:{latest['id']}" if latest else "response"
        contact_notice(conn,row,user,"Contact invitation accepted" if accept else "Contact invitation declined",event)
        if accept:
            conn.execute("UPDATE packages SET analysis_status='queued' WHERE id=? AND analysis_status='idle' AND analysis IS NULL",(row["package"],))
            prepare_interview(conn,row)
        return dict(contact_for(conn,ident,user))


@router.get("/contacts/{ident}/messages")
def messages(ident: str,user=User):
    with db() as conn:
        contact_for(conn,ident,user,"accepted")
        return [dict(r) for r in conn.execute("""SELECT m.id,a.name,m.sender,m.body,m.created,m.evidence_quote FROM messages m
                    JOIN accounts a ON a.id=m.sender WHERE m.contact=? ORDER BY m.id""",(ident,))]


def record_message(conn, contact_id, user, text, *, evidence_quote=None, evidence_id=None, written_invitation=False,
                   contact_invitation=None):
    text = text.strip()
    if not text:
        raise HTTPException(422, "Enter a message.")
    contact=contact_for(conn,contact_id,user,"pending" if contact_invitation else "accepted")
    cursor = conn.execute("""INSERT INTO messages(contact,sender,body,evidence_quote,evidence_id,written_invitation,contact_invitation_json)
                            VALUES (?,?,?,?,?,?,?)""",
                          (contact_id, user["id"], text, evidence_quote, evidence_id, written_invitation,
                           json.dumps(contact_invitation, ensure_ascii=False) if contact_invitation else None))
    peer=contact["owner"] if user["id"]==contact["reviewer"] else contact["reviewer"]
    if not written_invitation:
        subject = "Recruitment contact invitation" if contact_invitation else "New message from " + user["name"]
        notice(conn,peer,subject,"/recruitment?conversation="+user["id"],
               f"message:{cursor.lastrowid}")
    conn.execute("UPDATE contacts SET activity=CURRENT_TIMESTAMP WHERE id=?", (contact_id,))
    return dict(conn.execute("SELECT id,sender,body,created,evidence_quote FROM messages WHERE id=?",
                             (cursor.lastrowid,)).fetchone())


@router.post("/contacts/{ident}/messages")
def send(ident: str, body: Text, user=User):
    with db() as conn:
        contact_for(conn, ident, user, "accepted")
        record_message(conn, ident, user, body.text)
    return {"ok": True}


def conversation_contacts(conn, user, person_id=None, *, accepted_only=False):
    """Find accepted contacts and visible recruitment invitations for this account."""
    return conn.execute("""
        SELECT c.id, c.status, c.activity, peer.id AS peer_id, peer.name AS peer_name
        FROM contacts c JOIN packages p ON p.id=c.package
        JOIN accounts peer ON peer.id=CASE WHEN c.reviewer=? THEN p.owner ELSE c.reviewer END
        WHERE (c.status='accepted' OR (NOT ? AND EXISTS (
            SELECT 1 FROM messages m WHERE m.contact=c.id AND m.contact_invitation_json IS NOT NULL
        ))) AND (c.reviewer=? OR p.owner=?)
          AND (? IS NULL OR peer.id=?)
        ORDER BY c.activity DESC, c.id
    """, (user["id"], accepted_only, user["id"], user["id"], person_id, person_id)).fetchall()


@router.get("/messages/conversations")
def conversation_list(user=User):
    with db() as conn:
        conversations = {}
        for contact in conversation_contacts(conn, user):
            peer_id = contact["peer_id"]
            conversation = conversations.setdefault(peer_id, {
                "id": peer_id, "name": contact["peer_name"], "last_message": None, "unread": 0, "can_send": False,
            })
            accepted = contact["status"] == "accepted"
            conversation["can_send"] |= accepted
            conversation["unread"] += conn.execute("""SELECT count(*) FROM messages WHERE contact=?
                AND (? OR contact_invitation_json IS NOT NULL)
                AND sender=? AND id>COALESCE((SELECT last_id FROM message_reads WHERE account=? AND peer=?),0)""",
                (contact["id"],accepted,peer_id,user["id"],peer_id)).fetchone()[0]
            latest = conn.execute("""
                SELECT id, sender, body, created FROM messages
                WHERE contact=? AND (? OR contact_invitation_json IS NOT NULL) ORDER BY id DESC LIMIT 1
            """, (contact["id"], accepted)).fetchone()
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
        rows = conn.execute("""
            SELECT m.id, m.sender, m.body, m.created, m.evidence_quote, e.state AS evidence_state,
                   e.url AS evidence_url,
                   CASE WHEN e.image IS NOT NULL THEN '/api/portal/packages/' || c.package || '/evidence/' || e.id || '/image'
                        END AS evidence_image,
                   CASE WHEN m.written_invitation THEN m.contact END AS written_contact,
                   m.contact_invitation_json, m.contact AS contact_id,
                   CASE WHEN m.contact_invitation_json IS NOT NULL AND EXISTS (
                       SELECT 1 FROM messages newer WHERE newer.contact=m.contact
                       AND newer.id>m.id AND newer.contact_invitation_json IS NOT NULL
                   ) THEN 'declined' ELSE c.status END AS contact_status
            FROM messages m JOIN contacts c ON c.id=m.contact JOIN packages p ON p.id=c.package
            LEFT JOIN evidence e ON e.package=c.package AND e.id=m.evidence_id
            WHERE (c.status='accepted' OR m.contact_invitation_json IS NOT NULL)
              AND ((c.reviewer=? AND p.owner=?) OR (c.reviewer=? AND p.owner=?))
            ORDER BY m.id
        """, (user["id"], person_id, person_id, user["id"]))
        result = []
        for row in rows:
            message = dict(row)
            snapshot = message.pop("contact_invitation_json")
            contact_id = message.pop("contact_id")
            contact_status = message.pop("contact_status")
            if snapshot:
                message["contact_invitation"] = {**json.loads(snapshot), "contact_id": contact_id, "status": contact_status}
            result.append(message)
        return result


@router.post("/messages/conversations/{person_id}/read")
def read_conversation(person_id: str, through: int, user=User):
    with db() as conn:
        if not conn.execute("""SELECT 1 FROM messages m JOIN contacts c ON c.id=m.contact
            JOIN packages p ON p.id=c.package WHERE m.id=? AND m.sender=?
            AND (c.status='accepted' OR m.contact_invitation_json IS NOT NULL)
            AND ((p.owner=? AND c.reviewer=?) OR (c.reviewer=? AND p.owner=?))""",
            (through,person_id,user["id"],person_id,user["id"],person_id)).fetchone():
            raise HTTPException(404,"Message not found in this conversation.")
        conn.execute("""INSERT INTO message_reads VALUES (?,?,?) ON CONFLICT(account,peer)
            DO UPDATE SET last_id=max(last_id,excluded.last_id)""",(user["id"],person_id,through))
    return {"ok":True}


@router.post("/messages/conversations/{person_id}")
def send_direct_message(person_id: str, body: Text, user=User):
    with db() as conn:
        contacts = conversation_contacts(conn, user, person_id, accepted_only=True)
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


def _profile_failure_detail(stage, exc):
    if stage == "reading":
        return "We could not read text from this PDF. Upload a PDF with selectable text, or ask the administrator to check OCR."
    if stage == "extraction":
        if isinstance(exc, APITimeoutError):
            return "The AI profile service timed out. Retry this analysis in a moment."
        if isinstance(exc, APIConnectionError):
            return "The server could not reach the AI profile service. Ask the administrator to check the model endpoint and network, then retry."
        if isinstance(exc, APIStatusError):
            if exc.status_code in (401, 403):
                return "The AI profile service denied access. Ask the administrator to check the API credentials, then retry."
            if exc.status_code == 402:
                return "The AI profile service has insufficient credit. Ask the administrator to check billing, then retry."
            if exc.status_code == 429:
                return "The AI profile service is rate-limiting requests. Wait a moment, then retry."
        return "Profile extraction failed. Retry this analysis; if it persists, ask the administrator to check the model configuration and logs."
    return "The server could not finish preparing this profile. Retry this analysis; if it persists, contact the administrator."


def analyze_package(package_id):
    from app.scorer import score_candidate

    with db() as conn:
        row=conn.execute("SELECT * FROM packages WHERE id=?",(package_id,)).fetchone()
    stage="preparation"
    try:
        if row["source"]:
            result=json.loads(row["source"])
        else:
            stage="reading"
            doc=parse_document(ROOT/"pdf"/(package_id+".pdf"))
            if not doc.full_text().strip():
                raise ValueError("The resume contains no readable text.")
            warnings=list(doc.warnings)
            stage="extraction"
            profile,_=extract_profile([doc])
            stage="preparation"
            try:
                profile=verify_profile(profile,verify_web=True)
                warnings.extend(collect_retryable_verification_warnings(profile))
            except Exception as exc:
                profile=mark_verification_incomplete(profile,error=exc)
                warnings.append(warning("verification_incomplete","verification","External verification was interrupted; affected claims remain unverified.",retryable=True))
            candidate=profile["candidate"]
            score=score_candidate(candidate)
            if score is None:
                warnings.append(warning("scoring_unavailable","scoring","AI scoring was unavailable for this version.",retryable=True))
            result={"profile":profile,"assessment":score,"score":score["overall"] if score else None,
                    "mode":"AI-assisted analysis","warnings":[item.as_dict() for item in warnings]}
        images=extract_cv_images([ROOT/"pdf"/(package_id+".pdf")],ROOT/"cv-images"/package_id)
        result["cv_images"]=[{**img.as_dict(),"url":f"/api/portal/packages/{package_id}/cv-images/{img.filename}"} for img in images]
        with db() as conn:
            result.pop("claims",None)
            conn.execute("UPDATE packages SET analysis=?,analysis_status='ready',analysis_error=NULL WHERE id=?",
                         (json.dumps(result,ensure_ascii=False),package_id))
    except Exception as exc:
        # Provider error bodies can contain the original input or credential fragments.
        logging.getLogger(__name__).error("Profile %s failed during %s: %s (HTTP %s)",
                                          package_id,stage,type(exc).__name__,getattr(exc,"status_code",None))
        with db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed',analysis_error=? WHERE id=?",
                         (_profile_failure_detail(stage,exc),package_id))


@router.post("/contacts/{ident}/analyze")
def analyze(ident: str,tasks: BackgroundTasks,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        row=contact_for(conn,ident,user,"accepted")
        return enqueue_analysis(conn,row["package"])


@router.get("/contacts/{ident}/profile")
def profile(ident: str,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        contact=contact_for(conn,ident,user,"accepted")
        row=get_package(conn,contact["package"],user)
        peers=conn.execute("""SELECT r.name,c.status,c.activity,c.case_id
                              FROM contacts c JOIN accounts r ON r.id=c.reviewer
                              JOIN packages p ON p.id=c.package
                              WHERE c.package=? AND r.company=? AND r.company<>'' AND r.id!=?""",
                           (row["id"],user["company"],user["id"])).fetchall()
        own=conn.execute("SELECT rating FROM ratings WHERE contact=?",(ident,)).fetchone()
    colleagues=[]
    for peer in peers:
        case=workflow.get_case(peer["case_id"]) if peer["case_id"] else None
        colleagues.append({"name":peer["name"],"status":peer["status"],"activity":peer["activity"],
                           "progress":case["status"] if case else None})
    return {"status":row["analysis_status"],"error":row["analysis_error"],
            "result":json.loads(row["analysis"]) if row["analysis"] else None,"colleagues":colleagues,"rating":own["rating"] if own else None}


def accepted_analysis(ident, user):
    role_required(user, "reviewer")
    with db() as conn:
        contact = contact_for(conn, ident, user, "accepted")
        return get_package(conn, contact["package"], user)


@router.get("/packages/{ident}/cv-images/{filename}")
def profile_image(ident:str,filename:str,user=User):
    import re
    with db() as conn:
        row=get_package(conn,ident,user)
    if not re.fullmatch(r"cv_img_\d{3}\.(?:jpeg|png)",filename) or not row["analysis"]:
        raise HTTPException(404,"Image not found.")
    path=ROOT/"cv-images"/ident/filename
    if not path.is_file():
        raise HTTPException(404,"Image not found.")
    return FileResponse(path,headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"})


@router.get("/contacts/{ident}/avatar-style")
def avatar_style(ident: str, user=User):
    package = accepted_analysis(ident, user)
    with db() as conn:
        variant = candidate_avatar_variant(conn, package["owner"])
    return {"variant": variant}


@router.get("/contacts/{ident}/career-model")
def career_model(ident: str, preview: bool = False, user=User):
    role_required(user, "reviewer")
    with db() as conn:
        contact = contact_for(conn, ident, user, "accepted")
        package = get_package(conn, contact["package"], user)
        model_id = assign_avatar_model(conn, contact["owner"])
        personal = None if preview else conn.execute(
            "SELECT axes_json,introduction FROM candidate_personal_profiles WHERE account_id=?",
            (contact["owner"],)).fetchone()

    candidate = {"id": contact["owner"], "name": contact["candidate_name"], "avatarModelId": model_id}
    if preview:
        return {"candidate": candidate}

    sample = sample_model(contact["candidate_name"], package)
    result = json.loads(package["analysis"]) if package["analysis"] else None
    analyzed = profile_candidate(result["profile"]["candidate"]) if result else None
    subtitle = sample["subtitle"] if sample else (analyzed or {}).get("basic_info", {}).get("position")
    return {
        "candidate": candidate,
        "personalProfile": {"axes": json.loads(personal["axes_json"]), "introduction": personal["introduction"]}
        if personal else None,
        "resume": {
            "id": package["id"],
            "analysisStatus": package["analysis_status"],
            "subtitle": subtitle,
            "displayCards": display_cards(analyzed, sample),
            "sourcePDF": f"/api/portal/packages/{package['id']}/pdf",
            "isSample": sample is not None,
        },
    }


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
    return snapshot(row)


def snapshot(row):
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
        "status": "completed", "schema_version": profile.get("schema_version"), "assessment": assessment,
        "candidate": profile_candidate(profile["candidate"]), "warnings":result.get("warnings",[]),
        "cv_images":result.get("cv_images",[]),
    }


@router.post("/contacts/{ident}/analysis/questions")
def ask_about_analysis(ident: str, body: Text, user=User):
    row = accepted_analysis(ident, user)
    return analysis_question(row,body)


def analysis_question(row,body):
    from app.qa import answer_question
    if not row["analysis"]:
        raise HTTPException(409, "Analyze this résumé before asking questions.")
    if not body.text.strip():
        raise HTTPException(422, "Enter a question.")
    try:
        return answer_question(json.loads(row["analysis"])["profile"], body.text)
    except ValueError as exc:
        raise HTTPException(502, str(exc)) from exc


def enqueue_analysis(conn, ident):
    changed = conn.execute("""UPDATE packages SET analysis_status='queued',analysis_error=NULL WHERE id=?
                  AND analysis IS NULL AND analysis_status IN ('idle','failed')""", (ident,)).rowcount
    return {"queued": bool(changed)}


@router.get("/packages/{ident}/analysis")
def package_snapshot(ident: str, response: Response, user=User):
    response.headers["Cache-Control"] = "private, no-store"
    with db() as conn:
        return snapshot(get_package(conn, ident, user))


@router.post("/packages/{ident}/analyze")
def retry_package(ident: str, user=User):
    with db() as conn:
        get_package(conn, ident, user)
        return enqueue_analysis(conn, ident)


@router.post("/packages/{ident}/analysis/questions")
def ask_package(ident: str, body: Text, user=User):
    with db() as conn:
        row = get_package(conn, ident, user)
    return analysis_question(row, body)


NOTE_GROUPS = {"verify": ("basic_info", "to_verify"), "education": ("education_employment","education"),
               "employment": ("education_employment","employment"), "awards": ("awards_funding","awards"),
               "funding": ("awards_funding","funding"), "publications": ("publications_impact","publications"),
               "services": ("academic_service","services"), "dimensions": ("overall_evaluation","dimensions")}


@router.get("/packages/{ident}/notes")
def package_notes(ident: str, response: Response, user=User):
    response.headers["Cache-Control"] = "private, no-store"
    with db() as conn:
        get_package(conn, ident, user)
        return [dict(r) for r in conn.execute("""SELECT id,target,body,url,media,created FROM profile_notes
              WHERE package=? ORDER BY rowid""", (ident,))]


@router.post("/packages/{ident}/notes", status_code=201)
def publish_note(ident: str, target: str=Form("profile", max_length=80), body: str=Form(..., max_length=5000),
                 url: str=Form("", max_length=2048), attachment: UploadFile|None=File(None), user=User):
    role_required(user, "candidate")
    with db() as conn:
        row = get_package(conn, ident, user)
    candidate = snapshot(row).get("candidate") or {}
    valid = {"profile", "basic", "evaluation"} if candidate else {"profile"}
    for key,(section,items) in NOTE_GROUPS.items():
        valid.update(f"{key}-{i}" for i,_ in enumerate(candidate.get(section,{}).get(items,[])))
    if target not in valid or not body.strip():
        raise HTTPException(422,"Choose a profile item and enter your explanation.")
    if url:
        try:
            parts = urlsplit(url)
            if parts.scheme not in {"http","https"} or not parts.hostname or parts.username or any(c.isspace() for c in url):
                raise ValueError
        except ValueError as exc:
            raise HTTPException(422,"Enter a valid HTTP or HTTPS link.") from exc
    data = media = None
    if attachment:
        data = attachment.file.read(8_000_001)
        if len(data)>8_000_000:
            raise HTTPException(413,"Attachments must be at most 8 MB.")
        try:
            if data.startswith(b"%PDF-") and len(PdfReader(BytesIO(data)).pages)>0:
                media="application/pdf"
            else:
                with Image.open(BytesIO(data)) as im:
                    media={"PNG":"image/png","JPEG":"image/jpeg","WEBP":"image/webp"}[im.format]
                    if im.width*im.height>24_000_000:
                        raise ValueError
                    im.verify()
        except Exception as exc:
            raise HTTPException(422,"Choose a readable PDF, PNG, JPEG or WebP.") from exc
    note_id = uid()
    with db() as conn:
        conn.execute("""INSERT INTO profile_notes(id,package,target,body,url,media,attachment)
                     VALUES (?,?,?,?,?,?,?)""",(note_id,ident,target,body.strip(),url,media,data))
        for peer in conn.execute("SELECT DISTINCT reviewer FROM contacts WHERE package=? AND status IN ('accepted','pending')",(ident,)):
            notice(conn,peer[0],"Candidate explanation: "+row["filename"],f"/profiles/{ident}?note={note_id}",
                   "explain:"+note_id,user["name"])
    return {"id":note_id}


@router.get("/packages/{ident}/notes/{note_id}/attachment")
def note_attachment(ident: str, note_id: str, user=User):
    with db() as conn:
        get_package(conn,ident,user)
        row=conn.execute("SELECT media,attachment FROM profile_notes WHERE id=? AND package=?",(note_id,ident)).fetchone()
    if not row or not row["media"]:
        raise HTTPException(404,"Attachment not found.")
    return Response(row["attachment"],media_type=row["media"],headers={"Cache-Control":"private, no-store",
                    "X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'"})


def evidence_allowed(conn,package,user):
    if user["role"] not in {"candidate", "reviewer"}:
        raise HTTPException(403, "Recruitment evidence is available only to recruitment participants.")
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


def evidence_upload(url, image, unavailable):
    if sum((bool(url), bool(image), unavailable)) != 1:
        raise HTTPException(422, "Choose one evidence option.")
    if url:
        try:
            parsed = urlsplit(url)
            valid = len(url) <= 2048 and parsed.scheme in {"https", "http"} and parsed.hostname
        except ValueError:
            valid = False
        if not valid:
            raise HTTPException(422, "Enter a valid HTTP or HTTPS link.")
    if image is None:
        return None
    data = image.file.read(8_000_001)
    if len(data) > 8_000_000:
        raise HTTPException(413, "The image exceeds 8 MB.")
    try:
        with Image.open(BytesIO(data)) as img:
            if img.format not in {"PNG", "JPEG", "WEBP"} or img.width * img.height > 16_000_000:
                raise ValueError
            img.verify()
    except (ValueError, UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "Upload a readable PNG, JPEG, or WebP image.") from exc
    return data


def save_evidence(conn, package, ident, state, url, data):
    name = uid() if data else None
    if name:
        folder = ROOT / "images"
        folder.mkdir(exist_ok=True)
        (folder / name).write_bytes(data)
    conn.execute("UPDATE evidence SET state=?,url=?,image=? WHERE package=? AND id=?",
                 (state, url or None, name, package, ident))


def add_evidence(package: str, ident: str, url: str=Form(""), unavailable: bool=Form(False),
                 image: UploadFile | None=File(None), user=User):
    role_required(user, "candidate")
    url = url.strip()
    data = evidence_upload(url, image, unavailable)
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        get_package(conn, package, user)
        item = conn.execute("SELECT state FROM evidence WHERE package=? AND id=?", (package, ident)).fetchone()
        if item is None or item["state"] not in {"pending", "resubmit", "submitted"}:
            raise HTTPException(409, "This item is closed.")
        save_evidence(conn, package, ident, "unverifiable" if unavailable else "submitted", url, data)
    return {"ok": True}


@router.post("/messages/evidence/{message_id}/respond")
def respond_to_evidence(message_id: int, url: str=Form(""), unavailable: bool=Form(False),
                        image: UploadFile | None=File(None), user=User):
    role_required(user, "candidate")
    url = url.strip()
    data = evidence_upload(url, image, unavailable)
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        request = conn.execute("""SELECT m.contact, m.evidence_id, m.evidence_quote, c.package, e.state
            FROM messages m JOIN contacts c ON c.id=m.contact
            JOIN packages p ON p.id=c.package
            JOIN evidence e ON e.package=c.package AND e.id=m.evidence_id
            WHERE m.id=? AND c.status='accepted' AND p.owner=? AND m.sender=c.reviewer""",
            (message_id, user["id"])).fetchone()
        if request is None:
            raise HTTPException(404, "Evidence request not found.")
        if request["state"] not in {"pending", "resubmit"}:
            raise HTTPException(409, "This request has already been answered.")
        state = "unverifiable" if unavailable else "submitted"
        save_evidence(conn, request["package"], request["evidence_id"], state, url, data)
        if unavailable:
            reply = "I’m sorry, I’m unable to provide supporting evidence for this item."
        else:
            reply = "I’ve submitted supporting evidence for this item. It’s ready for your review."
        message = record_message(conn, request["contact"], user, reply, evidence_quote=request["evidence_quote"])
        return {"state": state, "message": message}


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


def review_evidence(package: str,ident: str,verified: bool,user=User):
    role_required(user,"reviewer")
    with db() as conn:
        evidence_allowed(conn,package,user)
        if not conn.execute("UPDATE evidence SET state=? WHERE package=? AND id=? AND state='submitted'",
                            ("verified" if verified else "resubmit",package,ident)).rowcount:
            raise HTTPException(409,"This item has no pending submission.")
    return {"ok":True}


def prepare_interview(conn,row):
    from app.interview_questions import _normalize_questions, collect_claim_candidates

    if row["case_id"] or row["status"]!="accepted":
        return
    pkg=conn.execute("SELECT analysis,analysis_status FROM packages WHERE id=?",(row["package"],)).fetchone()
    if not pkg["analysis"] and pkg["analysis_status"]!="failed":
        return
    profile=json.loads(pkg["analysis"])["profile"] if pkg["analysis"] else {"candidate":{}}
    claims=collect_claim_candidates(profile,"")
    basic=profile.get("candidate",{}).get("basic_info",{})
    if not any(basic.get(k) for k in ("position","institution","research_interests","evidence")):
        claims=[c for c in claims if c.get("profile_path")!="candidate.basic_info"]
    if not pkg["analysis"]:
        claims=[]
    if claims:
        questions,warnings=_normalize_questions({},claims,5)
    else:
        prompts=["Describe a project, your own contribution and its outcome.",
                 "What was one difficult decision and how did you evaluate alternatives?",
                 "What would you do differently if you repeated the work?"]
        questions=[dict(question_id=f"q{i}",order=i,text=text,competency="other",objective="",
                        why_it_matters="",answer_seconds=90,source_claims=[]) for i,text in enumerate(prompts,1)]
        warnings=[]
    qs=interview_service.STORE.create_question_set(profile_id=row["package"],profile_snapshot=profile,
        language="en",role_context=None,candidate_name=row["candidate_name"],questions=questions,
        document_markdown="",generation={"source":"profile-grounded templates" if claims else "general questions"},warnings=warnings)
    case=workflow.STORE.create_case(profile_id=row["package"],role_context=None,
        candidate_name=row["candidate_name"],required_reviewers=1,reviewer_emails=[row["reviewer_email"]],
        review_summary=None,profile_snapshot=profile,status="question_review")
    cid=case["case_id"]
    workflow.STORE.update_case(cid,question_set_id=qs["question_set_id"])
    workflow.STORE.add_question_version(case_id=cid,version=1,question_set_id=qs["question_set_id"],feedback_json=[])
    conn.execute("UPDATE contacts SET case_id=?,activity=CURRENT_TIMESTAMP WHERE id=?",(cid,row["id"]))


def linked_case(ident,user):
    with db() as conn:
        row=contact_for(conn,ident,user,"accepted")
    if not row["case_id"]:
        raise HTTPException(404,"Recruitment has not started.")
    return row


def stored_interview_time(value):
    scheduled=datetime.fromisoformat(value)
    if scheduled.tzinfo is None:
        scheduled=scheduled.replace(tzinfo=timezone(timedelta(hours=8)))
    return scheduled.astimezone(timezone.utc)


class EvidenceReviewRequest(BaseModel):
    focuses: list[str] = Field(min_length=3, max_length=5)
    rate_importance: bool = False

    @field_validator("focuses")
    @classmethod
    def validate_focuses(cls, values):
        if len(set(values)) != len(values) or not set(values) <= evidence_review.FOCUS.keys():
            raise ValueError("Choose three to five different competencies.")
        return values


def reviewed_claims(conn, row, focuses):
    profile, supporting = evidence_review_inputs(conn, row)
    checked = [item["label"] for item in supporting]
    result = evidence_review.build_review(profile, focuses, [], [], checked, use_ai=False)
    for item in result["items"] + result["alternatives"]:
        item["id"] = token_hash("source-gap:" + evidence_review.key(item["claim"]))
    return result


def existing_evidence_request(conn, row, item):
    search_note = next((ref["excerpt"] for ref in item["sources"]
                        if ref["evidence_status"] == "not_found_public"), None)
    return conn.execute("""SELECT e.id,e.state,EXISTS(
                               SELECT 1 FROM messages m WHERE m.contact=? AND m.evidence_id=e.id
                           ) AS requested
                           FROM evidence e WHERE e.package=? AND (e.id=? OR e.label=?)
                           ORDER BY (e.id=?) DESC LIMIT 1""",
                        (row["id"], row["package"], item["id"], search_note, item["id"])).fetchone()


@router.post("/contacts/{ident}/recruitment/evidence-review")
def recruitment_evidence_review(ident: str, body: EvidenceReviewRequest, user=User):
    role_required(user, "reviewer")
    row = linked_case(ident, user)
    with db() as conn:
        result = reviewed_claims(conn, row, body.focuses)
        items = result["items"] + result["alternatives"]
        for item in items:
            item.pop("question")
            existing = existing_evidence_request(conn, row, item)
            item["request_state"] = existing["state"] if existing and (
                existing["requested"] or existing["state"] not in {"pending", "resubmit"}
            ) else None
        conn.execute("""INSERT INTO evidence_review_focus(contact,focuses_json) VALUES (?,?)
                        ON CONFLICT(contact) DO UPDATE SET focuses_json=excluded.focuses_json""",
                     (ident, json.dumps(body.focuses)))
        positions = company_positions(conn, row["company"]) if body.rate_importance and row["company"] else []
    if body.rate_importance and items:
        role = workflow.get_case(row["case_id"]).get("role_context") or ""
        if not role and len(positions) == 1:
            role = f'{positions[0]["title"]}. {positions[0]["description"]}'
        try:
            items = evidence_review.rate_gap_importance(items, body.focuses, role)
        except (OpenAIError, ValueError):
            raise HTTPException(503, "DeepSeek could not complete the importance ratings. Try again.") from None
    return {"items": items[:evidence_review.LIMIT], "alternatives": items[evidence_review.LIMIT:]}


@router.post("/contacts/{ident}/recruitment/evidence-review/{gap_id}/request")
def request_review_evidence(ident: str, gap_id: str, user=User):
    role_required(user, "reviewer")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = contact_for(conn, ident, user, "accepted")
        if not row["case_id"]:
            raise HTTPException(404, "Recruitment has not started.")
        focus = conn.execute("SELECT focuses_json FROM evidence_review_focus WHERE contact=?", (ident,)).fetchone()
        if not focus:
            raise HTTPException(409, "Refresh the evidence review before requesting proof.")
        result = reviewed_claims(conn, row, json.loads(focus["focuses_json"]))
        item = next((item for item in result["items"] + result["alternatives"] if item["id"] == gap_id), None)
        if item is None:
            raise HTTPException(409, "This claim no longer needs a request. Refresh the evidence review.")
        existing = existing_evidence_request(conn, row, item)
        if existing:
            if existing["state"] not in {"pending", "resubmit"}:
                raise HTTPException(409, "The candidate has already responded to this item.")
            if existing["requested"]:
                return {"recipientId": row["owner"], "state": existing["state"]}
            evidence_id = existing["id"]
        else:
            evidence_id = item["id"]
            conn.execute("INSERT INTO evidence(package,id,label) VALUES (?,?,?)",
                         (row["package"], evidence_id, item["claim"]))
        record_message(conn, ident, user,
                       "Could you please share a link or a screenshot that supports this item? Thank you.",
                       evidence_quote=item["claim"], evidence_id=evidence_id)
        return {"recipientId": row["owner"], "state": existing["state"] if existing else "pending"}


def evidence_review_inputs(conn, row):
    analysis = conn.execute("SELECT analysis FROM packages WHERE id=?", (row["package"],)).fetchone()[0]
    supporting = conn.execute("""SELECT label,state FROM evidence WHERE package=?
                                 AND (state='verified' OR (state='submitted' AND (url IS NOT NULL OR image IS NOT NULL)))
                                 ORDER BY state DESC""", (row["package"],)).fetchall()
    profile = json.loads(analysis)["profile"] if analysis else workflow.profile_snapshot_for_case(row["case_id"])
    return profile, supporting


@router.post("/contacts/{ident}/recruitment/follow-ups")
def recruitment_follow_ups(ident: str,user=User):
    role_required(user, "reviewer")
    row = linked_case(ident, user)
    cid = row["case_id"]
    case = workflow.get_case(cid)
    if case["status"] not in {"pre_interview", "scheduling", "scheduled"}:
        raise HTTPException(409, "Wait for the candidate’s written answers before requesting follow-ups.")
    written = preinterview.details(cid)
    if not written.get("report"):
        raise HTTPException(409, "Wait for the candidate’s written answers before requesting follow-ups.")
    with db() as conn:
        profile, supporting = evidence_review_inputs(conn, row)
        saved = conn.execute("SELECT focuses_json FROM evidence_review_focus WHERE contact=?", (ident,)).fetchone()
    focuses = json.loads(saved["focuses_json"]) if saved else evidence_review.DEFAULT_FOCUSES
    materials = [{"type": "candidate evidence", "state": item["state"], "claim": item["label"][:250]}
                 for item in supporting[:10]]
    answers = written["report"]["answers"]
    materials += [{"type": "written answer", "question": q["text"][:160], "answer": answers[q["question_id"]][:450]}
                  for q in written["questions"][:8] if q["question_id"] in answers]
    for session in seminar_store.list_sessions(row["package"]):
        if session.get("contact_id") != ident or session.get("reviewer_id") != user["id"]:
            continue
        cues = session.get("full_transcript") or session.get("transcript") or []
        if cues:
            excerpt = " ".join(cue.get("text", "") for cue in cues if isinstance(cue, dict))
            materials.append({"type": "partial seminar transcript", "text": excerpt[:1400]})
            break
    result = evidence_review.build_review(profile, focuses, materials, [q["text"] for q in written["questions"]],
                                          [item["label"] for item in supporting],
                                          use_ai=os.getenv("WORKFLOW_REPORT_MODE") != "offline")
    return {"mode": result["mode"], "questions": [
        {"id": item["id"], "claim": item["claim"], "question": item["question"]} for item in result["items"]
    ]}


@router.get("/contacts/{ident}/recruitment")
def recruitment(ident: str,user=User):
    row=linked_case(ident,user)
    cid=row["case_id"]
    stage=workflow.get_case(cid)["status"]
    result={"stage":stage,"interview_at":stored_interview_time(row["interview_at"]).isoformat() if row["interview_at"] else None,
            "location":row["location"],"booked":bool(row["booked"])}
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
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=contact_for(conn,ident,user,"accepted")
        result=preinterview.finalize(row["case_id"])
        record_message(conn, ident, user,
                       "Please answer the written interview questions so I can review your responses before scheduling an interview.",
                       written_invitation=True)
        contact_notice(conn,row,user,"Written questions are ready","written","#interview")
        return result


@router.post("/contacts/{ident}/recruitment/answers")
def submit_answers(ident: str,body: preinterview.Submission,user=User):
    role_required(user,"candidate")
    preinterview.submit(linked_case(ident,user)["case_id"],body)
    with db() as conn:
        contact_notice(conn,contact_for(conn,ident,user),user,"Written answers submitted","answers","#interview")
    return {"submitted":True}


@router.post("/contacts/{ident}/recruitment/interview")
def interview(ident: str,body: InterviewInvite,user=User):
    role_required(user,"reviewer")
    row=linked_case(ident,user)
    cid=row["case_id"]
    if not body.location.strip() or body.time.tzinfo is None or body.time<=datetime.now(timezone.utc):
        raise HTTPException(422,"Enter a future interview time (UTC+8) and a location.")
    stamp=body.time.astimezone(timezone.utc).isoformat()
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=contact_for(conn,ident,user,"accepted")
        stage=workflow.get_case(cid)["status"]
        if stage=="pre_interview":
            preinterview.approve(cid)
        elif stage!="scheduling":
            raise HTTPException(409,"The case is not awaiting an interview invitation.")
        if row["interview_at"]==stamp and row["location"]==body.location.strip():
            return {"ok":True}
        if not conn.execute("""UPDATE contacts SET interview_at=?,location=?,activity=CURRENT_TIMESTAMP
                               WHERE id=? AND booked=0""",
                            (stamp,body.location.strip(),ident)).rowcount:
            raise HTTPException(409,"This interview has already been accepted.")
        contact_notice(conn,row,user,"Interview invitation updated" if row["interview_at"] else "In-person interview invitation",section="#interview")
    return {"ok":True}


@router.post("/contacts/{ident}/recruitment/confirm")
def confirm(ident: str,user=User):
    role_required(user,"candidate")
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=contact_for(conn,ident,user,"accepted")
        if row["booked"]:
            return {"ok":True}
        if not row["interview_at"]:
            raise HTTPException(409,"There is no interview invitation to accept.")
        scheduled=stored_interview_time(row["interview_at"])
        if scheduled<=datetime.now(timezone.utc):
            raise HTTPException(410,"This interview invitation has expired. Ask your reviewer for a new time.")
        case=workflow.get_case(row["case_id"])
        if case["status"]=="scheduling":
            workflow.advance_case(row["case_id"],"scheduled",actor=user["email"],reason="interview_accepted")
        elif case["status"]!="scheduled":
            raise HTTPException(409,"The case is not ready for scheduling.")
        conn.execute("UPDATE contacts SET booked=1,activity=CURRENT_TIMESTAMP WHERE id=?",(ident,))
        contact_notice(conn,row,user,"Interview confirmed","confirmed","#interview")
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


@router.post("/contacts/{ident}/recruitment/questions")
def add_recruitment_question(ident: str, body: Text, user=User):
    role_required(user, "reviewer")
    cid = linked_case(ident, user)["case_id"]
    text = body.text.strip()
    if not text or len(text) > 1200:
        raise HTTPException(422, "Enter a question with 1 to 1,200 characters.")
    with preinterview.transaction() as conn:
        case = preinterview.case_at(conn, cid, "question_review")
        existing = workflow.get_current_question_set(cid)["questions"]
        if any(evidence_review.key(question["text"]) == evidence_review.key(text) for question in existing):
            return {"ok": True}
        try:
            interview_service.add_question(case["question_set_id"], {"text": text})
        except interview_service.InterviewWorkflowError as exc:
            raise HTTPException(409, exc.detail) from exc
    return {"ok": True}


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
