"use client";

import {useId,useRef} from "react";
import Link from "next/link";
import {outline} from "@/lib/portal";

export default function ReviewerDetails({id,name,email,company}:{
  id:string;name:string;email:string;company:string|null;
}){
  const titleId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const mailto="mailto:"+encodeURIComponent(email).replace("%40","@");
  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog"
      onClick={()=>dialog.current?.showModal()}
      className="min-w-0 break-words text-left font-semibold text-accent underline underline-offset-4 hover:text-ink focus-visible:outline-accent">
      {name}
    </button>
    <dialog ref={dialog} aria-labelledby={titleId} onClose={()=>trigger.current?.focus()}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md space-y-4 rounded-2xl border border-ink/15 bg-[#f3f8fc] p-6 text-ink shadow-2xl backdrop:bg-ink/50">
      <header>
        <p className="text-sm text-ink/70">Reviewer</p>
        <h2 id={titleId} className="break-words font-display text-2xl">{name}</h2>
      </header>
      <dl className="space-y-3 border-t border-ink/10 pt-4 text-sm">
        <div><dt className="font-medium">Email</dt>
          <dd className="mt-1 break-all"><a href={mailto} className="text-accent underline">{email}</a></dd>
        </div>
        {company&&<div><dt className="font-medium">Company code</dt>
          <dd className="mt-1 break-words text-ink/75">{company}</dd>
        </div>}
      </dl>
      <Link href={`/faculty/${id}`} className="text-sm text-accent underline">View faculty profile</Link>
      <form method="dialog" className="flex justify-end">
        <button autoFocus className={outline}>Close</button>
      </form>
    </dialog>
  </>;
}
