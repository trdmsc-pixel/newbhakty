import { useMemo } from "react";
import { useSiteData } from "../context/SiteDataContext";
import { HOME_DEFAULTS } from "./schema";

export interface Home {
  s(key: string): string;
  b(key: string): boolean;
  n(key: string, fallback?: number): number;
  list(key: string): string[];
  items<T extends Record<string, string>>(key: string): T[];
  site(key: string, fallback?: string): string;
}

/** Reads homepage values: saved site_settings first, schema default otherwise. */
export function readHome(settings: Record<string, string | undefined>): Home {
  const raw = (key: string): string => {
    const v = settings[key];
    return v === undefined || v === null ? HOME_DEFAULTS[key] ?? "" : String(v);
  };
  const parse = <T,>(key: string, fallback: T): T => {
    try {
      const v = JSON.parse(raw(key));
      return (v ?? fallback) as T;
    } catch {
      try {
        return JSON.parse(HOME_DEFAULTS[key] || "null") ?? fallback;
      } catch {
        return fallback;
      }
    }
  };
  return {
    s: (key: string) => raw(key),
    b: (key: string) => raw(key) === "true",
    n: (key: string, fallback = 0) => {
      const x = parseFloat(raw(key));
      return Number.isFinite(x) ? x : fallback;
    },
    list: (key: string): string[] => parse<unknown[]>(key, []).map((x) => String(x ?? "").trim()).filter(Boolean),
    items: <T extends Record<string, string>>(key: string): T[] =>
      parse<unknown[]>(key, []).filter((x) => !!x && typeof x === "object") as T[],
    /** Raw site setting outside the homepage schema (email, WhatsApp, socials, logos). */
    site: (key: string, fallback = "") => {
      const v = settings[key];
      return v === undefined || v === null || v === "" ? fallback : String(v);
    },
  };
}


export function useHome(): Home {
  const { siteSettings } = useSiteData();
  return useMemo<Home>(() => readHome(siteSettings), [siteSettings]) as Home;
}

/** wa.me link from any formatted number. */
export function whatsappLink(number: string, text?: string) {
  const digits = (number || "").replace(/\D/g, "");
  if (!digits) return "";
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** "1:08" → 68 seconds. */
export function toSeconds(t: string): number {
  const parts = String(t || "").trim().split(":").map((p) => parseFloat(p));
  if (parts.some((p) => !Number.isFinite(p))) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/**
 * /api/media/<file> only redirects to the GitHub media branch. Resolving it in
 * the browser saves a serverless hop per asset (faster hero poster / LCP).
 * Drive streams and anything else keep going through the server.
 */
/** Google Drive file id from any share link (file/d/ID, open?id=ID, uc?id=ID). */
export function driveId(url: string): string | null {
  if (!url || !/drive\.google\.com|drive\.usercontent\.google\.com|docs\.google\.com/i.test(url)) return null;
  const m = url.match(/\/file\/d\/([\w-]{10,})/) || url.match(/[?&]id=([\w-]{10,})/);
  return m ? m[1] : null;
}

/** Still frame Google makes for a Drive video — used as the poster when none is set. */
export const drivePoster = (url: string) => {
  const id = driveId(url);
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w1920` : "";
};

/** One place, one thing: the video or the image, never one before the other. */
export const oneMedia = (mode: string | undefined, video = "", image = ""): { video: string; image: string } =>
  (mode || (video ? "video" : "image")) === "image" ? { video: "", image } : { video, image: "" };

export function mediaUrl(url: string): string {
  if (!url) return url;
  // Drive links play as a plain video file (no Drive player, no download button).
  const gd = driveId(url);
  if (gd) return `/api/drive/${gd}`;
  const m = url.match(/^\/api\/media\/([A-Za-z0-9][A-Za-z0-9._-]{0,250})$/);
  return m ? `https://raw.githubusercontent.com/trdmsc-pixel/newbhakty/media/${encodeURIComponent(m[1])}` : url;
}
