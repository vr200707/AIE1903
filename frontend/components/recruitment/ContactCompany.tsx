"use client";

import {useId,useState} from "react";
import {outline,portal} from "@/lib/portal";

type Company={
  name:string;
  website:string;
  description?:string;
  positions:Array<{title:string;description:string}>;
};

export default function ContactCompany({contactId}:{contactId:string}){
  const id=useId();
  const [open,setOpen]=useState(false);
  const [company,setCompany]=useState<Company|null>();
  const [error,setError]=useState("");

  async function toggle(){
    if(open){setOpen(false);return;}
    setOpen(true);setCompany(undefined);setError("");
    try{
      setCompany(await portal<Company|null>(`/contacts/${encodeURIComponent(contactId)}/company`));
    }catch(error){
      setError(error instanceof Error?error.message:"Could not load the company information.");
    }
  }

  return <>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={()=>void toggle()}
      className={outline+" mt-2 inline-flex items-center gap-2"}>
      {open?"Hide company & roles":"View company & roles"} <span aria-hidden="true">{open?"▴":"▾"}</span>
    </button>
    {open&&<section id={id} aria-label="Company and hiring roles" className="mt-3 space-y-3 rounded-lg bg-white/55 p-3 sm:p-4">
      {error?<p role="alert" className="text-sm text-rose-800">{error}</p>:
        company===undefined?<p role="status" className="text-sm">Loading company information…</p>:
        company===null?<p className="text-sm">This Reviewer hasn’t linked a company yet.</p>:<>
          <h3 className="font-semibold">{company.name}</h3>
          {company.description&&<p className="whitespace-pre-wrap break-words text-sm">{company.description}</p>}
          {company.website&&/^https?:\/\//i.test(company.website)&&
            <a href={company.website} target="_blank" rel="noreferrer" className="text-sm text-accent link-btn">Company website <span aria-hidden="true">↗</span></a>}
          <div className="space-y-2 border-t border-ink/10 pt-3">
            <h4 className="text-sm font-semibold">Hiring positions</h4>
            {company.positions.length?company.positions.map((position,index)=>
              <article key={index} className="space-y-1 rounded-lg border border-ink/10 bg-white/40 p-3 text-sm">
                <h5 className="font-medium">{position.title}</h5>
                {position.description&&<p className="whitespace-pre-wrap break-words text-ink/75">{position.description}</p>}
              </article>):<p className="text-sm text-ink/75">No hiring positions listed.</p>}
          </div>
        </>}
    </section>}
  </>;
}
