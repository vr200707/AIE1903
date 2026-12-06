"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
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
    <span className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-accent/15 ring-1 ring-accent/25">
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
  const reviewer = user.role === "reviewer";
  const brand = (
    <Link href="/recruitment" className="flex items-center gap-2.5 px-2">
      <BrandAvatar />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-ink">
          {reviewer ? "Reviewer" : "Candidate"}
        </span>
        <span className="block truncate text-xs text-ink/75">AIE1903 · v3.0</span>
      </span>
    </Link>
  );

  return (
    <>
      <div className="fixed left-4 top-4 z-30 rounded-lg bg-[#eaf1f6]/95 py-1 backdrop-blur-xl lg:hidden">{brand}</div>
      <div className="fixed bottom-3 left-3 z-30 min-w-44 max-w-[calc(100vw-1.5rem)] rounded-xl border border-ink/10 bg-[#eaf1f6]/95 backdrop-blur-xl lg:hidden">
        <AccountMenu user={user} />
      </div>
      <nav aria-label="Mobile navigation" className="absolute right-3 top-5 z-30 flex gap-3 text-sm lg:hidden">
        <Link href="/recruitment">Recruitment</Link><Link href="/seminar">Seminar</Link>
      </nav>
    <aside className="sticky top-0 z-20 hidden h-screen w-[220px] shrink-0 flex-col border-r border-ink/[0.07] bg-ink/[0.03] px-4 py-6 backdrop-blur-2xl lg:flex">
      <div className="mb-9">{brand}</div>

      {/* 导航 */}
      <nav className="flex flex-col gap-1">
        {(reviewer ? NAV : NAV.slice(0, 2)).map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/" || pathname.startsWith("/interview")
              : pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors duration-200 ${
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
