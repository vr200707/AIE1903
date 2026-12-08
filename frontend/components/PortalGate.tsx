"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Sidebar from "@/components/Sidebar";
import AccountMenu from "@/components/AccountMenu";
import NotificationBell from "@/components/NotificationBell";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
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
  const [user,setUser]=useState<Person>();
  useEffect(()=>{
    if(path==="/sign-in") return;
    let active=true;
    portal<Person>("/me").then(u=>{
      if(!active)return;
      setUser(u);
      const directory=path==="/faculty" || path.startsWith("/faculty/") || path.startsWith("/profiles/");
      const shared = directory || path.startsWith("/requests/");
      const manager = path==="/manager" || path.startsWith("/manager/");
      if(u.role==="manager" && !manager && !directory) router.replace("/manager");
      else if(u.role!=="manager" && manager) router.replace("/recruitment");
      else if(u.role==="candidate" && !shared && path!=="/recruitment" && path!=="/seminar") router.replace("/recruitment");
    }).catch(()=>{if(active)router.replace("/sign-in?next="+encodeURIComponent(path+window.location.search+window.location.hash));});
    return ()=>{active=false;};
  },[path,router]);
  if(path==="/sign-in") return children;
  // 首次进入渲染空白占位，路径切换时复用已缓存的用户，避免每次导航闪现 loading
  if(!user) return <div className="min-h-screen" aria-hidden="true" />;
  return <AccountContext.Provider value={user}><div className="flex min-h-screen flex-col lg:flex-row">
    {/* 全局冰山背景：所有工作区页面共享，calm 静态模式；首页 / 自带全屏背景与开场动画，不重复挂载 */}
    {path!=="/" && <Starfield image={HERO_IMAGE} calm />}
    <Sidebar user={user} />
    <div className="min-w-0 flex-1">
      <header className="relative z-20 flex items-center justify-between gap-2 border-b border-ink/10 px-4 py-2.5 lg:justify-end lg:px-6">
        <div className="min-w-0 lg:hidden"><AccountMenu user={user} inHeader /></div><NotificationBell /></header>
      <div key={path} className="animate-fade-in-up">{children}</div></div>
  </div></AccountContext.Provider>;
}
