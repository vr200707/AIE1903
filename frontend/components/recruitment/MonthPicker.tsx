import {useState,useRef} from "react";
import {CalendarDays,ChevronLeft,ChevronRight,ChevronDown,X} from "lucide-react";
import s from "./TimeBlocks.module.css";

const offset=8*3600000,day=86400000;
const monthLabel=new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"});
const dayLabel=new Intl.DateTimeFormat("en-GB",{dateStyle:"full",timeZone:"UTC"});

export default function MonthPicker({date,today,selected,wanted,onChange}:{
  date:number;today:number;selected:number[];wanted:number[];onChange:(t:number)=>void
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [delta,setDelta]=useState(0);
  const local=new Date(date+offset);
  const month=(step:number)=>Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+delta+step,1);
  const first=month(0),last=month(1);
  const padding=(new Date(first).getUTCDay()+6)%7;
  const choose=(t:number)=>{onChange(t);dialog.current?.close()};
  return <>
    <button type="button" aria-haspopup="dialog" onClick={()=>{setDelta(0);dialog.current?.showModal()}}>
      <CalendarDays size={18}/><strong>{monthLabel.format(local)}</strong><ChevronDown size={14}/>
    </button>
    <dialog aria-label="Jump to date" className={s.month} ref={dialog} onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
      <div>
        <header>
          <button type="button" aria-label="Previous month" disabled={first-offset<=today} onClick={()=>setDelta(delta-1)}><ChevronLeft size={18}/></button>
          <strong aria-live="polite">{monthLabel.format(first)}</strong>
          <button type="button" aria-label="Next month" disabled={last-offset>today+365*day} onClick={()=>setDelta(delta+1)}><ChevronRight size={18}/></button>
          <button type="button" aria-label="Close calendar" onClick={()=>dialog.current?.close()}><X size={17}/></button>
        </header>
        <section>
          {["Mo","Tu","We","Th","Fr","Sa","Su"].map(name=><span key={name}>{name}</span>)}
          {Array.from({length:(last-first)/day},(_,i)=>{
            const t=first+i*day-offset;
            const includes=(x:number)=>x>=t&&x<t+day;
            return <button key={t} type="button" aria-label={dayLabel.format(t+offset)}
              style={!i?{gridColumn:padding+1}:undefined} disabled={t<today||t>today+365*day}
              aria-pressed={date===t} data-mark={selected.some(includes)?"chosen":wanted.some(includes)?"wanted":""}
              onClick={()=>choose(t)}>{i+1}</button>
          })}
        </section>
        <footer><button type="button" onClick={()=>choose(today)}>Today</button><span>UTC+8</span></footer>
      </div>
    </dialog>
  </>
}
