"use client";

import {useEffect, useId, useRef, useState, type FormEvent} from "react";
import {input, outline, pill, portal} from "@/lib/portal";

export type EvidenceState = "pending" | "resubmit" | "submitted" | "verified" | "unverifiable";
export type Message = {
  id: number;
  sender: string;
  body: string;
  created: string;
  evidence_quote?: string | null;
  evidence_state?: EvidenceState | null;
  evidence_url?: string | null;
  evidence_image?: string | null;
};

export default function EvidenceReplyDialog({request, onClose, onReply}: {
  request: Message;
  onClose: () => void;
  onReply: (message: Message, state: EvidenceState) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [method, setMethod] = useState<"link" | "image">("link");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(data: FormData) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await portal<{message: Message; state: EvidenceState}>(
        `/messages/evidence/${request.id}/respond`, "POST", data,
      );
      onReply(response.message, response.state);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit the evidence.");
    } finally {
      setBusy(false);
    }
  }

  function sendEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(new FormData(event.currentTarget));
  }

  function sendUnavailable() {
    const data = new FormData();
    data.set("unavailable", "true");
    void submit(data);
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl border border-ink/15 bg-[#f3f8fc] p-5 text-ink shadow-2xl backdrop:bg-ink/45 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-lg font-semibold">Provide supporting evidence</h2>
        <button type="button" disabled={busy} onClick={onClose} className={outline}>Close</button>
      </div>
      <blockquote className="mt-4 max-h-32 overflow-y-auto break-words rounded-lg bg-ink/[0.04] px-3 py-2 text-sm">
        {request.evidence_quote}
      </blockquote>
      <form className="mt-4 space-y-4" onSubmit={sendEvidence}>
        <fieldset disabled={busy} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <legend className="mb-2 font-medium">Choose one way to provide evidence</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="method" checked={method==="link"} onChange={()=>setMethod("link")}/> Link
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="method" checked={method==="image"} onChange={()=>setMethod("image")}/> Image
          </label>
        </fieldset>
        {method==="link"
          ? <label className="block">Evidence URL<input type="url" name="url" className={input} placeholder="https://" maxLength={2048} required disabled={busy}/></label>
          : <label className="block">Supporting image<input type="file" name="image" className={input} accept="image/png,image/jpeg,image/webp" required disabled={busy}/></label>}
        {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={pill} disabled={busy}>Submit evidence</button>
          <button type="button" className={outline} disabled={busy} onClick={sendUnavailable}>Unable to provide evidence</button>
        </div>
      </form>
    </dialog>
  );
}
