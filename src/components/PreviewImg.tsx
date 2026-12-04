import React, { useEffect, useState } from "react";
import { FileText, Image as ImageIcon } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fullUrl, isImageUrl, previewUrl } from "../lib/imagePreview";

/**
 * Compressed preview of an image: loads a resized copy first (falls back to the original if the
 * server can't resize), with a soft shimmer until it arrives and a fade-in when it does.
 */
export const PreviewImg: React.FC<{
  url: string | null | undefined;
  width?: number;
  className?: string;
  alt?: string;
  fit?: "cover" | "contain";
  iconSize?: string;
  /** Supabase client that can sign the file (the portal passes its own). */
  client?: SupabaseClient | null;
}> = ({ url, width = 640, className = "", alt = "", fit = "cover", iconSize = "w-5 h-5", client }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let off = false;
    setLoaded(false); setSrc(null); setFallback(null);
    if (url && isImageUrl(url)) {
      // DPR-aware width, rounded so the cache hits across cards
      const w = Math.min(2400, Math.ceil((width * Math.min(2, window.devicePixelRatio || 1)) / 160) * 160);
      Promise.all([previewUrl(url, w, client), fullUrl(url, client)]).then(([p, f]) => {
        if (off) return;
        setSrc(p || f); setFallback(p ? f : null);
      });
    }
    return () => { off = true; };
  }, [url, width]);
  if (!url || !isImageUrl(url)) {
    return (
      <span className={`flex items-center justify-center ${className}`} style={{ background: "var(--sos-surface-2)" }}>
        {url ? <FileText className={iconSize} style={{ color: "var(--sos-text-3)" }} /> : <ImageIcon className={iconSize} style={{ color: "var(--sos-text-3)" }} />}
      </span>
    );
  }
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ background: "var(--sos-surface-2)" }}>
      {!loaded && <span className="absolute inset-0 sos-shimmer" aria-hidden />}
      {src && (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => { if (fallback && src !== fallback) setSrc(fallback); }}
          className={`absolute inset-0 w-full h-full transition-opacity duration-300 ${fit === "contain" ? "object-contain" : "object-cover"}`}
          style={{ opacity: loaded ? 1 : 0 }}
        />
      )}
    </span>
  );
};
