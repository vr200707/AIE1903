"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {avatarAssets, useCareerModel} from "./useCareerModel";

const ImportedAvatar = dynamic(() => import("./ImportedAvatar"), {
  loading: () => <span className="text-sm">Loading avatar…</span>,
});
const previewPose = {yaw: .22, pitch: .035, detail: false};

export default function AvatarPreview({contactId, name}: {contactId: string; name: string}) {
  const snapshot = useCareerModel(contactId, true);
  const url = snapshot?.model && avatarAssets[snapshot.model.candidate.avatarModelId];

  return (
    <Link
      href={`/career-model?contact=${encodeURIComponent(contactId)}`}
      aria-label={`Open 3D profile for ${name}`}
      className="group relative grid h-32 w-28 shrink-0 place-items-center overflow-hidden rounded-xl border border-ink/15 bg-linear-to-br from-[#4f6274] to-[#233b51] text-white transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {url
        ? <ImportedAvatar key={url} url={url} pose={previewPose}/>
        : <span className="px-2 text-center text-sm">{snapshot?.error ? "Open 3D profile" : "Loading avatar…"}</span>}
      <span aria-hidden="true" className="absolute right-1.5 top-1.5 z-10 rounded-md bg-ink/80 px-1.5 text-xs group-hover:bg-accent">↗</span>
    </Link>
  );
}
