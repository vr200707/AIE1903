"use client";
import { use } from "react";
import Link from "next/link";
import ResponseForm from "@/components/coordination/ResponseForm";
import { useAction,usePortalData } from "@/components/coordination/usePortalData";
import { stateLabel,timeLabel,type Invitation } from "@/lib/coordination";
import { portal } from "@/lib/portal";

export default function Page({params}:{params:Promise<{id:string}>}){
  const {id}=use(params),path=`/requests/${id}`;
  const {data:r,error,refresh}=usePortalData<Invitation>(path,10000);
  const {busy,message,act}=useAction(refresh);
  return <main className="coord"><Link href="/seminar?tab=invitations">Back to seminar invitations</Link><header><small>Seminar invitation</small><h1>{r?.round_name||"Seminar request"}</h1></header>
    <p role="status">{error||message||(!r?"Loading invitation…":"")}</p>
    {r&&<><h2>{r.candidate_name} / <Link href={`/faculty/${r.reviewer}`}>{r.reviewer_name}</Link></h2><p>{r.reason}</p>
      <p>{timeLabel(r.window_start)} to {timeLabel(r.window_end)} UTC+8 · {r.minutes} minutes</p>
      <p>Status: {stateLabel(r.status)}{r.decision&&` · Your response: ${r.decision}`}</p>
      {r.slots.length>0&&<details><summary>Your availability ({r.slots.length} slots)</summary><p>{r.slots.map(timeLabel).join(", ")}</p></details>}
      {r.status==="invitations_sent"&&!r.decision&&<ResponseForm key={r.id} request={r} busy={busy} submit={(decision,slots)=>
        void act(()=>portal(path,"POST",{decision,slots}),"Response recorded.")}/>}
      {r.status==="confirmed"&&r.scheduled&&<p>{timeLabel(r.scheduled)} UTC+8 · <Link href={`/seminar?session=${r.seminar_id}`}>Open seminar</Link></p>}
    </>}</main>;
}
