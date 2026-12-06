"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
import PolarBear from "@/components/seminar/PolarBear";
import Submission from "@/components/seminar/Submission";
import SeminarReview from "@/components/seminar/SeminarReview";
import { card, input, pill, portal, type Person } from "@/lib/portal";
import { seminarRequest, type Seminar } from "@/lib/seminar";

type Invitation = {
  id: string; title: string; candidate_name: string; reviewer_name: string;
  contact_id: string; recordings_submitted: boolean; accepted: boolean;
};
type Contact = {id: string; candidate_name: string; filename: string; status: string};

function Workspace() {
  const params = useSearchParams();
  const router = useRouter();
  const session = params.get("session");
  const linkedContact = params.get("contact");
  const [user, setUser] = useState<Person>();
  const [items, setItems] = useState<Invitation[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [title, setTitle] = useState("");
  const [review, setReview] = useState<Seminar>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = items.find(item=>item.id===session && item.accepted);
  const reviewer = user?.role==="reviewer";
  async function refresh() { setItems(await seminarRequest<Invitation[]>()); }
  useEffect(()=>{
    let active = true;
    async function load() {
      try {
        const [me, requests] = await Promise.all([portal<Person>("/me"), seminarRequest<Invitation[]>()]);
        const connections = linkedContact && me.role==="reviewer" ? await portal<Contact[]>("/contacts") : [];
        if(active){setUser(me); setItems(requests); setContacts(connections);}
      } catch(e){if(active)setError(String(e));}
    }
    void load();
    const timer = window.setInterval(load,5000);
    window.addEventListener("focus",load);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener("focus",load);};
  },[linkedContact]);
  const ready = reviewer && selected?.recordings_submitted;
  useEffect(()=>{
    let active=true;
    if(ready && session) seminarRequest<Seminar>("/"+encodeURIComponent(session))
      .then(result=>{if(active)setReview(result);}).catch(e=>{if(active)setError(String(e));});
    return ()=>{active=false;};
  },[ready,session]);
  async function act(operation:()=>Promise<void>) {
    setBusy(true);setError("");
    try{await operation();}catch(e){setError(String(e));}finally{setBusy(false);}
  }
  if(ready && review?.id===session) return <SeminarReview key={session} initial={review}/>;
  const connected = contacts.find(c=>c.id===linkedContact && c.status==="accepted");
  const documents=items.filter(item=>item.accepted);
  const pending=items.filter(item=>!item.accepted);
  if (user?.role==="candidate" && selected && !selected.recordings_submitted) return <div className="relative min-h-screen text-ink">
    <Starfield image={HERO_IMAGE} calm />
    <PolarBear step={1} stepTitle="Videos" position={0} total={1} working={false} celebrate={0}/>
    <main className="seminar-main w-full max-w-7xl space-y-6 px-5 py-8 md:px-10 lg:mr-auto lg:max-w-[calc(100%-17rem)] xl:ml-14 2xl:ml-24">
      <header className="space-y-4">
        <Link href="/seminar" className="inline-flex rounded-full border border-ink/20 glass-bg px-4 py-2 text-sm font-medium">← Back to seminar documents</Link>
        <h1 className="break-words text-4xl font-semibold sm:text-5xl">{selected.candidate_name}</h1>
        <p className="text-lg text-ink/75">{selected.title} · Requested by {selected.reviewer_name}</p>
      </header>
      <Submission key={selected.id} invitation={selected} refresh={refresh}/>
    </main>
  </div>;
  return <main className="mx-auto max-w-5xl space-y-6 px-6 py-10 text-ink">
    <Link className="text-sm text-accent" href={session||linkedContact?"/seminar":"/recruitment"}>← {session||linkedContact?"Back to seminar documents":"Back to recruitment"}</Link>
    {error && <p role="alert">{error}</p>}
    {!user ? <p>Loading seminars…</p> : session ? <>
      <h1 className="font-display text-4xl">{selected?.candidate_name || "Document unavailable"}</h1>
      {selected && <section className={card}>
        <h2 className="text-xl">{selected.title}</h2>
        {selected.recordings_submitted ? <p>{reviewer?"Opening alignment…":"Recordings submitted"}</p> :
          <p role="status">Waiting for {selected.candidate_name} to submit the seminar recordings.</p>}
      </section>}
    </> : linkedContact ? <>
      <h1 className="font-display text-4xl">Request a new seminar</h1>
      {reviewer && connected ? <form className={card} onSubmit={e=>{
        e.preventDefault();void act(async()=>{await seminarRequest("", "POST",{contact_id:connected.id,title});await refresh();router.push("/seminar");});
      }}>
        <h2 className="text-xl">{connected.candidate_name}</h2><p>{connected.filename}</p>
        <label className="block">Seminar topic<input className={input} value={title} required maxLength={200} onChange={e=>setTitle(e.target.value)}/></label>
        <button className={pill} disabled={busy||!title.trim()}>Send seminar request</button>
      </form> : <p>An accepted recruitment connection is required.</p>}
    </> : <>
      <h1 className="font-display text-4xl">Seminar documents</h1>
      {documents.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{documents.map(item=>
        <Link key={item.id} href={`/seminar?session=${item.id}`} className="flex min-h-44 flex-col gap-2 rounded-xl border border-ink/15 border-l-4 border-l-accent bg-white/50 p-5 hover:bg-white/75">
          <h2 className="font-display text-2xl">{item.candidate_name}</h2><p>{item.title}</p>
          {!reviewer && <p className="text-sm">Requested by {item.reviewer_name}</p>}
          <span className="mt-auto text-sm text-accent">{item.recordings_submitted?"Recordings submitted":"Awaiting recordings"} →</span>
        </Link>)}</div> : <p>Accepted seminar invitations appear here as documents.</p>}
      {!!pending.length && <section className="space-y-3"><h2 className="text-xl">Pending invitations</h2>{pending.map(item=>
        <article key={item.id} className={card}><strong>{reviewer?item.candidate_name:item.reviewer_name}</strong><p>{item.title}</p>
          {reviewer?<p>Awaiting acceptance</p>:<button className={pill} disabled={busy} onClick={()=>void act(async()=>{
            await seminarRequest("/"+item.id+"/accept","POST");await refresh();router.push("/seminar?session="+item.id);
          })}>Accept seminar invitation</button>}
        </article>)}</section>}
    </>}
  </main>;
}
export default function SeminarPage() { return <Suspense><Workspace/></Suspense>; }
