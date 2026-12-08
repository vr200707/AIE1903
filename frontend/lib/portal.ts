export type Person = {
  id: string; name: string; email: string; role: "candidate" | "reviewer" | "manager";
  company?: string; phone?: string; school?: string; degree?: string; stage?: string;
};
export const stages = ["Studying", "Employed", "Seeking work", "Other"];
export const pill = "rounded-full bg-ink px-5 py-2 text-sm text-white hover:bg-ink/90 disabled:opacity-40";
export const outline = "rounded-full border border-ink/20 glass-bg px-4 py-2 text-sm hover:border-accent/50 disabled:opacity-40";
export const input = "w-full rounded-lg border border-ink/20 bg-white/80 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20";
export const card = "space-y-3 rounded-xl border border-ink/15 bg-white/40 p-4 transition-all duration-300 hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_14px_30px_-18px_rgba(22,50,74,0.35)]";

export async function portal<T>(path: string, method="GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch("/api/portal" + path, {
    method, signal, cache: "no-store", headers: body===undefined||form ? undefined : {"Content-Type":"application/json"},
    body: body===undefined ? undefined : form ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(()=>null);
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : response.status>=500
    ? "The service could not complete this request. Please try again."
    : response.status===422 ? "One or more fields are invalid. Check the date, time and required fields." : "The request could not be completed.");
  return data;
}
