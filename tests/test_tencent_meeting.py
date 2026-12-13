import base64
import hashlib
import hmac
import json
import os
import unittest
from unittest.mock import patch

import httpx

from app import tencent_meeting as meeting


class MeetingTest(unittest.TestCase):
    @patch.dict(os.environ, {"TENCENT_MEETING_"+k:k for k in
                            ("USER_ID","SDK_ID","APP_ID","SECRET_ID","SECRET_KEY","REVIEWER_ID")})
    @patch.dict(os.environ, {"TENCENT_MEETING_TOKEN":""})
    @patch("app.tencent_meeting.httpx.post")
    def test_signed_create(self, post):
        self.assertFalse(meeting.enabled("another reviewer"))
        self.assertTrue(meeting.enabled("REVIEWER_ID"))
        link = "https://meeting.tencent.com/dm/test"
        post.return_value = httpx.Response(200, request=httpx.Request("POST","https://api.meeting.qq.com"),
                                           json={"meeting_info_list":[{"join_url":link}]})
        self.assertEqual(meeting.create(2000000000),link)
        payload = post.call_args.kwargs
        headers = payload["headers"]
        self.assertEqual(headers["X-TC-Registered"],"1")
        self.assertEqual(json.loads(payload["content"])["end_time"],"2000002700")
        canonical = "&".join(f"{k}={headers[k]}" for k in ["X-TC-Key","X-TC-Nonce","X-TC-Timestamp"])
        signed = "\n".join(["POST",canonical,"/v1/meetings",payload["content"]])
        self.assertEqual(base64.b64decode(headers["X-TC-Signature"]).decode(),
                         hmac.new(b"SECRET_KEY",signed.encode(),hashlib.sha256).hexdigest())

    @patch.dict(os.environ, {"TENCENT_MEETING_TOKEN":"sample","TENCENT_MEETING_REVIEWER_ID":"reviewer"})
    @patch("app.tencent_meeting.httpx.post")
    def test_personal_booking(self, post):
        self.assertTrue(meeting.enabled("reviewer"))
        self.assertFalse(meeting.enabled("other"))
        link = "https://meeting.tencent.com/dm/example"
        post.return_value.json.return_value = {"result":{"content":[{"text":json.dumps({"data":{"join_url":link}})}]}}
        self.assertEqual(meeting.create(2000000000),link)
        self.assertEqual(post.call_args.kwargs["json"]["params"]["name"],"schedule_meeting")
        post.return_value.json.return_value = {"result":{"isError":True}}
        with self.assertRaises(ValueError):
            meeting.create(2000000000)

    @patch.dict(os.environ, {"TENCENT_MEETING_TOKEN":"sample"})
    @patch("app.tencent_meeting.httpx.post")
    def test_opt_in_and_identity(self,post):
        link="https://meeting.tencent.com/dm/example"
        info={"meeting_id":"456","join_url":link}
        body=json.dumps({"meeting_info_list":[info]})
        post.return_value.json.return_value={"result":{"content":[{"text":json.dumps({"data":{"body":body}})}]}}
        self.assertEqual(meeting.create(2000000000,record=True),(link,"456"))
        self.assertEqual(post.call_args.kwargs["json"]["params"]["arguments"]["auto_record_type"],"cloud")
        self.assertEqual(meeting.create(2000000000),link)
        self.assertEqual(post.call_args.kwargs["json"]["params"]["arguments"]["auto_record_type"],"none")

    def test_transcript_ownership_and_incomplete(self):
        from app import meeting_review as m
        data={"meeting_id":"456","record_file_id":"789"}
        paragraph={"pid":"0","start_time":7000,"sentences":[{"words":[{"text":"Hello"}]}]}
        with patch.object(m,"call",side_effect=[data,{"paragraphs":[paragraph]}]):
            self.assertEqual(m.transcript("456")[0]["seconds"],7)
        with patch.object(m,"call",return_value=data):
            with self.assertRaises(ValueError):
                m.transcript("321")
        with patch.object(m,"call",side_effect=[data,{"paragraphs":[paragraph],"is_transcripts_complete":False}]):
            with self.assertRaises(ValueError):
                m.transcript("456")

    @patch.dict(os.environ, {"TENCENT_MEETING_TOKEN":"sample"})
    @patch("app.tencent_meeting.httpx.post")
    def test_quota(self,post):
        from app import meeting_review as m
        post.return_value.json.return_value={"result":{"content":[{"text":json.dumps({"data":{"status_code":400,
            "body":json.dumps({"error_info":{"error_code":500246}})}})}]}}
        with self.assertRaises(meeting.QuotaError):
            m.call("get_records_list",meeting_id="1")
