import io
import json
import os
import smtplib
import socketserver
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesParser
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app import auto_coordination, coordination, faculty, manager_api, notifications, portal_api, portal_store, portal_worker, seminar_api, seminar_store
from app.interview_store import InterviewStore
from app.workflow_store import WorkflowStore
from app.llm import LlmResult
from app.parser import ParsedDocument, PageText
from app.resilience import warning

P = "/api/portal"
M = P + "/manager"
SMTP_CLIENT = smtplib.SMTP


class CoordinationTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(portal_store, "ROOT", root))
        self.enterContext(patch.object(portal_api, "ROOT", root))
        self.enterContext(patch.object(portal_api.workflow,"STORE",WorkflowStore(root/"workflow")))
        self.enterContext(patch.object(portal_api.interview_service,"STORE",InterviewStore(root/"interview")))
        self.enterContext(patch.dict(os.environ, {"SEMINAR_DATA_DIR": str(root/"seminars"),
                                                  "WORKFLOW_REPORT_MODE":"offline",
                                                  "PORTAL_FRONTEND_BASE_URL":"https://portal.example.test"}))
        portal_store.initialize()
        self.app = FastAPI()
        self.app.include_router(portal_api.router)
        self.app.include_router(manager_api.router)
        self.app.include_router(seminar_api.create_seminar_router())
        self.m, self.mid = self.register("manager", "Manager")
        self.c, self.cid = self.register("candidate", "Candidate")
        self.r, self.rid = self.register("reviewer", "Reviewer")
        self.smtp = self.enterContext(patch.object(notifications.smtplib,"SMTP")).return_value
        self.start = (coordination.clock() // 1800 + 48) * 1800

    def register(self, role, name):
        client = self.enterContext(TestClient(self.app))
        form = dict(role=role,name=name,email=name.lower()+"@example.test",password="example-password")
        files = None
        if role=="candidate":
            form.update(phone="123",degree="MSc",school="Demo",stage="Studying")
            pdf = io.BytesIO()
            writer = PdfWriter()
            writer.add_blank_page(width=72,height=72)
            writer.write(pdf)
            files = {"cv":("cv.pdf",pdf.getvalue(),"application/pdf")}
        response = client.post(P+"/register",data=form,files=files)
        response.raise_for_status()
        return client, response.json()["id"]

    def test_resume_reader_scope(self):
        package = self.c.get(P+"/workspace").json()["packages"][0]["id"]
        url = f"{P}/packages/{package}/pages/"
        other, _ = self.register("candidate", "OtherReader")
        with patch.object(portal_api,"resume_cover",return_value=b"preview") as render:
            self.assertEqual(other.get(url+"1").status_code, 404)
            self.assertEqual(self.c.get(url+"2").status_code, 404)
            render.assert_not_called()
            for client in (self.c,self.r):
                page = client.get(url+"1")
                self.assertEqual(page.headers["X-Page-Count"],"1")
                self.assertEqual(page.content,b"preview")
                self.assertIn("no-store",page.headers["Cache-Control"])

    def configure(self):
        response = self.m.put(M+"/email",json={"smtp_host":"smtp.example.test","smtp_port":587,
                              "username":"manager@example.test","password":"app-secret","tls":True})
        response.raise_for_status()
        self.assertNotIn("app-secret", response.text)

    def test_mark_all_notifications_read_is_account_scoped(self):
        with portal_store.db() as conn:
            for recipient in (self.cid, self.rid):
                for subject in ("Invitation", "New message"):
                    portal_api.notice(conn, recipient, subject, "/recruitment")

        path = P + "/notifications"
        unread = self.c.get(path).json()
        self.assertEqual([notice["seen"] for notice in unread], [0, 0])
        for _ in range(2):
            self.c.post(path + "/read-all").raise_for_status()
        self.assertEqual(self.c.get(path).json(), [{**notice, "seen": 1} for notice in unread])
        self.assertEqual([notice["seen"] for notice in self.r.get(path).json()], [0, 0])

    def new_round(self, **config):
        response = self.m.post(M+"/rounds",json={"name":"Seminar","window_start":self.start,
            "window_end":self.start+14400,**config})
        response.raise_for_status()
        return [r for r in self.m.get(M+"/requests").json() if r["round_id"]==response.json()["id"]]

    def approve(self, rows):
        body = {"ids":[r["id"] for r in rows]}
        self.m.post(M+"/matches/approve",json=body).raise_for_status()
        self.m.post(M+"/invitations/approve",json=body).raise_for_status()

    def vote(self, client, ident, slots=None):
        return client.post(f"{P}/requests/{ident}",json={"decision":"decline" if slots is None else "accept",
                                                         "slots":slots or []})

    def submit_video(self, client, root):
        import av
        from PIL import Image
        raw=io.BytesIO()
        with av.open(raw,"w",format="mp4") as movie:
            stream=movie.add_stream("mpeg4",rate=2)
            stream.width,stream.height,stream.pix_fmt=64,48,"yuv420p"
            for _ in range(8):
                for packet in stream.encode(av.VideoFrame.from_image(Image.new("RGB",(64,48),"white"))):
                    movie.mux(packet)
            for packet in stream.encode():
                movie.mux(packet)
        data=raw.getvalue()
        path=root+"/videos/speaker"
        ident=client.post(path+"/init",json={"filename":"talk.mp4","total_bytes":len(data)}).json()["upload_id"]
        path+="/uploads/"+ident
        client.put(path+"/chunks/0",content=data).raise_for_status()
        client.post(path+"/complete").raise_for_status()
        client.post(root+"/videos/submit",json={"include_screen":False}).raise_for_status()
        return data

    def scan_video(self,client,root):
        from app import seminar_service
        def vision(frames,folder,transcript):
            self.assertTrue(all((folder/f["filename"]).is_file() for f in frames))
            return {"observations":[{"dimension":"gesture_usage","observed_action":"Fixture action",
                "comment":"Fixture interpretation.","frame_ids":[f["id"] for f in frames]}]}
        with patch.dict(os.environ,{"SEMINAR_VISION_MODEL":"fixture","SEMINAR_VISION_API_KEY":"fixture"}), \
                patch.object(seminar_service,"analyze_window",side_effect=vision) as model:
            response=client.post(root+"/scan",json={"start_ms":0,"end_ms":4000,"audio_view":"none"})
            response.raise_for_status()
            deadline=time.monotonic()+10
            while time.monotonic()<deadline:
                record=client.get(root).json()
                if record["status"]!="analyzing":
                    break
                time.sleep(.04)
            self.assertEqual(record["status"],"completed_with_warnings",record.get("warnings"))
            model.assert_called_once()
            return record

    def test_complete_handoff_and_owner_isolation(self):
        self.m.post(P+"/logout")
        self.m.post(P+"/login",json={"role":"manager","email":"manager@example.test","password":"example-password"}).raise_for_status()
        self.configure()
        other, _ = self.register("manager","Other")
        self.assertFalse(other.get(M+"/email").json()["configured"])
        self.assertEqual(self.c.get(M+"/candidates").status_code,403)
        package = self.m.get(M+"/candidates").json()[0]["packages"][0]["id"]
        result = {"profile":{"candidate":{"basic_info":{"research_interests":["robotics"]}}}}
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET source=? WHERE id=?", (json.dumps(result),package))
        self.assertFalse(self.m.post(f"{M}/packages/{package}/analyze").json()["queued"])
        self.assertTrue(portal_worker.analyze_one())
        self.assertFalse(self.m.post(f"{M}/packages/{package}/analyze").json()["queued"])
        self.assertEqual(self.m.get(M+"/reviewers").json()[0]["id"],self.rid)
        q, = self.new_round()
        ident = q["id"]
        self.assertEqual(self.c.get(f"{P}/requests/{ident}").status_code,404)
        self.assertEqual(self.m.post(M+"/invitations/approve",json={"ids":[ident]}).status_code,409)
        self.assertEqual(other.post(M+"/matches/approve",json={"ids":[ident]}).status_code,404)
        self.approve([q])
        self.assertEqual(len(self.m.get(M+"/outbox").json()),2)
        self.smtp.login.assert_called_with("manager@example.test","app-secret")
        message = self.smtp.send_message.call_args.args[0]
        self.assertEqual(message["From"],"manager@example.test")
        self.assertIn("https://portal.example.test/requests/"+ident,message.get_content())
        notice, = self.c.get(P+"/notifications").json()
        self.assertEqual(notice["path"],"/requests/"+ident)
        self.assertEqual(self.r.post(f"{P}/notifications/{notice['id']}/read").status_code,404)
        self.c.post(f"{P}/notifications/{notice['id']}/read").raise_for_status()
        self.assertEqual(self.c.get(P+"/notifications").json()[0]["seen"],1)
        self.assertEqual(self.vote(self.c,ident,[self.start+1]).status_code,422)
        self.vote(self.c,ident,[self.start,self.start+1800]).raise_for_status()
        self.assertEqual(self.vote(self.c,ident,[]).status_code,409)
        self.assertEqual(self.vote(self.r,ident,[self.start,self.start+1800]).json()["status"],"responses_collected")
        self.assertEqual(self.m.get(M+"/requests").json()[0]["options"],[self.start])
        self.assertEqual(self.m.post(f"{M}/requests/{ident}/schedule",json={"start":self.start+1800}).status_code,409)
        for _ in range(2):
            self.m.post(f"{M}/requests/{ident}/schedule",json={"start":self.start}).raise_for_status()
        row, = self.m.get(M+"/results").json()
        self.assertEqual([row["candidate_response"],row["reviewer_response"]],["accept"]*2)
        sid = row["seminar_id"]
        p3, = self.c.get("/api/seminars").json()
        self.assertTrue(p3["accepted"])
        self.assertEqual(p3["id"],sid)
        self.assertEqual(self.r.get("/api/seminars").json(),[p3])
        self.assertEqual(len(self.c.get(P+"/notifications").json()),2)
        self.assertEqual([d["status"] for d in self.m.get(M+"/outbox").json()],["sent"]*4)
        self.assertEqual(other.get(f"{M}/results/{ident}/report").status_code,404)
        self.assertEqual(self.m.get(f"{M}/results/{ident}/report").json()["id"],sid)
        upload={"filename":"video.mp4","total_bytes":1000}
        root="/api/seminars/"+sid
        self.assertEqual(other.get(root+"/info").status_code,404)
        self.assertEqual(other.post(root+"/videos/speaker/init",json=upload).status_code,404)
        for client in (self.c,self.r):
            self.assertFalse(client.get(root+"/info").json()["can_operate"])
            self.assertEqual(client.post(root+"/videos/speaker/init",json=upload).status_code,403)
            for path in ("","/frames/private","/videos/speaker"):
                self.assertEqual(client.get(root+path).status_code,403)
            for path in ("/published","/published/videos/speaker"):
                self.assertEqual(client.get(root+path).status_code,404)
        data=self.submit_video(self.m,root)
        self.assertEqual(self.m.post(root+"/videos/speaker/init",json=upload).status_code,409)
        record = self.scan_video(self.m,root)
        self.assertEqual(record["profile_id"],package)
        self.assertEqual(self.m.post(root+"/publish").status_code,409)
        self.assertEqual(self.m.get(f"{M}/results/{ident}/report").json()["observations"],record["observations"])
        audit=root+"/observations/"+record["observations"][0]["id"]
        self.assertEqual(self.r.patch(audit,json={"review_status":"confirmed"}).status_code,403)
        for version,status in enumerate(("confirmed","uncertain"),1):
            self.m.patch(audit,json={"review_status":status}).raise_for_status()
            if version==2:
                self.assertEqual(self.c.get(root+"/published").json()["observations"][0]["review_status"],"confirmed")
            for _ in range(2):
                self.assertEqual(self.m.post(root+"/publish").json()["revision"],version)
                portal_store.initialize()
            for client in (self.c,self.r):
                report=client.get(root+"/published").json()
                self.assertTrue(report["partial_scan"])
                self.assertEqual(report["observations"][0]["review_status"],status)
                movie=client.get(root+"/published/videos/speaker")
                self.assertEqual(movie.content,data)
                self.assertIn("no-store",movie.headers["cache-control"])
                self.assertEqual(len(client.get(P+"/notifications").json()),2+version)
                self.assertEqual(client.post(root+"/publish").status_code,403)
            self.assertEqual(other.get(root+"/published/videos/speaker").status_code,404)
            self.assertTrue(portal_worker.send_one())
            self.assertTrue(portal_worker.send_one())
            self.assertFalse(portal_worker.send_one())
            self.assertEqual(len(self.m.get(M+"/outbox").json()),4+2*version)

    def test_optional_enrichment(self):
        pkg = self.c.get(P+"/packages").json()[0]["id"]
        contact = self.r.post(f"{P}/packages/{pkg}/invite").json()["id"]
        body = {"contact_id":contact,"title":"Project demo","enrichment":True}
        self.assertEqual(self.c.post("/api/seminars",json=body).status_code,409)
        self.c.post(f"{P}/contacts/{contact}/respond?accept=true").raise_for_status()
        for sender, recipient, answer in [(self.c,self.r,"false"),(self.r,self.c,"true")]:
            result = sender.post("/api/seminars",json=body).json()
            root = "/api/seminars/"+result["id"]
            self.assertFalse(result["accepted"])
            self.assertEqual(recipient.post("/api/seminars",json=body).json()["id"],result["id"])
            self.assertEqual(self.r.get(root+"/info").status_code,409)
            self.assertEqual(sender.post(root+"/respond?accept=true").status_code,403)
            recipient.post(root+"/respond?accept="+answer).raise_for_status()
            self.assertEqual(recipient.post(root+"/respond?accept=true").status_code,409)
        self.assertTrue(self.c.get(root+"/info").json()["accepted"])

    def test_reviewer_owned_offline_session(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        contact=self.r.post(f"{P}/packages/{pkg}/invite").json()["id"]
        body={"contact_id":contact,"title":"A presentation","nonce":"example-retry"}
        self.c.post(f"{P}/contacts/{contact}/respond?accept=true").raise_for_status()
        self.assertEqual(self.r.post("/api/seminars",json=body).status_code,409)
        with portal_store.db() as conn:
            conn.execute("UPDATE contacts SET booked=1 WHERE id=?",(contact,))
        sid=self.r.post("/api/seminars",json=body).json()["id"]
        self.assertEqual(self.r.post("/api/seminars",json=body).json()["id"],sid)
        root="/api/seminars/"+sid
        self.assertEqual(self.m.get(root+"/info").status_code,404)
        outsider,_=self.register("reviewer","Outside")
        self.assertEqual(outsider.get(root+"/info").status_code,404)
        self.assertFalse(self.c.get(root+"/info").json()["can_operate"])
        self.assertEqual(len(self.c.get("/api/seminars").json()),1)
        data=self.submit_video(self.r,root)
        record=self.scan_video(self.r,root)
        self.r.patch(root+"/observations/"+record["observations"][0]["id"],json={"review_status":"confirmed"}).raise_for_status()
        self.r.post(root+"/publish").raise_for_status()
        self.assertEqual(self.c.get(root+"/published/videos/speaker").content,data)
        notices=[n for n in self.c.get(P+"/notifications").json() if n["path"]=="/seminar?session="+sid]
        self.assertEqual(len(notices),2)
        self.assertFalse(portal_worker.send_one())
        self.assertEqual(self.m.get(M+"/outbox").json(),[])

    def test_end_round_stops_generation_and_closes_only_open_invitations(self):
        body=dict(candidates=[self.cid],reviewers=[self.rid],nonce="before-ranking")
        rid=self.m.post(M+"/auto-rounds",json=body).json()["id"]
        def end(rid,client):
            return client.post(f"{M}/rounds/{rid}/end")
        other,_=self.register("manager","Outside")
        self.assertEqual(end(rid,other).status_code,404)
        end(rid,self.m).raise_for_status()
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed'")
        portal_store.initialize()
        self.assertFalse(auto_coordination.match_one())
        self.assertEqual(self.m.get(M+"/requests").json(),[])
        row,=self.automatic([self.cid],[self.rid])
        start=row["window_start"]
        self.vote(self.c,row["id"],[start,start+1800]).raise_for_status()
        for _ in range(2):
            end(row["round_id"],self.m).raise_for_status()
            portal_store.initialize()
            auto_coordination.advance()
        self.assertEqual(self.vote(self.r,row["id"]).status_code,409)
        for client,expected in ((self.r,1),(self.c,0)):
            invite,=client.get(P+"/requests").json()
            self.assertEqual((invite["id"],invite["status"]),(row["id"],"closed"))
            self.assertEqual(sum(n["subject"]=="Seminar coordination ended" for n in client.get(P+"/notifications").json()),expected)
        self.assertEqual(other.get(P+"/requests").json(),[])
        row,=self.automatic([self.cid],[self.rid],"reserve-round")
        for client in (self.c,self.r):
            self.vote(client,row["id"],[start,start+1800]).raise_for_status()
        with patch.object(seminar_store,"create",side_effect=OSError):
            with self.assertRaises(OSError):
                coordination.schedule(self.mid,row["id"],start)
        end(row["round_id"],self.m).raise_for_status()
        auto_coordination.advance()
        end(row["round_id"],self.m).raise_for_status()
        self.assertEqual(len(self.m.get(M+"/results?round_id="+row["round_id"]).json()),1)
        self.assertTrue(self.m.get(M+"/rounds").json()[0]["finished"])

    def test_smtp_failure_retry_no_secret_or_duplicate_notice(self):
        self.configure()
        self.smtp.login.side_effect=smtplib.SMTPAuthenticationError(535,b"app-secret")
        q,=self.new_round()
        self.approve([q])
        item=self.m.get(M+"/outbox").json()[0]
        self.assertEqual(item["status"],"failed")
        self.assertIn("authentication failed (535)",item["error"])
        self.assertNotIn("app-secret",str(item))
        self.assertEqual(len(self.c.get(P+"/notifications").json()),1)
        other,_=self.register("manager","Other")
        self.assertEqual(other.post(f"{M}/outbox/{item['id']}/retry").status_code,404)
        self.smtp.login.side_effect=None
        self.assertEqual(self.m.post(f"{M}/outbox/{item['id']}/retry").json()["status"],"sent")
        self.assertEqual(self.m.post(f"{M}/outbox/{item['id']}/retry").status_code,409)
        self.assertEqual(len(self.r.get(P+"/notifications").json()),1)
        self.assertEqual(self.m.post(M+"/email/test").json()["status"],"sent")
        self.assertEqual(self.smtp.send_message.call_args.args[0]["To"],"manager@example.test")

    def test_sender_identity_is_independent_of_portal_login(self):
        config={"smtp_host":"smtp.example.test","smtp_port":587,"username":"sender@example.test","tls":True}
        self.m.put(M+"/email",json={**config,"password":"mail-secret"}).raise_for_status()
        self.m.put(M+"/email",json={**config,"password":""}).raise_for_status()
        self.assertEqual(self.m.put(M+"/email",json={**config,"username":"other@example.test","password":""}).status_code,422)
        self.smtp.quit.side_effect=smtplib.SMTPServerDisconnected()
        self.assertEqual(self.m.post(M+"/email/test").json()["status"],"sent")
        self.smtp.login.assert_called_once_with("sender@example.test","mail-secret")
        message=self.smtp.send_message.call_args.args[0]
        self.assertEqual(str(message["From"]),str(message["To"]))
        self.assertEqual(str(message["To"]),config["username"])

    def test_company_manager_and_public_seminar_manager_are_independent(self):
        payload = {"code":"acme", "name":"Acme", "website":"https://acme.example.test",
                   "positions":[{"title":"Robotics", "description":"Controls"}], "reviewer_ids":[self.rid]}
        public = self.enterContext(TestClient(self.app))
        self.assertEqual(public.post(P+"/companies", json={**payload, "reviewer_ids":[self.mid]}).status_code,422)
        public.post(P+"/companies", json=payload).raise_for_status()
        company, = self.r.get(P+"/companies/workspace").json()
        self.assertTrue(company["can_manage"])
        self.assertEqual(self.r.get(M+"/candidates").status_code,403)
        self.assertEqual(self.m.get(P+"/companies/workspace").status_code,403)
        self.assertEqual(self.m.put(P+"/companies/acme",json=payload).status_code,403)
        self.assertEqual(self.m.post(P+"/companies/acme/reviewers",json={"reviewer_id":self.rid}).status_code,403)
        self.assertEqual(public.get(P+"/companies/reviewer-search?q=Manager").json(),[])
        # The open manager registration does not enroll the new account in any company.
        session = public.post(P+"/register",data={"role":"manager","name":"Anyone","email":"anyone@example.test",
                              "password":"example-password"}).json()
        self.assertEqual((session["role"], session["company"]), ("manager", None))
        self.assertEqual(public.get(M+"/candidates").json()[0]["id"],self.cid)
        self.assertEqual(public.get(M+"/reviewers").json()[0]["id"],self.rid)
        package = public.get(M+"/candidates").json()[0]["packages"][0]["id"]
        analysis = {"profile":{"candidate":{"basic_info":{"research_interests":["robotics","controls"]}}}}
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis=?, analysis_status='ready' WHERE id=?",(json.dumps(analysis),package))
        with patch.object(faculty.llm,"call_chat") as ranker:
            proposal, = self.new_round()
        ranker.assert_not_called()
        self.assertEqual((proposal["reviewer"],proposal["confidence"]), (self.rid,"low"))
        self.assertNotIn("robotics",proposal["reason"].lower())

    def test_seminar_and_recruitment_consents_do_not_unlock_each_other(self):
        package = self.c.get(P+"/packages").json()[0]["id"]
        q, = self.new_round()
        self.approve([q])
        self.assertEqual(self.r.get(P+"/contacts").json(),[])
        contact = self.r.post(f"{P}/packages/{package}/invite").json()["id"]
        private = f"{P}/contacts/{contact}"
        evidence = f"{P}/packages/{package}/evidence"
        with portal_store.db() as conn:
            conn.execute("INSERT INTO evidence(package,id,label) VALUES (?,?,?)",(package,"project","Research project"))
        for participant in [self.c, self.r]:
            self.vote(participant,q["id"],[self.start,self.start+1800]).raise_for_status()
        self.m.post(f"{M}/requests/{q['id']}/schedule",json={"start":self.start}).raise_for_status()
        self.assertEqual(self.r.get(P+"/contacts").json()[0]["status"],"pending")
        self.assertEqual(self.r.get(private+"/career-model?preview=true").status_code,409)
        self.assertEqual(self.r.get(private+"/messages").status_code,409)
        self.assertEqual(self.r.post(private+"/evidence/project/request").status_code,404)
        self.assertEqual(self.r.get(evidence).status_code,403)
        self.assertEqual(self.m.get(f"{P}/packages/{package}/pdf").status_code,200)
        self.c.post(private+"/respond?accept=true").raise_for_status()
        model = self.r.get(private+"/career-model?preview=true").json()["candidate"]
        self.assertEqual(model["id"],self.cid)
        self.assertTrue(model["avatarModelId"])
        self.assertEqual(self.r.post(private+"/evidence/project/request").status_code,404)
        self.assertEqual(self.c.post(f"{P}/messages/evidence/1/respond",data={"url":"https://portfolio.example.test"}).status_code,404)
        with portal_store.db() as conn:
            conn.execute("UPDATE evidence SET state='submitted',url=? WHERE package=?",("https://portfolio.example.test",package))
        self.assertEqual(self.r.get(evidence).json()[0]["state"],"submitted")
        self.assertEqual(self.m.get(evidence).status_code,403)
        self.assertEqual(self.m.get(evidence+"/project/image").status_code,403)
        self.assertEqual(self.m.get(private+"/messages").status_code,404)
        self.assertEqual(self.m.get(private+"/career-model").status_code,403)
        q2, = self.new_round()
        self.approve([q2])
        self.assertEqual(self.c.get(f"{P}/requests/{q2['id']}").json()["decision"],None)
        self.vote(self.c,q2["id"]).raise_for_status()
        self.assertEqual(self.c.get(P+"/contacts").json()[0]["status"],"accepted")

    def test_existing_seminar_data_survives_recruitment_column_migration(self):
        q, = self.new_round()
        self.approve([q])
        self.vote(self.c,q["id"],[self.start,self.start+1800]).raise_for_status()
        with portal_store.db() as conn:
            # A pre-#39 portal has these accounts/sessions but none of the new columns.
            for table, column in [("accounts","avatar_model_id"),("sessions","recruitment_guide_presented"),
                                  ("messages","evidence_id"),("messages","evidence_quote")]:
                conn.execute(f"ALTER TABLE {table} DROP COLUMN {column}")
        for _ in range(2):
            portal_store.initialize()
        self.assertEqual(self.m.get(M+"/requests").json()[0]["candidate_response"],"accept")
        self.assertEqual(len(self.m.get(M+"/outbox").json()),2)
        self.assertEqual(self.c.post(P+"/me/recruitment-guide/presentation").json()["show_automatically"],True)
        self.assertEqual(self.c.post(P+"/me/recruitment-guide/presentation").json()["show_automatically"],False)
        self.assertEqual(self.vote(self.r,q["id"],[self.start,self.start+1800]).json()["status"],"responses_collected")

    def test_invitations_cross_a_real_smtp_connection(self):
        captured, auth = [], []
        refused = set()

        class Inbox(socketserver.StreamRequestHandler):
            def handle(self):
                self.connection.settimeout(4)
                self.wfile.write(b"220 localhost test inbox\r\n")
                while line := self.rfile.readline(8192):
                    verb = line.split()[0].upper()
                    if verb == b"EHLO":
                        reply = b"250-localhost\r\n250 AUTH PLAIN\r\n"
                    elif verb == b"AUTH":
                        auth.append(verb)
                        reply = b"235 Authenticated\r\n"
                    elif verb == b"DATA":
                        self.wfile.write(b"354 Enter message\r\n")
                        body = []
                        while data := self.rfile.readline(8192):
                            if data == b".\r\n":
                                break
                            body.append(data[1:] if data.startswith(b"..") else data)
                        captured.append(BytesParser(policy=policy.default).parsebytes(b"".join(body)))
                        reply = b"250 Accepted\r\n"
                    elif verb == b"QUIT":
                        self.wfile.write(b"221 Goodbye\r\n")
                        return
                    elif verb == b"RCPT" and any(addr in line.lower() for addr in refused):
                        reply = b"550 Unknown mailbox\r\n"
                    else:
                        reply = b"250 OK\r\n" if verb in (b"MAIL", b"RCPT") else b"500 Unknown\r\n"
                    self.wfile.write(reply)

        with socketserver.TCPServer(("127.0.0.1",0),Inbox) as inbox:
            worker=threading.Thread(target=inbox.serve_forever,kwargs={"poll_interval":0.05},daemon=True)
            worker.start()
            try:
                self.m.put(M+"/email",json={"smtp_host":"127.0.0.1","smtp_port":inbox.server_address[1],
                    "username":"demo","from_email":"manager@example.test","password":"loopback-only","tls":False}).raise_for_status()
                q,=self.new_round()
                with patch.object(notifications.smtplib,"SMTP",SMTP_CLIENT):
                    self.approve([q])
                    self.assertEqual(len(captured),2)
                    refused.add(b"candidate@example.test")
                    auto,=self.automatic([self.cid],[self.rid])
                    for _ in range(2):
                        self.assertTrue(portal_worker.send_one())
            finally:
                inbox.shutdown()
                worker.join()
        self.assertEqual(len(auth),4)
        self.assertCountEqual([str(m["To"]) for m in captured[:2]],["candidate@example.test","reviewer@example.test"])
        for message in captured[:2]:
            self.assertEqual(str(message["From"]),"manager@example.test")
            self.assertIn("https://portal.example.test/requests/"+q["id"],message.get_content())
        self.assertEqual(len(captured),3)
        self.assertEqual(str(captured[2]["To"]),"reviewer@example.test")
        self.assertIn("/requests/"+auto["id"],captured[2].get_content())
        self.assertCountEqual([r["status"] for r in self.m.get(M+"/outbox").json()],["sent"]*3+["failed"])
        self.assertIn("/requests/"+auto["id"],[n["path"] for n in self.c.get(P+"/notifications").json()])

    def test_bad_base_can_be_corrected_before_retry(self):
        self.configure()
        with patch.dict(os.environ,{"PORTAL_FRONTEND_BASE_URL":"incorrect"}):
            item=self.m.post(M+"/email/test").json()
        self.assertEqual(item["status"],"failed")
        self.smtp.send_message.assert_not_called()
        self.m.post(f"{M}/outbox/{item['id']}/retry").raise_for_status()
        self.assertIn("https://portal.example.test/manager/email",self.smtp.send_message.call_args.args[0].get_content())

    def test_decline_reassignment_and_retry_limit(self):
        q,=self.new_round(retries=1)
        self.approve([q])
        self.assertEqual(self.vote(self.c,q["id"]).json()["status"],"declined")
        new,rid=self.register("reviewer","New")
        branch=f"{M}/requests/{q['id']}/assign"
        new_id=self.m.post(branch,json={"reviewer":rid}).json()["id"]
        self.assertEqual(self.vote(self.r,q["id"]).status_code,409)
        self.assertEqual(self.r.get(f"{P}/requests/{new_id}").status_code,404)
        self.approve([{"id":new_id}])
        self.assertEqual(self.vote(new,new_id).json()["status"],"declined")
        self.assertEqual(self.m.post(f"{M}/requests/{new_id}/assign",json={"reviewer":rid}).status_code,409)

    def test_no_intersection_and_capacity(self):
        self.register("candidate","Second")
        rows=self.new_round(capacity=1)
        self.assertEqual(sum(bool(q["reviewer"]) for q in rows),1)
        q,= [r for r in rows if r["reviewer"]]
        unassigned,=[r for r in rows if not r["reviewer"]]
        self.assertEqual(self.m.post(f"{M}/requests/{unassigned['id']}/assign",json={"reviewer":self.rid}).status_code,409)
        self.approve([q])
        self.vote(self.c,q["id"],[self.start,self.start+1800]).raise_for_status()
        self.assertEqual(self.vote(self.r,q["id"],[self.start,self.start+3600]).json()["status"],"needs_rescheduling")

    def test_shared_reviewer_cannot_be_double_booked(self):
        second,_=self.register("candidate","Second")
        rows=self.new_round()
        self.approve(rows)
        slots=[self.start+i*1800 for i in range(4)]
        for row,client in zip(rows,[self.c,second]):
            self.vote(client,row["id"],slots).raise_for_status()
            self.vote(self.r,row["id"],slots).raise_for_status()
        rows=self.m.get(M+"/requests").json()
        self.assertEqual({q["recommended"] for q in rows},{self.start,self.start+3600})
        for index,code in [(0,200),(1,409)]:
            self.assertEqual(self.m.post(f"{M}/requests/{rows[index]['id']}/schedule",json={"start":self.start}).status_code,code)
        self.assertEqual(self.m.get(M+"/requests").json()[1]["options"],[self.start+3600])

    def test_interrupted_matching_can_be_retried_without_partial_proposals(self):
        with patch.object(coordination,"build_proposals",side_effect=RuntimeError):
            self.assertEqual(self.new_round(),[])
        row, = self.m.get(M+"/rounds").json()
        self.assertEqual(row["generation"],"failed")
        retry=f"{M}/rounds/{row['id']}/retry"
        other,_=self.register("manager","Other")
        self.assertEqual(other.post(retry).status_code,404)
        self.m.post(retry).raise_for_status()
        self.assertEqual(self.m.get(M+"/rounds").json()[0]["generation"],"ready")
        self.assertEqual(len(self.m.get(M+"/requests").json()),1)
        self.assertEqual(self.m.post(retry).status_code,409)

    def test_expired_invitation_can_move_to_a_fresh_window(self):
        q,=self.new_round()
        self.approve([q])
        url=f"{M}/requests/{q['id']}/assign"
        with patch.object(coordination,"clock",return_value=q["window_end"]+1):
            self.assertEqual(self.m.post(url,json={"reviewer":self.rid}).status_code,422)
            start=q["window_end"]+1800
            result=self.m.post(url,json={"reviewer":self.rid,"window_start":start,"window_end":start+7200})
            result.raise_for_status()
            self.assertEqual(self.c.get(f"{P}/requests/{q['id']}").json()["status"],"closed")
            self.approve([result.json()])
            new_id=result.json()["id"]
            self.assertEqual(self.c.get(f"{P}/requests/{new_id}").json()["window_start"],start)
            self.vote(self.c,new_id,[start,start+1800]).raise_for_status()
            self.vote(self.r,new_id,[start,start+1800]).raise_for_status()
            self.m.post(f"{M}/requests/{new_id}/schedule",json={"start":start}).raise_for_status()

    def test_cached_faculty_and_rank(self):
        url="https://faculty.example.test/profile"
        with patch.object(faculty,"fetch_page",return_value=b"<title>Vision Lab</title><nav>menu</nav><main>Robotics and vision research.</main>"):
            self.r.put(P+"/faculty",json={"url":url}).raise_for_status()
        card=self.c.get(P+"/faculty/"+self.rid).json()
        self.assertEqual(card["keywords"],["robotics","vision"])
        with patch.object(faculty,"fetch_page",side_effect=OSError):
            card=self.r.put(P+"/faculty",json={"url":url}).json()
        self.assertEqual((card["url"],card["status"]),(url,"ready"))
        self.assertTrue(card["last_error"])
        with patch.object(faculty.llm,"call_chat",side_effect=ValueError):
            self.assertEqual(faculty.rank("robotics",[card])[0][2],"supported")
        first=dict(card,id="a",status="ready",keywords=["robotics"])
        second=dict(first,id="b",keywords=["robotics","vision"])
        with patch.object(faculty.llm,"call_chat",return_value=LlmResult('{"ranking":[{"id":"a","reason":"Robotics focus"}]}')) as model:
            self.assertEqual(faculty.rank("robotics vision",[first,second])[0],("a","Robotics focus","supported"))
            model.assert_called_once()
        with patch.object(faculty.llm,"call_chat",side_effect=ValueError):
            self.assertEqual(faculty.rank("robotics vision",[first,second])[0][0],"b")
        with self.assertRaises(ValueError):
            faculty.fetch_page("http://127.0.0.1/private")

    def test_shared_profile_explanation_version_and_scope(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        url=f"{P}/packages/{pkg}"
        stranger,_=self.register("candidate","Stranger")
        outsider,_=self.register("reviewer","Independent")
        for client in (self.c,self.r,self.m):
            self.assertEqual(client.get(url+"/analysis").json(),{"status":"pending"})
        sample={"candidate":{"basic_info":{"research_interests":["robotics"]}}}
        document=ParsedDocument("cv.pdf","application/pdf",[PageText(1,"Research in robotics")])
        with patch.object(portal_api,"extract_profile",return_value=(sample,[])) as extract, \
             patch.object(portal_api,"parse_document",return_value=document), \
             patch.object(portal_api,"verify_profile",return_value=sample) as verify, \
             patch("app.scorer.score_candidate",return_value={"overall":7.5}):
            self.assertTrue(portal_worker.analyze_one())
            extract.assert_called_once_with([document])
            verify.assert_called_once_with(sample,verify_web=True)
        result=self.c.get(url+"/analysis").json()
        self.assertEqual(result["assessment"]["overall"],7.5)
        upload=self.c.get(url+"/pdf").content
        note=self.c.post(url+"/notes",data={"target":"basic","body":"I led this project."},
                         files={"attachment":("source.pdf",upload,"application/pdf")})
        note.raise_for_status()
        attachment=url+"/notes/"+note.json()["id"]+"/attachment"
        for client in (self.c,self.r,self.m):
            self.assertEqual(client.get(url+"/analysis").json(),result)
            self.assertEqual(client.get(url+"/notes").json()[0]["target"],"basic")
            self.assertEqual(client.get(attachment).content,upload)
        for path in (url+"/notes",url+"/analysis",attachment,url+"/pdf"):
            self.assertEqual(stranger.get(path).status_code,404)
        for client in (self.r,self.m,stranger):
            self.assertIn(client.post(url+"/notes",data={"body":"not mine"}).status_code,(403,404))
        version=self.c.post(P+"/packages",files={"cv":("next.pdf",upload,"application/pdf")}).json()["id"]
        self.assertEqual(self.c.get(f"{P}/packages/{version}/notes").json(),[])
        self.assertEqual(self.c.get(f"{P}/packages/{version}/analysis").json()["status"],"pending")
        self.assertEqual(self.r.get(P+"/notifications").json(),[])
        self.r.post(url+"/invite").raise_for_status()
        n=self.c.post(url+"/notes",data={"body":"More context"}).json()["id"]
        self.assertEqual(self.r.get(P+"/notifications").json()[0]["path"],f"/profiles/{pkg}?note={n}")
        self.assertEqual(outsider.get(P+"/notifications").json(),[])

    def test_failed_profile_explains_connection_error_and_retries_same_version(self):
        import httpx
        from openai import APIConnectionError

        pkg=self.c.get(P+"/packages").json()[0]["id"]
        url=f"{P}/packages/{pkg}"
        doc=ParsedDocument("cv.pdf","application/pdf",[PageText(1,"Research in robotics")])
        error=APIConnectionError(request=httpx.Request("POST","http://internal-model.invalid/private"))
        sample={"candidate":{"basic_info":{"research_interests":["robotics"]}}}
        with patch.object(portal_api,"parse_document",return_value=doc), \
             patch.object(portal_api,"extract_profile",side_effect=[error,(sample,[])]), \
             patch.object(portal_api,"verify_profile",return_value=sample), \
             patch("app.scorer.score_candidate",return_value={"overall":7}):
            self.assertTrue(portal_worker.analyze_one())
            for client in (self.c,self.r,self.m):
                detail=client.get(url+"/analysis").json()["error"]["detail"]
                self.assertIn("could not reach",detail)
                self.assertNotIn("internal-model",detail)
            self.assertTrue(self.c.post(url+"/analyze").json()["queued"])
            self.assertFalse(self.c.post(url+"/analyze").json()["queued"])
            self.assertTrue(portal_worker.analyze_one())
            self.assertFalse(portal_worker.analyze_one())
            self.assertEqual(self.c.get(url+"/analysis").json()["status"],"completed")

    def test_unreadable_pdf_is_not_reported_as_provider_failure(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        with patch.object(portal_api,"parse_document",return_value=ParsedDocument("blank.pdf","application/pdf",[])), \
             patch.object(portal_api,"extract_profile") as extract:
            self.assertTrue(portal_worker.analyze_one())
            extract.assert_not_called()
        failure=self.c.get(f"{P}/packages/{pkg}/analysis").json()
        self.assertEqual(failure["status"],"failed")
        self.assertIn("selectable text",failure["error"]["detail"])

    def test_partial_profile_keeps_project_one_warnings_and_scoped_images(self):
        from PIL import Image
        from reportlab.pdfgen.canvas import Canvas
        from reportlab.lib.utils import ImageReader
        raw=io.BytesIO()
        pdf=Canvas(raw)
        pdf.drawString(40,760,"Research: robotics")
        pdf.drawImage(ImageReader(Image.effect_noise((300,300),100).convert("RGB")),40,300,300,300)
        pdf.save()
        pkg=self.c.post(P+"/packages",files={"cv":("research.pdf",raw.getvalue(),"application/pdf")}).json()["id"]
        partial=ParsedDocument("research.pdf","application/pdf",[PageText(1,"Research: robotics")],
                               [warning("page_unreadable","parsing","One page unreadable",retryable=True)])
        with patch.object(portal_api,"parse_document",return_value=partial), \
             patch.object(portal_api,"extract_profile",return_value=({"candidate":{"basic_info":{"research_interests":["robotics"]}}},[])), \
             patch.object(portal_api,"verify_profile",side_effect=RuntimeError("offline")), \
             patch("app.scorer.score_candidate",return_value=None):
            portal_api.analyze_package(pkg)
        body=self.m.get(f"{P}/packages/{pkg}/analysis").json()
        self.assertEqual([w["code"] for w in body["warnings"]],["page_unreadable","verification_incomplete","scoring_unavailable"])
        self.assertIsNone(body["assessment"])
        image,=body["cv_images"]
        for client in (self.c,self.r,self.m):
            self.assertEqual(client.get(image["url"]).headers["content-type"],"image/jpeg")
        stranger,_=self.register("candidate","Private")
        self.assertEqual(stranger.get(image["url"]).status_code,404)

    def test_grounded_questions_and_private_rating(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        data={"profile":{"candidate":{"basic_info":{"institution":"Demo University","research_interests":["robotics"]}}}}
        colleague,otherid=self.register("reviewer","Colleague")
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis=?,analysis_status='ready' WHERE id=?",(json.dumps(data),pkg))
            conn.execute("UPDATE accounts SET company='same-org' WHERE id IN (?,?)",(self.rid,otherid))
        contacts=[]
        for reviewer in (self.r,colleague):
            ident=reviewer.post(f"{P}/packages/{pkg}/invite").json()["id"]
            root=f"{P}/contacts/{ident}"
            self.c.post(root+"/respond?accept=true").raise_for_status()
            contacts.append(root)
        qs=self.r.get(contacts[0]+"/recruitment").json()["questions"]
        self.assertTrue(any(any(c["profile_path"]=="candidate.basic_info" for c in q["source_claims"]) for q in qs))
        notices=[c.get(P+"/notifications").json() for c in (self.c,colleague)]
        self.r.post(contacts[0]+"/rating?rating=8.3").raise_for_status()
        self.assertEqual(self.r.get(contacts[0]+"/profile").json()["rating"],8.3)
        profile=colleague.get(contacts[1]+"/profile").json()
        self.assertIsNone(profile["rating"])
        self.assertNotIn("rating",profile["colleagues"][0])
        self.assertEqual([c.get(P+"/notifications").json() for c in (self.c,colleague)],notices)

    def test_round_locks_latest_resume_before_matching(self):
        first=self.c.get(P+"/packages").json()[0]["id"]
        pdf=self.c.get(f"{P}/packages/{first}/pdf").content
        def upload(name):
            return self.c.post(P+"/packages",files={"cv":(name,pdf,"application/pdf")}).json()["id"]
        selected=upload("latest.pdf")
        body={"candidates":[self.cid],"reviewers":[self.rid],"nonce":"lock-version"}
        self.m.post(M+"/auto-rounds",json=body).raise_for_status()
        upload("later.pdf")
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed' WHERE id=?",(selected,))
        self.assertTrue(auto_coordination.match_one())
        auto_coordination.advance()
        row,=self.m.get(M+"/requests").json()
        self.assertEqual(row["package"],selected)

    def test_personal_interests_are_submitted_once_and_visible_only_in_connected_reviewer_view(self):
        path = P+"/me/personal-profile"
        self.assertFalse(self.c.get(path).json()["completed"])
        self.assertEqual(self.r.get(path).status_code,403)
        ratings = [1, 3] + [5] * 10
        submitted = self.c.post(path,json={"ratings":ratings,"introduction":"I enjoy making things."})
        submitted.raise_for_status()
        self.assertNotIn("axes",submitted.json())
        self.assertEqual(self.c.post(path,json={"ratings":ratings}).status_code,409)
        self.assertEqual(self.c.put(path+"/introduction",json={"introduction":"字"*101}).status_code,422)
        self.c.put(path+"/introduction",json={"introduction":"I enjoy building models."}).raise_for_status()
        package=self.c.get(P+"/packages").json()[0]["id"]
        ident=self.r.post(f"{P}/packages/{package}/invite").json()["id"]
        model=f"{P}/contacts/{ident}/career-model"
        self.assertEqual(self.r.get(model).status_code,409)
        self.c.post(f"{P}/contacts/{ident}/respond?accept=true").raise_for_status()
        self.assertEqual(self.c.get(model).status_code,403)
        profile=self.r.get(model).json()["personalProfile"]
        self.assertEqual(profile["introduction"],"I enjoy building models.")
        self.assertEqual(profile["axes"][0],{"id":"crafting","label":"Crafting","score":2.0})
        self.assertNotIn("personalProfile",self.r.get(model+"?preview=true").json())

    def test_interview_and_message_receipts(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        ident=self.r.post(f"{P}/packages/{pkg}/invite").json()["id"]
        root=f"{P}/contacts/{ident}"
        self.c.post(root+"/respond?accept=true").raise_for_status()
        self.assertEqual(self.r.get(root+"/recruitment").status_code,404)
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed' WHERE id=?",(pkg,))
        portal_worker.interviews()
        portal_worker.interviews()
        qs=self.r.get(root+"/recruitment").json()["questions"]
        self.assertTrue(all(not q["source_claims"] for q in qs))
        self.assertEqual(len(qs),3)
        review_url=root+"/recruitment/evidence-review"
        review_request={"focuses":["research_impact","ownership_leadership","evidence_clarity"]}
        self.assertEqual(self.c.post(review_url,json=review_request).status_code,403)
        self.assertEqual(self.r.post(review_url,json=review_request).json()["items"],[])
        followups_url=root+"/recruitment/follow-ups"
        self.assertEqual(self.r.post(followups_url).status_code,409)
        self.assertEqual(self.c.post(followups_url).status_code,403)
        questions_url=root+"/recruitment/questions"
        follow_up={"text":"How did you replicate that result?"}
        self.assertEqual(self.c.post(questions_url,json=follow_up).status_code,403)
        self.r.post(questions_url,json=follow_up).raise_for_status()
        self.r.post(questions_url,json=follow_up).raise_for_status()
        qs=self.r.get(root+"/recruitment").json()["questions"]
        self.assertEqual([q["text"] for q in qs].count(follow_up["text"]),1)
        self.r.post(root+"/recruitment/finalize").raise_for_status()
        self.assertEqual(self.r.post(questions_url,json={"text":"Is the draft still open?"}).status_code,409)
        self.assertEqual(self.r.post(root+"/recruitment/finalize").status_code,409)
        conversations=P+"/messages/conversations"
        history=conversations+"/"+self.rid
        invitation,=self.c.get(history).json()
        self.assertEqual(invitation["sender"],self.rid)
        self.assertEqual(invitation["written_contact"],ident)
        self.assertIn("answer the written interview questions",invitation["body"])
        self.assertEqual(self.c.get(conversations).json()[0]["unread"],1)
        self.c.post(history+f"/read?through={invitation['id']}").raise_for_status()
        future=(datetime.now(timezone.utc)+timedelta(days=3)).astimezone(coordination.KL).isoformat()
        invite={"time":future,"location":"Room 1"}
        self.assertEqual(self.r.post(root+"/recruitment/interview",json=invite).status_code,409)
        self.assertEqual(self.r.post(followups_url).status_code,409)
        self.c.post(root+"/recruitment/answers",json={"answers":{q["question_id"]:"My evidence" for q in qs}}).raise_for_status()
        profile={"candidate":{"publications_impact":{"publications":[{
            "title":"Evaluation study","year":2024,"evidence":[{"evidence_status":"not_found_public"}],
        }]}}}
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis=? WHERE id=?",(json.dumps({"profile":profile}),pkg))
        evidence_item,=self.r.post(review_url,json=review_request).json()["items"]
        self.assertNotIn("question",evidence_item)
        suggestion,=self.r.post(followups_url).json()["questions"]
        self.assertEqual(suggestion["claim"],evidence_item["claim"])
        self.assertTrue(suggestion["question"].endswith("?"))
        self.assertEqual(self.r.post(root+"/recruitment/interview",json={**invite,"time":"2000-01-01T01:00+08:00"}).status_code,422)
        suggested = self.r.get(root+"/recruitment").json()["suggestions"]
        availability = root+"/recruitment/availability"
        free = self.c.get(availability, params={"day":suggested[0][:10]}).json()
        self.assertIn(suggested[0], free)
        self.assertEqual(self.r.put(availability,json={"slots":free[:2]}).status_code,403)
        self.c.put(availability,json={"slots":free[:2]}).raise_for_status()
        self.assertEqual(len(self.r.get(root+"/recruitment").json()["preferred"]),2)
        self.assertEqual(self.c.put(availability,json={"slots":free[:6]}).status_code,422)
        self.assertEqual(len(suggested), 6)
        self.assertTrue(all(datetime.fromisoformat(t).weekday()<5 for t in suggested))
        self.assertEqual(self.c.get(root+"/recruitment").json()["suggestions"], [])
        for bad in [[future], ["2000-01-01T09:00:00+08:00"], ["2037-03-21T09:00:00"], suggested]:
            self.assertEqual(self.r.post(root+"/recruitment/interview", json={**invite,"alternatives":bad}).status_code,422)
        for location in ("Room 1","Room 2","Room 2"):
            self.r.post(root+"/recruitment/interview",json={**invite,"location":location}).raise_for_status()
        self.assertTrue(self.c.get(root+"/recruitment").json()["interview_at"].endswith("+00:00"))
        with portal_store.db() as conn:
            conn.execute("UPDATE contacts SET interview_at='2000-01-01T01:00' WHERE id=?",(ident,))
        self.assertEqual(self.c.get(root+"/recruitment").json()["interview_at"],"1999-12-31T17:00:00+00:00")
        self.assertEqual(self.c.post(root+"/recruitment/confirm").status_code,410)
        self.r.post(root+"/recruitment/interview",json=invite).raise_for_status()
        for _ in range(2):
            self.c.post(root+"/recruitment/confirm").raise_for_status()
        self.assertTrue(self.r.get(root+"/recruitment").json()["booked"])
        self.assertEqual(self.r.post(root+"/recruitment/interview",json=invite).status_code,409)
        notices=self.c.get(P+"/notifications").json()
        self.assertEqual(sum(n["path"].endswith("#interview") for n in notices),4)
        self.assertEqual(sum(n["subject"]=="Interview confirmed" for n in self.r.get(P+"/notifications").json()),1)
        new_time = (datetime.now(timezone.utc) + timedelta(days=4)).isoformat()
        self.r.post(root + "/recruitment/interview?replace_confirmed=true",
                    json={"time": new_time, "location": "Room 3", "alternatives": [
                        (datetime.now(timezone.utc) + timedelta(days=5)).isoformat()]}).raise_for_status()
        pending = self.c.get(root + "/recruitment").json()
        self.assertEqual(pending["alternatives"], [new_time])
        self.assertFalse(pending["booked"])
        self.assertEqual(pending["stage"], "scheduling")
        self.assertTrue(pending["interview_history"][-1]["booked"])
        self.assertEqual(pending["interview_history"][-1]["location"], "Room 1")
        self.assertEqual(self.c.post(root + "/recruitment/confirm", params={"expected_time": future}).status_code, 409)
        self.c.post(root + "/recruitment/confirm", params={"expected_time": new_time}).raise_for_status()
        self.assertTrue(self.r.get(root + "/recruitment").json()["booked"])
        self.assertEqual(self.r.get(root+"/recruitment").json()["interview_at"], new_time)
        for _ in range(2):
            portal_worker.remind_interviews(datetime.fromisoformat(new_time)-timedelta(minutes=14))
        for client in (self.r,self.c):
            events = client.get(P+"/notifications").json()
            self.assertEqual(sum(n["subject"]=="Interview starting soon" for n in events), 1)
        self.assertEqual(self.c.post(root+"/recruitment/confirm",params={"expected_time":pending["interview_at"]}).status_code,409)
        self.r.post(root+"/messages",json={"text":"Hello"}).raise_for_status()
        msg=self.c.get(history).json()[-1]
        self.assertIsNone(msg["written_contact"])
        self.assertEqual(self.c.get(conversations).json()[0]["unread"],1)
        self.c.post(P+"/logout").raise_for_status()
        self.c.post(P+"/login",json={"role":"candidate","email":"candidate@example.test","password":"example-password"}).raise_for_status()
        self.assertEqual(self.c.get(conversations).json()[0]["unread"],1)
        self.c.post(history+f"/read?through={msg['id']}").raise_for_status()
        self.assertEqual(self.c.get(conversations).json()[0]["unread"],0)
        self.assertEqual(self.c.get(P+"/notifications").json()[0]["path"],"/recruitment?conversation="+self.rid)

        from app import tencent_meeting as tm
        auto = root+"/recruitment/interview?replace_confirmed=true"
        with patch.object(tm, "enabled", return_value=False):
            self.assertEqual(self.r.post(auto,json={**invite,"location":tm.AUTO}).status_code,409)
        with patch.object(tm, "enabled", return_value=True), patch.object(tm,"create",return_value="https://meeting.tencent.com/test") as reserve:
            self.r.post(auto,json={**invite,"location":tm.AUTO}).raise_for_status()
            for _ in range(2):
                self.c.post(root+"/recruitment/confirm").raise_for_status()
            reserve.assert_called_once()
            self.assertEqual(self.r.get(root+"/recruitment").json()["location"],reserve.return_value)
            reserve.side_effect=TimeoutError()
            self.r.post(auto,json={**invite,"location":tm.AUTO}).raise_for_status()
            self.c.post(root+"/recruitment/confirm").raise_for_status()
            self.assertEqual(self.c.get(root+"/recruitment").json()["location"],tm.FAILED)
            self.r.put(root+"/recruitment/link",json={"text":"https://meeting.tencent.com/backup"}).raise_for_status()
            self.assertTrue(self.c.get(root+"/recruitment").json()["booked"])

    def test_role_invitation_is_visible_in_chat_before_acceptance(self):
        package = self.c.get(P + "/packages").json()[0]["id"]
        company = {
            "code": "orbit", "name": "Orbit", "website": "https://orbit.example.test",
            "description": "A research and design studio.",
            "positions": [{"title": "Researcher", "description": "Run studies."},
                          {"title": "Designer", "description": "Build prototypes."}],
        }
        self.r.post(P + "/companies", json={**company, "reviewer_ids": [self.rid]}).raise_for_status()
        invite = P + f"/packages/{package}/invite"
        history = P + "/messages/conversations/" + self.rid
        roles = [{"index": 0, "title": "Researcher", "description": "Lead accessibility studies."},
                 {"index": 1, "title": "Designer", "description": "Build prototypes."}]
        payload = {"company_code": company["code"], "positions": roles}
        other, other_id = self.register("reviewer", "Outsider")
        self.assertEqual(other.post(invite, json=payload).status_code, 403)
        self.assertEqual(self.r.post(invite, json={**payload, "positions": [{**roles[0], "title": "Changed"}]}).status_code, 409)
        self.assertEqual(self.c.get(P + "/messages/conversations").json(), [])

        response = self.r.post(invite, json=payload)
        response.raise_for_status()
        contact_id = response.json()["id"]
        self.assertEqual(self.r.post(invite, json=payload).json()["id"], contact_id)
        message, = self.c.get(history).json()
        invitation = message["contact_invitation"]
        self.assertEqual(invitation["status"], "pending")
        self.assertEqual(invitation["positions"], [
            {"title": role["title"], "description": role["description"]} for role in roles
        ])
        self.assertEqual(invitation["company"]["description"], company["description"])
        self.assertEqual(self.c.get(P + "/messages/conversations").json()[0]["unread"], 1)
        self.assertEqual(self.c.get(P + "/messages/conversations/" + other_id).status_code, 404)
        self.assertEqual(self.c.post(history, json={"text": "Hi"}).status_code, 404)
        self.c.post(history + f"/read?through={message['id']}").raise_for_status()
        self.assertEqual(self.c.get(P + "/messages/conversations").json()[0]["unread"], 0)

        self.r.put(P + "/companies/orbit", json={**company, "description": "Updated later."}).raise_for_status()
        self.c.post(P + f"/contacts/{contact_id}/respond?accept=true").raise_for_status()
        self.assertEqual(self.c.get(history).json()[0]["contact_invitation"]["status"], "accepted")
        self.assertTrue(self.c.get(P + "/messages/conversations").json()[0]["can_send"])
        self.assertEqual(self.c.get(P + f"/contacts/{contact_id}/company").json()["description"], company["description"])
        self.c.post(history, json={"text": "Hi"}).raise_for_status()

        other.post(P + "/companies", json={**company, "code": "other", "reviewer_ids": [other_id]}).raise_for_status()
        declined = other.post(invite, json={"company_code": "other", "positions": roles[:1]}).json()["id"]
        self.c.post(P + f"/contacts/{declined}/respond?accept=false").raise_for_status()
        declined_history = P + "/messages/conversations/" + other_id
        self.assertEqual(self.c.get(declined_history).json()[0]["contact_invitation"]["status"], "declined")
        self.assertEqual(self.c.post(declined_history, json={"text": "Hi"}).status_code, 404)

        old_message, = self.c.get(declined_history).json()
        retry = invite + "?reinvite=true"
        response = self.c.post(retry, json={"company_code": "other", "positions": roles[1:]})
        self.assertEqual(response.status_code, 403)
        response = other.post(retry, json={"company_code": "other", "positions": roles[1:]})
        response.raise_for_status()
        self.assertEqual((response.json()["id"], response.json()["status"]), (declined, "pending"))
        other.post(retry, json={"company_code": "other", "positions": roles[1:]}).raise_for_status()
        old, new = self.c.get(declined_history).json()
        self.assertEqual(old["contact_invitation"]["status"], "declined")
        self.assertEqual(new["contact_invitation"]["status"], "pending")
        respond = P + f"/contacts/{declined}/respond?accept=true&message_id="
        self.assertEqual(self.c.post(respond + str(old_message["id"])).status_code, 409)
        self.c.post(respond + str(new["id"])).raise_for_status()
        self.assertEqual(self.c.get(P + f"/contacts/{declined}/company").json()["positions"][0]["title"], "Designer")
        self.assertEqual([msg["contact_invitation"]["status"] for msg in self.c.get(declined_history).json()],
                         ["declined", "accepted"])

    def test_review_card_sends_one_evidence_request_and_candidate_can_reply(self):
        pkg=self.c.get(P+"/packages").json()[0]["id"]
        profile={"candidate":{"publications_impact":{"publications":[
            {"title":"Evaluation study","year":2024,"evidence":[{"evidence_status":"not_found_public"}]},
        ]}}}
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis=?,analysis_status='ready' WHERE id=?",
                         (json.dumps({"profile":profile}),pkg))
        ident=self.r.post(f"{P}/packages/{pkg}/invite").json()["id"]
        root=f"{P}/contacts/{ident}"
        self.c.post(root+"/respond?accept=true").raise_for_status()
        review=root+"/recruitment/evidence-review"
        settings={"focuses":["research_impact","ownership_leadership","evidence_clarity"]}
        gap,=self.r.post(review,json=settings).json()["items"]
        self.assertNotIn("importance",gap)
        ai={"ratings":[{"id":"g1","role_relevance":4,"clarification_impact":3,"evidence_gap":2,
                       "reason":"The study concerns a core competency."}]}
        with patch("app.evidence_review.chat_json",return_value=ai):
            score,=self.r.post(review,json={**settings,"rate_importance":True}).json()["items"]
        self.assertEqual((score["id"],score["importance"]),(gap["id"],10))
        with patch("app.evidence_review.chat_json",return_value={"ratings":[]}):
            self.assertEqual(self.r.post(review,json={**settings,"rate_importance":True}).status_code,503)
        url=review+"/"+gap["id"]+"/request"
        self.assertEqual(self.c.post(url).status_code,403)
        for _ in range(2):
            self.r.post(url).raise_for_status()
        inbox=P+"/messages/conversations/"
        request,=self.c.get(inbox+self.rid).json()
        self.assertIn("Evaluation study",request["evidence_quote"])
        self.assertEqual(request["evidence_state"],"pending")
        reply=f"{P}/messages/evidence/{request['id']}/respond"
        self.c.post(reply,data={"url":"https://example.test/proof"}).raise_for_status()
        request,reply=self.r.get(inbox+self.cid).json()
        self.assertEqual(request["evidence_state"],"submitted")
        self.assertEqual(request["evidence_url"],"https://example.test/proof")
        self.assertEqual(reply["sender"],self.cid)
        self.assertEqual(self.r.post(review,json=settings).json()["items"],[])
        profile["candidate"]["publications_impact"]["publications"].append(
            {"title":"Second study","year":2025,"evidence":[{"evidence_status":"not_found_public"}]})
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis=? WHERE id=?",(json.dumps({"profile":profile}),pkg))
        second,=self.r.post(review,json=settings).json()["items"]
        self.r.post(review+"/"+second["id"]+"/request").raise_for_status()
        message=self.c.get(inbox+self.rid).json()[-1]
        self.c.post(f"{P}/messages/evidence/{message['id']}/respond",data={"unavailable":"true"}).raise_for_status()
        history=self.r.get(inbox+self.cid).json()
        self.assertEqual(history[-2]["evidence_state"],"unverifiable")
        self.assertIn("unable to provide",history[-1]["body"])

    def automatic(self,candidates,reviewers,nonce="round-unique"):
        body=dict(candidates=candidates,reviewers=reviewers,nonce=nonce)
        rid=self.m.post(M+"/auto-rounds",json=body).json()["id"]
        self.assertEqual(self.m.post(M+"/auto-rounds",json=body).json()["id"],rid)
        with portal_store.db() as conn:
            conn.execute("UPDATE packages SET analysis_status='failed' WHERE analysis IS NULL")
        while auto_coordination.match_one():
            pass
        auto_coordination.advance()
        return [r for r in self.m.get(M+"/requests").json() if r["round_id"]==rid]

    def test_auto_round_reassignment_restart_and_isolated_mail_failure(self):
        second,rid2=self.register("reviewer","Alternate")
        unrelated,_=self.register("reviewer","Outside")
        reviewers={self.rid:self.r,rid2:second}
        q,=self.automatic([self.cid],list(reviewers))
        self.assertEqual(q["status"],"invitations_sent")
        self.configure()
        self.smtp.send_message.side_effect=[smtplib.SMTPRecipientsRefused({}),None]
        self.assertTrue(portal_worker.send_one())
        self.assertTrue(portal_worker.send_one())
        self.assertCountEqual([d["status"] for d in self.m.get(M+"/outbox").json()],["failed","sent"])
        start=q["window_start"]
        slots=[start,start+1800]
        self.vote(self.c,q["id"],slots).raise_for_status()
        reviewers[q["reviewer"]].post(f"{P}/requests/{q['id']}",json={"decision":"decline"}).raise_for_status()
        portal_store.initialize()
        auto_coordination.advance()
        auto_coordination.advance()
        row,old=self.m.get(M+"/requests").json()
        self.assertNotEqual(row["reviewer"],old["reviewer"])
        self.assertEqual((row["candidate_response"],old["closure"]),(None,"Reviewer declined."))
        self.assertEqual(unrelated.get(f"{P}/requests/{row['id']}").status_code,404)
        self.assertEqual(self.m.post(M+"/matches/approve",json={"ids":[row["id"]]}).status_code,409)
        for client in (self.c,reviewers[row["reviewer"]]):
            self.vote(client,row["id"],slots).raise_for_status()
        for _ in range(2):
            self.m.post(f"{M}/requests/{row['id']}/schedule",json={"start":start}).raise_for_status()
            portal_store.initialize()
            auto_coordination.advance()
        self.assertEqual(len(self.c.get("/api/seminars").json()),1)
        self.assertEqual(len(self.m.get(M+"/outbox").json()),6)
        self.assertEqual(unrelated.get(P+"/notifications").json(),[])

    def test_auto_retries_deadline_capacity_and_candidate_decline(self):
        extra=[self.register("candidate","Person"+str(i)) for i in range(3)]
        rows=self.automatic([self.cid,*[cid for _,cid in extra]],[self.rid])
        self.assertEqual(sum(bool(r["reviewer"]) for r in rows),3)
        self.assertIn("capacity",next(r["reason"] for r in rows if not r["reviewer"]))
        people={self.cid:self.c,**{cid:client for client,cid in extra}}
        a,b,c=[r for r in rows if r["reviewer"]]
        self.vote(people[a["candidate"]],a["id"]).raise_for_status()
        t=b["window_start"]
        self.vote(people[b["candidate"]],b["id"],[t,t+1800]).raise_for_status()
        self.vote(self.r,b["id"],[t+3600,t+5400]).raise_for_status()
        for i in range(4):
            with portal_store.db() as conn:
                conn.execute("UPDATE auto_deadlines SET due=0")
            if i==0:
                self.assertEqual(self.vote(people[c["candidate"]],c["id"]).status_code,410)
            auto_coordination.advance()
            auto_coordination.advance()
        all_rows=self.m.get(M+"/requests").json()
        self.assertEqual(len([r for r in all_rows if r["candidate"]==a["candidate"]]),1)
        self.assertTrue(all(r["status"]=="closed" for r in all_rows))
        self.assertEqual(sum("limit reached" in (r["closure"] or "") for r in all_rows),2)

    def test_reviewer_file_and_website_contract(self):
        from docx import Document
        from reportlab.pdfgen.canvas import Canvas
        data=io.BytesIO()
        doc=Document()
        for text in ("Institution: Demo Lab","Position: Lecturer","Research interests: robotics, optics","Bio: I research optical sensors."):
            doc.add_paragraph(text)
        doc.save(data)
        with patch.object(faculty,"fetch_page",return_value=b"<main>I study optical sensors.</main>"):
            self.r.post(P+"/faculty",data={"url":"https://faculty.example.test/cv"},
                        files={"document":("bio.docx",data.getvalue())}).raise_for_status()
        for client in (self.m,self.c,self.r):
            card=client.get(P+"/faculty/"+self.rid).json()
            self.assertEqual((card["institution"],card["position"],card["directions"]),("Demo Lab","Lecturer",["robotics","optics"]))
            self.assertNotIn("document",card)
        data=io.BytesIO()
        pdf=Canvas(data);pdf.drawString(72,720,"Research interests: robotics");pdf.save()
        supplement=io.BytesIO()
        pdf=Canvas(supplement);pdf.drawString(72,720,"Research interests: accessibility");pdf.save()
        card=self.r.post(P+"/faculty",data={"supplement":"true"},
                         files={"document":("additional.pdf",supplement.getvalue())}).json()
        self.assertEqual(card["url"],"https://faculty.example.test/cv")
        self.assertEqual((card["institution"],card["position"]),("Demo Lab","Lecturer"))
        self.assertEqual(card["directions"],["robotics","optics","accessibility"])
        self.assertEqual(card["summary"],"I research optical sensors")
        card=self.r.post(P+"/faculty",files={"document":("bio.pdf",data.getvalue())}).json()
        self.assertEqual((card["url"],card["directions"]),("",["robotics"]))
        failed=self.r.post(P+"/faculty",files={"document":("bio.docx",b"broken")}).json()
        self.assertTrue(failed["last_error"])
        self.assertEqual(failed["directions"],["robotics"])

    def test_image_profile_pages_real_ocr(self):
        from PIL import Image,ImageDraw,ImageFont
        from pypdf import PdfReader
        from app import ocr
        try:
            ocr._ensure_tesseract()
        except RuntimeError:
            self.skipTest("Local Tesseract is not installed")
        def page(fmt,text):
            image=Image.new("RGB",(1200,200),"white")
            try:
                font=ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf" if Path("/System/Library/Fonts/Supplemental/Arial.ttf").exists() else "arial.ttf",40)
            except OSError:
                font=ImageFont.truetype("DejaVuSans.ttf",40)
            ImageDraw.Draw(image).text((35,55),text,fill="black",font=font)
            data=io.BytesIO()
            image.save(data,fmt)
            return data.getvalue()
        a=("first.png",page("PNG","Institution: Demo Lab"),"image/png")
        b=("second.jpg",page("JPEG","Research interests: robotics"),"image/jpeg")
        client=self.enterContext(TestClient(self.app))
        form=dict(role="candidate",name="Photo",email="photo@example.test",password="photo-password",
                  phone="123",degree="MSc",school="Demo",stage="Studying")
        response=client.post(P+"/register",data=form,files=[("cv",a),("cv",b)])
        self.assertEqual(response.status_code,200,response.text)
        pkg,=client.get(P+"/packages").json()
        pdf=PdfReader(io.BytesIO(client.get(f"{P}/packages/{pkg['id']}/pdf").content))
        self.assertEqual(len(pdf.pages),2)
        self.assertIn("institution",pdf.pages[0].extract_text().lower())
        self.assertIn("robotics",pdf.pages[1].extract_text().lower())
        self.assertEqual(pdf.metadata["/PortalImagePages"],"1")
        self.assertEqual(client.get(f"{P}/packages/{pkg['id']}/analysis").json()["status"],"pending")
        response=client.post(P+"/packages",files={"cv":("later.jpeg",b[1],b[2])})
        response.raise_for_status()
        self.assertNotEqual(response.json()["id"],pkg["id"])
        bad=("wrong.jpg",a[1],"image/jpeg")
        response=client.post(P+"/packages",files=[("cv",a),("cv",bad)])
        self.assertEqual(response.status_code,422,response.text)
        self.assertIn("Page 2",response.text)
        card=self.r.post(P+"/faculty",files=[("document",a),("document",b)]).json()
        self.assertEqual((card["institution"],card["directions"]),("Demo Lab",["robotics"]))
        self.assertEqual(self.r.post(P+"/faculty",files={"document":bad}).status_code,422)
        self.assertEqual(self.c.get(P+"/faculty/"+self.rid).json()["directions"],["robotics"])
