"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useWorkspaceAccount, WorkspaceHeaderActions } from "@/components/PortalGate";
import { Section } from "@/components/Section";
import Link from "next/link";
import { Star } from "lucide-react";
import {useRouter,useSearchParams} from "next/navigation";
import { seminarRequest } from "@/lib/seminar";
import ReviewerDetails from "@/components/recruitment/ReviewerDetails";
import ContactCompany from "@/components/recruitment/ContactCompany";
import ContactInvitationDialog from "@/components/recruitment/ContactInvitationDialog";
import Messages from "@/components/recruitment/Messages";
import ProfileFiles from "@/components/ProfileFiles";
import RecruitmentGuide from "@/components/recruitment/RecruitmentGuide";
import EvidenceReview from "@/components/recruitment/EvidenceReview";
import InterviewFollowUps from "@/components/recruitment/InterviewFollowUps";
import AvatarPreview from "../career-model/AvatarPreview";
import { card, input, outline, pill, portal, stages, type Person } from "@/lib/portal";

type Package={id:string;filename:string;name:string;school:string;degree:string;stage:string;favorite:boolean;contact_status?:string;analysis_status:string};
type ContactSeminar = {id:string; contact_id:string; title:string; accepted:boolean; recordings_submitted:boolean};
type Contact={id:string;package:string;filename:string;candidate_name:string;reviewer:string;reviewer_name:string;reviewer_email:string;company:string|null;status:string;progress:string;case_id?:string};
type Evidence={id:string;label:string;state:string;url?:string;image?:string};
type Question={question_id:string;text:string};
type Profile={status:string;error?:string;result?:{mode:string;score?:number;profile:{candidate:{overall_evaluation?:{summary?:string};basic_info?:{position?:string;institution?:string}}}};rating?:number;
  colleagues:{name:string;status:string;activity:string;progress?:string}[]};
type Flow={stage:string;questions?:Question[];submitted?:boolean;interview_at?:string;location?:string;booked:boolean;report?:{summary:string;answers:Record<string,string>;comments:Record<string,string>}};
type Tab="packages"|"contacts"|"details";
const titleFor = (s: string) => s.replaceAll("_"," ");
const localDate=(value:string)=>new Date(value).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kuala_Lumpur"});

function progressLabel(progress: string, reviewer: boolean) {
  const labels: Record<string, string> = {
    invitation_pending: reviewer ? "Awaiting invitation response" : "Contact invitation received",
    invitation_declined: "Invitation declined",
    preparing_questions: "Preparing interview questions",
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
  const peer=params.get("conversation")||"";
  return <RecruitmentWorkspace key={[contactId,progress,peer].join(":")} contactId={contactId} progress={progress} peer={peer}/>;
}

function RecruitmentWorkspace({contactId, progress,peer}:{contactId:string; progress:boolean;peer:string}) {
  const account=useWorkspaceAccount();
  const router=useRouter();
  const [user,setUser]=useState(account);
  const [items,setItems]=useState<Package[]>([]);
  const [seminars,setSeminars]=useState<ContactSeminar[]>([]);
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [tab,setTab]=useState<Tab>(contactId || progress ? "contacts" : "packages");
  const [favorites,setFavorites]=useState(false);
  const [animatedStar,setAnimatedStar]=useState<string>();
  const [invitation,setInvitation]=useState<{id:string; name:string; reinvite?:boolean}>();
  const [selected,setSelected]=useState(contactId);
  const [evidence,setEvidence]=useState<Evidence[]>([]);
  const [profile,setProfile]=useState<Profile>();
  const [flow,setFlow]=useState<Flow>();
  const [answers,setAnswers]=useState<Record<string,string>>({});
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [rating,setRating]=useState("");
  const reviewer=user?.role==="reviewer";
  const activeContacts=contacts.filter(c=>c.status!=="declined");
  const declinedContacts=contacts.filter(c=>c.status==="declined");
  const contact=contacts.find(c=>c.id===selected);
  const detail=Boolean(contactId && reviewer);
  const activePackage=tab==="contacts"?contact?.package:undefined;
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
  const hasFlow=Boolean(flow);
  useEffect(()=>{
    const section=window.location.hash.slice(1);
    if(hasFlow&&["interview","evidence-review"].includes(section))document.getElementById(section)?.scrollIntoView();
  },[hasFlow,contactId]);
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
  function toggleStar(item: Package) {
    return act(async () => {
      const {favorite} = await portal<{favorite: boolean}>(`/packages/${item.id}/favorite?enabled=${!item.favorite}`, "PUT");
      setItems(current => current.map(entry => entry.id === item.id ? {...entry, favorite} : entry));
      setAnimatedStar(favorite ? item.id : undefined);
    });
  }
  function formData(e:FormEvent<HTMLFormElement>) {e.preventDefault();return new FormData(e.currentTarget);}
  function choose(id:string){if(id===selected)return;setSelected(id);setProfile(undefined);setFlow(undefined);setEvidence([]);setAnswers({});setRating("");}
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-5 py-8 text-ink md:px-10">
    {detail && <Link className={outline+" inline-flex text-accent"} href="/recruitment?tab=progress">← Back to candidate progress</Link>}
    {user.role!=="manager"&&<WorkspaceHeaderActions>
      <RecruitmentGuide key={user.id} role={user.role}/>
      <Messages user={user} requestedConversation={peer} onClose={()=>{if(peer)router.replace("/recruitment");}} onInvitationResponse={()=>void refresh().catch(()=>{})}/>
    </WorkspaceHeaderActions>}
    <header>
      {!detail && <p className="text-sm text-accent">{reviewer?"Reviewer workspace":"Candidate workspace"}{user?", "+user.name:""}</p>}
      <h1 className="mt-1 text-4xl font-semibold sm:text-5xl">{detail ? contact?.candidate_name || "Candidate profile" : "Recruitment"}</h1>
    </header>
    {!detail && <nav aria-label="Workspace" className="flex flex-wrap gap-2">
      <button className={tab==="packages"?pill:outline} onClick={()=>setTab("packages")}>{reviewer?"Market":"My résumés"}</button>
      <button className={tab==="contacts"?pill:outline} onClick={()=>setTab("contacts")}>Recruitment progress {contacts.filter(c=>c.status==="pending").length||""}</button>
      {!reviewer&&<button className={tab==="details"?pill:outline} onClick={()=>setTab("details")}>My details</button>}
    </nav>}
    {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
    {tab==="packages"&&<>
      <Section title={reviewer?"Candidate market":"My résumés"} collapsible={false}>
        {reviewer&&<label className="mb-4 flex items-center gap-2"><input type="checkbox" checked={favorites} onChange={e=>setFavorites(e.target.checked)}/> Show starred résumés</label>}
        <div className="grid gap-3 md:grid-cols-2">
          {items.filter(p=>!reviewer||!favorites||p.favorite).map(p=><article key={p.id} className={card}>
            <h3 className="font-semibold">{reviewer?p.name:p.filename}</h3><p className="text-sm text-ink/75">{reviewer?[p.school,p.degree,p.stage].filter(Boolean).join(", "):p.stage}</p>
            <div className="flex flex-wrap gap-2">
              <a className={outline} href={"/api/portal/packages/"+p.id+"/pdf"} target="_blank" rel="noreferrer">View résumé</a>
              <Link className={outline} href={`/profiles/${p.id}`}>Open profile, {p.analysis_status==="ready"?"Ready":p.analysis_status==="failed"?"Failed":"Generating"}</Link>
              {reviewer&&<><button type="button" className={outline+" inline-flex items-center gap-1.5 aria-pressed:border-amber-500/60 aria-pressed:text-amber-950"}
                disabled={busy} aria-pressed={p.favorite} onClick={()=>void toggleStar(p)}>
                <Star aria-hidden="true" size={16} fill={p.favorite?"currentColor":"none"}
                  className={p.favorite?"text-amber-500"+(animatedStar===p.id?" motion-safe:animate-[resume-star-pop_400ms_ease-out]":""):""}
                  onAnimationEnd={()=>setAnimatedStar(current=>current===p.id?undefined:current)}/>
                Star
              </button>
                {!p.contact_status
                  ? <button className={pill} disabled={busy} onClick={()=>setInvitation(p)}>Send contact invitation</button>
                  : <span className="self-center text-sm" role="status">{p.contact_status==="pending"?"Invitation sent":titleFor(p.contact_status)}</span>}</>}
            </div>
          </article>)}
        </div>
        {!items.length&&<p>No résumés available.</p>}
        {!reviewer&&<form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={e=>{
          const form=e.currentTarget,data=formData(e);void act(async()=>{await portal("/packages","POST",data);form.reset();await refresh();});
        }}>
          <ProfileFiles label="Add a résumé (PDF or ordered PNG/JPG pages)" name="cv" required/><button className={pill} disabled={busy}>Upload résumé</button>
        </form>}
      </Section>
    </>}
    {tab==="details"&&!reviewer&&user&&<Section title="My details"><form className="space-y-3" onSubmit={e=>{const data=Object.fromEntries(formData(e));void act(async()=>setUser(await portal<Person>("/me","PUT",data)));}}>
      <p>{user.email}</p>{([["Full name","name"],["Phone number","phone"],["School","school"],["Highest qualification","degree"]] as const).map(([label,name])=><label key={name} className="block">{label}<input required className={input} name={name} defaultValue={user[name]}/></label>)}
      <label className="block">Current stage<select className={input} name="stage" defaultValue={user.stage}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
      <button className={pill} disabled={busy}>Save details</button></form></Section>}
    {tab==="contacts"&&<>
      {!detail && <Section title={reviewer?"Candidate progress":"Application progress"} collapsible={false}><div className={reviewer?"space-y-4":"space-y-2"}>
        {!contacts.length&&<p>No invitations yet.</p>}
        {reviewer ? [
          {title:"Accepted and pending", entries:activeContacts, declined:false},
          {title:"Declined", entries:declinedContacts, declined:true},
        ].filter(group=>group.entries.length).map(({title,entries,declined})=>
          <section key={title} aria-label={title} className="space-y-3">
            <h3 className={declined?"font-semibold text-rose-800":"font-semibold"}>{title}</h3>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {entries.map(c=><article key={c.id} className={`flex flex-col gap-3 rounded-xl border p-4 transition ${declined
                ? "border-rose-200 bg-rose-50/75 hover:border-rose-400"
                : "border-ink/15 bg-white/45 hover:border-accent/60"}`}>
                <Link href={`/recruitment?contact=${encodeURIComponent(c.id)}`}
                  className="flex flex-1 flex-col gap-3 rounded-lg focus-visible:outline-accent">
                  <h4 className="text-xl font-semibold text-ink">{c.candidate_name}</h4>
                  <div className="grid h-52 place-items-center rounded-lg bg-ink/5 p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/portal/packages/${c.package}/cover`} alt={`First page of ${c.candidate_name}’s résumé`}
                      loading="lazy" className="h-full min-h-0 max-w-full object-contain"/>
                  </div>
                  <span className={declined?"text-sm text-rose-800":"text-sm text-accent"}>{progressLabel(c.progress,true)} →</span>
                </Link>
                {declined&&<button type="button" className={outline+" self-start border-rose-300 text-rose-800 hover:bg-rose-100"}
                  onClick={()=>setInvitation({id:c.package,name:c.candidate_name,reinvite:true})}>Invite again</button>}
              </article>)}
            </div>
          </section>
        ) : contacts.map(c=><div key={c.id}
          className={`rounded-xl border p-3 transition hover:border-accent/60 ${selected===c.id?"border-accent/60 bg-accent/10":"border-ink/15 bg-white/40"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ReviewerDetails id={c.reviewer} name={c.reviewer_name} email={c.reviewer_email} company={c.company}/>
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
            {detail && <p>{[items.find(p=>p.id===contact.package)?.school,items.find(p=>p.id===contact.package)?.degree,items.find(p=>p.id===contact.package)?.stage].filter(Boolean).join(", ")}</p>}
            <p>{detail?<a className="text-accent link-btn" href={`/api/portal/packages/${contact.package}/pdf`} target="_blank" rel="noreferrer">View résumé</a>:contact.filename}{!reviewer&&[contact.company,contact.reviewer_email].filter(Boolean).map((value,i)=><span key={i}>, {value}</span>)}</p>
            {!reviewer&&<p className="mt-2 text-sm font-medium text-accent">{progressLabel(contact.progress,false)}</p>}
            <Link className="text-accent link-btn" href={{
              pathname: `/profiles/${contact.package}`,
              query: detail ? { return_contact: contact.id } : undefined,
            }}>Open candidate profile</Link>
          </div>
          {accepted && reviewer && <AvatarPreview contactId={contact.id} name={contact.candidate_name}/>}
        </div>
        {contact.status==="pending"&&!reviewer&&<div className="mt-3 flex gap-2">
          <button className={pill} disabled={busy} onClick={()=>run(root+"/respond?accept=true")}>Accept contact invitation</button>
          <button className={outline} disabled={busy} onClick={()=>run(root+"/respond?accept=false")}>Decline</button>
        </div>}
        {accepted && reviewer && <div className="mt-3 space-y-2">
          {seminars.filter(s=>s.contact_id===contact.id).map(s=><div key={s.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-xl border border-ink/15 bg-white/40 px-4 py-3 text-sm">
            {s.accepted ? <Link className="text-accent link-btn" href={`/seminar?session=${encodeURIComponent(s.id)}`}>{s.title}</Link> : <strong>{s.title}</strong>}
            <span className="text-slate-600">({s.recordings_submitted?"Recordings submitted":"Awaiting reviewer recordings"})</span>
          </div>)}
          {contact.progress==="interview_confirmed"&&<Link className={outline+" inline-block"} href={`/seminar?contact=${encodeURIComponent(contact.id)}`}>Create offline seminar</Link>}
        </div>}
        {contact.status==="pending"&&reviewer&&<p className="mt-2">Waiting for the candidate to respond.</p>}
      </Section>}
      {accepted&&!!evidence.length&&<details><summary>Historical evidence (read only)</summary>{evidence.map(item=><p key={item.id}>
        {item.label}, {titleFor(item.state)} {item.url&&<a href={item.url} target="_blank" rel="noreferrer">Link</a>}
        {item.image&&<a href={`/api/portal/packages/${activePackage}/evidence/${item.id}/image`} target="_blank" rel="noreferrer">Attachment</a>}</p>)}</details>}
      {reviewer && accepted && contact && flow && <EvidenceReview key={contact.id} root={root} packageId={contact.package}/>}
      {accepted&&reviewer&&<Section title="Reviewer notes" collapsible={false}><div className="space-y-3">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
          {profile?.result&&<form className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto sm:flex-nowrap"
            onSubmit={e=>{e.preventDefault();void run(root+"/rating?rating="+rating);}}>
            <label className="min-w-28 flex-1 sm:w-32">
              Your score (0–10)
              <input className={input} type="number" min={0} max={10} step="0.1" required placeholder={String(profile.rating??"")} value={rating} onChange={e=>setRating(e.target.value)}/>
            </label>
            <button className={outline+" shrink-0"} disabled={busy}>Save score</button>
          </form>}
        </div>
        {!!profile?.colleagues.length&&<div className={card}><h3>Company activity</h3>{profile.colleagues.map((p,i)=><p key={i}>{p.name}, {titleFor(p.status)}{p.progress?", "+titleFor(p.progress):""}, {p.activity} UTC</p>)}</div>}
      </div></Section>}
      {accepted&&!flow&&<p role="status">Preparing interview questions…</p>}
      {accepted&&flow&&<Section id="interview" title="Interview" collapsible={false}><div className="space-y-3">
        {reviewer&&flow.stage==="question_review"&&<><ol className="list-decimal space-y-2 pl-5">{flow.questions?.map(q=><li key={q.question_id+q.text}>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>{const data=formData(e);void run(root+"/recruitment/questions/"+q.question_id,{text:data.get("text")},"PATCH");}}>
            <input aria-label={"Question "+q.question_id} className={input} name="text" maxLength={1200} defaultValue={q.text} required/>
            <button className={outline} disabled={busy}>Save</button>
            <button className={outline} type="button" disabled={busy||flow.questions?.length===1} onClick={()=>run(root+"/recruitment/questions/"+q.question_id,undefined,"DELETE")}>Remove</button>
          </form>
        </li>)}</ol>
          <button className={pill} disabled={busy} onClick={()=>run(root+"/recruitment/finalize")}>Finalize questions</button></>}
        {reviewer&&flow.stage==="pre_interview"&&!flow.submitted&&<>
          <p role="status">The questions are finalized. Waiting for {contact?.candidate_name ?? "the candidate"} to submit written answers.</p>
          {!!flow.questions?.length&&<details className={card}>
            <summary className="cursor-pointer font-medium">View finalized questions ({flow.questions.length})</summary>
            <ol className="list-decimal space-y-2 pl-5">{flow.questions.map(q=><li key={q.question_id}>{q.text}</li>)}</ol>
          </details>}
        </>}
        {!reviewer&&flow.stage==="question_review"&&<p>Your reviewer is preparing the questions.</p>}
        {!reviewer&&flow.stage==="pre_interview"&&!flow.submitted&&<>
          {flow.questions?.map(q=><label className="block" key={q.question_id}>{q.text}<textarea className={input} maxLength={6000} value={answers[q.question_id]??""} onChange={e=>setAnswers({...answers,[q.question_id]:e.target.value})}/></label>)}
          <button className={pill} disabled={busy||!flow.questions?.every(q=>answers[q.question_id]?.trim())} onClick={()=>run(root+"/recruitment/answers",{answers})}>Submit answers</button>
        </>}
        {!reviewer&&flow.submitted&&!flow.interview_at&&<p>Your answers are waiting for review.</p>}
        {reviewer&&flow.report&&<><p>{flow.report.summary}</p>{flow.questions?.map(q=><div className={card} key={q.question_id}><strong>{q.text}</strong><p>{flow.report?.answers[q.question_id]}</p><p className="text-sm text-ink/75">{flow.report?.comments[q.question_id]}</p></div>)}
          <InterviewFollowUps key={root} root={root}/>
          {!flow.booked&&<form className="space-y-2" onSubmit={e=>{const data=formData(e);void run(root+"/recruitment/interview",{time:data.get("time")+"+08:00",location:data.get("location")});}}>
            <label className="block">Interview time (UTC+8)<input className={input} type="datetime-local" name="time" required /></label>
            <label className="block">Interview location<input className={input} name="location" maxLength={300} required /></label>
            <button className={pill} disabled={busy}>Send in-person interview invitation</button></form>}</>}
        {flow.interview_at&&<div className={card}><h3 className="font-semibold">{flow.booked?"Interview confirmed":"In-person interview invitation"}</h3><p>{localDate(flow.interview_at)} (UTC+8), {flow.location}</p>
          {!reviewer&&!flow.booked&&<button className={pill} disabled={busy} onClick={()=>run(root+"/recruitment/confirm")}>Accept interview invitation</button>}</div>}
      </div></Section>}
      </>}
    </>}
    {invitation && <ContactInvitationDialog packageId={invitation.id} name={invitation.name} primaryCompany={user.company} reinvite={invitation.reinvite}
      onClose={()=>setInvitation(undefined)} onSent={status=>{
        setItems(current=>current.map(item=>item.id===invitation.id?{...item,contact_status:status}:item));
        setInvitation(undefined);
        void refresh().catch(()=>{});
      }}/>}
  </main>;
}
