import {pollVisible} from "@/lib/visible-poll";
import {useEffect,useState} from "react";
import {Check,ChevronLeft,ChevronRight,Sunrise,Sun,Moon,X} from "lucide-react";
import {portal} from "@/lib/portal";
import MonthPicker from "./MonthPicker";
import styles from "./TimeBlocks.module.css";

const zone=28800000, day=86400000;
const format=(t:number,opts:Intl.DateTimeFormatOptions)=>new Date(t).toLocaleString("en-GB",{...opts,timeZone:"Asia/Kuala_Lumpur"});
const clock=(t:number)=>format(t,{hour:"2-digit",minute:"2-digit"});
const short=(t:number)=>format(t,{day:"numeric",month:"short"});
const dateKey=(t:number)=>new Date(t+zone).toISOString().slice(0,10);
const midnight=(t:number)=>Math.floor((t+zone)/day)*day-zone;
const groups=[{name:"Morning",icon:Sunrise,start:8,end:12},{name:"Afternoon",icon:Sun,start:12,end:18},{name:"Evening",icon:Moon,start:18,end:23}];

export default function TimeBlocks({root,now,slots,change,preferred,suggestions}:{
  root:string;now:number;slots:string[];change:(next:string[])=>void;preferred:string[];suggestions:string[];
}){
  const today=midnight(now);
  const [chosenDay,setDate]=useState(()=>midnight(Date.parse(preferred[0]||suggestions[0])||now));
  const date=Math.min(today+365*day,Math.max(today,chosenDay));
  const [extended,setExtended]=useState(false);
  const [data,setData]=useState<{day:string;times:number[];failed?:boolean}>();
  const key=dateKey(date);
  const page=Math.floor((date-today)/(day*7));
  const days=Array.from({length:7},(_,i)=>today+(page*7+i)*day);
  useEffect(()=>{
    const controller=new AbortController();
    const load=()=>portal<string[]>(root+"/recruitment/availability?day="+key,"GET",undefined,controller.signal)
      .then(rows=>{if(!controller.signal.aborted)setData({day:key,times:rows.map(Date.parse)})})
      .catch(()=>{if(!controller.signal.aborted)setData({day:key,times:[],failed:true})});
    const stop=pollVisible(load,30000);
    return ()=>{stop();controller.abort()};
  },[root,key]);
  const selected=slots.map(Date.parse);
  const wanted=preferred.map(Date.parse);
  const conflict=(t:number)=>t<=now||(data?.day===key&&!data.failed&&midnight(t)===date&&!data.times.includes(t));
  const recommended=(preferred.length?preferred:suggestions).filter(x=>Date.parse(x)>now).slice(0,preferred.length?5:3);
  function toggle(t:number){
    change(selected.includes(t)?slots.filter(x=>Date.parse(x)!==t):[...slots,new Date(t).toISOString()].sort((a,b)=>Date.parse(a)-Date.parse(b)));
  }
  return <div className={styles.board}>
    <div className={styles.bar}>
      <MonthPicker date={date} today={today} selected={selected} wanted={wanted} onChange={setDate}/>
      <span>45 min · UTC+8</span>
      <button type="button" onClick={()=>setDate(today)}>Today</button>
      <button type="button" aria-label="Previous week" disabled={page<=0} onClick={()=>setDate(date-7*day)}><ChevronLeft size={17}/></button>
      <button type="button" aria-label="Next week" disabled={page>=52} onClick={()=>setDate(Math.min(today+365*day,date+7*day))}><ChevronRight size={17}/></button>
    </div>
    <div className={styles.days}>{days.map(d=><button type="button" key={d} disabled={d>today+365*day}
      aria-label={short(d)} aria-pressed={date===d} onClick={()=>setDate(d)}>
      {format(d,{weekday:"short"})}<b>{new Date(d+zone).getUTCDate()}</b>
      <i data-state={selected.some(t=>midnight(t)===d)?"selected":wanted.some(t=>midnight(t)===d)?"preferred":""}/>
    </button>)}</div>
    <div className={styles.grid}>
      {data?.day!==key?<p role="status">Checking availability…</p>:data.failed?<p role="alert">Could not check availability. Select another day or retry shortly.</p>:
      groups.map(({name,icon:Icon,start,end})=>{
        const first=extended&&start===8?0:start,last=extended&&end===23?24:end;
        return <div className={styles.period} key={name}>
          <strong><Icon size={16}/>{name}</strong>
          <div>{Array.from({length:(last-first)*2},(_,i)=>{
            const t=date+first*3600000+i*1800000;
            const active=selected.includes(t);
            const free=data.times.includes(t)&&t>now;
            return <button key={t} type="button" aria-pressed={active} data-free={free} data-conflict={active&&!free} data-preferred={wanted.includes(t)}
              disabled={!active&&(!free||slots.length>=5)} title={free?clock(t)+" – "+clock(t+2700000):"Unavailable"}
              onClick={()=>toggle(t)}>{active&&<Check size={13}/>}{clock(t)}</button>
          })}</div>
        </div>
      })}
    </div>
    <div className={styles.tools}>
      <button type="button" onClick={()=>setExtended(!extended)}>{extended?"Daytime hours":"Show all hours"}</button>
      {!!recommended.length&&<button type="button" onClick={()=>{change(recommended);setDate(midnight(Date.parse(recommended[0])))}}>
        {preferred.length?"Use candidate times":"Use suggested times"}</button>}
      <span aria-live="polite">{slots.length} / 5 selected</span>
    </div>
    {!!preferred.length&&<div className={styles.chips}>Candidate availability
      {preferred.map(x=><button type="button" key={x} disabled={slots.length===5&&!selected.includes(Date.parse(x))} aria-pressed={selected.includes(Date.parse(x))}
        onClick={()=>{setDate(midnight(Date.parse(x)));toggle(Date.parse(x))}}>{short(Date.parse(x))} · {clock(Date.parse(x))}</button>)}</div>}
    {selected.some(conflict)&&<p role="alert">A selected time is no longer available. Remove the highlighted time.</p>}
    {!!slots.length&&<div className={styles.chips}>{slots.map(x=><button key={x} type="button" aria-pressed="true" data-conflict={conflict(Date.parse(x))} onClick={()=>toggle(Date.parse(x))}>
      {short(Date.parse(x))} · {clock(Date.parse(x))}–{clock(Date.parse(x)+2700000)} <X size={13}/></button>)}
      <button type="button" onClick={()=>change([])}>Clear</button></div>}
  </div>
}
