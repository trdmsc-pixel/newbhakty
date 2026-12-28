/** What a fix may change besides the words: the run settings and the attached references. Pure, shared by the server and the panel. */
import type { PromptRef } from "./models.js";

export interface FixSettings { model?: string; mcp?: string; aspect?: string; duration?: string; resolution?: string; free?: boolean }
export interface RefChange { action: "remove" | "swap" | "add"; key: string; type: PromptRef["type"]; from?: { url?: string | null; label?: string | null }; to?: { url: string; label?: string | null; file?: string }; why?: string }
export interface FixExtras { settings?: { to: FixSettings; from: FixSettings; tool?: string; names: { model?: string; from_model?: string; engine?: string } }; references?: RefChange[] }
type Row = { settings?: any; references?: any; tool?: string | null };

const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
const refsOf = (row: Row): PromptRef[] => (Array.isArray(row.references) ? row.references : []);

/** True when what the suggestion wants to change is no longer what the AI saw. */
export function extrasMoved(row: Row, x: FixExtras): boolean {
  const now = refsOf(row), s = row.settings || {};
  if (x.settings && Object.entries(x.settings.from).some(([k, v]) => !same(s[k], v))) return true;
  return (x.references || []).some((c) => { const r = now.find((o) => o.key === c.key); return c.action === "add" ? !!r : !r || !same(r.url, c.from?.url); });
}

/** The row's new settings and references. A reference that moved meanwhile is left alone. */
export function applyExtras(row: Row, x: FixExtras): { settings?: any; tool?: string; references?: PromptRef[] } {
  const out: { settings?: any; tool?: string; references?: PromptRef[] } = {};
  if (x.settings) { out.settings = { ...(row.settings || {}), ...x.settings.to }; if (x.settings.tool) out.tool = x.settings.tool; }
  if (x.references?.length) {
    let refs = refsOf(row);
    for (const c of x.references) {
      const old = refs.find((r) => r.key === c.key);
      if (c.action === "add") { if (!old && c.to) refs = [...refs, { key: c.key, type: c.type, url: c.to.url, ...(c.to.label ? { label: c.to.label } : {}), source: "studio", ...(c.type === "image" ? { role: "image_references" as const } : {}) }]; }
      else if (!old || !same(old.url, c.from?.url)) continue;
      else if (c.action === "remove") refs = refs.filter((r) => r.key !== c.key);
      // The key and its role stay, so every mention in the prompt still points at the right picture.
      else if (c.to) refs = refs.map((r) => (r.key === c.key ? { key: r.key, type: r.type, ...(r.role ? { role: r.role } : {}), url: c.to!.url, ...(c.to!.label ? { label: c.to!.label } : {}), source: "studio" } : r));
    }
    out.references = refs;
  }
  return out;
}
