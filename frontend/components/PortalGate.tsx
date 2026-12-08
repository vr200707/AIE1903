"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Sidebar from "@/components/Sidebar";
import AccountMenu from "@/components/AccountMenu";
import NotificationBell from "@/components/NotificationBell";
import { portal, type Person } from "@/lib/portal";

const AccountContext=createContext<Person | null>(null);

export function useWorkspaceAccount() {
  const account=useContext(AccountContext);
  if (!account) throw new Error("Workspace account is required.");
  return account;
}

export default function PortalGate({children}: {children: ReactNode}) {
  const path=usePathname();
  const router=useRouter();
  const [verified,setVerified]=useState<{path:string; user:Person}>();
  useEffect(()=>{
    if(path==="/sign-in") return;
    let active=true;
    portal<Person>("/me").then(user=>{
      if(!active)return;
      const directory=path==="/faculty" || path.startsWith("/faculty/") || path.startsWith("/profiles/");
      const shared = directory || path.startsWith("/requests/");
      const manager = path==="/manager" || path.startsWith("/manager/");
      if(user.role==="manager" && !manager && !directory) router.replace("/manager");
      else if(user.role!=="manager" && manager) router.replace("/recruitment");
      else if(user.role==="candidate" && !shared && path!=="/recruitment" && path!=="/seminar") router.replace("/recruitment");
      else setVerified({path,user});
    }).catch(()=>{if(active)router.replace("/sign-in?next="+encodeURIComponent(path+window.location.search+window.location.hash));});
    return ()=>{active=false;};
  },[path,router]);
  if(path==="/sign-in") return children;
  if(verified?.path!==path) return <p className="p-8 text-ink/75" role="status">Loading workspace…</p>;
  return <AccountContext.Provider key={verified.user.id} value={verified.user}><div className="flex min-h-screen flex-col lg:flex-row">
    <Sidebar user={verified.user} />
    <div className="min-w-0 flex-1">
      <header className="relative z-20 flex items-center justify-between gap-2 border-b border-ink/10 px-3 py-1 lg:justify-end lg:px-5">
        <div className="min-w-0 lg:hidden"><AccountMenu user={verified.user} inHeader /></div><NotificationBell /></header>
      {children}</div>
  </div></AccountContext.Provider>;
}
