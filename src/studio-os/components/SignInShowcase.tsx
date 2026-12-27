/**
 * Sign-in page for Studio OS (team) and the client portal: a themed, animated tour of what the studio does,
 * with "Sign in" in the top bar and in the centre. Both open the same glass panel holding the real form.
 */
import { DEFAULT_THEME, STUDIO_THEME_IDS, type ThemeId } from "../aura";
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft, Bot, Check, CheckCircle2, Clapperboard, FileText, Film, IndianRupee, LayoutGrid, Lock, MessageSquare,
  ScrollText, Sparkles, Wand2, X, Bell, Layers, CalendarCheck2,
} from "lucide-react";
import { StudioLogo } from "../../brand/StudioLogo";
import "../signin.css";

export type ShowcaseVariant = "studio" | "portal";

type Feature = { icon: React.ReactNode; title: string; text: string; art: React.ReactNode; wide?: boolean; full?: boolean };

/* ---------- small animated illustrations ---------- */
const GenArt: React.FC = () => (
  <div className="sos-si-art">
    <div className="sos-si-stage">
      <span className="sos-si-blob a" /><span className="sos-si-blob b" />
      <span className="sos-si-stage-label">Processing</span>
      <span className="sos-si-bar"><i /></span>
    </div>
    <div className="sos-si-steps"><span className="is-done">Queued</span><span className="is-on">Processing</span><span>Complete</span></div>
  </div>
);
const AiArt: React.FC = () => (
  <div className="sos-si-art sos-si-ai">
    {["Claude", "Nova", "Gemini"].map((n, i) => (
      <span key={n} className="sos-si-ai-pill" style={{ animationDelay: `${i * 0.35}s` }}><Bot className="w-3 h-3" />{n}</span>
    ))}
    <span className="sos-si-ai-line">writes prompts · fixes shots · runs the studio</span>
  </div>
);
const ReviewArt: React.FC = () => (
  <div className="sos-si-art sos-si-review">
    <div className="sos-si-thumb"><Film className="w-4 h-4" /></div>
    <div className="sos-si-review-rows">
      <span className="sos-si-chip is-sent">Sent to client</span>
      <span className="sos-si-chip is-ok"><Check className="w-3 h-3" />Client approved</span>
    </div>
  </div>
);
const MoneyArt: React.FC = () => (
  <div className="sos-si-art sos-si-money">
    <div className="sos-si-inv"><span>INV-0142</span><b><IndianRupee className="w-3 h-3" />1,85,000</b></div>
    <div className="sos-si-inv is-paid"><span>INV-0141</span><b>Paid</b></div>
  </div>
);
const ScriptArt: React.FC = () => (
  <div className="sos-si-art sos-si-script">
    {[78, 92, 64, 85].map((w, i) => <span key={i} style={{ width: `${w}%`, animationDelay: `${i * 0.12}s` }} />)}
    <em>EP 5 · BEAT 06 → JOS-P19</em>
  </div>
);
const TrackArt: React.FC = () => (
  <div className="sos-si-art sos-si-track">
    {["Script", "Storyboard", "Animation", "Final"].map((s, i) => (
      <span key={s} className={i < 2 ? "is-done" : i === 2 ? "is-on" : ""}><i />{s}</span>
    ))}
  </div>
);

const FEATURES: Record<ShowcaseVariant, Feature[]> = {
  studio: [
    { icon: <Wand2 />, title: "Prompt Studio", text: "Write, version and generate image and video prompts on Higgsfield, PixVerse, KreatorFlow and Runway, with live progress.", art: <GenArt />, wide: true },
    { icon: <Bot />, title: "AI that works the studio", text: "Claude, Nova and Gemini connect to Studio OS: they write prompts, fix shots and act in the app while you watch.", art: <AiArt /> },
    { icon: <Layers />, title: "Creative Hub & approvals", text: "Approve results into the Hub, send versions to clients and see who approved what.", art: <ReviewArt /> },
    { icon: <ScrollText />, title: "Scripts to shots", text: "Episode scripts split into beats, each beat linked to the prompts that cover it.", art: <ScriptArt /> },
    { icon: <IndianRupee />, title: "Invoices & money", text: "Branded invoices, payments and the money view, synced in one place.", art: <MoneyArt /> },
    { icon: <CalendarCheck2 />, title: "Tasks, mail & weekly review", text: "Today's work, team tasks, client mail and the week at a glance.", art: <TrackArt />, full: true },
  ],
  portal: [
    { icon: <LayoutGrid />, title: "Every production, live", text: "Follow each project stage by stage as the studio works.", art: <TrackArt />, wide: true },
    { icon: <Clapperboard />, title: "Review cuts & images", text: "Watch the latest versions the moment they're shared with you.", art: <ReviewArt /> },
    { icon: <CheckCircle2 />, title: "Approve or ask for changes", text: "Approve a version, or leave notes on exactly what to change.", art: <GenArt /> },
    { icon: <MessageSquare />, title: "Talk to the studio", text: "Messages with the team, kept with the project they're about.", art: <AiArt /> },
    { icon: <FileText />, title: "Invoices & payments", text: "Your invoices and what's been paid, always up to date.", art: <MoneyArt /> },
    { icon: <Bell />, title: "Notified when it matters", text: "An email when something is ready for your review.", art: <ScriptArt />, full: true },
  ],
};

const COPY: Record<ShowcaseVariant, { eyebrow: string; title: React.ReactNode; sub: string; panel: string; panelSub: string }> = {
  studio: {
    eyebrow: "Studio OS",
    title: <>The whole studio,<br /><span className="sos-si-grad">in one workspace.</span></>,
    sub: "Prompts, generations, reviews, clients and money — The Chanting Studio's private production system.",
    panel: "Sign in to Studio OS", panelSub: "Team access only.",
  },
  portal: {
    eyebrow: "Client portal",
    title: <>Your productions,<br /><span className="sos-si-grad">right as they happen.</span></>,
    sub: "Follow progress, review cuts and approve stages with The Chanting Studio.",
    panel: "Sign in to your portal", panelSub: "Access is by invitation from the studio.",
  },
};

/** The saved Studio OS look (theme + light/dark), for pages rendered outside the app shell. */
export function storedStudioLook(): { theme: string; dark: boolean } {
  try {
    const t = localStorage.getItem("tcs_studio_os_theme");
    const d = localStorage.getItem("tcs_studio_os_dark");
    return { theme: t === "prism" ? "signal" : STUDIO_THEME_IDS.includes(t as ThemeId) ? t! : DEFAULT_THEME, dark: d == null ? true : d === "true" };
  } catch { return { theme: DEFAULT_THEME, dark: true }; }
}

export const SignInShowcase: React.FC<{
  variant: ShowcaseVariant;
  form: React.ReactNode;
  onHome?: () => void;
  /** Apply the stored Studio OS theme to this page (when it isn't inside the themed app). */
  themed?: boolean;
  dark?: boolean;
  /** Open the sign-in panel straight away (e.g. an error to show, or a link to confirm). */
  startOpen?: boolean;
}> = ({ variant, form, onHome, themed, dark: darkProp, startOpen }) => {
  const [open, setOpen] = useState(!!startOpen);
  const reduce = useReducedMotion();
  const look = themed ? storedStudioLook() : null;
  const dark = darkProp ?? look?.dark ?? true;
  const c = COPY[variant];
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (startOpen) setOpen(true); }, [startOpen]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => panel.current?.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus(), 260);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => { clearTimeout(t); window.removeEventListener("keydown", esc); };
  }, [open]);
  const rise = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay: 0.08 * i, ease: [0.22, 1, 0.36, 1] as const } });
  const page = (
      <div className="sos-si">
        <div className="sos-si-bg" aria-hidden><span /><span /><span /></div>
        <header className="sos-si-top">
          <div className="flex items-center gap-3 min-w-0">
            <StudioLogo surface={dark ? "dark" : "light"} height={24} />
            <span className="sos-si-tag hidden sm:inline-flex">{c.eyebrow}</span>
          </div>
          <div className="flex items-center gap-2">
            {onHome && <button type="button" onClick={onHome} className="sos-si-ghost hidden sm:inline-flex"><ArrowLeft className="w-3.5 h-3.5" />Website</button>}
            <button type="button" onClick={() => setOpen(true)} className="sos-si-jelly is-small"><Lock className="w-3.5 h-3.5" />Sign in</button>
          </div>
        </header>

        <main className="sos-si-main">
          <section className="sos-si-hero">
            <motion.span className="sos-si-eyebrow" {...rise(0)}><Sparkles className="w-3.5 h-3.5" />{c.eyebrow}</motion.span>
            <motion.h1 className="sos-si-title" {...rise(1)}>{c.title}</motion.h1>
            <motion.p className="sos-si-sub" {...rise(2)}>{c.sub}</motion.p>
            <motion.div className="sos-si-cta" {...rise(3)}>
              <button type="button" onClick={() => setOpen(true)} className="sos-si-jelly"><Lock className="w-4 h-4" />Sign in</button>
              {onHome && <button type="button" onClick={onHome} className="sos-si-ghost sm:hidden"><ArrowLeft className="w-3.5 h-3.5" />Website</button>}
            </motion.div>
          </section>

          <section className="sos-si-grid" aria-label="What's inside">
            {FEATURES[variant].map((f, i) => (
              <motion.article key={f.title} className={`sos-si-card${f.wide ? " is-wide" : ""}${f.full ? " is-full" : ""}`} {...rise(4 + i)}>
                <div className="sos-si-card-head">
                  <span className="sos-si-ico">{f.icon}</span>
                  <h2>{f.title}</h2>
                </div>
                <p>{f.text}</p>
                {f.art}
              </motion.article>
            ))}
          </section>
          <p className="sos-si-foot">© The Chanting Studio · {variant === "studio" ? "Private workspace" : "Client portal"}</p>
        </main>

        <AnimatePresence>
          {open && (
            <motion.div className="sos-si-modal" role="dialog" aria-modal="true" aria-label={c.panel}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
              <motion.div ref={panel} className="sos-si-panel"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
                transition={{ type: "spring", stiffness: 420, damping: 30, mass: 0.8 }}>
                <div className="flex items-start justify-between gap-3 mb-5">
                  <div>
                    <span className="sos-si-ico is-lg"><Lock /></span>
                    <h2 className="sos-si-panel-title">{c.panel}</h2>
                    <p className="sos-si-panel-sub">{c.panelSub}</p>
                  </div>
                  <button type="button" onClick={() => setOpen(false)} className="sos-si-x" aria-label="Close"><X className="w-4 h-4" /></button>
                </div>
                {form}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
  );
  // Outside the app shell, carry the saved Studio OS theme on this page's own root.
  return themed
    ? <div data-sos-theme={look!.theme} className={`studio-os-root studio-os-aura ${dark ? "studio-os-dark" : ""}`}>{page}</div>
    : page;
};
