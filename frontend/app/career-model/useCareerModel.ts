import {useEffect, useState} from "react";
import {portal} from "@/lib/portal";
import type {ResumeSection} from "./models";
import type {PersonalProfile} from "./PersonalProfilePanel";

export const avatarAssets = {
  intro3d: "/career-model/yucheng-intro3d.glb",
  male2: "/career-model/male2.glb",
  female: "/career-model/female.glb",
};

type CareerModel = {
  candidate: {id: string; name: string; avatarModelId: keyof typeof avatarAssets};
  personalProfile?: PersonalProfile | null;
  resume?: {
    id: string;
    analysisStatus: string;
    subtitle: string | null;
    displayCards: ResumeSection[];
    sourcePDF: string;
    isSample: boolean;
  };
};

export function useCareerModel(contactId?: string, preview = false) {
  const [snapshot, setSnapshot] = useState<{contactId: string; model?: CareerModel; error?: string}>();
  useEffect(() => {
    if (!contactId) return;
    let active = true;
    const query = preview ? "?preview=true" : "";
    portal<CareerModel>(`/contacts/${encodeURIComponent(contactId)}/career-model${query}`)
      .then(model => { if (active) setSnapshot({contactId, model}); })
      .catch(() => { if (active) setSnapshot({contactId, error: "Could not load the 3D profile."}); });
    return () => { active = false; };
  }, [contactId, preview]);

  return snapshot?.contactId === contactId ? snapshot : undefined;
}
