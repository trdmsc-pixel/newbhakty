/**
 * The Workspace Bin: deleting a result moves it to the prompt's results_bin instead of dropping it,
 * and the prompt's status follows what is actually left. Pure — the caller saves the returned change.
 *
 *  - Results left → the prompt stays as it was (Generated / Approved); the run's previews lose the binned file.
 *  - No results left → back to "no generation": status Ready, the finished run's record cleared
 *    (a run still in progress is kept).
 *  - Restore → the result goes back in its place; a prompt with no results becomes Generated again.
 *  - Emptying the bin deletes the files for good (server side) and clears results_bin.
 */
export interface BinResult { url: string; at?: string; kind?: string; ref?: boolean; [k: string]: unknown }
export interface Binned extends BinResult { binned_at: string; from_index: number }
export type BinIdentity = Pick<Binned, "url" | "binned_at">;
export interface BinPrompt {
  status: string;
  results?: BinResult[] | null;
  results_bin?: Binned[] | null;
  generation?: { status: string; previews?: string[] | null; [k: string]: unknown } | null;
}
export type BinChange = { results: BinResult[]; results_bin: Binned[]; status?: string; generation?: BinPrompt["generation"] };

const LIVE = /^(submitting|queued|processing|finalizing)$/;

/** Move results[index] (matched by url too, so a stale index never bins the wrong file) to the bin. */
export function binResult(p: BinPrompt, index: number, url: string, now = new Date().toISOString()): BinChange | null {
  const results = p.results || [];
  const at = results[index]?.url === url ? index : results.findIndex((r) => r.url === url);
  if (at < 0) return null;
  const left = results.filter((_, i) => i !== at);
  const { binned_at: _b, from_index: _f, ...item } = results[at] as Binned;
  const change: BinChange = { results: left, results_bin: [...(p.results_bin || []), { ...item, binned_at: now, from_index: at }] };
  const g = p.generation;
  if (!left.length) {
    change.status = g && LIVE.test(g.status) ? p.status : "ready";
    if (g && !LIVE.test(g.status)) change.generation = null;
    else if (g) change.generation = { ...g, previews: (g.previews || []).filter((u) => u !== url) };
  } else if (g?.previews?.includes(url)) change.generation = { ...g, previews: g.previews.filter((u) => u !== url) };
  return change;
}

/** Put a binned result back where it was (or at the end), and mark the prompt Generated if it had none. */
export function restoreResult(p: BinPrompt, binIndex: number): BinChange | null {
  const bin = p.results_bin || [];
  const b = bin[binIndex];
  if (!b) return null;
  const { binned_at: _b, from_index, ...item } = b;
  const results = [...(p.results || [])];
  if (results.some((r) => r.url === item.url)) return { results, results_bin: bin.filter((_, i) => i !== binIndex) };
  results.splice(Math.min(Math.max(0, from_index ?? results.length), results.length), 0, item);
  const change: BinChange = { results, results_bin: bin.filter((_, i) => i !== binIndex) };
  if (!(p.results || []).length && (p.status === "ready" || p.status === "draft")) change.status = "generated";
  return change;
}

/** A toast or open Bin card may be stale. Restore by identity, never by its old array position. */
export function restoreBinnedResult(p: BinPrompt, identity: BinIdentity): BinChange | null {
  const index = (p.results_bin || []).findIndex((b) => b.url === identity.url && b.binned_at === identity.binned_at);
  return index < 0 ? null : restoreResult(p, index);
}

/**
 * Immediate Undo can reinstate the original run and approval if no write has
 * happened since removal. After any newer edit fall back to restoring only the file.
 */
export function undoBinnedResult(p: BinPrompt, identity: BinIdentity, previous: BinPrompt, unchanged: boolean): BinChange | null {
  const change = restoreBinnedResult(p, identity);
  if (!change || !unchanged) return change;
  return { ...change, results: previous.results || [], status: previous.status, generation: previous.generation ?? null };
}

/** What the bin looks like for a project: newest first, each with where it came from. */
export function binItems<P extends BinPrompt & { id: string }>(prompts: P[]): { prompt: P; item: Binned; binIndex: number }[] {
  return prompts.flatMap((prompt) => (prompt.results_bin || []).map((item, binIndex) => ({ prompt, item, binIndex })))
    .sort((a, b) => (b.item.binned_at || "").localeCompare(a.item.binned_at || ""));
}

/** Our own storage file behind a public URL, if it is one: { bucket, path }. */
export function storageObject(url: string, supabaseUrl: string): { bucket: string; path: string } | null {
  const base = supabaseUrl.replace(/\/+$/, "") + "/storage/v1/object/public/";
  if (!url.startsWith(base)) return null;
  const rest = decodeURIComponent(url.slice(base.length).split("?")[0]);
  const i = rest.indexOf("/");
  return i > 0 ? { bucket: rest.slice(0, i), path: rest.slice(i + 1) } : null;
}
