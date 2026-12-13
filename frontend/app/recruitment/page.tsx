"use client";

import {pollVisible} from "@/lib/visible-poll";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useWorkspaceAccount, WorkspaceHeaderActions } from "@/components/PortalGate";
import { Section } from "@/components/Section";
import Link from "next/link";
import Debrief,{type Review} from "@/components/recruitment/Debrief";
import WrittenRound from "@/components/recruitment/WrittenRound";
import CandidateBoard from "@/components/recruitment/CandidateBoard";
import Planner from "@/components/recruitment/Planner";
import { Alpine, Dossier } from "@/components/recruitment/Alpine";
import { recruitmentProgress } from "@/lib/recruitment-progress";
import { Star, MountainSnow, Files, Route, UserRound } from "lucide-react";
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
import RecruitmentMarket from "@/components/recruitment/RecruitmentMarket";
import ProgressTimeline from "@/components/recruitment/ProgressTimeline";
import AvatarPreview from "../career-model/AvatarPreview";
import { card, input, outline, pill, portal, stages, type Person } from "@/lib/portal";

type Package={id:string;filename:string;name:string;school:string;degree:string;stage:string;favorite:boolean;contact_status?:string;analysis_status:string};
import Enrichment,{type Seminar as ContactSeminar} from "@/components/recruitment/Enrichment";
type Contact={interview_at?:string;location?:string;booked?:boolean;id:string;package:string;filename:string;candidate_name:string;reviewer:string;reviewer_name:string;reviewer_email:string;company:string|null;status:string;progress:string;case_id?:string;position_id?:string;position_title?:string;position_company?:string;initiated_by?:"candidate"|"reviewer"};
type Evidence={id:string;label:string;state:string;url?:string;image?:string};
type Question={question_id:string;text:string};
type Profile={status:string;error?:string;result?:{mode:string;score?:number;profile:{candidate:{overall_evaluation?:{summary?:string};basic_info?:{position?:string;institution?:string}}}};rating?:number;
  colleagues:{name:string;status:string;activity:string;progress?:string}[]};
type InterviewProposal={interview_at:string;location?:string;booked:boolean};
type Flow={review?:Review;stage:string;questions?:Question[];submitted?:boolean;interview_at?:string;location?:string;booked:boolean;interview_history:InterviewProposal[];report?:{summary:string;answers:Record<string,string>;comments:Record<string,string>}};
type Tab="market"|"packages"|"contacts"|"details";
const titleFor = (s: string) => s.replaceAll("_"," ");
const localDate=(value:string)=>new Date(value).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kuala_Lumpur"});

function taskOrder(c:Contact,stage:number,now:number) {
  if(stage===3&&c.interview_at){
    const minutes=(Date.parse(c.interview_at)-now)/60000;
    return minutes>=-45&&minutes<=60?-1:minutes<0?3:minutes;
  }
  return stage===2?0:stage===0?1:2;
}

function progressLabel(progress: string, reviewer: boolean) {
  const labels: Record<string, string> = {
    application_pending: reviewer ? "Application received" : "Awaiting application response",
    application_declined: "Application declined",
    interview_expired: "New interview time needed",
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
  const [tick,setTick]=useState(0);
  const [items,setItems]=useState<Package[]>([]);
  const [sessions,setSeminars]=useState<ContactSeminar[]>([]);
  const seminars=sessions.filter(s=>!s.enrichment);
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [tab,setTab]=useState<Tab>(contactId || progress ? "contacts" : "market");
  const [search,setSearch]=useState("");
  const [file,setFile]=useState("");
  const [favorites,setFavorites]=useState(false);
  const [animatedStar,setAnimatedStar]=useState<string>();
  const [invitation,setInvitation]=useState<{id:string; name:string; reinvite?:boolean}>();
  const [selected,setSelected]=useState(contactId);
  const [evidence,setEvidence]=useState<Evidence[]>([]);
  const [profile,setProfile]=useState<Profile>();
  const [flow,setFlow]=useState<Flow>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [rating,setRating]=useState("");
  const reviewer=user?.role==="reviewer";
  const activeContacts=contacts.filter(c=>c.status!=="declined");
  const contact=contacts.find(c=>c.id===selected);
  const detail=Boolean(contactId && reviewer);
  const filtered=items.filter(p=>(!reviewer||!favorites||p.favorite)&&[p.name,p.school,p.filename,p.degree].join(" ").toLowerCase().includes(search.toLowerCase()));
  const index=Math.max(0,filtered.findIndex(p=>p.id===file));
  const sheet=filtered[index];
  const move=(step:number)=>setFile(filtered[(index+step+filtered.length)%filtered.length].id);
  const tasks=activeContacts.flatMap(c=>{
    const step=recruitmentProgress(c.progress,reviewer,seminars.filter(s=>s.contact_id===c.id));
    const start=c.interview_at?Date.parse(c.interview_at):0;
    if(step.current===3&&start+45*60000<tick&&!reviewer)return [];
    return step.action&&step.current!==5?[{contact:c,step}]:[];
  }).sort((a,b)=>taskOrder(a.contact,a.step.current,tick)-taskOrder(b.contact,b.step.current,tick));
  const priority=tasks[0]?.contact;
  const activePackage=tab==="contacts"?contact?.package:undefined;
  const accepted=contact?.status==="accepted";
  const branch=accepted&&contact?<Enrichment key={contact.id} contact={contact.id} reviewer={reviewer}
    session={sessions.find(s=>s.enrichment&&s.contact_id===contact.id)}
    update={value=>setSeminars(old=>[value,...old.filter(s=>s.id!==value.id)])}/>:null;
  const applying=contact?.initiated_by==="candidate";
  const canRespond=contact?.status==="pending"&&reviewer===applying;
  const linkedSeminars=seminars.filter(entry=>entry.contact_id===contact?.id);
  const canReschedule=Boolean(flow?.booked && !linkedSeminars.some(entry=>entry.recordings_submitted || entry.revision>0));
  const root="/contacts/"+selected;
  const refresh=useCallback(async()=>{
    const data=await portal<{user:Person; packages:Package[]; contacts:Contact[]}>("/workspace");
    if (data.user.id!==account.id || data.user.role!==account.role) {
      window.location.reload();
      return;
    }
    setTick(Date.now());setUser(data.user);setItems(data.packages);setContacts(data.contacts);
  },[account.id,account.role]);

  useEffect(()=>{
    let alive=true;
    const load = () => {
      if(tab==="contacts"||tab==="market") {
        seminarRequest<ContactSeminar[]>().then(data=>{if(alive)setSeminars(data);}).catch(()=>{});
      }
      if(activePackage&&(!reviewer||accepted))portal<Evidence[]>("/packages/"+activePackage+"/evidence").then(data=>{if(alive)setEvidence(data);}).catch(()=>{});
      if(accepted&&reviewer&&tab==="contacts")portal<Profile>(root+"/profile").then(data=>{if(alive)setProfile(data);}).catch(()=>{});
    };
    const stop=pollVisible(load,3500);
    return ()=>{alive=false;stop();};
  },[activePackage,accepted,reviewer,root,tab]);
  const caseId=contact?.case_id;
  const hasFlow=Boolean(flow);
  useEffect(()=>{
    const section=window.location.hash.slice(1);
    if(section==="enrichment"&&accepted)document.getElementById(section)?.scrollIntoView();
    if(hasFlow&&["interview","meeting","evidence-review","debrief"].includes(section)){
      const target=section==="interview"&&flow?.interview_at?"meeting":section;
      document.getElementById(target)?.scrollIntoView();
    }
  },[hasFlow,contactId,accepted,flow?.interview_at]);
  useEffect(()=>{
    if(!caseId||tab!=="contacts")return;
    let alive=true;
    const load=()=>portal<Flow>(root+"/recruitment").then(data=>{if(alive)setFlow(data);}).catch(()=>{});
    const stop=pollVisible(load,2500);
    return ()=>{alive=false;stop();};
  },[caseId,root,tab]);
  useEffect(()=>{
    let initial=true;
    return pollVisible(()=>{void refresh().catch(e=>{if(initial)setError(e.message)}).finally(()=>{initial=false})},5000);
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
  function choose(id:string){if(id===selected)return;setSelected(id);setProfile(undefined);setFlow(undefined);setEvidence([]);setRating("");}
  return <main className="peak-main mx-auto w-full max-w-7xl space-y-5 px-5 py-8 text-ink md:px-10">
    {detail && <Link className={outline+" inline-flex text-accent"} href="/recruitment?tab=progress">← Back to candidate progress</Link>}
    {user.role!=="manager"&&<WorkspaceHeaderActions>
      <RecruitmentGuide key={user.id} role={user.role}/>
      <Messages user={user} requestedConversation={peer} onClose={()=>{if(peer)router.replace("/recruitment");}} onInvitationResponse={()=>void refresh().catch(()=>{})}/>
    </WorkspaceHeaderActions>}
    <header className="peak-title">
      {!detail && <p className="text-sm text-accent">{reviewer?"Reviewer workspace":"Candidate workspace"}{user?", "+user.name:""}</p>}
      <h1 className="mt-1 text-4xl font-semibold sm:text-5xl">{detail ? contact?.candidate_name || "Candidate profile" : tab==="market"?(reviewer?"Talent market":"Job market"):tab==="contacts"?"Recruitment progress":tab==="packages"?(reviewer?"Résumé library":"My résumés"):"My details"}</h1>
      {detail&&contact?.position_title&&<p className="mt-2 text-accent">{contact.position_title} · {contact.position_company}</p>}
      {!detail&&priority&&tab==="market"&&<Link className="priority-link" href={"/recruitment?contact="+priority.id}>
        <Route size={16}/>{reviewer?priority.candidate_name:priority.reviewer_name} · {progressLabel(priority.progress,reviewer)}</Link>}
    </header>
    {!detail && <nav aria-label="Workspace" className="flex flex-wrap gap-2">
      {user.role!=="manager"&&<button className={tab==="market"?pill:outline} aria-pressed={tab==="market"} onClick={()=>setTab("market")}><MountainSnow size={17}/>Market</button>}
      <button className={tab==="packages"?pill:outline} aria-pressed={tab==="packages"} onClick={()=>setTab("packages")}><Files size={16}/>{reviewer?"Browse résumés":"My résumés"}</button>
      <button className={tab==="contacts"?pill:outline} aria-pressed={tab==="contacts"} onClick={()=>{if(reviewer){router.push("/recruitment?tab=progress");setTab("contacts");return;}setTab("contacts");if(!reviewer&&!selected)choose((priority??activeContacts[0]??contacts[0])?.id||"")}}><Route size={16}/>Recruitment progress {contacts.filter(c=>c.status==="pending").length||""}</button>
      {!reviewer&&<button className={tab==="details"?pill:outline} aria-pressed={tab==="details"} onClick={()=>setTab("details")}><UserRound size={16}/>My details</button>}
    </nav>}
    {error&&<p role="alert" className="sticky top-16 z-30 rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
    {tab==="market"&&user.role!=="manager"&&<RecruitmentMarket reviewer={reviewer} resumes={items} onRequest={refresh}/>}
    {tab==="packages"&&<>
      <div className="peak-tools">
        <input className={input+" max-w-md"} placeholder="Search name, school or file" aria-label="Search résumés" type="search" value={search} onChange={e=>setSearch(e.target.value)}/>
        {reviewer&&<label className="flex items-center gap-2"><input type="checkbox" checked={favorites} onChange={e=>setFavorites(e.target.checked)}/> Starred only</label>}
      </div>
      {sheet&&<section className="peak-stage">
        <Alpine/><div className="peak-copy"><h2>{sheet.name||sheet.filename}</h2>
          <p className="peak-sub">{reviewer?sheet.school:sheet.filename}</p>
          <p>{[sheet.degree,sheet.stage].filter(Boolean).join(" · ")}</p>
          <div className="flex gap-2 flex-wrap">
            <Link className={pill} href={"/profiles/"+sheet.id}>Open profile</Link>
            <a className={outline} href={"/api/portal/packages/"+sheet.id+"/pdf"} target="_blank" rel="noreferrer">Read résumé</a>
            {reviewer&&<button className={outline} disabled={busy} aria-label="Star résumé" aria-pressed={sheet.favorite} onClick={()=>toggleStar(sheet)}><Star size={18} fill={sheet.favorite?"#ffb241":"none"}/></button>}
          </div>
        </div>
        <Dossier name={sheet.name} id={sheet.id} previous={filtered.length>1?()=>move(-1):undefined} next={filtered.length>1?()=>move(1):undefined} counter={(index+1)+" / "+filtered.length}/>
      </section>}
      <Section title={filtered.length+" résumés"} collapsible={false}>
        {!filtered.length&&!!items.length&&<p>No results. Try another name or clear the filters.</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map(p=><article key={p.id} className={card}>
            <button className="font-semibold text-accent" onClick={()=>{setFile(p.id);document.querySelector(".peak-stage")?.scrollIntoView({block:"center"})}}>{reviewer?p.name:p.filename}</button><p className="text-sm text-ink/75">{reviewer?[p.school,p.degree,p.stage].filter(Boolean).join(", "):p.stage}</p>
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
      {contact&&!reviewer&&<ProgressTimeline key={contact.id+contact.progress} status={contact.progress} reviewer={reviewer} automated={flow?.review?.state} appointment={contact} now={tick} interviews={linkedSeminars}>{branch}</ProgressTimeline>}
      {!reviewer&&!contact&&<ProgressTimeline status={priority?.progress??activeContacts[0]?.progress??"start"} overview={priority??activeContacts[0]} reviewer={reviewer} interviews={seminars.filter(s=>s.contact_id===(priority??activeContacts[0])?.id)}/>}
      {!reviewer&&tasks.length>0&&<details className="peak-tasks" open={tasks.length<4||undefined}>
        <summary>Next actions ({tasks.length})</summary>
        {tasks.map(({contact:c,step})=><Link key={c.id} href={"/recruitment?contact="+c.id}>
          <strong>{reviewer?c.candidate_name:c.reviewer_name}</strong>
          <span>{step.current===3&&c.interview_at?localDate(c.interview_at)+" UTC+8":c.position_title}</span>
          <b>{step.action} →</b></Link>)}
      </details>}
      {!detail&&reviewer&&<CandidateBoard contacts={contacts} sessions={sessions} now={tick}
        reinvite={c=>setInvitation({id:c.package,name:c.candidate_name,reinvite:true})}/>}
      {!reviewer&&<Section title="Application progress" collapsible={false}><div className="space-y-2">
        {!contacts.length&&<p>No applications or invitations yet.</p>}
        {contacts.map(c=><div key={c.id}
          className={`rounded-xl border p-3 transition hover:border-accent/60 ${selected===c.id?"border-accent/60 bg-accent/10":"border-ink/15 bg-white/40"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {c.position_title&&<p className="font-medium">{c.position_title} · {c.position_company}</p>}
              <ReviewerDetails id={c.reviewer} name={c.reviewer_name} email={c.reviewer_email} company={c.company}/>
            </div>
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
      {contact&&reviewer&&<ProgressTimeline key={contact.id+contact.progress} status={contact.progress} reviewer={reviewer} automated={flow?.review?.state} appointment={contact} now={tick} interviews={linkedSeminars}>{branch}</ProgressTimeline>}
      {contact&&accepted&&flow&&<Planner key={root+flow.interview_at+flow.booked+flow.location} root={root} title={"Interview · "+(contact.position_title||contact.candidate_name)} flow={flow} now={tick} reviewer={reviewer} allowEdit={!!flow.report&&(!flow.booked||canReschedule)} busy={busy} run={run}/>}
      {accepted&&flow?.booked&&flow.review&&<Debrief key={root} root={root} reviewer={reviewer} review={flow.review} run={run} busy={busy}/>}
      {accepted&&!flow&&<p role="status">Preparing interview questions…</p>}
      {accepted&&flow&&<Section id="interview" title={flow.submitted?"Written answers":"Written questions"}><div className="space-y-3">
        {((reviewer&&flow.stage==="question_review")||(!reviewer&&flow.stage==="pre_interview"&&!flow.submitted))&&
          <WrittenRound key={root} root={root} account={account.id} reviewer={reviewer} questions={flow.questions||[]} busy={busy} finish={run}/>}
        {reviewer&&flow.stage==="pre_interview"&&!flow.submitted&&<>
          <p role="status">The questions are finalized. Waiting for {contact?.candidate_name ?? "the candidate"} to submit written answers.</p>
          {!!flow.questions?.length&&<details className={card}>
            <summary className="cursor-pointer font-medium">View finalized questions ({flow.questions.length})</summary>
            <ol className="list-decimal space-y-2 pl-5">{flow.questions.map(q=><li key={q.question_id}>{q.text}</li>)}</ol>
          </details>}
        </>}
        {!reviewer&&flow.stage==="question_review"&&<p>Your reviewer is preparing the questions.</p>}
        {!reviewer&&flow.submitted&&<p>{flow.interview_at?"Your written answers have been submitted.":"Your answers are waiting for review."}</p>}
        {reviewer&&flow.report&&<><p>{flow.report.summary}</p>{flow.questions?.map(q=><div className={card} key={q.question_id}><strong>{q.text}</strong><p>{flow.report?.answers[q.question_id]}</p><p className="text-sm text-ink/75">{flow.report?.comments[q.question_id]}</p></div>)}
          <InterviewFollowUps key={root} root={root}/>
        </>}
        {flow.interview_history.length>0&&<details className={card}>
          <summary className="cursor-pointer font-medium">Previous interview times</summary>
          <ul className="mt-2 space-y-1 text-sm">{flow.interview_history.map((entry,index)=>
            <li key={index}>{localDate(entry.interview_at)} (UTC+8), {entry.location} · {entry.booked?"Previously confirmed":"Previously proposed"}</li>)}</ul>
        </details>}
      </div></Section>}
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
        {contact.position_title&&<p className="mt-3 font-medium">{contact.position_title} · {contact.position_company}</p>}
        {canRespond&&<div id="contact-response" className="mt-3 flex gap-2 scroll-mt-24">
          <button className={pill} disabled={busy} onClick={()=>run(root+"/respond?accept=true")}>{applying?"Accept application":"Accept contact invitation"}</button>
          <button className={outline} disabled={busy} onClick={()=>run(root+"/respond?accept=false")}>Decline</button>
        </div>}
        {accepted && reviewer && <div className="mt-3 space-y-2">
          {linkedSeminars.map(s=><div key={s.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-xl border border-ink/15 bg-white/40 px-4 py-3 text-sm">
            {s.accepted ? <Link className="text-accent link-btn" href={`/seminar?session=${encodeURIComponent(s.id)}`}>{s.title}</Link> : <strong>{s.title}</strong>}
            <span className="text-slate-600">({s.revision?"Report published · v"+s.revision:s.recordings_submitted?"Recordings submitted":"Awaiting reviewer recordings"})</span>
          </div>)}
          {contact.progress==="interview_confirmed"&&!linkedSeminars.length&&<Link className={outline+" inline-block"} href={`/seminar?contact=${encodeURIComponent(contact.id)}`}>Add interview recordings</Link>}
        </div>}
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
      </>}
    </>}
    {invitation && <ContactInvitationDialog packageId={invitation.id} name={invitation.name} primaryCompany={user.company} reinvite={invitation.reinvite}
      onClose={()=>setInvitation(undefined)} onSent={(status,contact)=>{
        if (invitation.reinvite) setItems(current=>current.map(item=>item.id===invitation.id?{...item,contact_status:status}:item));
        setInvitation(undefined);
        if (contact) router.push(`/recruitment?contact=${encodeURIComponent(contact)}`);
        void refresh().catch(()=>{});
      }}/>}
  </main>;
}
