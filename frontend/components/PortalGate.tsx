"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Sidebar from "@/components/Sidebar";
import AccountMenu from "@/components/AccountMenu";
import EmailBinding from "./EmailBinding";
import NotificationBell from "@/components/NotificationBell";
import Messages from "@/components/recruitment/Messages";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
import { portal, type Person } from "@/lib/portal";

const AccountContext=createContext<Person | null>(null);
const HeaderActionsContext=createContext<HTMLDivElement | null>(null);

export function useWorkspaceAccount() {
  const account=useContext(AccountContext);
  if (!account) throw new Error("Workspace account is required.");
  return account;
}

export function WorkspaceHeaderActions({children}: {children: ReactNode}) {
  const host=useContext(HeaderActionsContext);
  return host ? createPortal(children, host) : null;
}

export default function PortalGate({children}: {children: ReactNode}) {
  const path=usePathname();
  if(path==="/sign-in") return children;
  return <VerifiedWorkspace path={path}>{children}</VerifiedWorkspace>;
}

function VerifiedWorkspace({path,children}: {path:string; children:ReactNode}) {
  const router=useRouter();
  const [verified,setVerified]=useState<{path:string;user:Person}>();
  const [headerActions,setHeaderActions]=useState<HTMLDivElement | null>(null);
  useEffect(()=>{
    let active=true;
    portal<Person>("/me").then(user=>{
      if(!active)return;
      const directory=path==="/faculty" || path.startsWith("/faculty/") || path.startsWith("/profiles/");
      const shared = directory || path.startsWith("/requests/");
      const manager = path==="/manager" || path.startsWith("/manager/");
      if(user.role==="manager" && !manager && !directory) router.replace("/manager");
      else if(user.role!=="manager" && manager) router.replace("/recruitment");
      else if(path==="/personal-profile" && user.role!=="candidate") router.replace("/recruitment");
      else if(user.role==="candidate" && !shared && !["/recruitment","/seminar","/personal-profile"].includes(path)) router.replace("/recruitment");
      else setVerified({path,user});
    }).catch(()=>{if(active)router.replace("/sign-in?next="+encodeURIComponent(path+window.location.search+window.location.hash));});
    return ()=>{active=false;};
  },[path,router]);
  if(verified?.path!==path) return <p className="p-8 text-ink/75" role="status">Loading workspace…</p>;
  const user=verified.user;
  if(path==="/career-model") return <AccountContext.Provider key={user.id} value={user}>{children}</AccountContext.Provider>;
  const peak=path==="/recruitment"||path.startsWith("/profiles/")||path==="/personal-profile"||path==="/company-settings"||path==="/seminar"||path.startsWith("/requests/");
  return <AccountContext.Provider key={user.id} value={user}><div data-peak={peak||undefined} className="flex min-h-screen flex-col lg:flex-row">
    {/* 全局冰山背景：所有工作区页面共享，calm 静态模式；首页 / 自带全屏背景与开场动画，不重复挂载 */}
    {!peak&&path!=="/" && <Starfield image={HERO_IMAGE} calm />}
    <Sidebar user={user} />
    <div className="min-w-0 flex-1">
      <header className="relative z-20 flex items-center justify-between gap-2 border-b border-ink/10 px-4 py-2.5 lg:justify-end lg:px-6">
        <div className="min-w-0 lg:hidden"><AccountMenu user={user} inHeader /></div>
        <div className="flex shrink-0 items-center gap-2">
          {path==="/recruitment" && <div ref={setHeaderActions} className="flex items-center gap-2 [&>button]:whitespace-nowrap max-sm:[&>button]:px-2.5"/>}
          {path!=="/recruitment" && user.role!=="manager" && <Messages user={user} />}
          <EmailBinding email={user.email} home={user.role==="manager"?"/manager":"/recruitment"}/>
          <NotificationBell />
        </div>
      </header>
      <div key={path} className="animate-fade-in-up">
        <HeaderActionsContext.Provider value={headerActions}>{children}</HeaderActionsContext.Provider>
      </div>
    </div>
  </div></AccountContext.Provider>;
}
