import React, { useEffect, useRef, useState, useLayoutEffect } from "react";
import { drivePoster, driveId, mediaUrl } from "../useHome";

// ───────────────────────────────────────────── environment helpers

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Data-saver on, or a 2G-class connection: show posters, never autoplay video. */
export const isConstrained = () => {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as any).connection;
  return !!c && (c.saveData === true || /(^|-)2g$/.test(String(c.effectiveType || "")));
};

export const canHover = () => typeof window !== "undefined" && window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

export const isVideoFile = (url: string) => /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url || "") || !!driveId(url || "") || /^\/api\/drive\//.test(url || "");
export const videoType = (url: string) => (/\.webm(\?|#|$)/i.test(url) ? "video/webm" : driveId(url) || /^\/api\/drive\//.test(url) ? undefined : "video/mp4");

/** Makes a video harder to save: no download button, no picture-in-picture, no right-click menu. */
export const noSave = {
  controlsList: "nodownload noremoteplayback",
  disablePictureInPicture: true,
  disableRemotePlayback: true,
  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
} as any;

/** YouTube / Vimeo / Drive links → an embeddable player URL. */
export function embedUrl(url: string): string | null {
  if (!url) return null;
  const yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt[1]}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
  const vm = url.match(/vimeo\.com\/(?:video\/)?(\d+)(?:\/([\w]+))?/i);
  if (vm) return `https://player.vimeo.com/video/${vm[1]}?autoplay=1${vm[2] ? `&h=${vm[2]}` : ""}&title=0&byline=0&portrait=0&dnt=1`;
  return null;
}

/** Shows the first frame of a video file when there is no poster. */
export const firstFrame = (url: string) => (url && !url.includes("#") ? `${url}#t=0.1` : url);

// ───────────────────────────────────────────── reveal on scroll

export function useInView<T extends Element>(opts: { once?: boolean; rootMargin?: string; threshold?: number } = {}) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setInView(true);
          if (opts.once !== false) io.disconnect();
        } else if (opts.once === false) setInView(false);
      },
      { rootMargin: opts.rootMargin ?? "0px 0px -10% 0px", threshold: opts.threshold ?? 0.12 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [opts.once, opts.rootMargin, opts.threshold]);
  return [ref, inView] as const;
}

export const Reveal: React.FC<{ as?: string; className?: string; delay?: number; children: React.ReactNode; id?: string }> = ({
  as = "div",
  className = "",
  delay = 0,
  children,
  id,
}) => {
  const [ref, inView] = useInView<HTMLElement>();
  const Tag = as as any;
  return (
    <Tag ref={ref} id={id} className={`hp-reveal ${inView ? "is-in" : ""} ${className}`} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </Tag>
  );
};

// ───────────────────────────────────────────── videos

interface AutoVideoProps {
  sources: string[];
  poster?: string;
  label: string;
  className?: string;
  /** Start loading only when near the viewport (below-the-fold videos). */
  lazy?: boolean;
  onPlaying?: () => void;
  paused?: boolean;
}

/**
 * Muted, looping, inline video that plays only while on screen, never on
 * data-saver / 2G, never for reduced-motion visitors (poster only).
 */
export const AutoVideo: React.FC<AutoVideoProps> = ({ sources: rawSources, poster: rawPoster, label, className = "", lazy = true, onPlaying, paused = false }) => {
  const sources = rawSources.map((u) => mediaUrl(u));
  const poster = rawPoster ? mediaUrl(rawPoster) : drivePoster(rawSources.find(Boolean) || "");
  const ref = useRef<HTMLVideoElement | null>(null);
  const [near, setNear] = useState(!lazy);
  const [visible, setVisible] = useState(false);
  const [playing, setPlaying] = useState(false);
  const allowed = !prefersReducedMotion() && !isConstrained();
  const srcs = sources.filter(Boolean);
  // With no image to stand in, visitors who asked for less motion still get the still first frame.
  const load = near && (allowed || !poster);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        setVisible(e.isIntersecting);
        if (e.isIntersecting) setNear(true);
      },
      { rootMargin: "300px 0px", threshold: 0 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (!v || !allowed || !near) return;
    if (visible && !paused) {
      const p = v.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } else v.pause();
  }, [visible, near, paused, allowed]);

  if (!srcs.length) return poster ? <img src={poster} alt="" className={className} loading={lazy ? "lazy" : "eager"} decoding="async" /> : null;

  return (
    <>
      {poster && <img src={poster} alt="" className={className} loading={lazy ? "lazy" : "eager"} decoding="async" aria-hidden="true" />}
      <video
        ref={ref}
        className={`${className} ${playing ? "is-playing" : ""}`}
        muted
        loop
        playsInline
        preload={load ? "metadata" : "none"}
        poster={poster || undefined}
        aria-label={label}
        {...noSave}
        onPlaying={() => {
          setPlaying(true);
          onPlaying?.();
        }}
        style={!poster ? { opacity: 1 } : undefined}
      >
        {load && srcs.map((s) => <source key={s} src={poster ? s : firstFrame(s)} type={videoType(s)} />)}
      </video>
    </>
  );
};

/**
 * The film at the top of the page. No image stands in for it: index.html starts loading this very element before
 * the app exists, and it is placed here as it is, so nothing is loaded twice or swapped. Visitors who ask for less
 * motion or less data see the film's own first frame, still.
 */
export const HeroVideo: React.FC<{ sources: string[]; label: string; paused?: boolean }> = ({ sources, label, paused = false }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const wantsPlay = useRef(!paused);
  const list = sources.filter(Boolean).map((u) => mediaUrl(u));
  const key = list.join("|");
  const still = prefersReducedMotion() || isConstrained();

  useLayoutEffect(() => {
    const host = box.current;
    if (!host || !list.length) return;
    const doc = host.ownerDocument;
    const early = (window as any).__heroVideo as HTMLVideoElement | undefined;
    const files = list.filter((u) => !/\.webm(\?|#|$)/i.test(u) || doc.createElement("video").canPlayType("video/webm"));
    const mine = !still && doc === document && early && !early.error && files.includes(early.dataset.src || "") ? early : null;
    const v = mine || doc.createElement("video");
    let at = mine ? files.indexOf(mine.dataset.src || "") : 0;
    let seen = true;
    const load = () => { v.src = still ? firstFrame(files[at]) : files[at]; };
    const play = () => { if (!still && seen && wantsPlay.current && !doc.hidden) v.play()?.catch(() => {}); };
    // Ready before the page is revealed: simply there. Later: it fades in from the dark background.
    const show = () => {
      if (v.classList.contains("is-playing")) return;
      v.style.transition = doc.querySelector("#boot-loader:not(.boot-done)") ? "none" : "";
      v.classList.add("is-playing");
    };
    const failed = () => { if (++at < files.length) { load(); play(); } };
    if (!mine) {
      v.muted = v.defaultMuted = true;
      v.loop = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.preload = still ? "metadata" : "auto";
      load();
    }
    v.setAttribute("aria-label", label);
    v.setAttribute("controlslist", "nodownload noremoteplayback");
    v.disablePictureInPicture = true;
    (v as any).disableRemotePlayback = true;
    v.oncontextmenu = (e) => e.preventDefault();
    if (v.readyState >= 2) show();
    v.addEventListener("loadeddata", show);
    v.addEventListener("playing", show);
    v.addEventListener("error", failed);
    host.appendChild(v);
    video.current = v;
    play();
    // Phones in low-power mode refuse to start by themselves: the first touch starts it. Same after a tab switch.
    doc.addEventListener("pointerdown", play, { passive: true });
    doc.addEventListener("visibilitychange", play);
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) play(); else v.pause(); }, { rootMargin: "200px 0px" });
    io?.observe(host);
    return () => {
      io?.disconnect();
      doc.removeEventListener("pointerdown", play);
      doc.removeEventListener("visibilitychange", play);
      v.removeEventListener("loadeddata", show);
      v.removeEventListener("playing", show);
      v.removeEventListener("error", failed);
      v.pause();
      v.remove();
      video.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, still]);

  useEffect(() => {
    wantsPlay.current = !paused;
    const v = video.current;
    if (!v || still) return;
    if (paused) v.pause();
    else v.play()?.catch(() => {});
  }, [paused, still]);

  return <div ref={box} className="hp-hero-video" />;
};

/** Poster that plays a muted preview on hover (desktop only). */
export const HoverVideo: React.FC<{ src: string; poster?: string; label: string; enabled: boolean; active: boolean }> = ({ src: rawSrc, poster: rawPoster, label, enabled, active }) => {
  const src = mediaUrl(rawSrc);
  const poster = rawPoster ? mediaUrl(rawPoster) : drivePoster(rawSrc);
  const ref = useRef<HTMLVideoElement | null>(null);
  const [armed, setArmed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const ok = enabled && !!src && isVideoFile(src) && canHover() && !prefersReducedMotion() && !isConstrained();
  useEffect(() => {
    if (!ok) return;
    const v = ref.current;
    if (active) {
      setArmed(true);
      if (v) {
        const p = v.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } else if (v) {
      v.pause();
      setPlaying(false);
    }
  }, [active, ok, armed]);
  return (
    <>
      {poster ? (
        <img src={poster} alt="" loading="lazy" decoding="async" />
      ) : src && isVideoFile(src) ? (
        <video src={firstFrame(src)} muted playsInline preload="metadata" aria-hidden="true" style={{ opacity: 1 }} {...noSave} />
      ) : null}
      {ok && armed && (
        <video ref={ref} className={playing ? "is-playing" : ""} src={src} muted loop playsInline preload="auto" aria-label={label} {...noSave} onPlaying={() => setPlaying(true)} autoPlay />
      )}
    </>
  );
};

// ───────────────────────────────────────────── icons

const I = (d: React.ReactNode, size = 16) =>
  function Icon({ s = size }: { s?: number }) {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {d}
      </svg>
    );
  };

export const IconPlay = ({ s = 14 }: { s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M7 4.5v15l13-7.5z" fill="currentColor" />
  </svg>
);
export const IconPause = I(<><path d="M8 5v14" /><path d="M16 5v14" /></>);
export const IconLeft = I(<><path d="M15 6l-6 6 6 6" /></>, 18);
export const IconRight = I(<><path d="M9 6l6 6-6 6" /></>, 18);
export const IconClose = I(<><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>, 20);
export const IconMenu = I(<><path d="M4 8h16" /><path d="M4 16h16" /></>, 20);
export const IconArrow = I(<><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></>);
export const IconSound = I(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M17 9a4 4 0 010 6" /></>);
export const IconMute = I(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M17 10l4 4" /><path d="M21 10l-4 4" /></>);
export const IconWhatsApp = ({ s = 20 }: { s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      fill="currentColor"
      d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 004.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91C21.96 6.45 17.5 2 12.04 2zm0 18.15a8.2 8.2 0 01-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 01-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.55-3.7 8.24-8.25 8.24zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.24 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.28z"
    />
  </svg>
);

// ───────────────────────────────────────────── logo

/** Brand colours of the arc mark, outer → inner. */
export const LOGO_ARCS = ["#1F6BFF", "#C8177E", "#F0262F", "#FFA62B"];

const arc = (cx: number, cy: number, r: number, gapDeg: number) => {
  const t = (gapDeg * Math.PI) / 180;
  const x = (cx + r * Math.cos(t)).toFixed(2);
  const y1 = (cy - r * Math.sin(t)).toFixed(2);
  const y2 = (cy + r * Math.sin(t)).toFixed(2);
  // From the top-right end, counter-clockwise around the left, to the bottom-right end.
  return `M ${x} ${y1} A ${r} ${r} 0 1 0 ${x} ${y2}`;
};

/**
 * The Chanting Studio mark: four concentric arcs opening to the right around a
 * cream dot, with the wordmark set inside the opening. Vector, so it is crisp
 * at every size. (The uploaded logo file is used instead when one is set.)
 */
export type LogoArrangement = "horizontal" | "mark" | "text" | "stacked";

export const LogoMark: React.FC<{ text?: string; arrangement?: LogoArrangement; color?: string; title?: string }> = ({
  text = "THE CHANTING STUDIO",
  arrangement = "horizontal",
  color = "currentColor",
  title = "The Chanting Studio",
}) => {
  const rings = [
    { r: 44, gap: 38 },
    { r: 34.5, gap: 42 },
    { r: 25, gap: 47 },
    { r: 15.5, gap: 58 },
  ];
  const tw = Math.max(40, text.length * 19.4);
  const mark = (dx: number, dy: number) => (
    <g transform={`translate(${dx} ${dy})`}>
      {rings.map((g, i) => (
        <path key={i} d={arc(50, 50, g.r, g.gap)} fill="none" stroke={LOGO_ARCS[i]} strokeWidth="6.2" strokeLinecap="round" />
      ))}
      <circle cx="50" cy="50" r="5.6" fill="#F4EFE6" />
    </g>
  );
  const word = (x: number, y: number, anchor: "start" | "middle" = "start") => (
    <text
      x={x}
      y={y}
      dominantBaseline="central"
      textAnchor={anchor}
      fill={color}
      fontFamily="Montserrat, Outfit, 'Space Grotesk', system-ui, sans-serif"
      fontWeight="800"
      fontSize="27"
      letterSpacing="2"
      textLength={(tw - 8).toFixed(0)}
      lengthAdjust="spacingAndGlyphs"
    >
      {text}
    </text>
  );
  let viewBox = `0 0 ${(66 + tw).toFixed(0)} 100`;
  let body: React.ReactNode = (
    <>
      {mark(0, 0)}
      {word(66, 50)}
    </>
  );
  if (arrangement === "mark") {
    viewBox = "0 0 100 100";
    body = mark(0, 0);
  } else if (arrangement === "text") {
    viewBox = `0 30 ${tw.toFixed(0)} 40`;
    body = word(0, 50);
  } else if (arrangement === "stacked") {
    const w = Math.max(110, tw);
    viewBox = `0 0 ${w.toFixed(0)} 150`;
    body = (
      <>
        {mark(w / 2 - 50, 0)}
        {word(w / 2, 130, "middle")}
      </>
    );
  }
  return (
    <svg className="hp-logomark" viewBox={viewBox} role="img" aria-label={title} focusable="false" style={{ color }}>
      <title>{title}</title>
      {body}
    </svg>
  );
};
