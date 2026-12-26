import React, { useEffect, useState } from "react";
import { FileText, Image as ImageIcon } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fullUrl, isImageUrl, previewUrl } from "../lib/imagePreview";

/** Sharp on this screen, but never wider than needed; rounded so cards of about the same size share one copy. */
const sharpWidth = (width: number) => Math.min(1600, Math.ceil((width * Math.min(2, window.devicePixelRatio || 1)) / 160) * 160);

/**
 * A picture shown from its small copy, with a soft shimmer until it arrives. The original is only
 * fetched when no small copy can be opened. `first` is the width of a copy already on screen
 * (a card), shown softly at once while the larger one loads.
 */
export const PreviewImg: React.FC<{
  url: string | null | undefined;
  width?: number;
  first?: number;
  className?: string;
  alt?: string;
  fit?: "cover" | "contain";
  iconSize?: string;
  /** The signed-in client that can open the file (the portal passes its own). */
  client?: SupabaseClient | null;
}> = ({ url, width = 640, first, className = "", alt = "", fit = "cover", iconSize = "w-5 h-5", client }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [soft, setSoft] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [state, setState] = useState<"small" | "original" | "missing">("small");
  useEffect(() => {
    let off = false;
    setLoaded(false); setSrc(null); setSoft(null); setState("small");
    if (url && isImageUrl(url)) {
      if (first) void previewUrl(url, sharpWidth(first), client).then((u) => !off && setSoft(u));
      void previewUrl(url, sharpWidth(width), client).then(async (u) => {
        const s = u || await fullUrl(url, client);
        if (!off) { setSrc(s); if (!u) setState(s ? "original" : "missing"); }
      });
    }
    return () => { off = true; };
  }, [url, width, first, client]);
  const failed = () => {
    if (state !== "small" || !url) return setState("missing");
    setState("original");
    void fullUrl(url, client).then((u) => (u ? setSrc(u) : setState("missing")));
  };
  if (!url || !isImageUrl(url) || state === "missing") {
    return (
      <span className={`flex items-center justify-center ${className}`} style={{ background: "var(--sos-surface-2)" }}>
        {url ? <FileText className={iconSize} style={{ color: "var(--sos-text-3)" }} /> : <ImageIcon className={iconSize} style={{ color: "var(--sos-text-3)" }} />}
      </span>
    );
  }
  const fill = `absolute inset-0 w-full h-full ${fit === "contain" ? "object-contain" : "object-cover"}`;
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ background: "var(--sos-surface-2)" }}>
      {!loaded && !soft && <span className="absolute inset-0 sos-shimmer" aria-hidden />}
      {soft && !loaded && <img src={soft} alt="" aria-hidden className={fill} />}
      {src && <img src={src} alt={alt} loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={failed} className={`${fill} transition-opacity duration-300`} style={{ opacity: loaded ? 1 : 0 }} />}
    </span>
  );
};
