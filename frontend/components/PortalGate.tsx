"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Sidebar from "@/components/Sidebar";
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
      if(user.role==="candidate" && path!=="/recruitment" && path!=="/seminar") router.replace("/recruitment");
      else setVerified({path,user});
    }).catch(()=>{if(active)router.replace("/sign-in");});
    return ()=>{active=false;};
  },[path,router]);
  if(path==="/sign-in") return children;
  if(verified?.path!==path) return <p className="p-8 text-ink/75" role="status">Loading workspace…</p>;
  return <AccountContext.Provider key={verified.user.id} value={verified.user}><div className="flex min-h-screen">
    <Sidebar user={verified.user} />
    <div className="min-w-0 flex-1 pb-20 pt-14 lg:pb-0 lg:pt-0">{children}</div>
  </div></AccountContext.Provider>;
}
