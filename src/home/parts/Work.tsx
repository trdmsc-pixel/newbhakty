import React, { useEffect, useMemo, useRef, useState } from "react";
import type { VideoBlock } from "../../types";
import type { Home } from "../useHome";
import { track } from "../tracking";
import { mediaUrl } from "../useHome";
import { HoverVideo, IconArrow, IconClose, IconLeft, IconPlay, IconRight, Reveal, embedUrl, firstFrame, isVideoFile } from "./Media";

/** Work category value → the form's project type, for "Want something like this?". */
export const CATEGORY_TO_TYPE: Record<string, string> = {
  brand: "Brand film / TVC",
  trailers: "Trailer / pitch film",
  epics: "Epic / mythological",
  music: "Music video",
  documentary: "Documentary / series",
  commercial: "AI commercial",
  agency: "Agency white-label",
};

export const categoriesOf = (w: VideoBlock) =>
  (w.workCategory || "")
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);

/** The only rule for what may appear publicly. */
export const isPublic = (w: VideoBlock) => w.published === true && w.confidential !== true && !!(w.title || "").trim();

export const fullVideoOf = (w: VideoBlock) => w.highResVideoUrl || w.videoUrl || "";
export const previewOf = (w: VideoBlock) => w.previewUrl || (isVideoFile(w.videoUrl) ? w.videoUrl : "");

interface WorkProps {
  h: Home;
  works: VideoBlock[];
  initialFilter: string;
  filterRequest: { value: string; n: number } | null;
  onBrief: (projectType: string) => void;
}

export const WorkSection: React.FC<WorkProps> = ({ h, works, initialFilter, filterRequest, onBrief }) => {
  const filters = (h.items("hp_work_filters") as { label: string; value: string }[]).map((f) => ({ label: f.label || f.value, value: (f.value || "").trim().toLowerCase() }));
  const [filter, setFilter] = useState(initialFilter || "all");
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<VideoBlock | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  useEffect(() => {
    if (filterRequest) setFilter(filterRequest.value || "all");
  }, [filterRequest]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: works.length };
    works.forEach((w) => categoriesOf(w).forEach((cat) => (c[cat] = (c[cat] || 0) + 1)));
    return c;
  }, [works]);

  const visibleFilters = filters.filter((f) => f.value === "all" || !h.b("hp_work_hide_empty_filters") || (counts[f.value] || 0) > 0);
  const shown = useMemo(() => {
    const list = filter === "all" ? works : works.filter((w) => categoriesOf(w).includes(filter));
    return [...list].sort((a, b) => Number(!!b.featured) - Number(!!a.featured));
  }, [works, filter]);

  const updateEdges = () => {
    const el = railRef.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  useEffect(() => {
    updateEdges();
    railRef.current?.scrollTo({ left: 0 });
  }, [shown.length, filter]);

  const scrollBy = (dir: 1 | -1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  const openWork = (w: VideoBlock) => {
    setOpen(w);
    track("ViewContent", { content_name: w.title, content_category: categoriesOf(w)[0] || "work", content_type: "project" });
  };

  return (
    <section id="work" className="hp-section" aria-labelledby="hp-work-title">
      <div className="hp-wrap">
        <Reveal className="hp-head">
          <div>
            {h.s("hp_work_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_work_eyebrow")}</p>}
            <h2 id="hp-work-title" className="hp-h2">{h.s("hp_work_title")}</h2>
          </div>
          {shown.length > 1 && (
            <div className="hp-head__arrows">
              <button type="button" className="hp-icon-btn" aria-label="Previous projects" onClick={() => scrollBy(-1)} disabled={edges.start}>
                <IconLeft />
              </button>
              <button type="button" className="hp-icon-btn" aria-label="Next projects" onClick={() => scrollBy(1)} disabled={edges.end}>
                <IconRight />
              </button>
            </div>
          )}
        </Reveal>

        {visibleFilters.length > 1 && (
          <div className="hp-chips" role="group" aria-label="Filter work by category">
            {visibleFilters.map((f) => (
              <button key={f.value} type="button" className="hp-chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
                {counts[f.value] ? <sup>{counts[f.value]}</sup> : null}
              </button>
            ))}
          </div>
        )}

        {shown.length ? (
          <div className="hp-rail" ref={railRef} onScroll={updateEdges} aria-live="polite">
            {shown.map((w) => {
              const cat = filters.find((f) => categoriesOf(w).includes(f.value))?.label || "";
              return (
                <button
                  key={w.id}
                  type="button"
                  className="hp-work"
                  onClick={() => openWork(w)}
                  onMouseEnter={() => setHover(w.id)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(w.id)}
                  onBlur={() => setHover(null)}
                  aria-label={`Play ${w.title}${w.client ? ` — ${w.client}` : ""}`}
                >
                  <div className="hp-work__frame">
                    {w.imageUrl || previewOf(w) ? (
                      <HoverVideo src={previewOf(w)} poster={w.imageUrl} label={`${w.title} preview`} enabled={h.b("hp_work_hover_play")} active={hover === w.id} />
                    ) : (
                      <div className="hp-work__fallback">
                        <span className="hp-micro hp-muted">{cat}</span>
                      </div>
                    )}
                    <span className="hp-work__play" aria-hidden="true">
                      <IconPlay />
                    </span>
                  </div>
                  <div className="hp-work__meta">
                    <div>
                      <div className="hp-work__title">{w.title}</div>
                      <div className="hp-work__sub hp-micro">{[w.client, cat].filter(Boolean).join(" · ")}</div>
                    </div>
                    {w.year && <span className="hp-micro hp-muted">{w.year}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="hp-empty hp-micro">{h.s("hp_work_empty")}</div>
        )}
      </div>

      {open && (
        <ProjectLightbox
          h={h}
          work={open}
          list={shown}
          onNavigate={setOpen}
          onClose={() => setOpen(null)}
          categoryLabel={filters.find((f) => categoriesOf(open).includes(f.value))?.label || ""}
          onBrief={() => {
            const type = CATEGORY_TO_TYPE[categoriesOf(open)[0] || ""] || "";
            setOpen(null);
            onBrief(type);
          }}
        />
      )}
    </section>
  );
};

// ───────────────────────────────────────────── shared lightbox shell

export function useLightbox(onClose: () => void) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return closeRef;
}

/** Keeps Tab inside the dialog. */
export const trapTab = (e: React.KeyboardEvent<HTMLElement>) => {
  if (e.key !== "Tab") return;
  const nodes = e.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), iframe, video[controls], [tabindex]:not([tabindex="-1"])');
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
};

export const Player: React.FC<{ url: string; poster?: string; title: string; autoPlay?: boolean; onTime?: (t: number) => void; videoRef?: React.MutableRefObject<HTMLVideoElement | null> }> = ({
  url: rawUrl,
  poster: rawPoster,
  title,
  autoPlay = true,
  onTime,
  videoRef,
}) => {
  const url = mediaUrl(rawUrl);
  const poster = rawPoster ? mediaUrl(rawPoster) : rawPoster;
  const embed = embedUrl(url);
  if (embed) return <iframe src={embed} title={title} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen loading="lazy" />;
  if (!url) return null;
  return (
    <video
      ref={videoRef}
      src={poster ? url : firstFrame(url)}
      poster={poster || undefined}
      controls
      autoPlay={autoPlay}
      playsInline
      preload="metadata"
      aria-label={title}
      onTimeUpdate={(e) => onTime?.((e.target as HTMLVideoElement).currentTime)}
    />
  );
};

const ProjectLightbox: React.FC<{
  h: Home;
  work: VideoBlock;
  list: VideoBlock[];
  categoryLabel: string;
  onNavigate: (w: VideoBlock) => void;
  onClose: () => void;
  onBrief: () => void;
}> = ({ h, work, list, categoryLabel, onNavigate, onClose, onBrief }) => {
  const closeRef = useLightbox(onClose);
  const idx = list.findIndex((w) => w.id === work.id);
  const go = (d: 1 | -1) => list.length > 1 && onNavigate(list[(idx + d + list.length) % list.length]);
  const full = fullVideoOf(work);
  return (
    <div className="hp-lb" role="dialog" aria-modal="true" aria-label={work.title} onKeyDown={trapTab}>
      <div className="hp-lb__top">
        <span className="hp-micro hp-muted">
          {idx + 1} / {list.length}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          {list.length > 1 && (
            <>
              <button type="button" className="hp-icon-btn" aria-label="Previous project" onClick={() => go(-1)}>
                <IconLeft />
              </button>
              <button type="button" className="hp-icon-btn" aria-label="Next project" onClick={() => go(1)}>
                <IconRight />
              </button>
            </>
          )}
          <button ref={closeRef} type="button" className="hp-icon-btn" aria-label="Close" onClick={onClose}>
            <IconClose />
          </button>
        </div>
      </div>
      <div className="hp-lb__project">
        <div className="hp-lb__stage" key={work.id}>
          {full ? <Player url={full} poster={work.imageUrl} title={work.title} /> : work.imageUrl ? <img src={mediaUrl(work.imageUrl)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : null}
        </div>
        <div className="hp-lb__info">
          <div>
            <p className="hp-micro hp-muted" style={{ margin: 0 }}>
              {[work.client, categoryLabel, work.year].filter(Boolean).join(" · ")}
            </p>
            <h2 className="hp-h2" style={{ fontSize: "clamp(28px, 4vw, 64px)", marginTop: 12 }}>
              {work.title}
            </h2>
            {(work.summary || work.description) && <p>{work.summary || work.description}</p>}
            <p className="hp-micro" style={{ color: "var(--text)" }}>
              ROLE: <span className="hp-muted">{work.role || h.s("hp_work_role")}</span>
            </p>
          </div>
          <button type="button" className="hp-btn hp-btn--primary" onClick={onBrief}>
            {h.s("hp_work_cta").replace(/\s*→\s*$/, "")} <IconArrow />
          </button>
        </div>
      </div>
    </div>
  );
};
