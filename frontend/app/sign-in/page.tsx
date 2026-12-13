"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alpine } from "@/components/recruitment/Alpine";
import SignInBear from "@/components/SignInBear";
import {CompanyFields,readPositions,type Position} from "@/components/company/CompanyFields";
import ReviewerPicker, {type ReviewerChoice} from "@/components/company/ReviewerPicker";
import { Section } from "@/components/Section";
import {RegistrationEmail} from "@/components/EmailBinding";
import ProfileFiles from "@/components/ProfileFiles";
import { input, outline, pill, portal, stages } from "@/lib/portal";
import { afterSignIn } from "@/lib/coordination";

const modes = [
  { id: "candidate", label: "Candidate", description: "Manage your résumés, respond to invitations, and submit answers." },
  { id: "reviewer", label: "Reviewer", description: "Browse résumés, contact candidates, and review submissions." },
  { id: "manager", label: "Seminar Manager", description: "Select participants, track their replies, and confirm seminar times." },
  { id: "company", label: "Register a company" },
] as const;
const localTestNames = { candidate: "Xiang Li", reviewer: "Steven", manager: "zhaoyue" };
const localTestEnabled = process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_LOCAL_TEST_LOGIN === "1";

export default function SignIn() {
  const router=useRouter();
  const [positions,setPositions]=useState<Position[]>([{title:"",description:""}]);
  const [managers,setManagers]=useState<ReviewerChoice[]>([]);
  const [register,setRegister]=useState(false);
  const [mode,setMode]=useState<(typeof modes)[number]["id"]>("candidate");
  const [registeredCompany,setRegisteredCompany]=useState<{name:string;code:string}>();
  const activeRole=modes.find(option=>option.id===mode)!;
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(mode==="company")return;
    const form=new FormData(event.currentTarget);
    await signIn(mode, register?"/register":"/login",
      register ? form : {role:mode, email: form.get("email"), password: form.get("password")});
  }
  async function signIn(role: keyof typeof localTestNames, path: string, body?: unknown) {
    setBusy(true);setError("");
    try {
      await portal(path, "POST", body);
      router.replace(role === "candidate" && path === "/register"
        ? "/personal-profile"
        : afterSignIn(role, new URLSearchParams(window.location.search).get("next")));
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

  return <main className="peak-login relative text-ink lg:grid lg:grid-cols-2">


    {/* 左侧：北极熊展示区。桌面端整屏 sticky 占满左半幅，移动端折叠为顶部横幅 */}
    <section className="relative flex h-44 items-center justify-center overflow-hidden border-b border-ink/10 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r lg:border-ink/10">
      <Alpine/>
      {/* 冰川蓝纵深渐变，与右侧表单区拉开层次 */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: "linear-gradient(165deg, rgba(40,101,127,0.10) 0%, rgba(107,163,191,0.14) 45%, rgba(31,88,113,0.20) 100%)",
      }} />
      {/* 冰面反光光斑 */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: "radial-gradient(40% 34% at 26% 20%, rgba(255,255,255,0.40) 0%, transparent 70%), radial-gradient(30% 26% at 82% 78%, rgba(255,255,255,0.22) 0%, transparent 70%)",
      }} />
      <div className="relative flex h-full w-full max-w-md flex-col items-center justify-center gap-2 px-6 lg:gap-7">
        <p className="text-sm font-semibold uppercase tracking-[0.32em] text-accent">AIE1903</p>
        <SignInBear className="h-32 w-auto drop-shadow-2xl lg:h-[min(50vh,28rem)] lg:w-auto" />
        <div className="hidden text-center lg:block">
          <h2 className="font-display text-2xl font-medium tracking-tight text-ink">Find your next opportunity</h2>
          <p className="mt-2 text-sm leading-6 text-ink/70">Explore matches, plan interviews and follow each application.</p>
        </div>
      </div>
    </section>

    {/* 右侧：登录 / 注册表单，垂直居中 */}
    <section className="relative flex min-h-screen items-center justify-center px-5 py-10 sm:px-8">
     <div className="w-full max-w-xl space-y-5">
    <header><p className="text-sm text-accent">AIE1903</p><h1 className="text-4xl font-semibold">Recruitment</h1></header>
    <fieldset className="glass-bg grid grid-cols-2 gap-1 rounded-xl border border-ink/15 p-1 sm:grid-cols-4" disabled={busy}>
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
    <Section title={register ? `Create a ${activeRole.label} account` : `${activeRole.label} sign in`} collapsible={false}>
      <form key={mode} onSubmit={submit} className="space-y-3">
        {!register && "description" in activeRole && <p className="text-sm text-ink/75">{activeRole.description}</p>}
        {register && <input type="hidden" name="role" value={mode} />}
        {register && <label className="block">Full name<input name="name" autoComplete="name" className={input} required /></label>}
        {register?<RegistrationEmail/>:<label className="block">Email<input name="email" type="email" autoComplete="email" className={input} required /></label>}
        <label className="block">Password<input name="password" type="password" autoComplete={register?"new-password":"current-password"} minLength={register?10:undefined} className={input} required /></label>
        {register && mode==="reviewer" && <>
          <label className="block">Company code (optional)<input name="company" className={input} /></label>
        </>}
        {register && mode==="candidate" && <>
          {([["Phone number","phone"],["School","school"],["Highest qualification","degree"]] as const).map(([label,name])=><label key={name} className="block">{label}<input name={name} className={input} required /></label>)}
          <label className="block">Current stage<select className={input} name="stage">{stages.map(s=><option key={s}>{s}</option>)}</select></label>
          <ProfileFiles label="First résumé (PDF or ordered PNG/JPG pages)" name="cv" required/>
        </>}
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={pill} disabled={busy}>{busy?"Please wait…":register?"Create account":"Sign in"}</button>
          {localTestEnabled && !register && <button className={outline} type="button" disabled={busy}
            onClick={() => void signIn(mode, `/local-test-login?role=${mode}`)}>Test sign-in as {localTestNames[mode]}</button>}
          <button className={outline} type="button" disabled={busy} onClick={()=>{setRegister(!register);setError("");}}>{register?"Back to sign in":"Create an account"}</button>
        </div>
      </form>
    </Section>}
     </div>
    </section>
  </main>;
}
