"use client";

import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {Suspense, useEffect, useState} from "react";
import {useWorkspaceAccount} from "@/components/PortalGate";
import {portal} from "@/lib/portal";
import AvatarGallery from "./AvatarGallery";
import ImportedAvatar from "./ImportedAvatar";
import {avatarAssets, useCareerModel} from "./useCareerModel";

type Contact={id:string; candidate_name:string; status:string};

function ModelWorkspace() {
  const account=useWorkspaceAccount();
  const requested=useSearchParams().get("contact");
  const [contacts,setContacts]=useState<Contact[]>();
  const [error,setError]=useState("");
  useEffect(()=>{
    if(account.role!=="reviewer") return;
    let active=true;
    portal<Contact[]>("/contacts").then(list=>{if(active)setContacts(list);})
      .catch(()=>{if(active)setError("Could not load connected candidates.");});
    return ()=>{active=false;};
  },[account.role]);
  const candidates=contacts?.filter(contact=>contact.status==="accepted") ?? [];
  const contact=requested
    ? candidates.find(candidate=>candidate.id===requested)
    : candidates.find(candidate=>candidate.candidate_name==="Yucheng Lin") ?? candidates[0];
  const snapshot=useCareerModel(contact?.id);
  if(!contact) return <main className="p-8 text-ink">
    <Link href="/recruitment?tab=progress" className="underline">Back to candidate progress</Link>
    <p className="mt-4">{error || (contacts?"No connected résumé is available.":"Loading career model…")}</p>
  </main>;
  const model=snapshot?.model;
  const resume=model?.resume;
  const fallbackCard = {
    title: "Résumé", items: [],
    summary: resume?.analysisStatus === "ready"
      ? "Open the source résumé to review the candidate’s experience."
      : "Analyze this résumé in Recruitment to show its details here.",
  };
  return <main className="min-h-screen bg-[#edf4f8] px-5 py-7 text-[#132c42] md:px-9 lg:px-10">
    <div className="mx-auto max-w-[1440px]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#c8d8e3] pb-4">
        <Link className="text-sm font-medium text-[#236279] hover:underline" href={`/recruitment?contact=${encodeURIComponent(contact.id)}`}>← Back to candidate profile</Link>
        <nav aria-label="Candidates" className="flex flex-wrap gap-2">
          {candidates.map(c=><Link key={c.id} aria-current={contact.id===c.id?"page":undefined} href={`/career-model?contact=${c.id}`} className={`rounded-full border px-4 py-2 text-sm transition ${contact.id===c.id?"border-[#173951] bg-[#173951] text-white":"border-[#c2d5e3] hover:bg-white"}`}>{c.candidate_name}</Link>)}
        </nav>
      </div>
      <header className="py-7 sm:py-9">
        <p className="text-sm font-medium text-[#37647b]">Career model · Interactive résumé</p>
        <h1 className="mt-2 font-display text-[clamp(2.5rem,5.5vw,5.5rem)] leading-[.98] tracking-[-.045em]">{contact.candidate_name}</h1>
        {resume?.subtitle && <p className="mt-3 text-lg text-[#49677c]">{resume.subtitle}</p>}
      </header>
      {model && resume
        ? <AvatarGallery key={contact.id} sections={resume.displayCards.length ? resume.displayCards : [fallbackCard]}
            candidateId={contact.id} sourcePDF={resume.sourcePDF}
            renderModel={(pose,pointer)=><ImportedAvatar url={avatarAssets[model.candidate.avatarModelId]} pose={pose} pointer={pointer}/>}/>
        : <p role="status">{snapshot?.error || "Loading avatar…"}</p>}
      {resume?.isSample && <p className="mt-4 text-xs text-[#49677c]">Experiences are curated from this fictional sample résumé.</p>}
    </div>
  </main>;
}

export default function CareerModel() {
  return <Suspense><ModelWorkspace/></Suspense>;
}
