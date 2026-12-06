"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import Starfield, { HERO_IMAGE } from "@/components/Starfield";
import { Section } from "@/components/Section";
import { input, outline, pill, portal, stages, type Person } from "@/lib/portal";

const roles = [
  { id: "candidate", label: "Candidate", description: "Manage your résumés, respond to invitations, and submit answers." },
  { id: "reviewer", label: "Reviewer", description: "Browse résumés, contact candidates, and review submissions." },
] as const;

export default function SignIn() {
  const router=useRouter();
  const [register,setRegister]=useState(false);
  const [role,setRole]=useState<Person["role"]>("candidate");
  const activeRole = roles[role === "candidate" ? 0 : 1];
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
  return <main className="mx-auto max-w-xl space-y-5 px-5 py-12 text-ink">
    <Starfield image={HERO_IMAGE} calm />
    <header><p className="text-sm text-accent">AIE1903</p><h1 className="text-4xl font-semibold">Recruitment</h1></header>
    <fieldset className="glass-bg grid grid-cols-2 gap-1 rounded-xl border border-ink/15 p-1" disabled={busy}>
      <legend className="sr-only">Account type</legend>
      {roles.map(option => (
        <label key={option.id} className="relative min-w-0">
          <input type="radio" name="sign-in-role" value={option.id} checked={role === option.id}
            onChange={() => {setRole(option.id);setError("");}} className="peer sr-only" />
          <span className="block cursor-pointer rounded-lg px-3 py-2.5 text-center text-sm font-semibold text-ink/75 transition hover:bg-ink/5 peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:cursor-wait">
            {option.label}
          </span>
        </label>
      ))}
    </fieldset>
    <Section title={register ? `Create a ${role} account` : `${activeRole.label} sign in`} collapsible={false}>
      <form key={role} onSubmit={submit} className="space-y-3">
        {!register && <p className="text-sm text-ink/75">{activeRole.description}</p>}
        {register && <input type="hidden" name="role" value={role} />}
        {register && <label className="block">Full name<input name="name" autoComplete="name" className={input} required /></label>}
        <label className="block">Email<input name="email" type="email" autoComplete="email" className={input} required /></label>
        <label className="block">Password<input name="password" type="password" autoComplete={register?"new-password":"current-password"} minLength={register?10:undefined} className={input} required /></label>
        {register && role==="reviewer" && <label className="block">Company code<input name="company" className={input} required /></label>}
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
    </Section>
  </main>;
}
