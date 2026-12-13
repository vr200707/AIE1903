"use client";

import {useEffect, useId, useRef, useState, type FormEvent} from "react";
import type {Company} from "@/components/company/CompanyFields";
import {input, outline, pill, portal} from "@/lib/portal";

export default function ContactInvitationDialog({packageId, name, primaryCompany, reinvite, onClose, onSent}: {
  packageId: string;
  name: string;
  primaryCompany?: string;
  reinvite?: boolean;
  onClose: () => void;
  onSent: (status: string, contact?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [companies, setCompanies] = useState<Company[]>();
  const [companyCode, setCompanyCode] = useState("");
  const [companyDescription, setCompanyDescription] = useState("");
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const company = companies?.find(entry => entry.code === companyCode);
  const positions = company?.positions.flatMap((position, index) =>
    selected[index] === undefined ? [] : [{index, title: position.title, description: selected[index].trim()}]) ?? [];

  useEffect(() => {
    const node = dialog.current;
    const controller = new AbortController();
    node?.showModal();
    portal<Company[]>("/companies/workspace", "GET", undefined, controller.signal).then(entries => {
      if (controller.signal.aborted) return;
      const hiring = entries.filter(entry => entry.positions.length);
      const initial = hiring.find(entry => entry.code === primaryCompany) ?? hiring[0];
      setCompanies(hiring);
      setCompanyCode(initial?.code ?? "");
      setCompanyDescription(initial?.description ?? "");
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => {
      controller.abort();
      node?.close();
    };
  }, [primaryCompany]);

  function togglePosition(index: number, checked: boolean, description: string) {
    setSelected(current => {
      const next = {...current};
      if (checked && !reinvite) return {[index]: description};
      if (checked) next[index] = description;
      else delete next[index];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !positions.length || busy) return;
    if (reinvite && (positions.some(position => !position.description) || !companyDescription.trim())) return;
    setBusy(true);
    setError("");
    try {
      if (!reinvite) {
        const positionId = company.positions[positions[0].index].id;
        if (!positionId) throw Error("This position is unavailable. Reopen the invitation.");
        const result = await portal<{id: string | null; status: string}>(
          `/market/positions/${encodeURIComponent(positionId)}/invite`, "POST", {package_id: packageId});
        if (!result.id) throw Error("This candidate already has a request for this position with another reviewer.");
        onSent(result.status, result.id);
        return;
      }
      const path = `/packages/${encodeURIComponent(packageId)}/invite?reinvite=true`;
      const {status} = await portal<{status: string}>(path, "POST", {
        company_code: company.code, company_description: companyDescription.trim(), positions,
      });
      onSent(status);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not send the invitation.");
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-ink/15 bg-[#f3f8fc] p-5 text-ink backdrop:bg-ink/45 sm:p-6">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 id={titleId} className="text-lg font-semibold">Invite {name}{reinvite && " again"}</h2>
      <button type="button" className={outline} disabled={busy} onClick={onClose}>Close</button>
    </div>
    {error && <p role="alert" className="mb-3 text-sm text-rose-800">{error}</p>}
    {!companies && !error && <p role="status">Loading hiring positions…</p>}
    {companies?.length === 0 && <p>Add or join a company with hiring positions before sending an invitation.</p>}
    {company && <form className="space-y-4" onSubmit={submit}>
      {companies && companies.length > 1 ? <label className="block">Company
        <select className={input} value={companyCode} disabled={busy} onChange={event => {
          const code = event.target.value;
          setCompanyCode(code);
          setCompanyDescription(companies.find(entry => entry.code === code)?.description ?? "");
          setSelected({});
        }}>{companies.map(entry => <option key={entry.code} value={entry.code}>{entry.name}</option>)}</select>
      </label> : <p className="font-medium">{company.name}</p>}
      <fieldset disabled={busy} className="space-y-2">
        <legend className="mb-2 font-medium">{reinvite ? "Select one or more hiring positions" : "Select a hiring position"}</legend>
        {company.positions.map((position, index) => <div key={index} className="space-y-2 rounded-xl border border-ink/15 p-3">
          <label className="flex items-start gap-2">
            <input type={reinvite ? "checkbox" : "radio"} name={reinvite ? undefined : "position"} className="mt-1" checked={selected[index] !== undefined}
              onChange={event => togglePosition(index, event.target.checked, position.description)}/>
            {position.title}
          </label>
          {reinvite && selected[index] !== undefined && <label className="block text-sm">Requirements for {position.title}
            <textarea className={input + " mt-1"} required maxLength={4000} rows={3} value={selected[index]}
              onChange={event => setSelected(current => ({...current, [index]: event.target.value}))}/>
          </label>}
        </div>)}
      </fieldset>
      {reinvite && <label className="block">Company description
        <textarea className={input + " mt-1"} required maxLength={4000} rows={3} disabled={busy} value={companyDescription}
          onChange={event => setCompanyDescription(event.target.value)}/>
      </label>}
      <p className="break-all text-sm text-ink/75">Company website · {company.website}</p>
      <button className={pill} disabled={busy || !positions.length || (reinvite && (!companyDescription.trim() || positions.some(position => !position.description)))}>
        {busy ? "Sending…" : "Send invitation"}
      </button>
    </form>}
  </dialog>;
}
