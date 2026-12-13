"use client";

import {useEffect, useRef, useState} from "react";
import {input, outline} from "@/lib/portal";
import {readLabels, workModes, type WorkMode} from "@/lib/recruitment-market";

export type Position = {
  id?: string;
  title: string;
  description: string;
  location?: string;
  work_mode?: WorkMode | null;
  required_skills?: string[];
  preferred_skills?: string[];
};
export type Company = {code:string; name:string; website:string; description?:string; positions:Position[]};

const emptyPosition=()=>({title:"",description:""});

export function CompanyFields({company,positions,onPositionsChange,busy}:{
  company?:Company;
  positions:Position[];
  onPositionsChange:(positions:Position[])=>void;
  busy:boolean;
}) {
  const [selected,setSelected]=useState(0);
  const focusNew=useRef(false);
  const lastInput=useRef<HTMLInputElement>(null);

  useEffect(()=>{
    if(focusNew.current){
      lastInput.current?.focus();
      focusNew.current=false;
    }
  },[positions.length]);

  function change<K extends keyof Position>(index:number,field:K,value:Position[K]) {
    onPositionsChange(positions.map((position,i)=>i===index?{...position,[field]:value}:position));
  }

  return <>
    <label className="block">Company name<input name="name" defaultValue={company?.name} autoComplete="organization" className={input} required maxLength={120}/></label>
    <label className="block">Company description
      <textarea name="description" defaultValue={company?.description} className={input} maxLength={4000} rows={3}/>
    </label>
    <label className="block">Company code<input name="code" defaultValue={company?.code} readOnly={!!company} autoComplete="off" className={input}
      required maxLength={32} pattern={/[A-Za-z0-9_\-]+/.source} aria-describedby="company-code-help"/></label>
    <p id="company-code-help" className="text-sm text-ink/75">{company?"Reviewers use this code to join your company.":"Use letters, numbers, hyphens or underscores."}</p>
    <fieldset className="space-y-2">
      <legend className="block">Hiring position</legend>
      {positions.map((position,index)=><div className="flex items-center gap-2" key={index}>
        <input ref={index===positions.length-1?lastInput:undefined}
          aria-label={index===0?"Hiring position":`Hiring position ${index+1}`}
          className={input+(selected===index?" border-accent/60 bg-accent/10":"")} value={position.title}
          onChange={e=>change(index,"title",e.target.value)} onFocus={()=>setSelected(index)}
          required={index===0} maxLength={120}/>
        {index===positions.length-1 && <button type="button"
          className={outline+" grid h-10 w-10 shrink-0 place-items-center p-0 text-lg"}
          aria-label="Add hiring position" title="Add hiring position" disabled={busy}
          onClick={()=>{focusNew.current=true;setSelected(positions.length);onPositionsChange([...positions,emptyPosition()]);}}>+</button>}
      </div>)}
    </fieldset>
    <label className="block">Position description
      <span className="block text-sm text-ink/75">{positions[selected]?.title.trim()||`Position ${selected+1}`}</span>
      <textarea aria-label="Position description" className={input+" mt-1"} value={positions[selected]?.description??""}
        onChange={e=>change(selected,"description",e.target.value)} maxLength={4000} rows={4}/>
    </label>
    {company && positions[selected] && <fieldset key={selected} disabled={busy} className="grid gap-3 rounded-xl border border-ink/15 p-3 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium">Matching criteria · {positions[selected].title || "New position"}</legend>
      <label className="block text-sm">Location
        <input className={input + " mt-1"} maxLength={120} value={positions[selected].location ?? ""}
          onChange={event => change(selected, "location", event.target.value)} placeholder="Kuala Lumpur"/>
      </label>
      <label className="block text-sm">Work arrangement
        <select className={input + " mt-1"} value={positions[selected].work_mode ?? ""}
          onChange={event => change(selected, "work_mode", (event.target.value || null) as WorkMode | null)}>
          <option value="">Unspecified</option>
          {workModes.map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
        </select>
      </label>
      {(["required_skills", "preferred_skills"] as const).map(field => <label className="block text-sm" key={field}>
        {field === "required_skills" ? "Required skills" : "Preferred skills"}
        <input className={input + " mt-1"} placeholder="Python, SQL" maxLength={800}
          defaultValue={positions[selected][field]?.join(", ") ?? ""}
          onChange={event => change(selected, field, readLabels(event.target.value))}/>
      </label>)}
    </fieldset>}
    <label className="block">Company website<input name="website" type="url" autoComplete="url" className={input}
      placeholder="https://example.com" defaultValue={company?.website} required maxLength={2083}/></label>
  </>;
}

export function readPositions(positions:Position[]) {
  const filled=positions.map(position=>({...position,title:position.title.trim(),description:position.description.trim()}))
    .filter(position=>position.title||position.description);
  if(!filled.length)throw Error("Enter at least one hiring position.");
  const incomplete=filled.findIndex(position=>!position.title||!position.description);
  if(incomplete!==-1)throw Error(`Enter a title and description for ${filled[incomplete].title||`position ${incomplete+1}`}.`);
  return filled;
}
