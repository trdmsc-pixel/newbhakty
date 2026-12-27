/**
 * The client's workspace: everything the studio sent for one project, in one place.
 *   List  — what waits for the client first, then what is with the studio, then shared, final and approved work.
 *   Stage — the picked piece, large, with its versions, the decision and the conversation beside it.
 *   Changes — each change the client asked for and how far the studio is with it.
 * It only shows and picks; approving, asking for changes and commenting stay in the components that already do it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Clapperboard, Download, FileText, GitPullRequestArrow, ListChecks, Loader2, Maximize2, Search } from "lucide-react";
import { supabase } from "./portalSupabase";
import { ReviewMedia, fmtTime, parseMedia } from "../review/ReviewMedia";
import { AssetReview, AssetViewer, ChangeRequestsCard, Img, KIND_LABEL, StepsCtx, ASSET_STATUS, isImg, resolvePortalUrl, saveFile, type PAsset, type PChange, type PVersion } from "./PortalProduction";
import { CHANGE_STEPS, DESK_GROUPS, STEP_AT, STEP_LABEL, changesOf, deskItems, type Change, type DeskItem, type DFeedback, type DFile, type DGate, type DRevision, type DTask } from "./desk";
import "./portal-desk.css";

const day = (d: string) => { const x = new Date(d.length === 10 ? `${d}T00:00:00` : d); return isNaN(x.getTime()) ? "" : x.toLocaleDateString([], { day: "numeric", month: "short" }); };

/** All shared work and all changes of every project, kept fresh while the page is open. */
export function useDesk(on: boolean, base: { gates: DGate[]; files: DFile[]; tasks: DTask[]; revisions: DRevision[] }, refreshKey: number) {
  const [more, setMore] = useState<{ assets: PAsset[]; versions: PVersion[]; scope: PChange[]; feedback: DFeedback[] }>({ assets: [], versions: [], scope: [], feedback: [] });
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    if (!supabase || !on) return;
    const [a, v, s, f] = await Promise.all([
      supabase.from("portal_assets").select("*").order("updated_at", { ascending: false }),
      supabase.from("portal_asset_versions").select("*").order("version", { ascending: false }),
      supabase.from("studio_change_requests").select("*").order("created_at", { ascending: false }),
      supabase.from("portal_feedback").select("*").order("created_at", { ascending: false }),
    ]);
    // A failed read keeps what is already on screen.
    setMore((m) => {
      const next = { assets: a.error ? m.assets : (a.data as PAsset[]), versions: v.error ? m.versions : (v.data as PVersion[]), scope: s.error ? m.scope : (s.data as PChange[]), feedback: f.error ? m.feedback : (f.data as DFeedback[]) };
      return JSON.stringify(next) === JSON.stringify(m) ? m : next;
    });
    setReady(true);
  }, [on]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 25_000);
    return () => clearInterval(t);
  }, [load, refreshKey]);
  const items = useMemo(() => {
    const m = new Map<string, DeskItem[]>(), ids = new Set<string>([base.gates, base.files, base.tasks, more.assets, more.scope].flatMap((l) => l.map((x: { project_id: string }) => x.project_id)));
    const of = <T,>(l: (T & { project_id: string })[], id: string): T[] => l.filter((x) => x.project_id === id);
    for (const id of ids) m.set(id, deskItems({ assets: of(more.assets, id), versions: more.versions, gates: of(base.gates, id), files: of(base.files, id), tasks: of(base.tasks, id), scope: of(more.scope, id), kindLabel: (k) => KIND_LABEL[k] || "Image" }));
    return m;
  }, [base.gates, base.files, base.tasks, more]);
  const changes = useMemo(() => changesOf({ feedback: more.feedback, revisions: base.revisions, gates: base.gates, assets: more.assets, versions: more.versions, files: base.files }), [more, base.revisions, base.gates, base.files]);
  const steps = useMemo(() => new Map(changes.map((c) => [c.id, c.step])), [changes]);
  return { ...more, items, changes, steps, ready, reload: load };
}
export type Desk = ReturnType<typeof useDesk>;

const ICON = { asset: FileText, gate: Clapperboard, file: Clapperboard, task: ListChecks, scope: GitPullRequestArrow };
export const DeskFrame: React.FC<{ item: Pick<DeskItem, "url" | "kind">; width?: number }> = ({ item, width = 200 }) => {
  const Icon = ICON[item.kind], m = item.url && !isImg(item.url) ? parseMedia(item.url) : null;
  const poster = item.url && m?.kind === "youtube" ? `https://i.ytimg.com/vi/${m.id}/mqdefault.jpg` : null;
  return (
    <span className="pd-frame" data-empty={isImg(item.url) || poster ? undefined : ""}>
      {isImg(item.url) ? <Img url={item.url} width={width} className="w-full h-full" /> : poster ? <img src={poster} alt="" loading="lazy" /> : <Icon aria-hidden="true" />}
    </span>
  );
};

/** Sent, seen, working, done: four marks and the word for where it is now. */
export const StepTrack: React.FC<{ change: Pick<Change, "step"> }> = ({ change }) => (
  <span className="pd-steps" data-step={change.step}>
    <span aria-hidden="true">{CHANGE_STEPS.map((s, i) => <i key={s.id} data-on={i <= STEP_AT[change.step] ? "" : undefined} />)}</span>
    {STEP_LABEL[change.step]}
  </span>
);

const ChangeRow: React.FC<{ c: Change; project?: string; onOpen?: () => void }> = ({ c, project, onOpen }) => {
  const body = <>
    <span className="pd-change-text">{c.timecode != null && <b>{fmtTime(c.timecode)} </b>}{c.text}</span>
    <span className="pd-change-note">{[project, c.episode ? `Episode ${c.episode}` : "", c.about, day(c.at)].filter(Boolean).join(", ")}</span>
    <StepTrack change={c} />
  </>;
  return onOpen ? <button type="button" className="pd-change" onClick={onOpen}>{body}</button> : <div className="pd-change">{body}</div>;
};

/** Every change the client sent, open ones first. */
export const ChangesPanel: React.FC<{ changes: Change[]; items: DeskItem[]; onOpen: (item: string) => void }> = ({ changes, items, onOpen }) => {
  const [show, setShow] = useState<"open" | "done">("open");
  const [q, setQ] = useState("");
  const open = changes.filter((c) => c.step !== "done"), done = changes.filter((c) => c.step === "done");
  const has = new Set(items.map((i) => i.id));
  const list = (show === "open" ? open : done).filter((c) => !q.trim() || `${c.text} ${c.about}`.toLowerCase().includes(q.trim().toLowerCase()));
  const by = new Map<string, Change[]>();
  for (const c of list) by.set(c.about, [...(by.get(c.about) || []), c]);
  return (
    <section className="pd-panel" aria-label="Your changes">
      <div className="pd-panel-head">
        <div><h2>Your changes</h2><p>Everything you asked the studio to change, and where each one stands</p></div>
        <div className="pd-switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={show === "open"} onClick={() => setShow("open")}>Open <span>{open.length}</span></button>
          <button type="button" aria-pressed={show === "done"} onClick={() => setShow("done")}>Done <span>{done.length}</span></button>
        </div>
      </div>
      {changes.length > 8 && <label className="pd-find"><Search aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a change" aria-label="Find a change" /></label>}
      {!list.length && <p className="pd-none">{q.trim() ? `No change matches “${q.trim()}”` : show === "done" ? "Changes the studio has finished are kept here" : changes.length ? "Nothing open. Every change you sent is done" : "When you ask for a change on any piece of work, you can follow it here"}</p>}
      {[...by].map(([about, l]) => (
        <div key={about} className="pd-change-group">
          <h3>{about} <span>{l.length}</span></h3>
          {l.map((c) => <ChangeRow key={c.id} c={{ ...c, about: "" }} onOpen={c.item && has.has(c.item) ? () => onOpen(c.item!) : undefined} />)}
        </div>
      ))}
    </section>
  );
};

/** On the home page: the changes still open, across all projects. */
export const OpenChanges: React.FC<{ changes: Change[]; projects: { id: string; title: string }[]; onOpen: (c: Change) => void }> = ({ changes, projects, onOpen }) => {
  const open = changes.filter((c) => c.step !== "done" && projects.some((p) => p.id === c.projectId));
  if (!open.length) return null;
  const top = [...open].sort((a, b) => Number(b.step === "ready") - Number(a.step === "ready")).slice(0, 5);
  return (
    <section className="pd-panel" aria-label="Changes you asked for">
      <div className="pd-panel-head"><div><h2>Changes you asked for <span>{open.length}</span></h2></div></div>
      {top.map((c) => <ChangeRow key={c.id} c={c} project={projects.length > 1 ? projects.find((p) => p.id === c.projectId)?.title : undefined} onOpen={() => onOpen(c)} />)}
      {open.length > top.length && <p className="pd-none">{open.length - top.length} more inside your projects</p>}
    </section>
  );
};

const AssetStage: React.FC<{ a: PAsset; versions: PVersion[]; list: PAsset[]; allVersions: PVersion[]; changes: Change[]; onOpen: (id: string) => void; onDone: () => void }> = ({ a, versions, list, allVersions, changes, onOpen, onDone }) => {
  const [vId, setVId] = useState<string | null>(a.current_version_id || versions[0]?.id || null);
  const [full, setFull] = useState(false);
  useEffect(() => { setVId(a.current_version_id || versions[0]?.id || null); }, [a.id, a.current_version_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = versions.find((x) => x.id === vId) || versions[0];
  const st = ASSET_STATUS[a.status] || ASSET_STATUS.approved, kind = v?.url ? parseMedia(v.url)?.kind : null;
  const asked = changes.filter((c) => c.id.startsWith("approval:"));
  return (
    <div className="pd-asset">
      <div className="pd-view">
        {isImg(v?.url) ? <button type="button" className="pd-picture" onClick={() => setFull(true)} aria-label={`Open ${a.name} full screen`}><Img url={v!.url} width={1600} fit="contain" className="w-full h-full" alt={a.name} /></button>
          : v?.url && (kind === "video" || kind === "youtube" || kind === "vimeo") ? <ReviewMedia url={v.url} resolveUrl={resolvePortalUrl} />
          : <div className="pd-picture pd-doc">{v?.url ? <button type="button" className="sos-jelly h-11 px-5 text-[14px] inline-flex items-center gap-2" onClick={async () => window.open(await resolvePortalUrl(v.url!), "_blank", "noopener")}><FileText className="w-4 h-4" /> Open document</button> : <p>The studio has not added a file yet</p>}</div>}
        <div className="pd-strip">
          {versions.length > 1 && [...versions].reverse().map((x) => <button key={x.id} type="button" aria-pressed={x.id === v?.id} onClick={() => setVId(x.id)} title={x.notes || undefined}>{x.label || `Version ${x.version}`}{x.id === a.approved_version_id && <Check aria-label="approved" />}</button>)}
          <span />
          {isImg(v?.url) && <button type="button" onClick={() => setFull(true)}><Maximize2 aria-hidden="true" /> Full screen</button>}
          {a.downloadable && v?.url && <button type="button" onClick={() => saveFile(v.url!, a.name)}><Download aria-hidden="true" /> Download</button>}
        </div>
      </div>
      <div className="pd-side">
        <div className="pd-title"><h2>{a.name}</h2><p>{[KIND_LABEL[a.kind], (a.episodes || []).length ? `Episode ${a.episodes!.join(", ")}` : "", a.milestone].filter(Boolean).join(", ")}</p><span className="pd-state" data-tone={st.t}>{st.label}</span></div>
        {a.description && !/^From Workspace\b/.test(a.description) && <p className="pd-about">{a.description}</p>}
        {v?.notes && <p className="pd-about"><b>What changed</b> {v.notes}</p>}
        {asked.length > 0 && <div className="pd-asked"><h3>What you asked for</h3>{asked.map((c) => <ChangeRow key={c.id} c={{ ...c, about: "" }} />)}</div>}
        <AssetReview key={a.id} a={a} versions={versions} onDone={onDone} vId={v?.id || null} setVId={setVId} inViewer />
      </div>
      {full && <AssetViewer list={list} versions={allVersions} id={a.id} onClose={() => setFull(false)} onMove={(id) => onOpen(`asset:${id}`)} onDone={onDone} />}
    </div>
  );
};

export const PortalWorkspace: React.FC<{
  projectId: string; desk: Desk; openId: string | null; onOpen: (id: string) => void; onChanged: () => void;
  renderGate: (gateId: string) => React.ReactNode; renderFile: (fileId: string) => React.ReactNode; onTaskDone: (taskId: string) => Promise<void>; onMessage: () => void;
}> = ({ projectId, desk, openId, onOpen, onChanged, renderGate, renderFile, onTaskDone, onMessage }) => {
  const items = useMemo(() => desk.items.get(projectId) || [], [desk.items, projectId]);
  const [ep, setEp] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const eps = Array.from(new Set<number>(items.flatMap((i) => (i.episode == null ? [] : [i.episode])))).sort((a, b) => a - b);
  const shown = items.filter((i) => (ep == null || i.episode === ep) && (!q.trim() || `${i.title} ${i.note}`.toLowerCase().includes(q.trim().toLowerCase())));
  const groups = DESK_GROUPS.map((g) => ({ ...g, items: shown.filter((i) => i.group === g.id) })).filter((g) => g.items.length);
  const order = groups.flatMap((g) => g.items);
  const open = items.find((i) => i.id === openId) || order[0] || null;
  const you = items.filter((i) => i.group === "you"), next = you.find((i) => i.id !== open?.id);
  const at = open ? order.findIndex((i) => i.id === open.id) : -1;
  const pick = (id: string) => {
    onOpen(id);
    // On a phone the list lies above the stage: bring the picked piece into view.
    if (window.innerWidth < 1100) requestAnimationFrame(() => { const t = stage.current?.getBoundingClientRect().top ?? 0; if (t > window.innerHeight * 0.6 || t < 0) stage.current?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  };
  const move = (d: number) => { const to = order[at + d]; if (to) pick(to.id); };
  const keys = useRef(move); keys.current = move;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.("input,textarea,select,video,[role=dialog],[role=tablist]") || document.querySelector("[role=dialog]")) return;
      if (e.key === "ArrowRight") keys.current(1); else if (e.key === "ArrowLeft") keys.current(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const list = box.current, row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !row) return;
    const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.top < a.top || b.bottom > a.bottom) list.scrollTop += b.top - a.top - 40;
    if (b.left < a.left || b.right > a.right) list.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [open?.id]);

  if (!desk.ready) return <div className="pd-empty"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  if (!items.length) return <div className="pd-empty"><h2>Nothing shared yet</h2><p>Images, videos and files appear here the moment the studio sends them</p><button type="button" className="sos-jelly h-11 px-5 text-[14px]" onClick={onMessage}>Message the studio</button></div>;
  const assets = order.filter((i) => i.kind === "asset").map((i) => desk.assets.find((a) => a.id === i.ref)!).filter(Boolean);
  const changes = open ? desk.changes.filter((c) => c.item === open.id) : [];
  const done = () => { desk.reload(); onChanged(); };
  const stageOf = (i: DeskItem) => {
    if (i.kind === "asset") { const a = desk.assets.find((x) => x.id === i.ref); return a ? <AssetStage a={a} versions={desk.versions.filter((v) => v.asset_id === a.id)} list={assets} allVersions={desk.versions} changes={changes} onOpen={onOpen} onDone={done} /> : null; }
    if (i.kind === "file") return renderFile(i.ref);
    if (i.kind === "scope") return <ChangeRequestsCard projectId={projectId} onChanged={done} />;
    if (i.kind === "task") return (
      <div className="pd-panel"><div className="pd-panel-head"><div><h2>{i.title}</h2><p>{i.at ? `The studio needs this by ${day(i.at)}` : "The studio is waiting for this"}</p></div></div>
        <div className="pd-actions"><button type="button" disabled={busy} className="sos-jelly h-11 px-5 text-[14px] inline-flex items-center gap-2" onClick={async () => { setBusy(true); await onTaskDone(i.ref); setBusy(false); }}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Mark as done</button><button type="button" className="sos-jelly sos-jelly-ghost h-11 px-5 text-[14px]" onClick={onMessage}>Ask the studio</button></div></div>
    );
    return <>{renderGate(i.ref)}{changes.length > 0 && <div className="pd-panel"><div className="pd-panel-head"><div><h2>What you asked for</h2></div></div>{changes.map((c) => <ChangeRow key={c.id} c={{ ...c, about: "" }} />)}</div>}</>;
  };
  return (
    <StepsCtx.Provider value={desk.steps}>
      <div className="pd-desk">
        <aside className="pd-list" aria-label="Shared work">
          <div className="pd-list-head">
            {items.length > 7 && <label className="pd-find"><Search aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find in ${items.length}`} aria-label="Find shared work" /></label>}
            {eps.length > 1 && <div className="pd-eps" role="group" aria-label="Episode"><button type="button" aria-pressed={ep == null} onClick={() => setEp(null)}>All</button>{eps.map((e) => <button key={e} type="button" aria-pressed={ep === e} onClick={() => setEp(e)}>Ep {e}</button>)}</div>}
            {next && <button type="button" className="pd-next" onClick={() => { setQ(""); setEp(null); pick(next.id); }}><span><b>Next for you</b><i>{next.title}</i></span><em>{you.length}</em><ArrowRight aria-hidden="true" /></button>}
          </div>
          <div className="pd-rows sos-scroll-thin" ref={box}>
            {!order.length && <p className="pd-none">Nothing matches</p>}
            {groups.map((g) => {
              const closed = shut[g.id] ?? false;
              return (
                <section key={g.id} data-group={g.id} data-shut={closed ? "" : undefined}>
                  <button type="button" className="pd-group" aria-expanded={!closed} onClick={() => setShut((s) => ({ ...s, [g.id]: !closed }))}><span>{g.label}</span><span>{g.items.length}</span></button>
                  {!closed && g.items.map((i) => {
                    const n = desk.changes.filter((c) => c.item === i.id && c.step !== "done").length;
                    return (
                      <button key={i.id} type="button" className="pd-row" data-group={i.group} data-item={i.id} aria-current={i.id === open?.id ? "true" : undefined} onClick={() => pick(i.id)} title={i.title}>
                        <DeskFrame item={i} />
                        <span className="pd-row-text"><b>{i.title}</b><i>{[i.episode ? `Ep ${i.episode}` : "", i.note].filter(Boolean).join(", ")}{n > 0 && <u>{n === 1 ? "1 change open" : `${n} changes open`}</u>}</i></span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </aside>
        <div className="pd-stage" ref={stage}>
          {open && <>
            <div className="pd-stage-bar">
              <button type="button" onClick={() => move(-1)} disabled={at <= 0} aria-label="Previous"><ChevronLeft /></button>
              <span>{at + 1} of {order.length}</span>
              <button type="button" onClick={() => move(1)} disabled={at < 0 || at >= order.length - 1} aria-label="Next"><ChevronRight /></button>
              <button type="button" className="pd-ask" onClick={onMessage}>Message the studio</button>
            </div>
            <React.Fragment key={open.id}>{stageOf(open)}</React.Fragment>
          </>}
        </div>
      </div>
    </StepsCtx.Provider>
  );
};

/** One line above every part of a project: where am I, how far along is it, when is it due. */
export const DeskHead: React.FC<{ title: string; stage: string; due: string | null; dueLabel: string; done: number; total: number; onBack: () => void }> = ({ title, stage, due, dueLabel, done, total, onBack }) => (
  <header className="pd-head">
    <button type="button" onClick={onBack} aria-label="All projects" title="All projects"><ArrowLeft /></button>
    <h1>{title}</h1>
    <p><span>{stage}</span>{due && <span>{dueLabel} {day(due)}</span>}</p>
    {total > 0 && <div className="pd-prog" title={`${done} of ${total} stages complete`}><span aria-hidden="true"><i style={{ width: `${Math.round((done / total) * 100)}%` }} /></span>{done} of {total} stages</div>}
  </header>
);
