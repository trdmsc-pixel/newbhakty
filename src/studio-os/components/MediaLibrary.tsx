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
import { ArrowUpRight, Bookmark, BookmarkCheck, Check, Columns2, Pause, ChevronLeft, ChevronRight, Download, ExternalLink, Film, Image as ImageIcon, Loader2, Maximize2, Play, Plus, Trash2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { ownFile, publicFileAs } from "../../lib/fileUrls";
import { EASE } from "../motion";
import { studioVideoPreview } from "./studioVideoPreview";
import { useNearViewport, useVideoPoster } from "./videoPoster";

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
    // Our own files are asked for by name, which always gives the full-size original, also when it is kept in Google Drive.
    const own = ownFile(url), r = await fetch(own ? publicFileAs(own.bucket, own.path, { download: name }) : url, { mode: "cors" });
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

/** Review player for the popup: mounted only when opened, starts muted (no sound until you choose),
 * resumes where you left off, and adds speed, loop, frame step and copy-timestamp. */
const FPS = 24;
export const ReviewVideo: React.FC<{ original: string; label: string; poster?: string; className?: string }> = ({ original, label, poster, className = "" }) => {
  const v = React.useRef<HTMLVideoElement>(null);
  const preview = studioVideoPreview(original);
  const key = `sos-vpos:${original}`;
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [copied, setCopied] = useState(false);
  const saved = React.useRef(0);
  const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${String(Math.floor((t % 1) * FPS)).padStart(2, "0")}`;
  const step = (d: number) => { const el = v.current; if (!el) return; el.pause(); el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + d / FPS)); };
  useEffect(() => { if (v.current) v.current.playbackRate = rate; }, [rate]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === ",") { e.preventDefault(); step(-1); }
      if (e.key === ".") { e.preventDefault(); step(1); }
      const el = v.current; if (!el || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "k") { e.preventDefault(); if (el.paused) void el.play(); else el.pause(); }
      if (k === "j") { e.preventDefault(); el.currentTime = Math.max(0, el.currentTime - 2); }
      if (k === "l") { e.preventDefault(); el.currentTime = Math.min(el.duration || 0, el.currentTime + 2); }
      if (k === "m") { e.preventDefault(); el.muted = !el.muted; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const btn = "h-8 px-2.5 rounded-full text-[11.5px] font-semibold text-white/85 hover:bg-white/15 sos-tabular";
  return (
    <div className="flex flex-col items-center gap-2 max-w-full max-h-full" onClick={(e) => e.stopPropagation()}>
      <video ref={v} key={original} aria-label={`Video: ${label}`} poster={poster} controls muted autoPlay playsInline loop={loop} preload="metadata"
        className={`max-w-full rounded-xl bg-black/40 object-contain ${className}`}
        onLoadedMetadata={(e) => { const el = e.currentTarget; let t = 0; try { t = Number(localStorage.getItem(key)) || 0; } catch { /* */ } if (t > 1 && t < (el.duration || 0) - 1) el.currentTime = t; el.playbackRate = rate; }}
        onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; if (Math.abs(t - saved.current) > 2) { saved.current = t; try { localStorage.setItem(key, String(t)); } catch { /* */ } } }}
        onEnded={() => { try { localStorage.removeItem(key); } catch { /* */ } }}>
        {preview ? <source src={preview.url} type="video/mp4" /> : <source src={original} />}
      </video>
      <div className="flex flex-wrap items-center justify-center gap-1 rounded-full px-1.5 py-1" style={{ background: "rgba(255,255,255,.08)" }} role="toolbar" aria-label="Review controls">
        <button type="button" className={btn} onClick={() => step(-1)} aria-label="Back one frame" title="Back one frame ( , )">‹ 1f</button>
        <button type="button" className={btn} onClick={() => step(1)} aria-label="Forward one frame" title="Forward one frame ( . ) · J/K/L back/play/forward · M mute">1f ›</button>
        <span className="w-px h-4 bg-white/15 mx-0.5" />
        {[0.5, 1, 1.5, 2].map((r) => <button key={r} type="button" className={btn} aria-pressed={rate === r} style={rate === r ? { background: "rgba(255,255,255,.2)", color: "#fff" } : undefined} onClick={() => setRate(r)} aria-label={`Speed ${r}×`}>{r}×</button>)}
        <span className="w-px h-4 bg-white/15 mx-0.5" />
        <button type="button" className={btn} aria-pressed={loop} style={loop ? { background: "rgba(255,255,255,.2)", color: "#fff" } : undefined} onClick={() => setLoop((l) => !l)} aria-label="Loop">Loop</button>
        <button type="button" className={btn} onClick={async () => { const t = v.current?.currentTime || 0; try { await navigator.clipboard.writeText(fmt(t)); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* */ } }} aria-label="Copy timestamp">{copied ? "Copied" : "Copy time"}</button>
      </div>
    </div>
  );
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
        <ReviewVideo original={original} label="Reference video" poster={preview.poster} className="w-full max-h-[66vh]" />
      </dialog>, document.body
    )}
  </>;
};

/** A video tile paints a poster, never the video: a known poster first, else a one-time cached frame
 * capture (only once the tile is near the screen), else a soft gradient — never a black box. */
export const VideoPoster: React.FC<{ thumb?: string; src?: string; className?: string; fit?: "cover" | "contain"; backdrop?: boolean; onDims?: (w: number, h: number) => void }> = ({ thumb, src, className = "", fit = "cover", backdrop, onDims }) => {
  const box = React.useRef<HTMLSpanElement>(null);
  const near = useNearViewport(box);
  const known = thumb && !isVideoUrl(thumb) ? thumb : undefined;
  const p = useVideoPoster(src, known, near);
  const [broken, setBroken] = useState<string | null>(null);
  const poster = p.src && broken !== p.src ? p.src : undefined;
  useEffect(() => { if (p.w && p.h) onDims?.(p.w, p.h); }, [p.w, p.h]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={box} aria-hidden="true" className={`sos-vposter relative grid w-full h-full place-items-center overflow-hidden ${className}`}>
      {poster && backdrop && <img src={poster} alt="" decoding="async" className="sos-media-backdrop" />}
      {poster
        ? <img key={poster} src={poster} alt="" loading="lazy" decoding="async" className={`relative w-full h-full object-${fit}`}
            onLoad={(e) => { const i = e.currentTarget; if (!p.w && i.naturalWidth) onDims?.(i.naturalWidth, i.naturalHeight); }} onError={() => setBroken(poster)} />
        : <Film className="relative w-5 h-5 text-white/60" />}
    </span>
  );
};

const Media: React.FC<{ it: MediaResult; className?: string; fit?: "cover" | "contain"; reveal?: boolean; backdrop?: boolean; onDims?: (w: number, h: number) => void }> = ({ it, className = "", fit = "cover", reveal, backdrop, onDims }) => {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const url = it.thumb || it.url;
  const ready = loadedUrl === url;
  if (isVideoUrl(it.url, it.kind)) return <VideoPoster src={it.url} thumb={studioVideoPreview(it.url)?.poster || (it.thumb === it.url ? undefined : it.thumb)} className={className} fit={fit} backdrop={backdrop} onDims={onDims} />;
  const el = (
    <img src={url} alt={it.label || ""} loading="lazy" decoding="async" onLoad={(e) => { setLoadedUrl(url); const i = e.currentTarget; if (i.naturalWidth) onDims?.(i.naturalWidth, i.naturalHeight); }} onError={() => setLoadedUrl(url)} className={`relative w-full h-full object-${fit} ${className}`} />
  );
  const back = backdrop ? <img src={url} alt="" aria-hidden decoding="async" className="sos-media-backdrop" /> : null;
  if (!reveal) return back ? <span className="relative block w-full h-full overflow-hidden">{back}{el}</span> : el;
  return (
    <>
      {!ready && <span className="sos-media-skel" aria-hidden />}
      <span className={`relative block w-full h-full overflow-hidden sos-media-image-reveal${ready ? " is-ready" : ""}`}>{back}{el}</span>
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
  // Focus moves into the viewer, stays there (Tab cycles), and returns to whatever opened it.
  const box = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("button[aria-label='Close']")?.focus());
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>("button, [href], input, video, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.hasAttribute("disabled") && x.getClientRects().length);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", trap);
    return () => { window.removeEventListener("keydown", trap); prev?.focus?.(); };
  }, []);
  if (!it) return null;
  const saveName = () => { const n = name.trim(); if (n !== (it.label || "")) onUpdate(it, { label: n || undefined }); };
  return createPortal(
    <motion.div ref={box} className="fixed inset-0 z-[80] flex flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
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
              ? <ReviewVideo original={it.url} label={it.label || `${it.promptCode} result ${index + 1}`} poster={studioVideoPreview(it.url)?.poster} className="max-h-[calc(100vh-240px)]" />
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
          {onRemove && <button type="button" onClick={async () => { if (await askConfirm({ title: "Move this result to the Bin?", message: "It leaves the prompt now. You can restore it from the Bin until you empty it.", confirmLabel: "Move to Bin", tone: "danger" })) onRemove(it); }} className="size-11 rounded-xl grid place-items-center" style={{ background: "rgba(255,255,255,.1)", color: "#fca5a5" }} aria-label="Move result to Bin" title="Move to Bin"><Trash2 className="w-4 h-4" /></button>}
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

/** The title, renamed where it is: press it, type, and it saves when you leave the field. */
export const EditableTitle: React.FC<{ text: string; onRename?: (t: string) => void }> = ({ text, onRename }) => {
  const [v, setV] = useState<string | null>(null);
  const drop = React.useRef(false);
  if (!onRename) return <PromptTitleText text={text} />;
  if (v == null) return <button type="button" className="sos-title-edit" title="Rename" aria-label={`${text}. Rename`} onClick={(e) => { e.stopPropagation(); drop.current = false; setV(text); }}><PromptTitleText text={text} /></button>;
  return <input className="sos-title-input" autoFocus value={v} maxLength={300} aria-label="Title" data-no-swipe onClick={(e) => e.stopPropagation()} onChange={(e) => setV(e.target.value)}
    onBlur={() => { const t = v.trim(); setV(null); if (!drop.current && t && t !== text) onRename(t); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); if (e.key === "Escape") { drop.current = true; e.currentTarget.blur(); } }} />;
};

/** A title that fits: smaller as it grows, at most two lines, breaking cleanly at _ and / in long names. */
const StageTitle: React.FC<{ title: React.ReactNode; onRename?: (t: string) => void }> = ({ title, onRename }) => {
  if (typeof title !== "string") return <h3 className="sos-ws-stage-title">{title}</h3>;
  const n = splitPromptTitle(title).main.length;
  const size = n <= 30 ? "l" : n <= 56 ? "m" : "s";
  return <h3 className="sos-ws-stage-title" data-size={size} title={title}><EditableTitle text={title} onRename={onRename} /></h3>;
};

/** Stage mode: the latest result fills the card, with the prompt's chips row on top and its title over the frame. */
export interface ResultStage { /** Shown in the same row, after the takes. */ aside?: React.ReactNode; /** Show every take as a small frame instead of dots. */ takes?: (it: LibItem, i: number) => React.ReactNode; onRename?: (t: string) => void; top: React.ReactNode; title: React.ReactNode; meta?: React.ReactNode | ((it: LibItem, index: number, total: number, measured?: ResultSpec) => React.ReactNode); /** Beside the approve button. */ beside?: (it: LibItem) => React.ReactNode; onApprove?: (it: LibItem) => void; approveLabel?: string; badge?: (it: LibItem) => React.ReactNode }

// Probe only the displayed original; a compact proxy is not the source spec.
const knownMeasurements = new Map<string, ResultSpec>();
function useResultMeasurement(it?: LibItem): ResultSpec | undefined {
  const url = it?.url;
  const video = !!it && isVideoUrl(it.url, it.kind);
  const known = resolveResultSpec(it);
  const needs = !!it && (!known.aspect || !known.resolution || (video && !known.duration));
  const [sample, setSample] = useState<{ url: string; spec: ResultSpec } | null>(null);
  // Videos are measured from the poster cache (one capture per device), never by loading the video here.
  const vp = useVideoPoster(video && needs ? url : undefined, undefined, false);
  useEffect(() => {
    if (!url || !needs || knownMeasurements.has(url) || !/^https:\/\//i.test(url)) return;
    if (video) return;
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
  if (video && url && vp.w && vp.h) return knownMeasurements.get(url) || measuredResultSpec(vp.w, vp.h, vp.d, true);
  return url ? knownMeasurements.get(url) || (sample?.url === url ? sample.spec : undefined) : undefined;
}

/** A/B compare two results of one prompt. Images: drag the wipe. Videos: side by side, played, scrubbed and
 *  frame-stepped together. B defaults to the locked reference, else the result before A. */
const CompareResults: React.FC<{ items: LibItem[]; a: number; onClose: () => void }> = ({ items, a: a0, onClose }) => {
  const refI = items.findIndex((x) => x.ref);
  const [a, setA] = useState(a0);
  const [b, setB] = useState(refI >= 0 && refI !== a0 ? refI : (a0 - 1 + items.length) % items.length);
  const [wipe, setWipe] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const va = React.useRef<HTMLVideoElement>(null), vb = React.useRef<HTMLVideoElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const A = items[a], B = items[b];
  const video = isVideoUrl(A.url, A.kind) || isVideoUrl(B.url, B.kind);
  const src = (u: string) => studioVideoPreview(u)?.url || u;
  const both = (fn: (v: HTMLVideoElement) => void) => { [va.current, vb.current].forEach((v) => v && fn(v)); };
  const seek = (x: number) => { both((v) => { v.currentTime = Math.min(x, v.duration || x); }); setT(x); };
  const toggle = () => { if (playing) { both((v) => v.pause()); setPlaying(false); } else { both((v) => { void v.play(); }); setPlaying(true); } };
  const step = (d: number) => { both((v) => v.pause()); setPlaying(false); seek(Math.max(0, Math.min(dur, t + d / FPS))); };
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      if (video && (e.key === " " || e.key.toLowerCase() === "k")) { e.preventDefault(); toggle(); }
      if (video && e.key === ",") { e.preventDefault(); step(-1); }
      if (video && e.key === ".") { e.preventDefault(); step(1); }
      if (!video && e.key === "ArrowLeft") setWipe((w) => Math.max(0, w - 5));
      if (!video && e.key === "ArrowRight") setWipe((w) => Math.min(100, w + 5));
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); prev?.focus?.(); };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep B in step with A while playing (drift > 1 frame is corrected).
  const onTime = () => { const x = va.current?.currentTime || 0; setT(x); const y = vb.current; if (y && Math.abs(y.currentTime - x) > 1 / FPS && x < (y.duration || 0)) y.currentTime = x; };
  const pick = (label: string, value: number, set: (n: number) => void) => (
    <label className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white/80">{label}
      <select value={value} onChange={(e) => set(Number(e.target.value))} className="h-8 rounded-full px-2 text-[12px] bg-white/10 text-white border border-white/15">
        {items.map((x, i) => <option key={i} value={i} style={{ color: "#111" }}>{`Result ${i + 1}${x.ref ? " · reference" : ""}${i === items.length - 1 ? " · latest" : ""}`}</option>)}
      </select>
    </label>
  );
  const btn = "h-8 px-3 rounded-full text-[12px] font-semibold text-white/85 hover:bg-white/15 inline-flex items-center gap-1.5";
  return createPortal(
    <motion.div role="dialog" aria-modal="true" aria-label="Compare results" className="fixed inset-0 z-[95] flex flex-col" style={{ background: "#07070b" }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <span className="text-[14px] font-semibold text-white mr-2">Compare</span>
        {pick("A", a, setA)}{pick("B", b, setB)}
        <button type="button" className={btn} onClick={() => { setA(b); setB(a); }}>Swap</button>
        <span className="flex-1" />
        <button ref={closeRef} type="button" className={btn} onClick={onClose} aria-label="Close compare"><X className="w-4 h-4" /> Close</button>
      </div>
      <div className="flex-1 min-h-0 px-4 pb-3 flex items-center justify-center">
        {video ? (
          <div className="w-full h-full grid gap-3 grid-cols-1 md:grid-cols-2 items-center">
            {[{ it: A, r: va, tag: "A" }, { it: B, r: vb, tag: "B" }].map(({ it, r, tag }) => (
              <figure key={tag + it.url} className="relative min-h-0 h-full flex items-center justify-center">
                <video ref={r} src={src(it.url)} muted playsInline preload="metadata" className="max-w-full max-h-full rounded-xl bg-black object-contain"
                  onLoadedMetadata={(e) => { if (tag === "A") setDur(e.currentTarget.duration || 0); }} onTimeUpdate={tag === "A" ? onTime : undefined}
                  onEnded={() => { if (tag === "A") setPlaying(false); }} />
                <figcaption className="absolute top-2 left-2 px-2 h-6 rounded-full inline-flex items-center text-[11.5px] font-bold text-white" style={{ background: "rgba(0,0,0,.6)" }}>{tag} · Result {(tag === "A" ? a : b) + 1}</figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div ref={box} className="relative max-w-full max-h-full select-none touch-none cursor-ew-resize"
            onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const r = e.currentTarget.getBoundingClientRect(); setWipe(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); }}
            onPointerMove={(e) => { if (!(e.buttons & 1)) return; const r = e.currentTarget.getBoundingClientRect(); setWipe(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); }}>
            <img src={B.url} alt={`Result ${b + 1}`} draggable={false} className="block max-w-[92vw] max-h-[78vh] object-contain rounded-xl" />
            <img src={A.url} alt={`Result ${a + 1}`} draggable={false} className="absolute inset-0 w-full h-full object-contain rounded-xl" style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }} />
            <span aria-hidden className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.4)]" style={{ left: `${wipe}%`, transform: "translateX(-50%)" }} />
            <span role="slider" tabIndex={0} aria-label="Wipe position" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(wipe)}
              className="absolute top-1/2 w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shadow-lg" style={{ left: `${wipe}%`, transform: "translate(-50%,-50%)" }}><Columns2 className="w-4 h-4" /></span>
            <span className="absolute top-2 left-2 px-2 h-6 rounded-full inline-flex items-center text-[11.5px] font-bold text-white" style={{ background: "rgba(0,0,0,.6)" }}>A · Result {a + 1}</span>
            <span className="absolute top-2 right-2 px-2 h-6 rounded-full inline-flex items-center text-[11.5px] font-bold text-white" style={{ background: "rgba(0,0,0,.6)" }}>B · Result {b + 1}</span>
          </div>
        )}
      </div>
      {video && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-4" role="toolbar" aria-label="Compare controls">
          <button type="button" className={btn} onClick={toggle} aria-label={playing ? "Pause both" : "Play both"}>{playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}{playing ? "Pause" : "Play"}</button>
          <button type="button" className={btn} onClick={() => step(-1)} aria-label="Back one frame">‹ 1f</button>
          <button type="button" className={btn} onClick={() => step(1)} aria-label="Forward one frame">1f ›</button>
          <input type="range" min={0} max={dur || 0} step={1 / FPS} value={t} onChange={(e) => seek(Number(e.target.value))} aria-label="Scrub both" className="flex-1 min-w-[160px] accent-white" />
          <span className="text-[12px] text-white/75 sos-tabular">{t.toFixed(2)}s / {dur.toFixed(2)}s</span>
        </div>
      )}
    </motion.div>,
    document.body,
  );
};

export const ResultsGallery: React.FC<{ items: LibItem[]; aspect?: string; onUpdate: (it: LibItem, patch: Partial<MediaResult>) => void; onRemove: (it: LibItem) => void; stage?: ResultStage; reveal?: boolean; onShow?: (it: LibItem, latest: boolean) => void; initialIndex?: number | null }> = ({ items, aspect, onUpdate, onRemove, stage, reveal, onShow, initialIndex }) => {
  const [open, setOpen] = useState<number | null>(null);
  const [compare, setCompare] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // Real width/height of each result (from its poster or image), so the stage matches the footage, not the prompt setting.
  const [dims, setDims] = useState<Record<string, number>>({});
  const noteDims = useCallback((url: string, w: number, h: number) => { if (w > 0 && h > 0) setDims((d) => (Math.abs((d[url] || 0) - w / h) < 0.005 ? d : { ...d, [url]: w / h })); }, []);
  const [cur, setCur] = useState<number | null>(() => (initialIndex != null && initialIndex >= 0 && initialIndex < items.length ? initialIndex : null));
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
        <figure className="sos-ws-stage group/tile" data-fit={stage.takes || (dims[it.url] || aspectNum(it.aspect || aspect || it.promptAspect)) < 1.45 ? "stacked" : undefined} onClick={() => setOpen(last)}>
          <div className="sos-ws-stage-top" onClick={(e) => e.stopPropagation()}>{stage.top}</div>
          <div className="sos-ws-stage-media" data-kind={isVideoUrl(it.url, it.kind) ? "video" : "image"} style={{ aspectRatio: dims[it.url] ? String(dims[it.url]) : aspectCss(it.aspect || aspect || it.promptAspect), ["--ws-ar-n" as any]: dims[it.url] || aspectNum(it.aspect || aspect || it.promptAspect) }}>
            <AnimatePresence initial={false} mode="popLayout"><motion.div key={it.url + last} className="sos-ws-stage-frame" initial={{ opacity: 0, scale: 1.02 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.28 }}><Media it={it} reveal fit="contain" backdrop onDims={(w, h) => noteDims(it.url, w, h)} /></motion.div></AnimatePresence>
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
            <StageTitle title={stage.title} onRename={stage.onRename} />
            <div className="sos-ws-stage-side" onClick={(e) => e.stopPropagation()}>
              {stage.meta && <span className="sos-ws-stage-meta" aria-live="polite">{typeof stage.meta === "function" ? stage.meta(it, last, n, measured) : stage.meta}</span>}
              {stage.beside?.(it)}
              {stage.onApprove && <button type="button" className="sos-ws-stage-approve" title={n > 1 ? `Result ${last + 1} of ${n}` : undefined} onClick={() => stage.onApprove!(it)}><Check className="w-3.5 h-3.5" />{stage.approveLabel || "Approve to Hub"}{n > 1 && <span className="sr-only">, result {last + 1}</span>}</button>}
              <React.Fragment key={it.url}><PrepareForPremiere url={it.url} name={fileName(it, `${it.promptCode}-${it.index + 1}`)} video={isVideoUrl(it.url,it.kind)} isNew={!initialUrls.current.has(it.url) && (justArrived === it.url || newest === it.url)} /></React.Fragment>
              <span className="sos-ws-stage-tools">
                <IconBtn label={it.ref ? "Unmark reference" : "Use as reference"} active={it.ref} onClick={() => onUpdate(it, { ref: !it.ref })}>{it.ref ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}</IconBtn>
                <IconBtn label="Download" onClick={async () => { setBusy(true); await downloadMedia(it.url, fileName(it, `${it.promptCode}-${it.index + 1}`), it.original_drive_url); setBusy(false); }}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}</IconBtn>
                {n > 1 && <IconBtn label="Compare A/B" onClick={() => setCompare(last)}><Columns2 className="w-4 h-4" /></IconBtn>}
                <IconBtn label="View" onClick={() => setOpen(last)}><Maximize2 className="w-4 h-4" /></IconBtn>
              </span>
            </div>
          </div>
        </figure>
        <div className="sos-ws-strip" data-row={stage.aside ? "" : undefined}>
        {stage.takes && n > 1 && <div className="cut-takes" role="group" aria-label="Takes" data-no-swipe>{items.map((x, i) => <button key={x.url + i} type="button" className="cut-take" aria-current={i === last ? "true" : undefined} aria-label={`Take ${i + 1} of ${n}${x.ref ? ", reference" : ""}`} onClick={() => setCur(i)}>{stage.takes!(x, i)}<span>{i + 1}</span></button>)}</div>}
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
        {stage.aside}
        </div>

        <AnimatePresence>{open != null && <MediaLightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onUpdate={onUpdate} onRemove={(x) => { onRemove(x); setOpen(null); }} />}</AnimatePresence>
        <AnimatePresence>{compare != null && <CompareResults items={items} a={compare} onClose={() => setCompare(null)} />}</AnimatePresence>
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
