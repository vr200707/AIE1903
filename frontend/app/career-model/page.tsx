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
  const returnContact = contact?.id ?? requested;
  const backHref = returnContact ? `/recruitment?contact=${encodeURIComponent(returnContact)}` : "/recruitment?tab=progress";
  const model=snapshot?.model;
  const resume=model?.resume;
  const fallbackCard = {
    title: "Résumé", items: [],
    summary: resume?.analysisStatus === "ready"
      ? "Open the source résumé to review the candidate’s experience."
      : "Analyze this résumé in Recruitment to show its details here.",
  };
  return <main className="flex h-dvh flex-col overflow-hidden bg-[#32271f] text-[#f7efdd]">
      <header className="relative z-30 flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[#efd8ae]/20 px-4 py-3 sm:px-6">
          <Link className="rounded-full border border-[#efd8ae]/40 px-3 py-1.5 text-sm hover:bg-white/10" href={backHref}>
            ← {returnContact ? "Back to candidate profile" : "Back to candidate progress"}
          </Link>
          {contact && <h1 className="font-serif text-xl">{contact.candidate_name}</h1>}
          {resume?.subtitle && <p className="text-sm text-[#efdbbb]">{resume.subtitle}</p>}
      </header>
      {contact && model && resume
        ? <AvatarGallery key={contact.id} sections={resume.displayCards.length ? resume.displayCards : [fallbackCard]}
            candidateId={contact.id} sourcePDF={resume.sourcePDF} personalProfile={model.personalProfile}
            renderModel={(pose,pointer)=><ImportedAvatar url={avatarAssets[model.candidate.avatarModelId]} pose={pose} pointer={pointer}/>}/>
        : <p className="p-6" role="status">{error || snapshot?.error || (contact ? "Loading avatar…" : contacts ? "No connected résumé is available." : "Loading career model…")}</p>}
      {resume?.isSample && <p className="shrink-0 border-t border-[#efd8ae]/20 px-4 py-2 text-xs text-[#efdbbb] sm:px-6">Experiences are curated from this fictional sample résumé.</p>}
  </main>;
}

export default function CareerModel() {
  return <Suspense><ModelWorkspace/></Suspense>;
}
