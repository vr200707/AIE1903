"""Opt-in integration check. Only the synthetic PDF below goes to the configured provider."""
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openai import OpenAI
from reportlab.pdfgen.canvas import Canvas

from app import extractor, llm, portal_api, portal_store, portal_worker, scorer


@unittest.skipUnless(os.getenv("RUN_LIVE_PROFILE_RETRY") == "1", "uses live model credits")
class LiveProfileRetry(unittest.TestCase):
    def test_retry_after_endpoint_repair(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for module in (portal_api, portal_store):
            self.enterContext(patch.object(module, "ROOT", root))
        for module, name in ((extractor, "extraction"), (scorer, "scoring")):
            self.enterContext(patch.object(module, "CACHE_DIR", root / name))
        portal_store.initialize()
        app = FastAPI()
        app.include_router(portal_api.router)
        client = self.enterContext(TestClient(app))
        buf = io.BytesIO()
        pdf = Canvas(buf)
        pdf.drawString(60, 720, "Avery Example - fictional CV for software testing")
        pdf.drawString(60, 700, "Research interests: robotics, sensors. Skills: Python.")
        pdf.save()
        form = dict(role="candidate", name="Avery Example", email="synthetic@example.test",
                    password="example-password", phone="000", school="Synthetic", degree="MSc", stage="Studying")
        client.post("/api/portal/register", data=form,
                    files={"cv": ("synthetic.pdf", buf.getvalue(), "application/pdf")}).raise_for_status()
        pkg, = client.get("/api/portal/packages").json()
        path = f"/api/portal/packages/{pkg['id']}"
        with OpenAI(api_key="unused", base_url="http://127.0.0.1:1", max_retries=0, timeout=1) as offline:
            with patch.object(llm, "_client", offline):
                self.assertTrue(portal_worker.analyze_one())
        failure = client.get(path + "/analysis").json()
        self.assertEqual(failure["status"], "failed")
        self.assertRegex(failure["error"]["detail"], r"could not reach|timed out")
        self.assertTrue(client.post(path + "/analyze").json()["queued"])
        self.assertTrue(portal_worker.analyze_one())
        result = client.get(path + "/analysis").json()
        self.assertEqual(result["status"], "completed", result.get("error"))
        self.assertIn("Avery", result["candidate"]["basic_info"]["name"])
        self.assertIsNotNone(result["assessment"]["overall"])
