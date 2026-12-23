/** The provider's own price for a run. One request per combination, shared by the settings bar and the Generate button. */
import { useEffect, useState } from "react";
import { studioApi } from "../api";
import type { PromptRef } from "../prompts/models";

export interface RunQuote { credits: number | null; exact?: boolean; estimate?: boolean; basis?: string; note?: string; warnings?: string[]; free?: { mode: string; available: boolean | null; remaining: number | null }; error?: string }
const kept = new Map<string, { at: number; run: Promise<RunQuote> }>();
const ask = (key: string) => {
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.run;
  const run = studioApi<RunQuote>("/api/studio-os/mcp-quote", { body: JSON.parse(key) })
    .catch((e: any): RunQuote => { kept.delete(key); return { credits: null, error: /signed in|sign-in|401/i.test(e?.message || "") ? "signin" : e?.message || "No price" }; });
  if (kept.size > 80) kept.clear();
  kept.set(key, { at: Date.now(), run });
  return run;
};

export function useRunQuote(serverId: string | undefined, kind: string, settings: Record<string, any> | undefined, references: PromptRef[] | undefined, on = true) {
  const s = settings || {};
  const key = serverId && on ? JSON.stringify({ server_id: serverId, kind, settings: { model: s.model, duration: s.duration, resolution: s.resolution, aspect: s.aspect, ...(s.free ? { free: true } : {}) }, references: (references || []).map((x) => ({ key: x.key, type: x.type, media_id: x.media_id, url: x.url })) }) : "";
  const [got, setGot] = useState<{ key: string; quote: RunQuote } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const t = setTimeout(() => { void ask(key).then((quote) => { if (alive) setGot({ key, quote }); }); }, 250); // several quick changes ask once
    return () => { alive = false; clearTimeout(t); };
  }, [key]);
  return { quote: got && got.key === key ? got.quote : null, loading: !!key && got?.key !== key };
}
