/**
 * Posters for generated videos, without touching Supabase storage or Vercel:
 *  1. a poster URL we already have (published preview / provider thumbnail string) — used as is;
 *  2. otherwise one in-browser capture: load metadata, seek min(1 s, 10 %), draw a ≤640 px WebP (≤50 KB),
 *     cache it in IndexedDB on this device (with the video's real width/height) — later views fetch nothing;
 *  3. if the browser can't read the frame (cross-origin without CORS), remember that and show the gradient.
 * Captures run one at a time, only for tiles on screen. Nothing is uploaded.
 */
import { useEffect, useState, type RefObject } from "react";

export type PosterInfo = { src?: string; w?: number; h?: number; d?: number; failed?: boolean };
const DB = "sos-video-posters", STORE = "p", MAX_BYTES = 50 * 1024;
const mem = new Map<string, PosterInfo>();
const subs = new Map<string, Set<(p: PosterInfo) => void>>();

function idb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
}
let dbP: Promise<IDBDatabase | null> | null = null;
const db = () => (dbP ||= idb());
async function idbGet(key: string): Promise<{ blob?: Blob; w?: number; h?: number; d?: number; failed?: boolean } | undefined> {
  const d = await db(); if (!d) return;
  return new Promise((res) => { try { const q = d.transaction(STORE).objectStore(STORE).get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); } catch { res(undefined); } });
}
async function idbPut(key: string, v: unknown) {
  const d = await db(); if (!d) return;
  try { d.transaction(STORE, "readwrite").objectStore(STORE).put(v, key); } catch { /* quota / private mode */ }
}

function publish(url: string, p: PosterInfo) { mem.set(url, p); subs.get(url)?.forEach((f) => f(p)); }

const queue: string[] = [];
let running = false;
async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const url = queue.shift()!;
    if (mem.has(url) && (mem.get(url)!.src || mem.get(url)!.failed)) continue;
    publish(url, await capture(url));
  }
  running = false;
}

function toBlob(c: HTMLCanvasElement, q: number): Promise<Blob | null> {
  return new Promise((res) => { try { c.toBlob((b) => res(b), "image/webp", q); } catch { res(null); } });
}

/** One frame → small WebP. The video element is torn down right after, so only a small range is read once. */
function capture(url: string): Promise<PosterInfo> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let done = false;
    const finish = async (p: PosterInfo, store?: unknown) => {
      if (done) return; done = true;
      clearTimeout(timer);
      v.removeAttribute("src"); try { v.load(); } catch { /* */ }
      if (store) await idbPut(url, store);
      resolve(p);
    };
    const timer = setTimeout(() => finish({ failed: true }), 20000);
    v.muted = true; v.playsInline = true; v.preload = "metadata"; v.crossOrigin = "anonymous";
    v.onloadedmetadata = () => { try { v.currentTime = Math.min(1, (v.duration || 10) * 0.1); } catch { finish({ failed: true }, { failed: true }); } };
    v.onseeked = async () => {
      try {
        const w0 = v.videoWidth, h0 = v.videoHeight, d = Number.isFinite(v.duration) ? v.duration : undefined;
        if (!w0 || !h0) return finish({ failed: true }, { failed: true });
        let width = Math.min(640, w0), blob: Blob | null = null;
        for (const q of [0.72, 0.55, 0.42]) {
          const c = document.createElement("canvas");
          c.width = width; c.height = Math.round((width * h0) / w0);
          c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
          blob = await toBlob(c, q);
          if (blob && blob.size <= MAX_BYTES) break;
          width = Math.round(width * 0.8);
        }
        if (!blob) return finish({ failed: true, w: w0, h: h0, d }, { failed: true, w: w0, h: h0, d });
        finish({ src: URL.createObjectURL(blob), w: w0, h: h0, d }, { blob, w: w0, h: h0, d });
      } catch {
        // Cross-origin frame without CORS: the canvas is tainted. Keep the real size, show the gradient.
        const d = Number.isFinite(v.duration) ? v.duration : undefined;
        finish({ failed: true, w: v.videoWidth, h: v.videoHeight, d }, { failed: true, w: v.videoWidth, h: v.videoHeight, d });
      }
    };
    v.onerror = () => finish({ failed: true }, { failed: true });
    v.src = url;
  });
}

/**
 * Poster for a video. `known` (a poster URL we already have) wins and costs nothing.
 * `visible` gates the one-time capture so off-screen tiles never read video bytes.
 */
export function useVideoPoster(url: string | undefined, known: string | undefined, visible: boolean): PosterInfo {
  const [p, setP] = useState<PosterInfo>(() => (known ? { src: known } : (url && mem.get(url)) || {}));
  useEffect(() => {
    if (known) { setP({ src: known }); return; }
    if (!url) { setP({}); return; }
    let live = true;
    const set = (x: PosterInfo) => { if (live) setP(x); };
    const s = subs.get(url) || new Set(); s.add(set); subs.set(url, s);
    const have = mem.get(url);
    if (have) set(have);
    else {
      idbGet(url).then((c) => {
        if (!live || mem.get(url)) return;
        if (c?.blob) publish(url, { src: URL.createObjectURL(c.blob), w: c.w, h: c.h, d: c.d });
        else if (c?.failed) publish(url, { failed: true, w: c.w, h: c.h, d: c.d });
        else if (visible) { queue.push(url); pump(); }
      });
    }
    return () => { live = false; s.delete(set); };
  }, [url, known, visible]);
  return p;
}

/** True once the element has been near the viewport (then stays true). */
export function useNearViewport(ref: RefObject<Element | null>, margin = "200px"): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen, margin]);
  return seen;
}
