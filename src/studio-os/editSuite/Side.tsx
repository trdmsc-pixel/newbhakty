/** The panels of Edit Suite around the video: the brief, the plan, the work as it goes, the result, and the Mac that does it. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Circle, CircleDashed, Copy, Download, HardDrive, Laptop, Loader2, Plus, Power, TriangleAlert, X } from "lucide-react";
import { askConfirm } from "../../components/ConfirmDialog";
import { copyText, Modal, portalRoot } from "../components/GoogleDrive";
import { AI_STATE, called, clock, editorsReady, fromDrive, NAMES, running, seenAt, send, size, STEPS, type Job, type Mac, type GeminiLink, type NovaLink, type Note, type Options, type State, type Usage, type UsageWindow, type Version } from "./data";
import { FilmStrip } from "./Marks";
import { about, farOf } from "./progress";
import { timeLeft } from "./watch";
import { onNova, PlaceChoice, Quiet } from "./Nova";
import { placeOf, type Place } from "./novaRules";

type Say = (text: string, kind?: string) => void;
/** Runs one action at a time and says what went wrong. */
export function useAct(say: Say, load: () => Promise<unknown>) {
  const [busy, setBusy] = useState("");
  const act = async (name: string, f: () => Promise<unknown>) => { if (busy) return false; setBusy(name); try { await f(); await load(); return true; } catch (e: any) { say(e.message, "warn"); return false; } finally { setBusy(""); } };
  return { busy, act };
}
const Wait = () => <Loader2 className="animate-spin" aria-hidden />;
const Chips: React.FC<{ label: string; all: [string, string][]; on: string[]; many?: boolean; off?: string[]; hint?: string; onChange: (v: string[]) => void }> = ({ label, all, on, many, off = [], hint, onChange }) => (
  <div className="es-field" role="group" aria-label={label}><span>{label}</span>
    <div className="es-chips">{all.map(([v, name]) => <button key={v} type="button" aria-pressed={on.includes(v)} disabled={off.includes(v)} onClick={() => onChange(many ? (on.includes(v) ? on.filter((x) => x !== v) : [...on, v]) : [v])}>{name}</button>)}</div>
    {hint && <small>{hint}</small>}
  </div>
);

/** How much of Claude's limits is left, as the Mac last saw it. A number whose limit has started again since is not shown. */
export const ClaudeLeft: React.FC<{ macs: Mac[] }> = ({ macs }) => {
  const u = macs.map((m) => m.usage?.claude).filter((x): x is Usage => Boolean(x)).sort((a, b) => b.at.localeCompare(a.at))[0];
  const row = (name: string, w: UsageWindow | undefined, hours: number) => {
    if (!w) return null;
    const until = w.resetsAt ? Date.parse(w.resetsAt) : 0, over = Date.now() > (until || Date.parse(u!.at) + hours * 36e5), left = Math.max(0, Math.round(100 - w.usedPercent));
    const when = until ? new Date(until).toLocaleString([], hours > 24 ? { weekday: "short", hour: "numeric", minute: "2-digit" } : { hour: "numeric", minute: "2-digit" }) : "";
    return <div key={name} className="es-left-row"><span>{name}</span><b>{over ? "Started again" : `${left}% left`}</b>{!over && <i className="es-bar" aria-hidden><b style={{ transform: `scaleX(${left / 100})` }} /></i>}<small>{over ? "A new number comes with the next Claude edit" : when ? `Starts again ${when}` : "Reset time not known"}</small></div>;
  };
  return <section className="es-usage" aria-label="Claude's limits"><h3>Claude's limits</h3>{u ? <>{row("5 hours", u.fiveHour, 5)}{row("Week", u.week, 168)}<small>Your whole Claude account, updated {new Date(u.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</small></> : <p>Appears after the first Claude edit</p>}</section>;
};
/** Codex can always be asked for and waits for its Mac. Claude can be chosen once a Mac says it is ready. */
const EditorChoice: React.FC<{ macs: Mac[]; nova: NovaLink; gemini?: GeminiLink; on: string; onChange: (v: string) => void; onConnect: () => void }> = ({ macs, nova, gemini, on, onChange, onConnect }) => {
  const ready = editorsReady(macs), all = ["codex", "claude", "gemini", "nova"], off = all.filter((k) => (k === "nova" ? !nova.connected : k === "gemini" ? !gemini?.connected : k !== "codex" && !ready.includes(k)));
  const why = (k: string) => (k === "gemini" ? "Not connected yet" : k === "nova" ? "Not connected yet" : k === "claude" && macs[0]?.ais[k] && macs[0].ais[k] !== "ready" ? AI_STATE[macs[0].ais[k]] || "Not ready on the Mac" : AI_STATE.not_supported_yet);
  return <><Chips label="Editor" all={all.map((k): [string, string] => [k, NAMES[k]])} on={[on]} off={off} hint={off.map((k) => `${NAMES[k]}: ${why(k).toLowerCase().replace("the mac", "the Mac")}`).join(". ")} onChange={([v]) => onChange(v)} />{!nova.connected && <button type="button" className="es-btn es-wide es-under" onClick={onConnect}>Connect Nova</button>}</>;
};

export interface Draft { brief: string; options: Options; editor?: string; place?: Place }
export const EMPTY: Draft = { brief: "", options: { style: "Academy", captions: ["hinglish", "english"], shapes: ["16:9"] } };
export const Brief: React.FC<{ macs: Mac[]; nova: NovaLink; gemini?: GeminiLink; onConnect: () => void; bytes: number; keep: string; from?: Job | null; footage: number; busy: string; onStart: (d: Draft) => Promise<boolean>; onBack?: () => void }> = ({ macs, nova, gemini, onConnect, bytes, keep, from, footage, busy, onStart, onBack }) => {
  const [d, setD] = useState<Draft>(() => { try { const x = JSON.parse(localStorage.getItem(keep) || ""); if (x?.options?.shapes) return x; } catch { /* a new one */ } return from ? { brief: from.brief, options: from.options, editor: from.editor, place: from.nova?.place } : EMPTY; });
  const editor = d.editor === "claude" && editorsReady(macs).includes("claude") ? "claude" : d.editor === "nova" && nova.connected ? "nova" : d.editor === "gemini" && gemini?.connected ? "gemini" : "codex", place = placeOf(d.place, bytes);
  useEffect(() => { try { localStorage.setItem(keep, JSON.stringify(d)); } catch { /* private mode */ } }, [d, keep]);
  const o = d.options, set = (x: Partial<Options>) => setD((p) => ({ ...p, options: { ...p.options, ...x } }));
  const missing = !footage ? "Add footage first" : !d.brief.trim() ? "Write the brief first" : !o.shapes.length ? "Choose a shape first" : "";
  return (
    <form className="es-brief" onSubmit={async (e) => { e.preventDefault(); if (!missing && await onStart({ ...d, editor, place })) { try { localStorage.removeItem(keep); } catch { /* */ } } }}>
      <div className="es-head-row"><h2>Brief</h2>{onBack && <button type="button" className="es-icon" aria-label="Close the brief" onClick={onBack}><X /></button>}</div>
      <p className="es-lead">The files of this episode go to the editor with this brief</p>
      <div className="es-halves"><div>
      <label className="es-field"><span>What should this edit do?</span><textarea rows={6} maxLength={20000} value={d.brief} onChange={(e) => setD((p) => ({ ...p, brief: e.target.value }))} placeholder="The one idea to teach, what must stay, what to leave out" /></label>
      </div><div>
      <Chips label="Style" all={[["Academy", "Academy"], ["From references", "From references"], ["New", "New"]]} on={[o.style || "Academy"]} onChange={([v]) => set({ style: v })} />
      <Chips label="Captions" many all={[["hinglish", "Hinglish"], ["english", "English"], ["hindi", "Hindi"]]} on={o.captions} hint={o.captions.length > 1 ? "One video is made for each language" : undefined} onChange={(v) => set({ captions: v })} />
      <Chips label="Speech" all={[["", "Automatic"], ["hi", "Hindi or Hinglish"], ["en", "English"]]} on={[o.speech || ""]} onChange={([v]) => set({ speech: (v || undefined) as Options["speech"] })} />
      <Chips label="Shape" many all={[["16:9", "16:9"], ["9:16", "9:16"], ["1:1", "1:1"]]} on={o.shapes} onChange={(v) => set({ shapes: v })} />
      <EditorChoice macs={macs} nova={nova} gemini={gemini} onConnect={onConnect} on={editor} onChange={(v) => setD((p) => ({ ...p, editor: v }))} />
      {editor === "gemini" && <p className="es-said">{gemini?.online ? "Gemini edits on your Mac, through Antigravity" : "Your Mac is off or asleep. Gemini starts when it is back"}</p>}
      {editor === "nova" && <PlaceChoice macs={macs} bytes={bytes} on={place} onChange={(v) => setD((p) => ({ ...p, place: v }))} />}
      {editor === "claude" && <ClaudeLeft macs={macs} />}
      <label className="es-switch"><span><b>Folder for Premiere Pro</b><small>Adds a large file, about 1 GB for 3 minutes</small></span><input type="checkbox" role="switch" checked={Boolean(o.premiere)} onChange={(e) => set({ premiere: e.target.checked || undefined })} /></label>
      </div></div>
      <button type="submit" className="es-btn es-main es-wide es-act" disabled={Boolean(missing || busy)}>{busy === "start" ? <Wait /> : null}{missing || "Start edit"}</button>
    </form>
  );
};

export const PlanView: React.FC<{ macs: Mac[]; act: (name: string, f: () => Promise<unknown>) => Promise<boolean>; job: Job; busy: string; seek: (t: number) => void; onAnswer: (yes: boolean, note: string) => Promise<boolean>; onStop: () => void }> = ({ macs, act, job, busy, seek, onAnswer, onStop }) => {
  const [writing, setWriting] = useState(false), [text, setText] = useState(""), off = Boolean(busy || job.plan_answer);
  useEffect(() => { setWriting(false); setText(""); }, [job.id, job.plan_round]);
  return (
    <>
      <h2>Plan to approve</h2><p className="es-lead">{job.plan_answer ? `Your answer is on its way to ${called(job.editor) ? NAMES[job.editor] : "the Mac"}` : "Nothing is built or rendered until you approve"}</p>
      {onNova(job) && <p className="es-said">{onNova(job)}</p>}
      <Quiet job={job} macs={macs} busy={busy} act={act} />
      <ol className="es-notes">{job.plan!.scenes.map((s, i) => <li key={i}><button type="button" onClick={() => seek(s.at)}><time>{clock(s.at)}</time><span>{s.title}</span></button></li>)}</ol>
      {job.plan!.notes && <p className="es-said">{job.plan!.notes}</p>}
      {writing ? <form className="es-add" onSubmit={async (e) => { e.preventDefault(); if (text.trim()) await onAnswer(false, text); }}><label><span>What should change?</span><textarea autoFocus rows={4} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /></label><div className="es-two"><button type="button" className="es-btn" onClick={() => setWriting(false)}>Cancel</button><button type="submit" className="es-btn es-main" disabled={off || !text.trim()}>{busy === "answer" ? <Wait /> : null}Ask for changes</button></div></form>
        : <div className="es-stack es-two es-act"><button type="button" className="es-btn" disabled={off} onClick={() => setWriting(true)}>Ask for changes</button><button type="button" className="es-btn es-main" disabled={off} onClick={() => onAnswer(true, "")}>{busy === "answer" ? <Wait /> : null}Approve plan</button></div>}
      <button type="button" className="es-quiet" onClick={onStop}>Stop edit</button>
    </>
  );
};

export const Progress: React.FC<{ state: State; macs: Mac[]; act: (name: string, f: () => Promise<unknown>) => Promise<boolean>; job: Job; mac?: Mac; busy: string; onStop: () => void }> = ({ state: s, macs, act, job, mac, busy, onStop }) => {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const at = STEPS.findIndex((s) => s.ids.includes(job.stage || "files")), now = STEPS[at] || STEPS[0], away = mac && !mac.online;
  const data = job.stage === "files" || job.stage === "save", count = job.total ? (data ? `${job.done || 0} of ${job.total} MB` : `${job.done || 0} of ${job.total}`) : "";
  const got = s.got || Date.now(), usual = s.usual?.[job.editor] || {}, far = farOf(job, usual, s.now ? Date.parse(s.now) : got), left = away ? null : timeLeft(far.left, got), stepLeft = away ? null : timeLeft(far.stepLeft, got);
  return (
    <>
      <h2>{job.status === "claimed" ? "Starting" : now.now}</h2>
      <p className="es-lead">{away ? `${mac.name} is out of reach. The edit carries on when it is back.` : `Started ${job.started_at ? new Date(job.started_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "now"}${mac ? ` on ${mac.name}` : onNova(job) ? `, ${onNova(job)}` : ""}`}</p>
      <Quiet job={job} macs={macs} busy={busy} act={act} />
      <div className="es-far"><b>{far.pct}%</b><span>{left !== null ? `About ${about(left)} left` : away ? "Waiting for the Mac" : "Time left shows once an earlier edit is known"}</span><FilmStrip far={far} state={away ? "wait" : "live"} label="The whole edit" /></div>
      <ol className="es-steps">{STEPS.map((s, i) => {
        const x = s.ids.map((k) => job.steps[k]).filter(Boolean), state = i === at ? "now" : i < at ? "done" : "next";
        const sum = x.reduce((n, t) => n + (Date.parse(t.to || new Date().toISOString()) - Date.parse(t.from)), 0);
        return <li key={s.label} data-state={state} aria-current={state === "now" ? "step" : undefined}>{state === "done" ? <Check aria-label="Done" /> : state === "now" ? <CircleDashed aria-label="Now" /> : <Circle aria-label="Next" />}
          <span>{s.label}{state === "now" && <>{job.total ? <i className="es-bar" role="progressbar" aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.done || 0}><b style={{ transform: `scaleX(${(job.done || 0) / job.total})` }} /></i> : null}{(job.message || count || stepLeft !== null) && <small>{[job.message, job.message?.includes(" of ") && !data ? "" : count, stepLeft !== null ? `${about(stepLeft)} left` : ""].filter(Boolean).join(", ")}</small>}</>}</span>
          {state !== "next" && x.length > 0 ? <time>{clock(sum / 1000)}</time> : state === "next" && usual[s.ids[0]] ? <time>about {about(usual[s.ids[0]])}</time> : null}</li>;
      })}</ol>
      {job.editor === "claude" && mac && <ClaudeLeft macs={[mac]} />}
      <button type="button" className="es-btn es-wide es-act" disabled={Boolean(busy)} onClick={onStop}>{busy === "stop" ? <Wait /> : null}Stop edit</button>
    </>
  );
};

export const Queue: React.FC<{ job: Job; state: State; busy: string; onTell: (on: boolean) => void; onStop: () => void; onPair: () => void }> = ({ job, state, busy, onTell, onStop, onPair }) => {
  const mac = state.macs[0], on = state.macs.some((m) => m.online);
  const why = !mac ? "Connect a Mac and the edit starts by itself." : !on ? `The edit is saved. It starts by itself when ${mac.name} is back online.` : job.waits_for ? `${job.waits_for}. The edit starts by itself when this is solved.` : state.queue_elsewhere ? "Another edit is under way. This one is next in line." : "The Mac takes the job within a few seconds.";
  return (
    <>
      <h2>{on && !job.waits_for ? "In the queue" : "Waiting for your Mac"}</h2><p className="es-lead">{why}</p>
      <div className="es-stack">
        {!mac && <button type="button" className="es-btn es-main es-wide" onClick={onPair}>Connect a Mac</button>}
        <button type="button" className="es-btn es-wide" aria-pressed={job.tell_start} disabled={Boolean(busy)} onClick={() => onTell(!job.tell_start)}>{job.tell_start ? <><Check aria-hidden />You will be told</> : "Tell me when it starts"}</button>
        <button type="button" className="es-btn es-wide" disabled={Boolean(busy)} onClick={onStop}>Take it out of the queue</button>
      </div>
    </>
  );
};

export const Failed: React.FC<{ job: Job; busy: string; last?: number; onLast: () => void; onAgain: () => void; onNew: () => void }> = ({ job, busy, last, onLast, onAgain, onNew }) => (
  <>
    <h2>The edit stopped</h2>
    <p className="es-warn"><TriangleAlert aria-hidden /><span>{job.error || (called(job.editor) ? `${NAMES[job.editor]} did not say why.` : "The helper did not say why.")}</span></p>
    <p className="es-lead">Your footage in Drive is untouched</p>
    <div className="es-stack"><button type="button" className="es-btn es-main es-wide" disabled={Boolean(busy)} onClick={onAgain}>{busy === "again" ? <Wait /> : null}Start it again</button><button type="button" className="es-btn es-wide" onClick={onNew}>Change the brief</button>{last ? <button type="button" className="es-btn es-wide" onClick={onLast}>Show version {last}</button> : null}</div>
  </>
);

const what = (v: Version, videos: Version[]) => { const lang = v.language ? NAMES[v.language] : "video"; return videos.filter((x) => x.language === v.language).length > 1 ? `${lang}, ${v.shape}` : lang; };
export const Ready: React.FC<{ macs: Mac[]; nova: NovaLink; gemini?: GeminiLink; job: Job; files: Version[]; notes: Note[]; email?: string; next: number | null; busy: string; time: () => number; seek: (t: number) => void; act: (name: string, f: () => Promise<unknown>) => Promise<boolean> }> = ({ macs, nova, gemini, job, files, notes, email, next, busy, time, seek, act }) => {
  const ready = editorsReady(macs), [with_, setWith] = useState(job.editor), editor = (with_ === "claude" && !ready.includes("claude")) || (with_ === "nova" && !nova.connected) || (with_ === "gemini" && !gemini?.connected) ? "codex" : with_, [wish, setWish] = useState<Place | undefined>(job.nova?.place), place = placeOf(wish, job.source_bytes);
  const said: string[] = [...new Set<string>(files.flatMap((f) => (called(f.checks.by || "") ? f.checks.said || [] : [])))], seen = files.find((f) => f.checks.seen)?.checks.seen, theirs = files.find((f) => called(f.checks.by || ""))?.checks.by;
  const videos = files.filter((f) => f.kind === "video"), subs = files.filter((f) => f.kind === "subtitles"), premiere = files.find((f) => f.kind === "premiere"), project = files.find((f) => f.kind === "project");
  const warn: string[] = [...new Set<string>(videos.flatMap((v) => (v.checks.warnings || []).map((w) => (videos.length > 1 ? `${what(v, videos)}: ${w}` : w))))], ask: string[] = [...new Set<string>(videos.flatMap((v) => v.checks.ask || []))], not: string[] = [...new Set<string>(videos.flatMap((v) => v.checks.notChecked || []))];
  const [adding, setAdding] = useState<number | null>(null), [text, setText] = useState(""), box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (adding !== null) box.current?.focus(); }, [adding]);
  const open = notes.filter((n) => !n.done);
  const add = async () => { if (text.trim() && await act("note", () => send("note", { job_id: job.id, at: adding, text }))) { setText(""); setAdding(null); } };
  const Get: React.FC<{ v: Version; main?: boolean; children: React.ReactNode }> = ({ v, main, children }) => <a className={`es-btn es-wide${main ? " es-main" : ""}`} href={fromDrive(v.drive_file_id, email)} target="_blank" rel="noreferrer"><Download aria-hidden /><span>{children}</span><small>{size(v.size)}</small></a>;
  return (
    <>
      <div className="es-halves"><div>
      <h2>Version {job.number} is ready</h2>
      <p className="es-lead">Saved in Drive, 05 Exports. Read the captions before you publish.</p>
      {theirs && <p className="es-said"><b>Checked by {NAMES[theirs]}</b>{"\n"}{said.length ? said.join("\n") : `${NAMES[theirs]} did not say what it checked`}{seen ? `\n\nSeen by Studio OS: ${seen[0].toLowerCase()}${seen.slice(1)}` : ""}</p>}
      {(warn.length > 0 || ask.length > 0) && <div className="es-warn"><TriangleAlert aria-hidden /><span>{[...ask, ...warn].map((w) => <React.Fragment key={w}>{w}<br /></React.Fragment>)}</span></div>}
      {not.length > 0 && <p className="es-said">Not checked{theirs ? "" : " by the Mac"}: {not.map((n, i) => (i ? n.toLowerCase() : n)).join(", ")}</p>}
      <div className="es-stack">
        {videos.map((v, i) => <Get key={v.id} v={v} main={!i}>Download {what(v, videos)}</Get>)}
        {premiere && <Get v={premiere}>Folder for Premiere Pro</Get>}
      </div>
      {(subs.length > 0 || project) && <p className="es-more">{subs.map((v) => <a key={v.id} href={fromDrive(v.drive_file_id, email)} target="_blank" rel="noreferrer">{what(v, subs)} subtitles</a>)}{project && <a href={fromDrive(project.drive_file_id, email)} target="_blank" rel="noreferrer">Project files</a>}</p>}
      </div><div>
      <div className="es-head-row es-gap"><h2>Notes</h2><button type="button" className="es-icon" aria-label="Add a note at this moment" onClick={() => setAdding(Math.round(time() * 10) / 10)}><Plus /></button></div>
      {adding !== null && <form className="es-add" onSubmit={(e) => { e.preventDefault(); void add(); }}><label><span>Note at {clock(adding)}</span><textarea ref={box} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void add(); } if (e.key === "Escape") setAdding(null); }} /></label><div className="es-two"><button type="button" className="es-btn" onClick={() => setAdding(null)}>Cancel</button><button type="submit" className="es-btn es-main" disabled={!text.trim() || Boolean(busy)}>Save note</button></div></form>}
      {!notes.length && adding === null && <p className="es-lead">Stop the video where something should change and press plus</p>}
      <ul className="es-notes">{notes.map((n) => <li key={n.id} data-done={n.done || undefined}><button type="button" onClick={() => seek(n.at)}><time>{clock(n.at)}</time><span>{n.text}</span></button><button type="button" className="es-icon" aria-pressed={n.done} aria-label={n.done ? "Open this note again" : "Mark as done"} onClick={() => act("note", () => send("note-change", { id: n.id, done: !n.done }))}><Check /></button></li>)}</ul>
      {next !== null && open.length > 0 && (ready.includes("claude") || nova.connected || gemini?.connected) && <Chips label="Editor for the next version" all={["codex", "claude", "gemini", "nova"].filter((k) => k === "codex" || (k === "nova" ? nova.connected : k === "gemini" ? !!gemini?.connected : ready.includes(k))).map((k): [string, string] => [k, NAMES[k]])} on={[editor]} onChange={([v]) => setWith(v)} />}
      {next !== null && open.length > 0 && editor === "nova" && <PlaceChoice macs={macs} bytes={job.source_bytes} on={place} onChange={setWish} />}
      {(job.editor === "claude" || (next !== null && open.length > 0 && editor === "claude")) && <ClaudeLeft macs={macs} />}
      {next !== null && open.length > 0 && <button type="button" className="es-btn es-wide" disabled={Boolean(busy)} onClick={() => act("next", () => send("next", { job_id: job.id, editor, ...(editor === "nova" ? { place } : {}) }))}>{busy === "next" ? <Wait /> : null}Make version {next} from {open.length === 1 ? "this note" : `these ${open.length} notes`}</button>}
      </div></div>
    </>
  );
};

/* ---------- the Mac ---------- */
export const MacBox: React.FC<{ macs: Mac[]; onPair: () => void; act: (name: string, f: () => Promise<unknown>) => Promise<boolean> }> = ({ macs, onPair, act }) => (
  <>
    {!macs.length && <section className="es-mac es-none" id="es-mac">
      <div className="es-head-row"><h2>Editing Mac</h2></div>
      <p className="es-lead">No Mac is connected. Edits wait in the queue until one is.</p><button type="button" className="es-btn" onClick={onPair}>Connect a Mac</button>
    </section>}
    {macs.map((m, i) => {
      const power = !m.online || !m.power ? "Not known" : m.power === "plugged_in" ? "Plugged in" : `On battery${/\d+/.test(m.power) ? `, ${/\d+/.exec(m.power)![0]}%` : ""}`;
      return <React.Fragment key={m.id}>
        <section className="es-mac" id={i ? undefined : "es-mac"}>
          <div className="es-head-row"><h2>Editing Mac</h2>{!i && <button type="button" className="es-icon" aria-label="Connect another Mac" title="Connect another Mac" onClick={onPair}><Plus /></button>}</div>
          <dl>
            <div><dt><i className="es-dot" data-on={m.online || undefined} /><span>{m.name}</span></dt><dd>{m.online ? "Online" : seenAt(m.last_seen)}</dd></div>
            <div><dt><HardDrive aria-hidden /><span>Free space</span></dt><dd>{m.free_bytes == null ? "Not known" : size(m.free_bytes)}</dd></div>
            <div><dt><Power aria-hidden /><span>Power</span></dt><dd>{power}</dd></div>
          </dl>
          <button type="button" className="es-quiet" onClick={async () => { if (await askConfirm(`Remove ${m.name} from Edit Suite? It can no longer take edits until you connect it again. Nothing on the Mac or in Drive is deleted.`)) void act("mac", () => send("unpair", { id: m.id })); }}>Remove this Mac</button>
        </section>
        <section className="es-mac es-ais">
          <div className="es-head-row"><h2>{macs.length > 1 ? `Editors on ${m.name}` : "Editors on this Mac"}</h2></div>
          <dl>{["codex", "claude"].map((k) => <div key={k}><dt><i className="es-dot" data-on={(m.online && m.ais[k] === "ready") || undefined} data-none={m.ais[k] !== "ready" || !m.online || undefined} /><span>{NAMES[k]}</span></dt><dd>{m.ais[k] ? AI_STATE[m.ais[k]] || "Not ready" : "Not known"}</dd></div>)}</dl>
        </section>
      </React.Fragment>;
    })}
  </>
);
export const PairDialog: React.FC<{ macs: Mac[]; load: () => Promise<unknown>; say: Say; onClose: () => void }> = ({ macs, load, say, onClose }) => {
  const [code, setCode] = useState<{ code: string; until: string } | null>(null), [error, setError] = useState("");
  const before = useMemo(() => new Set(macs.map((m) => m.id)), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { send("pair").then(setCode, (e) => setError(e.message)); }, []);
  useEffect(() => { const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [load]);
  const fresh = macs.find((m) => !before.has(m.id));
  useEffect(() => { if (fresh) { say(`${fresh.name} is connected`, "success"); onClose(); } }, [fresh?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = code ? `node helper.mjs pair ${window.location.origin} ${code.code}` : "";
  return createPortal(<Modal title="Connect a Mac" onClose={onClose}><div className="es es-pair">
    {error ? <p className="es-warn"><TriangleAlert aria-hidden /><span>{error}</span></p> : !code ? <p className="es-lead"><Wait /></p> : <>
      <p className="es-lead">Paste this code into the Claude chat on your Mac that set up the helper. You do this once. After that the Mac connects by itself. The code works until {new Date(code.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>
      <output aria-label="Pairing code">{code.code}</output>
      <div className="es-two"><button type="button" className="es-btn es-main" onClick={async () => say((await copyText(code.code)) ? "Code copied" : "Could not copy", "success")}><Copy aria-hidden />Copy code</button><button type="button" className="es-btn" onClick={async () => say((await copyText(line)) ? "Command copied" : "Could not copy", "success")}><Laptop aria-hidden />Copy command</button></div>
      <p className="es-lead">The command is only for Terminal, in the folder of the helper.</p>
      <p className="es-lead">Do not send the code to anyone else. This window closes by itself when the Mac is connected.</p></>}
  </div></Modal>, portalRoot());
};

export async function stopJob(job: Job, act: (name: string, f: () => Promise<unknown>) => Promise<boolean>) {
  if (running(job) && !await askConfirm("Stop this edit? What was made so far is not saved in Drive. Your footage stays.")) return;
  await act("stop", () => send("stop", { job_id: job.id }));
}
