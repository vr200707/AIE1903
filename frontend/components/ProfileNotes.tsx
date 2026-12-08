"use client";
import {createContext,useContext,useState,type ReactNode} from "react";
import {usePortalData} from "./coordination/usePortalData";
import {useWorkspaceAccount} from "./PortalGate";
import {input,outline,portal} from "@/lib/portal";

type Note={id:string;target:string;body:string;url:string;media:string|null};
const Notes=createContext<{id:string;rows:Note[];reload:()=>Promise<void>}|null>(null);
export function NotesProvider({id,children}:{id:string;children:ReactNode}){
  const notes=usePortalData<Note[]>(`/packages/${id}/notes`,3500);
  return <Notes.Provider value={{id,rows:notes.data??[],reload:notes.refresh}}>
    {notes.error&&<p role="alert">{notes.error}</p>}{children}</Notes.Provider>;
}
export const useProfileNotes=()=>useContext(Notes);
export function Explain({target}:{target:string}){
  const ctx=useProfileNotes(),account=useWorkspaceAccount();
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  if(!ctx)return null;
  const path=`/packages/${ctx.id}/notes`;
  return <div className="mt-3 space-y-2 text-sm">
    {ctx.rows.filter(n=>n.target===target).map(n=><aside key={n.id} id={"note-"+n.id} tabIndex={-1} className="scroll-mt-16 border-l-2 border-accent bg-white/60 px-3 py-2">
      <strong>Candidate explanation</strong><p className="whitespace-pre-wrap break-words">{n.body}</p>
      <div className="flex flex-wrap gap-3">{n.url&&<a className="underline" href={n.url} target="_blank" rel="noreferrer">Supporting link</a>}
        {n.media&&<a className="underline" href={`/api/portal${path}/${n.id}/attachment`} target="_blank" rel="noreferrer">View attachment</a>}</div></aside>)}
    {account.role==="candidate"&&<button type="button" className="text-accent underline" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Cancel":"Explain"}</button>}
    {open&&<form className="space-y-2" onSubmit={async e=>{
      e.preventDefault();const form=new FormData(e.currentTarget);form.set("target",target);
      if(!(form.get("attachment") as File)?.size)form.delete("attachment");
      setBusy(true);setError("");
      try{await portal(path,"POST",form);await ctx.reload();setOpen(false);}
      catch(err){setError(err instanceof Error?err.message:"Could not publish explanation.");}finally{setBusy(false);}
    }}>
      <label className="block">Your explanation<textarea required maxLength={5000} name="body" className={input}/></label>
      <label className="block">Supporting link (optional)<input type="url" name="url" className={input}/></label>
      <label className="block">Image or PDF (optional, 8 MB)<input type="file" name="attachment" accept="image/jpeg,image/png,image/webp,application/pdf" className={input}/></label>
      {error&&<p role="alert">{error}</p>}<button disabled={busy} className={outline}>Publish explanation</button>
    </form>}
  </div>;
}
