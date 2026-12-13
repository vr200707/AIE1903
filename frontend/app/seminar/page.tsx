"use client";
import Link from "next/link";
import {Suspense,useEffect,useRef,useState} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import {useWorkspaceAccount} from "@/components/PortalGate";
import {usePortalData} from "@/components/coordination/usePortalData";
import Agenda from "@/components/recruitment/Agenda";
import SessionWorkspace from "@/components/seminar/SessionWorkspace";
import {seminarRequest,sessionLabel,type SessionInfo} from "@/lib/seminar";
import {input,pill,outline} from "@/lib/portal";
import type {Invitation} from "@/lib/coordination";

function CreateSeminar({contact}:{contact:string}){
  const router=useRouter(),user=useWorkspaceAccount(),nonce=useRef("");
  const {data,error}=usePortalData<{id:string;progress:string;candidate_name:string}[]>("/contacts");
  const [title,setTitle]=useState(""),[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
  const candidate=data?.find(c=>c.id===contact&&c.progress==="interview_confirmed");
  return <><h1 className="text-3xl font-semibold">Add interview recordings</h1>
    {candidate&&user.role==="reviewer"?<form className="space-y-4" onSubmit={async e=>{
      e.preventDefault();if(busy)return;setBusy(true);setFailure("");
      try{nonce.current||=Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
        const record=await seminarRequest<SessionInfo>("","POST",{contact_id:contact,title,nonce:nonce.current});
        router.replace(`/seminar?session=${record.id}`);
      }catch(e){setFailure(String(e));setBusy(false);}
    }}><p>{candidate.candidate_name}</p><label>Interview topic<input className={input} required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <button disabled={busy||!title.trim()} className={pill}>Continue to recordings</button></form>:
    <p>{data?"A confirmed interview with this candidate is required.":"Loading interview…"}</p>}
    {(failure||error)&&<p role="alert">{failure||error}</p>}</>;
}
function Directory({invites}:{invites:boolean}){
  const requests=usePortalData<Invitation[]>("/requests",5000);
  const [records,setRecords]=useState<SessionInfo[]>(),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;const load=()=>seminarRequest<SessionInfo[]>().then(r=>{if(active){setRecords(r.filter(item=>item.accepted!==false));setError("");}},
      e=>{if(active)setError(e.message);});
    void load();const timer=setInterval(load,5000);return ()=>{active=false;clearInterval(timer);};
  },[]);
  return <><Agenda requests={requests.data}/>
    <nav aria-label="Seminar views" className="flex flex-wrap gap-2">
      <Link className={invites?outline:pill} aria-current={!invites?"page":undefined} href="/seminar">Seminar Records</Link>
      <Link className={invites?pill:outline} aria-current={invites?"page":undefined} href="/seminar?tab=invitations">Seminar Invitations</Link></nav>
    {(invites?requests.error:error)&&<p role="alert">{invites?requests.error:error}</p>}
    {invites?<>{requests.data?.map(r=><article key={r.id} className="border-b border-ink/20 py-3">
      <Link className="font-semibold text-accent link-btn" href={`/requests/${r.id}`}>{r.round_name}</Link>
      <p>{r.candidate_name}, {r.reviewer_name}</p><p>{r.status.replaceAll("_"," ")}, Your reply: {r.decision||"None"}</p></article>)}
      {!requests.data?.length&&<p>{requests.data?"No seminar invitations yet.":"Loading invitations…"}</p>}</>:
    <>{records?.map(r=><article key={r.id} className="border-b border-ink/20 py-3">
      <Link className="font-semibold text-accent link-btn" href={`/seminar?session=${r.id}`}>{r.title}</Link>
      <p>{r.candidate_name}, {r.reviewer_name}</p><p>{sessionLabel(r)}, {r.operator==="manager"?"Manager arranged":"Reviewer arranged"}</p>
    </article>)}{!records?.length&&<p>{records?"No seminar records yet.":"Loading records…"}</p>}</>}</>;
}
function Workspace(){
  const params=useSearchParams(),id=params.get("session"),contact=params.get("contact");
  if(id)return <SessionWorkspace key={id} id={id} backHref="/seminar"/>;
  return <main className="mx-auto max-w-5xl space-y-5 px-6 py-8 text-ink">{contact?
    <><Link href="/seminar" className="text-accent link-btn">Back to seminar records</Link><CreateSeminar contact={contact}/></>:
    <Directory invites={params.get("tab")==="invitations"}/>}</main>;
}
export default function Page(){return <Suspense><Workspace/></Suspense>;}
