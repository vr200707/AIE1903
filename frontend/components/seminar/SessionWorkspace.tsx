"use client";
import Link from "next/link";
import {useCallback,useEffect,useState} from "react";
import Submission from "./Submission";
import SeminarReview from "./SeminarReview";
import {seminarRequest,sessionLabel,timecode,type Seminar,type SessionInfo} from "@/lib/seminar";

type Report=Pick<Seminar,"videos"|"observations"> & {partial_scan:boolean;revision:number};

export default function SessionWorkspace({id,backHref}:{id:string;backHref:string}){
  const [info,setInfo]=useState<SessionInfo>(),[draft,setDraft]=useState<Seminar>(),[report,setReport]=useState<Report>();
  const [error,setError]=useState(""),[workspaceError,setWorkspaceError]=useState(""),[attempt,setAttempt]=useState(0);
  const refresh=useCallback(async()=>{setInfo(await seminarRequest<SessionInfo>(`/${id}/info`));},[id]);
  useEffect(()=>{
    let active=true;
    const load=()=>seminarRequest<SessionInfo>(`/${id}/info`).then(s=>{if(active){setInfo(s);setError("");}},
      e=>{if(active)setError(e.message);});
    void load();const timer=setInterval(load,4000);
    return ()=>{active=false;clearInterval(timer);};
  },[id]);
  const operator=info?.can_operate,revision=info?.revision,submitted=info?.recordings_submitted;
  useEffect(()=>{
    let active=true;
    const fail=(e:Error)=>{if(active)setWorkspaceError(e.message);};
    if(operator)seminarRequest<Seminar>(`/${id}`).then(s=>{if(active){setDraft(s);setWorkspaceError("");}},fail);
    else if(revision)seminarRequest<Report>(`/${id}/published`).then(s=>{if(active){setReport(s);setWorkspaceError("");}},fail);
    return ()=>{active=false;};
  },[id,operator,revision,submitted,attempt]);
  if(operator&&draft?.recordings_submitted)return <SeminarReview initial={draft} backHref={backHref} revision={revision}/>;
  return <main className="mx-auto max-w-5xl space-y-5 px-6 py-8 text-ink">
    <Link className="text-accent underline" href={backHref}>{backHref.startsWith("/manager")?"Back to results":"Back to seminar records"}</Link>
    {error&&<p role="alert">{error}</p>}
    {workspaceError&&<p role="alert">{workspaceError} <button className="underline" onClick={()=>setAttempt(n=>n+1)}>Retry</button></p>}
    {info?<><header><h1 className="text-3xl font-semibold">{info.title}</h1>
      <p>{info.candidate_name} · {info.reviewer_name}{info.scheduled_at&&" · "+info.scheduled_at}</p></header>
      <p role="status">{sessionLabel(info)}</p>
      {operator&&draft&&!submitted&&<Submission invitation={draft} refresh={refresh}/>}
      {!operator&&report&&<section className="space-y-4"><h2 className="text-xl font-semibold">Published report · v{report.revision}</h2>
        {report.partial_scan&&<p>The scan completed with warnings. Feedback covers only the footage successfully analyzed.</p>}
        {report.observations.map(o=><article key={o.id} className="border-b border-ink/20 py-3">
          <strong>{timecode(o.start_ms)} to {timecode(o.end_ms)} · {o.dimension.replaceAll("_"," ")}</strong>
          <p>{o.observed_action}</p><p>{o.comment}</p><p>Organizer assessment: {o.review_status}</p></article>)}
        {!report.observations.length&&<p>No supported observations in the analyzed footage.</p>}
        {(["speaker","screen"] as const).map(v=>report.videos[v]&&<figure key={v}><figcaption>{v==="speaker"?"Speaker recording":"Screen recording"}</figcaption>
          <video className="w-full max-h-96" controls preload="metadata" src={`/api/seminars/${id}/published/videos/${v}`}/></figure>)}
      </section>}</>:!error&&<p>Loading seminar…</p>}
  </main>;
}
