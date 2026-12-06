export type Person = {
  id: string; name: string; email: string; role: "candidate" | "reviewer";
  company?: string; phone?: string; school?: string; degree?: string; stage?: string;
};
export const stages = ["Studying", "Employed", "Seeking work", "Other"];
export const pill = "rounded-full bg-ink px-5 py-2 text-sm text-white hover:bg-ink/90 disabled:opacity-40";
export const outline = "rounded-full border border-ink/20 glass-bg px-4 py-2 text-sm hover:border-accent/50 disabled:opacity-40";
export const input = "w-full rounded-lg border border-ink/20 bg-white/80 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20";
export const card = "space-y-3 rounded-xl border border-ink/15 bg-white/40 p-4";

export async function portal<T>(path: string, method="GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch("/api/portal" + path, {
    method, cache: "no-store", headers: body===undefined||form ? undefined : {"Content-Type":"application/json"},
    body: body===undefined ? undefined : form ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(()=>null);
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Please check the entered information or try again.");
  return data;
}
