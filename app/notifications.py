"""Email outbox and optional SMTP sending for the recruitment workflow.

Without SMTP settings the system only writes observable JSON messages into the
outbox directory.  When a sender account is saved, review requests are also
attempted for real delivery and each outbox item is updated to ``sent`` or
``failed``.  SMTP credentials are stored in a local, git-ignored file and are
never returned through the API.
"""

from __future__ import annotations

import json
import os
import smtplib
import ssl
import threading
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any
from uuid import uuid4


PROJECT_ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_DATA_DIR = Path(
    os.getenv("WORKFLOW_DATA_DIR", str(PROJECT_ROOT / ".cache" / "workflow"))
)
MAIL_OUTBOX_DIR = Path(
    os.getenv(
        "WORKFLOW_MAIL_OUTBOX_DIR",
        str(PROJECT_ROOT / ".cache" / "mail_outbox"),
    )
)
SMTP_SETTINGS_PATH = WORKFLOW_DATA_DIR / "smtp_settings.json"
DEFAULT_FRONTEND_BASE_URL = os.getenv(
    "WORKFLOW_FRONTEND_BASE_URL",
    "http://localhost:3000",
)

_lock = threading.RLock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _id(prefix: str) -> str:
    return prefix + uuid4().hex[:12]


def _write_outbox_item(item: dict[str, Any]) -> dict[str, Any]:
    MAIL_OUTBOX_DIR.mkdir(parents=True, exist_ok=True)
    target = MAIL_OUTBOX_DIR / f"{item['outbox_id']}.json"
    temporary = MAIL_OUTBOX_DIR / f"{item['outbox_id']}.json.tmp"
    with _lock:
        temporary.write_text(
            json.dumps(item, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temporary.replace(target)
    return item


def _read_outbox_item(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _load_smtp_settings() -> dict[str, Any] | None:
    if not SMTP_SETTINGS_PATH.exists():
        return None
    try:
        payload = json.loads(SMTP_SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _normalize_settings(body: dict[str, Any]) -> dict[str, Any]:
    host = str(body.get("smtp_host") or "").strip()
    port = body.get("smtp_port", 587)
    username = str(body.get("username") or "").strip()
    password = str(body.get("password") or "")
    from_email = str(body.get("from_email") or "").strip()
    tls = bool(body.get("tls", True))

    if not host or not username or not from_email or not password:
        raise ValueError(
            "smtp_host, username, password and from_email are required."
        )
    if isinstance(port, bool) or not isinstance(port, int) or not (1 <= port <= 65535):
        raise ValueError("smtp_port must be an integer between 1 and 65535.")
    if "@" not in from_email:
        raise ValueError("from_email must be a valid email address.")
    return {
        "smtp_host": host,
        "smtp_port": port,
        "username": username,
        "password": password,
        "from_email": from_email,
        "tls": tls,
    }


def save_smtp_settings(body: dict[str, Any]) -> dict[str, Any]:
    """Persist one sender account, overwriting the previous one."""
    settings = _normalize_settings(body)
    SMTP_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = SMTP_SETTINGS_PATH.with_suffix(".json.tmp")
    with _lock:
        temporary.write_text(
            json.dumps(settings, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temporary.replace(SMTP_SETTINGS_PATH)
    return get_smtp_settings_masked()


def clear_smtp_settings() -> None:
    with _lock:
        SMTP_SETTINGS_PATH.unlink(missing_ok=True)


def get_smtp_settings_masked() -> dict[str, Any]:
    settings = _load_smtp_settings()
    if settings is None:
        return {
            "configured": False,
            "has_password": False,
            "smtp_host": None,
            "smtp_port": 587,
            "username": None,
            "from_email": None,
            "tls": True,
        }
    return {
        "configured": True,
        "has_password": bool(settings.get("password")),
        "smtp_host": settings.get("smtp_host"),
        "smtp_port": settings.get("smtp_port", 587),
        "username": settings.get("username"),
        "from_email": settings.get("from_email"),
        "tls": bool(settings.get("tls", True)),
    }


def delivery_error(exc):
    stage=getattr(exc,"delivery_stage","connection")
    code=getattr(exc,"smtp_code",None)
    if isinstance(exc,smtplib.SMTPRecipientsRefused):
        stage="recipient"
        code=next((v[0] for v in exc.recipients.values()),None)
    elif isinstance(exc,smtplib.SMTPSenderRefused): stage="sender"
    elif isinstance(exc,smtplib.SMTPDataError): stage="data"
    elif isinstance(exc,smtplib.SMTPAuthenticationError): stage="authentication"
    elif isinstance(exc,ssl.SSLError): stage="TLS"
    hint={"connection":"Check the host, port and network.","TLS":"Check the port, TLS mode and certificate.",
          "authentication":"Check the SMTP username and app password.","sender":"Check the authorized From address.",
          "recipient":"Check the recipient address.","data":"The provider refused the message content.",
          "delivery":"Check the provider's delivery policy."}[stage]
    return f"SMTP {stage} failed"+(f" ({code})" if isinstance(code,int) else "")+". "+hint


def _send_with_settings(
    settings: dict[str, Any],
    *,
    to: str,
    subject: str,
    body_text: str,
) -> None:
    message = EmailMessage()
    message["From"] = settings["from_email"]
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body_text)

    port = int(settings["smtp_port"])
    context = ssl.create_default_context()
    client=None
    stage="connection"
    try:
        client=(smtplib.SMTP_SSL(settings["smtp_host"],port,timeout=20,context=context) if port==465
                else smtplib.SMTP(settings["smtp_host"],port,timeout=20))
        if port != 465 and settings.get("tls", True):
            stage="TLS"
            client.starttls(context=context)
        stage="authentication"
        client.login(settings["username"], settings["password"])
        stage="delivery"
        client.send_message(message)
    except (OSError,smtplib.SMTPException,ValueError) as exc:
        exc.delivery_stage=stage
        raise
    finally:
        # A disconnect after DATA was accepted must not turn a sent item into a retry.
        try:
            if client is not None:
                client.quit()
        except (OSError, smtplib.SMTPException):
            client.close()


def _attempt_send(item: dict[str, Any]) -> dict[str, Any]:
    settings = _load_smtp_settings()
    if settings is None:
        return item
    try:
        _send_with_settings(
            settings,
            to=item["to"],
            subject=item["subject"],
            body_text=item["body_text"],
        )
        item["status"] = "sent"
        item["error"] = None
    except Exception as exc:
        item["status"] = "failed"
        item["error"] = str(exc)
    return item


def queue_review_request(
    *,
    case_id: str,
    reviewer_email: str,
    review_token: str,
    candidate_name: str | None,
    frontend_base_url: str = DEFAULT_FRONTEND_BASE_URL,
) -> dict[str, Any]:
    outbox_id = _id("mail_")
    review_link = (
        f"{frontend_base_url.rstrip('/')}/recruitment/{case_id}/review"
        f"?token={review_token}"
    )
    candidate = candidate_name or "the candidate"
    item = {
        "outbox_id": outbox_id,
        "case_id": case_id,
        "kind": "review_request",
        "to": reviewer_email,
        "subject": "Candidate resume review requested",
        "body_text": (
            f"Please review the resume for {candidate}.\n\n"
            f"Open your review: {review_link}"
        ),
        "status": "queued",
        "error": None,
        "created_at": _now(),
    }
    item = _attempt_send(item)
    return _write_outbox_item(item)


def send_test_email() -> dict[str, Any]:
    settings = _load_smtp_settings()
    if settings is None:
        raise RuntimeError("No SMTP sender account is configured.")
    try:
        _send_with_settings(
            settings,
            to=settings["from_email"],
            subject="AIE1903 recruitment SMTP test",
            body_text="This is a test message from the recruitment workflow.",
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "error": None}


def list_outbox(case_id: str | None = None) -> list[dict[str, Any]]:
    if not MAIL_OUTBOX_DIR.exists():
        return []
    items: list[dict[str, Any]] = []
    for path in sorted(MAIL_OUTBOX_DIR.glob("mail_*.json")):
        item = _read_outbox_item(path)
        if item is None:
            continue
        if case_id and item.get("case_id") != case_id:
            continue
        items.append(item)
    return sorted(
        items,
        key=lambda item: item.get("created_at") or "",
        reverse=True,
    )
