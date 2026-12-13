"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { portal, type Person } from "@/lib/portal";

export default function AccountMenu({ user, inHeader = false }: { user: Person; inHeader?: boolean }) {
  const router = useRouter();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const initial = (user.name.match(/[\p{Script=Han}a-z]/iu)?.[0] ?? Array.from(user.name.trim())[0] ?? user.email[0]).toUpperCase();
  const role = {candidate:"Candidate", reviewer:"Reviewer", manager:"Seminar Manager"}[user.role];

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await portal("/logout", "POST");
      router.replace("/sign-in");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not log out. Try again.");
      setBusy(false);
    }
  }

  return (
    <div ref={menu} className="relative shrink-0">
      {open && (
        <div className={`absolute left-0 z-30 w-64 max-w-[calc(100vw-2rem)] space-y-3 rounded-xl border border-ink/15 bg-[#f3f8fc] p-3 shadow-xl ${inHeader?"top-full mt-1":"bottom-full mb-2"}`}>
          <div>
            <p className="font-medium text-ink">{user.name}</p>
            <p className="break-all text-sm text-ink/75">{user.email}</p>
          </div>
          <dl className="space-y-2 text-xs text-ink">
            {([["Role", role], ["Company", user.company], ["Phone", user.phone], ["School", user.school],
              ["Qualification", user.degree], ["Current stage", user.stage]] as const).map(([label, value]) =>
              value ? <div key={label} className="flex items-start justify-between gap-3"><dt className="shrink-0 text-ink/70">{label}</dt><dd className="break-words text-right">{value}</dd></div> : null)}
          </dl>
          <Link href={(user.role==="reviewer"?"/faculty/"+user.id:user.role==="manager"?"/manager/email":"/personal-profile")+"#notification-email"} onClick={()=>setOpen(false)}
            className="block rounded-lg border border-ink/15 px-3 py-2 text-sm text-ink hover:bg-ink/5">Notification email</Link>
          {user.role==="reviewer" && <Link href="/company-settings" onClick={()=>setOpen(false)}
            className="block rounded-lg border border-ink/15 px-3 py-2 text-sm text-ink hover:bg-ink/5">Company settings</Link>}
          {error && <p role="alert" className="text-xs text-rose-800">{error}</p>}
          <button type="button" disabled={busy} onClick={logout} className="w-full rounded-lg border border-ink/15 px-3 py-2 text-left text-sm text-ink hover:bg-ink/5 disabled:opacity-50">
            {busy ? "Logging out…" : "Log out"}
          </button>
        </div>
      )}
      <button
        ref={trigger}
        type="button"
        aria-label={`Account details for ${user.name}`}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-ink/5"
      >
        <span aria-hidden="true" data-account-initial className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-accent-deep text-sm font-medium text-white">{initial}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm text-ink">{user.name}</span>
          {!inHeader&&<span className="block truncate text-xs text-ink/75">{role}</span>}
        </span>
        <span aria-hidden="true" className="ml-auto text-xs text-ink/65">{open !== inHeader ? "⌄" : "⌃"}</span>
      </button>
    </div>
  );
}
