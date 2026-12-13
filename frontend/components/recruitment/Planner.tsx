import {useEffect,useState} from "react";
import {CalendarPlus, Clipboard, Video, CalendarCheck, MapPin, Link2} from "lucide-react";
import {input,outline,pill} from "@/lib/portal";

import {appointmentPhase} from "@/lib/recruitment-progress";
import TimeBlocks from "./TimeBlocks";
const auto="Tencent Meeting · automatic";
import type {Review} from "./Debrief";
type Plan={review?:Review;cloud_enabled?:boolean;preferred?:string[];blocked?:string[];tencent?:boolean;submitted?:boolean;interview_at?:string;location?:string;booked:boolean;alternatives?:string[];suggestions?:string[]};
const label=(date:string)=>new Date(date).toLocaleString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kuala_Lumpur"});
const utc=(date:Date)=>date.toISOString().replace(/[-:]/g,"").replace(/\.\d+Z/,"Z");
function calendar(id:string,title:string,start:string,place:string){
  const escape=(s:string)=>s.replace(/\\/g,"\\\\").replace(/\r?\n|\r/g,"\\n").replace(/[,;]/g,"\\$&");
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//AIE1903//Interview//EN","BEGIN:VEVENT",
    "UID:"+id+"@aie1903.local","DTSTAMP:"+utc(new Date()),"DTSTART:"+utc(new Date(start)),
    "DTEND:"+utc(new Date(Date.parse(start)+45*60000)),"SUMMARY:"+escape(title),"LOCATION:"+escape(place),
    "BEGIN:VALARM","TRIGGER:-PT15M","ACTION:DISPLAY","DESCRIPTION:Interview in 15 minutes","END:VALARM","END:VEVENT","END:VCALENDAR",""];
  return "data:text/calendar;charset=utf-8,"+encodeURIComponent(lines.join("\r\n"));
}

export default function Planner({flow,now,reviewer,allowEdit,root,busy,run,title}:{
  flow:Plan;now:number;reviewer:boolean;allowEdit:boolean;root:string;busy:boolean;title:string;
  run:(path:string,body?:unknown,method?:string)=>Promise<void>;
}){
  const [slots,setSlots]=useState<string[]>(()=>reviewer?[]:flow.preferred||[]);
  const [record,setRecord]=useState(false);
  const [choice,setChoice]=useState("");
  const [mode,setMode]=useState(flow.tencent?"auto":flow.location&&!flow.location.startsWith("Tencent Meeting ·")&&!flow.location.startsWith("https://")?"room":"link");
  const [copied,setCopied]=useState("");
  const [location,setLocation]=useState(flow.location?.startsWith("Tencent Meeting ·")?"":flow.location||"");
  const place=flow.location||"";
  const start=flow.interview_at;
  const phase=flow.booked?appointmentPhase(start,now):"unknown";
  const elapsed=phase==="elapsed";
  const options=[...(flow.alternatives||[]),...(start?[start]:[])];
  const suggestions=flow.suggestions||[];
  const [preview,setPreview]=useState(false);
  const draft=!start&&!flow.submitted;
  useEffect(()=>{
    const reveal=()=>{if(window.location.hash==="#meeting")setPreview(true)};
    reveal();
    window.addEventListener("hashchange",reveal);
    return ()=>window.removeEventListener("hashchange",reveal);
  },[]);
  const pending=place==="Tencent Meeting · quota reached"||place==="Tencent Meeting · reserving"||place==="Tencent Meeting · link needed";
  const [manual,setManual]=useState("");
  const blocks=<TimeBlocks root={root} now={now} slots={slots} change={setSlots}
    preferred={reviewer?flow.preferred||[]:[]} suggestions={suggestions}/>;
  const online=/^https:\/\/[^\s/]+/i.test(place);

  const available=options.filter(x=>Date.parse(x)>now&&!flow.blocked?.some(t=>Date.parse(t)===Date.parse(x)));
  const common=available.filter(x=>flow.preferred?.some(t=>Date.parse(x)===Date.parse(t)));
  const remaining=start?Math.ceil((Date.parse(start)-now)/60000):0;
  return <section className="planner" id="meeting">
    {start&&<div className="space-y-3">
      <h3><CalendarCheck size={21}/>{elapsed?"Past appointment":phase==="live"?"Interview time · "+(45+remaining)+" min left":phase==="soon"?"Starts in "+remaining+" min":flow.booked?"Interview confirmed":available.length?"Proposed times":"No available times"}</h3>
      <div className="text-sm break-words">{online?"Online meeting":place} · 45 min · UTC+8</div>
      {!flow.booked&&common.length>0&&<p className="text-sm text-teal-800">{common.length} {common.length===1?"shared time":"shared times"} · Matches shown first</p>}
      {flow.booked?<><strong>{label(start)}</strong>
        {pending&&!elapsed&&reviewer&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void run(root+"/recruitment/link",{text:manual},"PUT")}}>
          <input className={input+" max-w-md"} type="url" required placeholder="Paste a backup meeting link" aria-label="Backup meeting link" value={manual} onChange={e=>setManual(e.target.value)}/>
          <button disabled={busy} className={pill}>Share link</button></form>}
        {!elapsed&&<div className="flex gap-2 flex-wrap mt-3">
          {online&&<a className="peak-button" target="_blank" rel="noopener noreferrer" href={place}><Video size={16}/>Join meeting</a>}
          <a className={outline+" inline-flex items-center gap-2"} download="interview.ics" href={calendar(root.split("/").pop()!,title,start,place)}><CalendarPlus size={16}/>Add to calendar</a>
          <button className={outline+" inline-flex items-center gap-2"} onClick={async()=>{
            try{await navigator.clipboard.writeText([title,label(start)+" UTC+8",place].join("\n"));setCopied("Copied")}
            catch{setCopied("Select the details above to copy")}
          }}><Clipboard size={15}/>{copied||"Copy details"}</button>
        </div>}</>:<div className="slot-row">{[...common,...available.filter(x=>!common.includes(x))].map(x=>
          reviewer?<span key={x}>{common.includes(x)&&"✓ "}{label(x)}</span>:<button type="button" disabled={busy} key={x}
            aria-pressed={choice===x} onClick={()=>setChoice(x)}>{common.includes(x)&&"✓ "}{label(x)}</button>)}</div>}
      {!flow.booked&&!reviewer&&flow.review?.state==="requested"&&<label className="block rounded-xl bg-sky-50 p-4 text-sm">
        <input type="checkbox" checked={record} onChange={e=>setRecord(e.target.checked)}/> I agree to Tencent cloud recording, transcript storage and DeepSeek analysis. The reviewer can see the transcript and notes. Leave unchecked to confirm without recording.
      </label>}
      {!flow.booked&&!reviewer&&available.includes(choice)&&<button className={pill} disabled={busy}
        onClick={()=>run(root+"/recruitment/confirm?"+new URLSearchParams({expected_time:choice,expected_location:place,record:String(record&&flow.review?.state==="requested")}))}>Confirm {label(choice)}</button>}
    </div>}
    {!reviewer&&!flow.booked&&<details open={preview||!draft&&!available.length||undefined}>
      <summary>{start?"Suggest other times":"Share your availability"} · {flow.preferred?.length||0} shared</summary>
      <div className="mt-4 space-y-4">
        {blocks}
        <button className={pill} disabled={busy||(!slots.length&&!flow.preferred?.length)||slots.map(Date.parse).join()===flow.preferred?.map(Date.parse).join()}
          onClick={()=>run(root+"/recruitment/availability",{slots},"PUT")}>{slots.length?"Share availability":"Clear shared times"}</button>
      </div>
    </details>}
    {reviewer&&start&&!flow.booked&&!!flow.preferred?.length&&<p className="mt-3 text-sm text-teal-800">Candidate availability · {flow.preferred.map(label).join(" / ")}</p>}
    {reviewer&&(!flow.booked||!flow.review||flow.review.state==="failed")&&(allowEdit||draft)&&<details open={preview&&draft||!draft&&(!start||!available.length&&!flow.booked)||undefined}>
      <summary>{draft?"Preview interview times":flow.booked?"Reschedule interview":start?"Change proposed times":"Schedule interview"}</summary>
      <form className="space-y-3 mt-3" onSubmit={e=>{
        e.preventDefault();
        if(!allowEdit||!slots.length)return;
        void run(root+"/recruitment/interview"+(flow.booked?"?replace_confirmed=true":""),
          {time:slots[0],alternatives:slots.slice(1),recording:mode==="auto"&&record,location:mode==="auto"?auto:location})
      }}>
        {blocks}
        {draft?<p className="text-sm text-slate-600">Select times to preview. You can send them after written answers arrive. Leaving this page clears your preview.</p>:<>
        <div className="slot-row" aria-label="Meeting format">
          {flow.tencent&&<button type="button" aria-pressed={mode==="auto"} onClick={()=>setMode("auto")}><Video size={16}/>Auto-book Tencent Meeting</button>}
          <button type="button" aria-pressed={mode==="link"} onClick={()=>{if(mode!=="link")setLocation("");setMode("link")}}><Link2 size={16}/>Meeting link</button>
          <button type="button" aria-pressed={mode==="room"} onClick={()=>{if(mode!=="room")setLocation("");setMode("room")}}><MapPin size={16}/>In person</button>
        </div>
        {mode==="auto"&&flow.cloud_enabled&&<label className="block rounded-xl bg-sky-50 p-4 text-sm">
          <input type="checkbox" checked={record} onChange={e=>setRecord(e.target.checked)}/> Request cloud recording & AI notes · I consent to Tencent cloud recording, transcript storage and DeepSeek analysis. Only enabled if the candidate agrees. Inform any additional participants before recording.
        </label>}
        {mode==="auto"?<p>Room requested when the candidate confirms.</p>:<input className={input+" max-w-xl"} required maxLength={300} name="location"
          aria-label={mode==="room"?"Room":"Meeting link"} type={mode==="room"?"text":"url"} pattern={mode==="link"?"https://.+":undefined}
          placeholder={mode==="room"?"Building and room":"Paste Tencent Meeting invitation or HTTPS link"} value={location}
          onChange={e=>setLocation(e.target.value)}
          onPaste={e=>{
            const text=e.clipboardData.getData("text/plain");
            const link=text.match(/https:\/\/meeting\.tencent\.com\/[^\s，。]+/i)?.[0];
            if(link){e.preventDefault();setLocation(link)}
          }}/>}
        {flow.booked&&<p className="text-sm text-amber-900">Sending replaces the appointment here. Cancel any previous external room separately. The candidate must confirm again.</p>}
        {slots.some(x=>Date.parse(x)<=now)&&<p role="alert">Remove expired slots before sending.</p>}
        <button className={pill} disabled={!slots.length||busy||slots.some(x=>Date.parse(x)<=now)}>Send {slots.length||""} {slots.length===1?"time":"options"} for confirmation</button></>}
      </form>
    </details>}
  </section>
}
