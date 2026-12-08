"use client";

import {useEffect, useRef, useState} from "react";
import {input, outline} from "@/lib/portal";

export type Position = {title:string; description:string};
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

  function change(index:number,field:keyof Position,value:string) {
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
    <label className="block">Company website<input name="website" type="url" autoComplete="url" className={input}
      placeholder="https://example.com" defaultValue={company?.website} required maxLength={2083}/></label>
  </>;
}

export function readPositions(positions:Position[]) {
  const filled=positions.map(({title,description})=>({title:title.trim(),description:description.trim()}))
    .filter(position=>position.title||position.description);
  if(!filled.length)throw Error("Enter at least one hiring position.");
  const incomplete=filled.findIndex(position=>!position.title||!position.description);
  if(incomplete!==-1)throw Error(`Enter a title and description for ${filled[incomplete].title||`position ${incomplete+1}`}.`);
  return filled;
}
