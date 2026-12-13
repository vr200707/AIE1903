"use client";

import Image from "next/image";
import {portal} from "@/lib/portal";
import { useEffect, useRef, useState } from "react";

const reviewerExamples = [
  { file: "market", width: 1440, height: 900, alt: "Candidate Market with View résumé, Save, and Send contact invitation actions." },
  { file: "contact-invitation", width: 1440, height: 900, alt: "Recruitment progress shows each candidate and the stage reached after a contact invitation." },
  { file: "profile", width: 1440, height: 900, alt: "The candidate Profile shows résumé analysis and an Overview score." },
  { file: "written-answers", width: 1440, height: 900, alt: "The reviewer can read the candidate’s written answers in the interview workflow." },
  { file: "confirmed-interview", width: 1440, height: 900, alt: "A confirmed in-person interview shows the agreed time and location." },
];

const candidateExamples = [
  { file: "resumes", width: 1072, height: 330, alt: "The Candidate workspace shows saved résumés and the Upload résumé form." },
  { file: "contact-invitation", width: 1072, height: 211, alt: "A contact invitation with Accept contact invitation and Decline options." },
  null,
  { file: "written-answers", width: 1072, height: 355, alt: "An interview workflow with written question fields and a Submit answers button." },
  { file: "interview-invitation", width: 1072, height: 248, alt: "The proposed interview time and location with an Accept interview invitation button." },
];

const stepsByRole = {
  reviewer: [
    ["Browse Market", "View basic details and résumés. Save packages you want to revisit."],
    ["Send a contact invitation", "Invite the candidate for a specific résumé. Track the invitation under Recruitment progress. After acceptance, use Messages for your private conversation."],
    ["Review the profile", "Open the profile from Market at any time. Candidate explanations appear beside the original analysis."],
    ["Confirm written questions", "After contact is accepted, open Interview to finalize the questions and review the candidate’s answers."],
    ["Offer interview times", "Choose up to five times and paste a meeting link or enter a room. The candidate confirms one slot."],
  ],
  candidate: [
    ["Add résumés", "Manage several résumés under one account and keep your personal details up to date."],
    ["Respond to an invitation", "Open Recruitment progress to review the sender and résumé. After accepting, use Messages to start the conversation."],
    ["Explain your profile", "Open a profile under My résumés. Use Explain to publish a clarification with an optional link or attachment."],
    ["Submit written answers", "When your reviewer publishes questions, open Interview to answer and submit them."],
    ["Choose an interview time", "Confirm one open slot, then add the appointment to your calendar. Online meetings have a join button."],
  ],
};

type GuidePreference={hidden:boolean;show_automatically:boolean};

export default function RecruitmentGuide({role}: {role: "candidate" | "reviewer"}) {
  const steps = stepsByRole[role];
  const [stepIndex, setStepIndex] = useState(0);
  const [hideGuide,setHideGuide]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const savedPreference=useRef(false);
  const presentation=useRef<Promise<GuidePreference>|null>(null);
  const step = steps[stepIndex];
  const example = stepIndex===0||stepIndex===4?null:(role==="reviewer"?reviewerExamples:candidateExamples)[stepIndex];
  const isLastStep = stepIndex === steps.length - 1;
  const stepContent = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active=true;
    presentation.current??=portal<GuidePreference>("/me/recruitment-guide/presentation","POST");
    presentation.current.then(result=>{
      if(!active)return;
      savedPreference.current=result.hidden;
      setHideGuide(result.hidden);
      if(result.show_automatically && !dialog.current?.open)dialog.current?.showModal();
    }).catch(()=>{});
    return ()=>{active=false;};
  },[]);
  function open() {
    setStepIndex(0);
    setHideGuide(savedPreference.current);
    setError("");
    if(!dialog.current?.open)dialog.current?.showModal();
  }

  function moveStep(direction: -1 | 1) {
    setStepIndex(index => Math.max(0, Math.min(index + direction, steps.length - 1)));
    if (stepContent.current) stepContent.current.scrollTop = 0;
  }

  async function dismiss() {
    if(saving)return;
    if(hideGuide!==savedPreference.current){
      setSaving(true);
      setError("");
      try{
        await portal("/me/recruitment-guide","PUT",{hidden:hideGuide});
        savedPreference.current=hideGuide;
      }catch(error){
        setError(error instanceof Error?error.message:"Could not save your guide preference. Try again.");
        return;
      }finally{
        setSaving(false);
      }
    }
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
        <button autoFocus onClick={dismiss} aria-label="Close guide" disabled={saving} className="rounded-full border border-ink/20 px-3 py-1">×</button>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm text-ink/75">
        <input type="checkbox" checked={hideGuide} disabled={saving} onChange={event=>setHideGuide(event.target.checked)} className="accent-accent"/>
        Don’t show this guide again
      </label>
      {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
      <div ref={stepContent} className="mt-5 max-h-[54dvh] min-h-0 overflow-y-auto">
        <div aria-live="polite" aria-atomic="true">
          <h3 className="text-lg font-semibold">{step[0]}</h3>
          <p className="mt-1.5 text-sm leading-6 text-ink/75">{step[1]}</p>
        </div>
        {example&&<Image key={example.file} src={`/screenshots/${role}-guide/${example.file}.webp`} alt={example.alt}
          width={example.width} height={example.height} unoptimized
          className="mt-4 h-auto w-full rounded-xl border border-ink/10" />}
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 border-t border-ink/10 pt-4">
        <span className="text-sm tabular-nums text-ink/70">Step {stepIndex + 1} of {steps.length}</span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={stepIndex === 0} onClick={() => moveStep(-1)}
            className="rounded-full border border-ink/20 px-4 py-2 text-sm hover:bg-ink/5 disabled:opacity-40">Back</button>
          <button type="button" disabled={saving} onClick={isLastStep ? dismiss : () => moveStep(1)}
            className="rounded-full bg-ink px-5 py-2 text-sm text-white hover:bg-ink/90">{isLastStep ? "Got it" : "Next"}</button>
        </div>
      </div>
    </dialog>
  </>;
}
