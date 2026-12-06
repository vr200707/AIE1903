"""Authenticated reviewer client for API contract tests."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import portal_store


def reviewer_client(test, app):
    directory = test.enterContext(TemporaryDirectory())
    test.enterContext(patch.object(portal_store, "ROOT", Path(directory)))
    portal_store.initialize()
    client = TestClient(app)
    test.addCleanup(client.close)
    response = client.post("/api/portal/register", data={
        "role": "reviewer", "name": "Test Reviewer", "email": "reviewer@example.test",
        "company": "sy", "password": "test-reviewer-password",
    })
    response.raise_for_status()
    return client
