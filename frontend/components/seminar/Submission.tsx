"use client";
import { useState } from "react";
import { seminarRequest, uploadSeminarVideo, timecode, type Seminar, type View } from "@/lib/seminar";

const button="rounded-full bg-ink px-5 py-2 text-sm text-white transition hover:bg-ink/90 disabled:opacity-40";

export default function Submission({ invitation, refresh }: { invitation: {id: string;videos?:Seminar["videos"]}; refresh: () => Promise<void> }) {
  const [files,setFiles]=useState<Partial<Record<View,File>>>({});
  const [videos,setVideos]=useState<Seminar["videos"]>(invitation.videos??{});
  const [omitScreen,setOmitScreen]=useState(false);
  const [progress,setProgress]=useState("");
  const [error,setError]=useState("");
  const locked=Boolean(progress);
  async function submitRecordings() {
    if (locked || (!files.speaker && !videos.speaker)) return;
    setError(""); setProgress("Submitting recordings…");
    try {
      for (const view of ["speaker","screen"] as const) {
        const file=files[view];
        if (!file) continue;
        const uploaded=await uploadSeminarVideo(invitation.id,view,file,n=>setProgress(`Uploading ${view} · ${n}%`));
        setVideos(uploaded.videos);
        setFiles(previous=>({...previous,[view]:undefined}));
      }
      await seminarRequest(`/${invitation.id}/videos/submit`, "POST", {include_screen: !omitScreen && Boolean(files.screen || videos.screen)});
      await refresh();
    } catch (e) { setError(String(e)); } finally { setProgress(""); }
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {progress && <p role="status">{progress}</p>}
      <section className="rounded-2xl border border-ink/15 glass-bg p-5">
        <h2 className="font-semibold">Add presentation recordings</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">{(["speaker","screen"] as const).map(view=>{
          const video=view==="screen"&&omitScreen?undefined:videos[view];
          const pending=files[view];
          return <div key={view} className="flex flex-col gap-3 rounded-xl border border-dashed border-ink/25 bg-white/55 p-5">
            <div>
              <p className="font-medium">{view==="speaker"?"Speaker recording · Required":"Shared-screen recording · Optional"}</p>
              <p className="mt-1 text-xs text-ink/60">{view==="speaker"?"Camera view showing the presenter":"Optional slide or screen-share view"}</p>
            </div>
            {pending ? <div className="rounded-lg border border-accent/30 px-3 py-2.5 text-sm">{pending.name} · Ready to submit</div> : video ? (
              <div className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/[0.08] px-3 py-2.5 text-sm">
                <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-xs text-white">✓</span>
                <span className="min-w-0 flex-1 truncate font-medium">{video.display_name}</span>
                <span className="shrink-0 text-xs text-ink/60">{timecode(video.duration_ms)}</span>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-ink/20 bg-ink/[0.03] px-3 py-2.5 text-sm text-ink/50">No file selected — click the button below to choose one</div>
            )}
            <label aria-disabled={locked} className={`inline-flex w-fit cursor-pointer items-center gap-2 rounded-full bg-ink px-6 py-2.5 text-sm font-medium text-white transition hover:bg-ink/90 ${locked?"pointer-events-none opacity-40":""}`}>
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M8 11V2m0 0L4.5 5.5M8 2l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M2 11.5V13a1.5 1.5 0 001.5 1.5h9A1.5 1.5 0 0014 13v-1.5" strokeLinecap="round" />
              </svg>
              {pending || video ? "Replace video" : "Choose video file"}
              <input aria-label={`Upload ${view} recording`} type="file" accept=".mp4,.m4v,.mov,.webm,.mkv" disabled={locked} className="hidden"
                onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file){setFiles(previous=>({...previous,[view]:file}));if(view==="screen")setOmitScreen(false);}}} />
            </label>
            {(pending || (view==="screen"&&video)) && <button className="w-fit text-sm underline" disabled={locked} onClick={()=>{setFiles(previous=>{const next={...previous};delete next[view];return next;});if(view==="screen")setOmitScreen(true);}}>Remove {view==="screen"?"screen recording":"selected file"}</button>}
          </div>;
        })}</div>
        <p className="mt-3 text-xs text-ink/60">Speaker recording is required. Shared-screen recording is optional. Files are uploaded only when you submit. MP4 with H.264/AAC is recommended for browser playback.</p>
        <button className={`${button} mt-4 disabled:cursor-not-allowed`} disabled={locked||(!files.speaker&&!videos.speaker)} onClick={submitRecordings}>Submit recordings</button>
      </section>
  </>;
}
