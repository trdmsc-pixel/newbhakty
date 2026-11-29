import React, { useEffect, useState } from "react";
import type { Home } from "../useHome";
import { mediaUrl, whatsappLink } from "../useHome";
import type { NavigationMenuItem, Testimonial } from "../../context/SiteDataContext";
import { track } from "../tracking";
import { AutoVideo, IconArrow, IconClose, IconMenu, IconPause, IconPlay, IconWhatsApp, LogoMark, Reveal, isConstrained, prefersReducedMotion, useInView } from "./Media";

export type Go = (target: string) => void;

// ───────────────────────────────────────────── logo

export const Logo: React.FC<{ h: Home }> = ({ h }) => {
  const url = h.site("navbar_logo_url");
  if (h.s("hp_logo_mode") === "image" && url) {
    return <img src={mediaUrl(url)} alt="The Chanting Studio" decoding="async" />;
  }
  return <LogoMark text={h.s("hp_logo_text")} />;
};

// ───────────────────────────────────────────── header

/** Old menu anchors from the previous site keep working. */
const ANCHOR_ALIAS: Record<string, string> = { "#studio": "#services", "#reel": "#top" };

export const Header: React.FC<{ h: Home; nav: NavigationMenuItem[]; go: Go }> = ({ h, nav, go }) => {
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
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
  const portal = h.b("hp_nav_portal_show") ? { label: h.s("hp_nav_portal_label"), target: h.s("hp_nav_portal_url") } : null;
  const all = [...links, ...(portal ? [portal] : [])];
  const click = (t: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    setOpen(false);
    go(t);
  };
  const style = { ["--logo-h" as any]: `${h.n("hp_logo_height", 30)}px`, ["--logo-h-m" as any]: `${h.n("hp_logo_height_mobile", 24)}px` };

  return (
    <header className={`hp-header ${solid ? "is-solid" : ""}`} style={style}>
      <div className="hp-wrap hp-header__bar">
        <a href="/" className="hp-header__logo" onClick={click("#top")} aria-label="The Chanting Studio">
          <Logo h={h} />
        </a>
        <div className="hp-header__right">
          <nav className="hp-nav hp-micro" aria-label="Main">
            {all.map((l) => (
              <a key={l.label + l.target} href={l.target} onClick={click(l.target)}>
                {l.label}
              </a>
            ))}
          </nav>
          <a href={h.s("hp_nav_cta_target")} onClick={click(h.s("hp_nav_cta_target"))} className="hp-btn hp-btn--primary hp-btn--sm">
            {h.s("hp_nav_cta_label")}
          </a>
          <button type="button" className="hp-icon-btn hp-header__menu" aria-label={h.s("hp_nav_menu_label") || "Menu"} aria-expanded={open} onClick={() => setOpen(true)}>
            <IconMenu />
          </button>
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
}

export const Hero: React.FC<{ h: Home; copy: HeroCopy; go: Go; onReel: () => void; heroEndRef: React.Ref<HTMLDivElement> }> = ({ h, copy, go, onReel, heroEndRef }) => {
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [paused, setPaused] = useState(false);
  const motionOk = !prefersReducedMotion() && !isConstrained();
  // Poster is the LCP element; the loop only starts loading after first paint.
  useEffect(() => {
    const start = () => setReady(true);
    if (document.readyState === "complete") {
      const t = setTimeout(start, 250);
      return () => clearTimeout(t);
    }
    window.addEventListener("load", start, { once: true });
    const t = setTimeout(start, 3500);
    return () => {
      window.removeEventListener("load", start);
      clearTimeout(t);
    };
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setLoaded(true), 60);
    return () => clearTimeout(t);
  }, []);

  const ratio = h.s("hp_hero_ratio_desktop");
  const frameStyle = {
    ["--hero-ratio" as any]: ratio === "screen" ? "auto" : ratio,
    ["--hero-ratio-m" as any]: h.s("hp_hero_ratio_mobile"),
    ["--hero-shade" as any]: String(h.n("hp_hero_overlay", 42) / 100),
  };
  const hasVideo = !!(copy.mp4 || copy.webm);
  const align = h.s("hp_statement_align");

  return (
    <section className="hp-hero" id="top" aria-label="Introduction">
      <div className="hp-wrap">
        <div className={`hp-frame ${loaded ? "is-loaded" : ""}`} data-ratio={ratio} style={frameStyle}>
          <div className="hp-frame__media">
            {copy.poster && <img src={mediaUrl(copy.poster)} alt="" fetchPriority="high" decoding="async" />}
            {ready && hasVideo && (
              <AutoVideo sources={[copy.webm, copy.mp4]} poster={copy.poster} label="Showreel loop" lazy={false} paused={paused} />
            )}
          </div>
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
              {hasVideo && motionOk && (
                <button type="button" className="hp-frame__pause" aria-label={paused ? "Play background video" : "Pause background video"} onClick={() => setPaused((p) => !p)}>
                  {paused ? <IconPlay /> : <IconPause />}
                </button>
              )}
            </div>
            <div className="hp-frame__center">
              {h.s("hp_hero_eyebrow") && <p className="hp-micro" style={{ margin: 0 }}>{h.s("hp_hero_eyebrow")}</p>}
              <h1 className="hp-display">
                {copy.line1}
                {copy.line2 && (
                  <>
                    <br />
                    {copy.line2}
                  </>
                )}
              </h1>
            </div>
            <div className="hp-frame__bottom">
              <button type="button" className="hp-frame__reel hp-micro" onClick={onReel}>
                <span className="hp-frame__reel-icon" aria-hidden="true">
                  <IconPlay s={12} />
                </span>
                {h.s("hp_hero_reel_label")}
              </button>
              <span className="hp-micro" style={{ textAlign: "right" }}>
                {h.s("hp_hero_location")}
              </span>
            </div>
          </div>
        </div>
        {h.b("hp_hero_hairline") && <div className="hp-hairline" aria-hidden="true" />}

        <div className="hp-hero__below" data-align={align} ref={heroEndRef}>
          <Reveal>
            <p className="hp-statement hp-hero__statement">{copy.statement}</p>
            {h.s("hp_turnaround_note") && <p className="hp-hero__note hp-micro">{h.s("hp_turnaround_note")}</p>}
          </Reveal>
          <Reveal className="hp-hero__ctas" delay={120}>
            <a href={h.s("hp_cta_primary_target")} className="hp-btn hp-btn--primary" onClick={(e) => { e.preventDefault(); go(h.s("hp_cta_primary_target")); }}>
              {h.s("hp_cta_primary_label")}
            </a>
            <a href={h.s("hp_cta_secondary_target")} className="hp-btn hp-btn--ghost" onClick={(e) => { e.preventDefault(); go(h.s("hp_cta_secondary_target")); }}>
              {h.s("hp_cta_secondary_label")}
            </a>
          </Reveal>
        </div>
      </div>
    </section>
  );
};

// ───────────────────────────────────────────── marquee

const Marquee: React.FC<{ items: string[]; speed: number; label: string; dotClass?: string }> = ({ items, speed, label, dotClass = "" }) => {
  if (!items.length) return null;
  const group = (hidden: boolean) => (
    <div className="hp-marquee__group" aria-hidden={hidden || undefined}>
      {items.map((it, i) => (
        <span key={i} className="hp-marquee__item">
          {it}
          <span className={`hp-dot ${dotClass}`} aria-hidden="true" />
        </span>
      ))}
    </div>
  );
  // Each group is repeated until it comfortably exceeds wide screens.
  const reps = Math.max(1, Math.ceil(10 / items.length));
  const many = Array.from({ length: reps }, (_, i) => <React.Fragment key={i}>{group(i > 0)}</React.Fragment>);
  return (
    <div className="hp-marquee" role="marquee" aria-label={label}>
      <div className="hp-marquee__track" style={{ ["--speed" as any]: `${speed}s` }}>
        {many}
        {Array.from({ length: reps }, (_, i) => <React.Fragment key={`b${i}`}>{group(true)}</React.Fragment>)}
      </div>
    </div>
  );
};

export const Proof: React.FC<{ h: Home }> = ({ h }) => {
  const clients = h.list("hp_proof_clients");
  const legacy = h.list("hp_legacy_brands");
  const speed = h.n("hp_proof_speed", 48);
  if (!clients.length && !(h.b("hp_legacy_show") && legacy.length)) return null;
  return (
    <section className="hp-proof" aria-label="Clients">
      <div className="hp-wrap">
        {clients.length > 0 && (
          <div className="hp-proof__row">
            <p className="hp-proof__lead hp-micro" style={{ margin: 0 }}>
              {h.s("hp_proof_label")} <strong>{h.s("hp_proof_locations")}</strong>
            </p>
            <div className="hp-micro">
              <Marquee items={clients} speed={speed} label={`Clients: ${clients.join(", ")}`} />
            </div>
          </div>
        )}
        {h.b("hp_legacy_show") && legacy.length > 0 && (
          <div className="hp-proof__row">
            <p className="hp-proof__lead hp-micro" style={{ margin: 0 }}>
              {h.s("hp_legacy_label")}
            </p>
            <div className="hp-micro hp-muted">
              <Marquee items={legacy} speed={speed * 1.15} label={`Brands: ${legacy.join(", ")}`} />
            </div>
          </div>
        )}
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
              {q.video_url && <video src={mediaUrl(q.video_url)} controls playsInline preload="metadata" aria-label={`Video testimonial from ${q.client_name}`} />}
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

export const About: React.FC<{ h: Home }> = ({ h }) => {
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
        <Reveal className="hp-portrait">
          {photo ? <img src={mediaUrl(photo)} alt={name ? `${name}, ${h.s("hp_founder_role")}` : ""} loading="lazy" decoding="async" /> : <div className="hp-portrait__mono" aria-hidden="true">{initials}</div>}
          {(name || h.s("hp_founder_role")) && (
            <div className="hp-portrait__cap">
              {name && <div style={{ fontWeight: 600 }}>{name}</div>}
              {h.s("hp_founder_role") && <div className="hp-micro hp-muted" style={{ marginTop: 4 }}>{h.s("hp_founder_role")}</div>}
            </div>
          )}
        </Reveal>
        <Reveal delay={100}>
          {h.s("hp_about_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_about_eyebrow")}</p>}
          <h2 id="hp-about-title" className="hp-h2" style={{ marginBottom: "clamp(20px, 2.4vw, 36px)" }}>
            {h.s("hp_about_title")}
          </h2>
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

export const ContactAside: React.FC<{ h: Home }> = ({ h }) => {
  const email = h.site("contact_email", "studio@thechantingstudio.in");
  const wa = whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  return (
    <Reveal className="hp-contact__aside">
      <div>
        {h.s("hp_form_eyebrow") && <p className="hp-micro hp-eyebrow">{h.s("hp_form_eyebrow")}</p>}
        <h2 id="hp-contact-title" className="hp-h2">{h.s("hp_form_title")}</h2>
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

export const Footer: React.FC<{ h: Home; go: Go; nav: NavigationMenuItem[] }> = ({ h, go, nav }) => {
  const email = h.site("contact_email", "studio@thechantingstudio.in");
  const wa = whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  const socials = [
    { label: h.s("hp_footer_instagram_label") || "Instagram", url: h.site("instagram_url") },
    { label: "LinkedIn", url: h.site("linkedin_url") },
    { label: "YouTube", url: h.site("youtube_url") },
    { label: "Vimeo", url: h.site("vimeo_url") },
    { label: "Behance", url: h.site("behance_url") },
  ].filter((s) => s.url);
  const footerLogo = h.site("footer_logo_url") || h.site("navbar_logo_url");
  const link = (t: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    go(t);
  };
  const links = nav
    .filter((n) => n.is_visible !== false && n.label?.trim() && n.target_url?.trim())
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    .map((n) => ({ label: n.label.trim(), target: ANCHOR_ALIAS[n.target_url.trim()] || n.target_url.trim() }));

  return (
    <footer className="hp-footer">
      <div className="hp-wrap">
        <div className="hp-footer__cta">
          <h2 className="hp-h2">{h.s("hp_footer_line")}</h2>
          {h.s("hp_footer_cta") && (
            <a href="#contact" onClick={link("#contact")} className="hp-btn hp-btn--primary">
              {h.s("hp_footer_cta")}
            </a>
          )}
        </div>
        <div className="hp-footer__mark" aria-hidden="true">
          {h.s("hp_logo_mode") === "image" && footerLogo ? (
            <img src={mediaUrl(footerLogo)} alt="" loading="lazy" decoding="async" />
          ) : (
            <LogoMark text={h.s("hp_logo_text")} />
          )}
        </div>
        <div className="hp-footer__grid">
          <div className="hp-footer__col">
            <span className="hp-micro">Contact</span>
            <a href={`mailto:${email}`}>{email}</a>
            {wa && (
              <a href={wa} target="_blank" rel="noopener noreferrer">
                WhatsApp ↗
              </a>
            )}
          </div>
          <div className="hp-footer__col">
            <span className="hp-micro">Explore</span>
            {links.map((l) => (
              <a key={l.label} href={l.target} onClick={link(l.target)}>
                {l.label}
              </a>
            ))}
          </div>
          <div className="hp-footer__col">
            <span className="hp-micro">Follow</span>
            {socials.map((s) => (
              <a key={s.label} href={s.url} target="_blank" rel="noopener noreferrer">
                {s.label} ↗
              </a>
            ))}
          </div>
          <div className="hp-footer__col">
            <span className="hp-micro">Studio</span>
            <a href="/portal" onClick={link("/portal")}>
              {h.s("hp_footer_portal_label")}
            </a>
            {h.b("hp_footer_show_admin") && (
              <a href="/admin" onClick={link("/admin")} rel="nofollow">
                {h.s("hp_footer_admin_label")}
              </a>
            )}
          </div>
        </div>
        <div className="hp-footer__legal hp-micro">
          <span>{h.s("hp_footer_copyright")}</span>
          <span style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            <a href="/privacy" onClick={link("/privacy")}>Privacy</a>
            <a href="/terms" onClick={link("/terms")}>Terms</a>
            <a href="/refunds" onClick={link("/refunds")}>Refunds</a>
          </span>
        </div>
      </div>
    </footer>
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
