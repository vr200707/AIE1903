"use client";

import { useState } from "react";
import { card, outline, portal } from "@/lib/portal";

type FollowUps = { mode: "ai" | "rules"; questions: {id: string; claim: string; question: string}[] };

export default function InterviewFollowUps({ root }: { root: string }) {
  const [result, setResult] = useState<FollowUps>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      setResult(await portal<FollowUps>(root + "/recruitment/follow-ups", "POST"));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load follow-up questions.");
    } finally {
      setBusy(false);
    }
  }
  return <div className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">In-person interview follow-up questions</h3>
      <button type="button" className={outline} disabled={busy} onClick={() => void load()}>
        {busy ? "Preparing questions…" : result ? "Refresh follow-up suggestions" : "Get follow-up suggestions"}
      </button>
    </div>
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    {result && (result.questions.length > 0 ? <>
      <p role="status" className="text-sm text-ink/75">{result.mode === "ai" ? "AI suggestions" : "Rule-based suggestions"}</p>
      <ol className="list-decimal space-y-2 pl-5">
        {result.questions.map(item => <li key={item.id}>
          <p>{item.question}</p>
          <p className="text-xs text-ink/75">{item.claim}</p>
        </li>)}
      </ol>
    </> : <p role="status" className="text-sm text-ink/75">No source gaps suggested for follow-up.</p>)}
  </div>;
}
