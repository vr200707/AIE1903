"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useWorkspaceAccount } from "@/components/PortalGate";
import { Section } from "@/components/Section";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import { seminarRequest } from "@/lib/seminar";
import ReviewerDetails from "@/components/recruitment/ReviewerDetails";
import ContactCompany from "@/components/recruitment/ContactCompany";
import Messages from "@/components/recruitment/Messages";
import RecruitmentGuide from "@/components/recruitment/RecruitmentGuide";
import AvatarPreview from "../career-model/AvatarPreview";
import { card, input, outline, pill, portal, stages, type Person } from "@/lib/portal";

type Package={id:string;filename:string;name:string;school:string;degree:string;stage:string;favorite:boolean;contact_status?:string};
type ContactSeminar = {id:string; contact_id:string; title:string; accepted:boolean; recordings_submitted:boolean};
type Contact={id:string;package:string;filename:string;candidate_name:string;reviewer_name:string;reviewer_email:string;company:string|null;status:string;progress:string;case_id?:string};
type Evidence={id:string;label:string;state:string;url?:string;image?:string};
type Question={question_id:string;text:string};
type Profile={status:string;error?:string;result?:{mode:string;score?:number;profile:{candidate:{overall_evaluation?:{summary?:string};basic_info?:{position?:string;institution?:string}}}};rating?:number;
  colleagues:{name:string;status:string;activity:string;progress?:string;rating?:number}[]};
type Flow={stage:string;questions?:Question[];submitted?:boolean;interview_at?:string;location?:string;booked:boolean;report?:{summary:string;answers:Record<string,string>;comments:Record<string,string>}};
type Tab="packages"|"contacts"|"details";
const titleFor = (s: string) => s.replaceAll("_"," ");
const localDate=(value:string)=>new Date(value).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kuala_Lumpur"});

function progressLabel(progress: string, reviewer: boolean) {
  const labels: Record<string, string> = {
    invitation_pending: reviewer ? "Awaiting invitation response" : "Contact invitation received",
    invitation_declined: "Invitation declined",
    profile_idle: reviewer ? "Profile analysis needed" : "Awaiting profile analysis",
    profile_running: "Analyzing profile",
    profile_ready: "Profile analysis complete",
    profile_failed: reviewer ? "Profile analysis needs a retry" : "Profile analysis pending",
    question_review: "Questions in preparation",
    awaiting_answers: reviewer ? "Awaiting candidate answers" : "Answers to submit",
    answers_submitted: reviewer ? "Answers ready for review" : "Answers submitted",
    scheduling: "Interview scheduling",
    interview_invited: reviewer ? "Awaiting interview confirmation" : "Interview invitation received",
    interview_confirmed: "Interview confirmed",
  };
  return labels[progress] ?? titleFor(progress || "pending");
}

export default function Recruitment() {
  return <Suspense><RecruitmentRoute/></Suspense>;
}

function RecruitmentRoute() {
  const params=useSearchParams();
  const contactId=params.get("contact") || "";
  const progress=params.get("tab")==="progress";
  return <RecruitmentWorkspace key={contactId || String(progress)} contactId={contactId} progress={progress}/>;
}

function RecruitmentWorkspace({contactId, progress}:{contactId:string; progress:boolean}) {
  const account=useWorkspaceAccount();
  const [requestedConversation,setRequestedConversation]=useState<string>();
  const [user,setUser]=useState(account);
  const [items,setItems]=useState<Package[]>([]);
  const [seminars,setSeminars]=useState<ContactSeminar[]>([]);
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [tab,setTab]=useState<Tab>(contactId || progress ? "contacts" : "packages");
  const [favorites,setFavorites]=useState(false);
  const [selected,setSelected]=useState(contactId);
  const [pkg,setPkg]=useState("");
  const [evidence,setEvidence]=useState<Evidence[]>([]);
  const [expandedEvidencePackage,setExpandedEvidencePackage]=useState<string>();
  const [profile,setProfile]=useState<Profile>();
  const [flow,setFlow]=useState<Flow>();
  const [answers,setAnswers]=useState<Record<string,string>>({});
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [rating,setRating]=useState("");
  const reviewer=user?.role==="reviewer";
  const contact=contacts.find(c=>c.id===selected);
  const detail=Boolean(contactId && reviewer);
  const activePackage=tab==="contacts"?contact?.package:pkg;
  const accepted=contact?.status==="accepted";
  const root="/contacts/"+selected;
  const refresh=useCallback(async()=>{
    const data=await portal<{user:Person; packages:Package[]; contacts:Contact[]}>("/workspace");
    if (data.user.id!==account.id || data.user.role!==account.role) {
      window.location.reload();
      return;
    }
    setUser(data.user);setItems(data.packages);setContacts(data.contacts);
  },[account.id,account.role]);
  useEffect(()=>{
    void Promise.resolve().then(refresh).catch(e=>setError(e.message));
  },[refresh]);
  useEffect(()=>{
    let alive=true;
    const load = () => {
      if(accepted && reviewer && tab==="contacts") {
        seminarRequest<ContactSeminar[]>().then(data=>{if(alive)setSeminars(data);}).catch(()=>{});
      }
      if(activePackage&&(!reviewer||accepted))portal<Evidence[]>("/packages/"+activePackage+"/evidence").then(data=>{if(alive)setEvidence(data);}).catch(()=>{});
      if(accepted&&reviewer&&tab==="contacts")portal<Profile>(root+"/profile").then(data=>{if(alive)setProfile(data);}).catch(()=>{});
    };
    load();
    const timer = setInterval(load, 3500);
    return ()=>{alive=false;clearInterval(timer);};
  },[activePackage,accepted,reviewer,root,tab]);
  const caseId=contact?.case_id;
  useEffect(()=>{
    if(!caseId||tab!=="contacts")return;
    let alive=true;
    const load=()=>portal<Flow>(root+"/recruitment").then(data=>{if(alive)setFlow(data);}).catch(()=>{});
    load(); const timer=setInterval(load,2500);
    return ()=>{alive=false;clearInterval(timer);};
  },[caseId,root,tab]);
  useEffect(()=>{
    const timer=setInterval(()=>{refresh().catch(()=>{});},5000);
    return ()=>clearInterval(timer);
  },[refresh]);
  async function act(task:()=>Promise<void>) {
    setBusy(true);setError("");
    try {await task();}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally {setBusy(false);}
  }
  function run(path:string,body?:unknown,method="POST") {
    return act(async()=>{
      await portal(path,method,body);
      await refresh();
      if(accepted&&caseId) setFlow(await portal<Flow>(root+"/recruitment"));
      if(activePackage&&(!reviewer||accepted)) setEvidence(await portal<Evidence[]>("/packages/"+activePackage+"/evidence"));
    });
  }
  function formData(e:FormEvent<HTMLFormElement>) {e.preventDefault();return new FormData(e.currentTarget);}
  function choose(id:string){if(id===selected)return;setSelected(id);setProfile(undefined);setFlow(undefined);setEvidence([]);setAnswers({});setRating("");}
  async function requestEvidence(itemId:string) {
    let recipientId: string | undefined;
    await act(async()=>{
      const receipt=await portal<{recipientId:string}>(`${root}/evidence/${encodeURIComponent(itemId)}/request`,"POST");
      recipientId=receipt.recipientId;
    });
    if(recipientId)setRequestedConversation(recipientId);
  }
  function evidencePanel(packageId:string) {
    const collapsedCount=3;
    const expanded=expandedEvidencePackage===packageId;
    const hasMore=reviewer && evidence.length>collapsedCount;
    const visibleEvidence=hasMore && !expanded ? evidence.slice(0,collapsedCount) : evidence;
    const listId=`evidence-list-${packageId}`;
    return <Section title={reviewer?"Supporting evidence":"Evidence to provide"} collapsible={false}>
      <div id={listId} className="space-y-3">
        {!evidence.length&&<p>No evidence items need attention.</p>}
        {visibleEvidence.map(item=><article key={item.id} className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
            <div className="min-w-0 space-y-2">
              <p>{item.label}</p>
              <p className="text-sm text-ink/70">{item.state==="unverifiable"?"Unable to verify":titleFor(item.state)}</p>
            </div>
            {reviewer&&accepted&&["pending","resubmit"].includes(item.state)&&
              <button type="button" className={outline+" shrink-0"} disabled={busy} onClick={()=>void requestEvidence(item.id)}>Request evidence</button>}
          </div>
          {item.url&&<a className="text-accent underline" href={item.url} target="_blank" rel="noreferrer">Open evidence link</a>}
          {item.image&&<a className="text-accent underline" href={"/api/portal/packages/"+packageId+"/evidence/"+item.id+"/image"} target="_blank" rel="noreferrer">View uploaded image</a>}
          {reviewer&&item.state==="submitted"&&<div className="flex flex-wrap gap-2">
            <button className={pill} disabled={busy} onClick={()=>run("/packages/"+packageId+"/evidence/"+item.id+"/review?verified=true")}>Verified</button>
            <button className={outline} disabled={busy} onClick={()=>run("/packages/"+packageId+"/evidence/"+item.id+"/review?verified=false")}>Needs resubmission</button>
          </div>}
          {!reviewer&&<form className="space-y-2" onSubmit={e=>{const data=formData(e);const file=data.get("image");if(file instanceof File&&!file.size)data.delete("image");void run("/packages/"+packageId+"/evidence/"+item.id,data);}}>
            <label className="block">Evidence URL<input type="url" name="url" className={input} /></label>
            <label className="block">Or upload an image<input type="file" name="image" accept="image/png,image/jpeg,image/webp" className={input} /></label>
            <div className="flex flex-wrap gap-2"><button className={pill} disabled={busy}>Submit evidence</button>
              <button className={outline} type="button" disabled={busy} onClick={()=>{const body=new FormData();body.set("unavailable","true");void run("/packages/"+packageId+"/evidence/"+item.id,body);}}>Unable to provide evidence</button></div>
          </form>}
        </article>)}
      </div>
      {hasMore&&<button type="button" className={outline+" mt-3"} aria-expanded={expanded} aria-controls={listId}
        onClick={()=>setExpandedEvidencePackage(expanded ? undefined : packageId)}>
        {expanded ? "Show less" : `Show all ${evidence.length} evidence items`}
      </button>}
    </Section>;
  }
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-5 py-8 text-ink md:px-10">
    <Starfield image={HERO_IMAGE} calm />
    {detail && <Link className="text-sm text-accent" href="/recruitment?tab=progress">← Back to candidate progress</Link>}
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-sm text-accent">{reviewer?"Reviewer workspace":"Candidate workspace"}{user?" · "+user.name:""}</p>
        <h1 className="mt-1 text-4xl font-semibold sm:text-5xl">{detail ? contact?.candidate_name || "Candidate profile" : "Recruitment"}</h1></div>
      <div className="flex flex-wrap items-center gap-2">{user&&<><RecruitmentGuide key={user.id} role={user.role}/><Messages user={user} requestedConversation={requestedConversation} onClose={()=>setRequestedConversation(undefined)}/></>}</div>
    </header>
    {!detail && <nav aria-label="Workspace" className="flex flex-wrap gap-2">
      <button className={tab==="packages"?pill:outline} onClick={()=>setTab("packages")}>{reviewer?"Market":"My résumés"}</button>
      <button className={tab==="contacts"?pill:outline} onClick={()=>setTab("contacts")}>Recruitment progress {contacts.filter(c=>c.status==="pending").length||""}</button>
      {!reviewer&&<button className={tab==="details"?pill:outline} onClick={()=>setTab("details")}>My details</button>}
    </nav>}
    {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
    {tab==="packages"&&<>
      <Section title={reviewer?"Candidate market":"My résumés"} collapsible={false}>
        {reviewer&&<label className="mb-4 flex items-center gap-2"><input type="checkbox" checked={favorites} onChange={e=>setFavorites(e.target.checked)}/> Show saved résumés</label>}
        <div className="grid gap-3 md:grid-cols-2">
          {items.filter(p=>!reviewer||!favorites||p.favorite).map(p=><article key={p.id} className={card}>
            <h3 className="font-semibold">{reviewer?p.name:p.filename}</h3><p className="text-sm text-ink/75">{reviewer?[p.school,p.degree,p.stage].filter(Boolean).join(" · "):p.stage}</p>
            <div className="flex flex-wrap gap-2">
              <a className={outline} href={"/api/portal/packages/"+p.id+"/pdf"} target="_blank" rel="noreferrer">View résumé</a>
              {reviewer?<><button className={outline} disabled={busy} onClick={()=>run("/packages/"+p.id+"/favorite?enabled="+!p.favorite,undefined,"PUT")}>{p.favorite?"Unsave":"Save"}</button>
                {!p.contact_status
                  ? <button className={pill} disabled={busy} onClick={()=>run("/packages/"+p.id+"/invite")}>Send contact invitation</button>
                  : <span className="self-center text-sm" role="status">{p.contact_status==="pending"?"Invitation sent":titleFor(p.contact_status)}</span>}</>:
                <button className={outline} onClick={()=>{setEvidence([]);setPkg(p.id);}}>Supporting evidence</button>}
            </div>
          </article>)}
        </div>
        {!items.length&&<p>No résumés available.</p>}
        {!reviewer&&<form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={e=>void run("/packages",formData(e))}>
          <label className="block">Add a résumé (PDF)<input className={input} type="file" name="cv" accept="application/pdf" required /></label><button className={pill} disabled={busy}>Upload résumé</button>
        </form>}
      </Section>
      {!reviewer&&pkg&&evidencePanel(pkg)}
    </>}
    {tab==="details"&&!reviewer&&user&&<Section title="My details"><form className="space-y-3" onSubmit={e=>{const data=Object.fromEntries(formData(e));void act(async()=>setUser(await portal<Person>("/me","PUT",data)));}}>
      <p>{user.email}</p>{([["Full name","name"],["Phone number","phone"],["School","school"],["Highest qualification","degree"]] as const).map(([label,name])=><label key={name} className="block">{label}<input required className={input} name={name} defaultValue={user[name]}/></label>)}
      <label className="block">Current stage<select className={input} name="stage" defaultValue={user.stage}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
      <button className={pill} disabled={busy}>Save details</button></form></Section>}
    {tab==="contacts"&&<>
      {!detail && <Section title={reviewer?"Candidate progress":"Application progress"} collapsible={false}><div className={reviewer?"grid gap-4 sm:grid-cols-2 lg:grid-cols-3":"space-y-2"}>
        {!contacts.length&&<p>No invitations yet.</p>}
        {reviewer ? contacts.map(c=><Link key={c.id} href={`/recruitment?contact=${encodeURIComponent(c.id)}`}
          className="group flex flex-col gap-3 rounded-xl border border-ink/15 bg-white/45 p-4 transition hover:border-accent/60 focus-visible:outline-accent">
          <h3 className="text-xl font-semibold text-ink">{c.candidate_name}</h3>
          <div className="grid h-52 place-items-center rounded-lg bg-ink/5 p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/portal/packages/${c.package}/cover`} alt={`First page of ${c.candidate_name}’s résumé`} loading="lazy" className="h-full min-h-0 max-w-full object-contain"/>
          </div>
          <span className="text-sm text-accent">{progressLabel(c.progress,true)} →</span>
        </Link>) : contacts.map(c=><div key={c.id}
          className={`rounded-xl border p-3 transition hover:border-accent/60 ${selected===c.id?"border-accent/60 bg-accent/10":"border-ink/15 bg-white/40"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ReviewerDetails name={c.reviewer_name} email={c.reviewer_email} company={c.company}/>
            <button type="button" disabled={busy} aria-current={selected===c.id?"true":undefined}
              className="rounded-full bg-white/70 px-3 py-1 text-sm text-accent hover:bg-white focus-visible:outline-accent"
              onClick={()=>choose(c.id)}>
              {progressLabel(c.progress,false)} <span aria-hidden="true">→</span>
            </button>
          </div>
          {c.status==="accepted"&&<ContactCompany contactId={c.id}/>}
        </div>)}
      </div></Section>}
      {(!reviewer || detail) && <>
      {contact&&<Section title={reviewer?"Candidate profile":contact.reviewer_name} collapsible={false}>
        <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
          <div className="min-w-0">
            {detail && <p>{[items.find(p=>p.id===contact.package)?.school,items.find(p=>p.id===contact.package)?.degree,items.find(p=>p.id===contact.package)?.stage].filter(Boolean).join(" · ")}</p>}
            <p>{detail?<a className="text-accent underline" href={`/api/portal/packages/${contact.package}/pdf`} target="_blank" rel="noreferrer">View résumé</a>:contact.filename}{!reviewer?" · "+contact.company+" · "+contact.reviewer_email:""}</p>
            {!reviewer&&<p className="mt-2 text-sm font-medium text-accent">{progressLabel(contact.progress,false)}</p>}
          </div>
          {accepted && reviewer && <AvatarPreview contactId={contact.id} name={contact.candidate_name}/>}
        </div>
        {contact.status==="pending"&&!reviewer&&<div className="mt-3 flex gap-2">
          <button className={pill} disabled={busy} onClick={()=>run(root+"/respond?accept=true")}>Accept contact invitation</button>
          <button className={outline} disabled={busy} onClick={()=>run(root+"/respond?accept=false")}>Decline</button>
        </div>}
        {accepted && reviewer && <div className="mt-3 space-y-2">
          {seminars.filter(s=>s.contact_id===contact.id).map(s=><div key={s.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-xl border border-ink/15 bg-white/40 px-4 py-3 text-sm">
            {s.accepted ? <Link className="text-accent underline" href={`/seminar?session=${encodeURIComponent(s.id)}`}>{s.title}</Link> : <strong>{s.title}</strong>}
            <span className="text-slate-600">({s.recordings_submitted?"Recordings submitted":s.accepted?"Invitation accepted · Awaiting recordings":"Invitation sent · Awaiting acceptance"})</span>
          </div>)}
          <Link className={outline+" inline-block"} href={`/seminar?contact=${encodeURIComponent(contact.id)}`}>Request a new seminar</Link>
        </div>}
        {contact.status==="pending"&&reviewer&&<p className="mt-2">Waiting for the candidate to respond.</p>}
      </Section>}
      {accepted&&activePackage&&evidencePanel(activePackage)}
      {accepted&&reviewer&&<Section title="Profile analysis" collapsible={false}><div className="space-y-3">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
          {contact && <Link className={pill+" inline-flex shrink-0"} href={`/?recruitment_contact=${encodeURIComponent(contact.id)}`}>
            {profile?.result ? "Open profile analysis" : profile?.status === "running" ? "View analysis progress" : "Analyze résumé"}
          </Link>}
          {profile?.result&&<form className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto sm:flex-nowrap"
            onSubmit={e=>{e.preventDefault();void run(root+"/rating?rating="+rating);}}>
            <label className="min-w-28 flex-1 sm:w-32">
              Your score (0–10)
              <input className={input} type="number" min={0} max={10} step="0.1" required placeholder={String(profile.rating??"")} value={rating} onChange={e=>setRating(e.target.value)}/>
            </label>
            <button className={outline+" shrink-0"} disabled={busy}>Save score</button>
          </form>}
        </div>
        {profile?.error&&<p role="alert">{profile.error}</p>}
        {profile?.result&&!contact?.case_id&&<button className={pill} disabled={busy} onClick={()=>run(root+"/start")}>Start recruitment</button>}
        {!!profile?.colleagues.length&&<div className={card}><h3>Company activity</h3>{profile.colleagues.map((p,i)=><p key={i}>{p.name} · {titleFor(p.status)}{p.rating!=null?" · Score "+p.rating+"/10":""}{p.progress?" · "+titleFor(p.progress):""} · {p.activity} UTC</p>)}</div>}
      </div></Section>}
      {accepted&&flow&&<Section title="Interview workflow" collapsible={false}><div className="space-y-3">
        {reviewer&&flow.stage==="question_review"&&<><ol className="list-decimal space-y-2 pl-5">{flow.questions?.map(q=><li key={q.question_id+q.text}>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>{const data=formData(e);void run(root+"/recruitment/questions/"+q.question_id,{text:data.get("text")},"PATCH");}}>
            <input aria-label={"Question "+q.question_id} className={input} name="text" maxLength={1200} defaultValue={q.text} required/>
            <button className={outline} disabled={busy}>Save</button>
            <button className={outline} type="button" disabled={busy||flow.questions?.length===1} onClick={()=>run(root+"/recruitment/questions/"+q.question_id,undefined,"DELETE")}>Remove</button>
          </form>
        </li>)}</ol>
          <button className={pill} disabled={busy} onClick={()=>run(root+"/recruitment/finalize")}>Finalize questions</button></>}
        {!reviewer&&flow.stage==="question_review"&&<p>Your reviewer is preparing the questions.</p>}
        {!reviewer&&flow.stage==="pre_interview"&&!flow.submitted&&<>
          {flow.questions?.map(q=><label className="block" key={q.question_id}>{q.text}<textarea className={input} maxLength={6000} value={answers[q.question_id]??""} onChange={e=>setAnswers({...answers,[q.question_id]:e.target.value})}/></label>)}
          <button className={pill} disabled={busy||!flow.questions?.every(q=>answers[q.question_id]?.trim())} onClick={()=>run(root+"/recruitment/answers",{answers})}>Submit answers</button>
        </>}
        {!reviewer&&flow.submitted&&!flow.interview_at&&<p>Your answers are waiting for review.</p>}
        {reviewer&&flow.report&&<><p>{flow.report.summary}</p>{flow.questions?.map(q=><div className={card} key={q.question_id}><strong>{q.text}</strong><p>{flow.report?.answers[q.question_id]}</p><p className="text-sm text-ink/75">{flow.report?.comments[q.question_id]}</p></div>)}
          {!flow.booked&&<form className="space-y-2" onSubmit={e=>{const data=formData(e);void run(root+"/recruitment/interview",{time:data.get("time")+"+08:00",location:data.get("location")});}}>
            <label className="block">Interview time (Kuala Lumpur)<input className={input} type="datetime-local" name="time" required /></label>
            <label className="block">Interview location<input className={input} name="location" maxLength={300} required /></label>
            <button className={pill} disabled={busy}>Send in-person interview invitation</button></form>}</>}
        {flow.interview_at&&<div className={card}><h3 className="font-semibold">{flow.booked?"Interview confirmed":"In-person interview invitation"}</h3><p>{localDate(flow.interview_at)} (UTC+8) · {flow.location}</p>
          {!reviewer&&!flow.booked&&<button className={pill} disabled={busy} onClick={()=>run(root+"/recruitment/confirm")}>Accept interview invitation</button>}</div>}
      </div></Section>}
      </>}
    </>}
  </main>;
}
