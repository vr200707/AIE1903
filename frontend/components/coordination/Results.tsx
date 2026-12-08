"use client";
import Link from "next/link";
import {Suspense} from "react";
import {useSearchParams} from "next/navigation";
import {timeLabel,type RequestRow} from "@/lib/coordination";
import {sessionLabel,type SessionInfo} from "@/lib/seminar";
import SessionWorkspace from "@/components/seminar/SessionWorkspace";
import {usePortalData} from "./usePortalData";

function ResultsList(){
  const round=useSearchParams().get("round");
  const {data,error}=usePortalData<(RequestRow & {session:SessionInfo})[]>("/manager/results"+(round?"?round_id="+encodeURIComponent(round):""),4000);
  return <>{round&&<Link href="/manager/results">All rounds</Link>}
    <p role="status">{error||(!data?"Loading results…":`${data.length} confirmed seminars`)}</p>
    {data?.map(r=><article key={r.id}><div className="coord-row"><h2>{r.round_name}</h2><span>{timeLabel(r.scheduled!)} UTC+8</span></div>
      <p>{r.candidate_name} · {r.reviewer_name}</p><p>{sessionLabel(r.session)}</p>
      <Link href={`/manager/results/${r.id}`}>{r.session.recordings_submitted?"Open analysis workspace":"Submit seminar recordings"}</Link></article>)}</>;
}
export function Results(){return <Suspense><ResultsList/></Suspense>;}
export function Report({id}:{id:string}){
  const {data,error}=usePortalData<{id:string;round_id:string}>(`/manager/results/${id}/report`);
  return data?<SessionWorkspace key={data.id} id={data.id} backHref={"/manager/results?round="+data.round_id}/>:
    <main className="coord"><p role="status">{error||"Loading workspace…"}</p></main>;
}
