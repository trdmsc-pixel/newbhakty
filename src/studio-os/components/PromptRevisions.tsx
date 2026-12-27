/**
 * Prompt revisions in the Workspace:
 *  - RevisionBadge: "Rev 3 · Claude" on the card, in Claude's colour when Claude made the latest change.
 *  - VersionBar: every version of the prompt in a dropdown, view / use any of them, and compare neighbours word by word.
 */
import { readSnapshot, writeSnapshot } from "../prompts/tabSnapshot";
import { ThemedSelect } from "./ThemedSelect";
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, Bot, ChevronLeft, ChevronRight, History, RotateCcw } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { EASE } from "../motion";

export interface RevisionRequest { status: "open" | "done" | "cancelled" | "seen"; feedback: string; issues?: string[]; at: string; done_at?: string; revision?: number }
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
  chatgpt: { label: "Nova", bg: "color-mix(in srgb, #10A37F 16%, transparent)", fg: "#0E8C6D", ring: "#10A37F" },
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
export const isWaiting = (x: RevisablePrompt) => x.revision_request?.status === "open" && !answered(x);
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
export const DiffText: React.FC<{ parts: Part[] }> = ({ parts }) => (
  <p className="text-[13px] leading-[1.75] whitespace-pre-wrap break-words" style={{ color: "var(--sos-text-1)" }}>
    {parts.map((p, i) => p.k === "same" ? <span key={i}>{p.t}</span>
      : p.k === "add" ? <ins key={i} className="no-underline rounded px-0.5" style={{ background: "color-mix(in srgb, #22C55E 22%, transparent)", color: "var(--sos-ok-text)" }}>{p.t}</ins>
      : <del key={i} className="rounded px-0.5" style={{ background: "color-mix(in srgb, #EF4444 18%, transparent)", color: "var(--sos-danger-text)" }}>{p.t}</del>)}
  </p>
);

/* ---------- versions on the card ---------- */
export const VersionBar: React.FC<{ p: RevisablePrompt; onCurrentVersion?: (version: number | undefined, source?: string | null, preview?: { version: number; source: string | null } | null) => void; onUse: (v: Version) => void; onShow: (text: string | null, negative?: string | null, preview?: { version: number; source: string | null }) => void }> = ({ p, onUse, onShow, onCurrentVersion }) => {
  const compareId = React.useId();
  const [versions, setVersions] = useState<Version[]>(() => readSnapshot<Version[]>("versions", p.id) || []);
  const [sel, setSel] = useState<number | null>(null); // null = current
  const [compare, setCompare] = useState(false);
  const [pair, setPair] = useState<number>(0); // compare versions[pair] → versions[pair+1]
  useEffect(() => {
    let alive = true;
    supabase.from("studio_prompt_versions").select("id,version,title,prompt,negative,source,note,feedback,created_at").eq("prompt_id", p.id).order("version").then(({ data, error }) => {
      if (!alive || error) return;
      const vs = (data as Version[]) || [];
      writeSnapshot("versions", p.id, vs);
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
