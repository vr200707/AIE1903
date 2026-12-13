import {useState} from "react";
import {GitBranch} from "lucide-react";
import Link from "next/link";
import {seminarRequest} from "@/lib/seminar";
import {pill,outline} from "@/lib/portal";

export type Seminar = {id:string; contact_id:string; title:string; accepted:boolean; recordings_submitted:boolean; revision:number;
  enrichment?:boolean; decision?:"pending"|"accepted"|"declined"; initiator?:string};

export default function Enrichment({contact,reviewer,session,update}:{
  contact:string; reviewer:boolean; session?:Seminar; update:(value:Seminar)=>void
}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pending=session?.decision==="pending";
  const incoming=pending&&session.initiator!==(reviewer?"reviewer":"candidate");
  async function submit(accept?:boolean){
    setBusy(true);
    setError("");
    try{
      update(await (accept===undefined
        ?seminarRequest<Seminar>("","POST",{contact_id:contact,title:"Résumé enrichment seminar",enrichment:true})
        :seminarRequest<Seminar>("/"+session!.id+"/respond?accept="+accept,"POST")));
    }catch(e){setError(e instanceof Error?e.message:"Please try again.");}
    finally{setBusy(false);}
  }
  return <aside id="enrichment" className="flex scroll-mt-24 flex-wrap items-center gap-4 border-t border-dashed border-teal-700/30 bg-teal-50/70 px-6 py-5">
    <GitBranch aria-hidden className="text-teal-700"/>
    <div className="min-w-48 flex-1 text-sm">
      <h3 className="font-semibold">Résumé enrichment · Optional</h3>
      <p aria-live="polite">{pending?incoming?"Seminar requested. Accept to enable analysis.":"Seminar requested · Waiting for a response":
        session?.accepted?session.revision?"Seminar report published":session.recordings_submitted?"Seminar analysis in progress":"Seminar accepted · Awaiting reviewer recordings":
        session?"Seminar declined. Recruitment continues.":"Add a seminar analysis to this résumé. Scheduling stays independent."}</p>
      {error&&<p role="alert">{error}</p>}
    </div>
    {incoming?<><button className={pill} disabled={busy} onClick={()=>submit(true)}>Accept seminar</button>
      <button className={outline} disabled={busy} onClick={()=>submit(false)}>Decline</button></>:
      session?.accepted?(reviewer||session.revision>0)&&<Link className={outline} href={"/seminar?session="+session.id+(reviewer&&session.revision?"&step=5":"")}>{session.revision?"View seminar report":"Open seminar"}</Link>:
      !pending&&<button disabled={busy} className={outline} onClick={()=>submit()}>{busy?"Sending…":"Request seminar"}</button>}
  </aside>;
}
