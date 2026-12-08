"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ContactRound, GitPullRequest, Mail, NotebookPen, Users, University } from "lucide-react";
import AccountMenu from "./AccountMenu";
import type { Person } from "@/lib/portal";
const NAV = [
  { href: "/recruitment", label: "Recruitment", icon: <span aria-hidden="true">◎</span> },
  { href: "/seminar", label: "Seminar", icon: <span aria-hidden="true">▣</span> },
  {
    href: "/methodology",
    label: "Methodology",
    icon: (
      <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M3 2.6h7.2L13 5.4v8H3z" strokeLinejoin="round" />
        <path d="M5.4 8h5.2M5.4 10.6h5.2" strokeLinecap="round" />
      </svg>
    ),
  },
];

const AVATAR_IMAGE_URL = `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=${encodeURIComponent(
  "anime key visual style, 2D illustration, clean lineart, cel shading, soft studio lighting, highly detailed, head-and-shoulders portrait of a friendly confident young academic researcher, neat dark hair, smart business casual attire, gentle smile, looking at viewer, soft glacier blue gradient background, centered avatar composition. negative: lowres, bad anatomy, extra fingers, blurry, watermark, text, logo, realistic photo, 3d render",
)}&image_size=square`;

/** 品牌位候选人动漫头像；外链图失败时回退本地 SVG 学者剪影，固定尺寸避免布局抖动。 */
function BrandAvatar() {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent/15 ring-1 ring-accent/25">
      {failed ? (
        <svg viewBox="0 0 32 32" className="h-full w-full" role="img" aria-label="Candidate avatar">
          <rect width="32" height="32" fill="rgba(40,101,127,0.14)" />
          <circle cx="16" cy="12.5" r="5.2" fill="#28657f" />
          <path d="M6.5 27c1-5.4 5-8 9.5-8s8.5 2.6 9.5 8z" fill="#28657f" />
        </svg>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={AVATAR_IMAGE_URL}
          alt=""
          loading="eager"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

/** 左侧导航栏：品牌区 + 页面导航 + 底部身份位。玻璃质感，与背景同色。 */
export default function Sidebar({ user }: { user: Person }) {
  const pathname = usePathname();
  const router = useRouter();
  const reviewer = user.role === "reviewer";
  const manager = user.role === "manager";
  const entries = manager ? [
    {href:"/manager/candidates",label:"Candidates",icon:<Users size={17}/>},
    {href:"/manager/reviewers",label:"Reviewers",icon:<ContactRound size={17}/>},
    {href:"/manager/matching",label:"Seminar coordination",icon:<GitPullRequest size={17}/>},
    {href:"/manager/results",label:"Results",icon:<NotebookPen size={17}/>},
    {href:"/manager/email",label:"Email settings",icon:<Mail size={17}/>},
  ] : reviewer ? [...NAV, {href:`/faculty/${user.id}`,label:"My reviewer profile",icon:<University size={17}/>}]:[
    ...NAV.slice(0,2),
    {href:"/personal-profile",label:"Beyond the CV",icon:<NotebookPen size={17}/>},
    {href:"/faculty",label:"Reviewer directory",icon:<ContactRound size={17}/>},
  ];
  const brand = (
    <Link href={manager?"/manager":"/recruitment"} className="flex items-center gap-3 px-2">
      <BrandAvatar />
      <span className="min-w-0">
        <span className="block truncate text-base font-semibold text-ink">
          {manager ? "Seminar Manager" : reviewer ? "Reviewer" : "Candidate"}
        </span>
        <span className="mt-0.5 block truncate text-sm text-ink/70">AIE1903, v3.0</span>
      </span>
    </Link>
  );

  return (
    <>
      <nav aria-label="Mobile navigation" className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2 text-sm lg:hidden">
        {brand}
        <select aria-label="Workspace navigation" className="max-w-full rounded border border-ink/15 p-1" value={entries.some(e=>e.href===pathname)?pathname:""}
          onChange={e=>router.push(e.target.value)}><option value="" disabled>Workspace</option>
          {entries.map(e=><option key={e.href} value={e.href}>{e.label}</option>)}</select>
      </nav>
    <aside className="sticky top-0 z-20 hidden h-screen w-[220px] shrink-0 flex-col border-r border-ink/[0.07] bg-ink/[0.03] px-4 py-6 backdrop-blur-2xl lg:flex">
      <div className="mb-10">{brand}</div>

      {/* 导航 */}
      <nav className="flex flex-col gap-1.5">
        {entries.map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/" || pathname.startsWith("/interview")
              : pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-3 text-sm transition duration-200 active:scale-[0.97] ${
                active
                  ? "bg-ink/[0.08] text-ink"
                  : "text-ink/75 hover:bg-ink/[0.05] hover:text-ink/80"
              }`}
            >
              <span className={active ? "text-accent" : "text-ink/75"}>
                {item.icon}
              </span>
              {item.label}
              {active && (
                <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-ink/[0.07] pt-3">
        <AccountMenu user={user} />
      </div>

    </aside>
    </>
  );
}
