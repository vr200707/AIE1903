"use client";

import EmailBinding from "@/components/EmailBinding";
import {useWorkspaceAccount} from "@/components/PortalGate";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Section } from "@/components/Section";
import { input, outline, pill, portal } from "@/lib/portal";

import MatchingPreferences from "@/components/recruitment/MatchingPreferences";
import type { MatchingPreferences as Preferences } from "@/lib/recruitment-market";

type ProfileForm = { completed: boolean; introduction: string; prompts: string[] };
const endpoint = "/me/personal-profile";
const ratingsScale = [1, 2, 3, 4, 5];

export default function PersonalProfilePage() {
  const account=useWorkspaceAccount();
  const [preferences, setPreferences] = useState<Preferences>();
  const [preferencesError, setPreferencesError] = useState("");
  const [form, setForm] = useState<ProfileForm>();
  const [ratings, setRatings] = useState<Record<number, number>>({});
  const [introduction, setIntroduction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const count = Array.from(introduction).length;

  useEffect(() => {
    const controller = new AbortController();
    portal<Preferences>("/me/matching", "GET", undefined, controller.signal)
      .then(setPreferences).catch(error => {
        if (!controller.signal.aborted) setPreferencesError(error.message);
      });
    portal<ProfileForm>(endpoint, "GET", undefined, controller.signal).then(data => {
      setForm(data);
      setIntroduction(data.introduction);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load the questionnaire.");
    });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || busy || count > 100) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const data = form.completed
        ? await portal<ProfileForm>(endpoint + "/introduction", "PUT", { introduction })
        : await portal<ProfileForm>(endpoint, "POST", { introduction, ratings: form.prompts.map((_, index) => ratings[index]) });
      setForm(data);
      setIntroduction(data.introduction);
      setStatus(form.completed ? "Introduction saved." : "Questionnaire submitted.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto max-w-4xl space-y-5 px-5 py-8 text-ink sm:px-8">
    <header>
      <Link href="/recruitment" className="link-btn text-sm text-accent">← Back to recruitment</Link>
      <h1 className="mt-2 font-display text-4xl font-semibold sm:text-5xl">Beyond the CV</h1>
    </header>
    <EmailBinding profile email={account.email}/>
    <Section title="Job preferences" collapsible={false}>
      {preferences ? <MatchingPreferences initial={preferences}/>
        : preferencesError ? <p role="alert" className="text-rose-800">{preferencesError}</p>
          : <p role="status">Loading job preferences…</p>}
    </Section>
    {!form && !error && <p role="status">Loading your profile…</p>}
    {form && <Section title={form.completed ? "Your introduction" : "Everyday interests"} collapsible={false}>
      <form className="space-y-5" onSubmit={submit}>
        <p className="text-sm text-ink/75">
          {form.completed
            ? "Your introduction appears on the 3D profile shown to connected reviewers. You can edit it anytime."
            : "Rate how appealing each activity sounds in your free time. Connected reviewers can see a summary on your 3D profile. You can edit your introduction anytime after submitting."}
        </p>
        {!form.completed && <div className="space-y-1">
          <div className="flex justify-between gap-2 px-3 pb-2 text-xs font-medium text-ink/75">
            <span>1 · Not appealing</span><span>5 · Very appealing</span>
          </div>
          {form.prompts.map((prompt, index) => <fieldset className="rounded-xl border border-ink/10 bg-white/45 px-3 pb-2.5"
            key={prompt} disabled={busy}>
            <legend className="px-1 text-sm font-medium">{prompt}</legend>
            <div className="grid grid-cols-5 gap-2">
              {ratingsScale.map(score => <label key={score} className="relative">
                <input type="radio" required name={`activity-${index}`} value={score} checked={ratings[index] === score}
                  className="peer sr-only" onChange={() => setRatings(current => ({ ...current, [index]: score }))}/>
                <span className="grid min-h-9 cursor-pointer place-items-center rounded-md border border-ink/15 text-sm hover:bg-ink/5 peer-checked:border-ink peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-accent">{score}</span>
              </label>)}
            </div>
          </fieldset>)}
        </div>}
        <label className="block text-sm font-medium">
          Self-introduction (optional)
          <textarea className={input + " mt-1 min-h-20"} value={introduction} disabled={busy}
            placeholder="What would you like someone to know about you outside work?"
            aria-describedby="intro-length" onChange={event => setIntroduction(event.target.value)}/>
        </label>
        <p id="intro-length" className={`text-sm ${count > 100 ? "text-rose-800" : "text-ink/70"}`}>{count} / 100 characters</p>
        {status && <p role="status" className="text-sm text-accent">{status}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={pill} disabled={busy || count > 100}>
            {busy ? "Saving…" : form.completed ? "Save introduction" : "Submit questionnaire"}
          </button>
          {!form.completed && <Link className={outline} href="/recruitment">Do this later</Link>}
        </div>
      </form>
    </Section>}
    {error && <p className="text-sm text-rose-800" role="alert">{error}</p>}
  </main>;
}
