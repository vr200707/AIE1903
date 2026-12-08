"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { portal } from "@/lib/portal";
import type { Notice } from "@/lib/coordination";
import { useAction, usePortalData } from "./coordination/usePortalData";

export default function NotificationBell() {
  const {data,refresh,error}=usePortalData<Notice[]>("/notifications",3000);
  const {act,message,busy}=useAction(refresh);
  const [open,setOpen]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const router=useRouter(), count=data?.filter(n=>!n.seen).length??0;
  useEffect(()=>{
    if(!open)return;
    function dismiss(event:PointerEvent){
      if(event.target instanceof Node && !panel.current?.contains(event.target))setOpen(false);
    }
    document.addEventListener("pointerdown",dismiss);
    return ()=>document.removeEventListener("pointerdown",dismiss);
  },[open]);
  return <div ref={panel} className="relative text-ink">
    <button type="button" aria-label={`Notifications, ${count} unread`} title="Notifications" aria-expanded={open}
      onClick={()=>setOpen(!open)} className="flex min-h-9 items-center gap-1 rounded px-2 hover:bg-ink/5">
      <Bell size={19}/>{count>0&&<span className="text-xs font-bold text-accent">{count}</span>}</button>
    {open&&<section aria-label="Notifications" className="absolute right-0 z-40 max-h-96 w-80 max-w-[90vw] overflow-auto rounded-lg border border-ink/20 bg-[#e4f1fa] p-3 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1">
        <h2 className="font-semibold">Notifications</h2>
        <button type="button" disabled={busy||count===0}
          onClick={()=>void act(()=>portal("/notifications/read-all","POST"),"")}
          className="rounded-md px-2 py-1.5 text-sm font-medium text-accent hover:bg-ink/5 focus-visible:outline-accent disabled:opacity-50">
          Mark all as read
        </button>
      </div>
      {(error||message)&&<p role="status">{error||message}</p>}
      {data?.length===0&&<p className="py-3 text-sm">No notifications yet.</p>}
      {data?.map(n=><button key={n.id} disabled={busy} onClick={()=>void act(async()=>{
        await portal(`/notifications/${n.id}/read`,"POST");setOpen(false);router.push(n.path);
      },"")} className="block w-full border-t border-ink/10 py-3 text-left text-sm">
        <strong>{!n.seen&&"New: "}{n.subject}</strong><span className="mt-1 block whitespace-pre-line">{n.body}</span></button>)}</section>}
  </div>;
}
