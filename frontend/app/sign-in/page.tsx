"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
import {CompanyFields,readPositions,type Position} from "@/components/company/CompanyFields";
import ReviewerPicker, {type ReviewerChoice} from "@/components/company/ReviewerPicker";
import { Section } from "@/components/Section";
import { input, outline, pill, portal, stages, type Person } from "@/lib/portal";

const modes = [
  { id: "candidate", label: "Candidate", description: "Manage your résumés, respond to invitations, and submit answers." },
  { id: "reviewer", label: "Reviewer", description: "Browse résumés, contact candidates, and review submissions." },
  { id: "company", label: "Register a company" },
] as const;

export default function SignIn() {
  const router=useRouter();
  const [positions,setPositions]=useState<Position[]>([{title:"",description:""}]);
  const [managers,setManagers]=useState<ReviewerChoice[]>([]);
  const [register,setRegister]=useState(false);
  const [mode,setMode]=useState<(typeof modes)[number]["id"]>("candidate");
  const [registeredCompany,setRegisteredCompany]=useState<{name:string;code:string}>();
  const role:Person["role"]=mode==="reviewer"?"reviewer":"candidate";
  const activeRole=modes[role==="reviewer"?1:0];
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);setError("");
    try {
      await portal(register?"/register":"/login","POST",register ? form : {role, email: form.get("email"), password: form.get("password")});
      router.replace("/recruitment");
    } catch(e) {setError(String(e instanceof Error?e.message:e));}
    finally {setBusy(false);}
  }
  async function submitCompany(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);setError("");
    try {
      if(!managers.length)throw Error("Choose at least one Reviewer as a company manager.");
      setRegisteredCompany(await portal<{name:string;code:string}>("/companies","POST",{
        ...fields,positions:readPositions(positions),reviewer_ids:managers.map(manager=>manager.id),
      }));
      setPositions([{title:"",description:""}]);setManagers([]);
    } catch(e) {setError(e instanceof Error?e.message:String(e));}
    finally {setBusy(false);}
  }

  return <main className="mx-auto max-w-xl space-y-5 px-5 py-12 text-ink">
    <Starfield image={HERO_IMAGE} calm />
    <header><p className="text-sm text-accent">AIE1903</p><h1 className="text-4xl font-semibold">Recruitment</h1></header>
    <fieldset className="glass-bg grid grid-cols-3 gap-1 rounded-xl border border-ink/15 p-1" disabled={busy}>
      <legend className="sr-only">Sign-in and registration</legend>
      {modes.map(option => (
        <label key={option.id} className="relative min-w-0">
          <input type="radio" name="sign-in-mode" value={option.id} checked={mode === option.id}
            onChange={() => {setMode(option.id);setRegister(false);setRegisteredCompany(undefined);setError("");}} className="peer sr-only" />
          <span className="grid min-h-11 cursor-pointer place-items-center rounded-lg px-1.5 py-2.5 text-center text-xs sm:text-sm font-semibold text-ink/75 transition hover:bg-ink/5 peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:cursor-wait">
            {option.label}
          </span>
        </label>
      ))}
    </fieldset>
    {mode==="company" ? <Section title="Register a company" collapsible={false}>
      {registeredCompany ? <div className="space-y-3">
        <p role="status" className="text-sm">{registeredCompany.name} is registered. Its managers can now open Company settings after signing in.</p>
        <button type="button" className={pill} onClick={()=>{setRegisteredCompany(undefined);setMode("reviewer");setRegister(false);}}>Go to Reviewer sign in</button>
      </div> : <form onSubmit={submitCompany} className="space-y-3">
        <CompanyFields positions={positions} onPositionsChange={setPositions} busy={busy}/>
        <ReviewerPicker selected={managers} onChange={setManagers} disabled={busy}/>
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={pill} disabled={busy}>{busy?"Please wait…":"Register company"}</button>
        </div>
      </form>}
    </Section> :
    <Section title={register ? `Create a ${role} account` : `${activeRole.label} sign in`} collapsible={false}>
      <form key={role} onSubmit={submit} className="space-y-3">
        {!register && <p className="text-sm text-ink/75">{activeRole.description}</p>}
        {register && <input type="hidden" name="role" value={role} />}
        {register && <label className="block">Full name<input name="name" autoComplete="name" className={input} required /></label>}
        <label className="block">Email<input name="email" type="email" autoComplete="email" className={input} required /></label>
        <label className="block">Password<input name="password" type="password" autoComplete={register?"new-password":"current-password"} minLength={register?10:undefined} className={input} required /></label>
        {register && role==="reviewer" && <>
          <label className="block">Company code (optional)<input name="company" className={input} /></label>
        </>}
        {register && role==="candidate" && <>
          {([["Phone number","phone"],["School","school"],["Highest qualification","degree"]] as const).map(([label,name])=><label key={name} className="block">{label}<input name={name} className={input} required /></label>)}
          <label className="block">Current stage<select className={input} name="stage">{stages.map(s=><option key={s}>{s}</option>)}</select></label>
          <label className="block">First résumé (PDF)<input type="file" className={input} name="cv" accept="application/pdf" required /></label>
        </>}
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={pill} disabled={busy}>{busy?"Please wait…":register?"Create account":"Sign in"}</button>
          <button className={outline} type="button" onClick={()=>{setRegister(!register);setError("");}}>{register?"Back to sign in":"Create an account"}</button>
        </div>
      </form>
    </Section>}
  </main>;
}
