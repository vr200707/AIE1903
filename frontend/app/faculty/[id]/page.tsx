"use client";
import EmailBinding from "@/components/EmailBinding";
import { use, useState } from "react";
import { useWorkspaceAccount } from "@/components/PortalGate";
import { useAction,usePortalData } from "@/components/coordination/usePortalData";
import { portal } from "@/lib/portal";
import ProfileFiles from "@/components/ProfileFiles";
import type { Faculty } from "@/lib/coordination";

export default function Page({params}:{params:Promise<{id:string}>}){
  const {id}=use(params),account=useWorkspaceAccount();
  const {data,refresh,error}=usePortalData<Faculty>(`/faculty/${id}`);
  const {busy,message,act}=useAction(refresh);
  const [file,setFile]=useState(false);
  const [draft,setDraft]=useState<string|null>(null);
  return <main className="coord"><header><small>Reviewer directory</small><h1>{data?.name||"Faculty profile"}</h1></header>
    {account.id===id&&account.role==="reviewer"&&<EmailBinding profile email={account.email}/>}
    <p role="status">{error||message}</p>
    {data&&<>{account.id===id&&account.role==="reviewer"&&<form onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget,payload=new FormData(form);
      if(!file)payload.delete("document");
      if(file&&data.status==="ready"){
        payload.set("supplement","true");
        if(draft===null||draft.trim()===data.url)payload.delete("url");
      }
      void act(async()=>{const card=await portal<Faculty>("/faculty","POST",payload);
        if(card.last_error){await refresh();throw new Error(card.last_error);}
        form.reset();setFile(false);setDraft(null);},"Reviewer profile updated.");
    }}><label>Faculty website<input name="url" type="url" value={draft??data.url??""} onChange={e=>setDraft(e.target.value)} placeholder="https://…"/></label>
      <ProfileFiles label={(data.status==="ready"?"Add new information":"Private profile")+" (PDF, DOCX or ordered PNG/JPG pages, up to 8 MB)"} name="document" onSelection={setFile}/>
      <button disabled={busy||(!file&&!(draft??data.url)?.trim())}>
        {busy?"Reading profile…":data.status==="ready"?(file?"Upload and add information":"Update reviewer profile"):"Generate reviewer profile"}
      </button>
      {data.last_error&&<p role="alert">{data.last_error}{data.status==="ready"&&" Your previous profile is still available."}</p>}</form>}
      <section><h2>Reviewer profile</h2>
        {data.url&&<a href={data.url} target="_blank" rel="noreferrer">{data.url}</a>}
        {data.status!=="ready"?<p>No published profile yet.</p>:<dl>
          {([["Name",data.name],["Institution",data.institution],["Position",data.position],["Biography",data.summary],
            ["Research directions",data.directions.filter(value=>value.trim()).join(", ")],
            ["Keywords",data.keywords.filter(value=>value.trim()).join(", ")]]).filter(([,value])=>value?.trim()).map(([k,v])=>
             <div className="py-1" key={k}><dt className="font-semibold">{k}</dt><dd className="whitespace-pre-line">{v}</dd></div>)}</dl>}
      </section></>}</main>;
}
