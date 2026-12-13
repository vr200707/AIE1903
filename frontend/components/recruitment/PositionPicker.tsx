import { useEffect, useId, useRef, useState } from "react";
import {
  Blocks, BrainCircuit, BriefcaseBusiness, ChartNoAxesCombined, Check,
  ChevronDown, Database, GraduationCap, ScanSearch, Search, UsersRound,
} from "lucide-react";
import styles from "./PositionPicker.module.css";

type Job = {
  position_id: string;
  title: string;
  company_name: string;
  recommendations: unknown[];
};

function JobIcon({title}: {title: string}) {
  const [Icon, tone] = /intern|trainee/i.test(title) ? [GraduationCap, "gold"]
    : /\bAI\b|machine learning/i.test(title) ? [BrainCircuit, "blue"]
    : /spatial|interaction/i.test(title) ? [Blocks, "purple"]
    : /analytics|product/i.test(title) ? [ChartNoAxesCombined, "orange"]
    : /data/i.test(title) ? [Database, "teal"]
    : /research|UX/i.test(title) ? [ScanSearch, "rose"]
    : [BriefcaseBusiness, "blue"];
  return <span className={styles.icon} data-tone={tone}><Icon size={20} aria-hidden/></span>;
}

function JobLabel({job}: {job: Job}) {
  return <>
    <JobIcon title={job.title}/>
    <span className={styles.text}><strong>{job.title}</strong><small>{job.company_name}</small></span>
    <span className={styles.count}><UsersRound size={14} aria-hidden/>{job.recommendations.length}<span className="sr-only"> matches</span></span>
  </>;
}

export default function PositionPicker({jobs, selected, onSelect}: {
  jobs: Job[]; selected: Job; onSelect: (id: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState("");
  const visible = jobs.filter(job => (job.title+" "+job.company_name).toLowerCase().includes(query.trim().toLowerCase()));
  const active = Math.max(0, visible.findIndex(job => job.position_id === cursor));

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const list = document.getElementById(id);
    const row = document.getElementById(id+"-"+active);
    if (!list || !row) return;
    const bounds = list.getBoundingClientRect();
    const option = row.getBoundingClientRect();
    if (option.top < bounds.top) list.scrollTop -= bounds.top - option.top;
    if (option.bottom > bounds.bottom) list.scrollTop += option.bottom - bounds.bottom;
  }, [active, open, id, query]);

  function show() {
    setQuery("");
    setCursor(selected.position_id);
    setOpen(true);
  }
  function close(job?: Job) {
    if (job && job.position_id !== selected.position_id) onSelect(job.position_id);
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  return <div className={styles.root} ref={root}
    onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)}}
    onKeyDown={e=>{if (open && e.key==="Escape") { e.preventDefault();close(); }}}>
    <button type="button" ref={trigger} className={styles.trigger} aria-expanded={open}
      aria-haspopup="listbox" aria-controls={open?id:undefined}
      onMouseDown={e=>{if(open)e.preventDefault()}}
      onClick={()=>open?close():show()}
      onKeyDown={e=>{if (["ArrowDown","ArrowUp"].includes(e.key)){e.preventDefault();show()}}}>
      <span className="sr-only">Hiring position</span>
      <JobLabel job={selected}/>
      <ChevronDown size={18} className={styles.arrow} aria-hidden/>
    </button>
    {open&&<div className={styles.panel}>
      <div className={styles.search}>
        <Search size={17} aria-hidden/>
        <input autoFocus={open && !window.matchMedia("(pointer: coarse)").matches} role="combobox" aria-label="Search positions" placeholder="Search positions or companies"
          aria-autocomplete="list" aria-expanded="true" aria-controls={id}
          aria-activedescendant={visible.length?id+"-"+active:undefined}
          value={query} onChange={e=>{setQuery(e.target.value);setCursor("")}}
          onKeyDown={e=>{
            if (e.nativeEvent.isComposing || !visible.length) return;
            if (e.key==="Enter"){e.preventDefault();close(visible[active])}
            if (e.key==="ArrowDown"||e.key==="ArrowUp"){
              e.preventDefault();
              const next=(active+(e.key==="ArrowDown"?1:-1)+visible.length)%visible.length;
              setCursor(visible[next].position_id);
            }
          }}/>
      </div>
      <div id={id} role="listbox" aria-label="Hiring positions" className={styles.list}>
        {visible.map((job,i)=><div key={job.position_id} id={id+"-"+i} role="option"
          aria-selected={selected.position_id===job.position_id} data-active={i===active}
          className={styles.option} onMouseDown={e=>e.preventDefault()} onClick={()=>close(job)}>
          <JobLabel job={job}/>
          {selected.position_id===job.position_id&&<Check size={17} strokeWidth={2.7} aria-hidden/>}
        </div>)}
      </div>
      {!visible.length&&<p role="status" className={styles.empty}>No positions found. Try a different name.</p>}
    </div>}
  </div>;
}
