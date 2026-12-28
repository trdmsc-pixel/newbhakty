import "./RunSettings.css";
/**
 * The settings bar on a prompt card: type, engine, model, aspect, length and quality, with what one run costs and
 * the credits left under it. Press one to change it where it is;
 * it saves at once. Computers and tablets get a small panel under the part you pressed, phones a sheet from the
 * bottom with tabs, so every setting is reachable without closing it.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Check, ChevronDown, Coins, Film, Image as ImageIcon, Infinity as InfinityIcon, Moon, RefreshCw, Search, Undo2, X } from "lucide-react";
import { DurationSlider, modelsFor, toolFor, useMcpCatalog, type McpServerLite, type Tool } from "./PromptComposer";
import { fmtCredits, useMcpBalances } from "./mcpBalance";
import { useRunQuote } from "./useRunQuote";
import { studioApi } from "../api";
import { fuserControls, fuserSocketLabel } from "../prompts/fuserSchema";
import { creditsFor, refUsage, type PromptRef } from "../prompts/models";
import { aspectsOf, findModel, fitRun, fitSeconds, movedNote, resolutionsOf, secondsOf, type RunChoice, type RunSpec } from "../prompts/runSettings";

type Part = "type" | "engine" | "model" | "aspect" | "length" | "quality";
const PART: Record<Part, { name: string; field: string; width: number }> = {
  type: { name: "Type", field: "Type", width: 220 }, engine: { name: "Engine", field: "Run on", width: 300 }, model: { name: "Model", field: "Model", width: 360 }, aspect: { name: "Aspect", field: "Aspect", width: 316 },
  length: { name: "Length", field: "Duration", width: 400 }, quality: { name: "Quality", field: "Resolution", width: 260 },
};
type Kind = "image" | "video";
export interface RunRow { kind: Kind; tool: Tool; settings?: Record<string, any>; references?: PromptRef[] }
export type RunPatch = { kind: Kind; tool: Tool; settings: Record<string, any> };

const tier = (r: string) => (/^\d+(\.\d+)?k$/i.test(r) ? r.toUpperCase() : r);
const range = (m?: RunSpec) => { if (m?.options?.length) return [...m.options].sort((a, b) => a - b); const lo = m?.duration?.min ?? 1, hi = m?.duration?.max ?? 30; return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i); };
const usePhone = () => {
  const q = "(max-width: 767px)";
  const [on, set] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => set(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return on;
};

/** The frame shape itself, drawn to scale. */
const Shape: React.FC<{ a: string; size?: number }> = ({ a, size = 14 }) => {
  const [w, h] = a.split(":").map(Number);
  const r = w && h ? w / h : 0;
  return <span aria-hidden className="sos-run-shape" data-auto={r ? undefined : ""} style={r ? { width: r >= 1 ? size : Math.max(4, size * r), height: r >= 1 ? Math.max(4, size / r) : size } : { width: size * 0.8, height: size * 0.8 }} />;
};

const EnginePanel: React.FC<{ servers: McpServerLite[]; current?: McpServerLite; count: (s: McpServerLite) => number; kind: string; onPick: (id: string) => void; reload: () => Promise<unknown> }> = ({ servers, current, count, kind, onPick, reload }) => {
  const { balances } = useMcpBalances(servers.map((s) => s.id));
  const [sync, setSync] = useState<{ busy?: boolean; text?: string }>({});
  const run = async () => {
    if (!current || sync.busy) return;
    setSync({ busy: true });
    try {
      const r = await studioApi<{ found: number; added: number }>("/api/studio-os/mcp-models/sync", { body: { server_id: current.id } });
      await reload();
      setSync({ text: r.found ? `${r.found} models, ${r.added || "none"} new.` : `${current.name} doesn't list its models. Ask Claude to sync them into Studio OS.` });
    } catch (e: any) { setSync({ text: /signed in|sign-in|401/i.test(e?.message || "") ? `Sign in to ${current.name} under MCP Connectors first.` : e?.message || "Couldn't sync. Try again." }); }
  };
  return <><div className="sos-run-list">{servers.map((s) => (
    <button key={s.id} type="button" aria-pressed={s.id === current?.id} className="sos-run-opt" onClick={() => onPick(s.id)}>
      <span className="min-w-0 flex-1"><b>{s.name}</b><small>{count(s)} {kind} model{count(s) === 1 ? "" : "s"}</small></span>
      {balances[s.id]?.balance != null && <span className="sos-run-cost">{fmtCredits(balances[s.id]!.balance!)} left</span>}
      <Check className="sos-run-tick" aria-hidden />
    </button>))}</div>
    {current && <div className="sos-run-sync"><button type="button" disabled={sync.busy} onClick={run}><RefreshCw className={sync.busy ? "animate-spin" : ""} aria-hidden />{sync.busy ? "Syncing" : `Sync ${current.name} models`}</button>{sync.text && <span role="status">{sync.text}</span>}</div>}</>;
};

/** What one run costs and what is left on its engine. The settings bar and the Generate bar both read this, so they always agree. */
const useRunCost = (server: McpServerLite | undefined, model: RunSpec | undefined, row: RunRow, table?: number, busy?: boolean) => {
  const { balances, refresh } = useMcpBalances([server?.id]);
  const { quote, loading } = useRunQuote(server?.id, row.kind, row.settings, row.references);
  const was = useRef(busy);
  useEffect(() => { if (was.current && !busy && server) void refresh(server.id); was.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const free = row.settings?.free ? model?.freeMode : null;
  const left = server ? balances[server.id]?.balance ?? null : null;
  const cost = free ? 0 : quote?.credits ?? (quote?.estimate ? null : table ?? null);
  const exact = quote?.credits != null && quote.exact !== false && !quote.estimate;
  const unit = model?.unit || "credits";
  const short = cost != null && left != null && !free && cost > left;
  const share = cost && left ? Math.min(100, (cost / left) * 100) : 0;
  const runs = cost && left != null ? Math.floor(left / cost) : null;
  return { quote, loading, refresh, free, left, cost, exact, unit, short, share, runs };
};

/** The Generate bar on phones and tablets: the frame drawn to its real shape, what makes it, and what it costs. Press it for the settings. */
export const RunGlance: React.FC<{ row: RunRow; name: string; busy?: boolean; onOpen: () => void }> = ({ row, name, busy, onOpen }) => {
  const { servers, rows } = useMcpCatalog();
  const st = row.settings || {};
  const server = servers.find((s) => s.id === st.mcp) || servers.find((s) => row.tool !== "any" && toolFor(s.name) === row.tool) || servers[0];
  const model = modelsFor(server, rows, row.kind).find((x) => x.id === st.model || x.hf === st.model);
  const table = model ? creditsFor(model.cps, st.resolution, row.kind === "image" ? 1 : parseInt(String(st.duration || ""), 10) || 5)?.total : undefined;
  const { loading, free, left, cost, exact, unit, short, share, runs, quote } = useRunCost(server, model, row, table, busy);
  const none = !st.model || st.model === "any";
  const blockedFree = free === "unlimited" && quote?.free?.available === false;
  const spec = [st.aspect, row.kind === "video" && st.duration, st.resolution && tier(String(st.resolution))].filter(Boolean) as string[];
  const priced = cost != null && !free;
  const one = (n: number, word: string) => (n === 1 ? word.replace(/s$/, "") : word);
  // One figure to read first, and one line that explains it. Without a price that figure is what's left, not an apology.
  const [big, small, of] = free ? [free === "relax" ? "Relax" : "Unlimited", blockedFree ? "Not active on this plan" : free === "relax" ? "Cost shows after" : "No credits used"]
    : priced ? [`${exact ? "" : "About "}${fmtCredits(cost!)}`, left == null ? (exact ? "This run" : "Estimate") : short ? `${fmtCredits(cost! - left)} short` : `${fmtCredits(left)} left`, one(cost!, unit)]
    : loading && !none ? ["", ""]
    : left != null ? [fmtCredits(left), `${unit} left`] : ["", ""];
  const tight = priced && big.length + small.length > 14; // phones drop the words a long figure can do without
  const waiting = loading && !none && !free && !priced;
  return (
    <button type="button" className="ws-shot-run" data-short={short || blockedFree ? "" : undefined} data-none={none ? "" : undefined} onClick={onOpen} title={server ? `Runs on ${server.name}` : undefined}
      aria-label={`Run settings: ${none ? "no model chosen" : name}${spec.length ? `, ${spec.join(", ")}` : ""}. ${waiting ? "Checking price" : [of ? `${big} ${of}` : big, small].filter(Boolean).join(", ")}${server ? `, on ${server.name}` : ""}`}>
      <span className="ws-run-frame" aria-hidden><Shape a={String(st.aspect || "auto")} size={28} /></span>
      <span className="ws-run-what"><b>{none ? "Choose a model" : name}</b><span className="ws-run-spec">{spec.map((x, i) => <i key={x} data-aspect={i === 0 && st.aspect ? "" : undefined}>{x}</i>)}</span></span>
      {(big || waiting) && <span className="ws-run-cost">
        {waiting ? <span className="sos-skel-inline" style={{ ["--w" as any]: "8ch", height: 14 }} /> : <b>{tight && !exact ? <><i data-long="">About </i><i data-brief="">~</i>{fmtCredits(cost!)}</> : big}{of && <i data-long={tight ? "" : undefined}> {of}</i>}</b>}
        {small && <span>{small}{priced && !short && runs != null && runs > 0 && <em>, {runs.toLocaleString()} {runs === 1 ? "run" : "runs"}</em>}</span>}
        {priced && left != null && <span className="ws-run-meter" aria-hidden><i style={{ transform: `scaleX(${short ? 1 : Math.max(share / 100, 0.03)})` }} /></span>}
      </span>}
    </button>
  );
};

/** One run against the credits you have: the bright part of the line is this run, to scale. */
const CostLine: React.FC<{ server: McpServerLite; model?: RunSpec; row: RunRow; table?: number; busy?: boolean }> = ({ server, model, row, table, busy }) => {
  const { quote, loading, refresh, free, left, cost, exact, unit, short, share, runs } = useRunCost(server, model, row, table, busy);
  const [spin, setSpin] = useState(false);
  const how = free === "unlimited" ? (quote?.free?.available === false ? `Unlimited isn't active on your ${server.name} plan. It won't switch to credits.` : quote?.free?.remaining != null ? `${quote.free.remaining} unlimited runs left` : "on Unlimited")
    : free ? "Relax mode, the real cost shows after it finishes"
    : cost == null ? (loading ? "" : quote?.error === "signin" ? `Sign in to ${server.name} under MCP Connectors to see it` : "Measured after your first run with these settings")
    : exact ? "a run" : "a run, estimated";
  return (
    <div className="sos-run-cost-line" data-short={short ? "" : undefined}>
      <div className="sos-run-money">
        <span className="sos-run-this" title={quote?.basis || (exact ? `Quoted by ${server.name}` : undefined)}><Coins aria-hidden />
          {cost == null ? (loading ? <span className="sos-skel-inline" style={{ ["--w" as any]: "9ch", height: 13 }} /> : <b>No price yet</b>) : free === "relax" ? <b>Relax</b> : <b>{fmtCredits(cost)} {cost === 1 ? unit.replace(/s$/, "") : unit}</b>}<span>{how}</span></span>
        {left != null && <button type="button" className="sos-run-left" title={`Credits left on ${server.name}. Press to refresh.`} onClick={async () => { setSpin(true); try { await refresh(server.id); } finally { setSpin(false); } }}>
          <b>{fmtCredits(left)}</b><span>left{short ? `, ${fmtCredits(cost! - left)} short` : runs != null && runs > 0 ? `, about ${runs.toLocaleString()} run${runs === 1 ? "" : "s"}` : ""}</span><RefreshCw className={spin ? "animate-spin" : ""} aria-hidden /></button>}
      </div>
      {left != null && <div className="sos-run-meter" aria-hidden><i style={{ width: `${share}%` }} data-none={share ? undefined : ""} /></div>}
      {(quote?.warnings || []).map((w) => <p key={w} className="sos-run-warn"><AlertTriangle aria-hidden />{w} It won't run until this fits.</p>)}
      {row.settings?.aspect && model?.aspectsUnverified?.includes(row.settings.aspect) && <p className="sos-run-warn is-soft"><AlertTriangle aria-hidden />{server.name} doesn't list {row.settings.aspect}, so it may refuse this run.</p>}
    </div>
  );
};

export const RunSettings: React.FC<{ row: RunRow; label?: string; locked?: boolean; running?: boolean; modelName: (id: string) => string; onSave: (c: RunPatch) => void | Promise<unknown>; children?: React.ReactNode; /** The options open inside the bar and push the page down, instead of floating over it. */ inline?: boolean }> = ({ row, label, locked, running, modelName, onSave, children, inline }) => {
  const { servers, rows, reload } = useMcpCatalog();
  const phone = usePhone();
  const s = row.settings || {};
  const kind = row.kind, video = kind === "video";
  const server = servers.find((x) => x.id === s.mcp) || servers.find((x) => row.tool !== "any" && toolFor(x.name) === row.tool) || servers[0];
  const models = useMemo(() => modelsFor(server, rows, kind) as RunSpec[], [server, rows, kind]);
  const model = findModel(models, s.model);
  const now: RunChoice = { model: s.model || "any", aspect: s.aspect || "16:9", duration: s.duration || "5s", resolution: s.resolution || "" };
  const secs = secondsOf(now.duration);
  const sizes = resolutionsOf(model, kind);
  const refs = row.references || [];
  const [open, setOpen] = useState<Part | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: RunPatch } | null>(null);
  const [saved, setSaved] = useState<Part | null>(null);
  const [q, setQ] = useState("");
  const [len, setLen] = useState(secs);
  const bar = useRef<HTMLDivElement>(null), pop = useRef<HTMLDivElement>(null);
  const btns = useRef<Partial<Record<Part, HTMLButtonElement | null>>>({});
  const popId = React.useId();

  const save = (part: Part, patch: Partial<RunChoice> & { mcp?: string; tool?: Tool; free?: boolean; kind?: Kind }, text?: string | null) => {
    const { tool = row.tool, free = !!s.free, kind: to = kind, ...rest } = patch;
    const { free: _f, duration: _d, ...keep } = s;
    const { duration: _n, ...picked } = rest;
    const next = { ...keep, ...picked, ...(to === "video" ? { duration: rest.duration ?? s.duration ?? now.duration } : {}), ...(free ? { free: true } : {}) };
    setNote(text ? { text, undo: { kind, tool: row.tool, settings: { ...s } } } : null);
    setSaved(part);
    void onSave({ kind: to, tool, settings: next });
  };
  useEffect(() => { if (!saved) return; const t = setTimeout(() => setSaved(null), 1400); return () => clearTimeout(t); }, [saved, row.settings]);

  const pickModel = (m: RunSpec) => {
    if (m.id === model?.id) return;
    const next = fitRun(m, now, kind);
    if(model?.fuserSchema||m.fuserSchema){void onSave({kind,tool:row.tool,settings:{...s,...next,fuser_params:{},free:false}});return;}
    save("model", { ...next, free: !!s.free && !!m.freeMode }, movedNote(m.label, now, next, kind));
  };
  const pickKind = (to: Kind) => {
    if (to === kind) return;
    const list = modelsFor(server, rows, to) as RunSpec[], m = list[0];
    const synced = rows.some((x) => x.server_id === server?.id);
    if (!m || (synced && m.id === "any")) return setNote({ text: `${server?.name || "This engine"} has no ${to} models. Pick another engine first.` });
    save("type", { ...fitRun(m, now, to), kind: to, free: !!s.free && !!m.freeMode }, `Now makes ${to === "image" ? "an image" : "a video"} with ${m.label}.`);
  };
  const pickEngine = (id: string) => {
    const to = servers.find((x) => x.id === id);
    if (!to || (id === server?.id && s.mcp === id)) return;
    const list = modelsFor(to, rows, kind) as RunSpec[];
    const same = findModel(list, s.model), m = same || list[0];
    if (!m) { save("engine", {mcp:id,tool:toolFor(to.name),model:"any",free:false}, `Sync ${to.name} models first.`); return; }
    const next = fitRun(m, now, kind);
    if(model?.fuserSchema||m.fuserSchema){void onSave({kind,tool:toolFor(to.name),settings:{...s,...next,mcp:id,fuser_params:{},free:false}});return;}
    const moved = movedNote(m.label, now, next, kind);
    save("engine", { ...next, mcp: id, tool: toolFor(to.name), free: !!s.free && !!m.freeMode }, same ? moved : `${to.name} runs this with ${m.label}.${moved ? " " + moved : ""}`);
  };

  // The slider moves freely; the length is saved when it rests, and always before the panel closes.
  const waiting = useRef<{ t: ReturnType<typeof setTimeout>; n: number } | null>(null);
  const flush = () => { const w = waiting.current; if (!w) return; clearTimeout(w.t); waiting.current = null; if (w.n !== secs) save("length", { duration: `${w.n}s` }); };
  const flushRef = useRef(flush); flushRef.current = flush;
  const slide = (n: number) => { setLen(n); if (waiting.current) clearTimeout(waiting.current.t); waiting.current = { n, t: setTimeout(() => flushRef.current(), 450) }; };
  useEffect(() => () => flushRef.current(), []);
  useEffect(() => { if (!waiting.current) setLen(fitSeconds(model, secs)); }, [secs, model?.id, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (p: Part) => { flush(); setQ(""); setOpen(p); };
  const close = useCallback((focus = true) => { flushRef.current(); setOpen((p) => { if (p && focus) btns.current[p]?.focus({ preventScroll: true }); return null; }); }, []);
  useEffect(() => { if (locked) close(false); }, [locked, close]);

  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const place = useCallback(() => {
    const r = open && btns.current[open]?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(PART[open!].width, window.innerWidth - 24);
    const below = window.innerHeight - r.bottom - 20, above = r.top - 20, up = below < 300 && above > below;
    setPos({ width, left: Math.min(Math.max(12, r.left + r.width / 2 - width / 2), window.innerWidth - width - 12), maxHeight: Math.min(440, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }) });
  }, [open]);
  useLayoutEffect(() => { place(); }, [place]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { const t = e.target as Node; if (!pop.current?.contains(t) && !bar.current?.contains(t)) close(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc, true);
    window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, place, close]);
  // Put the keyboard inside the panel, and bring the chosen option into view.
  useEffect(() => {
    if (!open) return;
    const f = requestAnimationFrame(() => {
      const box = pop.current; if (!box) return;
      const on = box.querySelector<HTMLElement>('.sos-run-body [aria-pressed="true"]'), body = box.querySelector<HTMLElement>(".sos-run-body");
      if (on && body) body.scrollTop = Math.max(0, on.offsetTop - body.clientHeight / 2);
      const find = box.querySelector<HTMLElement>("input[type=text]");
      (find && window.matchMedia("(pointer: fine)").matches ? find : on || box).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(f);
  }, [open]);

  if (!server && !s.model) return children ? <div className="sos-run">{children}</div> : null;
  const total = (m: RunSpec | undefined, res: string, n: number) => creditsFor(m?.cps, res || m?.resolutions?.[0], video ? n : 1)?.total;
  const price = (n: number | undefined) => (n == null ? null : <span className="sos-run-cost">~{fmtCredits(n)} {model?.unit && model.unit !== "credits" ? model.unit : "cr"}</span>);
  const parts: { id: Part; text: string; pre?: React.ReactNode; bare?: boolean; opts: { v: string; t: string }[]; value: string; pick: (v: string) => void }[] = [
    { id: "type", text: video ? "Video" : "Image", bare: true, pre: video ? <Film className="sos-run-kind" aria-hidden /> : <ImageIcon className="sos-run-kind" aria-hidden />, opts: [{ v: "video", t: "Video" }, { v: "image", t: "Image" }], value: kind, pick: (v) => pickKind(v as Kind) },
    { id: "engine", text: server?.name || "Choose", opts: servers.map((x) => ({ v: x.id, t: x.name })), value: server?.id || "", pick: pickEngine },
    { id: "model", text: model?.label || (s.model && s.model !== "any" ? modelName(String(s.model)) : "Choose model"), opts: models.map((m) => ({ v: m.id, t: m.label })), value: model?.id || "", pick: (v) => { const m = models.find((x) => x.id === v); if (m) pickModel(m); } },
    ...(!model?.fuserSchema||model.fuserSchema.inputs.some(i=>/^(aspect_ratio|aspectRatio|image_size)$/.test(i.id)) ? [{ id: "aspect" as Part, text: now.aspect, pre: <Shape a={now.aspect} />, opts: aspectsOf(model).map((a) => ({ v: a, t: a })), value: now.aspect, pick: (v: string) => v !== now.aspect && save("aspect", { aspect: v }) }] : []),
    ...(video && (!model?.fuserSchema||model.fuserSchema.inputs.some(i=>i.id==="duration"||i.id==="num_frames")) ? [{ id: "length" as Part, text: `${secs}s`, opts: range(model).map((n) => ({ v: `${n}s`, t: `${n}s` })), value: `${secs}s`, pick: (v: string) => v !== `${secs}s` && save("length", { duration: v }) }] : []),
    ...(sizes.length ? [{ id: "quality" as Part, text: now.resolution ? tier(now.resolution) : "Quality", opts: sizes.map((r) => ({ v: r, t: tier(r) })), value: now.resolution, pick: (v: string) => v !== now.resolution && save("quality", { resolution: v }) }] : []),
  ];
  const cur = parts.find((p) => p.id === open);
  const found = models.filter((m) => !q.trim() || `${m.label} ${m.id} ${m.note||""} ${m.fuserSchema?.inputs.filter(i=>i.id==="model"||i.id==="model_type").flatMap(i=>i.values||[]).join(" ")||""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const over = (m: RunSpec) => { const u = refUsage(refs, m); return u.over.length > 0 || u.overTotal; };

  const body = !cur ? null : cur.id === "type" ? (
    <div className="sos-run-grid is-two">{(["video", "image"] as Kind[]).map((k) => <button key={k} type="button" aria-pressed={k === kind} className="sos-run-tile" onClick={() => { pickKind(k); if (!phone) close(); }}><span className="sos-run-tile-box">{k === "video" ? <Film size={20} aria-hidden /> : <ImageIcon size={20} aria-hidden />}</span>{k === "video" ? "Video" : "Image"}</button>)}</div>
  ) : cur.id === "engine" ? (
    <EnginePanel servers={servers} current={server} reload={reload} kind={kind} count={(x) => modelsFor(x, rows, kind).length} onPick={(id) => { pickEngine(id); if (!phone) close(); }} />
  ) : cur.id === "model" ? (
    <>
      <div className="sos-run-list">
        {found.map((m) => (
          <button key={m.id} type="button" aria-pressed={m.id === model?.id} className="sos-run-opt" onClick={() => { pickModel(m); if (!phone && !m.freeMode) close(); }}>
            <span className="min-w-0 flex-1"><b>{m.label}</b>
              <small data-warn={over(m) ? "" : undefined}>{m.fuserSchema ? (m.note?.includes("Required:") ? m.note.split("Required:")[1] + " required" : "Live Fuser model · exact quote") : over(m) ? `Takes fewer than your ${refs.length} references` : [video && (m.duration || m.options?.length) ? `${range(m)[0]} to ${range(m).slice(-1)[0]}s` : "", m.resolutions?.length ? `up to ${tier(m.resolutions[m.resolutions.length - 1])}` : ""].filter(Boolean).join(", ") || (m.freeMode ? "" : "Default settings")}</small></span>
            {m.freeMode && <span className="sos-run-free" title={m.freeMode === "unlimited" ? "Works with Unlimited" : "Works with Relax mode"}>{m.freeMode === "unlimited" ? <InfinityIcon aria-hidden /> : <Moon aria-hidden />}</span>}
            {price(total(m, m.resolutions && !m.resolutions.includes(now.resolution) ? m.resolutions[Math.min(1, m.resolutions.length - 1)] : now.resolution, fitSeconds(m, secs)))}
            <Check className="sos-run-tick" aria-hidden />
          </button>))}
        {!found.length && <p className="sos-run-empty">{!models.length ? "No model catalog synced yet. Use Sync models in the engine menu." : `No model matches “${q}”.`}</p>}
      </div>
      {model?.freeMode && (
        <button type="button" role="switch" aria-checked={!!s.free} className="sos-run-switch" onClick={() => save("model", { free: !s.free })}>
          <span className="min-w-0 flex-1"><b>{model.freeMode === "unlimited" ? "Use Unlimited" : "Use Relax mode"}</b><small>{model.freeMode === "unlimited" ? "No credits. Runs through Claude chat." : "Slower queue, fewer or no credits."}</small></span><i aria-hidden />
        </button>)}
    </>
  ) : cur.id === "aspect" ? (
    <div className="sos-run-grid">{cur.opts.map((o) => (
      <button key={o.v} type="button" aria-pressed={o.v === cur.value} className="sos-run-tile" title={model?.aspectsUnverified?.includes(o.v) ? `${server?.name} doesn't list ${o.v}; it may refuse it` : undefined} onClick={() => { cur.pick(o.v); if (!phone) close(); }}>
        <span className="sos-run-tile-box"><Shape a={o.v} size={26} /></span>{o.t}{model?.aspectsUnverified?.includes(o.v) && <small>may fail</small>}
      </button>))}</div>
  ) : cur.id === "length" ? (
    model?.options && model.options.length <= 6 ? (
      <div className="sos-run-grid">{cur.opts.map((o) => <button key={o.v} type="button" aria-pressed={o.v === cur.value} className="sos-run-tile is-text" onClick={() => { cur.pick(o.v); if (!phone) close(); }}>{o.t}{price(total(model, now.resolution, secondsOf(o.v)))}</button>)}</div>
    ) : (
      <div className="sos-run-slider"><DurationSlider value={len} onChange={(n) => { if (n !== len) slide(n); }} min={model?.duration?.min ?? 1} max={Math.max(10, model?.duration?.max ?? 30)} limit={model?.duration?.max ?? 30} options={model?.options}
        footer={total(model, now.resolution, len) != null ? <p className="sos-run-total">About {fmtCredits(total(model, now.resolution, len)!)} {model?.unit || "credits"} for {len}s</p> : null} /></div>
    )
  ) : (
    <div className="sos-run-list">{cur.opts.map((o) => <button key={o.v} type="button" aria-pressed={o.v === cur.value} className="sos-run-opt" onClick={() => { cur.pick(o.v); if (!phone) close(); }}><span className="flex-1"><b>{o.t}</b></span>{price(total(model, o.v, secs))}<Check className="sos-run-tick" aria-hidden /></button>)}</div>
  );
  const search = cur?.id === "model" && models.length > 6 && (
    <label className="sos-run-search"><Search aria-hidden /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search models" aria-label="Search models" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
      onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { pickModel(found[0]); if (!phone) close(); } }} /></label>
  );
  const drawer = inline && !phone;
  const host = typeof document !== "undefined" ? document.querySelector(".studio-os-root") || document.body : null;

  return (
    <div className="sos-run" data-no-swipe>
      <div className="sos-run-card">
      <div ref={bar} className="sos-run-bar" role="group" aria-label={label || "Generation settings"} data-locked={locked ? "" : undefined}>
        {label && <span className="sos-run-label">{label}</span>}
        {parts.map((p) => (
          <React.Fragment key={p.id}>
            {/* Hidden native twin, so an AI you allow to use the screen can pick settings here too. */}
            <select className="sos-tselect-native" tabIndex={-1} aria-hidden="true" aria-label={PART[p.id].field} disabled={locked} value={p.value} onChange={(e) => p.pick(e.target.value)}>
              {!p.opts.some((o) => o.v === p.value) && <option value={p.value}>{p.text}</option>}
              {p.opts.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
            </select>
            <button ref={(el) => { btns.current[p.id] = el; }} type="button" className="sos-run-seg" data-part={p.id} data-saved={saved === p.id ? "" : undefined} disabled={locked}
              aria-label={`${PART[p.id].name}: ${p.text}`} aria-haspopup="dialog" aria-expanded={open === p.id} aria-controls={open === p.id ? popId : undefined}
              title={locked ? "You can change this when the run finishes" : `Change ${PART[p.id].name.toLowerCase()}`} onClick={() => (open === p.id ? close() : show(p.id))}>
              {p.pre}{!p.bare && <span className="truncate">{p.text}</span>}
              {p.id === "model" && s.free && model?.freeMode && (model.freeMode === "unlimited" ? <InfinityIcon className="sos-run-mini" aria-label="Unlimited on" /> : <Moon className="sos-run-mini" aria-label="Relax mode on" />)}
              {saved === p.id ? <Check className="sos-run-chev" aria-hidden /> : <ChevronDown className="sos-run-chev" aria-hidden />}
            </button>
          </React.Fragment>))}
        {children}
      </div>
      {drawer && <AnimatePresence initial={false}>
        {open && cur && (
          <motion.div key="drawer" className="sos-run-drawer" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            onAnimationComplete={() => pop.current?.closest(".sos-run-card")?.scrollIntoView({ block: "nearest", behavior: "smooth" })}
            onKeyDown={(e) => { if (e.key.startsWith("Arrow")) e.stopPropagation(); }}>
            <div ref={pop} id={popId} role="dialog" aria-label={`Choose ${PART[open].name.toLowerCase()}`} tabIndex={-1} className="sos-run-pop is-inline" data-part={open}>
              {search}
              <div className="sos-run-body">{body}</div>
            </div>
          </motion.div>)}
      </AnimatePresence>}
      {model?.fuserSchema && fuserControls(model.fuserSchema).length>0 && <details className="px-3 py-2 text-xs" style={{borderTop:"1px solid var(--sos-border)"}}>
        <summary className="cursor-pointer">Fuser model options · {model.label}</summary>
        <div className="grid grid-cols-2 gap-2 py-2">
        {fuserControls(model.fuserSchema).map(i=>{
          const value=s.fuser_params?.[i.id]??i.defaultValue??"";
          const setValue=(v:any)=>void onSave({kind,tool:row.tool,settings:{...s,fuser_params:{...(s.fuser_params||{}),[i.id]:v}}});
          const cls="rounded-md p-1.5 w-full block";
          return <label key={i.id} className="min-w-0" title={i.description}>{fuserSocketLabel(i)}
            {i.kind==="enum"?<select className={cls} disabled={locked} value={String(value)} onChange={e=>setValue(e.target.value)}>{i.defaultValue===undefined&&<option value="">Choose</option>}{i.values?.map(v=><option key={v} value={v}>{v}</option>)}</select>:
            i.kind==="boolean"?<input type="checkbox" disabled={locked} checked={!!value} onChange={e=>setValue(e.target.checked)}/>:
            i.kind==="number"?<input className={cls} disabled={locked} type="number" min={i.min} max={i.max} step="any" value={String(value)} onChange={e=>{if(e.target.value!=="")setValue(Number(e.target.value));}}/>:
            <input className={cls} disabled={locked} value={String(value)} onChange={e=>setValue(e.target.value)} />}
          </label>;
        })}
        </div>
      </details>}
      {server && <CostLine server={server} model={model} row={row} busy={running} table={total(model, now.resolution, secs)} />}
      </div>
      <span className="sr-only" role="status">{saved ? `${PART[saved].name} saved` : ""}</span>
      {note && !locked && (
        <p className="sos-run-note" role="status"><span>{note.text}</span>
          {note.undo && <button type="button" onClick={() => { void onSave(note.undo!); setNote(null); }}><Undo2 aria-hidden />Undo</button>}
          <button type="button" aria-label="Dismiss" onClick={() => setNote(null)}><X aria-hidden /></button></p>)}
      {host && !drawer && createPortal(
        <AnimatePresence>
          {open && cur && (phone || pos) && (
            <motion.div key={phone ? "sheet" : open} className={phone ? "sos-run-layer" : undefined} data-no-swipe initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
              onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key.startsWith("Arrow")) e.stopPropagation(); }}>
              <motion.div ref={pop} id={popId} role="dialog" aria-label={`Choose ${PART[open].name.toLowerCase()}`} tabIndex={-1} className={`sos-run-pop${phone ? " is-sheet" : ""}`} style={phone ? undefined : pos!}
                initial={phone ? { y: 60 } : { scale: 0.97 }} animate={phone ? { y: 0 } : { scale: 1 }} exit={phone ? { y: 60 } : { scale: 0.98 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
                {phone && <div className="sos-run-head">
                  <div className="sos-run-tabs">{parts.map((p) => <button key={p.id} type="button" aria-label={`${PART[p.id].name}: ${p.text}`} aria-pressed={p.id === open} onClick={() => show(p.id)}><small>{PART[p.id].name}</small>{p.bare ? p.pre : <span className="truncate">{p.text}</span>}</button>)}</div>
                </div>}
                {search}
                <div className="sos-run-body">{body}</div>
                {phone && <button type="button" className="sos-run-done" onClick={() => close()}>Done</button>}
              </motion.div>
            </motion.div>)}
        </AnimatePresence>, host)}
    </div>
  );
};
