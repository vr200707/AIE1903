"use client";

import {useEffect,useRef,useState} from "react";
import {Mail,MailCheck,X} from "lucide-react";
import {input,outline,pill,portal} from "@/lib/portal";

type Status={address:string|null;enabled:boolean;ready:boolean;latest:string|null};
const message=(e:unknown)=>e instanceof Error?e.message:"Unable to update email settings.";

export function EmailFields({initial="",registration=false,ready=true}:{initial?:string;registration?:boolean;ready?:boolean}){
  const [email,setEmail]=useState(initial);
  const [sent,setSent]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [wait,setWait]=useState(0);
  const field=useRef<HTMLInputElement>(null);
  const code=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(!wait)return;
    const timer=setTimeout(()=>setWait(wait-1),1000);
    return ()=>clearTimeout(timer);
  },[wait]);
  async function send(){
    if(!field.current?.reportValidity())return;
    setError("");setBusy(true);
    try{
      await portal(registration?"/email/register-code":"/me/email/code","POST",{email});
      setSent(email);setWait(60);code.current?.focus();
    }catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  return <div className="space-y-2">
    <label className="block">{registration?"Email":"Notification email"}
      <input ref={field} className={input+" mt-1"} name="email" value={email} onChange={e=>{setEmail(e.target.value);setError("")}} type="email" autoComplete="email" required readOnly={busy}/>
    </label>
    {ready?<><div className="flex items-center gap-2">
      <input key={email} ref={code} className={input+" min-w-0 tracking-widest"} aria-label="Verification code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required placeholder="6-digit code"/>
      <button type="button" className={outline+" shrink-0"} disabled={busy||!email||!!wait&&sent===email} onClick={send}>{busy?"Sending…":sent===email?wait?"Resend in "+wait+"s":"Resend":"Send code"}</button>
    </div>
    {sent===email&&sent&&<p role="status" className="text-sm text-teal-800">Check your inbox and spam folder. The code expires in 10 minutes.</p>}</>:
    <p className="text-sm text-amber-800">Email delivery is not configured. You can verify your address later.</p>}
    {error&&<p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>
}

export function RegistrationEmail(){
  const [ready,setReady]=useState<boolean>();
  useEffect(()=>{const load=()=>portal<{ready:boolean}>("/email/ready").then(x=>setReady(x.ready)).catch(()=>setReady(true));
    void load();const timer=setInterval(load,10000);return ()=>clearInterval(timer)},[]);
  return <EmailFields registration ready={ready!==false}/>;
}

export default function EmailBinding({email,profile=false,home="/recruitment"}:{email:string;profile?:boolean;home?:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [status,setStatus]=useState<Status>();
  const [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [remove,setRemove]=useState(false);
  async function refresh(){
    try{setStatus(await portal<Status>("/me/email"));setError("")}catch(e){setError(message(e))}
  }
  async function change(method:string,body?:unknown,query=""){
    setBusy(true);setError("");
    try{await portal("/me/email"+query,method,body);setEditing(false);setRemove(false);window.dispatchEvent(new Event("email-binding-updated"))}
    catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  useEffect(()=>{
    const sync=()=>{if(profile||dialog.current?.open)void refresh()};
    sync();
    window.addEventListener("email-binding-updated",sync);
    return ()=>window.removeEventListener("email-binding-updated",sync);
  },[profile]);
  useEffect(()=>{
    if(!["queued","sending"].includes(status?.latest??""))return;
    const timer=setTimeout(()=>{if(profile||dialog.current?.open)void refresh()},3000);
    return ()=>clearTimeout(timer);
  },[status,profile]);
  const content=<>
      <p className="my-4 text-sm text-slate-600">{profile?"Changing your notification email won’t change your sign-in address.":"Pause email reminders anytime. Your address stays linked and in-app notifications continue."}</p>
      {!status&&!error&&<p>Checking settings…</p>}
      {status&&status.address&&!editing?<div className="space-y-4">
        <div className="rounded-2xl bg-sky-50 p-4 break-words"><strong>{status.address}</strong>
          <p className="text-sm">{status.enabled?"Verified · Alerts on":"Verified · Alerts paused"}</p>
          {status.latest&&<p className="text-xs mt-2">Latest email · {status.latest==="sent"?"Accepted by Gmail":status.latest}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!profile?<><button className={outline} disabled={busy} onClick={()=>change("PATCH",undefined,"?enabled="+!status.enabled)}>{status.enabled?"Pause alerts":"Enable alerts"}</button>
          <button className={pill+" min-w-24"} disabled={busy} onClick={()=>{dialog.current?.close();window.location.assign(home)}}>Done</button></>:<>
          <button className={outline} disabled={busy} onClick={()=>setEditing(true)}>Change email</button>
          <button className="text-sm text-rose-800" disabled={busy} onClick={()=>remove?change("DELETE"):setRemove(true)}>{remove?"Confirm removal":"Unlink"}</button></>}
        </div></div>:status&&<form className="space-y-4" onSubmit={e=>{e.preventDefault();void change("PUT",Object.fromEntries(new FormData(e.currentTarget)))}}>
        <EmailFields ready={status.ready} initial={editing||email.endsWith(".example")?"":email}/>
        <button className={pill} disabled={busy||!status.ready}>Verify & enable alerts</button>
        {editing&&<button type="button" className={outline} onClick={()=>setEditing(false)}>Cancel</button>}
      </form>}
      {(!status?.ready||error)&&<button className="mt-3 text-sm text-accent" onClick={()=>void refresh()}>Refresh settings</button>}
      {error&&<p role="alert" className="mt-2 text-rose-800">{error}</p>}
  </>;
  if(profile)return <section id="notification-email" className="scroll-mt-20 rounded-2xl bg-white p-5 border border-ink/10">
    <h2 className="text-lg font-semibold">Notification email</h2>{content}
  </section>;
  return <>
    <button type="button" className="p-2 rounded-full hover:bg-sky-100" title="Email alerts" aria-label="Email alerts"
      onClick={()=>{dialog.current?.showModal();setEditing(false);setRemove(false);void refresh()}}>
      {status?.enabled?<MailCheck size={19}/>:<Mail size={19}/>}
    </button>
    <dialog ref={dialog} className="m-auto w-[min(92vw,450px)] rounded-3xl bg-white text-ink p-6 shadow-2xl backdrop:bg-slate-950/35 backdrop:backdrop-blur-sm" aria-label="Email alerts">
      <div className="flex items-center gap-3">
        <span className="peak-mark"><Mail size={20}/></span>
        <h2 className="text-xl font-semibold grow">Email alerts</h2>
        <button aria-label="Close" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      </div>
      {content}
    </dialog>
  </>
}
