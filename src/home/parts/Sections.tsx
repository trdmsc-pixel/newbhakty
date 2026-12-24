import React, { useEffect, useState } from "react";
import type { Home } from "../useHome";
import { drivePoster, mediaUrl, whatsappLink } from "../useHome";
import type { BrandLogo, NavigationMenuItem, Testimonial } from "../../context/SiteDataContext";
import { track } from "../tracking";
import { AutoVideo, noSave, IconArrow, IconClose, IconMenu, IconPause, IconPlay, IconWhatsApp, LogoMark, Reveal, isConstrained, prefersReducedMotion, useInView, type LogoArrangement } from "./Media";

export type Go = (target: string) => void;

// ───────────────────────────────────────────── logo

export const Logo: React.FC<{ h: Home; footer?: boolean }> = ({ h, footer }) => {
  const url = footer ? h.site("footer_logo_url") || h.site("navbar_logo_url") : h.site("navbar_logo_url");
  if (h.s("hp_logo_mode") === "image" && url) {
    return <img className="hp-logo-img" data-render={h.s("hp_logo_render")} src={mediaUrl(url)} alt="The Chanting Studio" decoding="async" />;
  }
  return <LogoMark text={h.s("hp_logo_text")} arrangement={h.s("hp_logo_arrangement") as LogoArrangement} color={h.s("hp_logo_text_color")} />;
};

// ───────────────────────────────────────────── header

/** Old menu anchors from the previous site keep working. */
const ANCHOR_ALIAS: Record<string, string> = { "#studio": "#services", "#reel": "#top" };

export const Header: React.FC<{ h: Home; nav: NavigationMenuItem[]; go: Go; minimal?: boolean }> = ({ h, nav, go, minimal }) => {
  const mode = h.s("hp_header_mode") || "smart";
  const layout = h.s("hp_header_layout") || "split";
  const [solid, setSolid] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const on = () => {
      const y = window.scrollY;
      setSolid(y > 24);
      if (mode === "smart") setHidden(y > 240 && y > last + 2 ? true : y < last - 2 || y < 240 ? false : (prev) => prev);
      last = y;
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [mode]);
  useEffect(() => {
    if (!open) return;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const links = nav
    .filter((n) => n.is_visible !== false && n.label?.trim() && n.target_url?.trim())
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    .map((n) => ({ label: n.label.trim().toUpperCase(), target: ANCHOR_ALIAS[n.target_url.trim()] || n.target_url.trim() }));
  const portal = !minimal && h.b("hp_nav_portal_show") ? { label: h.s("hp_nav_portal_label"), target: h.s("hp_nav_portal_url") } : null;
  const all = [...links, ...(portal ? [portal] : [])];
  const click = (t: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    setOpen(false);
    go(t);
  };
  const style = {
    ["--logo-h" as any]: `${h.n("hp_logo_height", 40)}px`,
    ["--logo-h-m" as any]: `${h.n("hp_logo_height_mobile", 32)}px`,
    ["--hdr-fade" as any]: String(h.n("hp_header_fade", 60) / 100),
  };
  const navEl = (cls = "") => (
    <nav className={`hp-nav hp-micro ${cls}`} aria-label={cls ? "Main (left)" : "Main"}>
      {all.map((l) => (
        <a key={l.label + l.target} href={l.target} onClick={click(l.target)}>
          {l.label}
        </a>
      ))}
    </nav>
  );

  return (
    <header className={`hp-header ${solid && mode !== "static" ? "is-solid" : ""} ${hidden && !open ? "is-hidden" : ""}`} data-mode={mode} data-layout={layout} style={style}>
      <div className="hp-wrap hp-header__bar">
        {layout === "center" && navEl("hp-nav--left")}
        <a href="/" className="hp-header__logo" onClick={click("#top")} aria-label="The Chanting Studio">
          <Logo h={h} />
        </a>
        <div className="hp-header__right">
          {navEl()}
          <a href={h.s("hp_nav_cta_target")} onClick={click(h.s("hp_nav_cta_target"))} className="hp-btn hp-btn--primary hp-btn--sm">
            {h.s("hp_nav_cta_label")}
          </a>
          {all.length > 0 && (
            <button type="button" className="hp-icon-btn hp-header__menu" aria-label={h.s("hp_nav_menu_label") || "Menu"} aria-expanded={open} onClick={() => setOpen(true)}>
              <IconMenu />
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="hp-sheet" role="dialog" aria-modal="true" aria-label="Menu" style={style}>
          <div className="hp-sheet__top">
            <span className="hp-header__logo">
              <Logo h={h} />
            </span>
            <button type="button" className="hp-icon-btn" aria-label="Close menu" onClick={() => setOpen(false)} autoFocus>
              <IconClose />
            </button>
          </div>
          <nav aria-label="Mobile">
            {all.map((l) => (
              <a key={l.label + l.target} href={l.target} onClick={click(l.target)}>
                {l.label}
              </a>
            ))}
          </nav>
          <div className="hp-sheet__foot">
            <a href={h.s("hp_nav_cta_target")} onClick={click(h.s("hp_nav_cta_target"))} className="hp-btn hp-btn--primary">
              {h.s("hp_nav_cta_label")}
            </a>
          </div>
        </div>
      )}
    </header>
  );
};

// ───────────────────────────────────────────── hero

export interface HeroCopy {
  line1: string;
  line2: string;
  statement: string;
  mp4: string;
  webm: string;
  poster: string;
  /** Vertical versions for phones (fall back to the desktop media). */
  mMp4?: string;
  mWebm?: string;
  mPoster?: string;
}

/** True on phones (≤ 760 px). Updates on rotate / resize. */
function usePhone() {
  const q = "(max-width: 760px)";
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setPhone(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return !!phone;
}

function useHeroMedia() {
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const start = () => setReady(true);
    let t2: ReturnType<typeof setTimeout>;
    if (document.readyState === "complete") t2 = setTimeout(start, 250);
    else window.addEventListener("load", start, { once: true });
    const t = setTimeout(start, 3500);
    const t3 = setTimeout(() => setLoaded(true), 60);
    return () => {
      window.removeEventListener("load", start);
      clearTimeout(t);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, []);
  return { ready, loaded };
}

const HeroCtas: React.FC<{ h: Home; go: Go }> = ({ h, go }) => (
  <div className="hp-hero__ctas">
    <a href={h.s("hp_cta_primary_target")} className="hp-btn hp-btn--primary" onClick={(e) => { e.preventDefault(); go(h.s("hp_cta_primary_target")); }}>
      {h.s("hp_cta_primary_label")}
    </a>
    <a href={h.s("hp_cta_secondary_target")} className="hp-btn hp-btn--ghost" onClick={(e) => { e.preventDefault(); go(h.s("hp_cta_secondary_target")); }}>
      {h.s("hp_cta_secondary_label")}
    </a>
  </div>
);

const Headline: React.FC<{ copy: HeroCopy }> = ({ copy }) => (
  <h1 className="hp-display">
    {copy.line1}
    {copy.line2 && (
      <>
        <br />
        {copy.line2}
      </>
    )}
  </h1>
);

export const Hero: React.FC<{ h: Home; copy: HeroCopy; go: Go; onReel: () => void; heroEndRef: React.Ref<HTMLDivElement> }> = ({ h, copy, go, onReel, heroEndRef }) => {
  const { ready, loaded } = useHeroMedia();
  const [paused, setPaused] = useState(false);
  const motionOk = !prefersReducedMotion() && !isConstrained();
  const layout = h.s("hp_hero_layout") || "fullbleed";
  const phone = usePhone();
  const hasPhoneVideo = !!(copy.mMp4 || copy.mWebm);
  const vMp4 = phone && hasPhoneVideo ? copy.mMp4 || "" : copy.mp4;
  const vWebm = phone && hasPhoneVideo ? copy.mWebm || "" : copy.webm;
  const poster = phone && copy.mPoster ? copy.mPoster : copy.poster;
  const hasVideo = !!(vMp4 || vWebm);
  const media = (
    <div className="hp-frame__media" key={phone ? "phone" : "wide"}>
      {(copy.poster || copy.mPoster) && (
        <picture>
          {copy.mPoster && <source media="(max-width: 760px)" srcSet={mediaUrl(copy.mPoster)} />}
          <img src={mediaUrl(copy.poster || copy.mPoster || "")} alt="" fetchPriority="high" decoding="async" />
        </picture>
      )}
      {ready && hasVideo && <AutoVideo sources={[vWebm, vMp4]} poster={poster} label="Showreel loop" lazy={false} paused={paused} />}
    </div>
  );
  const pauseBtn = hasVideo && motionOk && (
    <button type="button" className="hp-frame__pause" aria-label={paused ? "Play background video" : "Pause background video"} onClick={() => setPaused((p) => !p)}>
      {paused ? <IconPlay /> : <IconPause />}
    </button>
  );
  const reelBtn = (
    <button type="button" className="hp-frame__reel hp-micro" onClick={onReel}>
      <span className="hp-frame__reel-icon" aria-hidden="true">
        <IconPlay s={12} />
      </span>
      {h.s("hp_hero_reel_label")}
    </button>
  );
  const below = (
    <div className="hp-wrap">
      <div className="hp-hero__below" data-align={h.s("hp_statement_align")} ref={heroEndRef} style={{ ["--below-gap" as any]: `${h.n("hp_below_gap", 40)}px` }}>
        <Reveal>
          <p className="hp-statement hp-hero__statement">{copy.statement}</p>
          {h.s("hp_turnaround_note") && <p className="hp-hero__note hp-micro">{h.s("hp_turnaround_note")}</p>}
        </Reveal>
        <Reveal delay={120}>
          <HeroCtas h={h} go={go} />
        </Reveal>
      </div>
    </div>
  );

  // ── Full-bleed / letterbox variants
  if (layout !== "framed") {
    const pos = layout === "fullbleed_center" ? "center" : h.s("hp_hero_text_pos") || "bottom-left";
    const inside = h.s("hp_hero_cta_pos") !== "below";
    const style = {
      ["--hero-h" as any]: `${h.n("hp_hero_height", 100)}svh`,
      ["--hero-bfade" as any]: String(h.n("hp_hero_bottom_fade", 88) / 100),
      ["--hero-shade" as any]: String(h.n("hp_hero_overlay", 42) / 100),
    };
    return (
      <section className="hp-hero hp-hero--bleed" id="top" aria-label="Introduction">
        <div className={`hp-bleed ${loaded ? "is-loaded" : ""}`} data-layout={layout} style={style}>
          {media}
          <div className="hp-bleed__shade" />
          <div className="hp-bleed__fadeout" />
          {pauseBtn && <div className="hp-bleed__top-right">{pauseBtn}</div>}
          <div className="hp-bleed__inner" data-pos={pos}>
            <div className="hp-wrap">
              {h.s("hp_hero_eyebrow") && <p className="hp-micro" style={{ marginBottom: "clamp(14px, 1.6vw, 22px)", color: "rgba(255,255,255,.82)" }}>{h.s("hp_hero_eyebrow")}</p>}
              <Headline copy={copy} />
              {inside && (
                <div className="hp-bleed__row" ref={heroEndRef}>
                  <p className="hp-bleed__statement">{copy.statement}</p>
                  <HeroCtas h={h} go={go} />
                </div>
              )}
              <div className="hp-bleed__meta">
                {reelBtn}
                <span className="hp-micro" style={{ textAlign: "right" }}>{h.s("hp_hero_location")}</span>
              </div>
            </div>
          </div>
        </div>
        {h.b("hp_hero_hairline") && <div className="hp-wrap"><div className="hp-hairline" aria-hidden="true" /></div>}
        {!inside && below}
      </section>
    );
  }

  // ── Original rounded cinema frame
  const ratio = h.s("hp_hero_ratio_desktop");
  const frameStyle = {
    ["--hero-ratio" as any]: ratio === "screen" ? "auto" : ratio,
    ["--hero-ratio-m" as any]: h.s("hp_hero_ratio_mobile"),
    ["--hero-shade" as any]: String(h.n("hp_hero_overlay", 42) / 100),
  };
  return (
    <section className="hp-hero" id="top" aria-label="Introduction">
      <div className="hp-wrap">
        <div className={`hp-frame ${loaded ? "is-loaded" : ""}`} data-ratio={ratio} style={frameStyle}>
          {media}
          <div className="hp-frame__shade" />
          {h.b("hp_hero_dots") && (
            <div className="hp-frame__dots" aria-hidden="true">
              <i />
              <i />
            </div>
          )}
          <div className="hp-frame__inner">
            <div className="hp-frame__top">
              <span />
              {pauseBtn}
            </div>
            <div className="hp-frame__center">
              {h.s("hp_hero_eyebrow") && <p className="hp-micro" style={{ margin: 0 }}>{h.s("hp_hero_eyebrow")}</p>}
              <Headline copy={copy} />
            </div>
            <div className="hp-frame__bottom">
              {reelBtn}
              <span className="hp-micro" style={{ textAlign: "right" }}>
                {h.s("hp_hero_location")}
              </span>
            </div>
          </div>
        </div>
        {h.b("hp_hero_hairline") && <div className="hp-hairline" aria-hidden="true" />}
      </div>
      {below}
    </section>
  );
};

// ───────────────────────────────────────────── marquee

/**
 * Seamless loop: measures one set of items against the strip width and repeats
 * it enough times that the strip is always full (no blank edge), then moves the
 * track by exactly one half. Re-measures on resize and when logos finish loading.
 */
function useLoop(count: number) {
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  const groupRef = React.useRef<HTMLDivElement | null>(null);
  const [reps, setReps] = useState(2);
  useEffect(() => {
    const wrap = wrapRef.current;
    const group = groupRef.current;
    if (!wrap || !group || !count) return;
    const measure = () => {
      const gw = group.getBoundingClientRect().width;
      const cw = wrap.getBoundingClientRect().width;
      if (gw > 4) setReps(Math.min(40, Math.max(1, Math.ceil(cw / gw) + 1)));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(wrap);
    ro?.observe(group);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [count]);
  return { wrapRef, groupRef, reps };
}

const Marquee: React.FC<{ items: string[]; speed: number; label: string; reverse?: boolean; itemClass?: string; spotlight?: boolean }> = ({ items, speed, label, reverse, itemClass = "", spotlight }) => {
  const { wrapRef, groupRef, reps } = useLoop(items.length);
  // Spotlight: light up the names crossing the middle third of the strip.
  useEffect(() => {
    if (!spotlight || !wrapRef.current || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.target.classList.toggle("is-lit", e.isIntersecting)),
      { root: wrapRef.current, rootMargin: "0px -36% 0px -36%", threshold: 0.5 }
    );
    wrapRef.current.querySelectorAll(".hp-marquee__item").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [spotlight, items.join("|"), reps]);
  if (!items.length) return null;
  const group = (k: number) => (
    <div className="hp-marquee__group" aria-hidden={k > 0 || undefined} key={k} ref={k === 0 ? groupRef : undefined}>
      {items.map((it, i) => (
        <span key={i} className="hp-marquee__item">
          <span className={itemClass}>{it}</span>
          <span className="hp-dot" aria-hidden="true" />
        </span>
      ))}
    </div>
  );
  return (
    <div className={`hp-marquee ${reverse ? "hp-marquee--reverse" : ""}`} role="marquee" aria-label={label} ref={wrapRef}>
      <div className="hp-marquee__track" style={{ ["--speed" as any]: `${(speed * reps) / 2}s` }}>
        {Array.from({ length: reps * 2 }, (_, k) => group(k))}
      </div>
    </div>
  );
};

// Brand logos: every logo rendered as a clean white mark at one height.
type LogoLook = { transparent: boolean; bgLight: boolean } | null;
const lookCache = new Map<string, Promise<LogoLook>>();
function analyseLogo(url: string): Promise<LogoLook> {
  if (!lookCache.has(url)) {
    lookCache.set(
      url,
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const w = 48;
            const hgt = Math.max(8, Math.round((48 * img.naturalHeight) / Math.max(1, img.naturalWidth)));
            const c = document.createElement("canvas");
            c.width = w;
            c.height = hgt;
            const ctx = c.getContext("2d", { willReadFrequently: true });
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0, w, hgt);
            const d = ctx.getImageData(0, 0, w, hgt).data;
            let clear = 0;
            for (let i = 3; i < d.length; i += 4) if (d[i] < 40) clear++;
            const corner = (x: number, y: number) => {
              const i = (y * w + x) * 4;
              return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
            };
            const bg = (corner(0, 0) + corner(w - 1, 0) + corner(0, hgt - 1) + corner(w - 1, hgt - 1)) / 4;
            resolve({ transparent: clear / (d.length / 4) > 0.08, bgLight: bg > 0.6 });
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      })
    );
  }
  return lookCache.get(url)!;
}

const BrandLogoImg: React.FC<{ logo: BrandLogo; mono: boolean }> = ({ logo, mono }) => {
  const src = mediaUrl(logo.url);
  const [look, setLook] = useState<LogoLook>(null);
  useEffect(() => {
    let alive = true;
    if (mono && logo.display_mode !== "original") analyseLogo(src).then((l) => alive && setLook(l));
    return () => {
      alive = false;
    };
  }, [src, mono, logo.display_mode]);
  let style: React.CSSProperties | undefined;
  if (mono && logo.display_mode !== "original") {
    if (!look || look.transparent) style = { filter: "brightness(0) invert(1)" };
    else if (look.bgLight) style = { filter: "grayscale(1) invert(1) contrast(1.6) brightness(1.1)", mixBlendMode: "screen" };
    else style = { filter: "grayscale(1) brightness(4) contrast(1.8)", mixBlendMode: "screen" };
  }
  return <img className="hp-brandlogo" src={src} alt={logo.name} crossOrigin="anonymous" decoding="async" draggable={false} style={style} />;
};

const LogoMarquee: React.FC<{ logos: BrandLogo[]; speed: number; reverse?: boolean; mono: boolean }> = ({ logos, speed, reverse, mono }) => {
  const { wrapRef, groupRef, reps } = useLoop(logos.length);
  if (!logos.length) return null;
  const group = (k: number) => (
    <div className="hp-marquee__group" aria-hidden={k > 0 || undefined} key={k} ref={k === 0 ? groupRef : undefined}>
      {logos.map((l) => (
        <span key={l.id} className="hp-marquee__item hp-marquee__item--logo">
          <BrandLogoImg logo={l} mono={mono} />
        </span>
      ))}
    </div>
  );
  return (
    <div className={`hp-marquee ${reverse ? "hp-marquee--reverse" : ""}`} role="marquee" aria-label={`Brands: ${logos.map((l) => l.name).join(", ")}`} ref={wrapRef}>
      <div className="hp-marquee__track" style={{ ["--speed" as any]: `${speed * reps}s` }}>
        {Array.from({ length: reps * 2 }, (_, k) => group(k))}
      </div>
    </div>
  );
};

export const Proof: React.FC<{ h: Home; logos?: BrandLogo[] }> = ({ h, logos = [] }) => {
  const clients = h.list("hp_proof_clients");
  const legacy = h.list("hp_legacy_brands");
  const speed = h.n("hp_proof_speed", 48);
  const style = h.s("hp_proof_style") || "duo";
  const useLogos = h.s("hp_proof_brands_mode") === "logos";
  const visibleLogos = logos.filter((l) => l.is_visible !== false && l.url && (l.name || "").trim() && !/new brand/i.test(l.name));
  const showLegacy = h.b("hp_legacy_show") && (useLogos ? visibleLogos.length > 0 : legacy.length > 0);
  if (!clients.length && !showLegacy) return null;
  const outline = (row: "a" | "b") => style === "outline" || (style === "duo" && row === "b");
  return (
    <section className="hp-proof" data-style={style} aria-label="Clients and brands">
      <div className="hp-wrap">
        <div className="hp-proof__lead-row hp-micro">
          {clients.length > 0 && (
            <span>
              {h.s("hp_proof_label")} <strong>{h.s("hp_proof_locations")}</strong>
            </span>
          )}
          {showLegacy && <span>{h.s("hp_legacy_label")}</span>}
        </div>
      </div>
      <div data-size={h.s("hp_proof_size") || "lg"}>
        {clients.length > 0 && <Marquee items={clients} speed={speed} label={`Clients: ${clients.join(", ")}`} itemClass={outline("a") ? "hp-name--outline" : ""} spotlight={style === "spotlight"} />}
        {showLegacy &&
          (useLogos ? (
            <div style={{ ["--logo-row" as any]: `${h.n("hp_proof_logo_height", 30)}px` }}>
              <LogoMarquee logos={visibleLogos} speed={speed * 1.15} reverse={style !== "solid"} mono={h.b("hp_proof_logo_mono")} />
            </div>
          ) : (
            <Marquee items={legacy} speed={speed * 1.15} reverse={style === "duo" || style === "spotlight"} label={`Brands: ${legacy.join(", ")}`} itemClass={outline("b") ? "hp-name--outline" : ""} spotlight={style === "spotlight"} />
          ))}
      </div>
    </section>
  );
};

export const Ticker: React.FC<{ h: Home }> = ({ h }) => {
  const items = h.list("hp_ticker_items");
  if (!items.length) return null;
  return (
    <section className="hp-ticker" data-size={h.s("hp_ticker_size")} aria-label="Services">
      <Marquee items={items} speed={h.n("hp_ticker_speed", 40)} label={items.join(", ")} />
    </section>
  );
};

// ───────────────────────────────────────────── triptych

const MediaCard: React.FC<{ video: string; poster: string; caption: string }> = ({ video, poster, caption }) => (
  <div className={`hp-card ${!video && !poster ? "hp-card--empty" : ""}`}>
    <div className="hp-card__media">{(video || poster) && <AutoVideo sources={[video]} poster={poster} label={caption || "Studio work"} />}</div>
    {caption && (
      <div className="hp-card__caption">
        <span className="hp-micro">{caption}</span>
        <span className="hp-dot hp-dot--white" aria-hidden="true" />
      </div>
    )}
  </div>
);

export const Triptych: React.FC<{ h: Home }> = ({ h }) => (
  <section className="hp-section--tight" aria-label="Featured">
    <div className="hp-wrap">
      <Reveal className="hp-tri">
        <MediaCard video={h.s("hp_tri_left_video")} poster={h.s("hp_tri_left_poster")} caption={h.s("hp_tri_left_caption")} />
        <div className="hp-card hp-card--type">
          <p className="hp-h2">
            {h.s("hp_tri_center_line1")}
            {h.s("hp_tri_center_line2") && (
              <>
                <br />
                {h.s("hp_tri_center_line2")}
              </>
            )}
          </p>
          {h.s("hp_tri_center_caption") && <span className="hp-micro hp-muted">{h.s("hp_tri_center_caption")}</span>}
        </div>
        <MediaCard video={h.s("hp_tri_right_video")} poster={h.s("hp_tri_right_poster")} caption={h.s("hp_tri_right_caption")} />
      </Reveal>
    </div>
  </section>
);

// ───────────────────────────────────────────── services

export const Services: React.FC<{ h: Home }> = ({ h }) => {
  const items = (h.items("hp_services") as { title: string; outcome: string; tags: string }[]).filter((s) => s.title);
  if (!items.length) return null;
  return (
    <section id="services" className="hp-section" aria-labelledby="hp-services-title">
      <div className="hp-wrap">
        <Reveal className="hp-head">
          <div>
            {h.s("hp_services_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_services_eyebrow")}</p>}
            <h2 id="hp-services-title" className="hp-h2">{h.s("hp_services_title")}</h2>
          </div>
        </Reveal>
        <div className="hp-services">
          {items.map((s, i) => (
            <Reveal key={i} as="article" className="hp-service" delay={(i % 3) * 80}>
              <div className="hp-service__num hp-micro">
                <span>{String(i + 1).padStart(2, "0")}</span>
                <span className="hp-dot" aria-hidden="true" />
              </div>
              <h3 className="hp-service__title">{s.title}</h3>
              {s.outcome && <p className="hp-service__text">{s.outcome}</p>}
              {s.tags && (
                <div className="hp-tags">
                  {s.tags
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean)
                    .map((t) => (
                      <span key={t} className="hp-tag">
                        {t}
                      </span>
                    ))}
                </div>
              )}
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── lanes

export const Lanes: React.FC<{ h: Home; onFilter: (value: string) => void }> = ({ h, onFilter }) => {
  const lane = (k: "brand" | "epic", n: string) => (
    <Reveal as="article" className="hp-lane" delay={k === "epic" ? 120 : 0}>
      <div className="hp-lane__media">
        {(h.s(`hp_lane_${k}_video`) || h.s(`hp_lane_${k}_poster`)) && (
          <AutoVideo sources={[h.s(`hp_lane_${k}_video`)]} poster={h.s(`hp_lane_${k}_poster`)} label={h.s(`hp_lane_${k}_title`)} />
        )}
      </div>
      <span className="hp-micro hp-muted">{n}</span>
      <h2 className="hp-lane__title">{h.s(`hp_lane_${k}_title`)}</h2>
      {h.s(`hp_lane_${k}_text`) && <p className="hp-lane__text">{h.s(`hp_lane_${k}_text`)}</p>}
      {h.s(`hp_lane_${k}_cta`) && (
        <div>
          <button type="button" className="hp-btn hp-btn--primary" onClick={() => onFilter(h.s(`hp_lane_${k}_filter`))}>
            {h.s(`hp_lane_${k}_cta`)} <IconArrow />
          </button>
        </div>
      )}
    </Reveal>
  );
  return (
    <section className="hp-section--tight" aria-label="Two kinds of film">
      <div className="hp-wrap hp-lanes">
        {lane("brand", "01")}
        {lane("epic", "02")}
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── process

export const Process: React.FC<{ h: Home; go: Go }> = ({ h, go }) => {
  const steps = (h.items("hp_process_steps") as { title: string; text: string }[]).filter((s) => s.title);
  return (
    <section id="process" className="hp-section" aria-labelledby="hp-process-title">
      <div className="hp-wrap">
        <Reveal className="hp-head">
          <div>
            {h.s("hp_process_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_process_eyebrow")}</p>}
            <h2 id="hp-process-title" className="hp-h2">{h.s("hp_process_title")}</h2>
          </div>
        </Reveal>
        <ol className="hp-steps" style={{ ["--steps" as any]: Math.max(1, steps.length), listStyle: "none", margin: 0, padding: 0 }}>
          {steps.map((s, i) => (
            <Reveal as="li" key={i} className="hp-step" delay={i * 90}>
              <span className="hp-step__num hp-micro">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="hp-step__title">{s.title}</h3>
              {s.text && <p className="hp-step__text">{s.text}</p>}
            </Reveal>
          ))}
        </ol>
        {h.s("hp_process_portal_text") && (
          <Reveal className="hp-portal">
            <p>{h.s("hp_process_portal_text")}</p>
            {h.s("hp_process_portal_cta") && (
              <a className="hp-btn hp-btn--ghost" href={h.s("hp_nav_portal_url")} onClick={(e) => { e.preventDefault(); go(h.s("hp_nav_portal_url")); }}>
                {h.s("hp_process_portal_cta")}
              </a>
            )}
          </Reveal>
        )}
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── numbers (hidden until complete)

export const numbersReady = (h: Home) => {
  const n = (h.items("hp_numbers") as { value: string; label: string }[]);
  return n.length > 0 && n.every((x) => (x.value || "").trim() && (x.label || "").trim());
};

export const Numbers: React.FC<{ h: Home }> = ({ h }) => {
  if (!numbersReady(h)) return null;
  const n = (h.items("hp_numbers") as { value: string; label: string }[]);
  return (
    <section className="hp-section--tight" aria-label={h.s("hp_numbers_eyebrow") || "In numbers"}>
      <div className="hp-wrap">
        {h.s("hp_numbers_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_numbers_eyebrow")}</p>}
        <Reveal className="hp-numbers">
          {n.map((x, i) => (
            <div key={i} className="hp-number">
              <div className="hp-number__value">{x.value}</div>
              <div className="hp-number__label hp-micro">{x.label}</div>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── testimonials (approved only)

export const approvedQuotes = (list: Testimonial[]) => list.filter((t) => t.approved === true && (t.text || "").trim() && (t.client_name || "").trim());

export const Testimonials: React.FC<{ h: Home; list: Testimonial[] }> = ({ h, list }) => {
  const quotes = approvedQuotes(list);
  if (!quotes.length) return null;
  return (
    <section className="hp-section" aria-labelledby="hp-quotes-title">
      <div className="hp-wrap">
        <Reveal className="hp-head">
          <div>
            {h.s("hp_testimonials_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_testimonials_eyebrow")}</p>}
            <h2 id="hp-quotes-title" className="hp-h2">{h.s("hp_testimonials_title")}</h2>
          </div>
        </Reveal>
        <div className="hp-quotes">
          {quotes.map((q, i) => (
            <Reveal as="figure" key={q.id} className="hp-quote" delay={i * 80}>
              {q.video_url && <video src={mediaUrl(q.video_url)} poster={drivePoster(q.video_url) || undefined} controls playsInline preload="metadata" {...noSave} aria-label={`Video testimonial from ${q.client_name}`} />}
              <blockquote>“{q.text.replace(/^[“"]|[”"]$/g, "")}”</blockquote>
              <figcaption>
                <div style={{ fontWeight: 600 }}>{q.client_name}</div>
                <div className="hp-micro hp-muted" style={{ marginTop: 4 }}>
                  {[q.role, q.company].filter(Boolean).join(" · ")}
                </div>
              </figcaption>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── about

export const About: React.FC<{ h: Home; heading?: "h1" | "h2" }> = ({ h, heading: Heading = "h2" }) => {
  const photo = h.s("hp_founder_photo");
  const name = h.s("hp_founder_name");
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2);
  return (
    <section id="about" className="hp-section" aria-labelledby="hp-about-title">
      <div className="hp-wrap hp-about">
        <Reveal className={`hp-portrait ${photo && h.s("hp_founder_style") !== "framed" ? "hp-portrait--cutout" : ""}`}>
          {photo ? (
            <div className="hp-portrait__img" style={{ ["--fade" as any]: `${h.n("hp_founder_fade", 30)}%` }}>
              <img src={mediaUrl(photo)} alt={name ? `${name}, ${h.s("hp_founder_role")}` : ""} loading="lazy" decoding="async" />
            </div>
          ) : (
            <div className="hp-portrait__mono" aria-hidden="true">{initials}</div>
          )}
          {(name || h.s("hp_founder_role")) && (
            <div className="hp-portrait__cap">
              {name && <div style={{ fontWeight: 600 }}>{name}</div>}
              {h.s("hp_founder_role") && <div className="hp-micro hp-muted" style={{ marginTop: 4 }}>{h.s("hp_founder_role")}</div>}
            </div>
          )}
        </Reveal>
        <Reveal delay={100}>
          {h.s("hp_about_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_about_eyebrow")}</p>}
          <Heading id="hp-about-title" className="hp-h2" style={{ marginBottom: "clamp(20px, 2.4vw, 36px)" }}>
            {h.s("hp_about_title")}
          </Heading>
          {h.s("hp_about_text") && <p className="hp-about__text">{h.s("hp_about_text")}</p>}
          {h.s("hp_founder_bio") && <p className="hp-about__bio">{h.s("hp_founder_bio")}</p>}
          <div className="hp-about__facts hp-micro">
            {h.s("hp_founded_year") && <span>EST. {h.s("hp_founded_year")}</span>}
            {h.s("hp_about_location") && <span>{h.s("hp_about_location")}</span>}
            {h.s("hp_company_line") && <span style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--f-body)" }}>{h.s("hp_company_line")}</span>}
          </div>
        </Reveal>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── FAQ

export const faqItems = (h: Home) => (h.items("hp_faq") as { q: string; a: string }[]).filter((x) => x.q && x.a);

export const Faq: React.FC<{ h: Home }> = ({ h }) => {
  const items = faqItems(h);
  if (!items.length) return null;
  return (
    <section id="faq" className="hp-section" aria-labelledby="hp-faq-title">
      <div className="hp-wrap hp-faq-grid">
        <Reveal>
          {h.s("hp_faq_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_faq_eyebrow")}</p>}
          <h2 id="hp-faq-title" className="hp-h2">{h.s("hp_faq_title")}</h2>
        </Reveal>
        <Reveal className="hp-faq" delay={80}>
          {items.map((x, i) => (
            <details key={i}>
              <summary>
                {x.q}
                <span className="hp-plus" aria-hidden="true" />
              </summary>
              <p className="hp-faq__a">{x.a}</p>
            </details>
          ))}
        </Reveal>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── contact side panel

export const ContactAside: React.FC<{ h: Home; heading?: "h1" | "h2" }> = ({ h, heading: Heading = "h2" }) => {
  const email = h.site("contact_email", "studio@thechantingstudio.in");
  const wa = whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  return (
    <Reveal className="hp-contact__aside">
      <div>
        {h.s("hp_form_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_form_eyebrow")}</p>}
        <Heading id="hp-contact-title" className="hp-h2">{h.s("hp_form_title")}</Heading>
        {(h.s("hp_form_intro") || h.s("hp_reply_promise")) && (
          <p className="hp-statement" style={{ fontSize: "clamp(18px, 1.6vw, 24px)", marginTop: 20, color: "var(--muted)" }}>
            {[h.s("hp_form_intro"), h.s("hp_reply_promise")].filter(Boolean).join(" ")}
          </p>
        )}
      </div>
      <dl>
        <div>
          <dt className="hp-micro">{h.s("hp_contact_l_email")}</dt>
          <dd>
            <a href={`mailto:${email}`} onClick={() => track("Contact", { method: "email" })}>
              {email}
            </a>
          </dd>
        </div>
        {wa && (
          <div>
            <dt className="hp-micro">{h.s("hp_contact_l_whatsapp")}</dt>
            <dd>
              <a href={wa} target="_blank" rel="noopener noreferrer" onClick={() => track("Contact", { method: "whatsapp", where: "contact" })}>
                {h.s("hp_contact_whatsapp_cta")}
              </a>
            </dd>
          </div>
        )}
        {h.s("hp_contact_base") && (
          <div>
            <dt className="hp-micro">{h.s("hp_contact_l_base")}</dt>
            <dd>{h.s("hp_contact_base")}</dd>
          </div>
        )}
      </dl>
    </Reveal>
  );
};

// ───────────────────────────────────────────── footer

type Link = { label: string; url: string };
const isExternal = (u: string) => /^https?:\/\//i.test(u) || u.startsWith("mailto:") || u.startsWith("tel:");

export const Footer: React.FC<{ h: Home; go: Go }> = ({ h, go }) => {
  const email = h.site("contact_email", "studio@thechantingstudio.in");
  const wa = whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  const link = (l: Link) =>
    isExternal(l.url) ? (
      <a key={l.label + l.url} href={l.url} target={l.url.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer">
        {l.label}
      </a>
    ) : (
      <a key={l.label + l.url} href={l.url} onClick={(e) => { e.preventDefault(); go(l.url); }} rel={l.url === "/admin" ? "nofollow" : undefined}>
        {l.label}
      </a>
    );
  const list = (key: string) => (h.items(key) as Link[]).filter((l) => l.label && l.url);
  const cols: { show: boolean; title: string; body: React.ReactNode }[] = [
    {
      show: h.b("hp_footer_col_contact_show"),
      title: h.s("hp_footer_col_contact_title"),
      body: (
        <>
          {h.b("hp_footer_contact_show_email") && <a href={`mailto:${email}`}>{email}</a>}
          {h.b("hp_footer_contact_show_whatsapp") && wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer">
              {h.s("hp_footer_contact_whatsapp_label")}
            </a>
          )}
        </>
      ),
    },
    { show: h.b("hp_footer_col_explore_show"), title: h.s("hp_footer_col_explore_title"), body: list("hp_footer_explore").map(link) },
    { show: h.b("hp_footer_col_follow_show"), title: h.s("hp_footer_col_follow_title"), body: list("hp_footer_follow").map(link) },
    { show: h.b("hp_footer_col_studio_show"), title: h.s("hp_footer_col_studio_title"), body: list("hp_footer_studio").map(link) },
  ].filter((c) => c.show);

  return (
    <footer className="hp-footer">
      <div className="hp-wrap">
        {h.b("hp_footer_show_cta") && (
          <div className="hp-footer__cta">
            <h2 className="hp-h2">{h.s("hp_footer_line")}</h2>
            {h.s("hp_footer_cta") && (
              <a href={h.s("hp_footer_cta_target")} onClick={(e) => { e.preventDefault(); go(h.s("hp_footer_cta_target")); }} className="hp-btn hp-btn--primary">
                {h.s("hp_footer_cta")}
              </a>
            )}
          </div>
        )}
        {h.b("hp_footer_logo_show") && (
          <div className="hp-footer__mark" aria-hidden="true" data-align={h.s("hp_footer_logo_align")} style={{ ["--flogo" as any]: `${h.n("hp_footer_logo_size", 78)}%` }}>
            <div>
              <Logo h={h} footer />
            </div>
          </div>
        )}
        {cols.length > 0 && (
          <div className="hp-footer__grid" style={{ ["--fcols" as any]: cols.length }}>
            {cols.map((c, i) => (
              <div key={i} className="hp-footer__col">
                <span className="hp-micro">{c.title}</span>
                {c.body}
              </div>
            ))}
          </div>
        )}
        <div className="hp-footer__legal hp-micro">
          <span>{h.s("hp_footer_copyright")}</span>
          <span style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>{list("hp_footer_legal").map(link)}</span>
        </div>
      </div>
    </footer>
  );
};

// ───────────────────────────────────────────── page background

export const Background: React.FC<{ h: Home }> = ({ h }) => {
  const style = h.s("hp_bg_style") || "aura";
  if (style === "none") return null;
  const aura = style === "aura" || style === "aura-grid";
  const pattern = style === "aura-grid" ? "grid" : style === "aura" ? "" : style;
  return (
    <div
      className="hp-bg"
      aria-hidden="true"
      data-animate={h.b("hp_bg_animate") ? "on" : "off"}
      style={{
        ["--bg-c1" as any]: h.s("hp_bg_color_1"),
        ["--bg-c2" as any]: h.s("hp_bg_color_2"),
        ["--bg-c3" as any]: h.s("hp_bg_color_3"),
        ["--bg-int" as any]: String(h.n("hp_bg_intensity", 14) / 100),
        ["--bg-blur" as any]: `${h.n("hp_bg_blur", 140)}px`,
        ["--bg-pat" as any]: String(h.n("hp_bg_pattern", 5) / 100),
      }}
    >
      {aura && (
        <>
          <span className="hp-bg__aura" />
          <span className="hp-bg__aura" />
          <span className="hp-bg__aura" />
        </>
      )}
      {pattern && <div className="hp-bg__pattern" data-p={pattern} />}
    </div>
  );
};

// ───────────────────────────────────────────── mobile sticky bar

export const MobileBar: React.FC<{ h: Home; go: Go; afterHero: boolean; formInView: boolean }> = ({ h, go, afterHero, formInView }) => {
  if (!h.b("hp_mobilebar_show")) return null;
  const wa = whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  const on = afterHero && !formInView;
  return (
    <div className={`hp-mbar ${on ? "is-on" : ""}`} aria-hidden={!on} {...(!on ? { inert: "" as any } : {})}>
      <a href="#contact" className="hp-btn hp-btn--primary" onClick={(e) => { e.preventDefault(); go("#contact"); }} tabIndex={on ? 0 : -1}>
        {h.s("hp_mobilebar_label")}
      </a>
      {h.b("hp_mobilebar_whatsapp") && wa && (
        <a className="hp-mbar__wa" href={wa} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" tabIndex={on ? 0 : -1} onClick={() => track("Contact", { method: "whatsapp", where: "mobile-bar" })}>
          <IconWhatsApp />
        </a>
      )}
    </div>
  );
};

// ───────────────────────────────────────────── consent banner

export const ConsentBanner: React.FC<{ h: Home; onChoice: (granted: boolean) => void }> = ({ h, onChoice }) => (
  <div className="hp-consent" role="dialog" aria-label="Cookie consent" aria-live="polite">
    <p>
      {h.s("hp_consent_text")}{" "}
      <a href="/privacy" style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>
        Privacy
      </a>
    </p>
    <div className="hp-consent__row">
      <button type="button" className="hp-btn hp-btn--ghost" onClick={() => onChoice(false)}>
        {h.s("hp_consent_decline")}
      </button>
      <button type="button" className="hp-btn hp-btn--primary" onClick={() => onChoice(true)}>
        {h.s("hp_consent_accept")}
      </button>
    </div>
  </div>
);

/** Small shared hook: is an element on screen? (used for the mobile bar). */
export { useInView };
