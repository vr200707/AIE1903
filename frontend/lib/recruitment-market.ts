export const workModes = [
  ["onsite", "On-site"],
  ["hybrid", "Hybrid"],
  ["remote", "Remote"],
] as const;

export type WorkMode = typeof workModes[number][0];

export type MatchingPreferences = {
  titles: string[];
  skills: string[];
  locations: string[];
  work_modes: WorkMode[];
};

export function readLabels(value: string) {
  return [...new Set(value.split(/[,，\n]/).map(label => label.trim()).filter(Boolean))];
}
