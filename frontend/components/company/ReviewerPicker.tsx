"use client";

import {useEffect,useState} from "react";
import {input,outline,portal} from "@/lib/portal";

export type ReviewerChoice={id:string; name:string; email:string};

export default function ReviewerPicker({selected,onChange,disabled,searchPath="/companies/reviewer-search",limit=3,heading="Company managers",hint="Choose up to three existing Reviewers. The selected accounts can edit company information after signing in."}:{
  selected:ReviewerChoice[];
  onChange:(reviewers:ReviewerChoice[])=>void;
  disabled:boolean;
  searchPath?:string; limit?:number; heading?:string; hint?:string;
}) {
  const [query,setQuery]=useState("");
  const [result,setResult]=useState<{query:string;reviewers:ReviewerChoice[];error?:string}>();
  const search=query.trim();
  useEffect(()=>{
    if(search.length<2||selected.length>=limit)return;
    let active=true;
    const timer=setTimeout(()=>{
      portal<ReviewerChoice[]>(`${searchPath}?q=${encodeURIComponent(search)}`)
        .then(reviewers=>{if(active)setResult({query:search,reviewers});})
        .catch(()=>{if(active)setResult({query:search,reviewers:[],error:"Search failed. Try again."});});
    },220);
    return ()=>{active=false;clearTimeout(timer);};
  },[search,selected.length,searchPath,limit]);
  const matches=result?.query===search?result.reviewers.filter(reviewer=>!selected.some(r=>r.id===reviewer.id)):[];
  return <fieldset className="space-y-2" disabled={disabled}>
    <legend className="font-medium">{heading}</legend>
    <p className="text-sm text-ink/75">{hint}</p>
    {selected.map(reviewer=><div key={reviewer.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/50 px-3 py-2 text-sm">
      <span className="min-w-0 break-words">{reviewer.name} <span className="text-ink/70">· {reviewer.email}</span></span>
      <button type="button" className={outline} aria-label={`Remove ${reviewer.name}`} onClick={()=>onChange(selected.filter(r=>r.id!==reviewer.id))}>Remove</button>
    </div>)}
    <label className="block">Search Reviewer by name<input type="search" className={input} value={query}
      onChange={e=>setQuery(e.target.value)} maxLength={120} disabled={selected.length>=limit}/></label>
    {search.length>=2 && selected.length<limit && <div className="space-y-1" aria-live="polite">
      {result?.query!==search ? <p className="text-sm">Searching…</p> :
        result.error ? <p role="alert" className="text-sm text-rose-800">{result.error}</p> :
        matches.length ? matches.map(reviewer=><button key={reviewer.id} type="button"
          className="block w-full break-words rounded-lg border border-ink/15 bg-white/60 px-3 py-2 text-left text-sm hover:border-accent"
          onClick={()=>{onChange([...selected,reviewer]);setQuery("");}}>
          {reviewer.name} · {reviewer.email}
        </button>) : <p className="text-sm">No matching Reviewers.</p>}
    </div>}
  </fieldset>;
}
