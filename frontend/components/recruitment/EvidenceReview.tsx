"use client";

import Link from "next/link";
import { useState } from "react";
import { card, outline, pill, portal } from "@/lib/portal";
import { Section } from "@/components/Section";
import { ScoreRing } from "@/components/ScoreRing";
import type { EvidenceState } from "./EvidenceReplyDialog";

const competencies = [
  ["research_impact", "Methods and results"],
  ["ownership_leadership", "Personal contribution"],
  ["evidence_clarity", "Validation and reproducibility"],
  ["teaching", "Teaching and mentoring"],
  ["collaboration", "Collaboration"],
] as const;
type Focus = typeof competencies[number][0];
const labels = Object.fromEntries(competencies);

type Gap = {
  id: string;
  claim: string;
  focus: Focus;
  importance?: number;
  importance_reason?: string;
  request_state: EvidenceState | null;
  sources: { source_type?: string; evidence_status: string; excerpt?: string; page?: number }[];
};
type Review = { items: Gap[]; alternatives: Gap[] };

export default function EvidenceReview({ root, packageId }: {
  root: string;
  packageId: string;
}) {
  const [focuses, setFocuses] = useState<Focus[]>(["research_impact", "ownership_leadership", "evidence_clarity"]);
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState<"find" | "rate">();
  const [sending, setSending] = useState<string>();
  const [receipt, setReceipt] = useState<{ id: string; recipient: string }>();
  const [error, setError] = useState("");

  async function generate() {
    const path = root + "/recruitment/evidence-review";
    setBusy("find");
    setError("");
    try {
      const matches = await portal<Review>(path, "POST", { focuses });
      setReview(matches);
      if (matches.items.length) {
        setBusy("rate");
        setReview(await portal<Review>(path, "POST", { focuses, rate_importance: true }));
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not prepare the evidence review.");
    } finally {
      setBusy(undefined);
    }
  }

  function replace(item: Gap, replacementId: string) {
    setReview(current => {
      const replacement = current?.alternatives.find(entry => entry.id === replacementId);
      const selected = current?.items.find(entry => entry.id === item.id);
      if (!current || !selected || selected.request_state || !replacement) return current;
      return {
        ...current,
        items: current.items.map(entry => entry.id === item.id ? replacement : entry),
        alternatives: [...current.alternatives.filter(entry => entry !== replacement), selected],
      };
    });
  }

  async function requestEvidence(item: Gap) {
    setSending(item.id);
    setError("");
    try {
      const response = await portal<{ recipientId: string; state: EvidenceState }>(
        root + "/recruitment/evidence-review/" + encodeURIComponent(item.id) + "/request", "POST",
      );
      const markRequested = (entry: Gap) => entry.id === item.id ? { ...entry, request_state: response.state } : entry;
      setReview(current => current && {
        items: current.items.map(markRequested),
        alternatives: current.alternatives.map(markRequested),
      });
      setReceipt({ id: item.id, recipient: response.recipientId });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not send the evidence request.");
    } finally {
      setSending(undefined);
    }
  }

  return <Section id="evidence-review" title="Interview evidence review">
    <div className="space-y-4">
      <fieldset className="flex flex-wrap gap-x-4 gap-y-2" disabled={!!busy || !!sending}>
        <legend className="mb-2 text-sm font-semibold">Choose 3–5 competencies for this role</legend>
        {competencies.map(([key, label]) => <label className="flex items-center gap-2 text-sm" key={key}>
          <input type="checkbox" className="accent-ink" checked={focuses.includes(key)} onChange={event => {
            setFocuses(event.target.checked ? [...focuses, key] : focuses.filter(item => item !== key));
            setReview(undefined);
          }}/>
          {label}
        </label>)}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={pill} disabled={!!busy || !!sending || focuses.length < 3} onClick={() => void generate()}>
          {busy === "find" ? "Checking the evidence record…" : "Find claims without sources"}
        </button>
        {busy === "rate" && <span className="self-center text-sm text-ink/75" role="status">Rating with DeepSeek…</span>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {review && <>
        <p role="status" className="text-sm text-ink/75">
          {review.items.length
            ? `${review.items.length} ${review.items.length === 1 ? "claim" : "claims"} with no public source found`
            : "No priority claims without sources were found for these competencies."}
        </p>
        {review.items.some(item => item.importance !== undefined) && <details className="text-sm text-ink/75">
          <summary className="cursor-pointer text-accent">How verification priority is scored</summary>
          <p className="mt-2">Start at 1. Add up to 4 points for relevance to the role, 3 for what clarification could change, and 2 for how much supporting evidence is missing. 10 is the highest verification priority.</p>
        </details>}
        <div className="grid gap-3 lg:grid-cols-2">
          {review.items.map(item => {
            const cv = item.sources.find(source => source.source_type === "resume");
            const verification = item.sources.find(source => source.evidence_status === "not_found_public");
            return <article className={card} key={item.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-2">
                  <p className="text-sm font-semibold text-accent">{labels[item.focus]}</p>
                  <h3 className="break-words font-semibold">{item.claim}</h3>
                  <p className="text-sm font-semibold text-ink/75">No public source found</p>
                </div>
                {item.importance !== undefined && <div className="shrink-0" title={item.importance_reason}>
                  <ScoreRing score={item.importance} size={72} stroke={6}
                    label="Verification priority" showLabel={false} variant="credibility"/>
                </div>}
              </div>
              <details className="text-sm">
                <summary className="cursor-pointer text-accent">Résumé excerpt and source check</summary>
                {cv?.excerpt && <blockquote className="my-2 rounded-lg bg-ink/[0.04] px-3 py-2">{cv.excerpt}</blockquote>}
                <a className="link-btn text-accent"
                  href={`/api/portal/packages/${packageId}/pdf${cv?.page ? `#page=${cv.page}` : ""}`}
                  target="_blank" rel="noreferrer">{cv?.page ? `Open résumé · Page ${cv.page}` : "Open résumé"}</a>
                {verification?.excerpt && <p className="mt-2 text-ink/75">{verification.excerpt}</p>}
              </details>
              <div className="flex flex-wrap items-center gap-2">
                {item.request_state
                  ? <span role="status" className="text-sm text-ink/75">
                    {item.request_state === "unverifiable" ? "Candidate unable to provide evidence" : "Evidence requested"}
                  </span>
                  : <button type="button" className={outline} disabled={!!busy || !!sending} onClick={() => void requestEvidence(item)}>
                    {sending === item.id ? "Sending…" : "Request evidence"}
                  </button>}
                {receipt?.id === item.id && <Link className="link-btn text-sm text-accent"
                  href={`/recruitment?conversation=${encodeURIComponent(receipt.recipient)}`}>Open conversation</Link>}
              {!item.request_state && review.alternatives.length > 0 && <select aria-label={`Change evidence for ${item.claim}`} className="w-full max-w-56 rounded-lg border border-ink/20 bg-white px-2 py-1.5 text-sm"
                  value="" disabled={!!busy || !!sending} onChange={event => replace(item, event.target.value)}>
                  <option value="" disabled>Change evidence</option>
                  {review.alternatives.map(entry => <option key={entry.id} value={entry.id}>{entry.claim}</option>)}
              </select>}
              </div>
            </article>;
          })}
        </div>
      </>}
    </div>
  </Section>;
}
