/** Workspace → "Fix a prompt with AI": ask, watch, then accept, redirect or refuse. Nothing changes before Accept. */
import { aimSettings } from "./SettingsIndex";
import { aimConnectors } from "../connectors/Connectors";
import React, { useEffect, useId, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowRight, Check, Copy, CornerDownRight, Loader2, PhoneCall, RotateCcw, Sparkles, Undo2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { EASE } from "../motion";
import { AI_SOURCES, DiffText, diffWords, type RevisionRequest } from "./PromptRevisions";
import { ThemedSelect } from "./ThemedSelect";
import { isOpen, needsMe, type AiFix, type AiOption, type FixMessage, type FixRequest, type Proposal } from "./useAiFix";
import type { ScriptRow } from "./ScriptPanel";
import "./CallAi.css";

const AREAS = [["your_note", "Your notes"], ["script", "Script"], ["continuity", "Continuity"], ["quality", "Prompt quality"]] as const;
const ringOf = (provider: string) => (AI_SOURCES[provider] || AI_SOURCES.mcp).ring;
const inkOf = (provider: string) => (AI_SOURCES[provider] || AI_SOURCES.mcp).fg;
const ms = (d?: string | null) => (d ? new Date(d).getTime() : 0);
const span = (from: number, to: number) => { const s = Math.max(0, Math.round((to - from) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };
const ago = (d?: string | null) => { const m = Math.round((Date.now() - ms(d)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(ms(d)).toLocaleDateString([], { day: "numeric", month: "short" }); };
const stateLine = (r: FixRequest) => r.status === "proposed" ? "Fix ready" : r.status === "question" ? "Has a question" : r.status === "failed" ? "Call failed" : r.status === "reading" ? "Working" : "Called";
const aiLine = (a: AiOption) => a.state === "ready" ? "Ready" : a.state === "away" ? "Your Mac is off. It starts when the Mac is back" : a.state === "blocked" ? a.reason || "Not available" : "Needs set-up";

interface FixPrompt { id: string; code: string; title: string; prompt: string; negative: string | null; revision?: number | null; current_version?: number | null; script_beat?: string | null; revision_request?: RevisionRequest | null }
export interface CallAiPanelProps {
  fix: AiFix; sectionId: string; isOwner: boolean; prompts: FixPrompt[]; focusId: string | null; setFocusId: (id: string) => void;
  script: ScriptRow | null; scriptLoading: boolean; episode: number | null;
  onShowBeat: (id: string) => void; onShowPage: (n: number) => void; onOpenScript: () => void; onLinkBeat: (promptId: string, beat: string) => void;
  onChanged: () => void; onCloseOld: (id: string) => void; toast: (m: string, kind?: "success" | "warn" | "info") => void;
}

function useNow(on: boolean) {
  const [n, set] = useState(Date.now());
  useEffect(() => { if (!on) return; set(Date.now()); const iv = setInterval(() => set(Date.now()), 1000); return () => clearInterval(iv); }, [on]);
  return n;
}

export const CallAiPanel: React.FC<CallAiPanelProps> = (props) => {
  const { fix, sectionId, isOwner, prompts, focusId, setFocusId } = props;
  const reduce = useReducedMotion();
  const p = prompts.find((x) => x.id === focusId) || prompts[0];
  const [again, setAgain] = useState<string | null>(null); // the finished request you moved on from
  if (!p) return null;
  const mine = fix.requests.filter((r) => r.prompt_id === p.id);
  const open = mine.find(isOpen);
  const last = mine[0];
  const done = !open && last?.status === "applied" && last.id !== again && Date.now() - ms(last.closed_at) < 864e5 ? last : null;
  const quiet = !open && last && (last.status === "refused" || last.status === "cancelled") && Date.now() - ms(last.closed_at) < 36e5 ? last : null;
  const others = fix.requests.filter((r) => isOpen(r) && r.prompt_id !== p.id && prompts.some((x) => x.id === r.prompt_id)).sort((a, b) => Number(needsMe(b)) - Number(needsMe(a)));
  const old = prompts.filter((x) => x.revision_request?.status === "open" && !(x.revision_request as any).fix_request);
  const key = open ? `${open.id}-${open.status === "proposed" ? "p" : open.status === "question" ? "q" : "w"}-${open.round}` : done ? `${done.id}-d` : `${p.id}-${fix.ready ? "ask" : "wait"}`;
  const shown = open || done;

  return (
    <section id={sectionId} className="sos-card sos-fix" data-ai-noclick style={{ ["--ai" as any]: shown ? ringOf(shown.provider) : "var(--sos-primary)" }} aria-label="Fix a prompt with AI">
      <div className="sos-fix-in">
        <div className="sos-fix-head">
          <span className="sos-fix-ico" aria-hidden="true"><Sparkles /></span>
          <div className="min-w-0">
            <h3>Fix a prompt with AI</h3>
            <p className="sos-fix-sub">It checks the script and suggests. Nothing changes until you accept.</p>
          </div>
        </div>
        <div>
          <label className="sos-fix-label">Prompt</label>
          <ThemedSelect value={p.id} onChange={(e) => setFocusId(e.target.value)} searchable searchPlaceholder="Search prompts…" className="sos-fix-field font-semibold" aria-label="Prompt to fix">
            {prompts.map((x) => <option key={x.id} value={x.id}>{`${x.code} · ${x.title}${x.revision ? ` · rev ${x.revision}` : ""}`}</option>)}
          </ThemedSelect>
        </div>
        <ScriptLine {...props} p={p} />
        {quiet && <p className="sos-fix-sub" role="status">{quiet.ai_name}'s last request was {quiet.status}. The prompt was not changed.</p>}
      </div>
      <div aria-live="polite" className="sr-only">{open ? `${p.code}: ${open.ai_name}, ${stateLine(open)}` : ""}</div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={key} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: 0.18, ease: EASE }}>
          {!isOwner ? <div className="sos-fix-in pt-0!"><p className="sos-fix-sub">{open ? `${open.ai_name}: ${stateLine(open)}. ` : ""}Only the owner can call an AI and accept a fix.</p></div>
            : open?.status === "proposed" ? <Suggestion {...props} p={p} r={open} />
            : open?.status === "question" ? <Question {...props} r={open} />
            : open ? <Working {...props} p={p} r={open} />
            : done ? <Applied {...props} p={p} r={done} onAnother={() => setAgain(done.id)} />
            : !fix.ready ? <div className="sos-fix-in pt-0!"><p className="sos-fix-sub flex items-center gap-2" role="status"><Loader2 className="animate-spin w-4 h-4" />Checking this prompt's requests…</p></div>
            : <Ask {...props} p={p} />}
        </motion.div>
      </AnimatePresence>
      {(others.length > 0 || old.length > 0) && (
        <div className="sos-fix-in pt-0!">
          <hr />
          {others.length > 0 && <div className="sos-fix-list">
            <span className="sos-fix-label">Other open requests</span>
            {others.map((r) => { const x = prompts.find((y) => y.id === r.prompt_id)!; return (
              <button key={r.id} type="button" className="sos-fix-row" onClick={() => setFocusId(x.id)} style={{ ["--ai" as any]: ringOf(r.provider) }}>
                <span className="sos-fix-dot" aria-hidden="true" /><span><b>{x.code}</b> · {x.title}</span><em>{r.ai_name}: {stateLine(r)}</em>
              </button>); })}
          </div>}
          {old.length > 0 && <div className="sos-fix-list">
            <span className="sos-fix-label">Older fix notes, still open</span>
            {old.map((x) => (
              <div key={x.id} className="flex items-center gap-1">
                <button type="button" className="sos-fix-row min-w-0 flex-1" onClick={() => setFocusId(x.id)}><span className="sos-fix-dot" aria-hidden="true" /><span title={x.revision_request?.feedback}><b>{x.code}</b> · {x.revision_request?.feedback}</span></button>
                {isOwner && <button type="button" className="sos-fix-btn is-quiet px-3!" onClick={() => props.onCloseOld(x.id)} aria-label={`Close the old note on ${x.code}`}><X /></button>}
              </div>))}
          </div>}
        </div>
      )}
    </section>
  );
};

/** Which script and beat this prompt is checked against, or how to fix that. */
const ScriptLine: React.FC<CallAiPanelProps & { p: FixPrompt }> = ({ script, scriptLoading, episode, p, onShowBeat, onOpenScript, onLinkBeat }) => {
  if (scriptLoading && !script) return <p className="sos-fix-sub">Looking for the script…</p>;
  if (!script) return <div className="sos-fix-line"><span>No script here, so it can only check your notes and continuity.</span><button type="button" className="sos-fix-link" onClick={onOpenScript}>Upload script</button></div>;
  const beat = script.beats.find((b) => b.id === p.script_beat);
  const where = [episode ? `Episode ${episode}` : null, beat?.id, `script v${script.version}`].filter(Boolean).join(" · ");
  return (
    <div className="sos-fix-line">
      <span>{where}{!script.file_path ? " · no original PDF" : ""}</span>
      {beat ? <button type="button" className="sos-fix-link" onClick={() => onShowBeat(beat.id)}>Show beat</button> : (
        <ThemedSelect value="" onChange={(e) => e.target.value && onLinkBeat(p.id, e.target.value)} searchable searchPlaceholder="Search beats…" className="sos-fix-chip" aria-label="Link this prompt to a script beat" display={() => "Not linked · Link a beat"}>
          <option value="">Not linked</option>
          {script.beats.filter((b) => b.treatment !== "skip").map((b) => <option key={b.id} value={b.id}>{`${b.id} · ${(b.direction || b.vo).slice(0, 70)}`}</option>)}
        </ThemedSelect>)}
    </div>
  );
};

/** One busy flag and one plain error line for a group of buttons. */
function useAct() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const act = async (name: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(name); setError("");
    try { await fn(); } catch (e: any) { setError(e?.message || "That didn't work. Try again."); } finally { setBusy(null); }
  };
  return { busy, error, act, setError };
}
const Err: React.FC<{ children: string }> = ({ children }) => (children ? <p className="sos-fix-box is-bad" role="alert">{children}</p> : null);
const Spin = () => <Loader2 className="animate-spin" />;
export const goSettings = () => { aimSettings("connectors"); aimConnectors("ais"); window.dispatchEvent(new CustomEvent("sos:route", { detail: "settings" })); let n = 0; const t = setInterval(() => { const el = document.getElementById("call-this-ai"); if (el || ++n > 30) { clearInterval(t); el?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, 150); };
const copyText = async (text: string, toast: CallAiPanelProps["toast"], ok: string) => { try { await navigator.clipboard.writeText(text); toast(ok, "success"); } catch { window.prompt("Copy this text", text); } };

/* ---------- A. ask ---------- */
const Ask: React.FC<CallAiPanelProps & { p: FixPrompt }> = ({ fix, p, toast }) => {
  const id = useId();
  const d = fix.draft(p.id);
  const { busy, error, act } = useAct();
  const ais = fix.ais || [];
  const picked = ais.find((a) => a.key === fix.aiKey && a.state !== "blocked") || ais.find((a) => a.state === "ready") || ais.find((a) => a.state !== "blocked");
  const has = !!d.comment.trim();
  const callable = picked && (picked.state === "ready" || picked.state === "away");
  const send = (copy: boolean) => act(copy ? "copy" : "call", async () => {
    const out = await fix.send("/call", { prompt_id: p.id, ai_key: picked!.key, comment: d.comment, copy });
    if (out.text) await copyText(out.text, toast, `Request copied. Paste it in ${picked!.product}.`);
  });
  return (
    <div className="sos-fix-in pt-0!">
      <div>
        <span className="sos-fix-label" id={`${id}-ai`}>Which AI</span>
        {!fix.ais ? <p className="sos-fix-sub">{fix.aisError ? <>Could not load your AIs. <button type="button" className="sos-fix-link" onClick={() => void fix.reloadAis()}>Try again</button></> : "Checking your AIs…"}</p>
          : !ais.length ? <div className="sos-fix-line"><span>No AI is connected yet.</span><button type="button" className="sos-fix-link" onClick={goSettings}>Connect one</button></div>
          : <div className="sos-fix-ais" role="radiogroup" aria-labelledby={`${id}-ai`}>
            {ais.map((a) => (
              <button key={a.key} type="button" role="radio" aria-checked={picked?.key === a.key} disabled={a.state === "blocked"} className="sos-fix-ai" style={{ ["--ai" as any]: ringOf(a.provider) }} onClick={() => fix.setAiKey(a.key)}>
                <span className="sos-fix-dot" aria-hidden="true" /><span className="min-w-0"><b>{a.name}</b><small>{aiLine(a)}</small></span>
              </button>))}
          </div>}
        {picked && !callable && <div className="sos-fix-line mt-2"><span>{picked.name} can't be called from here yet.</span><button type="button" className="sos-fix-link" onClick={goSettings}>Set it up</button></div>}
      </div>
      <div>
        <label className="sos-fix-label" htmlFor={`${id}-c`}>What do you want fixed?</label>
        <textarea id={`${id}-c`} className="sos-fix-field" rows={4} maxLength={6000} value={d.comment} onChange={(e) => fix.setDraft(p.id, { comment: e.target.value })} placeholder="Hindi, Hinglish or English. You can also ask for another model, or to swap or remove a reference." />
      </div>
      <Err>{error}</Err>
      <div className="sos-fix-acts">
        <button type="button" className="sos-fix-btn is-main" disabled={!has || !callable || !!busy} onClick={() => send(false)}>{busy === "call" ? <Spin /> : <PhoneCall />}{busy === "call" ? "Calling…" : `Call ${picked?.name || "AI"}`}</button>
        <button type="button" className="sos-fix-btn is-quiet" disabled={!has || !picked || !!busy} onClick={() => send(true)}>{busy === "copy" ? <Spin /> : <Copy />}Copy request instead</button>
      </div>
    </div>
  );
};

/* ---------- B. working ---------- */
const Working: React.FC<CallAiPanelProps & { p: FixPrompt; r: FixRequest }> = ({ fix, p, r, toast }) => {
  const now = useNow(true);
  const { busy, error, act } = useAct();
  const ai = fix.ais?.find((a) => a.key === r.ai_key);
  const start = ms(r.called_at) || ms(r.created_at);
  const arrived = r.status === "reading";
  const steps = [
    { l: "Called", at: r.called_at }, { l: "Arrived", at: r.arrived_at }, { l: "Reading the prompt", at: r.arrived_at },
    { l: "Checking the script", at: r.checking_at }, { l: "Writing the fix", at: r.writing_at },
  ];
  const nowAt = !arrived ? (r.called_at ? 1 : 0) : r.writing_at ? 4 : r.checking_at ? 3 : 2;
  const self = ai?.state === "away";
  const late = !arrived && r.status !== "failed" && r.status !== "queued" && now - start > 60_000 && !self;
  const silent = arrived && now - Math.max(ms(r.last_seen_at), ms(r.arrived_at)) > 5 * 60_000;
  const copy = () => copyText(`${fix.task}\n\nRequest id: ${r.id}`, toast, `Request copied. Paste it in ${ai?.product || r.ai_name}.`);
  const comment = [...fix.messages].reverse().find((m) => m.request_id === r.id && m.author === "owner" && m.type === "comment");
  const other = () => act("other", async () => { await fix.send(`/${r.id}/cancel`, { round: r.round }); fix.setDraft(p.id, { comment: [r.issues.join(", "), comment?.body].filter(Boolean).join(". ") }); });
  return (
    <div className="sos-fix-in pt-0!">
      <div className="flex items-center justify-between gap-3">
        <b className="text-[13.5px]" style={{ color: inkOf(r.provider) }}>{r.ai_name}{r.round > 1 ? ` · round ${r.round}` : ""}</b>
        {r.status !== "failed" && <span className="sos-fix-sub sos-tabular" aria-label="Time since the call">{span(start, now)}</span>}
      </div>
      {r.status === "failed" ? <Err>{r.error || "The call did not go through."}</Err> : r.status === "queued" ? <p className="sos-fix-box">Request saved. Paste the copied text in {ai?.product || r.ai_name}; it shows here when it arrives.</p> : (
        <ol className="sos-fix-steps">
          {steps.map((s, i) => { const state = i < nowAt ? "is-done" : i === nowAt ? "is-now" : ""; return (
            <li key={s.l} className={state} aria-current={i === nowAt ? "step" : undefined}><i>{i < nowAt && <Check className="w-3 h-3" />}</i>{i === 1 && nowAt === 1 ? "Waiting for it to arrive" : s.l}{i < nowAt && s.at && i > 0 && <time>{span(start, ms(s.at))}</time>}</li>); })}
        </ol>
      )}
      {self && !arrived && r.status === "called" && <p className="sos-fix-box">{r.ai_name} can't be woken. It looks by itself{ai?.last_check_at ? `; last time ${ago(ai.last_check_at)}` : ""}. {r.provider === "gemini" ? "It usually looks every 5 minutes between 8 am and midnight India time." : ""}</p>}
      {late && <p className="sos-fix-box is-warn">{r.ai_name} has not arrived yet. You can keep waiting, or:</p>}
      {silent && <p className="sos-fix-box is-warn">{r.ai_name} has been quiet for a while.</p>}
      {comment && <details><summary>Your request</summary><p className="sos-fix-round">{[r.issues.join(", "), comment.body].filter(Boolean).join(". ")}</p></details>}
      <Err>{error}</Err>
      {(late || silent || r.status === "failed" || r.status === "queued") && <div className="sos-fix-acts is-pair">
        {ai && ai.state !== "setup" && <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={() => act("again", () => fix.send(`/${r.id}/again`, {}))}>{busy === "again" ? <Spin /> : <RotateCcw />}{r.status === "queued" ? "Call it" : "Call again"}</button>}
        <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={copy}><Copy />Copy request</button>
        <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={other}>{busy === "other" ? <Spin /> : <PhoneCall />}Another AI</button>
        {r.status === "failed" && <button type="button" className="sos-fix-btn" onClick={goSettings}>Settings</button>}
      </div>}
      <button type="button" className="sos-fix-btn is-quiet" disabled={!!busy} onClick={() => act("cancel", () => fix.send(`/${r.id}/cancel`, { round: r.round }))}>{busy === "cancel" ? <Spin /> : <X />}Cancel</button>
    </div>
  );
};

/* ---------- the AI asks ---------- */
const Question: React.FC<CallAiPanelProps & { r: FixRequest }> = ({ fix, r }) => {
  const id = useId();
  const [text, setText] = useState("");
  const { busy, error, act } = useAct();
  const q = [...fix.messages].reverse().find((m) => m.request_id === r.id && m.type === "question");
  return (
    <div className="sos-fix-in pt-0!">
      <Presence r={r} />
      <label htmlFor={id} className="sos-fix-box text-[13.5px]! font-semibold">{q?.body || "Loading the question…"}</label>
      <textarea id={id} className="sos-fix-field" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer" />
      <Err>{error}</Err>
      <div className="sos-fix-acts is-pair">
        <button type="button" className="sos-fix-btn is-main" disabled={!text.trim() || !!busy} onClick={() => act("answer", () => fix.send(`/${r.id}/answer`, { round: r.round, comment: text }))}>{busy === "answer" && <Spin />}Send answer</button>
        <button type="button" className="sos-fix-btn is-quiet" disabled={!!busy} onClick={() => act("cancel", () => fix.send(`/${r.id}/cancel`, { round: r.round }))}>Cancel</button>
      </div>
    </div>
  );
};
const Presence: React.FC<{ r: FixRequest }> = ({ r }) => {
  const now = useNow(true);
  const here = now - ms(r.last_seen_at) < 90_000;
  return <p className="sos-fix-line"><span className="sos-fix-dot" style={here ? undefined : { background: "var(--sos-text-3)" }} aria-hidden="true" /><b style={{ color: "var(--sos-text-1)" }}>{here ? `${r.ai_name} is here` : `${r.ai_name} left`}</b>{!here && <span>It is called again when you answer.</span>}</p>;
};

/* ---------- C. suggestion ---------- */
const DOES = { remove: "Remove", swap: "Swap", add: "Add" } as const;
const Pic: React.FC<{ url?: string | null; type: string }> = ({ url, type }) => <span className="sos-fix-pic">{url && type === "image" ? <img src={url} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : url && type === "video" ? <video src={`${url}#t=0.1`} muted playsInline preload="metadata" /> : null}</span>;
/** What Accept changes besides the words. */
const More: React.FC<{ m: Proposal }> = ({ m }) => {
  const s = m.settings, rows: [string, string, string][] = [];
  if (s) {
    const val = (v: unknown) => String(v ?? "") || "None";
    if (s.names.model) rows.push(["Model", s.names.from_model || "None", `${s.names.model}${s.to.mcp && s.names.engine ? ` on ${s.names.engine}` : ""}`]);
    for (const [k, name] of [["aspect", "Shape"], ["duration", "Length"], ["resolution", "Quality"]] as const) if (k in s.to) rows.push([name, val(s.from[k]), val(s.to[k])]);
  }
  if (!rows.length && !m.references?.length) return null;
  return (
    <div className="grid gap-2">
      {rows.length > 0 && <div><span className="sos-fix-label">Runs with</span><dl className="sos-fix-more">{rows.map(([n, a, b]) => <div key={n}><dt>{n}</dt><dd><del>{a}</del><ArrowRight aria-label="becomes" /><b>{b}</b></dd></div>)}</dl></div>}
      {!!m.references?.length && <div><span className="sos-fix-label">References</span><ul className="sos-fix-refs">{m.references.map((c) => (
        <li key={c.key + c.action}>{c.action !== "add" && <Pic url={c.from?.url} type={c.type} />}{c.action === "swap" && <ArrowRight aria-hidden />}{c.action !== "remove" && <Pic url={c.to?.url} type={c.type} />}
          <span><b>{DOES[c.action]} @{c.key}</b><small>{c.why || (c.action === "remove" ? c.from?.label : c.to?.label) || ""}</small></span></li>))}</ul></div>}
    </div>
  );
};
const Diff: React.FC<{ from: string; to: string }> = ({ from, to }) => { const parts = useMemo(() => diffWords(from, to), [from, to]); return <DiffText parts={parts} />; };
const Changes: React.FC<{ m: Proposal; base?: { prompt: string; negative: string | null } }> = ({ m, base }) => {
  const [full, setFull] = useState(false);
  const from = base || { prompt: m.base_prompt, negative: m.base_negative };
  const neg = m.new_negative !== undefined && (m.new_negative || "") !== (from.negative || "");
  if (from.prompt.trim() === m.new_prompt.trim() && !neg) return <p className="sos-fix-sub">The text stays as it is.</p>;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="sos-fix-label mb-0!">Text</span>
        <span className="sos-fix-seg"><button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Changes</button><button type="button" aria-pressed={full} onClick={() => setFull(true)}>Full new text</button></span>
      </div>
      <div className="sos-fix-diff sos-scroll-thin" data-no-swipe tabIndex={0} role="region" aria-label={full ? "Full new text" : "Changes"}>
        {full ? <p className="text-[13px] leading-[1.75] whitespace-pre-wrap break-words">{m.new_prompt}</p> : <Diff from={from.prompt} to={m.new_prompt} />}
        {neg && <><p className="sos-fix-label mt-3">Negative</p>{full ? <p className="text-[13px] whitespace-pre-wrap break-words">{m.new_negative || "(empty)"}</p> : <Diff from={from.negative || ""} to={m.new_negative || ""} />}</>}
      </div>
    </div>
  );
};
const Suggestion: React.FC<CallAiPanelProps & { p: FixPrompt; r: FixRequest }> = ({ fix, p, r, onShowBeat, onShowPage, onChanged, toast, script }) => {
  const id = useId();
  const { busy, error, act, setError } = useAct();
  const [mode, setMode] = useState<"" | "redirect" | "refuse">("");
  const [text, setText] = useState("");
  const [now, setNow] = useState<{ hash: string; prompt: string; negative: string | null } | null>(null); // the prompt as it is, when it changed meanwhile
  const [changed, setChanged] = useState(false);
  const msg = [...fix.messages].reverse().find((m) => m.request_id === r.id && m.type === "proposal" && m.round === r.round);
  const m = msg?.proposal;
  if (!m) return <div className="sos-fix-in pt-0!"><p className="sos-fix-sub">Loading the suggestion…</p></div>;
  const accept = (hash: string, force = false) => act("accept", async () => {
    try {
      const out = await fix.send(`/${r.id}/accept`, { round: r.round, hash, force });
      toast(out.revision ? `${p.code}: applied as revision ${out.revision}` : `${p.code}: applied`, "success"); onChanged();
    } catch (e: any) {
      if (!/changed since/i.test(e?.message || "")) throw e;
      setNow(null); setChanged(true); onChanged();
    }
  });
  const compare = () => act("compare", async () => {
    // The text and its fingerprint come together: an edit after this makes Accept refuse again.
    setNow(await fix.send(`/${r.id}/compare`, {}));
  });
  const redirect = (comment: string) => act("redirect", () => fix.send(`/${r.id}/redirect`, { round: r.round, comment }));
  return (
    <>
      <div className="sos-fix-in pt-0!">
        <Presence r={r} />
        <p className="text-[14px] font-semibold leading-snug" style={{ overflowWrap: "anywhere" }}>{msg.body}</p>
        <div className="sos-fix-find grid gap-3">
          {AREAS.map(([area, label]) => { const fs = m.findings.filter((f) => f.area === area); return fs.length ? (
            <div key={area}><h4>{label}</h4><ul>{fs.map((f, i) => (
              <li key={i}>{f.text}{f.quote && <q>{f.quote}</q>}
                {(f.beat || f.page) && <span className="flex flex-wrap items-center gap-x-3">
                  {f.beat && (script?.beats.some((b) => b.id === f.beat) ? <button type="button" className="sos-fix-link" onClick={() => onShowBeat(f.beat!)}>{f.beat}</button> : <span className="sos-fix-sub">{f.beat}</span>)}
                  {f.page && (script?.file_path ? <button type="button" className="sos-fix-link" onClick={() => onShowPage(f.page!)}>Page {f.page}</button> : <span className="sos-fix-sub">Page {f.page}</span>)}
                </span>}
              </li>))}</ul></div>) : null; })}
        </div>
        <More m={m} />
        <Changes m={m} base={now || undefined} />
        {m.for_owner.length > 0 && <div className="sos-fix-box"><b>For you to decide</b><ul className="mt-1 list-disc ps-4">{m.for_owner.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        <History fix={fix} r={r} />
      </div>
      <div className="sos-fix-bar">
        <Err>{error}</Err>
        {changed ? <>
          <p className="sos-fix-box is-warn">This prompt changed since the suggestion.{now ? " Above you see what would change in the text as it is now." : ""}</p>
          <div className="sos-fix-acts">
            <button type="button" className="sos-fix-btn is-main" disabled={!!busy} onClick={() => redirect("The prompt changed since your suggestion. Read the new text and suggest again on it.")}>{busy === "redirect" && <Spin />}Ask {r.ai_name} to redo it</button>
            {now ? <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={() => accept(now.hash, true)}>{busy === "accept" && <Spin />}Apply anyway</button>
              : <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={compare}>{busy === "compare" && <Spin />}Compare and apply anyway</button>}
          </div>
        </> : <>
          {mode && <div className="grid gap-2">
            <label className="sos-fix-label mb-0!" htmlFor={id}>{mode === "redirect" ? "What should it do differently?" : "Why? (optional)"}</label>
            <textarea id={id} className="sos-fix-field" rows={mode === "redirect" ? 3 : 2} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
            <div className="sos-fix-acts is-pair">
              {mode === "redirect" ? <button type="button" className="sos-fix-btn is-main" disabled={!text.trim() || !!busy} onClick={() => redirect(text)}>{busy === "redirect" ? <Spin /> : <CornerDownRight />}Send</button>
                : <button type="button" className="sos-fix-btn is-main" disabled={!!busy} onClick={() => act("refuse", () => fix.send(`/${r.id}/refuse`, { round: r.round, comment: text }))}>{busy === "refuse" && <Spin />}Refuse fix</button>}
              <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={() => { setMode(""); setText(""); setError(""); }}><ArrowLeft aria-hidden className="w-4 h-4" /> Back</button>
            </div>
          </div>}
          {mode !== "refuse" && <div className="sos-fix-acts is-decide">
            <button type="button" className={`sos-fix-btn ${mode ? "" : "is-main"}`} disabled={!!busy} onClick={() => accept(m.base_hash)}>{busy === "accept" ? <Spin /> : <Check />}Accept and apply</button>
            {!mode && <><button type="button" className="sos-fix-btn" disabled={!!busy} onClick={() => setMode("redirect")}>Redirect</button>
            <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={() => setMode("refuse")}>Refuse</button></>}
          </div>}
        </>}
      </div>
    </>
  );
};
const History: React.FC<{ fix: AiFix; r: FixRequest }> = ({ fix, r }) => {
  const past = fix.messages.filter((m) => m.request_id === r.id && !(m.type === "proposal" && m.round === r.round));
  if (!past.length) return null;
  return <details><summary>{r.round > 1 ? "Earlier rounds" : "Your request"}</summary>{past.map((m) => <Round key={m.id} m={m} r={r} />)}</details>;
};
const Round: React.FC<{ m: FixMessage; r: FixRequest }> = ({ m, r }) => (
  <div className="sos-fix-round"><b>{m.author === "ai" ? r.ai_name : "You"} · round {m.round}</b><p>{m.body || (m.round === 1 ? r.issues.join(", ") : "")}</p>
    {m.proposal && <details><summary>See that suggestion</summary><More m={m.proposal} /><Changes m={m.proposal} /></details>}
  </div>
);

/* ---------- D. finished ---------- */
const Applied: React.FC<CallAiPanelProps & { p: FixPrompt; r: FixRequest; onAnother: () => void }> = ({ fix, p, r, onAnother, onChanged, toast }) => {
  const { busy, error, act } = useAct();
  const [undone, setUndone] = useState(false);
  const m = [...fix.messages].reverse().find((x) => x.request_id === r.id && x.type === "proposal")?.proposal;
  const words = !m || m.new_prompt.trim() !== m.base_prompt.trim() || (m.new_negative !== undefined && (m.new_negative || "") !== (m.base_negative || "")), more = !!(m?.settings || m?.references?.length);
  const latest = !undone && p.revision === r.applied_revision && !p.current_version;
  const undo = () => act("undo", async () => {
    if (more) await fix.send(`/${r.id}/undo_more`, {});
    if (words) {
      const { error: e } = await supabase.rpc("studio_restore_prompt_version", { p_prompt: p.id, p_version: r.previous_version });
      if (e) throw new Error("Could not undo the text. Pick the version on the prompt card.");
    }
    setUndone(true); toast(`${p.code} is back as it was`, "success"); onChanged();
  });
  return (
    <div className="sos-fix-in pt-0!">
      <p className="sos-fix-box text-[13.5px]! font-semibold" role="status" style={{ background: "color-mix(in srgb, var(--ai) 14%, transparent)" }}>{undone || (p.current_version && p.current_version === r.previous_version) ? "Undone. Everything is back as it was." : words ? `Applied as revision ${r.applied_revision}, by ${r.ai_name}` : `Applied, by ${r.ai_name}`}</p>
      {m && !undone && <More m={m} />}
      <Err>{error}</Err>
      <div className="sos-fix-acts is-pair">
        {latest && r.previous_version ? <button type="button" className="sos-fix-btn" disabled={!!busy} onClick={undo}>{busy === "undo" ? <Spin /> : <Undo2 />}Undo</button> : null}
        <button type="button" className="sos-fix-btn is-main" onClick={() => { fix.setDraft(p.id, { comment: "" }); onAnother(); }}>Fix another</button>
      </div>
    </div>
  );
};
