/**
 * Prompt revisions in the Workspace:
 *  - FixWithClaude (right panel): flag a prompt that gives unwanted results, add your notes, hand it to Claude.
 *    Claude reads it through the Studio OS connector (get_prompt_context) and pushes the fix back (revise_prompt).
 *  - RevisionBadge: "Rev 3 · Claude" on the card, in Claude's colour when Claude made the latest change.
 *  - VersionBar: every version of the prompt in a dropdown, view / use any of them, and compare neighbours word by word.
 */
import { ThemedSelect } from "./ThemedSelect";
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, Bot, Check, ChevronLeft, ChevronRight, Clock3, Copy, ExternalLink, History, RotateCcw, Wand2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { EASE } from "../motion";

/** What a connected AI suggests for a fix request in approval mode — nothing changes until the studio approves. */
export interface FixProposal { summary: string; changes?: string[]; prompt: string; negative?: string | null; beat?: { id?: string; text?: string } | null; by: string; at: string }
export interface RevisionRequest {
  status: "open" | "proposed" | "done" | "cancelled" | "seen"; feedback: string; issues?: string[]; at: string; done_at?: string; revision?: number;
  /** Approval mode: the AI must propose first (propose_prompt_fix); the studio applies it. */
  approval?: boolean;
  /** Which connected AI should take it ("any" = whichever checks first). */
  target?: string;
  /** Extra context from the studio (director notes, references, links) for the AI to use. */
  context?: string;
  proposal?: FixProposal | null;
  history?: { proposal: FixProposal; reason: string; at: string }[];
}
export interface RevisablePrompt {
  id: string; code: string; title: string; kind: string; prompt: string; negative: string | null; project_id: string;
  revision?: number; revised_at?: string | null; revised_by?: string | null; revision_note?: string | null; revision_request?: RevisionRequest | null;
  source?: string | null;
  /** The version in use after a restore (null = the latest). */
  current_version?: number | null;
}
interface Version { id: string; version: number; title: string | null; prompt: string; negative: string | null; source: string; note: string | null; feedback: string | null; created_at: string }

/** Claude's revision colour (teal) — distinct from the violet used for "written by Claude". */
export const CLAUDE_REV = { bg: "color-mix(in srgb, #14B8A6 16%, transparent)", fg: "#0F9F8F", ring: "#14B8A6" };

/** AI clients that write or fix prompts through the Studio OS connector, each with its own label and colour. */
export const AI_SOURCES: Record<string, { label: string; bg: string; fg: string; ring: string }> = {
  claude: { label: "Claude", ...CLAUDE_REV },
  chatgpt: { label: "ChatGPT", bg: "color-mix(in srgb, #10A37F 16%, transparent)", fg: "#0E8C6D", ring: "#10A37F" },
  gemini: { label: "Gemini", bg: "color-mix(in srgb, #4F7DF3 16%, transparent)", fg: "#3D6AE0", ring: "#4F7DF3" },
  mcp: { label: "AI", bg: "color-mix(in srgb, #8B5CF6 16%, transparent)", fg: "#7C4DEB", ring: "#8B5CF6" },
};
export const aiOf = (src?: string | null) => (src ? AI_SOURCES[src] : undefined);
export const isAI = (src?: string | null) => !!aiOf(src);
export { actorName, revisionLabel } from "../prompts/revisionLabel";
import { actorName, revisionLabel } from "../prompts/revisionLabel";

const ago = (d?: string | null) => {
  if (!d) return "";
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : new Date(d).toLocaleDateString([], { day: "numeric", month: "short" });
};
/** Claude already pushed a revision after this request was made (covers fixes made with any connector tool). */
const answered = (x: RevisablePrompt) =>
  isAI(x.revised_by) && !!x.revised_at && !!x.revision_request?.at && new Date(x.revised_at).getTime() > new Date(x.revision_request.at).getTime();
export const isWaiting = (x: RevisablePrompt) => (x.revision_request?.status === "open" && !answered(x)) || x.revision_request?.status === "proposed";

/** AI clients that have used the Studio OS connector in the last 60 days (newest first) — who can be asked for a fix. */
function useConnectedAIs(): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    if (!supabase) return;
    supabase.from("studio_ai_activity").select("client, created_at").gte("created_at", new Date(Date.now() - 60 * 86400e3).toISOString()).order("created_at", { ascending: false }).limit(400)
      .then(({ data }) => { const seen: string[] = []; (data || []).forEach((r: any) => { const c = String(r.client || "").toLowerCase(); if (c && !seen.includes(c)) seen.push(c); }); setList(seen); });
  }, []);
  return list;
}
const isFixed = (x: RevisablePrompt) => {
  const r = x.revision_request;
  if (!r || !(r.status === "done" || (r.status === "open" && answered(x)))) return false;
  const at = r.done_at || x.revised_at;
  return !!at && Date.now() - new Date(at).getTime() < 3 * 86400e3;
};
const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][(n % 100 >= 11 && n % 100 <= 13) || n % 10 > 3 ? 0 : n % 10]}`;

/* ---------- badge ---------- */
export const RevisionBadge: React.FC<{ p: RevisablePrompt }> = ({ p }) => {
  const ai = aiOf(p.revised_by);
  return (
    <>
      {!!p.revision && p.revision > 0 && (
        <span className="inline-flex shrink-0 items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap"
          style={ai ? { background: ai.bg, color: ai.fg } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
          title={`${ai ? `${ai.label} revision ${p.revision}` : `${ordinal(p.revision)} revision`}${p.revised_at ? ` · ${new Date(p.revised_at).toLocaleString()}` : ""}${p.revision_note ? `\n${p.revision_note}` : ""}`}>
          {ai ? <Bot className="w-3 h-3" /> : <History className="w-3 h-3" />}
          {ai ? `${ai.label} revision ${p.revision}` : `${ordinal(p.revision)} revision`}
        </span>
      )}
    </>
  );
};

/* ---------- word diff ---------- */
type Part = { t: string; k: "same" | "add" | "del" };
export function diffWords(a: string, b: string): Part[] {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
  // Too large for a word LCS → compare by line.
  if (A.length * B.length > 4_000_000) return diffSeq(a.split(/(\n)/), b.split(/(\n)/));
  return diffSeq(A, B);
}
function diffSeq(A: string[], B: string[]): Part[] {
  // Trim common head/tail first (most revisions touch the middle).
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a = A.slice(s, A.length - e), b = B.slice(s, B.length - e);
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const mid: Part[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { mid.push({ t: a[i], k: "same" }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) mid.push({ t: a[i++], k: "del" });
    else mid.push({ t: b[j++], k: "add" });
  }
  while (i < n) mid.push({ t: a[i++], k: "del" });
  while (j < m) mid.push({ t: b[j++], k: "add" });
  const out: Part[] = [...A.slice(0, s).map((t) => ({ t, k: "same" as const })), ...mid, ...A.slice(A.length - e).map((t) => ({ t, k: "same" as const }))];
  // merge runs
  return out.reduce<Part[]>((acc, p) => { const l = acc[acc.length - 1]; if (l && l.k === p.k) l.t += p.t; else acc.push({ ...p }); return acc; }, []);
}
const DiffText: React.FC<{ parts: Part[] }> = ({ parts }) => (
  <p className="text-[13px] leading-[1.75] whitespace-pre-wrap break-words" style={{ color: "var(--sos-text-1)" }}>
    {parts.map((p, i) => p.k === "same" ? <span key={i}>{p.t}</span>
      : p.k === "add" ? <ins key={i} className="no-underline rounded px-0.5" style={{ background: "color-mix(in srgb, #22C55E 22%, transparent)", color: "var(--sos-ok-text)" }}>{p.t}</ins>
      : <del key={i} className="rounded px-0.5" style={{ background: "color-mix(in srgb, #EF4444 18%, transparent)", color: "var(--sos-danger-text)" }}>{p.t}</del>)}
  </p>
);

/* ---------- versions on the card ---------- */
export const VersionBar: React.FC<{ p: RevisablePrompt; onCurrentVersion?: (version: number | undefined, source?: string | null, preview?: { version: number; source: string | null } | null) => void; onUse: (v: Version) => void; onShow: (text: string | null, negative?: string | null, preview?: { version: number; source: string | null }) => void }> = ({ p, onUse, onShow, onCurrentVersion }) => {
  const compareId = React.useId();
  const [versions, setVersions] = useState<Version[]>([]);
  const [sel, setSel] = useState<number | null>(null); // null = current
  const [compare, setCompare] = useState(false);
  const [pair, setPair] = useState<number>(0); // compare versions[pair] → versions[pair+1]
  useEffect(() => {
    let alive = true;
    supabase.from("studio_prompt_versions").select("id,version,title,prompt,negative,source,note,feedback,created_at").eq("prompt_id", p.id).order("version").then(({ data }) => {
      if (!alive) return;
      const vs = (data as Version[]) || [];
      setVersions(vs); setSel(null); onShow(null); setPair(Math.max(0, vs.length - 2));
    });
    return () => { alive = false; };
  }, [p.id, p.revision, p.revised_at, p.current_version]);
  useEffect(() => { onShow(null); }, [p.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = versions[versions.length - 1]?.version;
  // v1 "original" belongs to whoever wrote the prompt.
  const srcOf = (v?: Version) => (!v ? null : v.version === 1 && /^original$/i.test(v.source) ? p.source || v.source : v.source);
  // The version in use: the restored one if a restore moved the pointer, else the latest.
  const current = p.current_version && versions.some((x) => x.version === p.current_version) ? p.current_version : latest;
  const currentSrc = srcOf(versions.find((x) => x.version === current));
  const previewV = sel != null && sel !== current ? versions.find((x) => x.version === sel) : undefined;
  const previewSrc = previewV ? srcOf(previewV) : null;
  useEffect(() => { onCurrentVersion?.(current, currentSrc, previewV ? { version: previewV.version, source: previewSrc } : null); }, [current, currentSrc, previewV?.version, previewSrc, onCurrentVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = versions[pair], b = versions[pair + 1];
  const parts = useMemo(() => (compare && a && b ? diffWords(a.prompt, b.prompt) : []), [compare, a, b]);
  if (versions.length < 2) return null;

  const pick = (v: number | null) => {
    setSel(v);
    const ver = versions.find((x) => x.version === v);
    if (v == null || v === current || !ver) onShow(null);
    else onShow(ver.prompt, ver.negative, { version: ver.version, source: srcOf(ver) });
  };
  const label = (v: Version) => `${revisionLabel(srcOf(v), v.version)} · ${ago(v.created_at)}${v.version === current ? " (current)" : v.version === latest ? " (latest)" : ""}`;
  const viewing = previewV || null;

  return (
    <div className="sos-ws-versions mt-3 rounded-2xl border p-2.5" style={{ borderColor: "var(--sos-border)" }}>
      <div className="sos-ws-versions-row flex flex-wrap items-center gap-2">
        <History className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-text-3)" }} />
        <ThemedSelect value={sel ?? current} onChange={(e) => pick(Number(e.target.value))} className="sos-ws-version-picker h-8 rounded-full pl-3 pr-2.5 text-[12px] font-semibold outline-none border min-w-0 max-w-full" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} aria-label="Prompt version" display={(full, value) => <><span className="sos-ws-version-full">{full}</span><span className="sos-ws-version-short">v{value} · {actorName(srcOf(versions.find((v) => String(v.version) === value)))}{String(current) === value ? " · Current" : ""}</span></>}>
          {[...versions].reverse().map((v) => <option key={v.id} value={v.version}>{label(v)}</option>)}
        </ThemedSelect>
        <button type="button" onClick={() => setCompare((c) => !c)} aria-expanded={compare} aria-controls={compareId} className="sos-ws-version-compare h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5"
          style={compare ? { background: "var(--sos-primary-fill)", color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
          <ArrowLeftRight className="w-3.5 h-3.5" /> Compare
        </button>
        {viewing && (
          <div className="sos-ws-version-preview">
            <span className="text-[11.5px] font-semibold" style={{ color: "var(--sos-warn-text)" }}>Previewing v{viewing.version} · current is v{current}</span>
            <button type="button" onClick={() => onUse(viewing)} className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 text-white" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}><RotateCcw className="w-3.5 h-3.5" /> Use this version</button>
            <button type="button" onClick={() => pick(null)} className="h-8 px-2.5 rounded-full text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Back to current</button>
          </div>
        )}
      </div>
      {viewing?.note && <p className="text-[11.5px] mt-1.5 px-1" style={{ color: "var(--sos-text-3)" }}>{viewing.note}</p>}
      <AnimatePresence initial={false}>
        {compare && a && b && (
          <motion.div id={compareId} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="sos-ws-compare-content overflow-hidden">
            <div className="mt-2.5 flex items-center gap-2">
              <button type="button" disabled={pair <= 0} onClick={() => setPair((x) => x - 1)} className="p-1.5 rounded-full disabled:opacity-30" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} aria-label="Earlier pair"><ChevronLeft className="w-4 h-4" /></button>
              <p className="flex-1 text-center text-[12px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                v{a.version} <span style={{ color: "var(--sos-text-3)" }}>→</span> v{b.version}
                <span className="ml-2 font-normal" style={{ color: aiOf(b.source)?.fg || "var(--sos-text-3)" }}>{revisionLabel(srcOf(b), b.version)} · {ago(b.created_at)}</span>
              </p>
              <button type="button" disabled={pair >= versions.length - 2} onClick={() => setPair((x) => x + 1)} className="p-1.5 rounded-full disabled:opacity-30" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} aria-label="Later pair"><ChevronRight className="w-4 h-4" /></button>
            </div>
            {(b.note || b.feedback) && (
              <div className="mt-2 rounded-xl px-3 py-2 text-[12px] space-y-0.5" style={{ background: aiOf(b.source)?.bg || "var(--sos-surface-2)" }}>
                {b.feedback && <p style={{ color: "var(--sos-text-2)" }}><b>Your notes:</b> {b.feedback}</p>}
                {b.note && <p style={{ color: aiOf(b.source)?.fg || "var(--sos-text-2)" }}><b>{`${actorName(srcOf(b))}:`}</b> {b.note}</p>}
              </div>
            )}
            <div data-no-swipe className="sos-diff-box mt-2 rounded-xl p-3 pb-4 max-h-[340px] overflow-y-auto sos-scroll-thin break-words" style={{ background: "var(--sos-surface-2)", overscrollBehavior: "contain" }}>
              <DiffText parts={parts} />
              {(a.negative || "") !== (b.negative || "") && (
                <div className="mt-2 pt-2 border-t text-[12px]" style={{ borderColor: "var(--sos-border)" }}>
                  <span className="font-semibold" style={{ color: "var(--sos-text-3)" }}>Negative: </span><DiffText parts={diffWords(a.negative || "", b.negative || "")} />
                </div>
              )}
            </div>
            <p className="mt-1.5 text-[10.5px] px-1" style={{ color: "var(--sos-text-3)" }}><span style={{ color: "var(--sos-ok-text)" }}>Green</span> added · <span style={{ color: "var(--sos-danger-text)" }}>red</span> removed</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* ---------- right panel: Fix with Claude ---------- */
const ISSUES = ["Wrong look / colour", "Wrong motion / camera", "Morphing or artifacts", "Faces / hands off"];

export const FixWithClaude: React.FC<{
  sectionId?: string; projectCode: string; prompts: RevisablePrompt[]; focusId: string | null; setFocusId: (id: string) => void;
  onRequest: (id: string, req: RevisionRequest | null) => Promise<void>;
  /** Apply an approved proposal to the prompt (new revision, credited to the AI that proposed it). */
  onApply?: (id: string, patch: Record<string, unknown>) => Promise<void>;
}> = ({ sectionId = "ws-fix", projectCode, prompts, focusId, setFocusId, onRequest, onApply }) => {
  const p = prompts.find((x) => x.id === focusId) || prompts[0];
  const [notes, setNotes] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [sent, setSent] = useState<"copy" | "open" | "ask" | null>(null);
  const connected = useConnectedAIs();
  const choices = useMemo(() => { const base = connected.length ? connected : ["claude", "chatgpt", "gemini"]; return ["any", ...base.filter((c) => c !== "any")]; }, [connected]);
  const [target, setTarget] = useState<string>(() => { try { return localStorage.getItem("sos-fix-target") || "any"; } catch { return "any"; } });
  const pickTarget = (t: string) => { setTarget(t); try { localStorage.setItem("sos-fix-target", t); } catch { /* */ } };
  const [why, setWhy] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setNotes(""); setIssues([]); setSent(null); setWhy(""); setExtra(""); }, [p?.id]);
  const waiting = prompts.filter(isWaiting);
  const fixed = prompts.filter(isFixed);
  if (!p) return null;
  const message = (q: RevisablePrompt, fb: string, is: string[]) =>
    `Fix Studio OS prompt ${q.code} ("${q.title}", project ${projectCode}) — it's giving unwanted results.\n` +
    (is.length ? `Problems: ${is.join(", ")}.\n` : "") +
    (fb ? `My notes (polish these into a clear fix): ${fb}\n` : "") +
    `\nUse the Studio OS connector: call get_prompt_context with prompt_code ${q.code} to see the prompt, its results, earlier versions, the project and its other prompts. Work out why it's going wrong in that context, then push the corrected full prompt back with revise_prompt (prompt_code ${q.code}, with a short change_note). Only change ${q.code}.`;
  const tName = (t: string) => (t === "any" ? "any connected AI" : actorName(t));
  /** Approval mode: the chosen AI proposes (with the matching script beat), the studio approves, Studio OS applies. */
  const ask = async () => {
    const fb = notes.trim();
    await onRequest(p.id, { status: "open", approval: true, target, feedback: fb || issues.join(", ") || "Results aren't right", issues, at: new Date().toISOString(), proposal: null, ...(extra.trim() ? { context: extra.trim().slice(0, 4000) } : {}) });
    const text = `Check Studio OS fix requests (list_revision_requests) and propose a fix for ${p.code} with propose_prompt_fix — match it to the script beat first. Don't apply it; I'll approve in Studio OS.`;
    try { await navigator.clipboard.writeText(text); } catch { /* blocked */ }
    setSent("ask");
  };
  const send = async (mode: "copy" | "open") => {
    const fb = notes.trim();
    await onRequest(p.id, { status: "open", feedback: fb || issues.join(", ") || "Results aren't right", issues, at: new Date().toISOString() });
    const text = message(p, fb, issues);
    try { await navigator.clipboard.writeText(text); } catch { /* blocked */ }
    if (mode === "open") window.open(`https://claude.ai/new?q=${encodeURIComponent(text)}`, "_blank", "noopener");
    setSent(mode);
  };
  const rr = p.revision_request;
  const prop = rr?.status === "proposed" ? rr.proposal : null;
  const approve = async () => {
    if (!prop || !onApply) return;
    setBusy(true);
    try {
      await onApply(p.id, {
        prompt: prop.prompt, ...(prop.negative !== undefined ? { negative: prop.negative || null } : {}), status: "ready",
        revised_at: new Date().toISOString(), revised_by: prop.by, revision_note: prop.summary.slice(0, 600),
        revision_request: { ...rr, status: "done", done_at: new Date().toISOString() },
      });
    } finally { setBusy(false); }
  };
  const askAgain = async () => {
    if (!rr || !prop) return;
    const reason = why.trim() || "Not quite right — try again";
    await onRequest(p.id, { ...rr, status: "open", proposal: null, feedback: `${rr.feedback}\nPrevious proposal from ${actorName(prop.by)} not approved: ${reason}`, history: [...(rr.history || []), { proposal: prop, reason, at: new Date().toISOString() }], at: new Date().toISOString() });
    setWhy("");
  };
  const field: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

  return (
    <section id={sectionId} className="sos-card sos-ws-claude-panel">
      <div className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-xl grid place-items-center shrink-0" style={{ background: CLAUDE_REV.bg, color: CLAUDE_REV.fg }}><Wand2 className="w-[18px] h-[18px]" /></span>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold leading-tight" style={{ color: "var(--sos-text-1)" }}>Fix a prompt with an AI</p>
          <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>A connected AI reads the prompt and its script beat, proposes a fix, and changes nothing until you approve.</p>
        </div>
      </div>
      <ThemedSelect value={p.id} onChange={(e) => setFocusId(e.target.value)} className="mt-3 w-full h-9 rounded-xl px-2.5 text-[12.5px] font-semibold outline-none border" style={field} aria-label="Prompt to fix">
        {prompts.map((x) => <option key={x.id} value={x.id}>{x.code} — {x.title}{x.revision ? ` (rev ${x.revision})` : ""}</option>)}
      </ThemedSelect>
      <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="What needs fixing">
        {ISSUES.map((i) => {
          const on = issues.includes(i);
          return (
            <button key={i} type="button" onClick={() => setIssues((xs) => (on ? xs.filter((x) => x !== i) : [...xs, i]))} className="sos-ws-claude-issue px-2.5 rounded-full text-[11px] font-semibold" aria-pressed={on}
              style={on ? { background: CLAUDE_REV.ring, color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{i}</button>
          );
        })}
      </div>
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="What's wrong, and what you want instead — rough notes are fine, the AI polishes them." className="mt-2.5 w-full rounded-xl px-3 py-2.5 text-[12.5px] outline-none border resize-y" style={field} />
      <textarea value={extra} onChange={(e) => setExtra(e.target.value)} rows={3} aria-label="Extra context for the AI"
        placeholder="Extra context (optional): director notes, a reference to match, the look you want, links — the AI uses this with the script beat."
        className="mt-2 w-full rounded-xl px-2.5 py-2 text-[12.5px] outline-none border resize-y" style={field} />
      <div className="mt-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--sos-text-3)" }}>Who should fix it?</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="AI to fix this prompt">
          {choices.map((c) => {
            const on = target === c; const ai = aiOf(c);
            return (
              <button key={c} type="button" role="radio" aria-checked={on} onClick={() => pickTarget(c)} className="px-2.5 h-7 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1"
                style={on ? { background: ai?.ring || "var(--sos-primary-fill)", color: ai ? "#fff" : "var(--sos-on-primary)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
                {c !== "any" && <Bot className="w-3 h-3" />}{c === "any" ? "Any connected AI" : actorName(c)}
              </button>
            );
          })}
        </div>
        {connected.length === 0 && <p className="mt-1 text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>No AI has used the Studio OS connector lately — these are the usual ones.</p>}
      </div>
      <button type="button" onClick={ask} disabled={rr?.status === "proposed"} className="mt-2.5 w-full h-10 rounded-full text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}>
        {sent === "ask" ? <Check className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />}
        {sent === "ask" ? `Asked ${tName(target)} — waiting for its proposal` : `Ask ${tName(target)} for a fix`}
      </button>
      {sent === "ask" && <p className="mt-1.5 text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>A short instruction is on your clipboard — paste it in {tName(target)} (with the Studio OS connector on), or let its scheduled check pick it up.</p>}
      {prop && (
        <div className="mt-3 rounded-[14px] p-3 space-y-2 sos-enter" style={{ background: "var(--sos-surface-2)", border: "1px solid var(--sos-border)" }} aria-label="Proposed fix">
          <p className="text-[12.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            <span style={{ color: aiOf(prop.by)?.fg || "var(--sos-primary)" }}>{actorName(prop.by)}</span> suggests · <span className="font-normal" style={{ color: "var(--sos-text-3)" }}>{ago(prop.at)}</span>
          </p>
          <p className="text-[12.5px]" style={{ color: "var(--sos-text-hc)" }}>{prop.summary}</p>
          {prop.changes?.length ? <ul className="list-disc pl-4 text-[12px] space-y-0.5" style={{ color: "var(--sos-text-2)" }}>{prop.changes.map((c, i) => <li key={i}>{c}</li>)}</ul> : null}
          {prop.beat?.id || prop.beat?.text ? <p className="text-[11.5px] rounded-lg px-2 py-1.5" style={{ background: "var(--sos-surface)", color: "var(--sos-text-2)" }}><b style={{ color: "var(--sos-text-1)" }}>Script {prop.beat.id ? `beat ${prop.beat.id}` : "match"}:</b> {prop.beat.text}</p> : <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>No matching script beat was used.</p>}
          <div className="rounded-lg px-2 py-1.5 text-[12px] leading-relaxed max-h-56 overflow-y-auto" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }}>
            <DiffText parts={diffWords(p.prompt || "", prop.prompt)} />
          </div>
          <p className="text-[10.5px]" style={{ color: "var(--sos-text-3)" }}><span style={{ color: "var(--sos-ok-text)" }}>Green</span> added · <span style={{ color: "var(--sos-danger-text)" }}>red</span> removed</p>
          <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Not right? Say why, then Ask again" className="w-full h-9 rounded-xl px-2.5 text-[12.5px] outline-none border" style={field} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={approve} disabled={busy || !onApply} className="h-9 px-4 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}><Check className="w-4 h-4" />{busy ? "Applying…" : "Approve & apply"}</button>
            <button type="button" onClick={askAgain} className="h-9 px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)", border: "1px solid var(--sos-border)" }}><RotateCcw className="w-4 h-4" />Ask again</button>
            <button type="button" onClick={() => onRequest(p.id, { ...(rr as RevisionRequest), status: "cancelled" })} className="h-9 px-3 rounded-full text-[12.5px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Dismiss</button>
          </div>
        </div>
      )}
      <p className="mt-3 text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>Or hand it straight to Claude</p>
      <div className="mt-1.5 grid grid-cols-[1fr_auto] gap-2">
        <button type="button" onClick={() => send("open")} className="h-10 rounded-full text-[13px] font-semibold text-white inline-flex items-center justify-center gap-1.5" style={{ background: "linear-gradient(135deg, #0B776E, #0E6A85)" }}>
          {sent === "open" ? <Check className="w-4 h-4" /> : <ExternalLink className="w-4 h-4" />} {sent === "open" ? "Sent — opened Claude" : "Send to Claude"}
        </button>
        <button type="button" onClick={() => send("copy")} className="h-10 px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} title="Save the request and copy it — paste into any Claude chat with the Studio OS connector on">
          {sent === "copy" ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {sent === "copy" ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>The fix arrives here live as a new version, marked in teal with its revision number. Every version stays in the card's history.</p>
      {waiting.length > 0 && (
        <div className="mt-3 pt-3 border-t space-y-1.5" style={{ borderColor: "var(--sos-border)" }}>
          <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>Waiting on an AI fix</p>
          {waiting.map((w) => (
            <div key={w.id} className="flex items-center gap-2 text-[12px]">
              <button type="button" onClick={() => setFocusId(w.id)} className="min-w-0 flex-1 text-left truncate" style={{ color: "var(--sos-text-1)" }} title={w.revision_request?.feedback}><b className="sos-tabular">{w.code}</b> · {w.revision_request?.feedback}</button>
              <span className="shrink-0 text-[11px] font-semibold" style={{ color: w.revision_request?.status === "proposed" ? "var(--sos-ok-text)" : "var(--sos-text-3)" }}>{w.revision_request?.status === "proposed" ? `${actorName(w.revision_request.proposal?.by || "")} proposed — review` : `${w.revision_request?.approval ? (w.revision_request.target && w.revision_request.target !== "any" ? actorName(w.revision_request.target) + " · " : "Any AI · ") : ""}${ago(w.revision_request?.at)}`}</span>
              <button type="button" onClick={() => onRequest(w.id, { ...(w.revision_request as RevisionRequest), status: "cancelled" })} className="p-0.5 rounded-full shrink-0" style={{ color: "var(--sos-text-3)" }} aria-label={`Cancel request for ${w.code}`}><X className="w-3.5 h-3.5" /></button>
            </div>
          ))}
        </div>
      )}
      <AnimatePresence initial={false}>
        {fixed.length > 0 && (
          <motion.div key="fixed" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25, ease: EASE }} className="overflow-hidden">
            <div className={`${waiting.length ? "mt-2.5" : "mt-3 pt-3 border-t"} space-y-1.5`} style={{ borderColor: "var(--sos-border)" }}>
              <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>Fixed</p>
              <AnimatePresence initial={false}>
                {fixed.map((w) => (
                  <motion.div key={w.id} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 12 }} transition={{ duration: 0.2, ease: EASE }} className="flex items-center gap-2 text-[12px]">
                    <span className="w-4 h-4 rounded-full grid place-items-center shrink-0 text-white" style={{ background: (aiOf(w.revised_by) || AI_SOURCES.claude).ring }}><Check className="w-3 h-3" /></span>
                    <button type="button" onClick={() => setFocusId(w.id)} className="min-w-0 flex-1 text-left truncate line-through decoration-1" style={{ color: "var(--sos-text-2)", textDecorationColor: "var(--sos-text-3)" }} title={w.revision_note || w.revision_request?.feedback}><b className="sos-tabular no-underline" style={{ color: "var(--sos-text-1)" }}>{w.code}</b> · {w.revision_request?.feedback}</button>
                    <span className="shrink-0 text-[11px] font-semibold" style={{ color: (aiOf(w.revised_by) || AI_SOURCES.claude).fg }}>{aiOf(w.revised_by) ? `${aiOf(w.revised_by)!.label} rev ${w.revision || ""}`.trim() : w.revision ? `${ordinal(w.revision)} rev` : "Fixed"} · {ago(w.revision_request?.done_at || w.revised_at)}</span>
                    <button type="button" onClick={() => onRequest(w.id, { ...(w.revision_request as RevisionRequest), status: "seen" })} className="p-0.5 rounded-full shrink-0" style={{ color: "var(--sos-text-3)" }} aria-label={`Dismiss ${w.code}`}><X className="w-3.5 h-3.5" /></button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
