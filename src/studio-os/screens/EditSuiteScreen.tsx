/** Edit Suite: footage on the left, the video over its timeline in the middle, the current edit and the Mac on the right. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clip } from "../editSuite/Clip";
import { Loader2, Maximize2, RotateCcw, RotateCw, Pause, Play, Plus, X } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { ThemedSelect } from "../../components/ThemedSelect";
import { studioApi } from "../api";
import { useDriveAccounts } from "../components/GoogleDrive";
import { BASE, called, clock, media, NAMES, OVER, send, useFiles, useFrames, usePeaks, useSuite, type EFile, type Word } from "../editSuite/data";
import { Brief, Failed, MacBox, PairDialog, PlanView, Progress, Queue, Ready, stopJob, useAct, type Draft } from "../editSuite/Side";
import { NovaBox, NovaDialog, NovaQueue } from "../editSuite/Nova";
import { Files, FolderSetup } from "../editSuite/Files";
import { edits } from "../editSuite/watch";
import { Strip } from "../editSuite/Strip";
import { Segments, useTouch } from "../touch/touch";
import "../editSuite/editSuite.css";

const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const kept = (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const wide = () => window.matchMedia("(min-width: 1080px)").matches;

export const EditSuiteScreen: React.FC = () => {
  const { projects, clients, currentProjectId, pushToast } = useStudioOS() as any;
  const say = useCallback((t: string, kind = "info") => pushToast(t, kind), [pushToast]);
  const live = useMemo(() => projects.filter((p: any) => !p.archived_at), [projects]);
  const [at, setAt] = useState(() => { const q = new URLSearchParams(window.location.search), [p, e] = kept("sos-edit-at").split(":"); return { project: q.get("edit") || p || "", episode: Number(q.get("episode") ?? e ?? 0) || 0 }; });
  useEffect(() => { const f = (e: Event) => { const x = (e as CustomEvent).detail; if (x?.project) setAt({ project: x.project, episode: Number(x.episode) || 0 }); }; window.addEventListener("sos:edit-open", f); return () => window.removeEventListener("sos:edit-open", f); }, []);
  const project = live.find((p: any) => p.id === at.project) || live.find((p: any) => p.id === currentProjectId) || live[0];
  const count = Number(project?.episode_count || 0), episode = count ? Math.min(count, at.project === project?.id ? at.episode : 1) : 0;
  const go = (p: string, e: number) => { setAt({ project: p, episode: e }); };
  useEffect(() => {
    if (!project) return;
    keep("sos-edit-at", `${project.id}:${episode}`);
    const u = new URL(window.location.href); u.searchParams.set("edit", project.id); u.searchParams.set("episode", String(episode)); window.history.replaceState(window.history.state, "", u.pathname + u.search);
  }, [project?.id, episode]);
  if (!project) return <div className="es"><div className="es-empty"><b>No projects yet</b><p>Make a project first, then its episodes can be edited here</p></div></div>;
  const client = clients.find((c: any) => c.id === project.client_id)?.name || "Studio";
  return <Room key={`${project.id}:${episode}`} project={project} client={client} episode={episode} count={count} projects={live} go={go} say={say} />;
};

const Room: React.FC<{ project: any; client: string; episode: number; count: number; projects: any[]; go: (p: string, e: number) => void; say: (t: string, kind?: string) => void }> = ({ project, client, episode, count, projects, go, say }) => {
  const { state, error, load } = useSuite(project.id, episode);
  const d = useDriveAccounts();
  const folder = state?.folder || undefined;
  const { files, error: fileError, load: loadFiles } = useFiles(project.id, episode, folder?.folder_id);
  const { busy, act } = useAct(say as any, load);
  const [writing, setWriting] = useState(false), [pairing, setPairing] = useState(false);
  const [clip, setClip] = useState<EFile | null>(null), [pick, setPick] = useState<{ job?: string; video?: string }>({});

  const jobs = state?.jobs || [], job = jobs.find((j) => j.status !== "cancelled") || null, active = job && !OVER.includes(job.status) ? job : null;
  useEffect(() => { edits.look(); }, [job?.id, job?.status]);
  const done = jobs.filter((j) => j.status === "ready"), shown = done.find((j) => j.id === pick.job) || done[0] || null;
  const results = (state?.versions || []).filter((v) => v.job_id === shown?.id), videos = results.filter((v) => v.kind === "video");
  const video = videos.find((v) => v.id === pick.video) || videos[0] || null, notes = (state?.notes || []).filter((n) => n.job_id === shown?.id);
  const raw = (files || []).find((f) => f.id === clip?.id) || clip || (!video ? (files || []).find((f) => f.folder === "raw" && f.mime.startsWith("video/")) || null : null);
  const watching = !clip && video ? video : null;
  // The plan that waits is laid over the timeline; a finished version brings its own.
  const planning = active?.plan && !(watching && pick.job) ? active : null;
  const plan = planning ? planning.plan : watching ? shown?.plan || null : null;

  /* the player */
  const el = useRef<HTMLVideoElement>(null), timer = useRef(0), moves = useRef(new Set<(t: number) => void>()), spot = useRef(0), clockEl = useRef<HTMLElement>(null);
  const [playing, setPlaying] = useState(false), [length, setLength] = useState(0), [broken, setBroken] = useState(false);
  const tell = useCallback((t: number) => { spot.current = t; if (clockEl.current) clockEl.current.textContent = clock(t); moves.current.forEach((f) => f(t)); }, []);
  const follow = useCallback((f: (t: number) => void) => { moves.current.add(f); f(spot.current); return () => { moves.current.delete(f); }; }, []);
  const seek = useCallback((t: number) => { if (el.current) el.current.currentTime = t; tell(t); }, [tell]);
  const time = useCallback(() => el.current?.currentTime ?? spot.current, []);
  const look = (t: number) => { setClip(null); seek(t); document.querySelector(".es-view")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
  useEffect(() => { setLength(0); setBroken(false); setPlaying(false); tell(0); }, [watching?.id, tell]);
  useEffect(() => { if (!playing) return; const run = () => { if (el.current) tell(el.current.currentTime); timer.current = requestAnimationFrame(run); }; run(); return () => cancelAnimationFrame(timer.current); }, [playing, tell]);
  const play = () => { const v = el.current; if (v) void (v.paused ? v.play().catch(() => setBroken(true)) : v.pause()); };
  const frames = useFrames(watching?.id, watching?.preview, wide() ? 12 : 6), peaks = usePeaks(watching?.id, watching?.preview, wide());
  const sub = results.find((v) => v.kind === "subtitles" && v.language === watching?.language && (v.shape === watching?.shape || !v.shape));
  const [captions, setCaptions] = useState<Word[]>([]);
  useEffect(() => { let on = true; setCaptions([]); if (sub) studioApi<{ words: Word[] }>(`${BASE}/words?version=${sub.id}`).then((r) => on && setCaptions(r.words), () => {}); return () => { on = false; }; }, [sub?.id]);

  const span = planning ? plan!.durationSeconds : watching ? length || watching.seconds || plan?.durationSeconds || 0 : 0;
  const built = !planning ? Infinity : planning.status === "editing" && planning.total ? Math.floor(((planning.done || 0) / planning.total) * plan!.scenes.length) : ["rendering", "checking", "uploading"].includes(planning.status) ? Infinity : 0;
  const footage = (files || []).filter((f) => f.folder === "raw").length, macs = state?.macs || [], nova = state?.nova || { connected: false, decisions: false }, bytes = (files || []).reduce((n, f) => n + f.size, 0), [joining, setJoining] = useState(false), mac = macs.find((m) => m.online) || macs[0];
  const start = async (x: Draft) => { const ok = await act("start", () => send("start", { project_id: project.id, episode, brief: x.brief, options: x.options, editor: x.editor || "codex", ...(x.editor === "nova" ? { place: x.place } : {}), files: undefined })); if (ok) setWriting(false); return ok; };
  const touch = useTouch(), [part, setPart] = useState<"edit" | "files" | "macs">("edit");
  const hop = (n: number) => seek(Math.min(length || watching?.seconds || 0, Math.max(0, time() + n)));
  const path = [client, project.title, count ? `Episode ${String(episode).padStart(2, "0")}` : "Whole project"];
  const stop = (j: typeof active) => j && stopJob(j, act);
  const draftKey = `sos-edit-draft:${project.id}:${episode}`, lastBrief = jobs[0] || null;
  const next = done.length && !active ? Math.max(...done.map((j) => j.number)) + 1 : null;

  const side = !state ? null : writing && !active ? <Brief nova={nova} gemini={state.gemini} bytes={bytes} onConnect={() => setJoining(true)} macs={macs} keep={draftKey} from={lastBrief} footage={footage} busy={busy} onStart={start} onBack={() => setWriting(false)} />
    : active ? (active.status === "queued" ? called(active.editor) ? <NovaQueue job={active} state={state} busy={busy} act={act} onStop={() => stop(active)} /> : <Queue job={active} state={state} busy={busy} onPair={() => setPairing(true)} onStop={() => stop(active)} onTell={(on) => act("tell", () => send("tell", { job_id: active.id, on }))} />
      : active.status === "waiting_for_approval" && active.plan ? <PlanView macs={macs} act={act} job={active} busy={busy} seek={(t) => tell(Math.min(t, span))} onStop={() => stop(active)} onAnswer={(yes, note) => act("answer", () => send("answer", { job_id: active.id, round: active.plan_round, decision: yes ? "approve" : "changes", note }))} />
        : <Progress state={state} macs={macs} act={act} job={active} mac={macs.find((m) => m.id === active.mac_id)} busy={busy} onStop={() => stop(active)} />)
      : job?.status === "failed" && !pick.job ? <Failed job={job} busy={busy} last={done[0]?.number} onLast={() => setPick({ job: done[0].id })} onAgain={() => act("again", () => send("again", { job_id: job.id }))} onNew={() => setWriting(true)} />
        : shown ? <Ready key={shown.id} macs={macs} nova={nova} gemini={state.gemini} job={shown} files={results} notes={notes} email={d.accounts?.find((a) => a.id === folder?.account_id)?.email} next={shown.id === done[0]?.id ? next : null} busy={busy} time={time} seek={look} act={act} />
          : <Brief nova={nova} gemini={state.gemini} bytes={bytes} onConnect={() => setJoining(true)} macs={macs} keep={draftKey} from={lastBrief} footage={footage} busy={busy} onStart={start} />;

  return (
    <div className="es" data-part={touch ? part : undefined} data-empty={(state && !video && (!folder || (files && !footage))) || undefined}>
      <header className="es-top">
        <div className="es-title"><h1 className="sr-only">Edit Suite, {project.title}{count ? `, Episode ${episode}` : ""}</h1>
          <ThemedSelect className="es-pick es-project" aria-label="Project" searchable value={project.id} onChange={(e: any) => { const p = projects.find((x) => x.id === e.target.value); go(e.target.value, p?.episode_count ? 1 : 0); }}>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</ThemedSelect>
          {count > 0 && <ThemedSelect className="es-pick" aria-label="Episode" searchable={count > 12} value={String(episode)} onChange={(e: any) => go(project.id, Number(e.target.value))}>{Array.from({ length: count }, (_, i) => <option key={i} value={String(i + 1)}>Episode {String(i + 1).padStart(2, "0")}</option>)}</ThemedSelect>}
        </div>
        <button type="button" className="es-btn" onClick={() => (macs.length ? touch ? setPart("macs") : document.getElementById("es-mac")?.scrollIntoView({ behavior: "smooth", block: "center" }) : setPairing(true))}>{state ? <><i className="es-dot" data-on={mac?.online || undefined} data-none={!mac || undefined} />{mac ? `${mac.name} ${mac.online ? "online" : "offline"}` : "Connect a Mac"}</> : <Loader2 className="animate-spin" aria-label="Loading" />}</button>
        <button type="button" className="es-btn" disabled={!state || Boolean(active) || writing} onClick={() => { setWriting(true); setPart("edit"); document.querySelector(".es-side")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }}><Plus aria-hidden />New edit</button>
      </header>
      {error && !state && <div className="es-empty"><b>Edit Suite could not open</b><p>{error}</p><button type="button" className="es-btn" onClick={() => void load()}>Try again</button></div>}
      <div className="es-cols" data-made={Boolean(video) || undefined} aria-busy={!state || undefined}>
        {touch && <Segments label="Edit Suite" value={part} onChange={setPart} options={[{ id: "edit", label: "Edit", dot: active?.status === "waiting_for_approval" }, { id: "files", label: "Files", count: files?.length }, { id: "macs", label: "Editors" }]} />}
        <section className="es-left" aria-label="Files"><div className="es-head-row"><h2>Files</h2></div>
          {state && (folder && fileError !== "gone" ? <Files project={project.id} episode={episode} folder={folder} files={files} error={fileError} load={loadFiles} picked={raw?.id || null} say={say as any} onPick={(f) => { setClip(clip?.id === f.id ? null : f); if (touch) document.querySelector(".es-view")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }} />
            : <FolderSetup d={d} path={path} busy={busy} again={fileError === "gone"} onMake={(account_id) => act("folders", async () => { await send("folders", { project_id: project.id, episode, account_id }); await loadFiles(); })} />)}
        </section>
        <section className="es-middle" aria-label="Viewer">
          <div className="es-view" data-tall={watching?.shape === "9:16" || undefined}>
            {touch && watching?.preview && !broken && !playing && <button type="button" className="es-big" aria-label="Play" onClick={play}><Play aria-hidden /></button>}
            {watching?.preview && !broken ? <video key={watching.id} ref={el} src={media(watching.preview)} playsInline preload="metadata" onClick={play} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onLoadedMetadata={(e) => setLength(e.currentTarget.duration || 0)} onSeeked={(e) => tell(e.currentTarget.currentTime)} onError={() => setBroken(true)} />
              : raw && !watching ? folder && <Clip key={raw.id} account={folder.account_id} id={raw.id} name={raw.name} mime={raw.mime} thumb={raw.thumb} link={raw.link} />
                : <p>{broken ? <>The preview could not be opened<button type="button" className="es-btn" onClick={() => { setBroken(false); void load(); }}>Try again</button></> : !state || (folder && files === null) ? <Loader2 className="animate-spin" aria-label="Loading" /> : "The first clip in Raw footage plays here"}</p>}
          </div>
          <div className="es-bar">
            {watching ? <><button type="button" className="es-icon" aria-label={playing ? "Pause" : "Play"} disabled={broken} onClick={play}>{playing ? <Pause /> : <Play />}</button>{touch && <><button type="button" className="es-icon" aria-label="Back 10 seconds" disabled={broken} onClick={() => hop(-10)}><RotateCcw /></button><button type="button" className="es-icon" aria-label="Forward 10 seconds" disabled={broken} onClick={() => hop(10)}><RotateCw /></button></>}<span className="es-time"><b ref={clockEl}>0:00</b> / {clock(length || watching.seconds || 0)}</span></>
              : <span className="es-name">{raw?.name || ""}</span>}
            <span className="es-space" />
            {clip && video && <button type="button" className="es-btn" onClick={() => setClip(null)}><X aria-hidden />Close clip</button>}
            {watching && videos.length > 1 && <div className="es-seg" role="group" aria-label="Video">{videos.map((v) => <button key={v.id} type="button" aria-pressed={v.id === watching.id} onClick={() => setPick((p) => ({ ...p, video: v.id }))}>{[v.language && NAMES[v.language], videos.some((x) => x.shape !== v.shape) && v.shape].filter(Boolean).join(" ") || v.shape}</button>)}</div>}
            {watching && done.length > 1 && (done.length > 3 ? <ThemedSelect className="es-pick" aria-label="Version" value={shown!.id} onChange={(e: any) => setPick({ job: e.target.value })}>{done.map((j) => <option key={j.id} value={j.id}>Version {j.number}</option>)}</ThemedSelect>
              : <div className="es-seg" role="group" aria-label="Version">{[...done].reverse().map((j) => <button key={j.id} type="button" aria-pressed={j.id === shown?.id} onClick={() => setPick({ job: j.id })}>Version {j.number}</button>)}</div>)}
            {planning && <small>Plan for version {planning.number}</small>}
            {watching && !broken && <button type="button" className="es-icon" aria-label="Full screen" onClick={() => { const v = el.current as any; void (v?.requestFullscreen?.() ?? v?.webkitEnterFullscreen?.()); }}><Maximize2 /></button>}
          </div>
          {span > 0 && <Strip plain={Boolean(planning)} length={span} frames={planning ? [] : frames} plan={plan} built={built} captions={planning ? [] : captions} peaks={planning ? null : peaks} notes={planning ? [] : notes} time={time} seek={planning ? tell : watching ? seek : undefined} follow={follow} />}
        </section>
        <section className="es-side" aria-label="Edit" aria-live="off"><div className="es-panel">{side || (!error && <p className="es-lead"><Loader2 className="animate-spin" aria-label="Loading" /></p>)}</div></section>
        <aside className="es-where" aria-label="Editing Mac, Nova and Gemini">{state && <div className="es-macs"><MacBox macs={macs} onPair={() => setPairing(true)} act={act} /><NovaBox nova={nova} gemini={state.gemini} onConnect={() => setJoining(true)} /></div>}</aside>
      </div>
      {joining && <NovaDialog nova={nova} load={load} say={say as any} onClose={() => setJoining(false)} />}
      {pairing && <PairDialog macs={macs} load={load} say={say as any} onClose={() => setPairing(false)} />}
    </div>
  );
};
