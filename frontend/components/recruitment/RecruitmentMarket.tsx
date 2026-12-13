"use client";

import {pollVisible} from "@/lib/visible-poll";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alpine, Dossier } from "./Alpine";
import {Crosshair, MapPin, Settings2} from "lucide-react";
import { card, input, outline, pill, portal } from "@/lib/portal";
import { workModes, type MatchingPreferences as Preferences, type WorkMode } from "@/lib/recruitment-market";
import PositionPicker from "./PositionPicker";
import MatchingPreferences from "./MatchingPreferences";

type Match = {
  reasons: string[];
  unconfirmed_skills: string[];
  status?: string | null;
  contact_id?: string | null;
};
type Position = {
  position_id: string;
  company_name: string;
  title: string;
  description: string;
  location?: string;
  work_mode?: WorkMode;
};
type Candidate = Match & {package_id: string; name: string};
type CandidateMarket = {preferences: Preferences; recommendations: (Position & Match)[]};
type ReviewerMarket = {positions: (Position & {recommendations: Candidate[]})[]};
type Resume = {id: string; filename: string};

function MatchDetails({match}: {match: Match}) {
  return <div className="space-y-2">
    <ul aria-label="Reasons for recommendation" className="flex flex-wrap gap-2">
      {match.reasons.map(reason => <li key={reason} className="rounded-full bg-accent/10 px-2.5 py-1 text-xs text-ink">{reason}</li>)}
    </ul>
    {!!match.unconfirmed_skills.length && <p className="text-sm text-ink/75">Skills to confirm · {match.unconfirmed_skills.join(", ")}</p>}
  </div>;
}

function RequestStatus({match, reviewer}: {match: Match; reviewer: boolean}) {
  const label = match.status === "pending" ? "Awaiting response" : match.status === "accepted" ? "In progress" : "Declined";
  return match.contact_id
    ? <Link className={outline + " inline-flex"} href={`/recruitment?contact=${encodeURIComponent(match.contact_id)}`}>View progress</Link>
    : <span className="text-sm text-ink/75">{reviewer && match.status !== "declined" ? `${label} · handled by another reviewer` : label}</span>;
}

export default function RecruitmentMarket({reviewer, resumes, onRequest}: {
  reviewer: boolean;
  resumes: Resume[];
  onRequest: () => Promise<void>;
}) {
  const [focus,setFocus]=useState("");
  const [market, setMarket] = useState<CandidateMarket | ReviewerMarket>();
  const [revision, setRevision] = useState(0);
  const [selectedPosition, setSelectedPosition] = useState("");
  const [selectedResume, setSelectedResume] = useState("");
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState<{key: string; message: string}>();
  const [loadError, setLoadError] = useState("");
  const [submitted, setSubmitted] = useState<{key: string; id: string | null; status: string; created: boolean}>();

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const result = await portal<CandidateMarket | ReviewerMarket>("/market", "GET", undefined, controller.signal);
        if (!controller.signal.aborted) {
          setMarket(result);
          setLoadError("");
        }
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(reason instanceof Error ? reason.message : "Could not load recommendations.");
      } finally {
        loading = false;
      }
    }
    const stop = pollVisible(load,8000);
    return () => {
      controller.abort();
      stop();
    };
  }, [reviewer, revision]);

  const positions = market && "positions" in market ? market.positions : undefined;
  const selectedJob = positions?.find(item => item.position_id === selectedPosition) ?? positions?.[0];
  const resume = resumes.find(item => item.id === selectedResume) ?? resumes[0];
  const reload = () => setRevision(value => value + 1);

  async function start(position: Position, packageId: string, key: string) {
    setBusy(key);
    setFailure(undefined);
    try {
      const result = await portal<{id: string | null; status: string; created: boolean}>(
        `/market/positions/${encodeURIComponent(position.position_id)}/${reviewer ? "invite" : "apply"}`,
        "POST", {package_id: packageId});
      setSubmitted({key, ...result});
      reload();
      void onRequest().catch(() => {});
    } catch (reason) {
      setFailure({key, message: reason instanceof Error ? reason.message : "Could not submit the request."});
    } finally {
      setBusy("");
    }
  }

  function requestAction(position: Position, match: Match & {package_id?: string}) {
    const packageId = match.package_id ?? resume?.id;
    const key = `${position.position_id}:${packageId}`;
    const result = submitted?.key === key ? submitted : undefined;
    if (match.status || result) {
      const current = match.status ? match : {...match, status: result?.status, contact_id: result?.id};
      return <>
        {result?.created && current.status === "pending" && <span role="status" className="text-sm font-medium text-accent">
          {reviewer ? "Invitation sent" : "Application submitted"}
        </span>}
        <RequestStatus match={current} reviewer={reviewer}/>
      </>;
    }
    return <>
      <button type="button" className={pill} disabled={!packageId || !!busy}
        onClick={() => packageId && void start(position, packageId, key)}>
        {busy === key ? "Sending…" : reviewer ? "Invite to this position" : "Apply"}
      </button>
      {failure?.key === key && <span role="alert" className="max-w-64 text-sm text-rose-800">{failure.message}</span>}
    </>;
  }

  const deck = selectedJob?.recommendations ?? (market && "recommendations" in market ? market.recommendations : []);
  const keyFor=(entry:Candidate|Position)=>"name" in entry?entry.package_id:entry.position_id;
  const index=Math.max(0,deck.findIndex(entry=>keyFor(entry)===focus));
  const item=deck[index];
  const move=(step:number)=>setFocus(keyFor(deck[(index+step+deck.length)%deck.length]));
  const position=item&&"title" in item?item:selectedJob;
  const featured=item&&position&&<section className="peak-stage">
    <Alpine/>
    <div className="peak-copy">
      <div className="peak-label"><Crosshair size={16}/>{reviewer?"Candidate match":"Job match"}</div>
      <h2 aria-live="polite">{"name" in item?item.name:item.title}</h2>
      <p className="peak-sub">{"name" in item?position.title:item.company_name}</p>
      {position.location&&<p className="flex items-center gap-1 text-sm"><MapPin size={14}/>{position.location}</p>}
      <MatchDetails match={item}/>
      <div className="flex flex-wrap gap-2 items-center">
        {requestAction(position, item)}
        {"name" in item?<Link className={outline} href={'/profiles/'+item.package_id}>View profile</Link>:
          <a className={outline} href={'#role-'+item.position_id}>Job details</a>}
      </div>
    </div>
    <Dossier id={"name" in item?item.package_id:undefined} name={"name" in item?item.name:item.title}
      subtitle={position.company_name} counter={(index+1)+" / "+deck.length}
      previous={deck.length>1?()=>move(-1):undefined} next={deck.length>1?()=>move(1):undefined}/>
  </section>;
  return <div className="market-board">
    <div className="space-y-5">
      {loadError && <p role="alert" className="text-sm text-rose-800">{loadError} <button className={outline} onClick={reload}>Retry</button></p>}
      {!market && !loadError && <p role="status">Loading recommendations…</p>}

      {market && "preferences" in market && <>
        <details className="rounded-xl border border-ink/15 bg-white/45 p-4" open={!market.preferences.titles.length && !market.preferences.skills.length || undefined}>
          <summary className="cursor-pointer font-semibold">Job preferences</summary>
          <div className="mt-4"><MatchingPreferences initial={market.preferences} onSaved={reload}/></div>
        </details>
        {market.recommendations.length > 0 && <div>
          {resumes.length > 1 && <label className="block max-w-md text-sm font-medium">Résumé to use for applications
            <select value={resume?.id} onChange={event => setSelectedResume(event.target.value)} className={input + " mt-1"}>
              {resumes.map(item => <option key={item.id} value={item.id}>{item.filename}</option>)}
            </select>
          </label>}
          {!resume && <p className="text-sm text-ink/75">Add a résumé in My résumés to apply.</p>}
        </div>}
        {!market.recommendations.length && <p className="text-sm text-ink/75">
          {market.preferences.titles.length || market.preferences.skills.length
            ? "No current positions match your preferences." : "Add target roles or skills to see matching jobs here."}
        </p>}
        {featured}
        <h2 className="peak-heading">Recommended jobs</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {market.recommendations.map(position => <article id={"role-"+position.position_id} key={position.position_id} className={card}>
            <header>
              <h3 className="text-lg font-semibold">{position.title}</h3>
              <p className="text-sm text-ink/75">{[position.company_name, position.location,
                workModes.find(([mode]) => mode === position.work_mode)?.[1]].filter(Boolean).join(" · ")}</p>
            </header>
            <p className="whitespace-pre-wrap break-words text-sm">{position.description}</p>
            <MatchDetails match={position}/>
            {requestAction(position, position)}
          </article>)}
        </div>
      </>}
      {positions && (selectedJob ? <>
          <div className="peak-tools">
            <PositionPicker jobs={positions} selected={selectedJob} onSelect={id=>{
              setSelectedPosition(id);
              setFocus("");
            }}/>
            <Link className={outline+" inline-flex items-center gap-2"} href="/company-settings"><Settings2 size={16}/>Company settings</Link>
          </div>
          {!selectedJob.recommendations.length && <p className="text-sm text-ink/75">No candidate profiles match this position yet.</p>}
          {featured}
          <h2 className="peak-heading">Recommended candidates <span>{deck.length}</span></h2>
          <div className="peak-list">
            {selectedJob.recommendations.map(candidate => <article key={candidate.package_id} data-focus={candidate===item}>
              <button className="peak-name" onClick={()=>{setFocus(candidate.package_id);document.querySelector(".peak-stage")?.scrollIntoView({block:"center"})}}>
                <span>{candidate.name.split(" ").map(x=>x[0]).slice(0,2).join("")}</span>{candidate.name}</button>
              <MatchDetails match={candidate}/>
              <div className="flex flex-wrap items-center gap-2">
                <Link className={outline} href={`/profiles/${encodeURIComponent(candidate.package_id)}`}>View profile</Link>
                {requestAction(selectedJob, candidate)}
              </div>
            </article>)}
          </div>
        </> : <p>No hiring positions available. <Link className="link-btn text-accent" href="/company-settings">Open company settings</Link></p>)}
    </div>
  </div>;
}
