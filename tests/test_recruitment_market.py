import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import portal_store
from app.main import app


class RecruitmentMarketTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(portal_store, "ROOT", directory))
        portal_store.initialize()
        with portal_store.db() as conn:
            for role in ("candidate", "reviewer", "outsider"):
                account = portal_store.create_account(
                    conn, email=f"{role}@example.test", password="example-password",
                    role="reviewer" if role == "outsider" else role, name=role,
                    phone="12345", school="Example", degree="MSc", stage="Seeking work",
                )
                if role == "candidate":
                    self.candidate = account["id"]
            conn.execute("INSERT INTO packages(id,owner,filename) VALUES ('cv',?,'resume.pdf')", (self.candidate,))
        self.clients = {}
        for role in ("candidate", "reviewer", "outsider"):
            client = TestClient(app)
            self.addCleanup(client.close)
            response = client.post("/api/portal/login", json={
                "role": "reviewer" if role == "outsider" else role,
                "email": f"{role}@example.test", "password": "example-password",
            })
            response.raise_for_status()
            self.clients[role] = client
        reviewer = self.get("reviewer", "/me")
        self.company = {
            "code": "lab", "name": "Example Lab", "website": "https://example.test",
            "positions": [
                {"title": "Data Scientist", "description": "Modeling", "work_mode": "remote",
                 "required_skills": ["Python", "SQL"]},
                {"title": "Research Scientist", "description": "Studies", "work_mode": "remote"},
                {"title": "Data Analyst", "description": "On-site", "work_mode": "onsite"},
            ],
            "reviewer_ids": [reviewer["id"]],
        }
        self.clients["reviewer"].post("/api/portal/companies", json=self.company).raise_for_status()

    def get(self, role, path):
        response = self.clients[role].get("/api/portal" + path)
        response.raise_for_status()
        return response.json()

    def test_two_way_recommendations_and_job_specific_journeys(self):
        candidate = self.clients["candidate"]
        reviewer = self.clients["reviewer"]
        outsider = self.clients["outsider"]
        self.assertEqual(self.get("candidate", "/market")["recommendations"], [])
        prefs = {"titles": ["Data Scientist", "Research Scientist"], "skills": ["python"], "work_modes": ["remote"]}
        candidate.put("/api/portal/me/matching", json=prefs).raise_for_status()
        matches = self.get("candidate", "/market")["recommendations"]
        self.assertEqual([row["title"] for row in matches], ["Data Scientist", "Research Scientist"])
        self.assertEqual(matches[0]["unconfirmed_skills"], ["SQL"])
        job, other_job = [row["position_id"] for row in matches]

        reviewer_market = self.get("reviewer", "/market")["positions"]
        self.assertEqual(reviewer_market[0]["recommendations"][0]["package_id"], "cv")
        self.assertEqual(self.get("outsider", "/market")["positions"], [])
        for enabled in ("true", "false"):
            reviewer.put(f"/api/portal/packages/cv/favorite?enabled={enabled}").raise_for_status()
        applied = candidate.post(f"/api/portal/market/positions/{job}/apply", json={"package_id": "cv"})
        applied.raise_for_status()
        contact = applied.json()["id"]
        self.assertEqual(candidate.post(f"/api/portal/market/positions/{job}/apply", json={"package_id": "cv"}).json()["id"], contact)
        self.assertEqual(outsider.post(f"/api/portal/market/positions/{job}/invite", json={"package_id": "cv"}).status_code, 404)
        self.assertEqual(reviewer.post(f"/api/portal/market/positions/{job}/invite", json={"package_id": "cv"}).json()["id"], contact)
        self.assertEqual(candidate.post(f"/api/portal/contacts/{contact}/respond?accept=true").status_code, 403)
        reviewer.post(f"/api/portal/contacts/{contact}/respond?accept=true").raise_for_status()
        updated = self.get("candidate", "/contacts")[0]
        self.assertEqual((updated["progress"], updated["position_title"]), ("preparing_questions", "Data Scientist"))
        details = self.get("candidate", f"/contacts/{contact}/company")
        self.assertEqual(details["positions"], [{"title": "Data Scientist", "description": "Modeling"}])

        invite = reviewer.post(f"/api/portal/market/positions/{other_job}/invite", json={"package_id": "cv"})
        invite.raise_for_status()
        self.assertNotEqual(invite.json()["id"], contact)
        incoming = next(row for row in self.get("candidate", "/contacts") if row["id"] == invite.json()["id"])
        self.assertEqual(incoming["status"], "pending")
        candidate.post(f"/api/portal/contacts/{invite.json()['id']}/respond?accept=false").raise_for_status()
        self.assertEqual(len(self.get("candidate", "/contacts")), 2)

    def test_position_keeps_identity_when_edited_or_reordered(self):
        positions = self.get("reviewer", "/companies/workspace")[0]["positions"]
        first = positions[0]["id"]
        positions[0]["title"] = "Senior Data Scientist"
        response = self.clients["reviewer"].put("/api/portal/companies/lab", json={
            **self.company, "positions": positions[::-1],
        })
        response.raise_for_status()
        self.assertEqual(self.get("reviewer", "/companies/workspace")[0]["positions"][-1]["id"], first)


    def test_invite_after_upgrading_position_contacts_without_snapshot(self):
        with portal_store.db() as conn:
            conn.execute("ALTER TABLE contacts DROP COLUMN position_snapshot")
        portal_store.initialize()
        portal_store.initialize()
        job = self.get("reviewer", "/market")["positions"][0]
        path = f"/api/portal/market/positions/{job['position_id']}/invite"
        invite = self.clients["reviewer"].post(path, json={"package_id": "cv"})
        invite.raise_for_status()
        self.assertTrue(invite.json()["created"])
        retry = self.clients["reviewer"].post(path, json={"package_id": "cv"})
        self.assertEqual(retry.json()["id"], invite.json()["id"])
        self.assertFalse(retry.json()["created"])
        with portal_store.db() as conn:
            snapshot = conn.execute("SELECT position_snapshot FROM contacts WHERE id=?", (invite.json()["id"],)).fetchone()[0]
            self.assertIn(job["title"], snapshot)

    def test_legacy_contact_and_references_survive_migration(self):
        reviewer = self.get("reviewer", "/me")["id"]
        with portal_store.db() as conn:
            conn.execute("PRAGMA foreign_keys=OFF")
            conn.execute("DROP TABLE contacts")
            conn.execute("""CREATE TABLE contacts (
                id TEXT PRIMARY KEY, reviewer TEXT NOT NULL REFERENCES accounts(id),
                package TEXT NOT NULL REFERENCES packages(id), status TEXT NOT NULL DEFAULT 'pending',
                activity TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, case_id TEXT, interview_at TEXT, location TEXT,
                booked INTEGER NOT NULL DEFAULT 0, UNIQUE(reviewer, package)
            )""")
            conn.execute("INSERT INTO contacts(id,reviewer,package,status) VALUES ('old',?,'cv','accepted')", (reviewer,))
            conn.execute("INSERT INTO messages(contact,sender,body) VALUES ('old',?,'Legacy message')", (reviewer,))
            conn.execute("INSERT INTO ratings(contact,rating) VALUES ('old',7)")
        portal_store.initialize()
        portal_store.initialize()
        with portal_store.db() as conn:
            self.assertIsNone(conn.execute("PRAGMA foreign_key_check").fetchone())
            self.assertEqual(conn.execute("SELECT rating FROM ratings WHERE contact='old'").fetchone()[0], 7)
        self.assertEqual(self.get("reviewer", "/contacts/old/messages")[0]["body"], "Legacy message")
        self.assertEqual(self.get("candidate", "/contacts")[0]["initiated_by"], "reviewer")


    def test_structured_legacy_and_market_requests_share_the_position(self):
        reviewer = self.clients["reviewer"]
        candidate = self.clients["candidate"]
        prefs = {"titles": ["Data Scientist", "Research Scientist"]}
        candidate.put("/api/portal/me/matching", json=prefs).raise_for_status()
        positions = self.get("reviewer", "/market")["positions"]
        legacy_request = {"company_code": "lab", "company_description": "Example Lab",
                          "positions": [{"index": 0, "title": "Data Scientist", "description": "Modeling"}]}
        legacy = reviewer.post("/api/portal/packages/cv/invite", json=legacy_request)
        legacy.raise_for_status()
        match = next(row for row in self.get("candidate", "/market")["recommendations"] if row["title"] == "Data Scientist")
        self.assertEqual(match["contact_id"], legacy.json()["id"])
        same = candidate.post(f"/api/portal/market/positions/{positions[0]['position_id']}/apply", json={"package_id": "cv"})
        self.assertEqual(same.json()["id"], legacy.json()["id"])

        second = positions[1]
        applied = candidate.post(f"/api/portal/market/positions/{second['position_id']}/apply", json={"package_id": "cv"})
        applied.raise_for_status()
        legacy_request["positions"] = [{"index": 1, "title": "Research Scientist", "description": "Studies"}]
        retry = reviewer.post("/api/portal/packages/cv/invite", json=legacy_request)
        retry.raise_for_status()
        self.assertEqual(retry.json()["id"], applied.json()["id"])
        self.assertEqual(len(self.get("candidate", "/contacts")), 2)
