import React, { useEffect, useMemo, useRef, useState } from "react";
import type { VideoBlock } from "../../types";
import type { Home } from "../useHome";
import { track, measureAction } from "../tracking";
import { drivePoster, mediaUrl } from "../useHome";
import { AutoVideo, HoverVideo, canHover, noSave, IconArrow, IconClose, IconLeft, IconPlay, IconRight, Reveal, embedUrl, firstFrame, isVideoFile, prefersReducedMotion } from "./Media";

/** Work category value → the form's project type, for "Want something like this?". */
export const CATEGORY_TO_TYPE: Record<string, string> = {
  brand: "Brand film / TVC",
  trailers: "Trailer / pitch film",
  epics: "Epic / devotional",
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
  /** These films come first; the rest still follow. */
  firstFilter: string;
  filterRequest: { value: string; n: number } | null;
  onBrief: (projectType: string) => void;
  /** Extra galleries: fixed layout / filter / headings, no filter chips. */
  layout?: string;
  fixedFilter?: string;
  eyebrow?: string;
  title?: string;
  text?: string;
  sectionId?: string;
}

const ASPECTS: Record<string, string> = { "16:9": "16/9", "2.39:1": "2.39/1", "9:16": "9/16", "1:1": "1/1", "4:5": "4/5" };

/** One project tile used by every layout. */
const Card: React.FC<{
  h: Home;
  w: VideoBlock;
  cat: string;
  hover: boolean;
  setHover: (id: string | null) => void;
  onOpen: () => void;
  className?: string;
  style?: React.CSSProperties;
  big?: boolean;
  autoplay?: boolean;
}> = ({ h, w, cat, hover, setHover, onOpen, className = "", style, big, autoplay }) => (
  <button
    type="button"
    className={`hp-gcard ${className}`}
    style={style}
    onClick={onOpen}
    onMouseEnter={() => setHover(w.id)}
    onMouseLeave={() => setHover(null)}
    onFocus={() => setHover(w.id)}
    onBlur={() => setHover(null)}
    aria-label={`Play ${w.title}${w.client ? ` — ${w.client}` : ""}`}
  >
    <div className="hp-gcard__media">
      {(autoplay || !canHover()) && previewOf(w) && isVideoFile(mediaUrl(previewOf(w))) ? (
        <AutoVideo sources={[previewOf(w)]} poster={w.imageUrl} label={`${w.title} preview`} />
      ) : w.imageUrl || previewOf(w) ? (
        <HoverVideo src={previewOf(w)} poster={w.imageUrl} label={`${w.title} preview`} enabled={h.b("hp_work_hover_play")} active={hover} />
      ) : (
        <div className="hp-gcard__fallback" />
      )}
    </div>
    <div className="hp-gcard__shade" />
    <div className="hp-gcard__info">
      <div>
        <div className="hp-gcard__title" style={big ? { fontSize: "clamp(24px, 3vw, 52px)" } : undefined}>
          {w.title}
        </div>
        <div className="hp-gcard__sub hp-micro">{[w.client, cat, w.year].filter(Boolean).join(" · ")}</div>
      </div>
      <span className="hp-gcard__play" aria-hidden="true">
        <IconPlay />
      </span>
    </div>
  </button>
);

/** Auto-advancing index (pauses while hovered / hidden / reduced motion). */
function useAuto(n: number, seconds: number) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (n < 2 || !seconds || paused || prefersReducedMotion()) return;
    const t = setTimeout(() => setI((x) => (x + 1) % n), seconds * 1000);
    return () => clearTimeout(t);
  }, [i, n, seconds, paused]);
  useEffect(() => {
    if (i >= n) setI(0);
  }, [n, i]);
  return { i, setI, setPaused };
}

export const WorkSection: React.FC<WorkProps> = ({ h, works, firstFilter, filterRequest, onBrief, layout: layoutProp, fixedFilter, eyebrow, title, text, sectionId = "work" }) => {
  const filters = (h.items("hp_work_filters") as { label: string; value: string }[]).map((f) => ({ label: f.label || f.value, value: (f.value || "").trim().toLowerCase() }));
  const [filter, setFilter] = useState(fixedFilter || "all");
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<VideoBlock | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const layout = layoutProp || h.s("hp_work_layout") || "bento";
  const autoSec = h.n("hp_work_autoplay", 6);

  useEffect(() => {
    if (filterRequest && !fixedFilter) setFilter(filterRequest.value || "all");
  }, [filterRequest, fixedFilter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: works.length };
    works.forEach((w) => categoriesOf(w).forEach((cat) => (c[cat] = (c[cat] || 0) + 1)));
    return c;
  }, [works]);

  // A filter with a film or two only makes the work look small. Once one is chosen, all that lead somewhere show, so there is a way back.
  const enough = filter === "all" ? 3 : 1;
  const visibleFilters = filters.filter((f) => f.value === "all" || !h.b("hp_work_hide_empty_filters") || (counts[f.value] || 0) >= enough);
  const shown = useMemo(() => {
    const f = (filter || "all").toLowerCase();
    const list = f === "all" ? works : works.filter((w) => categoriesOf(w).includes(f));
    const own = (w: VideoBlock) => Number(firstFilter !== "all" && categoriesOf(w).includes(firstFilter));
    const sorted = [...list].sort((a, b) => own(b) - own(a) || Number(!!b.featured) - Number(!!a.featured));
    const limit = h.n("hp_work_limit", 0);
    return limit > 0 ? sorted.slice(0, limit) : sorted;
  }, [works, filter, h, firstFilter]);
  const catLabel = (w: VideoBlock) => filters.find((f) => f.value !== "all" && categoriesOf(w).includes(f.value))?.label || "";
  const auto = useAuto(shown.length, layout === "carousel" || layout === "showcase" ? autoSec : 0);

  const updateEdges = () => {
    const el = railRef.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  useEffect(() => {
    updateEdges();
    railRef.current?.scrollTo({ left: 0 });
    auto.setI(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, filter]);

  const scrollBy = (dir: 1 | -1) => {
    if (layout === "carousel" || layout === "showcase" || layout === "filmstrip") {
      auto.setI((x) => (x + dir + shown.length) % Math.max(1, shown.length));
      return;
    }
    const el = railRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  const openWork = (w: VideoBlock) => {
    setOpen(w);
    track("ViewContent", { content_name: w.title, content_category: categoriesOf(w)[0] || "work", content_type: "project" });
  };
  const card = (w: VideoBlock, extra: Partial<React.ComponentProps<typeof Card>> = {}) => (
    <Card key={w.id} h={h} w={w} cat={catLabel(w)} hover={hover === w.id} setHover={setHover} onOpen={() => openWork(w)} {...extra} />
  );
  const arrows = ["rail", "carousel", "showcase", "filmstrip"].includes(layout) && shown.length > 1;
  const cur = shown[auto.i] || shown[0];

  let body: React.ReactNode;
  switch (layout) {
    case "bento":
      body = <div className="hp-g hp-g--bento">{shown.map((w, i) => card(w, { big: i % 6 === 0 }))}</div>;
      break;
    case "masonry":
      body = <div className="hp-g hp-g--masonry">{shown.map((w) => card(w, { style: { ["--ar" as any]: ASPECTS[w.aspect || ""] || "16/9" } }))}</div>;
      break;
    case "fullbleed":
      body = <div className="hp-g hp-g--fullbleed">{shown.map((w) => card(w, { big: true }))}</div>;
      break;
    case "stream":
      body = <div className="hp-g hp-g--stream">{shown.map((w) => card(w))}</div>;
      break;
    case "editorial":
      body = (
        <div className="hp-g hp-g--editorial">
          {shown.map((w, i) => (
            <Reveal key={w.id} className="hp-ed">
              <div className="hp-ed__media">{card(w, { style: { height: "100%" } })}</div>
              <div>
                <div className="hp-ed__num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</div>
                <span className="hp-micro hp-muted">{[w.client, catLabel(w), w.year].filter(Boolean).join(" · ")}</span>
                <h3 className="hp-ed__title">{w.title}</h3>
                {(w.summary || w.description) && <p>{w.summary || w.description}</p>}
                <button type="button" className="hp-btn hp-btn--ghost" onClick={() => openWork(w)}>
                  <IconPlay s={12} /> WATCH
                </button>
              </div>
            </Reveal>
          ))}
        </div>
      );
      break;
    case "showcase":
      body = cur && (
        <div className="hp-g hp-g--showcase" onMouseEnter={() => auto.setPaused(true)} onMouseLeave={() => auto.setPaused(false)} style={{ ["--auto" as any]: `${autoSec || 6}s` }}>
          {card(cur, { className: "hp-show__stage", big: true, autoplay: true, key: undefined } as any)}
          <div className="hp-show__list" role="tablist" aria-label="Projects">
            {shown.map((w, i) => (
              <button key={w.id} type="button" role="tab" className="hp-show__item" aria-current={i === auto.i} aria-selected={i === auto.i} onClick={() => auto.setI(i)} onDoubleClick={() => openWork(w)}>
                <span className="hp-show__thumb">{w.imageUrl ? <img src={mediaUrl(w.imageUrl)} alt="" loading="lazy" /> : previewOf(w) ? (drivePoster(previewOf(w)) ? <img src={drivePoster(previewOf(w))} alt="" loading="lazy" /> : <video src={firstFrame(mediaUrl(previewOf(w)))} muted playsInline preload="metadata" {...noSave} />) : null}</span>
                <span>
                  <span className="hp-work__title" style={{ fontSize: 15, display: "block" }}>{w.title}</span>
                  <span className="hp-micro hp-muted">{[w.client, w.year].filter(Boolean).join(" · ")}</span>
                </span>
                {autoSec > 0 && <span className="hp-show__bar" />}
              </button>
            ))}
          </div>
        </div>
      );
      break;
    case "filmstrip":
      body = cur && (
        <div className="hp-g hp-g--filmstrip">
          {card(cur, { className: "hp-strip__stage", big: true, autoplay: true } as any)}
          <div className="hp-strip" role="tablist" aria-label="Projects" ref={railRef}>
            {shown.map((w, i) => (
              <button key={w.id} type="button" role="tab" className="hp-strip__frame" aria-current={i === auto.i} aria-selected={i === auto.i} aria-label={w.title} onClick={() => auto.setI(i)}>
                {w.imageUrl ? <img src={mediaUrl(w.imageUrl)} alt="" loading="lazy" /> : previewOf(w) ? (drivePoster(previewOf(w)) ? <img src={drivePoster(previewOf(w))} alt="" loading="lazy" /> : <video src={firstFrame(mediaUrl(previewOf(w)))} muted playsInline preload="metadata" {...noSave} />) : null}
              </button>
            ))}
          </div>
        </div>
      );
      break;
    case "carousel":
      body = cur && (
        <div className="hp-g hp-g--carousel" onMouseEnter={() => auto.setPaused(true)} onMouseLeave={() => auto.setPaused(false)} style={{ ["--auto" as any]: `${autoSec || 6}s` }}>
          <div className="hp-car" aria-roledescription="carousel">
            {shown.map((w, i) => (
              <div key={w.id} className="hp-car__slide" data-on={i === auto.i} aria-hidden={i !== auto.i}>
                {Math.abs(i - auto.i) <= 1 || (auto.i === 0 && i === shown.length - 1) ? card(w, { big: true, autoplay: i === auto.i }) : null}
              </div>
            ))}
          </div>
          <div className="hp-car__nav">
            <div className="hp-car__dots">
              {shown.map((w, i) => (
                <button key={w.id} type="button" className="hp-car__dot" aria-label={`Show ${w.title}`} aria-current={i === auto.i} data-static={!autoSec} onClick={() => auto.setI(i)}>
                  <i key={i === auto.i ? `on-${auto.i}` : "off"} />
                </button>
              ))}
            </div>
            <span className="hp-micro hp-muted">{String(auto.i + 1).padStart(2, "0")} / {String(shown.length).padStart(2, "0")}</span>
          </div>
        </div>
      );
      break;
    default:
      body = (
        <div className="hp-rail" ref={railRef} onScroll={updateEdges} aria-live="polite">
          {shown.map((w) => (
            <button key={w.id} type="button" className="hp-work" onClick={() => openWork(w)} onMouseEnter={() => setHover(w.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(w.id)} onBlur={() => setHover(null)} aria-label={`Play ${w.title}${w.client ? ` — ${w.client}` : ""}`}>
              <div className="hp-work__frame">
                {!canHover() && previewOf(w) && isVideoFile(mediaUrl(previewOf(w))) ? (
                  <AutoVideo sources={[previewOf(w)]} poster={w.imageUrl} label={`${w.title} preview`} />
                ) : w.imageUrl || previewOf(w) ? (
                  <HoverVideo src={previewOf(w)} poster={w.imageUrl} label={`${w.title} preview`} enabled={h.b("hp_work_hover_play")} active={hover === w.id} />
                ) : (
                  <div className="hp-work__fallback" />
                )}
                <span className="hp-work__play" aria-hidden="true">
                  <IconPlay />
                </span>
              </div>
              <div className="hp-work__meta">
                <div>
                  <div className="hp-work__title">{w.title}</div>
                  <div className="hp-work__sub hp-micro">{[w.client, catLabel(w)].filter(Boolean).join(" · ")}</div>
                </div>
                {w.year && <span className="hp-micro hp-muted">{w.year}</span>}
              </div>
            </button>
          ))}
        </div>
      );
  }

  const heading = title ?? h.s("hp_work_title");
  const eb = eyebrow ?? h.s("hp_work_eyebrow");
  return (
    <section id={sectionId} className="hp-section" aria-labelledby={`${sectionId}-title`}>
      <div className="hp-wrap">
        <Reveal className="hp-head">
          <div>
            {eb && <p className="hp-micro hp-eyebrow">{eb}</p>}
            <h2 id={`${sectionId}-title`} className="hp-h2">{heading}</h2>
            {text && <p className="hp-statement" style={{ fontSize: "clamp(17px, 1.5vw, 22px)", color: "var(--muted)", marginTop: 16, maxWidth: "52ch" }}>{text}</p>}
          </div>
          {arrows && (
            <div className="hp-head__arrows">
              <button type="button" className="hp-icon-btn" aria-label="Previous" onClick={() => scrollBy(-1)} disabled={layout === "rail" && edges.start}>
                <IconLeft />
              </button>
              <button type="button" className="hp-icon-btn" aria-label="Next" onClick={() => scrollBy(1)} disabled={layout === "rail" && edges.end}>
                <IconRight />
              </button>
            </div>
          )}
        </Reveal>

        {!fixedFilter && visibleFilters.length > 1 && (
          <div className="hp-chips" role="group" aria-label="Filter work by category">
            {visibleFilters.map((f) => (
              <button key={f.value} type="button" className="hp-chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
                {counts[f.value] ? <sup>{counts[f.value]}</sup> : null}
              </button>
            ))}
          </div>
        )}

        {shown.length ? body : <div className="hp-empty hp-micro">{h.s("hp_work_empty")}</div>}
      </div>

      {open && (
        <ProjectLightbox
          h={h}
          work={open}
          list={shown}
          onNavigate={setOpen}
          onClose={() => setOpen(null)}
          categoryLabel={catLabel(open)}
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
    document.documentElement.classList.add("hp-lb-open");
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.documentElement.classList.remove("hp-lb-open");
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return closeRef;
}

/** Click anywhere outside the video frame, the project text or a control closes the lightbox. */
export const backdropClose = (onClose: () => void) => (e: React.MouseEvent) => {
  if (!(e.target as Element).closest(".hp-lb__stage, .hp-lb__info, button, a, input")) onClose();
};

/** Close button pinned to the top-right corner of the video frame. */
export const StageClose = React.forwardRef<HTMLButtonElement, { onClose: () => void; label?: string }>(({ onClose, label = "Close video" }, ref) => (
  <button ref={ref} type="button" className="hp-lb__x" aria-label={label} onClick={onClose}>
    <IconClose />
  </button>
));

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
  const poster = rawPoster ? mediaUrl(rawPoster) : drivePoster(rawUrl);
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
      {...noSave}
      onPlaying={()=>measureAction("website_play",title)}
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
    <div className="hp-lb" role="dialog" aria-modal="true" aria-label={work.title} onKeyDown={trapTab} onClick={backdropClose(onClose)}>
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
        </div>
      </div>
      <div className="hp-lb__project">
        <div className="hp-lb__stage" key={work.id}>
          <StageClose ref={closeRef} onClose={onClose} />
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
