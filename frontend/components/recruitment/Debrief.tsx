import {useState} from "react";
import {AudioLines,Cloud,FileCheck2,Quote,Sparkles} from "lucide-react";
import {outline,pill} from "@/lib/portal";

export type Review={state:string;lines:{part:number;seconds:number;speaker:string;text:string}[];
  report?:{summary:string;topics:{topic:string;finding:string;source:number;follow_up:string}[]}};
const clock=(s:number)=>[Math.floor(s/60),s%60].map(x=>String(x).padStart(2,"0")).join(":");
export default function Debrief({review,reviewer,run,root,busy}:{review:Review;reviewer:boolean;root:string;busy:boolean;run:(path:string)=>Promise<void>}){
  const [open,setOpen]=useState(false);
  const [publishing,setPublishing]=useState(false);
  const {state,report,lines}=review;
  const index=state==="published"?3:state==="draft"||lines.length?2:state==="waiting"?1:0;
  return <section id="debrief" className="debrief">
    <header><h2>Interview debrief</h2><b>{state==="published"?"Published":report?"Private draft":state==="quota"?"Tencent quota reached":state==="paused"?"Sync paused":state==="failed"?"Unavailable":state==="draft"?"Awaiting review":"Cloud recording requested"}</b></header>
    <ol>{[Cloud,AudioLines,Sparkles,FileCheck2].map((Icon,i)=><li key={i} data-on={i<=index}><Icon size={17}/>{["Tencent Cloud","Transcript","AI notes","Report"][i]}</li>)}</ol>
    {state==="failed"&&<p>Room creation could not be verified. Automatic recording sync is unavailable.</p>}
    {state==="waiting"&&<p>Recording is requested when the host joins. After the scheduled end, we’ll check for an authorized transcript.</p>}
    {state==="analysing"&&<p>Preparing evidence-linked notes…</p>}
    {state==="quota"&&<p>Automatic sync paused. {reviewer&&<>Retry once Tencent MCP usage is available again. <button className={outline} disabled={busy} onClick={()=>run(root+"/recruitment/debrief/retry")}>Retry</button></>}</p>}
    {state==="paused"&&<p>{lines.length?"Analysis unavailable.":"Transcript not available yet. Check cloud recording and transcript permissions."}
      {reviewer&&<button className={outline+" ml-3"} disabled={busy} onClick={()=>run(root+"/recruitment/debrief/retry")}>Retry</button>}</p>}
    {state==="draft"&&!reviewer&&<p>The reviewer is checking the draft.</p>}
    {report&&<><p>{report.summary}</p>
    {report.topics.map((topic,i)=>{
      const line=lines[topic.source-1];
      return <article key={i}><h3>{topic.topic}</h3><p>{topic.finding}</p>
        {line&&<blockquote><Quote size={16}/><span>Part {line.part} · {clock(line.seconds)} · {line.speaker}</span>{line.text}</blockquote>}
        <p><strong>Follow-up</strong> · {topic.follow_up}</p></article>
    })}</>}
    {!!lines.length&&<button className={outline} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Hide":"View"} transcript · {lines.length} passages</button>}
    {open&&lines.map((l,i)=><p key={i}><strong>{l.part} · {clock(l.seconds)} · {l.speaker}</strong> {l.text}</p>)}
    {reviewer&&state==="draft"&&<footer>{publishing?<><p>The candidate will see the full transcript and AI notes.</p>
      <button className={outline} onClick={()=>setPublishing(false)}>Cancel</button>
      <button className={pill} disabled={busy} onClick={()=>run(root+"/recruitment/debrief/publish")}>Confirm publication</button></>:
      <><p>Verify AI notes against the transcript before sharing.</p><button className={pill} onClick={()=>setPublishing(true)}>Publish report</button></>}</footer>}
  </section>
}
