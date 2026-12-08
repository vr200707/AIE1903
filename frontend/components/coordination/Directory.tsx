"use client";
import Link from "next/link";
import { useState } from "react";
import type { Person } from "@/lib/portal";
import type { Candidate, Faculty } from "@/lib/coordination";
import { usePortalData } from "./usePortalData";

export function Candidates() {
  const {data,error}=usePortalData<Candidate[]>("/manager/candidates",3500);
  const [query,setQuery]=useState("");
  const rows=data?.filter(p=>[p.name,p.email,p.school].join(" ").toLowerCase().includes(query.toLowerCase()));
  return <><input type="search" aria-label="Search candidates" placeholder="Search name, email or school" value={query} onChange={e=>setQuery(e.target.value)}/>
    <p role="status">{error||(!data?"Loading candidates…":`${rows?.length} candidates`)}</p>
    {rows?.map(c=><article key={c.id}><h2>{c.name}</h2><p>{[c.email,c.phone,c.school,c.degree,c.stage].filter(Boolean).join(" · ")}</p>
      {c.packages.map(p=><p key={p.id}><Link href={`/profiles/${p.id}`}>{p.filename} · View profile</Link> · {p.analysis_status}</p>)}</article>)}</>;
}

export function Reviewers({publicDirectory=false}:{publicDirectory?:boolean}) {
  const {data,error}=usePortalData<(Faculty&Partial<Person>)[]>(publicDirectory?"/faculty":"/manager/reviewers");
  const [query,setQuery]=useState("");
  const rows=data?.filter(r=>[r.name,r.email,...r.keywords].join(" ").toLowerCase().includes(query.toLowerCase()));
  return <><input type="search" aria-label="Search reviewers" placeholder="Search name, email or research term" value={query} onChange={e=>setQuery(e.target.value)}/>
    <p role="status">{error||(!data?"Loading reviewers…":`${rows?.length} reviewers`)}</p>
    {rows?.map(r=><article key={r.id}><h2><Link href={`/faculty/${r.id}`}>{r.name}</Link></h2><p>{[r.email,r.company].filter(Boolean).join(" · ")}</p>
      <p>{[r.position,r.institution].filter(Boolean).join(", ")}</p><p>{r.summary}</p><p>{r.keywords.join(", ")}</p></article>)}</>;
}
