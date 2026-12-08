"use client";
import Link from "next/link";
import {useEffect,useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {Check, Mail, Play, Square} from "lucide-react";
import {portal} from "@/lib/portal";
import {stateLabel,timeLabel,type Candidate,type Faculty,type RequestRow,type Round,type Smtp} from "@/lib/coordination";
import {useAction,usePortalData} from "./usePortalData";

type Choice={id:string;name:string;detail:string;disabled?:boolean};
function Pool({label,people,selected,toggle}:{label:string;people:Choice[];selected:string[];toggle:(id:string)=>void}){
  const [query,setQuery]=useState("");
  return <fieldset><legend>{label} ({selected.length} selected)</legend>
    <input type="search" aria-label={`Filter ${label}`} placeholder={`Filter ${label.toLowerCase()}`} value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="coord-pool">{people.filter(p=>(p.name+" "+p.detail).toLowerCase().includes(query.toLowerCase())).map(p=>
      <label key={p.id}><input type="checkbox" disabled={p.disabled} checked={selected.includes(p.id)} onChange={()=>toggle(p.id)}/>
        <span>{p.name}<small>{p.detail}</small></span></label>)}</div></fieldset>;
}

export function MatchRow({row,time,choose,confirm,busy}:{row:RequestRow;time:number|undefined;choose:(s:number)=>void;confirm:()=>void;busy:boolean}){
  return <tr><th scope="row"><Link href={`/profiles/${row.package}`}>{row.candidate_name}</Link></th>
    <td>{row.reviewer?<Link href={`/faculty/${row.reviewer}`}>{row.reviewer_name}</Link>:"Unassigned"}</td>
    <td>{row.reason}<small>{stateLabel(row.status)} · attempt {row.attempt+1}</small>{row.closure&&<small>{row.closure}</small>}</td>
    <td>{row.candidate_response??"Pending"}</td><td>{row.reviewer_response??"Pending"}</td>
    <td>{row.options.length?<label>{row.options.length} common {row.options.length===1?"time":"times"}
      <select aria-label={`Final time for ${row.candidate_name}`} value={time??""} onChange={e=>choose(Number(e.target.value))}>
        <option value="" disabled>Choose a time</option>{row.options.map(s=><option key={s} value={s}>{timeLabel(s)}{s===row.recommended?" (suggested)":""}</option>)}
      </select></label>:row.scheduled?timeLabel(row.scheduled):"Not available"}</td>
    <td>{row.options.length>0&&<button disabled={busy||time==null} onClick={confirm}><Check size={15}/>Confirm</button>}</td></tr>;
}

export default function RoundDesk(){
  const router=useRouter(),last=useRef<{id:string;finished:boolean}|null>(null);
  const rounds=usePortalData<Round[]>("/manager/rounds",3000),requests=usePortalData<RequestRow[]>("/manager/requests",3000);
  const candidates=usePortalData<Candidate[]>("/manager/candidates"),reviewers=usePortalData<Faculty[]>("/manager/reviewers");
  const email=usePortalData<Smtp>("/manager/email");
  const [cs,setCs]=useState<string[]>([]),[rs,setRs]=useState<string[]>([]),[selected,setSelected]=useState("");
  const [choices,setChoices]=useState<Record<string,number>>({});
  const nonce=useRef(""),locked=useRef(false);
  const {act,busy,message}=useAction(async()=>{await Promise.all([rounds.refresh(),requests.refresh()]);});
  const current=rounds.data?.find(r=>r.id===selected)??rounds.data?.[0];
  const rows=(requests.data??[]).filter(r=>r.round_id===current?.id);
  const [ending,setEnding]=useState("");
  useEffect(()=>{
    if(!current)return;
    if(last.current?.id===current.id&&!last.current.finished&&current.finished)
      router.push("/manager/results?round="+current.id);
    last.current={id:current.id,finished:Boolean(current.finished)};
  },[current,router]);
  const time=(r:RequestRow)=>r.options.includes(choices[r.id])?choices[r.id]:r.recommended??undefined;
  const eligible=rows.filter(r=>r.options.length&&time(r)!=null);
  function toggle(ids:string[],set:(v:string[])=>void,id:string){
    nonce.current="";set(ids.includes(id)?ids.filter(i=>i!==id):[...ids,id]);
  }
  async function start(){
    if(locked.current)return;
    locked.current=true;
    try{await act(async()=>{
      if(!nonce.current)nonce.current=Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      const result=await portal<{id:string}>("/manager/auto-rounds","POST",{candidates:cs,reviewers:rs,nonce:nonce.current});
      setSelected(result.id);setCs([]);setRs([]);nonce.current="";
    },"Round started.");}finally{locked.current=false;}
  }
  async function confirm(list:RequestRow[]){
    await act(async()=>{
      const failures:string[]=[];
      for(const r of list){
        try{await portal(`/manager/requests/${r.id}/schedule`,"POST",{start:time(r)});}
        catch(e){failures.push(`${r.candidate_name}: ${e instanceof Error?e.message:"Confirmation failed."}`);}
      }
      if(failures.length){await requests.refresh();throw new Error(failures.join(" "));}
    },"Schedule confirmed.");
  }
  return <><section><div className="coord-row"><h2>New seminar round</h2><Link href="/manager/email"><Mail size={15} className="inline"/> Email settings</Link></div>
    <p>Sender: {email.data?.from_email??"Loading"} · {email.data?.configured?"SMTP configured":"SMTP not configured"}</p>
    <p className="text-sm">Before external delivery, check PORTAL_FRONTEND_BASE_URL: <strong>{email.data?.frontend_url||"Not configured"}</strong></p>
    <div className="coord-fields"><Pool label="Candidates" selected={cs} toggle={id=>toggle(cs,setCs,id)} people={(candidates.data??[]).map(c=>({...c,detail:c.packages[0]?.filename??"No resume",disabled:!c.packages.length||busy}))}/>
      <Pool label="Reviewers" selected={rs} toggle={id=>toggle(rs,setRs,id)} people={(reviewers.data??[]).map(r=>({...r,detail:r.institution||r.keywords.join(", ")||"No research keywords",disabled:busy}))}/></div>
    <button disabled={busy||!cs.length||!rs.length} onClick={()=>void start()}><Play size={15}/>Start round</button></section>
    <p role="status">{message||rounds.error||requests.error||candidates.error||reviewers.error||email.error}</p>
    <section><div className="coord-row"><h2>Match and response tracker</h2>{eligible.length>0&&<button disabled={busy} onClick={()=>void confirm(eligible)}><Check size={15}/>Confirm all ({eligible.length})</button>}</div>
      {current?<><label>Round<select value={current.id} onChange={e=>setSelected(e.target.value)}>{rounds.data?.map(r=><option value={r.id} key={r.id}>{r.name} · {r.id.slice(-6)}</option>)}</select></label>
        <p>{timeLabel(current.window_start)} to {timeLabel(current.window_end)} UTC+8 · {current.minutes} minutes per session</p>
        {current.ended||current.finished?<Link href={`/manager/results?round=${current.id}`}>View round results</Link>:
          <button disabled={busy} onClick={()=>setEnding(current.id)}><Square size={15}/>End coordination</button>}
        {ending===current.id&&<div role="alertdialog" aria-label="End this coordination round" className="border-l-2 border-amber-600 p-3">
          <strong>End this round?</strong><p>{rows.filter(r=>["confirmed","schedule_approved"].includes(r.status)).length} confirmed or reserved seminars will be kept. Open invitations will close and no new matches will be sent.</p>
          <div className="coord-actions"><button disabled={busy} onClick={()=>setEnding("")}>Keep coordinating</button>
            <button disabled={busy} onClick={()=>void act(async()=>{
              await portal(`/manager/rounds/${current.id}/end`,"POST");setEnding("");
              last.current={id:current.id,finished:true};router.push("/manager/results?round="+current.id);
            },"Coordination ended.")}>End round</button></div></div>}
        {current.generation==="generating"&&<p role="status">Waiting for profiles and preparing matches…</p>}
        {current.generation==="failed"&&<p role="status">Match generation failed.</p>}
        {rows.length>0&&<div className="coord-scroll" tabIndex={0} aria-label="Match tracker"><table className="coord-tracker"><thead><tr>{["Candidate","Reviewer","Match and progress","Candidate reply","Reviewer reply","Common times (UTC+8)","Final approval"].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map(r=><MatchRow key={r.id} row={r} time={time(r)} busy={busy} choose={s=>setChoices(prev=>({...prev,[r.id]:s}))} confirm={()=>void confirm([r])}/>)}</tbody></table></div>}</>:<p>{rounds.data?"No rounds yet.":"Loading rounds…"}</p>}</section></>;
}
