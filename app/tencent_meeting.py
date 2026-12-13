"""Tencent Meeting personal MCP and enterprise AK/SK adapters. Never retry an ambiguous creation."""
from datetime import datetime, timezone, timedelta
import re
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from urllib.parse import urlsplit

import httpx

AUTO = "Tencent Meeting · automatic"
PENDING = "Tencent Meeting · reserving"
FAILED = "Tencent Meeting · link needed"


def enabled(reviewer):
    if not reviewer or reviewer != os.getenv("TENCENT_MEETING_REVIEWER_ID"):
        return False
    return bool(os.getenv("TENCENT_MEETING_TOKEN")) or all(
        os.getenv("TENCENT_MEETING_" + key) for key in ("APP_ID", "SDK_ID", "SECRET_ID", "SECRET_KEY", "USER_ID")
    )


class QuotaError(ValueError):
    pass


def create_personal(start, token, record=False):
    local = datetime.fromtimestamp(start, timezone(timedelta(hours=8)))
    args = {"auto_record_type":"cloud" if record else "none", "subject": "Recruitment interview", "start_time": local.isoformat(),
            "end_time": (local + timedelta(minutes=45)).isoformat(), "time_zone":"Asia/Shanghai",
            "_client_info": {"os": "macOS", "agent": "AIE1903", "model": "none"}}
    response = httpx.post("https://mcp.meeting.tencent.com/mcp/wemeet-open/v1",
        headers={"X-Tencent-Meeting-Token":token, "X-Skill-Version":"1.0.0",
                 "Accept":"application/json, text/event-stream"},
        json={"jsonrpc":"2.0", "id":1, "method":"tools/call",
              "params":{"name":"schedule_meeting","arguments":args}}, timeout=15)
    response.raise_for_status()
    result = response.json()["result"]
    if "500246" in json.dumps(result) and "join_url" not in json.dumps(result):
        raise QuotaError("Tencent MCP quota")
    if not result.get("isError"):
        for item in [result.get("structuredContent"), *result.get("content", [])]:
            if not item:
                continue
            data = item.get("text", item)
            if isinstance(data, str):
                try:
                    data = json.loads(data)
                except ValueError:
                    pass
            if isinstance(data, dict):
                data = data.get("data", data)
            if isinstance(data,dict) and "body" in data:
                body=data["body"]
                data=json.loads(body) if isinstance(body,str) else body
            if isinstance(data,dict):
                infos=data.get("meeting_info_list") or [data]
                for info in infos:
                    url=info.get("join_url","")
                    if re.fullmatch(r"https://meeting[.](?:tencent|qq)[.]com/[^\s]+",url):
                        mid=str(info.get("meeting_id",""))
                        return (url,mid if mid.isdigit() else None) if record else url
            match = re.search(r"https://meeting[.](?:tencent|qq)[.]com/[A-Za-z0-9_?&=/%#+.~-]+", json.dumps(data))
            if match:
                return (match.group(),None) if record else match.group()
    raise ValueError("No Tencent meeting link returned")


def create(start, record=False):
    token = os.getenv("TENCENT_MEETING_TOKEN")
    if token:
        return create_personal(start, token, record)
    if record:
        raise ValueError("Cloud recording requires personal MCP")
    env = os.environ
    path = "/v1/meetings"
    timestamp = str(int(time.time()))
    nonce = str(secrets.randbelow(2147483646) + 1)
    key = env["TENCENT_MEETING_SECRET_ID"]
    body = json.dumps({
        "userid": env["TENCENT_MEETING_USER_ID"], "instanceid": 1, "type": 0,
        "subject": "Recruitment interview", "start_time": str(start), "end_time": str(start + 2700),
        "settings": {"auto_record_type": "none"},
    }, separators=(",", ":"))
    signed = f"POST\nX-TC-Key={key}&X-TC-Nonce={nonce}&X-TC-Timestamp={timestamp}\n{path}\n{body}"
    digest = hmac.new(env["TENCENT_MEETING_SECRET_KEY"].encode(), signed.encode(), hashlib.sha256).hexdigest()
    headers = {"Content-Type": "application/json", "X-TC-Key": key, "X-TC-Nonce": nonce,
               "X-TC-Timestamp": timestamp, "X-TC-Registered": "1",
               "AppId": env["TENCENT_MEETING_APP_ID"], "SdkId": env["TENCENT_MEETING_SDK_ID"],
               "X-TC-Signature": base64.b64encode(digest.encode()).decode()}
    response = httpx.post("https://api.meeting.qq.com" + path, content=body, headers=headers, timeout=10)
    response.raise_for_status()
    link = response.json()["meeting_info_list"][0]["join_url"]
    parsed = urlsplit(link)
    if parsed.scheme != "https" or parsed.hostname not in ("meeting.tencent.com", "meeting.qq.com"):
        raise ValueError("Unexpected meeting link")
    return link
