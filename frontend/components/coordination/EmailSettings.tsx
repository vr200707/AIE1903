"use client";
import EmailBinding from "../EmailBinding";
import {useWorkspaceAccount} from "../PortalGate";
import { useState } from "react";
import { RotateCw } from "lucide-react";
import { portal } from "@/lib/portal";
import type { Delivery, Smtp } from "@/lib/coordination";
import { useAction, usePortalData } from "./usePortalData";

export default function EmailSettings() {
  const account=useWorkspaceAccount();
  const settings=usePortalData<Smtp>("/manager/email");
  const outbox=usePortalData<Delivery[]>("/manager/outbox",8000);
  const {act,busy,message}=useAction(async()=>{await Promise.all([settings.refresh(),outbox.refresh()]);});
  const [edited,setEdited]=useState(0);
  const smtp=settings.data;
  return <><EmailBinding profile email={account.email}/><p role="status">{settings.error||outbox.error||message}</p>
    {smtp&&<form key={edited} onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      void act(async()=>{await portal("/manager/email","PUT",{
        smtp_host:f.get("host"),smtp_port:Number(f.get("port")),username:f.get("username"),from_email:f.get("from"),password:f.get("password"),tls:f.has("tls")});
        setEdited(v=>v+1);
      },"SMTP settings saved.");
    }}>
      <h2>Sender account</h2><p>From: {smtp.from_email}, {smtp.configured?"Configured":"Not configured"}</p>
      <div className="coord-fields"><label>SMTP host<input name="host" required defaultValue={smtp.smtp_host}/></label>
        <label>Port<input name="port" type="number" min="1" max="65535" required defaultValue={smtp.smtp_port}/></label>
        <label>Username<input name="username" required autoComplete="off" defaultValue={smtp.username||smtp.from_email}/></label>
        <label>Sender address (defaults to SMTP username)<input name="from" type="email" defaultValue={smtp.from_email!==smtp.username?smtp.from_email:""}/></label>
        <label>SMTP / app password<input name="password" type="password" required={!smtp.username} placeholder={smtp.username?"Unchanged":""} autoComplete="new-password"/></label></div>
      <label className="flex items-center gap-2"><input name="tls" type="checkbox" defaultChecked={Boolean(smtp.tls)}/>STARTTLS (port 465 uses implicit TLS)</label>
      <p className="text-sm">The password is stored in plaintext in the local portal database.</p>
      {smtp.configured&&<p>Test sender and recipient: {smtp.from_email}</p>}
      <div className="coord-actions"><button disabled={busy}>Save settings</button><button type="button" disabled={busy||!smtp.configured} onClick={()=>void act(async()=>{
        const d=await portal<Delivery>("/manager/email/test","POST");await outbox.refresh();if(d.status!=="sent")throw new Error(d.error||"Delivery failed.");
      },"Test message accepted by SMTP.")}>Send test to my inbox</button></div>
    </form>}
    <h2>Outbox</h2>{outbox.data?.length===0&&<p>No messages yet.</p>}
    {outbox.data?.map(d=><article key={d.id}><div className="coord-row"><strong>{d.subject}</strong><span>{d.status}</span></div>
      <p>{d.recipient}, {d.attempts} delivery attempts</p>{d.error&&<p>{d.error}</p>}
      {d.status==="sending"&&<p>Delivery in progress or unconfirmed. Check the sender mailbox before resending.</p>}
      {d.status==="failed"&&<button type="button" disabled={busy} title="Retry delivery" aria-label={`Retry delivery to ${d.recipient}`} onClick={()=>void act(async()=>{
        const result=await portal<Delivery>(`/manager/outbox/${d.id}/retry`,"POST");await outbox.refresh();if(result.error)throw new Error(result.error);
      },"Message accepted by SMTP.")}><RotateCw size={16}/></button>}</article>)}</>;
}
