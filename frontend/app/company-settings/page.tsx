"use client";

import {useCallback,useEffect,useState,type FormEvent} from "react";
import {CompanyFields,readPositions,type Company,type Position} from "@/components/company/CompanyFields";
import ReviewerPicker, {type ReviewerChoice} from "@/components/company/ReviewerPicker";
import {Section} from "@/components/Section";
import {pill,portal} from "@/lib/portal";

type CompanyAccess=Company & {can_manage:boolean;reviewers?:Array<ReviewerChoice & {manager:boolean}>};

function CompanyEditor({company,refresh}:{company:CompanyAccess;refresh:()=>Promise<void>}){
  const [positions,setPositions]=useState(company.positions);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);setError("");setSaved(false);
    try{
      const result = await portal<{positions: Position[]}>(`/companies/${encodeURIComponent(company.code)}`, "PUT",
        {...fields, positions: readPositions(positions)});
      setPositions(result.positions);
      setSaved(true);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  const [newReviewer,setNewReviewer]=useState<ReviewerChoice[]>([]);
  const [adding,setAdding]=useState(false);
  const [membershipStatus,setMembershipStatus]=useState("");
  const [membershipError,setMembershipError]=useState("");
  const companyPath=`/companies/${encodeURIComponent(company.code)}`;

  async function addReviewer(){
    const reviewer=newReviewer[0];
    if(!reviewer)return;
    setAdding(true);setMembershipStatus("");setMembershipError("");
    try{
      await portal(companyPath+"/reviewers","POST",{reviewer_id:reviewer.id});
      await refresh();
      setNewReviewer([]);
      setMembershipStatus(`${reviewer.name} joined ${company.name}.`);
    }catch(e){setMembershipError(e instanceof Error?e.message:String(e));}
    finally{setAdding(false);}
  }

  return <Section title={`Company code, ${company.code}`} collapsible={false}>
    <form className="space-y-3" onSubmit={submit} onInput={()=>setSaved(false)}>
      <CompanyFields company={company} positions={positions} onPositionsChange={setPositions} busy={busy}/>
      {saved&&<p role="status" className="text-sm text-accent">Company information saved.</p>}
      {error&&<p role="alert" className="text-sm text-rose-800">{error}</p>}
      <button className={pill} disabled={busy}>{busy?"Saving…":"Save company information"}</button>
    </form>
    <div className="mt-6 space-y-3 border-t border-ink/15 pt-5">
      <h2 className="text-lg font-medium">Human Resources team</h2>
      <ul className="space-y-2">{company.reviewers?.map(reviewer=>
        <li key={reviewer.id} className="break-words rounded-lg bg-white/50 p-2 text-sm">
          {reviewer.name}, {reviewer.email} <span className="text-ink/70">· {reviewer.manager?"Manager":"Reviewer"}</span>
        </li>)}</ul>
      <ReviewerPicker selected={newReviewer} onChange={setNewReviewer} disabled={adding} limit={1}
        searchPath={companyPath+"/reviewer-search"} heading="Add HR staff"
        hint="Search for a Reviewer without a company to add them to the HR team."/>
      <button type="button" className={pill} onClick={()=>void addReviewer()} disabled={!newReviewer.length||adding}>{adding?"Adding…":"Add Reviewer"}</button>
      {membershipStatus&&<p role="status" className="text-sm text-accent">{membershipStatus}</p>}
      {membershipError&&<p role="alert" className="text-sm text-rose-800">{membershipError}</p>}
    </div>
  </Section>;
}

export default function CompanySettings(){
  const [companies,setCompanies]=useState<CompanyAccess[]>();
  const [error,setError]=useState("");
  const refresh=useCallback(async()=>{
    setCompanies(await portal<CompanyAccess[]>("/companies/workspace"));
  },[]);
  useEffect(()=>{
    void Promise.resolve().then(refresh).catch(e=>setError(e.message));
  },[refresh]);
  return <main className="mx-auto max-w-2xl space-y-5 px-5 py-10 text-ink">
    <h1 className="text-4xl font-semibold">Company settings</h1>
    {error?<p role="alert">{error}</p>:!companies?<p role="status">Loading companies…</p>:
      companies.length===0?<p>You have not joined a company yet.</p>:
      companies.map(company=>company.can_manage
        ?<CompanyEditor key={company.code} company={company} refresh={refresh}/>
        :<Section key={company.code} title={company.name} collapsible={false}>
          <div className="space-y-3">
            <p>Company code, {company.code}</p>
            {company.description&&<p className="whitespace-pre-wrap break-words">{company.description}</p>}
            {company.website && <a href={company.website} target="_blank" rel="noreferrer" className="break-all text-accent link-btn">Company website</a>}
            {company.positions.map((position,index)=><article key={index}>
              <h2 className="font-semibold">{position.title}</h2><p className="whitespace-pre-wrap">{position.description}</p>
            </article>)}
          </div>
        </Section>)}
  </main>;
}
