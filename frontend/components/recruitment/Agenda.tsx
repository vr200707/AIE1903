import Link from "next/link";
import {useEffect, useState} from "react";
import {CalendarDays, Video} from "lucide-react";
import {useWorkspaceAccount} from "@/components/PortalGate";
import {usePortalData} from "@/components/coordination/usePortalData";
import type {Invitation} from "@/lib/coordination";
import {Alpine} from "./Alpine";
import {outline} from "@/lib/portal";

type Appointment={id:string;booked:boolean;interview_at?:string;location?:string;reviewer_name:string;candidate_name:string;position_title?:string};
export default function Agenda({requests}:{requests?:Invitation[]}){
  const reviewer=useWorkspaceAccount().role==="reviewer";
  const {data,error}=usePortalData<Appointment[]>("/contacts",10000);
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(timer)
  },[]);
  const interviews=(data||[]).filter(c=>c.booked&&c.interview_at).map(c=>({
    id:c.id,name:reviewer?c.candidate_name:c.reviewer_name,
    title:c.position_title||"Interview",location:c.location, date:Date.parse(c.interview_at!),
    minutes:45,href:"/recruitment?contact="+c.id+"#interview"
  }));
  const seminars=(requests||[]).filter(r=>r.status==="confirmed"&&r.scheduled&&r.seminar_id).map(r=>({
    id:r.id,name:reviewer?r.candidate_name:r.reviewer_name,title:r.round_name,location:undefined,
    date:r.scheduled!*1000,minutes:r.minutes,href:"/seminar?session="+r.seminar_id
  }));
  const queue=[...interviews,...seminars].filter(item=>item.date+item.minutes*60000>now).sort((a,b)=>a.date-b.date);
  const next=queue[0];
  const time=(stamp:number)=>new Date(stamp).toLocaleString("en-GB",{weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kuala_Lumpur"})+" UTC+8";
  const link=next?.location&&/^https:\/\/[^\s/]+/i.test(next.location)?next.location:null;
  return <>
    <section className="peak-stage agenda">
      <Alpine/>
      <div className="peak-copy">
        <div className="peak-label"><CalendarDays size={17}/> {next?next.date<=now?"In progress":"Up next":"Meetings"}</div>
        <h1>{next?next.name:"Interview calendar"}</h1>
        {next?<><b>{next.title}</b><p>{time(next.date)} · {next.minutes} min</p>
          {!link&&next.location&&<p>{next.location}</p>}
          <div className="flex flex-wrap gap-2">{link&&<a className="peak-button" href={link} target="_blank" rel="noopener noreferrer"><Video size={16}/> Join meeting</a>}
          <Link className={outline} href={next.href}>View details</Link></div></>:
          <><p>{error||(!requests||!data?"Loading calendar…":"No upcoming interviews or confirmed seminars.")}</p>
          <Link className="peak-button" href="/recruitment?tab=progress">Review progress</Link></>}
      </div>
    </section>
    {queue.length>1&&<div className="peak-tasks">{queue.slice(1).map(entry=>
      <Link key={entry.id} href={entry.href}><b>{time(entry.date)}</b><strong>{entry.name}</strong><span>{entry.title}</span></Link>)}</div>}
  </>
}
