import { measuredResultSpec, resolveResultSpec, type ResultSpec } from "../prompts/resultSpec";
import { PrepareForPremiere } from "../premiereBridge";
/**
 * Generated media — the results of prompt generations, shown as a gallery on each prompt card,
 * as a project-wide Media tab, and as a reference shelf inside the composer.
 * A result can be named and marked "reference" so it's offered first when building the next prompt.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { askConfirm } from "../../components/ConfirmDialog";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Bookmark, BookmarkCheck, Check, ChevronLeft, ChevronRight, Download, ExternalLink, Film, Image as ImageIcon, Loader2, Maximize2, Play, Plus, Trash2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { EASE } from "../motion";
import { studioVideoPreview } from "./studioVideoPreview";

export interface MediaResult { url: string; aspect?: string; duration?: string | number; resolution?: string; fps?: number; status?: string; prompt_version?: number; original_drive_url?: string; thumb?: string; tool?: string; model?: string; credits?: number; note?: string; at?: string; kind?: string; label?: string; ref?: boolean; hub_asset_id?: string }
export interface LibItem extends MediaResult { promptId: string; promptCode: string; promptTitle: string; index: number; promptAspect?: string }

export const isVideoUrl = (u: string, kind?: string) => kind === "video" || /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(u);
/** Width ÷ height of an "a:b" aspect (16:9 when unknown). */
export const aspectNum = (a?: string) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(a || ""); return m ? Number(m[1]) / Number(m[2]) : 16 / 9; };
export const aspectCss = (a?: string) => {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(a || "");
  return m ? `${m[1]} / ${m[2]}` : "16 / 9";
};
const fileName = (it: { label?: string; url: string }, fallback: string) => {
  const ext = (/\.([a-z0-9]{3,4})(\?|$)/i.exec(it.url)?.[1] || (isVideoUrl(it.url) ? "mp4" : "png")).toLowerCase();
  return `${(it.label || fallback).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "studio-media"}.${ext}`;
};

/** User-authenticated Drive handoff, not a Vercel/Supabase media proxy. */
export function originalDriveDownload(raw?: string): string | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (url.origin !== "https://drive.google.com") return;
    const match = /^\/file\/d\/([A-Za-z0-9_-]{10,100})\/view\/?$/.exec(url.pathname);
    if (match) return `https://drive.google.com/uc?export=download&id=${match[1]}`;
  } catch { /* leave unmapped/bad data on the normal download path */ }
}

/** Save a generated file. Tries the CDN directly; if it blocks cross-origin reads, goes through the Studio OS proxy. */
export async function downloadMedia(url: string, name: string, originalDriveUrl?: string) {
  const drive = originalDriveDownload(originalDriveUrl);
  if (drive) { window.open(drive, "_blank", "noopener,noreferrer"); return; }
  const save = (blob: Blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  try {
    const r = await fetch(url, { mode: "cors" });
    if (r.ok) return save(await r.blob());
  } catch { /* CORS — use the proxy */ }
  try {
    const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : "";
    const r = await fetch("/api/studio-os/media/download", { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ url }) });
    if (r.ok) return save(await r.blob());
  } catch { /* fall through */ }
  window.open(url, "_blank", "noopener");
}

/** Known previews play directly from GitHub; original media is never silently
 * requested when a mapped preview fails. */
export const StudioVideoPlayer: React.FC<React.VideoHTMLAttributes<HTMLVideoElement> & { original: string }> = ({ original, ...props }) => {
  const preview = studioVideoPreview(original);
  return preview
    ? <video {...props} key={preview.url} poster={preview.poster}><source src={preview.url} type="video/mp4" /></video>
    : <video {...props} src={original} />;
};

/** Keep normal link behavior for other media. Known MP4s open inside Workspace
 * instead of relying on GitHub's raw download MIME type for top-level navigation. */
export const StudioPreviewLink: React.FC<React.AnchorHTMLAttributes<HTMLAnchorElement> & { original: string }> = ({ original, children, ...props }) => {
  const [open, setOpen] = useState(false);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const preview = studioVideoPreview(original);
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); }, [open]);
  return <>
    <a {...props} href={preview?.url || original} onClick={(e) => {
      if (preview && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); setOpen(true); }
    }}>{children}</a>
    {open && preview && createPortal(
      <dialog ref={dialog} onClose={() => setOpen(false)} aria-label="Lightweight video preview" className="w-[min(92vw,860px)] bg-black text-white overflow-hidden rounded-xl p-3 backdrop:bg-black/80">
        <button type="button" aria-label="Close preview" className="mb-2 ml-auto block rounded-full p-2" onClick={() => dialog.current?.close()}><X className="w-4 h-4" /></button>
        <StudioVideoPlayer original={original} controls autoPlay playsInline className="w-full max-h-[74vh] object-contain" />
      </dialog>, document.body
    )}
  </>;
};

/** A video tile must not request the original merely to paint a thumbnail. */
export const VideoPoster: React.FC<{ thumb?: string; className?: string; fit?: "cover" | "contain" }> = ({ thumb, className = "", fit = "cover" }) => {
  const poster = thumb && !isVideoUrl(thumb) ? thumb : undefined;
  return (
    <span aria-hidden="true" className={`relative grid w-full h-full place-items-center text-white/65 ${className}`} style={{ background: "#171822" }}>
      <Film className="w-5 h-5" />
      {poster && <img key={poster} src={poster} alt="" loading="lazy" decoding="async" className={`absolute inset-0 w-full h-full object-${fit}`} onError={(e) => { e.currentTarget.hidden = true; }} />}
    </span>
  );
};

const Media: React.FC<{ it: MediaResult; className?: string; fit?: "cover" | "contain"; reveal?: boolean }> = ({ it, className = "", fit = "cover", reveal }) => {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const url = it.thumb || it.url;
  const ready = loadedUrl === url;
  if (isVideoUrl(it.url, it.kind)) return <VideoPoster thumb={studioVideoPreview(it.url)?.poster || (it.thumb === it.url ? undefined : it.thumb)} className={className} fit={fit} />;
  const el = (
    <img src={url} alt={it.label || ""} loading="lazy" decoding="async" onLoad={() => setLoadedUrl(url)} onError={() => setLoadedUrl(url)} className={`w-full h-full object-${fit} ${className}`} />
  );
  if (!reveal) return el;
  return (
    <>
      {!ready && <span className="sos-media-skel" aria-hidden />}
      <span className={`block w-full h-full sos-media-image-reveal${ready ? " is-ready" : ""}`}>{el}</span>
    </>
  );
};

const IconBtn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }> = ({ label, active, children, className = "", ...rest }) => (
  <button type="button" aria-label={label} title={label} {...rest}
    className={`w-8 h-8 rounded-full grid place-items-center backdrop-blur-md transition-transform hover:scale-105 active:scale-95 ${className}`}
    style={{ background: active ? "rgba(16,185,129,.92)" : "rgba(15,15,25,.62)", color: "#fff" }}>{children}</button>
);

/** One tile: click opens the viewer; hover shows download / reference / open. */
export const MediaTile: React.FC<{ it: LibItem; onOpen: () => void; onToggleRef: () => void; caption?: React.ReactNode; aspect?: string }> = ({ it, onOpen, onToggleRef, caption, aspect }) => {
  const [busy, setBusy] = useState(false);
  return (
    <figure
      className="group/tile relative rounded-2xl overflow-hidden border cursor-zoom-in" style={{ borderColor: it.ref ? "rgba(16,185,129,.7)" : "var(--sos-border)", background: "var(--sos-surface-2)", aspectRatio: aspectCss(aspect || it.aspect), boxShadow: it.ref ? "0 0 0 2px rgba(16,185,129,.25)" : undefined }}
      onClick={onOpen}>
      <Media it={it} reveal />
      <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30 opacity-0 group-hover/tile:opacity-100 transition-opacity" />
      <div className="absolute top-2 left-2 flex items-center gap-1">
        {isVideoUrl(it.url, it.kind) && <span className="h-6 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 bg-black/55 text-white"><Film className="w-3 h-3" /> Video</span>}
        {it.ref && <span className="h-6 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 text-white" style={{ background: "rgba(16,185,129,.92)" }}><BookmarkCheck className="w-3 h-3" /> Reference</span>}
      </div>
      <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover/tile:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
        <IconBtn label={it.ref ? "Unmark reference" : "Use as reference"} active={it.ref} onClick={onToggleRef}>{it.ref ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}</IconBtn>
        <IconBtn label="Download" onClick={async () => { setBusy(true); await downloadMedia(it.url, fileName(it, `${it.promptCode}-${it.index + 1}`), it.original_drive_url); setBusy(false); }}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}</IconBtn>
        <IconBtn label="View" onClick={onOpen}><Maximize2 className="w-4 h-4" /></IconBtn>
      </div>
      {(caption || it.label) && (
        <figcaption className="absolute left-0 right-0 bottom-0 px-2.5 py-2 text-[11.5px] font-semibold text-white truncate bg-gradient-to-t from-black/70 to-transparent">
          {it.label || caption}
        </figcaption>
      )}
    </figure>
  );
};

/** Full-screen viewer: name it, mark as reference, download, step through. */
export const MediaLightbox: React.FC<{ items: LibItem[]; index: number; onIndex: (i: number) => void; onClose: () => void; onUpdate: (it: LibItem, patch: Partial<MediaResult>) => void; onRemove?: (it: LibItem) => void; onGoToPrompt?: (it: LibItem) => void }> = ({ items, index, onIndex, onClose, onUpdate, onRemove, onGoToPrompt }) => {
  const it = items[index];
  const [name, setName] = useState(it?.label || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(it?.label || ""); }, [it?.url, it?.label]);
  const go = useCallback((d: number) => onIndex((index + d + items.length) % items.length), [index, items.length, onIndex]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") { if (e.key === "Escape") (e.target as HTMLElement).blur(); return; }
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);
  if (!it) return null;
  const saveName = () => { const n = name.trim(); if (n !== (it.label || "")) onUpdate(it, { label: n || undefined }); };
  return createPortal(
    <motion.div className="fixed inset-0 z-[80] flex flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
      style={{ background: "rgba(8,8,14,.88)", backdropFilter: "blur(10px)" }} onClick={onClose} role="dialog" aria-modal="true" aria-label="Generated media">
      <div className="flex items-center gap-3 px-4 md:px-6 py-3" onClick={(e) => e.stopPropagation()}>
        <span className="text-[12px] font-semibold text-white/70 sos-tabular whitespace-nowrap">{index + 1} / {items.length}</span>
        <span className="text-[12px] text-white/60 truncate">{it.promptCode} · {it.promptTitle}</span>
        <button type="button" onClick={onClose} className="ml-auto w-9 h-9 rounded-full grid place-items-center text-white hover:bg-white/10" aria-label="Close"><X className="w-5 h-5" /></button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-4 md:px-16">
        {items.length > 1 && <button type="button" onClick={(e) => { e.stopPropagation(); go(-1); }} className="absolute left-3 md:left-5 w-11 h-11 rounded-full grid place-items-center text-white bg-white/10 hover:bg-white/20" aria-label="Previous"><ChevronLeft className="w-5 h-5" /></button>}
        <AnimatePresence mode="wait">
          <motion.div key={it.url} initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: EASE }}
            className="max-w-full max-h-full h-full flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {isVideoUrl(it.url, it.kind)
              ? <StudioVideoPlayer original={it.url} controls autoPlay playsInline className="max-w-full max-h-[calc(100vh-190px)] rounded-xl" />
              : <img src={it.url} alt={it.label || ""} className="max-w-full max-h-[calc(100vh-190px)] rounded-xl object-contain shadow-2xl" />}
          </motion.div>
        </AnimatePresence>
        {items.length > 1 && <button type="button" onClick={(e) => { e.stopPropagation(); go(1); }} className="absolute right-3 md:right-5 w-11 h-11 rounded-full grid place-items-center text-white bg-white/10 hover:bg-white/20" aria-label="Next"><ChevronRight className="w-5 h-5" /></button>}
      </div>
      <div className="px-4 md:px-6 py-4" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto max-w-3xl flex flex-wrap items-center gap-2 rounded-2xl p-2.5" style={{ background: "rgba(255,255,255,.08)" }}>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === "Enter") { saveName(); (e.target as HTMLInputElement).blur(); } }}
            placeholder="Name this — e.g. Madhai Ghat, dawn" className="flex-1 min-w-[180px] h-10 px-3.5 rounded-xl text-[13.5px] outline-none text-white placeholder:text-white/40" style={{ background: "rgba(255,255,255,.08)" }} aria-label="Name" />
          <button type="button" onClick={() => { saveName(); onUpdate(it, { ref: !it.ref, label: name.trim() || it.label }); }}
            className="h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 text-white transition-colors" style={{ background: it.ref ? "rgba(16,185,129,.95)" : "rgba(255,255,255,.14)" }}>
            {it.ref ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />} {it.ref ? "Reference" : "Use as reference"}
          </button>
          <button type="button" onClick={async () => { setBusy(true); await downloadMedia(it.url, fileName({ ...it, label: name.trim() || it.label }, `${it.promptCode}-${it.index + 1}`), it.original_drive_url); setBusy(false); }}
            className="h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5" style={{ background: "#fff", color: "#14121f" }}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Download
          </button>
          <a href={originalDriveDownload(it.original_drive_url) ? it.original_drive_url : it.url} target="_blank" rel="noreferrer" className="h-10 w-10 rounded-xl grid place-items-center text-white" style={{ background: "rgba(255,255,255,.1)" }} title="Open original"><ExternalLink className="w-4 h-4" /></a>
          {onGoToPrompt && <button type="button" onClick={() => onGoToPrompt(it)} className="h-10 px-3 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1 text-white" style={{ background: "rgba(255,255,255,.1)" }}>{it.promptCode} <ArrowUpRight className="w-3.5 h-3.5" /></button>}
          {onRemove && <button type="button" onClick={async () => { if (await askConfirm({ title: "Move this result to the Bin?", message: "It leaves the prompt now. You can restore it from the Bin until you empty it.", confirmLabel: "Move to Bin", tone: "danger" })) onRemove(it); }} className="h-10 w-10 rounded-xl grid place-items-center" style={{ background: "rgba(255,255,255,.1)", color: "#fca5a5" }} title="Move to Bin"><Trash2 className="w-4 h-4" /></button>}
        </div>
        <p className="text-center text-[11px] text-white/45 mt-2">References are offered first in the composer's “From generations” shelf · ← → to browse · Esc to close</p>
      </div>
    </motion.div>
  , document.body);
};

/** Results on a prompt card. */
/** "Ep8 · E8-B1 Three days to Gaya" → { eyebrow: "EP 8 · BEAT 1", main: "Three days to Gaya" }: what it is, then its name. */
export function splitPromptTitle(t: string): { eyebrow: string; main: string } {
  let rest = t.trim();
  const tags: string[] = [];
  const ep = /^ep\s*0*(\d+)\s*[·:|\-–—]?\s*/i.exec(rest);
  if (ep) { tags.push(`EP ${ep[1]}`); rest = rest.slice(ep[0].length); }
  const beat = /^E0*(\d+)\s*[-–]\s*B0*(\d+)\b\s*[·:|\-–—]?\s*/i.exec(rest);
  if (beat) { if (!ep) tags.push(`EP ${beat[1]}`); tags.push(`BEAT ${beat[2]}`); rest = rest.slice(beat[0].length); }
  const sh = /^(?:S|SH|SHOT)\s*0*(\d+)\b\s*[·:|\-–—]?\s*/i.exec(rest);
  if (sh && tags.length) { tags.push(`SHOT ${sh[1]}`); rest = rest.slice(sh[0].length); }
  return { eyebrow: tags.join(" · "), main: rest.trim() || t.trim() };
}
export const PromptTitleText: React.FC<{ text: string }> = ({ text }) => {
  const { eyebrow, main } = splitPromptTitle(text);
  return <>{eyebrow && <span className="sos-ws-title-eyebrow">{eyebrow}</span>}<span className="sos-ws-title-main">{main.replace(/([_/])/g, "$1\u200b")}</span></>;
};

/** A title that fits: smaller as it grows, at most two lines, breaking cleanly at _ and / in long names. */
const StageTitle: React.FC<{ title: React.ReactNode }> = ({ title }) => {
  if (typeof title !== "string") return <h3 className="sos-ws-stage-title">{title}</h3>;
  const n = splitPromptTitle(title).main.length;
  const size = n <= 30 ? "l" : n <= 56 ? "m" : "s";
  return <h3 className="sos-ws-stage-title" data-size={size} title={title}><PromptTitleText text={title} /></h3>;
};

/** Stage mode: the latest result fills the card, with the prompt's chips row on top and its title over the frame. */
export interface ResultStage { top: React.ReactNode; title: React.ReactNode; meta?: React.ReactNode | ((it: LibItem, index: number, total: number, measured?: ResultSpec) => React.ReactNode); onApprove?: (it: LibItem) => void; approveLabel?: string; badge?: (it: LibItem) => React.ReactNode }

// Probe only the displayed original; a compact proxy is not the source spec.
const knownMeasurements = new Map<string, ResultSpec>();
function useResultMeasurement(it?: LibItem): ResultSpec | undefined {
  const url = it?.url;
  const video = !!it && isVideoUrl(it.url, it.kind);
  const known = resolveResultSpec(it);
  const needs = !!it && (!known.aspect || !known.resolution || (video && !known.duration));
  const [sample, setSample] = useState<{ url: string; spec: ResultSpec } | null>(null);
  useEffect(() => {
    if (!url || !needs || knownMeasurements.has(url) || !/^https:\/\//i.test(url)) return;
    if (video && studioVideoPreview(url)) return;
    const media = video ? document.createElement("video") : new Image();
    let finished = false;
    const stop = () => {
      finished = true;
      media.onload = null;
      media.onerror = null;
      if (media instanceof HTMLVideoElement) {
        media.onloadedmetadata = null;
        media.removeAttribute("src");
        media.load();
      } else if (!media.complete) media.removeAttribute("src");
    };
    const publish = () => {
      if (finished) return;
      const spec = media instanceof HTMLVideoElement
        ? measuredResultSpec(media.videoWidth, media.videoHeight, media.duration, true)
        : measuredResultSpec(media.naturalWidth, media.naturalHeight, undefined, false);
      if (knownMeasurements.size >= 80) knownMeasurements.delete(knownMeasurements.keys().next().value!);
      knownMeasurements.set(url, spec);
      setSample({ url, spec });
      stop();
    };
    media.onerror = stop;
    if (media instanceof HTMLVideoElement) { media.preload = "metadata"; media.onloadedmetadata = publish; }
    else media.onload = publish;
    media.src = url;
    const timer = setTimeout(() => { if (!finished) stop(); }, 3500);
    return () => { clearTimeout(timer); if (!finished) stop(); };
  }, [url, video, needs]);
  return url ? knownMeasurements.get(url) || (sample?.url === url ? sample.spec : undefined) : undefined;
}

export const ResultsGallery: React.FC<{ items: LibItem[]; aspect?: string; onUpdate: (it: LibItem, patch: Partial<MediaResult>) => void; onRemove: (it: LibItem) => void; stage?: ResultStage; reveal?: boolean; onShow?: (it: LibItem, latest: boolean) => void }> = ({ items, aspect, onUpdate, onRemove, stage, reveal, onShow }) => {
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [cur, setCur] = useState<number | null>(null);
  // Opens on the locked reference (else the newest); a result arriving later takes the stage.
  const refIdx = items.map((x) => !!x.ref).lastIndexOf(true);
  const defIdx = refIdx >= 0 ? refIdx : items.length - 1;
  const countRef = React.useRef(items.length);
  const initialUrls = React.useRef(new Set(items.map((i) => i.url)));
  const justArrived = items.length > countRef.current ? items[items.length - 1]?.url : undefined;
  const [newest, setNewest] = useState<string | undefined>();
  useEffect(() => { if (justArrived) { setCur(items.length - 1); setNewest(justArrived); } countRef.current = items.length; }, [items.length, justArrived]);
  const shownIdx = cur == null || cur >= items.length ? defIdx : cur;
  const shownUrl = items[shownIdx]?.url;
  const measured = useResultMeasurement(stage ? items[shownIdx] : undefined);
  useEffect(() => { if (stage && items[shownIdx]) onShow?.(items[shownIdx], shownIdx === items.length - 1); }, [shownUrl, items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items.length) return null;
  const wide = /^(21:9|16:9|2:1|3:2)$/.test(aspect || "16:9");
  if (stage) {
    const n = items.length;
    const last = shownIdx;
    const badge = stage.badge?.(items[last]);
    const it = items[last];
    const step = (d: number) => setCur((last + d + n) % n);
    return (
      <div className={`sos-ws-stage-wrap${reveal ? " is-reveal" : ""}`}>
        <figure className="sos-ws-stage group/tile" onClick={() => setOpen(last)}>
          <div className="sos-ws-stage-top" onClick={(e) => e.stopPropagation()}>{stage.top}</div>
          <div className="sos-ws-stage-media" style={{ aspectRatio: aspectCss(it.aspect || aspect || it.promptAspect), ["--ws-ar-n" as any]: aspectNum(it.aspect || aspect || it.promptAspect) }}>
            <AnimatePresence initial={false} mode="popLayout"><motion.div key={it.url + last} className="sos-ws-stage-frame" initial={{ opacity: 0, scale: 1.02 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.28 }}><Media it={it} reveal /></motion.div></AnimatePresence>
          <span aria-hidden className="sos-ws-stage-scrim" />
          {isVideoUrl(it.url, it.kind) && <button type="button" className="sos-ws-stage-play" onClick={(e) => { e.stopPropagation(); setOpen(last); }} aria-label="Play the video"><Play className="w-5 h-5 fill-current" /></button>}
          {n > 1 && (
            <>
              <button type="button" data-no-swipe className="sos-ws-stage-arrow is-prev" onClick={(e) => { e.stopPropagation(); step(-1); }} aria-label="Previous result"><ChevronLeft className="w-5 h-5" /></button>
              <button type="button" data-no-swipe className="sos-ws-stage-arrow is-next" onClick={(e) => { e.stopPropagation(); step(1); }} aria-label="Next result"><ChevronRight className="w-5 h-5" /></button>
            </>
          )}
          </div>
          <div className="sos-ws-stage-foot">
            <StageTitle title={stage.title} />
            <div className="sos-ws-stage-side" onClick={(e) => e.stopPropagation()}>
              {stage.meta && <span className="sos-ws-stage-meta" aria-live="polite">{typeof stage.meta === "function" ? stage.meta(it, last, n, measured) : stage.meta}</span>}
              {stage.onApprove && <button type="button" className="sos-ws-stage-approve" onClick={() => stage.onApprove!(it)}><Check className="w-3.5 h-3.5" />{`${stage.approveLabel || "Approve to Hub"} · result ${last + 1}`}</button>}
              <React.Fragment key={it.url}><PrepareForPremiere url={it.url} name={fileName(it, `${it.promptCode}-${it.index + 1}`)} video={isVideoUrl(it.url,it.kind)} isNew={!initialUrls.current.has(it.url) && (justArrived === it.url || newest === it.url)} /></React.Fragment>
              <span className="sos-ws-stage-tools">
                <IconBtn label={it.ref ? "Unmark reference" : "Use as reference"} active={it.ref} onClick={() => onUpdate(it, { ref: !it.ref })}>{it.ref ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}</IconBtn>
                <IconBtn label="Download" onClick={async () => { setBusy(true); await downloadMedia(it.url, fileName(it, `${it.promptCode}-${it.index + 1}`), it.original_drive_url); setBusy(false); }}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}</IconBtn>
                <IconBtn label="View" onClick={() => setOpen(last)}><Maximize2 className="w-4 h-4" /></IconBtn>
              </span>
            </div>
          </div>
        </figure>
        {(n > 1 || it.ref || badge) && (
          <div className="sos-ws-stage-bar" data-no-swipe>
            {n > 1 && (
              <span className="sos-ws-stage-dots">
                <span className="sos-tabular" aria-live="polite">Result {last + 1} of {n}</span>
                {n <= 12 && items.map((x, i) => <button key={i} type="button" aria-label={`Result ${i + 1}${x.ref ? " (reference)" : ""}`} aria-current={i === last} data-ref={x.ref || undefined} onClick={() => setCur(i)} className="sos-ws-stage-dot" />)}
              </span>
            )}
            <span className="sos-ws-stage-marks">
              {n > 1 && last === n - 1 && <span className="sos-ws-mark is-latest">Latest</span>}
              {it.ref && <span className="sos-ws-mark is-ref"><BookmarkCheck className="w-3 h-3" /> Reference</span>}
              {badge}
            </span>
          </div>
        )}

        <AnimatePresence>{open != null && <MediaLightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onUpdate={onUpdate} onRemove={(x) => { onRemove(x); setOpen(null); }} />}</AnimatePresence>
      </div>
    );
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 mb-2">
        <p className="shrink-0 whitespace-nowrap text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Results <span className="sos-tabular" style={{ color: "var(--sos-text-3)" }}>{items.length}</span></p>
        <span className="min-w-0 flex-[1_1_13rem] text-[11px]" style={{ color: "var(--sos-text-3)" }}>Open to name or download · bookmark to use as a reference</span>
      </div>
      <div className={`grid gap-2.5 ${items.length === 1 ? "grid-cols-1" : wide ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
        {items.map((it, i) => <MediaTile key={it.url + i} it={it} aspect={aspect} onOpen={() => setOpen(i)} onToggleRef={() => onUpdate(it, { ref: !it.ref })} />)}
      </div>
      <AnimatePresence>{open != null && <MediaLightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onUpdate={onUpdate} onRemove={(it) => { onRemove(it); setOpen(null); }} />}</AnimatePresence>
    </div>
  );
};

/** Project-wide Media tab with filters. */
export const MediaTab: React.FC<{ items: LibItem[]; onUpdate: (it: LibItem, patch: Partial<MediaResult>) => void; onRemove: (it: LibItem) => void; onGoToPrompt: (it: LibItem) => void }> = ({ items, onUpdate, onRemove, onGoToPrompt }) => {
  const [filter, setFilter] = useState<"all" | "image" | "video" | "ref">("all");
  const [open, setOpen] = useState<number | null>(null);
  const shown = useMemo(() => items.filter((it) => filter === "all" ? true : filter === "ref" ? it.ref : filter === "video" ? isVideoUrl(it.url, it.kind) : !isVideoUrl(it.url, it.kind)), [items, filter]);
  const count = (f: typeof filter) => items.filter((it) => f === "all" ? true : f === "ref" ? it.ref : f === "video" ? isVideoUrl(it.url, it.kind) : !isVideoUrl(it.url, it.kind)).length;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)" }}>
          {([["all", "All", null], ["image", "Images", <ImageIcon key="i" className="w-3.5 h-3.5" />], ["video", "Videos", <Film key="v" className="w-3.5 h-3.5" />], ["ref", "References", <BookmarkCheck key="r" className="w-3.5 h-3.5" />]] as const).map(([id, label, icon]) => (
            <button key={id} type="button" onClick={() => setFilter(id)} className="relative h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1" style={{ color: filter === id ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
              {filter === id && <motion.span layoutId="media-filter" className="absolute inset-0 rounded-full" style={{ background: "var(--sos-surface)", boxShadow: "0 2px 8px -3px rgba(16,24,40,.25)" }} transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
              <span className="relative z-[1] inline-flex items-center gap-1">{icon}{label} <span className="sos-tabular opacity-70">{count(id)}</span></span>
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <div className="sos-card p-10 text-center">
          <ImageIcon className="w-7 h-7 mx-auto mb-2" style={{ color: "var(--sos-text-3)" }} />
          <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{filter === "ref" ? "No references yet" : "Nothing generated yet"}</p>
          <p className="text-[12.5px] mt-1" style={{ color: "var(--sos-text-2)" }}>{filter === "ref" ? "Open any result and press “Use as reference”." : "Generate a prompt and its results collect here."}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-2.5">
          {shown.map((it, i) => (
            <div key={it.url + it.promptId} className="space-y-1">
              <MediaTile it={it} aspect={/^(9:16|3:4|2:3|4:5)$/.test(it.aspect || it.promptAspect || "") ? "4:5" : "16:10"} onOpen={() => setOpen(i)} onToggleRef={() => onUpdate(it, { ref: !it.ref })} />
              <button type="button" onClick={() => onGoToPrompt(it)} className="w-full text-left text-[11px] truncate px-0.5 hover:underline" style={{ color: "var(--sos-text-3)" }} title={it.promptTitle}>{it.promptCode} · {it.promptTitle}</button>
            </div>
          ))}
        </div>
      )}
      <AnimatePresence>{open != null && shown[open] && <MediaLightbox items={shown} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onUpdate={onUpdate} onRemove={(it) => { onRemove(it); setOpen(null); }} onGoToPrompt={(it) => { setOpen(null); onGoToPrompt(it); }} />}</AnimatePresence>
    </section>
  );
};

/** Composer shelf: add generated media (references first) to the prompt as @image / @video. */
const ReferenceShelfImpl: React.FC<{ items: LibItem[]; used: string[]; onAdd: (it: LibItem) => void }> = ({ items, used, onAdd }) => {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => Number(!!b.ref) - Number(!!a.ref));
  const refs = sorted.filter((i) => i.ref);
  const list = all || !refs.length ? sorted : refs;
  return (
    <div className="sos-ws-gen-shelf min-w-0 max-w-full rounded-xl" style={{ background: "var(--sos-surface-2)" }}>
      <div className="sos-ws-gen-head flex flex-wrap items-center gap-x-2 gap-y-1">
        <BookmarkCheck className="w-3.5 h-3.5" style={{ color: "var(--sos-ok-text)" }} />
        <p className="text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>From generations</p>
        <span className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>{refs.length ? `${refs.length} marked reference${refs.length === 1 ? "" : "s"}` : "tap to add as a reference"}</span>
        {refs.length > 0 && refs.length < sorted.length && (
          <button type="button" onClick={() => setAll((x) => !x)} className="ml-auto text-[11.5px] font-semibold" style={{ color: "var(--sos-primary)" }}>{all ? "References only" : `All ${sorted.length}`}</button>
        )}
      </div>
      <div data-no-swipe className="sos-ws-gen-row flex overflow-x-auto sos-scroll-thin">
        {list.map((it) => {
          const on = used.includes(it.url);
          return (
            <button key={it.url + it.promptId} type="button" disabled={on} onClick={() => onAdd(it)} title={on ? "Already attached" : `Add ${mediaName(it).name} as a reference`}
              className="sos-ws-gen-tile relative shrink-0 rounded-lg overflow-hidden border text-left disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" style={{ borderColor: it.ref ? "rgba(16,185,129,.7)" : "var(--sos-border)", background: "var(--sos-surface)" }}>
              <span className="sos-ws-gen-thumb block w-full"><Media it={it} /></span>
              <span className="sos-ws-gen-caption block font-semibold truncate" style={{ color: "var(--sos-text-2)" }}>{mediaName(it).name}</span>
              {!on && <span aria-hidden="true" className="absolute top-1 right-1 w-4 h-4 rounded-full grid place-items-center" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)" }}><Plus className="w-2.5 h-2.5" /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};
export const ReferenceShelf = React.memo(ReferenceShelfImpl);

/* ---------- smart media names + a themed picker for swapping / adding references ---------- */
const KIND_TAG: Record<string, string> = { CHAR: "Character", LOC: "Location", PROP: "Prop", STYLE: "Style", FX: "Effect", BG: "Background", SET: "Set" };
const titleCase = (s: string) => s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
/** A readable name from the media's own label, else from its prompt: "Nimai · Character", "Three Days To Gaya · Ep 8 · Beat 1". */
export function mediaName(it: { label?: string; url: string; promptCode?: string; promptTitle?: string; index?: number }): { name: string; tag: string } {
  const raw = (it.label || "").trim().replace(/^@/, "");
  if (raw && !/^https?:|\.(png|jpe?g|webp|mp4|mov|webm)$/i.test(raw)) {
    const m = /^([A-Z]{2,6})[_\-\s]+(.+?)(?:[_\-\s]+\d+)?$/.exec(raw);
    if (m && KIND_TAG[m[1]]) return { name: titleCase(m[2]), tag: KIND_TAG[m[1]] };
    return { name: /[a-z]/.test(raw) && !/_/.test(raw) ? raw : titleCase(raw), tag: it.promptCode || "" };
  }
  if (it.promptTitle) {
    const { eyebrow } = splitPromptTitle(it.promptTitle);
    // "@LOC_BAZAAR_MORNING (edit of @LOC_BAZAAR)" → "Bazaar Morning (edit of Bazaar)"
    const main = splitPromptTitle(it.promptTitle).main.replace(/@(?:(?:CHAR|LOC|PROP|STYLE|BG|SET)_)?([A-Za-z0-9_]+)/g, (_m, t: string) => titleCase(t.replace(/_\d+$/, "")));
    return { name: main.length > 48 ? main.slice(0, 46).trim() + "…" : main, tag: [eyebrow, it.promptCode].filter(Boolean).join(" · ") };
  }
  return { name: it.promptCode ? `${it.promptCode} result${it.index != null ? ` ${it.index + 1}` : ""}` : "Media", tag: "" };
}

export const MediaPicker: React.FC<{ items: LibItem[]; used?: string[]; kind?: "image" | "video" | "any"; title: string; onPick: (it: LibItem) => void; onClose: () => void }> = ({ items, used = [], kind = "any", title, onPick, onClose }) => {
  const [q, setQ] = useState("");
  const [f, setF] = useState<"all" | "image" | "video" | "ref">(kind === "any" ? "all" : kind);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const named = useMemo(() => items.map((it) => ({ it, n: mediaName(it) })), [items]);
  const shown = named.filter(({ it, n }) => {
    const vid = isVideoUrl(it.url, it.kind);
    if (f === "image" && vid) return false;
    if (f === "video" && !vid) return false;
    if (f === "ref" && !it.ref) return false;
    const s = q.trim().toLowerCase();
    return !s || `${n.name} ${n.tag} ${it.promptCode} ${it.promptTitle} ${it.label || ""}`.toLowerCase().includes(s);
  }).sort((a, b) => Number(!!b.it.ref) - Number(!!a.it.ref));
  const count = (k: typeof f) => named.filter(({ it }) => k === "all" ? true : k === "ref" ? it.ref : k === "video" ? isVideoUrl(it.url, it.kind) : !isVideoUrl(it.url, it.kind)).length;
  const host = document.querySelector(".studio-os-root") || document.body;
  return createPortal(
    <motion.div className="sos-mpick fixed inset-0 z-[90] flex items-end md:items-center justify-center md:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div role="dialog" aria-modal="true" aria-label={title} className="sos-mpick-card" initial={{ y: 30, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}>
        <div className="sos-mpick-head">
          <p className="sos-mpick-title">{title}</p>
          <button type="button" onClick={onClose} className="sos-mpick-x" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="sos-mpick-tools">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search media — name, character, location, prompt…" className="sos-mpick-search" />
          <div className="sos-mpick-filters" role="group" aria-label="Filter">
            {(kind === "any" ? (["all", "image", "video", "ref"] as const) : ([kind, "ref"] as const)).map((k) => (
              <button key={k} type="button" aria-pressed={f === k} onClick={() => setF(k)}>{k === "all" ? "All" : k === "image" ? "Images" : k === "video" ? "Videos" : "Marked"} <span>{count(k)}</span></button>
            ))}
          </div>
        </div>
        <div className="sos-mpick-grid">
          {shown.length === 0 && <p className="sos-mpick-empty">No media matches.</p>}
          {shown.map(({ it, n }) => {
            const on = used.includes(it.url);
            return (
              <button key={it.url + it.promptId + it.index} type="button" disabled={on} onClick={() => onPick(it)} className="sos-mpick-tile" title={on ? "Already attached" : `${n.name}${n.tag ? ` — ${n.tag}` : ""}`}>
                <span className="sos-mpick-thumb"><Media it={it} />{isVideoUrl(it.url, it.kind) && <span className="sos-mpick-badge"><Film className="w-3 h-3" /></span>}{it.ref && <span className="sos-mpick-badge is-ref"><BookmarkCheck className="w-3 h-3" /></span>}{on && <span className="sos-mpick-on">Attached</span>}</span>
                <span className="sos-mpick-name">{n.name}</span>
                {n.tag && <span className="sos-mpick-tag">{n.tag}</span>}
              </button>
            );
          })}
        </div>
      </motion.div>
    </motion.div>,
    host,
  );
};
