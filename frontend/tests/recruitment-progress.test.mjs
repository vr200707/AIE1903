import assert from "node:assert/strict";
import test from "node:test";
import { recruitmentProgress } from "../lib/recruitment-progress.ts";

test("only the recipient can act on a pending request", () => {
  assert.equal(recruitmentProgress("application_pending", true).action, "Review application");
  assert.equal(recruitmentProgress("application_pending", false).action, undefined);
  assert.equal(recruitmentProgress("invitation_pending", false).action, "Respond to invitation");
  assert.equal(recruitmentProgress("application_declined", true).closed, true);
});

test("progress follows submitted evidence and keeps future stages visible", () => {
  assert.equal(recruitmentProgress("awaiting_answers", false).current, 1);
  assert.equal(recruitmentProgress("interview_invited", false).current, 2);
  assert.equal(recruitmentProgress("interview_confirmed", true).current, 3);
  assert.equal(recruitmentProgress("interview_confirmed", true, [{recordings_submitted: true, revision: 0}]).current, 4);
  assert.equal(recruitmentProgress("interview_confirmed", false, [{recordings_submitted: true, revision: 1}]).current, 5);
});

import {appointmentPhase} from "../lib/recruitment-progress.ts";
test("meeting actions switch at UTC+8 start and the end of the 45 minute slot",()=>{
  const time="2026-12-14T08:00:00+08:00";
  const start=Date.parse("2026-12-14T00:00:00Z");
  assert.equal(appointmentPhase(undefined,start),"unknown");
  assert.equal(appointmentPhase(time,start-3600001),"upcoming");
  assert.equal(appointmentPhase(time,start-3600000),"soon");
  assert.equal(appointmentPhase(time,start),"live");
  assert.equal(appointmentPhase(time,start+2700000),"elapsed");
});
