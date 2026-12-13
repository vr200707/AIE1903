"use client";

import { useState, type FormEvent } from "react";
import { input, pill, portal } from "@/lib/portal";
import { readLabels, workModes, type MatchingPreferences as Preferences } from "@/lib/recruitment-market";

export default function MatchingPreferences({initial, onSaved}: {
  initial: Preferences;
  onSaved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await portal("/me/matching", "PUT", {
        titles: readLabels(String(form.get("titles"))),
        skills: readLabels(String(form.get("skills"))),
        locations: readLabels(String(form.get("locations"))),
        work_modes: form.getAll("work_modes"),
      });
      setSaved(true);
      onSaved?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your preferences.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="space-y-4" onSubmit={submit} onChange={() => setSaved(false)}>
    <p className="text-sm text-ink/75">Add a target role or skill to start getting recommendations. Separate multiple entries with commas.</p>
    <fieldset disabled={busy} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">Target roles
          <input name="titles" className={input + " mt-1"} placeholder="Data scientist, Research scientist" defaultValue={initial.titles.join(", ")} maxLength={800}/>
        </label>
        <label className="block text-sm font-medium">Skills and research interests
          <input name="skills" className={input + " mt-1"} placeholder="Python, Machine learning" defaultValue={initial.skills.join(", ")} maxLength={800}/>
        </label>
        <label className="block text-sm font-medium">Preferred locations
          <input name="locations" className={input + " mt-1"} placeholder="Kuala Lumpur, Singapore" defaultValue={initial.locations.join(", ")} maxLength={800}/>
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-2 font-medium">Work arrangements</legend>
        {workModes.map(([value, label]) => <label key={value} className="flex items-center gap-2">
          <input name="work_modes" type="checkbox" value={value} defaultChecked={initial.work_modes.includes(value)}/>{label}
        </label>)}
      </fieldset>
    </fieldset>
    <div className="flex flex-wrap items-center gap-3">
      <button className={pill} disabled={busy}>{busy ? "Saving…" : "Save job preferences"}</button>
      {saved && <p role="status" className="text-sm text-accent">Preferences saved.</p>}
    </div>
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </form>;
}
