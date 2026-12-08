"use client";
import { useState } from "react";
import { daySlots,localInput,timeLabel,type Invitation } from "@/lib/coordination";

export default function ResponseForm({request,busy,submit}:{request:Invitation;busy:boolean;
  submit:(decision:"accept"|"decline",slots:number[])=>void}){
  const min=localInput(request.window_start).slice(0,10), max=localInput(request.window_end-1).slice(0,10);
  const [now]=useState(()=>Date.now()/1000);
  const [day,setDay]=useState(localInput(Math.min(request.window_end-1, Math.max(now,request.window_start))).slice(0,10));
  const [chosen,setChosen]=useState<number[]>(request.slots);
  const [answer,setAnswer]=useState<"accept"|"decline">("accept");
  const slots=daySlots(request.window_start,request.window_end,day,now);
  return <form onSubmit={e=>{e.preventDefault();submit(answer,answer==="accept"?chosen:[]);}}>
    <fieldset disabled={busy}><legend>Your response</legend><div className="coord-actions">
      {(["accept","decline"] as const).map(v=><label key={v}><input type="radio" name="decision" checked={answer===v}
        onChange={()=>setAnswer(v)}/> {v==="accept"?"Accept invitation":"Decline invitation"}</label>)}</div></fieldset>
    {answer==="accept"&&<><label>Availability date (UTC+8)<input type="date" value={day} min={min} max={max} onChange={e=>setDay(e.target.value)}/></label>
      <fieldset disabled={busy}><legend>Available half-hour slots · {chosen.length} selected</legend>
        <div className="coord-slots">{slots.map(s=><label key={s}><input type="checkbox" checked={chosen.includes(s)}
          onChange={e=>setChosen(v=>e.target.checked?[...v,s]:v.filter(i=>i!==s))}/> {timeLabel(s).slice(-5)}</label>)}</div>
        {!slots.length&&<p>No available slots for this date.</p>}</fieldset></>}
    <button disabled={busy||(answer==="accept"&&!chosen.length)}>Submit response</button></form>;
}
