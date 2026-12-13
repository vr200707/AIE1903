import Link from "next/link";
import {useState} from "react";
import {ArrowUpRight, CalendarDays, CheckCheck, FileText, MessageCircle, NotebookPen, Search, Users, Video, X, Zap} from "lucide-react";
import {appointmentPhase,recruitmentProgress} from "@/lib/recruitment-progress";
import type {Seminar} from "./Enrichment";
import s from "./CandidateBoard.module.css";

type Entry={review_state?:string;id:string;candidate_name:string;position_title?:string;position_company?:string;position_id?:string;package:string;status:string;progress:string;interview_at?:string;booked?:boolean;location?:string};
const stages=["Contact","Questions","Schedule","Interview","Review","Report","Declined"];
const icons=[MessageCircle,NotebookPen,CalendarDays,Video,FileText,CheckCheck,X];
const normalize=(v:string)=>v.toLowerCase().replace(/\s/g,"");
const date=new Intl.DateTimeFormat("en-GB",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kuala_Lumpur"});

export default function CandidateBoard({contacts,sessions,now,reinvite}:{contacts:Entry[];sessions:Seminar[];now:number;reinvite:(c:Entry)=>void}){
  const [query,setQuery]=useState("");
  const [stage,setStage]=useState(-1);
  const [attention,setAttention]=useState(false);
  const grouped=new Map<string,Seminar[]>();
  for(const item of sessions){
    if(!grouped.has(item.contact_id))grouped.set(item.contact_id,[]);
    grouped.get(item.contact_id)!.push(item);
  }
  const rows=contacts.map(c=>{
    const all=grouped.get(c.id)||[];
    const recordings=all.filter(x=>!x.enrichment);
    const step=recruitmentProgress(c.progress,true,recordings);
    const state=c.review_state;
    const retry=state==="quota"||state==="paused";
    const cloud=retry||state==="analysing"||state==="draft"||state==="published";
    const index=step.closed?6:state==="published"?5:cloud?4:step.current;
    const incoming=all.some(x=>x.enrichment&&x.decision==="pending"&&x.initiator==="candidate");
    const start=c.booked&&c.interview_at?Date.parse(c.interview_at):0;
    const phase=appointmentPhase(c.interview_at,now);
    const ended=index===3&&phase==="elapsed"&&state!=="waiting";
    const soon=index===3&&(phase==="soon"||phase==="live");
    const missing=index===3&&(c.location==="Tencent Meeting · link needed"||c.location==="Tencent Meeting · quota reached");
    const action=incoming?"Reply to seminar":retry?"Check sync":state==="draft"?"Review AI notes":state==="analysing"?"Analysing":ended?"Add recordings":missing?"Share meeting link":soon?"View meeting":index===3?"Scheduled":index===5?"Open report":step.action;
    const due=!step.closed&&(incoming||retry||state==="draft"||ended||missing||soon||!cloud&&!!step.action&&index!==3&&index!==5);
    const hint=cloud?"Interview debrief":index===3&&start?date.format(start)+" UTC+8":step.next;
    return {c,index,cloud,incoming,action,due,hint,priority:soon?0:due?1:index===3?2:step.closed?4:3,start};
  }).sort((a,b)=>a.priority-b.priority||a.start-b.start);
  const searched=rows.filter(({c,due})=>(!attention||due)&&normalize([c.candidate_name,c.position_title,c.position_company].join(" ")).includes(normalize(query)));
  const shown=searched.filter(row=>stage===-1||row.index===stage);
  const count=rows.filter(x=>x.due).length;
  return <section className={s.board} aria-label="Candidate progress">
    <div className={s.top}>
      <div><h2><Users size={21}/> Select a candidate</h2><p aria-live="polite">{shown.length} of {rows.length} applications</p></div>
      <button className={s.focus} aria-pressed={attention} onClick={()=>{setAttention(!attention);setStage(-1)}}><Zap size={16}/>Needs you · {count}</button>
      <label className={s.search}><Search size={18}/><input type="search" aria-label="Search candidates or positions" placeholder="Search by candidate or position" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    <div className={s.steps} aria-label="Filter by recruitment stage">
      {["All",...stages].map((name,n)=>{
        const i=n-1,Icon=icons[i]||Users;
        const total=i===-1?searched.length:searched.filter(r=>r.index===i).length;
        return <button key={name} aria-pressed={stage===i} onClick={()=>setStage(stage===i?-1:i)}>
          <Icon size={17}/><b>{total}</b><span>{name}</span>
        </button>
      })}
    </div>
    {!shown.length&&<div className={s.empty}>{rows.length?<><p>No candidates match these filters.</p><button onClick={()=>{setStage(-1);setQuery("");setAttention(false)}}>Reset filters</button></>:<Link href="/recruitment">Invite your first candidate in Market →</Link>}</div>}
    {shown.map(({c,index,cloud,incoming,action,due,hint})=><article key={c.id}>
      <Link className={s.row} href={"/recruitment?contact="+encodeURIComponent(c.id)+(incoming?"#enrichment":cloud?"#debrief":"")}>
        <div className={s.person}>
          <span aria-hidden>{c.candidate_name.split(" ").map(x=>x[0]).slice(0,2).join("")}</span>
          <div><h3>{c.candidate_name}</h3><p>{c.position_title||c.position_company||"General application"}</p></div>
        </div>
        <div className={s.progress}>
          <strong>{stages[index]}</strong>
          <div>{stages.slice(0,6).map((name,i)=><i key={name} title={name} data-tone={index===6?"":i<index||index===5?"past":i===index?"current":""}/>)}</div>
        </div>
        <div className={s.task} data-due={due}><strong>{action||"View progress"}</strong><p>{hint}</p></div>
        <ArrowUpRight size={19}/>
      </Link>
      {index===6&&!c.position_id&&<button className={s.again} onClick={()=>reinvite(c)}>Invite again</button>}
    </article>)}
  </section>
}
