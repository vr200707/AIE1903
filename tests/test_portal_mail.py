import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import portal_api, portal_store, portal_mail


class PortalMailTest(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(portal_store,"ROOT",root))
        portal_store.initialize()
        (root/"gmail.json").write_text('{"sender":"demo@example.test","password":"dummy"}')
        self.smtp=self.enterContext(patch.object(portal_mail.notifications.smtplib,"SMTP_SSL")).return_value
        app=FastAPI()
        app.include_router(portal_api.router)
        self.c=self.enterContext(TestClient(app,base_url="http://testserver/api/portal/"))
        self.addr="vini@example.test"
        self.data=dict(name="Reviewer",role="reviewer",email=self.addr,password="example-password")

    def code(self,url,email):
        response=self.c.post(url,json={"email":email})
        response.raise_for_status()
        msg=self.smtp.send_message.call_args.args[0]
        self.assertEqual(str(msg["To"]),email)
        otp=re.search(r"\b\d{6}\b",msg.get_content())[0]
        self.assertNotIn(otp,response.text)
        return otp

    def register(self):
        code=self.code("email/register-code",self.addr)
        r=self.c.post("register",data={**self.data,"code":code})
        r.raise_for_status()
        return r.json()["id"]

    def test_registration_and_alerts(self):
        self.assertEqual(self.c.post("register",data=self.data).status_code,422)
        uid=self.register()
        self.assertTrue(self.c.get("me/email").json()["enabled"])
        self.assertEqual(self.c.post("email/register-code",json={"email":self.addr}).status_code,429)
        with portal_store.db() as c:
            for _ in range(2):
                portal_api.notice(c,uid,"Interview report published","/recruitment","event","private transcript")
        self.assertTrue(portal_mail.tick())
        self.assertFalse(portal_mail.tick())
        msg=self.smtp.send_message.call_args.args[0]
        self.assertNotIn("private transcript",msg.get_content())
        self.assertIn("Interview report published",msg.get_content())
        self.assertEqual(self.c.get("me/email").json()["latest"],"sent")

    def test_change_pause_and_replay(self):
        self.register()
        email="second@example.test"
        otp=self.code("me/email/code",email)
        form={"email":email,"code":otp}
        self.c.put("me/email",json=form).raise_for_status()
        self.assertEqual(self.c.put("me/email",json=form).status_code,422)
        self.assertEqual(self.c.get("me").json()["email"],self.addr)
        self.c.patch("me/email?enabled=false").raise_for_status()
        self.assertTrue(portal_mail.tick())
        self.assertEqual(self.smtp.send_message.call_count,2)
        self.c.delete("me/email").raise_for_status()
        self.assertIsNone(self.c.get("me/email").json()["address"])

    def test_expiry_and_lockout(self):
        self.register()
        for i in range(2):
            email=f"demo{i}@example.test"
            otp=self.code("me/email/code",email)
            if i:
                with portal_store.db() as c:
                    c.execute("UPDATE mail_code SET expires=0")
            else:
                for _ in range(5):
                    self.assertEqual(self.c.put("me/email",json={"email":email,"code":"bad"}).status_code,422)
            self.assertEqual(self.c.put("me/email",json={"email":email,"code":otp}).status_code,422)
        self.assertEqual(self.c.get("me/email").json()["address"],self.addr)

    def test_transport_failure(self):
        uid=self.register()
        with portal_store.db() as c:
            portal_api.notice(c,uid,"Review ready","/recruitment")
        self.smtp.login.side_effect=OSError("secret")
        for _ in range(3):
            with portal_store.db() as c:
                c.execute("UPDATE recruitment_outbox SET due=0")
            self.assertTrue(portal_mail.tick())
        self.assertEqual(self.c.get("me/email").json()["latest"],"failed")
        self.assertFalse(portal_mail.tick())
