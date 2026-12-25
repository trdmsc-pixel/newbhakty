import { UpdateNotice } from "../components/UpdateNotice";
import { pageSeo, socialImage } from "./pageSeo";
import { offerAiTools } from "./webmcp";
import { services } from "./services";
import { studioPages } from "./studioPages";
import { scrollToY, startSmoothScroll } from "./smoothScroll";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./home.css";
import { useSiteData } from "../context/SiteDataContext";
import { useHome, type Home } from "./useHome";
import { HOME_DEFAULTS, PAGE_SECTIONS } from "./schema";
import { measureAction, applyConsent, captureAttribution, isPaidVisit, needsBanner, searchKeyword, setConsent, track, type ConsentMode } from "./tracking";
import { WorkSection, isPublic, fullVideoOf, categoriesOf } from "./parts/Work";
import { ExtraSection, type Extra } from "./parts/Extras";
import { ReelLightbox } from "./parts/Reel";
import { LeadForm } from "./parts/LeadForm";
import {
  About,
  ConsentBanner,
  ContactAside,
  Faq,
  Footer,
  Header,
  Hero,
  Lanes,
  MobileBar,
  Numbers,
  Process,
  Proof,
  Services,
  Testimonials,
  Ticker,
  Triptych,
  Background,
  faqItems,
  type HeroCopy,
} from "./parts/Sections";
import { useInView } from "./parts/Media";

export type Lane = "" | "brand" | "epic";

export const laneFromLocation = (): Lane => {
  if (typeof window === "undefined") return "";
  const p = window.location.pathname.replace(/\/+$/, "");
  if (p === "/brand-films") return "brand";
  if (p === "/epic-cinema") return "epic";
  const q = new URLSearchParams(window.location.search).get("lane");
  return q === "brand" || q === "epic" ? q : "";
};

const isThankYou = () => typeof window !== "undefined" && window.location.pathname.replace(/\/+$/, "") === "/thank-you";

/** Sticky A/B assignment for the hero headline. */
const heroVariantFor = (mode: string): "A" | "B" => {
  if (mode === "b") return "B";
  if (mode !== "split") return "A";
  try {
    const saved = localStorage.getItem("tcs_hero_ab");
    if (saved === "A" || saved === "B") return saved;
    const v = Math.random() < 0.5 ? "A" : "B";
    localStorage.setItem("tcs_hero_ab", v);
    return v;
  } catch {
    return "A";
  }
};

/** Self-hosted families are never requested from Google Fonts. */
const SELF_HOSTED = ["google sans", "neue haas grotesk display"];

/**
 * Loads one Google font per <link>. Asks for the useful weights first; if the
 * family doesn't have them, Google answers 400, so fall back to the plain family.
 */
function loadGoogleFont(name: string) {
  const fam = (name || "").trim();
  if (!fam || SELF_HOSTED.includes(fam.toLowerCase())) return;
  const id = `hp-font-${fam.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  if (document.getElementById(id)) return;
  const q = encodeURIComponent(fam).replace(/%20/g, "+");
  const l = document.createElement("link");
  l.id = id;
  l.rel = "stylesheet";
  l.href = `https://fonts.googleapis.com/css2?family=${q}:wght@400;500;700&display=swap`;
  l.onerror = () => {
    l.onerror = () => {
      l.onerror = null;
      l.href = `https://fonts.googleapis.com/css?family=${q}&display=swap`;
    };
    l.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`;
  };
  document.head.appendChild(l);
}


const setMeta = (selector: string, attr: string, value: string) => {
  const el = document.head.querySelector<HTMLMetaElement | HTMLLinkElement>(selector);
  if (el && value) el.setAttribute(attr, value);
};

const setJsonLd = (id: string, data: unknown | null) => {
  let el = document.getElementById(id) as HTMLScriptElement | null;
  if (!data) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("script");
    el.type = "application/ld+json";
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = JSON.stringify(data);
};

export default function HomePage({ navigate }: { navigate: (to: string) => void; key?: string }) {
  const h = useHome();
  const { portfolioWorks, navigationMenu, testimonials, siteSettings, brandLogos } = useSiteData();
  const service = useMemo(() => services.find(item => item.path === window.location.pathname.replace(/\/+$/, "")), []);
  const lane = useMemo(laneFromLocation, []);
  // Ad visitors (and the landing pages) get a focused page: no menu links, form right after the work.
  const adMode = useMemo(() => h.b("hp_ad_focus") && (!!lane || isPaidVisit()), [h, lane]);
  const keyword = useMemo(searchKeyword, []);
  const thanks = useMemo(isThankYou, []);
  // /about and /contact: one section of the homepage as a page of its own.
  const studioPage = useMemo(() => studioPages.find(item => item.path === window.location.pathname.replace(/\/+$/, "")), []);
  const [variant] = useState(() => heroVariantFor(h.s("hp_hero_ab")));
  const [reelOpen, setReelOpen] = useState(false);
  const [filterRequest, setFilterRequest] = useState<{ value: string; n: number } | null>(null);
  const [preset, setPreset] = useState<{ type: string; n: number } | null>(() => service && !isPaidVisit() ? { type: service.type, n: 0 } : (lane ? { type: h.s(`hp_v_${lane}_type`), n: 0 } : null));
  const [banner, setBanner] = useState(false);
  const [heroEndRef, pastHeroStart] = useInView<HTMLDivElement>({ once: false, rootMargin: "0px", threshold: 0 });
  const [afterHero, setAfterHero] = useState(false);
  const [contactRef, contactInView] = useInView<HTMLElement>({ once: false, rootMargin: "0px", threshold: 0.05 });

  // ── attribution, consent, tags
  useEffect(() => {
    captureAttribution();
  }, []);
  const mode = (h.s("hp_consent_mode") as ConsentMode) || "all";
  const tagIds = useMemo(() => ({ ga4: h.s("hp_ga4_id"), gads: h.s("hp_gads_id"), gadsLeadLabel: h.s("hp_gads_lead_label"), clarity: h.s("hp_clarity_id") }), [h]);
  useEffect(() => {
    applyConsent(mode, tagIds);
    setBanner(needsBanner(mode));
  }, [mode, tagIds]);
  const onConsent = (granted: boolean) => {
    setConsent(granted ? "granted" : "denied");
    setBanner(false);
    applyConsent(mode, tagIds);
  };

  // ── mobile bar shows once the visitor has scrolled past the hero
  useEffect(() => {
    const on = () => {
      const el = document.getElementById("top");
      if (!el) return;
      setAfterHero(el.getBoundingClientRect().bottom < 80);
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [pastHeroStart]);

  // ── fonts (main + per-area overrides)
  const FONT_AREAS = ["hero", "headings", "statement", "nav", "buttons", "cards", "form", "faq", "footer"];
  const fontNames = [h.s("hp_font_display"), h.s("hp_font_body"), h.s("hp_font_ui"), h.s("hp_font_ui_fallback"), ...FONT_AREAS.map((k) => h.s(`hp_font_${k}`)), h.s("hp_logo_mode") === "svg" ? "Montserrat" : ""];
  useEffect(() => {
    fontNames.forEach(loadGoogleFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontNames.join("|")]);
  const areaFonts = Object.fromEntries(
    FONT_AREAS.filter((k) => h.s(`hp_font_${k}`).trim()).map((k) => [`--f-${k}`, `"${h.s(`hp_font_${k}`).trim()}", system-ui, sans-serif`])
  );

  // ── Adobe Fonts (Neue Haas Grotesk Display) when a project ID is set
  const kit = h.s("hp_adobe_kit").trim();
  useEffect(() => {
    if (!/^[a-z0-9]{5,12}$/i.test(kit)) return;
    if (document.getElementById("hp-adobe-fonts")) return;
    const l = document.createElement("link");
    l.id = "hp-adobe-fonts";
    l.rel = "stylesheet";
    l.href = `https://use.typekit.net/${kit}.css`;
    document.head.appendChild(l);
  }, [kit]);

  // ── works that may appear publicly
  const works = useMemo(() => portfolioWorks.filter(isPublic), [portfolioWorks]);

  // ── hero copy (search keyword → lane variant → A/B → default)
  const kwHeadline = useMemo(() => {
    if (!keyword) return null;
    const rows = (h.items("hp_kw_headlines") as { match?: string; line1?: string; line2?: string }[]) || [];
    const hit = rows.find((r) => r.line1 && (r.match || "").split(",").map((m) => m.trim().toLowerCase()).filter(Boolean).some((m) => keyword.includes(m)));
    return hit ? { line1: hit.line1 || "", line2: hit.line2 || "" } : null;
  }, [h, keyword]);
  const heroCopyBase: HeroCopy = useMemo(() => {
    const base: HeroCopy = {
      line1: variant === "B" ? h.s("hp_hero_b_line1") : h.s("hp_hero_line1"),
      line2: variant === "B" ? h.s("hp_hero_b_line2") : h.s("hp_hero_line2"),
      statement: h.s("hp_statement"),
      media: h.s("hp_hero_media") === "image" ? "image" : "video",
      mp4: h.s("hp_hero_video_mp4"),
      webm: h.s("hp_hero_video_webm"),
      poster: h.s("hp_hero_poster"),
      mMp4: h.s("hp_hero_video_mobile_mp4"),
      mWebm: h.s("hp_hero_video_mobile_webm"),
      mPoster: h.s("hp_hero_poster_mobile"),
    };
    if (!lane) return base;
    const v = (k: string) => h.s(`hp_v_${lane}_${k}`);
    const laneVideo = v("video_mp4") || v("video_webm");
    return {
      line1: v("line1") || base.line1,
      line2: v("line1") ? v("line2") : base.line2,
      statement: v("statement") || base.statement,
      media: base.media,
      mp4: laneVideo ? v("video_mp4") : base.mp4,
      webm: laneVideo ? v("video_webm") : base.webm,
      poster: v("poster") || base.poster,
      // A lane with its own hero loop uses it on phones too, unless phone media is set.
      mMp4: laneVideo ? "" : base.mMp4,
      mWebm: laneVideo ? "" : base.mWebm,
      mPoster: v("poster") ? "" : base.mPoster,
    };
  }, [h, lane, variant]);
  const campaignCopy: HeroCopy = useMemo(() => (kwHeadline ? { ...heroCopyBase, ...kwHeadline } : heroCopyBase), [heroCopyBase, kwHeadline]);

  // Each service page opens on its own film, on phones too.
  const ownFilm = service?.video ? h.s(service.video) : "";
  const topOfPage = ownFilm && campaignCopy.media === "video" ? { ...campaignCopy, mp4: ownFilm, webm: "", mMp4: "", mWebm: "" } : campaignCopy;

  const heroCopy = service && !kwHeadline && !isPaidVisit()
    ? { ...topOfPage, line1: service.heading, line2: "", statement: service.statement }
    : topOfPage;

  // ── SEO: title, description, canonical, structured data
  useEffect(() => {
    const path = thanks ? "/thank-you" : studioPage?.path || service?.path || (lane==="brand"?"/brand-films":lane==="epic"?"/epic-cinema":"/");
    const page = Object.values(pageSeo).find(p=>p.path===path) || pageSeo.home;
    const title = h.s(page.title);
    const desc = h.s(page.description);
    const image = socialImage(h.s(page.image));
    setMeta('meta[property="og:image"]',"content",image);
    setMeta('meta[name="twitter:image"]',"content",image);
    let robots=document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const old=robots?.content;
    if(!robots){ robots=document.createElement("meta"); robots.name="robots"; document.head.appendChild(robots); }
    robots.content=thanks?"noindex, nofollow":h.b(page.index)?"index, follow":"noindex, follow";
    if (title) document.title = title;
    setMeta('meta[name="description"]', "content", desc);
    setMeta('meta[property="og:title"]', "content", title);
    setMeta('meta[property="og:description"]', "content", desc);
    setMeta('meta[name="twitter:title"]', "content", title);
    setMeta('meta[name="twitter:description"]', "content", desc);
    const canonical="https://www.thechantingstudio.in"+path;
    setMeta('link[rel="canonical"]',"href",canonical);
    setMeta('meta[property="og:url"]',"content",canonical);
    setMeta('meta[name="twitter:url"]',"content",canonical);
    return ()=>{if(old===undefined)robots.remove();else robots.content=old;};
  }, [h, lane, thanks, service, studioPage]);

  useEffect(() => {
    const faq = [...(service?.faq || []), ...faqItems(h)];
    setJsonLd(
      "hp-ld-faq",
      faq.length && h.b("hp_show_faq") && !studioPage
        ? { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) }
        : null
    );
    const abs = (u: string) => (u.startsWith("http") ? u : `https://www.thechantingstudio.in${u.startsWith("/") ? "" : "/"}${u}`);
    const videos = works
      .filter((w) => fullVideoOf(w) && w.imageUrl)
      .map((w) => ({
        "@type": "VideoObject",
        name: w.title,
        description: w.summary || w.description || `${w.title}${w.client ? ` — ${w.client}` : ""}`,
        thumbnailUrl: abs(w.imageUrl || ""),
        contentUrl: abs(fullVideoOf(w)),
        uploadDate: `${(w.year || "2026").slice(0, 4)}-01-01`,
        genre: categoriesOf(w)[0] || undefined,
      }));
    const reel = h.s("hp_reel_mp4");
    if (reel && (h.s("hp_reel_poster") || h.s("hp_hero_poster"))) {
      videos.unshift({
        "@type": "VideoObject",
        name: "The Chanting Studio — Showreel",
        description: h.s("hp_seo_description"),
        thumbnailUrl: abs(h.s("hp_reel_poster") || h.s("hp_hero_poster")),
        contentUrl: abs(reel),
        uploadDate: "2026-01-01",
        genre: undefined,
        ...(h.s("hp_reel_duration") ? { duration: h.s("hp_reel_duration") } : {}),
      } as any);
    }
    setJsonLd("hp-ld-videos", videos.length && !studioPage ? { "@context": "https://schema.org", "@graph": videos } : null);
    return () => {
      setJsonLd("hp-ld-faq", null);
      setJsonLd("hp-ld-videos", null);
    };
  }, [h, works, studioPage, service]);

  // Smooth inertial scrolling (follows the screen refresh rate, 120 fps on 120 Hz displays).
  useEffect(() => startSmoothScroll(), []);

  // ── navigation helpers
  const go = useCallback(
    (target: string, initial=false) => {
      if(!initial && target==="#contact") measureAction("website_cta");
      if (!target) return;
      if (target === "#top") {
        if (studioPage) return navigate("/");
        scrollToY(0);
        if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
        return;
      }
      if (target.startsWith("#")) {
        const el = document.getElementById(target.slice(1));
        if (el) {
          const y = el.getBoundingClientRect().top + window.scrollY - 72;
          scrollToY(y);
          window.history.replaceState(null, "", window.location.pathname + window.location.search + target);
        } else if (thanks || studioPage) {
          navigate(`/${target}`);
        }
        return;
      }
      if (/^https?:\/\//i.test(target)) {
        window.open(target, "_blank", "noopener,noreferrer");
        return;
      }
      navigate(target);
    },
    [navigate, thanks, studioPage]
  );

  const openReel = () => {
    setReelOpen(true);
    track("ViewContent", { content_name: "Showreel", content_type: "reel", hero_variant: variant, lane });
  };
  const requestFilter = (value: string) => {
    setFilterRequest({ value, n: Date.now() });
    go("#work");
  };
  const briefLike = (type: string) => {
    setPreset({ type, n: Date.now() });
    requestAnimationFrame(() => go("#contact"));
  };
  const openBrief = useRef(briefLike);
  openBrief.current = briefLike;
  useEffect(() => offerAiTools((type) => openBrief.current(type)), []);
  const onLeadSuccess = () => {
    // A real URL for ad-platform conversion rules, without leaving the page.
    try {
      window.history.pushState({ hp: "thanks" }, "", "/thank-you");
      const w = window as any;
      w.fbq?.("track", "PageView");
      w.gtag?.("event", "page_view", { page_path: "/thank-you", page_title: h.s("hp_thankyou_title") });
      document.title = h.s("hp_thankyou_title");
    } catch {
      /* ignore */
    }
  };

  // ── initial hash (e.g. /#contact from an ad)
  useEffect(() => {
    if (window.location.hash && window.location.hash.length > 1) {
      const t = setTimeout(() => go(window.location.hash,true), 400);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── theme variables
  const stops = h
    .s("hp_spectrum")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const theme = {
    ["--surface" as any]: h.s("hp_color_surface"),
    ["--surface-low" as any]: h.s("hp_color_surface_low"),
    ["--card" as any]: h.s("hp_color_card"),
    ["--elev" as any]: h.s("hp_color_elevated"),
    ["--text" as any]: h.s("hp_color_text"),
    ["--muted" as any]: h.s("hp_color_muted"),
    ["--line" as any]: h.s("hp_color_outline"),
    ["--accent" as any]: h.s("hp_color_accent"),
    ["--spectrum" as any]: stops.length > 1 ? `linear-gradient(90deg, ${stops.join(", ")})` : undefined,
    ["--r-frame" as any]: `${h.n("hp_radius_frame", 16)}px`,
    ["--r-card" as any]: `${h.n("hp_radius_card", 12)}px`,
    ["--maxw" as any]: `${h.n("hp_page_width", 1680)}px`,
    ["--scale" as any]: String(h.n("hp_display_scale", 100) / 100),
    ...(areaFonts as any),
    ["--hero-size" as any]: String(h.n("hp_hero_title_size", 100) / 100),
    ["--eyebrow-size" as any]: String(h.n("hp_hero_eyebrow_size", 100) / 100),
    ["--statement-size" as any]: String(h.n("hp_statement_size", 100) / 100),
    ["--f-display" as any]: `"${h.s("hp_font_display")}", "Space Grotesk", system-ui, sans-serif`,
    ["--f-body" as any]: `"${h.s("hp_font_body")}", "Google Sans", "Plus Jakarta Sans", system-ui, sans-serif`,
    ["--f-ui" as any]: `"${h.s("hp_font_ui")}", "neue-haas-grotesk-display", "Google Sans", "${h.s("hp_font_ui_fallback")}", system-ui, sans-serif`,
    ["--ui-track" as any]: `${h.n("hp_ui_tracking", 8) / 100}em`,
    ["--glow" as any]: String(h.n("hp_btn_glow_strength", 60) / 100),
    ["--bg-c1" as any]: h.s("hp_bg_color_1"),
    ["--bg-c2" as any]: h.s("hp_bg_color_2"),
    ["--bg-c3" as any]: h.s("hp_bg_color_3"),
  } as React.CSSProperties;

  const show = (id: string) => h.b(`hp_show_${id}`);
  const fallbackReel = h.s("hp_hero_video_mp4") || h.s("hp_hero_video_webm");
  const order = (() => {
    const saved = h.list("hp_section_order").filter((id) => PAGE_SECTIONS.some((s) => s.id === id));
    const missing = PAGE_SECTIONS.map((s) => s.id).filter((id) => !saved.includes(id));
    const all = [...saved, ...missing];
    if (!adMode) return all;
    // Ad visitors: the brief form straight after the work (or after services if work is off).
    const rest = all.filter((id) => id !== "contact");
    const anchor = show("work") && rest.includes("work") ? "work" : "services";
    const at = rest.indexOf(anchor);
    return at < 0 ? all : [...rest.slice(0, at + 1), "contact", ...rest.slice(at + 1)];
  })();

  const extras = (h.items("hp_extra_sections") as Extra[]).filter((x) => x && x.type);
  const extrasAfter = (id: string) =>
    extras
      .map((x, i) => ({ x, i }))
      .filter(({ x }) => (x.after || "work") === id)
      .map(({ x, i }) => <ExtraSection key={`x${i}`} h={h} x={x} i={i} works={works} onBrief={briefLike} onReel={openReel} />);

  const contact = (
    <section key="contact" id="contact" ref={contactRef} className="hp-section" aria-labelledby="hp-contact-title">
      <div className="hp-wrap hp-contact" style={h.b("hp_form_show_aside") ? undefined : { gridTemplateColumns: "minmax(0, 1fr)", maxWidth: 980 }}>
        {h.b("hp_form_show_aside") ? <ContactAside h={h} heading={studioPage ? "h1" : "h2"} /> : <span id="hp-contact-title" hidden>{h.s("hp_form_title")}</span>}
        <LeadForm h={h} preset={preset} heroVariant={variant} lane={lane} onWatchReel={openReel} onSuccess={onLeadSuccess} />
      </div>
    </section>
  );

  const sections: Record<string, React.ReactNode> = {
    proof: <Proof key="proof" h={h} logos={brandLogos} />,
    triptych: <Triptych key="triptych" h={h} />,
    ticker: <Ticker key="ticker" h={h} />,
    work: (
      <WorkSection
        key="work"
        h={h}
        works={works}
        firstFilter={service ? service.filter : lane ? h.s(`hp_v_${lane}_filter`) || "all" : "all"}
        filterRequest={filterRequest}
        onBrief={briefLike}
      />
    ),
    services: <Services key="services" h={h} />,
    lanes: <Lanes key="lanes" h={h} onFilter={requestFilter} />,
    process: <Process key="process" h={h} go={go} />,
    numbers: <Numbers key="numbers" h={h} />,
    testimonials: <Testimonials key="testimonials" h={h} list={testimonials} />,
    about: <About key="about" h={h} heading={studioPage ? "h1" : "h2"} />,
    contact,
    faq: <Faq key="faq" h={h} first={service?.faq} />,
  };

  return (
    <div className="hp" style={theme} data-accent={h.s("hp_accent_mode") === "solid" ? "solid" : "spectral"} data-motion={h.b("hp_motion") ? "on" : "off"} data-mbar={h.b("hp_mobilebar_show") ? "on" : "off"} data-glow={h.b("hp_btn_glow") ? "on" : "off"}>
      <UpdateNotice />
      <Background h={h} />
      {h.b("hp_grain") && <div className="hp-grain" aria-hidden="true" />}
      <Header h={h} nav={adMode ? [] : navigationMenu} go={go} minimal={adMode} />

      <main id="main">
        {thanks ? (
          <section className="hp-thanks">
            <div className="hp-wrap" style={{ maxWidth: 980 }}>
              <p className="hp-micro hp-eyebrow">{h.s("hp_form_eyebrow")}</p>
              <h1 className="hp-display" style={{ fontSize: "calc(clamp(40px, 7vw, 120px) * var(--scale))" }}>
                {h.s("hp_success_title")}
              </h1>
              <p className="hp-statement" style={{ marginTop: 28, maxWidth: "36ch" }}>
                {h.s("hp_success_text")}
                {h.s("hp_reply_promise") ? ` ${h.s("hp_reply_promise")}` : ""}
              </p>
              <div className="hp-hero__ctas" style={{ marginTop: 36, justifyContent: "flex-start" }}>
                <button type="button" className="hp-btn hp-btn--primary" onClick={openReel}>
                  {h.s("hp_success_reel").replace(/\s*→\s*$/, "")}
                </button>
                <a className="hp-btn hp-btn--ghost" href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }}>
                  {h.s("hp_cta_secondary_label")}
                </a>
              </div>
            </div>
          </section>
        ) : studioPage ? (
          <div className="hp-page">{sections[studioPage.id]}</div>
        ) : (
          <>
            <Hero h={h} copy={heroCopy} go={go} onReel={openReel} heroEndRef={heroEndRef} />
            {service && (
              <section className="hp-wrap hp-service-brief">
                <div>
                  <h2>{service.topic}</h2>
                  <p>{service.example}</p>
                </div>
                <div>
                  <h2>What to send for a quote</h2>
                  <p>{service.brief}</p>
                  {show("contact") ? (
                    <button className="hp-btn hp-btn--primary" onClick={() => go("#contact")}>Request a quote</button>
                  ) : <a href="mailto:studio@thechantingstudio.in">Email your brief</a>}
                </div>
              </section>
            )}
            {extrasAfter("hero")}
            {order.filter(show).map((id) => (
              <React.Fragment key={id}>
                {sections[id]}
                {extrasAfter(id)}
              </React.Fragment>
            ))}
            <nav className="hp-wrap hp-service-links" aria-label="Film production services">
              {service && <a href="/">Studio home</a>}
              {services.filter(item => item !== service).map(item => (
                <a key={item.path} href={item.path}>{item.label}</a>
              ))}
            </nav>
          </>
        )}
      </main>

      <Footer h={h} go={go} />
      {!thanks && !studioPage && <MobileBar h={h} go={go} afterHero={afterHero && !banner} formInView={contactInView} />}
      {banner && <ConsentBanner h={h} onChoice={onConsent} />}
      {reelOpen && (
        <ReelLightbox h={h} logoUrl={h.s("hp_logo_mode") === "image" ? siteSettings.navbar_logo_url || "" : ""} fallbackUrl={fallbackReel} onClose={() => setReelOpen(false)} />
      )}
    </div>
  );
}

export { HOME_DEFAULTS };
