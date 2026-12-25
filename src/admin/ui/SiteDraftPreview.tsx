import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, FlaskConical, Monitor, Smartphone } from "lucide-react";
import { Tabs } from "./Tabs";
import { SafeArea } from "./SafeArea";
import type { BrandLogo, NavigationMenuItem } from "../../context/SiteDataContext";
import { readHome, type Home } from "../../home/useHome";
import { About, Background, Faq, Footer, Header, Hero, Lanes, Numbers, Process, Proof, Services, Ticker, Triptych, type HeroCopy } from "../../home/parts/Sections";
import { LeadForm } from "../../home/parts/LeadForm";
import siteCss from "../../home/home.css?raw";
import "./siteDraftPreview.css";

type Target = "page" | "hero" | "menu" | "faq" | "form" | "brands";
type Props = { settings: Record<string, string>; target: Target; section?: string; navigation?: NavigationMenuItem[]; brandLogos?: BrandLogo[]; initialOpen?: boolean; title?: string; /** Clicking a part of the page opens its setting. */ onPick?: (el: Element) => void };
const noop = () => {};
const FRAME_DOC = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="form-action 'none'"><title>Draft preview</title><body></body></html>`;
const previewCss = ".hp[data-pick] :is(h1,h2,h3,p,li,a,button,span,img,video,.hp-frame__media,.hp-card__media):hover{outline:2px solid #8ab4ff;outline-offset:3px;border-radius:4px;cursor:pointer}html,body{margin:0;min-height:100%;overflow-x:hidden} .hp{min-height:100vh}.hp .hp-header.is-hidden{transform:none}.hp .hp-reveal{opacity:1;transform:none} .hp .hp-wrap{box-sizing:border-box}.hp-admin-test{margin:0 auto;padding:26px 18px 40px;max-width:740px}.hp-admin-test h2{margin-bottom:18px}.hp-admin-test p{margin-bottom:18px}";

function theme(h: Home): React.CSSProperties {
  const stop = h.s("hp_spectrum").split(",").map((s) => s.trim()).filter(Boolean);
  const font = (k: string, fallback: string) => h.s(k) ? `"${h.s(k).replace(/["\\]/g, "")}", ${fallback}` : fallback;
  const area = Object.fromEntries(Object.entries({ hero: "hero", headings: "headings", statement: "statement", nav: "nav", buttons: "buttons", cards: "cards", form: "form", faq: "faq", footer: "footer" }).map(([css, key]) => [`--f-${css}`, h.s(`hp_font_${key}`) ? font(`hp_font_${key}`, "inherit") : undefined]));
  return {
    "--surface": h.s("hp_color_surface"), "--surface-low": h.s("hp_color_surface_low"), "--card": h.s("hp_color_card"),
    "--elev": h.s("hp_color_elevated"), "--text": h.s("hp_color_text"), "--muted": h.s("hp_color_muted"),
    "--line": h.s("hp_color_outline"), "--accent": h.s("hp_color_accent"), "--spectrum": stop.length > 1 ? `linear-gradient(90deg,${stop.join(",")})` : undefined,
    "--r-frame": `${h.n("hp_radius_frame", 16)}px`, "--r-card": `${h.n("hp_radius_card", 12)}px`, "--maxw": `${h.n("hp_page_width", 1680)}px`,
    "--f-display": font("hp_font_display", "system-ui,sans-serif"), "--f-body": font("hp_font_body", "system-ui,sans-serif"), "--f-ui": font("hp_font_ui", "system-ui,sans-serif"),
    "--scale": h.n("hp_display_scale", 100) / 100, "--hero-size": h.n("hp_hero_title_size", 100) / 100,
    "--eyebrow-size": h.n("hp_hero_eyebrow_size", 100) / 100, "--statement-size": h.n("hp_statement_size", 100) / 100,
    "--ui-track": `${h.n("hp_ui_tracking", 8) / 100}em`, "--glow": h.n("hp_btn_glow_strength", 60) / 100,
    ...area,
  } as React.CSSProperties;
}

export const SiteDraftPreview: React.FC<Props> = ({ settings, navigation = [], brandLogos = [], target, section = "hero", initialOpen = false, title = "Preview draft", onPick }) => {
  const [open, setOpen] = useState(initialOpen);
  const [phone, setPhone] = useState(false);
  const [doc, setDoc] = useState<HTMLDocument | null>(null);
  const [scale, setScale] = useState(1);
  const [room, setRoom] = useState(0);
  const [testRun, setTestRun] = useState(0);
  const [success, setSuccess] = useState(false);
  const stage = useRef<HTMLDivElement | null>(null);
  const h = useMemo(() => readHome(settings), [settings]);
  const width = phone ? 390 : 1080;
  const base = target === "menu" ? (phone ? 600 : 132) : target === "form" ? 740 : target === "brands" ? 250 : 620;
  // On a wide screen the preview uses all the height there is.
  const height = target === "page" && room > 200 ? Math.max(base * .7, Math.min(phone ? 844 : 880, Math.round(room / scale))) : base;
  const previewId = React.useId();

  useEffect(() => {
    if (!open || !stage.current) return;
    const node = stage.current;
    const fit = () => { setScale(Math.min(1, node.clientWidth / width)); setRoom(window.innerWidth >= 1160 ? window.innerHeight - node.getBoundingClientRect().top - 24 : 0); };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    window.addEventListener("resize", fit);
    return () => { observer.disconnect(); window.removeEventListener("resize", fit); };
  }, [open, width]);

  const variant = h.s("hp_hero_ab") === "b";
  const copy: HeroCopy = {
    line1: h.s(variant ? "hp_hero_b_line1" : "hp_hero_line1"),
    line2: h.s(variant ? "hp_hero_b_line2" : "hp_hero_line2"),
    statement: h.s("hp_statement"), media: h.s("hp_hero_media") === "image" ? "image" : "video",
    mp4: phone ? h.s("hp_hero_video_mobile_mp4") || h.s("hp_hero_video_mp4") : h.s("hp_hero_video_mp4"),
    webm: phone && (h.s("hp_hero_video_mobile_mp4") || h.s("hp_hero_video_mobile_webm")) ? h.s("hp_hero_video_mobile_webm") : h.s("hp_hero_video_webm"),
    poster: phone ? h.s("hp_hero_poster_mobile") || h.s("hp_hero_poster") : h.s("hp_hero_poster"),
  };
  const views: Record<string, React.ReactNode> = {
    about: <About h={h} />, footer: <Footer h={h} go={noop} />, lanes: <Lanes h={h} onFilter={noop} />,
    numbers: <Numbers h={h} />, process: <Process h={h} go={noop} />, proof: <Proof h={h} logos={brandLogos} />,
    services: <Services h={h} />, ticker: <Ticker h={h} />, triptych: <Triptych h={h} />,
    header: <Header h={h} nav={navigation} go={noop} />,
  };
  const currentPreview = views[section] || <>
    <Header h={h} nav={navigation} go={noop} />
    <Hero h={h} copy={copy} go={noop} onReel={noop} heroEndRef={null} />
  </>;
  const mobile = { maxWidth: "100%", height: height * scale, minHeight: target === "menu" && !phone ? 60 : undefined };
  const toggle = () => {
    if (open) setDoc(null);
    setOpen((v) => !v);
  };
  return (
    <section className="admin-draft-preview" aria-label={title}>
      <div className="admin-draft-preview-head">
        <button type="button" aria-expanded={open} aria-controls={previewId} className="admin-draft-preview-toggle" onClick={toggle}>
          {target === "form" ? <FlaskConical size={16} aria-hidden /> : <Eye size={16} aria-hidden />} {title}
        </button>
        {open && <Tabs label="Preview size" value={phone ? "phone" : "desktop"} onChange={(v) => setPhone(v === "phone")} options={[{ id: "desktop", label: "Desktop", icon: <Monitor size={14} aria-hidden /> }, { id: "phone", label: "Phone", icon: <Smartphone size={14} aria-hidden /> }]} />}
      </div>
      {open && <div id={previewId}>
        <p className="admin-draft-preview-note">{target === "form" ? "Test the actual form, including required fields and the success screen, without creating a lead, sending email, or recording analytics." : onPick ? "This is your draft. Click any text, picture or video to edit it." : "This is your draft, as the website will show it."}</p>
        {target === "form" && <p className="admin-draft-preview-note">
          {success && <span role="status">Validation passed. No lead was sent. </span>}
          <button type="button" onClick={() => { setTestRun((v) => v + 1); setSuccess(false); }}>Reset test form</button>
        </p>}
        <div className="admin-draft-preview-stage" data-phone={phone || undefined} style={mobile} ref={stage}>
          <iframe title={`${title} · ${phone ? "phone" : "desktop"}`} sandbox={target === "form" ? "allow-same-origin allow-forms" : "allow-same-origin"} srcDoc={FRAME_DOC}
            style={{ width, height, transform: `scale(${scale})` }}
            onLoad={(event) => setDoc(event.currentTarget.contentDocument)} />
          {doc?.body && createPortal(<>
            <style>{siteCss + previewCss}</style>
            <div className="hp" style={theme(h)} data-motion="off" data-accent={h.s("hp_accent_mode")}
              data-pick={onPick ? "" : undefined}
              onClickCapture={(event) => { const el = event.target as Element; if (el.closest?.("a")) event.preventDefault(); if (onPick) { event.preventDefault(); event.stopPropagation(); onPick(el); } }}>
              {target === "page" && <><Background h={h} />{currentPreview}</>}
              {target === "menu" && <Header h={h} nav={navigation} go={noop} />}
              {target === "hero" && <Hero h={h} copy={copy} go={noop} onReel={noop} heroEndRef={null} />}
              {target === "faq" && <Faq h={h} />}
              {target === "brands" && <Proof h={h} logos={brandLogos} />}
              {target === "form" && <div className="hp-admin-test">
                <h2 className="hp-h2" data-admin-live-form>{h.s("hp_form_title")}</h2>
                <p>{h.s("hp_form_intro")}</p>
                <LeadForm key={testRun} h={h} preset={null} heroVariant="preview" lane="" preview onWatchReel={noop} onSuccess={() => setSuccess(true)} />
              </div>}
            </div>
          </>, doc.body)}
        </div>
      </div>}
    </section>
  );
};
