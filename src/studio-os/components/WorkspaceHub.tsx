/**
 * Workspace ↔ Creative Hub ↔ client portal.
 *  - EpisodeBar: episode tabs for series projects (Ep 1 … Ep N, counts, "No episode").
 *  - useHubAssets: Creative Hub assets that came from this project's prompts, live.
 *  - ApproveToHub: approve a generated result into the project's Creative Hub & Visual Bible —
 *    kind worked out from the prompt's tags, stacks as a new version on an existing asset with the same name,
 *    tagged with episodes and a milestone, and optionally sent to the client (with email, or quietly).
 *  - HubChip: the asset's live status on the prompt card (Draft / Client review / Approved / Changes).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { BookImage, Check, ChevronLeft, ChevronRight, Flag, Layers, Loader2, Mail, Send, ShieldCheck, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { ActivePill, EASE } from "../motion";
import { StudioVideoPlayer, VideoPoster } from "./MediaLibrary";
import { studioVideoPreview } from "./studioVideoPreview";
import { revealWorkspaceChip } from "./workspaceNavigation";

/* ---------- episodes ---------- */
export type EpisodeSel = "all" | number; // 0 = prompts with no episode yet

export const EpisodeBar: React.FC<{ count: number; value: EpisodeSel; onChange: (v: EpisodeSel) => void; counts: Record<number, number>; total: number; hub?: Record<number, number>; loading?: boolean }> = ({ count, value, onChange, counts, total, hub = {}, loading }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const sync = () => {
    const el = ref.current; if (!el) return;
    const l = el.scrollLeft > 4, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge((prev) => prev.l === l && prev.r === r ? prev : { l, r });
  };
  useEffect(() => { sync(); const el = ref.current; if (!el) return; const ro = new ResizeObserver(sync); ro.observe(el); return () => ro.disconnect(); }, [count]);
  // keep the active tab in view
  const prefersReduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      const active = el?.querySelector<HTMLElement>(`[data-ep="${value}"]`);
      if (el && active) revealWorkspaceChip(el, active, prefersReduced());
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  const nudge = (d: number) => ref.current?.scrollBy({ left: d * 240, behavior: prefersReduced() ? "auto" : "smooth" });
  const none = counts[0] || 0;
  const items: { id: EpisodeSel; label: string; n: number }[] = [
    { id: "all", label: "All episodes", n: total },
    ...Array.from({ length: count }, (_, i) => ({ id: i + 1, label: `Ep ${i + 1}`, n: counts[i + 1] || 0 })),
    ...(none ? [{ id: 0 as EpisodeSel, label: "No episode", n: none }] : []),
  ];
  return (
    <div className="sos-card p-1.5 relative" role="tablist" aria-label="Episodes">
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => nudge(-1)} className="shrink-0 w-8 h-8 rounded-full grid place-items-center transition-opacity" style={{ color: "var(--sos-text-2)", opacity: edge.l ? 1 : 0.25 }} aria-label="Earlier episodes" disabled={!edge.l}><ChevronLeft className="w-4 h-4" /></button>
        <div ref={ref} onScroll={sync} className="ws-ep-scroller flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar"
          style={{ maskImage: `linear-gradient(90deg, ${edge.l ? "transparent" : "#000"} 0, #000 24px, #000 calc(100% - 24px), ${edge.r ? "transparent" : "#000"} 100%)` }}>
          {items.map((it) => {
            const on = value === it.id;
            const has = it.n > 0;
            return (
              <button key={String(it.id)} data-ep={String(it.id)} role="tab" aria-selected={on} type="button" onClick={() => onChange(it.id)}
                className="relative shrink-0 h-9 px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                style={{ color: on ? "#fff" : has ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
                {on && <span aria-hidden className="absolute inset-0 pointer-events-none rounded-full sos-workspace-chip-reveal" style={{ background: "var(--sos-grad)" }} />}
                <span className="relative z-[1]">{it.label}</span>
                {loading ? <span className="relative z-[1] sos-skel-inline" style={{ ["--w" as any]: "18px", height: 18 }} aria-hidden /> : has && <span key={`n${it.n}`} className="relative z-[1] sos-tabular text-[10.5px] min-w-[18px] h-[18px] px-1 rounded-full grid place-items-center sos-enter-fade" style={on ? { background: "rgba(255,255,255,.22)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{it.n}</span>}
                {typeof it.id === "number" && it.id > 0 && (hub[it.id] || 0) > 0 && <span className="relative z-[1] w-1.5 h-1.5 rounded-full" style={{ background: on ? "#fff" : "#14B8A6" }} title={`${hub[it.id]} in the Creative Hub`} />}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => nudge(1)} className="shrink-0 w-8 h-8 rounded-full grid place-items-center transition-opacity" style={{ color: "var(--sos-text-2)", opacity: edge.r ? 1 : 0.25 }} aria-label="Later episodes" disabled={!edge.r}><ChevronRight className="w-4 h-4" /></button>
      </div>
    </div>
  );
};

/* ---------- hub assets ---------- */
export interface HubAsset { id: string; name: string; kind: string; status: string; episodes: number[]; gate_id: string | null; source_prompt_id: string | null; current_version_id: string | null; approved_version_id: string | null; portal_visible: boolean; updated_at: string }
export interface Gate { id: string; name: string; episode: number | null; order_index: number; status: string; needs_client_approval: boolean }

export function useHubAssets(projectId: string | null) {
  const [assets, setAssets] = useState<HubAsset[]>([]);
  const [gates, setGates] = useState<Gate[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!projectId || !supabase) { setAssets([]); setGates([]); return; }
    let off = false;
    Promise.all([
      supabase.from("studio_assets").select("id,name,kind,status,episodes,gate_id,source_prompt_id,current_version_id,approved_version_id,portal_visible,updated_at").eq("project_id", projectId).is("archived_at", null),
      supabase.from("studio_gates").select("id,name,episode,order_index,status,needs_client_approval").eq("project_id", projectId).is("archived_at", null).order("episode", { nullsFirst: true }).order("order_index"),
    ]).then(([a, g]) => { if (!off) { setAssets((a.data || []) as HubAsset[]); setGates((g.data || []) as Gate[]); } });
    return () => { off = true; };
  }, [projectId, tick]);
  useEffect(() => {
    if (!projectId || !supabase) return;
    const ch = supabase.channel(`ws-hub-${projectId}`).on("postgres_changes", { event: "*", schema: "public", table: "studio_assets", filter: `project_id=eq.${projectId}` }, () => setTick((t) => t + 1)).subscribe();
    return () => { supabase!.removeChannel(ch); };
  }, [projectId]);
  return { assets, gates, reload: () => setTick((t) => t + 1) };
}

export const HUB_STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  draft: { label: "In Hub · internal", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" },
  in_review: { label: "With client", bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)" },
  approved: { label: "Client approved", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)" },
  changes_requested: { label: "Client wants changes", bg: "var(--sos-danger-bg, #FDECEC)", fg: "var(--sos-danger-text)" },
  locked: { label: "Locked", bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)" },
};

export const HubChip: React.FC<{ a: HubAsset; onOpen?: () => void; wrap?: boolean }> = ({ a, onOpen, wrap = false }) => {
  const st = HUB_STATUS[a.status] || HUB_STATUS.draft;
  const layout = wrap ? "max-w-full min-w-0 min-h-9 py-1 text-left" : "h-6 whitespace-nowrap";
  return (
    <button type="button" onClick={onOpen} className={`inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-semibold ${layout}`} style={{ background: st.bg, color: st.fg }} title={`${a.name} in the Creative Hub — open it`}>
      {a.status === "approved" ? <ShieldCheck className="w-3 h-3 shrink-0" /> : <BookImage className="w-3 h-3 shrink-0" />}
      {wrap ? <span className="min-w-0 [overflow-wrap:anywhere]">{a.name} <span className="whitespace-nowrap">· {st.label}</span></span> : <>{a.name} · {st.label}</>}
    </button>
  );
};

/* ---------- tags → hub kind, title → asset name ---------- */
const KIND_FROM_TAG: [RegExp, string][] = [
  [/\b(character|real figure|cast|hero|villain|charsheet|character sheet|turnaround)\b/i, "character"],
  [/\b(location|environment|set|place|interior|exterior|landscape)\b/i, "environment"],
  [/\b(costume|wardrobe|outfit|dress)\b/i, "costume"],
  [/\b(prop|props|object|weapon|artefact|artifact)\b/i, "prop"],
  [/\b(vehicle|car|boat|chariot|cart)\b/i, "vehicle"],
  [/\b(background|bg|backdrop|plate)\b/i, "background"],
  [/\b(palette|colour|color)\b/i, "palette"],
  [/\b(storyboard|board)\b/i, "storyboard"],
  [/\b(moodboard|mood)\b/i, "moodboard"],
  [/\b(brand|logo|packaging)\b/i, "brand"],
];
export const HUB_KINDS: { id: string; label: string }[] = [
  { id: "character", label: "Character" }, { id: "environment", label: "Environment" }, { id: "costume", label: "Costume" }, { id: "prop", label: "Prop" },
  { id: "vehicle", label: "Vehicle" }, { id: "background", label: "Background" }, { id: "palette", label: "Colour palette" }, { id: "brand", label: "Brand asset" },
  { id: "cinematography", label: "Cinematography ref" }, { id: "storyboard", label: "Storyboard" }, { id: "moodboard", label: "Moodboard" }, { id: "concept", label: "Concept" }, { id: "art_direction", label: "Art direction" },
];
/** Strong phrases in the prompt text itself (when tags/title say nothing) — decides Characters vs Creative Hub in the portal. */
const KIND_FROM_PROMPT: [RegExp, string][] = [
  [/\b(character|costume|wardrobe)\s+(reference\s+)?(sheet|turnaround|model sheet)|\bturnaround\b|\bexpression sheet\b|\b(head[- ]and[- ]shoulders|full[- ]body|head to (feet|toe))\b/i, "character"],
  [/\b(storyboard|story board|panel(s)? \d|shot \d+ of)\b/i, "storyboard"],
  [/\b(mood ?board)\b/i, "moodboard"],
  [/\b(prop (reference )?sheet|product shot|isolated (object|prop))\b/i, "prop"],
  [/\b(wide (cinematic )?(film )?still|establishing shot|location|environment|landscape|interior of|exterior of)\b/i, "environment"],
  [/\b(colou?r palette|swatch(es)?)\b/i, "palette"],
];
export function kindFor(p: { tags?: string[]; title: string; prompt?: string; milestone?: string | null }): string {
  for (const t of p.tags || []) for (const [re, k] of KIND_FROM_TAG) if (re.test(t)) return k;
  for (const [re, k] of KIND_FROM_TAG) if (re.test(p.title)) return k;
  if (/\b(sheet|portrait|face)\b/i.test(p.title)) return "character";
  const head = String(p.prompt || "").slice(0, 400);
  for (const [re, k] of KIND_FROM_PROMPT) if (re.test(head)) return k;
  if (p.milestone) for (const [re, k] of KIND_FROM_TAG) if (re.test(p.milestone)) return k;
  return "concept";
}
/** "Ep5 · @MADHAI character sheet" → "Madhai"; "Opening — diya lit at dusk" stays. */
/** "The man: Haridas Thakur, the great saint of the holy name, …" → { name, about } */
export function subjectFrom(prompt?: string | null): { name: string; about: string } | null {
  const text = String(prompt || "");
  const keyRe = /\b(?:the\s+(?:man|woman|boy|girl|child|old man|old woman|young man|young woman|character|saint|king|queen|figure|hero|villain|place|location|setting)|character|subject|location|setting|name)\s*[:—–-]\s*/gi;
  const nameRe = /^([A-Z][\p{L}'’.-]*(?:\s+(?:[A-Z][\p{L}'’.-]*|of|the|de|da|van|von)){0,4})\s*(?:[,—–(-]\s*([^\n]{0,220}))?/u;
  let m: RegExpMatchArray | null = null;
  for (const k of text.matchAll(keyRe)) { m = text.slice(k.index! + k[0].length).match(nameRe); if (m && !/^(A|An|The|One|Two|Exactly|Strict|Critical|STRICT|CRITICAL)$/.test(m[1])) break; m = null; }
  if (!m) return null;
  const name = m[1].replace(/\s+(of|the|de|da|van|von)$/i, "").trim();
  if (name.length < 3 || /^(A|An|The|One|Two|Exactly|Strict|Critical)$/i.test(name)) return null;
  let about = (m[2] || "").split(/(?<=[a-z0-9)])\.\s/)[0].replace(/[.\s]+$/, "").trim();
  if (about) about = about[0].toUpperCase() + about.slice(1);
  return { name, about };
}
/** Default Hub name: the character/location named in the prompt, else the cleaned title. */
export function defaultName(p: { title: string; prompt?: string | null }): string {
  return subjectFrom(p.prompt)?.name || nameFor(p.title);
}
export function nameFor(title: string): string {
  let t = title.replace(/^\s*ep\.?\s*\d+\s*[·:\-–—|]\s*/i, "").replace(/@/g, "")
    .replace(/\b(character|reference|ref|turnaround|model|concept)?\s*(sheet|sheets)\b/gi, "").replace(/\b(location|environment|prop|costume)\s+(plate|ref|reference)\b/gi, "$1")
    .replace(/\s{2,}/g, " ").replace(/[\s·\-–—:]+$/, "").trim();
  if (/^[A-Z0-9_ ]+$/.test(t) && /[A-Z]{3,}/.test(t)) t = t.toLowerCase().replace(/(^|[\s_])([a-z])/g, (_m, a, b) => `${a === "_" ? " " : a}${b.toUpperCase()}`);
  return t.slice(0, 80) || title.slice(0, 80);
}

const portalRoot = () => (document.querySelector(".studio-os-root") as HTMLElement) || document.body;
const isVid = (u: string, k?: string) => k === "video" || /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(u);

/* ---------- approve to hub ---------- */
export interface ApproveSource { id: string; code: string; title: string; tags?: string[]; prompt?: string; episode?: number | null; project_id: string; results: { url: string; kind?: string; thumb?: string; at?: string }[] }

export const ApproveToHub: React.FC<{
  open: boolean; onClose: () => void; p: ApproveSource; projectCode: string; episodeCount: number; assets: HubAsset[]; gates: Gate[];
  portalReady: boolean; initialIndex?: number;
  onDone: (msg: string, asset?: { id: string; name: string; index: number; url: string; sent: boolean }) => void;
}> = ({ open, onClose, p, projectCode, episodeCount, assets, gates, portalReady, initialIndex, onDone }) => {
  const results = p.results || [];
  const [pick, setPick] = useState<number>(initialIndex ?? Math.max(0, results.length - 1));
  const [kind, setKind] = useState(() => kindFor(p));
  const [name, setName] = useState(() => defaultName(p));
  const [about, setAbout] = useState(() => subjectFrom(p.prompt)?.about || "");
  const [eps, setEps] = useState<number[]>(p.episode ? [p.episode] : []);
  const [gate, setGate] = useState<string>("");
  const [share, setShare] = useState<"hub" | "notify" | "quiet">("hub");
  const [hasEmail, setHasEmail] = useState<boolean | null>(null);
  useEffect(() => {
    if (!open || !supabase) return;
    let off = false;
    (async () => {
      const { data: pr } = await supabase.from("studio_projects").select("client_id").eq("id", p.project_id).maybeSingle();
      if (!pr?.client_id) { if (!off) setHasEmail(false); return; }
      const { data: cs } = await supabase.from("studio_client_contacts").select("email").eq("client_id", pr.client_id).eq("is_portal_user", true).is("archived_at", null);
      if (!off) setHasEmail((cs || []).some((c: any) => /@/.test(String(c.email || ""))));
    })();
    return () => { off = true; };
  }, [open, p.project_id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setPick(initialIndex ?? Math.max(0, results.length - 1)); setKind(kindFor(p)); setName(defaultName(p)); setAbout(subjectFrom(p.prompt)?.about || ""); setEps(p.episode ? [p.episode] : []); setErr(null); setShare("hub");
  }, [open, p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const match = useMemo(() => assets.find((a) => a.kind === kind && a.name.trim().toLowerCase() === name.trim().toLowerCase()), [assets, kind, name]);
  // default milestone: the asset's, else the first open client-approval stage of the episode
  useEffect(() => {
    if (!open) return;
    if (match?.gate_id) return setGate(match.gate_id);
    const e = eps[0];
    const open_ = gates.filter((x) => (e ? x.episode === e : true) && x.status !== "approved");
    const fits = (x: Gate) => kindFor({ title: x.name }) === kind || (kind === "environment" && /character|location/i.test(x.name)) || (kind === "character" && /character/i.test(x.name));
    const g = open_.find((x) => x.needs_client_approval && fits(x)) || open_.find(fits) || open_.find((x) => x.needs_client_approval) || open_[0];
    setGate(g?.id || "");
  }, [open, match?.id, eps.join(","), kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const gateOpts = useMemo(() => {
    const scoped = gates.filter((g) => !eps.length || g.episode == null || eps.includes(g.episode));
    return scoped.length ? scoped : gates;
  }, [gates, eps]);
  const r = results[pick];
  const toggleEp = (n: number) => setEps((xs) => (xs.includes(n) ? xs.filter((x) => x !== n) : [...xs, n].sort((a, b) => a - b)));

  const approve = async () => {
    if (!supabase || !r || !name.trim()) return;
    setBusy(true); setErr(null);
    try {
      // 1) keep a lasting copy (private review bucket for images; CDN links expire)
      let url = r.url;
      try { url = (await studioApi<{ url: string }>("/api/studio-os/media/resolve", { body: { url: r.url, project_id: p.project_id, target: "review" } })).url; } catch { /* keep the original link */ }
      // 2) find or create the asset
      let id = match?.id;
      const episodes = Array.from(new Set([...(match?.episodes || []), ...eps])).sort((a, b) => a - b);
      if (!id) {
        const { data, error } = await supabase.from("studio_assets").insert({
          project_id: p.project_id, kind, name: name.trim().slice(0, 120), status: "draft", episodes, gate_id: gate || null, source_prompt_id: p.id,
          description: about.trim() || `From Workspace ${p.code}${p.episode ? ` · Episode ${p.episode}` : ""}`, sort: assets.length,
        }).select("id").single();
        if (error) throw error;
        id = data.id;
      } else {
        const { error } = await supabase.from("studio_assets").update({ episodes, gate_id: gate || match?.gate_id || null, source_prompt_id: p.id, ...(about.trim() ? { description: about.trim() } : {}) }).eq("id", id);
        if (error) throw error;
      }
      // 3) publish as the current version
      const { data: v, error: ve } = await supabase.rpc("studio_publish_asset_version", { p_asset: id, p_url: url, p_label: `${p.code}${p.episode ? ` · Ep ${p.episode}` : ""}` });
      if (ve) throw ve;
      await supabase.from("studio_asset_versions").update({ source_prompt_id: p.id }).eq("asset_id", id).eq("version", v);
      // 4) optionally share with the client (trigger notifies: email unless quiet)
      if (share !== "hub") {
        const { error } = await supabase.from("studio_assets").update({ share_quiet: share === "quiet", status: "in_review", portal_visible: true }).eq("id", id);
        if (error) throw error;
      }
      onDone(
        share === "hub" ? `${name.trim()} v${v} is in the Creative Hub` : share === "quiet" ? `${name.trim()} v${v} shared with the client quietly` : `${name.trim()} v${v} sent to the client for approval`,
        { id: id!, name: name.trim(), index: pick, url: r.url, sent: share !== "hub" },
      );
      onClose();
    } catch (e: any) {
      setErr(e?.message || "Couldn't approve it.");
    } finally { setBusy(false); }
  };

  const field = "w-full h-10 rounded-xl px-3 text-[13px] outline-none border";
  const fs: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0" style={{ background: "rgba(10,12,20,.45)", backdropFilter: "blur(6px)" }} onClick={() => !busy && onClose()} />
          <motion.div role="dialog" aria-modal="true" aria-label="Approve to Creative Hub" initial={{ y: 18, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 12, opacity: 0 }} transition={{ duration: 0.28, ease: EASE }}
            className="relative w-full max-w-[860px] max-h-[92vh] overflow-hidden rounded-[28px] grid md:grid-cols-[1.05fr_1fr]" style={{ background: "var(--sos-surface)", boxShadow: "0 40px 80px -30px rgba(16,24,40,.45)" }}>
            {/* preview */}
            <div className="relative p-4 flex flex-col gap-3" style={{ background: "var(--sos-surface-2)" }}>
              <div className="relative flex-1 min-h-[260px] rounded-2xl overflow-hidden grid place-items-center" style={{ background: "#0B0D14" }}>
                {r ? (isVid(r.url, r.kind) ? <StudioVideoPlayer original={r.url} className="max-h-[52vh] w-full object-contain" controls muted playsInline preload="none" /> : <img src={r.thumb || r.url} alt="" className="max-h-[52vh] w-full object-contain" />) : <p className="text-[13px] text-white/60">No results yet</p>}
                {r && <span className="absolute top-3 left-3 h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 text-white" style={{ background: "rgba(0,0,0,.5)", backdropFilter: "blur(6px)" }}>{p.code} · result {pick + 1}/{results.length}</span>}
              </div>
              {results.length > 1 && (
                <div className="flex gap-2 overflow-x-auto no-scrollbar">
                  {results.map((x, i) => (
                    <button key={x.url + i} type="button" onClick={() => setPick(i)} className="relative shrink-0 w-16 h-16 rounded-xl overflow-hidden" style={{ boxShadow: i === pick ? "0 0 0 2.5px var(--sos-primary)" : "0 0 0 1px var(--sos-border)" }} aria-label={`Result ${i + 1}`}>
                      {isVid(x.url, x.kind) ? <VideoPoster src={x.url} thumb={studioVideoPreview(x.url)?.poster || (x.thumb === x.url ? undefined : x.thumb)} /> : <img src={x.thumb || x.url} alt="" className="w-full h-full object-cover" loading="lazy" />}
                      {i === pick && <span className="absolute inset-0 grid place-items-center" style={{ background: "color-mix(in srgb, var(--sos-primary-fill) 25%, transparent)" }}><Check className="w-4 h-4 text-white" /></span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* form */}
            <div className="p-5 overflow-y-auto sos-scroll-thin flex flex-col gap-3.5">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-2xl grid place-items-center shrink-0" style={{ background: "color-mix(in srgb, #14B8A6 16%, transparent)", color: "#0F9F8F" }}><BookImage className="w-5 h-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-semibold leading-tight" style={{ color: "var(--sos-text-1)" }}>Approve to Creative Hub</p>
                  <p className="text-[12px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>{projectCode} · becomes an official reference in the Visual Bible</p>
                </div>
                <button type="button" onClick={onClose} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
              </div>

              <div className="grid grid-cols-[1fr_1.2fr] gap-2">
                <label className="text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>Section
                  <select value={kind} onChange={(e) => setKind(e.target.value)} className={`${field} mt-1`} style={fs}>{HUB_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
                </label>
                <label className="text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>Name
                  <input value={name} onChange={(e) => setName(e.target.value)} className={`${field} mt-1`} style={fs} list={`hub-names-${p.id}`} />
                  <datalist id={`hub-names-${p.id}`}>{assets.filter((a) => a.kind === kind).map((a) => <option key={a.id} value={a.name} />)}</datalist>
                </label>
              </div>
              <label className="block text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>What it is <span className="font-normal">(the client sees this under the name)</span>
                <input value={about} onChange={(e) => setAbout(e.target.value)} placeholder="e.g. The great saint of the holy name, Bengal c. 1510" className={`${field} mt-1`} style={fs} />
              </label>
              <p className="-mt-1.5 text-[11.5px] inline-flex items-center gap-1.5" style={{ color: match ? "#0F9F8F" : "var(--sos-text-3)" }}>
                <Layers className="w-3.5 h-3.5" /> {match ? `Adds a new version to "${match.name}" — earlier versions stay in its history` : "Creates a new entry in the Hub"}
              </p>

              {episodeCount > 1 && (
                <div>
                  <p className="text-[11.5px] font-semibold mb-1.5" style={{ color: "var(--sos-text-3)" }}>Appears in episodes {eps.length ? <span style={{ color: "var(--sos-primary)" }}>· {eps.map((e) => `Ep ${e}`).join(", ")}</span> : <span>· pick one or more</span>}</p>
                  <div className="flex flex-wrap gap-1">
                    {Array.from({ length: episodeCount }, (_, i) => i + 1).map((n) => (
                      <button key={n} type="button" onClick={() => toggleEp(n)} className="w-9 h-8 rounded-lg text-[12px] font-semibold sos-tabular transition-colors"
                        style={eps.includes(n) ? { background: "var(--sos-primary-fill, #5B3FE4)", color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{n}</button>
                    ))}
                  </div>
                </div>
              )}

              <label className="text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}><span className="inline-flex items-center gap-1"><Flag className="w-3.5 h-3.5" /> Milestone</span>
                <select value={gate} onChange={(e) => setGate(e.target.value)} className={`${field} mt-1`} style={fs}>
                  <option value="">No milestone</option>
                  {gateOpts.map((g) => <option key={g.id} value={g.id}>{g.episode ? `Ep ${g.episode} · ` : ""}{g.name}{g.status === "approved" ? " ✓" : ""}</option>)}
                </select>
              </label>

              <div>
                <p className="text-[11.5px] font-semibold mb-1.5" style={{ color: "var(--sos-text-3)" }}>Client</p>
                <div className="grid gap-1.5">
                  {([
                    ["hub", <BookImage key="i" className="w-4 h-4" />, "Keep in the Hub for now", "Internal — the client doesn't see it yet"],
                    ["notify", <Mail key="m" className="w-4 h-4" />, "Send to client for approval", "Shows in their portal + an email"],
                    ["quiet", <Send key="s" className="w-4 h-4" />, "Share quietly for approval", "Shows in their portal notifications, no email"],
                  ] as const).map(([id, icon, label, sub]) => {
                    const on = share === id; const noEmail = id === "notify" && hasEmail === false; const blocked = (id !== "hub" && !portalReady) || noEmail;
                    return (
                      <button key={id} type="button" disabled={blocked} onClick={() => setShare(id)} className="relative text-left rounded-2xl px-3 py-2.5 flex items-center gap-2.5 disabled:opacity-45 transition-colors"
                        style={{ background: on ? "var(--sos-violet-soft)" : "var(--sos-surface-2)", boxShadow: on ? "inset 0 0 0 1.5px var(--sos-primary)" : "none" }}>
                        <span style={{ color: on ? "var(--sos-primary)" : "var(--sos-text-2)" }}>{icon}</span>
                        <span className="min-w-0 flex-1"><span className="block text-[12.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{label}</span><span className="block text-[11px]" style={{ color: "var(--sos-text-3)" }}>{noEmail ? "No client email on file — add it in Clients → contact, then send" : blocked ? "Turn on this project's client portal first" : sub}</span></span>
                        {on && <Check className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {err && <p className="text-[12px]" style={{ color: "var(--sos-danger-text)" }}>{err}</p>}
              <div className="mt-auto pt-1 flex items-center justify-end gap-2">
                <button type="button" onClick={onClose} className="h-10 px-4 rounded-full text-[13px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Cancel</button>
                <button type="button" disabled={busy || !r || !name.trim()} onClick={approve} className="h-10 px-5 rounded-full text-[13px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: "linear-gradient(135deg,#14B8A6,#0E7490)", boxShadow: "0 10px 22px -12px rgba(14,116,144,.8)" }}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} {busy ? "Approving…" : share === "hub" ? "Approve to Hub" : "Approve & send"}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    portalRoot(),
  );
};
