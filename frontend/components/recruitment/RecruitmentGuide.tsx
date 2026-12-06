"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const reviewerExamples = [
  { file: "market", alt: "Candidate Market with View résumé, Save, and Send contact invitation actions." },
  { file: "contact-invitation", alt: "Recruitment progress shows each candidate and the stage reached after a contact invitation." },
  { file: "profile", alt: "The candidate Profile shows résumé analysis and an Overview score." },
  { file: "written-answers", alt: "The reviewer can read the candidate’s written answers in the interview workflow." },
  { file: "confirmed-interview", alt: "A confirmed in-person interview shows the agreed time and location." },
];

const stepsByRole = {
  reviewer: [
    ["Browse Market", "View basic details and résumés. Save packages you want to revisit."],
    ["Send a contact invitation", "Invite the candidate for a specific résumé. Track the invitation under Recruitment progress. After acceptance, use Messages for your private conversation."],
    ["Review the profile", "Analyze the résumé, talk to the candidate, and verify any supporting evidence. Company activity shows progress without sharing messages."],
    ["Start recruitment", "When ready, start a case, finalize the questions, and review the candidate’s written answers."],
    ["Send an in-person interview invitation", "Choose a date, time and location. The candidate confirms the appointment."],
  ],
  candidate: [
    ["Add résumés", "Manage several résumés under one account and keep your personal details up to date."],
    ["Respond to an invitation", "Open Recruitment progress to review the sender and résumé. After accepting, use Messages to start the conversation."],
    ["Provide supporting evidence", "When a claim needs evidence, add a link or image. If you cannot substantiate it, mark it as unavailable."],
    ["Submit written answers", "After the reviewer starts recruitment and finalizes questions, answer and submit them here."],
    ["Confirm the in-person interview", "Check the time and location proposed by your reviewer, then accept the invitation."],
  ],
};

export default function RecruitmentGuide({role}: {role?: "candidate" | "reviewer"}) {
  const seenKey = role ? "aie1903-recruitment-guide-v2-"+role : "";
  const steps = role ? stepsByRole[role] : [];
  const reviewer = role === "reviewer";
  const [stepIndex, setStepIndex] = useState(0);
  const step = reviewer ? stepsByRole.reviewer[stepIndex] : undefined;
  const example = reviewerExamples[stepIndex];
  const isLastStep = stepIndex === steps.length - 1;
  const stepContent = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (seenKey && !localStorage.getItem(seenKey)) dialog.current?.showModal();
  }, [seenKey]);
  function open() {
    setStepIndex(0);
    dialog.current?.showModal();
  }

  function moveStep(direction: -1 | 1) {
    setStepIndex(index => Math.max(0, Math.min(index + direction, steps.length - 1)));
    if (stepContent.current) stepContent.current.scrollTop = 0;
  }

  function dismiss() {
    localStorage.setItem(seenKey, "1");
    dialog.current?.close();
    trigger.current?.focus();
  }
  return <>
    <button ref={trigger} onClick={open} className="rounded-full border border-ink/20 glass-bg px-4 py-2 text-sm hover:border-accent/50 hover:text-accent">How it works</button>
    <dialog ref={dialog} aria-labelledby="recruitment-guide-title" onCancel={event=>{event.preventDefault();dismiss();}}
      onClick={event=>{if(event.target===dialog.current){const rect=dialog.current.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dismiss();}}}
      className="fixed inset-0 m-auto max-h-[86vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-ink/15 bg-[#f3f8fc] p-6 text-ink shadow-2xl backdrop:bg-ink/50 sm:p-8">
      <div className="flex items-start justify-between gap-4">
        <h2 id="recruitment-guide-title" className="font-display text-2xl font-light">How recruitment works</h2>
        <button autoFocus onClick={dismiss} aria-label="Close guide" className="rounded-full border border-ink/20 px-3 py-1">×</button>
      </div>
      {step ? (
        <>
          <div ref={stepContent} className="mt-5 max-h-[54dvh] min-h-0 overflow-y-auto">
            <div aria-live="polite" aria-atomic="true">
              <h3 className="text-lg font-semibold">{step[0]}</h3>
              <p className="mt-1.5 text-sm leading-6 text-ink/75">{step[1]}</p>
            </div>
            <Image key={example.file} src={`/screenshots/reviewer-guide/${example.file}.webp`} alt={example.alt}
              width={1440} height={900} unoptimized
              className="mt-4 h-auto w-full rounded-xl border border-ink/10" />
          </div>
          <div className="mt-5 flex items-center justify-between gap-3 border-t border-ink/10 pt-4">
            <span className="text-sm tabular-nums text-ink/70">Step {stepIndex + 1} of {steps.length}</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={stepIndex === 0} onClick={() => moveStep(-1)}
                className="rounded-full border border-ink/20 px-4 py-2 text-sm hover:bg-ink/5 disabled:opacity-40">Back</button>
              <button type="button" onClick={isLastStep ? dismiss : () => moveStep(1)}
                className="rounded-full bg-ink px-5 py-2 text-sm text-white hover:bg-ink/90">{isLastStep ? "Got it" : "Next"}</button>
            </div>
          </div>
        </>
      ) : <>
      <p className="mt-2 text-sm leading-6 text-ink/75">Recruitment connects résumé discovery, private messages, written questions, and in-person interview invitations.</p>
      <ol className="mt-6 space-y-4">{steps.map(([title,body],i)=><li key={title} className="flex gap-4">
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/12 font-display text-sm text-accent">{i+1}</span>
        <div><h3 className="font-medium">{title}</h3><p className="mt-1 text-sm leading-6 text-ink/75">{body}</p></div>
      </li>)}</ol>
      <div className="mt-6 flex justify-end"><button onClick={dismiss} className="rounded-full bg-ink px-6 py-2.5 text-sm text-white">Got it</button></div>
      </>}
    </dialog>
  </>;
}
