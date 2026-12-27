/**
 * Shared light / dark / aura theme pieces for Studio OS and the client portal —
 * the same look and toggle the admin has (drifting colour aura behind glass panels).
 */
import type { TypeLooks } from "./type/type";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, Moon, Palette, Sparkles, Sun, Hand } from "lucide-react";

const read = (key: string, fallback: boolean) => {
  try {
    const value = localStorage.getItem(key);
    return value === "true" ? true : value === "false" ? false : fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, v: boolean) => {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* private mode */
  }
};

/** A boolean preference remembered in localStorage. */
export function useStoredFlag(key: string, fallback = false): [boolean, () => void] {
  const [on, setOn] = useState(() => read(key, fallback));
  useEffect(() => write(key, on), [key, on]);
  const toggle = useCallback(() => setOn((v) => !v), []);
  return [on, toggle];
}

/** A string preference remembered in localStorage. */
export function useStoredString<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const x = localStorage.getItem(key) as T | null; return x && allowed.includes(x) ? x : fallback; } catch { return fallback; }
  });
  useEffect(() => { try { localStorage.setItem(key, v); } catch { /* private mode */ } }, [key, v]);
  return [v, setV];
}

/** The palettes. Names: Liquid Glass (frosted, bevelled glass over a pastel studio wall), Volt Noir (electric lime
 *  on black, after neon "volt" signage), Yamuna (the river at midnight — Krishna's blue, moonlit cyan, indigo).
 *  `prev` paints the picker's mini preview for light (l) and dark (d). */
type Prev = { bg: string; card: string; fill: string; acc: string; line: string };
export const THEMES = [
  { id: "signal", name: "Signal Deck", note: "Console, always dark", dots: ["#0f0f10", "#FFD23F", "#FF5A1F"],
    prev: { l: { bg: "#0f0f10", card: "#18181a", fill: "#FFD23F", acc: "#FF5A1F", line: "#2c2c2f" }, d: { bg: "#0f0f10", card: "#18181a", fill: "#FFD23F", acc: "#FF5A1F", line: "#2c2c2f" } } },
  { id: "liquid", name: "Liquid Glass", note: "Frosted glass · rainbow aura", dots: ["#16132a", "#7254f5", "#5fd4d0"],
    prev: {
      l: { bg: "radial-gradient(70% 70% at 0% 0%,#ffe4d6,transparent 70%),radial-gradient(70% 70% at 100% 30%,#d9cfff,transparent 70%),radial-gradient(70% 70% at 90% 100%,#bdeeea,transparent 70%),#ebe4ee", card: "linear-gradient(150deg,rgba(255,255,255,.85),rgba(255,255,255,.45))", fill: "linear-gradient(180deg,rgba(255,255,255,.4),transparent 50%),linear-gradient(140deg,#9d84ff,#5b3be2)", acc: "linear-gradient(180deg,rgba(255,255,255,.4),transparent 50%),linear-gradient(140deg,#7fe6dc,#1f9aa4)", line: "rgba(80,60,130,.18)" },
      d: { bg: "radial-gradient(70% 70% at 0% 0%,rgba(98,52,170,.7),transparent 70%),radial-gradient(70% 70% at 90% 100%,rgba(22,104,118,.7),transparent 70%),#100e1e", card: "linear-gradient(150deg,rgba(255,255,255,.16),rgba(255,255,255,.05))", fill: "linear-gradient(180deg,rgba(255,255,255,.35),transparent 50%),linear-gradient(140deg,#a58dff,#5534dc)", acc: "linear-gradient(180deg,rgba(255,255,255,.35),transparent 50%),linear-gradient(140deg,#8af0e6,#2aa9b3)", line: "rgba(255,255,255,.16)" },
    } },
  { id: "volt", name: "Volt Noir", note: "Neon lime on black", dots: ["#0A0B09", "#CCFF2E", "#2BE38F"],
    prev: { l: { bg: "#F3F4EE", card: "#FFFFFF", fill: "#CCFF2E", acc: "#16C47F", line: "#DCE1D2" }, d: { bg: "#060706", card: "#121510", fill: "#C6FA2A", acc: "#2BE38F", line: "#262c21" } } },
  { id: "yamuna", name: "Yamuna", note: "Midnight river · cyan", dots: ["#08131F", "#0E8FBF", "#3B5BDB"],
    prev: { l: { bg: "#EEF3F7", card: "#FFFFFF", fill: "#0E7EA8", acc: "#3B5BDB", line: "#DDE6EE" }, d: { bg: "#050B12", card: "#0e1924", fill: "#0B78A3", acc: "#22D3EE", line: "#1b2a38" } } },
] as const satisfies readonly { id: string; name: string; note: string; dots: readonly string[]; prev: { l: Prev; d: Prev } }[];
/** Cutroom is a Studio OS-only palette and media-first Workspace layout. The shared
 *  admin and client-portal palette catalog stays unchanged. */
export const CUTROOM_THEME = { id: "cutroom", name: "Cutroom", note: "Fresh pine and mint, media first", dots: ["#111614", "#0B6E55", "#7FDCB8"],
  prev: { l: { bg: "#F1F5F3", card: "#FFFFFF", fill: "#0B6E55", acc: "#7FC8AE", line: "#D6E0DB" }, d: { bg: "#111614", card: "#1A211E", fill: "#7FDCB8", acc: "#3F7D68", line: "#303B36" } } } as const;
/** Light Table: Studio OS only, with its own Workspace layout (components/CuttingRoom.tsx). Its id stays "cutting". */
export const LIGHT_TABLE_THEME = { id: "cutting", name: "Light Table", note: "Quiet graphite, contact sheets", dots: ["#141415", "#E9E7E2", "#FF7D5C"],
  prev: { l: { bg: "#F6F6F5", card: "#FFFFFF", fill: "#1E1E1D", acc: "#D2482A", line: "#E2E2DF" }, d: { bg: "#141415", card: "#1C1C1E", fill: "#E9E7E2", acc: "#FF7D5C", line: "#333336" } } } as const;
/** Call Board: index tabs along the top and sheets side by side (callboard.css). It shares the Workspace parts of Light Table. */
export const CALL_BOARD_THEME = { id: "callboard", name: "Call Board", note: "Tabs on top, sheets side by side", dots: ["#1A1A1C", "#96275A", "#F09CBF"],
  prev: { l: { bg: "#E4E4E3", card: "#FCFCFB", fill: "#96275A", acc: "#A06A12", line: "#DDDDDB" }, d: { bg: "#0D0D0E", card: "#1A1A1C", fill: "#B93D75", acc: "#F09CBF", line: "#353538" } } } as const;
/** These two are matte: no aura, no glow, and the Workspace built from components/CuttingRoom.tsx. */
export const isMatte = (id?: string): boolean => id === "cutting" || id === "callboard";
export const STUDIO_THEMES = [CALL_BOARD_THEME, LIGHT_TABLE_THEME, CUTROOM_THEME, ...THEMES] as const;
export type ThemeId = (typeof STUDIO_THEMES)[number]["id"];
/** What a person picks: a workspace. The Studio workspace comes in three colours; the others each have their own look and layout. */
export const STUDIO_COLOURS = ["liquid", "volt", "yamuna"] as const satisfies readonly ThemeId[];
export const DEFAULT_THEME: ThemeId = "volt";
export const isStudioColour = (id?: string): boolean => (STUDIO_COLOURS as readonly string[]).includes(id || "");
export const STUDIO_THEME_IDS = STUDIO_THEMES.map((t) => t.id) as ThemeId[];
export const THEME_IDS = THEMES.map(t => t.id).filter(id => id !== "signal");
const FONTS: Partial<Record<ThemeId, string>> = { cutroom: "Google+Sans:wght@400..700", cutting: "Instrument+Sans:wght@400;500;600", callboard: "Bricolage+Grotesque:opsz,wght@12..96,500;12..96,600&family=Hanken+Grotesk:wght@400;500;600" };
/** A workspace's own typeface is only fetched by people who use it. */
export function useThemeFont(theme: ThemeId) {
  useEffect(() => {
    const family = FONTS[theme], id = `sos-font-${theme}`;
    if (!family || document.getElementById(id)) return;
    document.head.appendChild(Object.assign(document.createElement("link"), { id, rel: "stylesheet", href: `https://fonts.googleapis.com/css2?family=${family}&display=swap` }));
  }, [theme]);
}
/** The theme that also swaps the Studio OS layout (rail, dock, console workspace). It replaced Prism. */
export const LAYOUT_THEME = "signal" as const;
// Anyone who had Prism picked moves to Signal Deck.
try { if (localStorage.getItem("tcs_studio_os_theme") === "prism") localStorage.setItem("tcs_studio_os_theme", "signal"); } catch { /* private mode */ }


/* ---------- Effects quality (GPU budget) ----------
 * "auto" picks Full on capable devices and Light on phones, low-memory / few-core machines, data-saver,
 * reduced-motion / reduced-transparency, low battery, or when a short frame-time probe finds the page
 * running below ~42 fps. The result lands on .studio-os-root as data-sos-fx (see theme-fx.css). */
export const FX_PREFS = ["auto", "full", "lite", "off"] as const;
export type FxPref = (typeof FX_PREFS)[number];
export type FxLevel = "full" | "lite" | "off";
/** Reading comfort. Density tightens Tailwind's spacing scale; text size scales the content pane; contrast
 *  strengthens secondary text and borders. All three are per-device preferences (localStorage). */
export const DENSITIES = ["comfortable", "compact", "tight", "tightest"] as const;
export type Density = (typeof DENSITIES)[number];
export const TEXT_SIZES = ["xs", "s", "m", "l", "xl"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const CONTRASTS = ["standard", "more"] as const;
export type Contrast = (typeof CONTRASTS)[number];
/** Workspace panels: solid (raised, colour-coded, no glow) or glow (the softer lit look). */
export const SURFACES = ["solid", "glow"] as const;
export type Surfaces = (typeof SURFACES)[number];
/** The 3D effect on panels and buttons. "auto" leaves the choice to the workspace. */
export const RELIEFS = ["auto", "depth", "raised", "flat"] as const;
export type Relief = (typeof RELIEFS)[number];
export const reliefFor = (r: Relief, theme?: string) => (r === "auto" ? (isMatte(theme) || theme === "cutroom" ? "depth" : undefined) : r === "flat" ? undefined : r);
const FX_PROBE_KEY = "tcs_studio_os_fx_probe";

function guessFx(): { level: FxLevel; reason: string } {
  if (typeof window === "undefined") return { level: "lite", reason: "" };
  const mm = (q: string) => { try { return window.matchMedia(q).matches; } catch { return false; } };
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (mm("(prefers-reduced-transparency: reduce)")) return { level: "lite", reason: "reduced transparency is on" };
  if (mm("(prefers-reduced-motion: reduce)")) return { level: "lite", reason: "reduced motion is on" };
  if (nav.connection?.saveData) return { level: "lite", reason: "data saver is on" };
  if (nav.deviceMemory && nav.deviceMemory <= 4) return { level: "lite", reason: "low device memory" };
  if (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) return { level: "lite", reason: "a lighter processor" };
  if (mm("(pointer: coarse)") && !mm("(any-pointer: fine)") && Math.min(window.screen.width, window.screen.height) < 600) return { level: "lite", reason: "a phone" };
  try { const p = sessionStorage.getItem(FX_PROBE_KEY); if (p === "slow") return { level: "lite", reason: "slow frame rate" }; } catch { /* */ }
  return { level: "full", reason: "a capable device" };
}

export function useFxQuality(pref: FxPref): { level: FxLevel; detected: FxLevel; reason: string } {
  const [auto, setAuto] = useState(guessFx);
  useEffect(() => {
    if (pref !== "auto" || auto.level !== "full") return;
    let live = true;
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; level: number }> };
    nav.getBattery?.().then((b) => { if (live && !b.charging && b.level <= 0.2) setAuto({ level: "lite", reason: "low battery" }); }).catch(() => {});
    // One short probe after the first paint settles: 48 frames, median frame time.
    let raf = 0;
    const t = window.setTimeout(() => {
      if (document.hidden) return;
      const times: number[] = []; let last = 0;
      const step = (ts: number) => {
        if (last) times.push(ts - last);
        last = ts;
        if (times.length < 48 && live) { raf = requestAnimationFrame(step); return; }
        times.sort((a, b) => a - b);
        const median = times[Math.floor(times.length / 2)] || 16;
        const slow = median > 24;
        try { sessionStorage.setItem(FX_PROBE_KEY, slow ? "slow" : "ok"); } catch { /* */ }
        if (slow && live) setAuto({ level: "lite", reason: "slow frame rate" });
      };
      raf = requestAnimationFrame(step);
    }, 1800);
    return () => { live = false; clearTimeout(t); cancelAnimationFrame(raf); };
  }, [pref, auto.level]);
  return { level: pref === "auto" ? auto.level : pref, detected: auto.level, reason: auto.reason };
}

export interface ThemeState {
  dark: boolean;
  aura: boolean;
  toggleDark: () => void;
  toggleAura: () => void;
  theme?: ThemeId;
  setTheme?: (t: ThemeId) => void;
  fx?: FxPref;
  setFx?: (v: FxPref) => void;
  fxLevel?: FxLevel;
  fxReason?: string;
  allowPrism?: boolean;
  /** Portal: the palette is the studio's brand, not a client choice (light/dark, aura and effects stay). */
  lockTheme?: boolean;
  /** Portal: the layout never changes, so the picker shows plain colours instead of workspaces. */
  sameLayout?: boolean;
  density?: Density;
  setDensity?: (v: Density) => void;
  textSize?: TextSize;
  setTextSize?: (v: TextSize) => void;
  contrast?: Contrast;
  setContrast?: (v: Contrast) => void;
  surfaces?: Surfaces;
  setSurfaces?: (v: Surfaces) => void;
  relief?: Relief;
  /** Fonts and weights of each workspace. */
  type?: TypeLooks;
  setType?: (v: TypeLooks) => void;
  setRelief?: (v: Relief) => void;
  /** The touch layout is on. */
  touch?: boolean;
  /** Only on phones and tablets: turns the touch layout on and off. */
  toggleTouch?: () => void;
}
export const ThemeCtx = createContext<ThemeState>({ dark: false, aura: false, toggleDark: () => {}, toggleAura: () => {} });

/** Run a theme change as a single cross-fade (View Transitions when available — one GPU snapshot, no per-element transitions).
 *  `deck` (switching into or out of Signal Deck, which changes the layout too): the new look is revealed top-down
 *  behind a glowing scan line instead of a fade, so the layout swap reads as one deliberate move. */
export function themeChange(fn: () => void, root?: Element | null, deck = false) {
  const d = document as any;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (deck && !reduce) { deckSwitch(fn, root); return; }
  if (typeof d.startViewTransition === "function" && !reduce) {
    d.startViewTransition(() => flushSync(fn));
    return;
  }
  if (root) { root.classList.add("sos-theme-fade"); setTimeout(() => root.classList.remove("sos-theme-fade"), 320); }
  fn();
}
function deckSwitch(fn: () => void, root?: Element | null) {
  const d = document as any;
  const html = document.documentElement;
  const scan = document.createElement("div");
  scan.className = "sos-deck-scan";
  scan.setAttribute("aria-hidden", "true");
  if (typeof d.startViewTransition === "function") {
    html.classList.add("sos-vt-deck");
    const vt = d.startViewTransition(() => { flushSync(fn); document.body.appendChild(scan); });
    vt.finished.finally(() => { html.classList.remove("sos-vt-deck"); scan.remove(); });
    return;
  }
  fn();
  document.body.appendChild(scan);
  root?.classList.add("sos-deck-arrive");
  setTimeout(() => { scan.remove(); root?.classList.remove("sos-deck-arrive"); }, 820);
}
export const useTheme = () => useContext(ThemeCtx);

/** The three drifting, blurred colour fields behind the glass panels. */
export const AuraBackdrop: React.FC<{ on: boolean }> = ({ on }) =>
  on ? (
    <div className="sos-aura-bg" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  ) : null;

/** Theme menu: palettes + light/dark + aura. Rendered into the theme root so it keeps the tokens. */
/** A theme in 28 pixels: its page, its card, and its two colours. */
export const ThemeSwatch: React.FC<{ pv: Prev }> = ({ pv }) => (
  <span className="sos-theme-swatch" aria-hidden style={{ background: pv.bg, borderColor: pv.line }}>
    <span style={{ background: pv.card, borderColor: pv.line }}><b style={{ background: pv.fill }} /><b style={{ background: pv.acc }} /></span>
  </span>
);
const COLOUR_KEY = "tcs_studio_os_colour";
const lastColour = (): ThemeId => { try { const c = localStorage.getItem(COLOUR_KEY); return isStudioColour(c || "") ? (c as ThemeId) : DEFAULT_THEME; } catch { return DEFAULT_THEME; } };
/** The workspaces, and under the Studio one its three colours. `flat` (portal, where the layout is always the same): simply every colour. */
export const WorkspacePicker: React.FC<{ wide?: boolean; flat?: boolean; root: () => Element | null }> = ({ wide, flat, root }) => {
  const { theme, setTheme, dark } = useTheme();
  if (!setTheme) return null;
  const pick = (id: ThemeId) => {
    if (id === theme) return;
    if (isStudioColour(id)) { try { localStorage.setItem(COLOUR_KEY, id); } catch { /* private mode */ } }
    themeChange(() => setTheme(id), root(), id === "signal" || theme === "signal");
  };
  const of = (id: ThemeId) => STUDIO_THEMES.find((t) => t.id === id)!;
  const card = (id: ThemeId, on: boolean, name: string, note: string, go: () => void) => (
    <button key={name} type="button" role="radio" aria-checked={on} className="sos-theme-card" data-theme-id={id} onClick={go}>
      <ThemeSwatch pv={dark || id === "signal" ? of(id).prev.d : of(id).prev.l} />
      <span className="sos-theme-meta"><span className="sos-theme-name">{name}</span>{note && <span className="sos-theme-note">{note}</span>}</span>
      {on && <span className="sos-theme-check" aria-hidden><Check className="w-3 h-3" strokeWidth={3} /></span>}
    </button>
  );
  if (flat) return <div role="radiogroup" aria-label="Colours" className="sos-theme-grid">{STUDIO_THEMES.map((t) => card(t.id, theme === t.id, t.name, "", () => pick(t.id)))}</div>;
  const inStudio = isStudioColour(theme), colour = inStudio ? theme! : lastColour();
  return (
    <div role="radiogroup" aria-label="Workspace" className="sos-ws-pick" data-wide={wide ? "" : undefined}>
      {STUDIO_THEMES.filter((t) => !isStudioColour(t.id)).map((t) => card(t.id, theme === t.id, t.name, t.note, () => pick(t.id)))}
      <div>
        {card(colour, inStudio, "Studio", "The classic workspace, in three colours", () => pick(colour))}
        {inStudio && (
          <div role="radiogroup" aria-label="Colour of the Studio workspace" className="sos-ws-colours">
            {STUDIO_COLOURS.map((id) => <button key={id} type="button" role="radio" aria-checked={theme === id} data-theme-id={id} onClick={() => pick(id)}><i style={{ background: of(id).dots[1] }} aria-hidden />{of(id).name}</button>)}
          </div>
        )}
      </div>
    </div>
  );
};

/** The switch for the touch layout. It shows itself on phones and tablets only. */
export const TouchSwitch: React.FC<{ root: () => Element | null }> = ({ root }) => {
  const { touch, toggleTouch } = useTheme();
  if (!toggleTouch) return null;
  return (
    <button type="button" role="switch" aria-checked={Boolean(touch)} className="sos-touch-switch" onClick={() => themeChange(toggleTouch, root())}>
      <Hand aria-hidden /><span><b>Touch layout</b><small>Bigger buttons, swipes and sheets, like an app</small></span><i aria-hidden />
    </button>
  );
};

export const ThemeMenu: React.FC<{ anchor: HTMLElement | null; open: boolean; onClose: () => void }> = ({ anchor, open, onClose }) => {
  const { dark, aura, toggleDark, toggleAura, theme, setTheme, fx, setFx, fxLevel, fxReason, lockTheme, sameLayout } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; origin: string }>({ left: 0, bottom: 0, origin: "bottom left" });
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const W = 328, vw = window.innerWidth, vh = window.innerHeight;
    const left = Math.max(8, Math.min(r.right + 10 + W > vw ? r.left : r.right + 10, vw - W - 8));
    if (r.top > vh / 2) setPos({ left, bottom: Math.max(8, vh - r.bottom), origin: "bottom left" });
    else setPos({ left, top: r.bottom + 8, origin: "top left" });
  }, [open, anchor]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open, anchor, onClose]);
  const host = (anchor?.closest(".studio-os-root") as HTMLElement | null) || null;
  if (!host) return null;
  const root = host;
  const seg = (on: boolean, label: string, icon: React.ReactNode, act: () => void) => (
    <button type="button" onClick={act} aria-pressed={on}
      className="flex-1 h-9 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold transition-colors"
      style={on ? { background: "var(--sos-surface)", color: "var(--sos-text-1)", boxShadow: "0 1px 3px rgba(0,0,0,.14)" } : { color: "var(--sos-text-2)" }}>
      {icon}{label}
    </button>
  );
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} role="dialog" aria-label="Theme" className="sos-theme-menu"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, transformOrigin: pos.origin }}
          initial={{ opacity: 0, scale: 0.94, y: pos.top != null ? -6 : 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
          transition={{ type: "spring", stiffness: 520, damping: 34, mass: 0.7 }}>
          <div className="px-1.5 pt-1 pb-2 flex items-center justify-between">
            <span className="text-[11.5px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sos-text-3)" }}>{sameLayout || lockTheme ? "Theme" : "Workspace"}</span>
            <span className="text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>{dark ? "Dark" : "Light"}{aura ? " · Aura" : ""}</span>
          </div>
          {setTheme && !lockTheme && (
            <WorkspacePicker flat={sameLayout} root={() => root} />
          )}
          {theme === "signal" ? (
            <p className="mt-2 px-2.5 py-2 rounded-[14px] text-[11.5px]" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>Signal Deck is a dark console — light mode returns with the other themes.</p>
          ) : <div className="mt-2 p-1 rounded-[14px] flex gap-1" style={{ background: "var(--sos-surface-2)" }}>
            {seg(!dark, "Light", <Sun className="w-3.5 h-3.5" />, () => dark && themeChange(toggleDark, root))}
            {seg(dark, "Dark", <Moon className="w-3.5 h-3.5" />, () => !dark && themeChange(toggleDark, root))}
          </div>}
          <TouchSwitch root={() => root} />
          {!isMatte(theme) && <button type="button" onClick={() => themeChange(toggleAura, root)} role="switch" aria-checked={aura}
            className="mt-2 w-full flex items-center gap-2.5 px-2.5 h-11 rounded-[14px] text-left transition-colors" style={{ background: "var(--sos-surface-2)" }}>
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Aura background</span>
              <span className="block text-[11px]" style={{ color: "var(--sos-text-2)" }}>Glow behind glass panels</span>
            </span>
            <span className="relative w-10 h-6 rounded-full shrink-0 transition-colors" style={{ background: aura ? "var(--sos-primary-fill)" : "var(--sos-border)" }}>
              <motion.span className="absolute top-1 w-4 h-4 rounded-full" style={{ background: aura ? "var(--sos-on-primary)" : "var(--sos-surface)", boxShadow: "0 1px 3px rgba(0,0,0,.25)" }}
                animate={{ left: aura ? 20 : 4 }} transition={{ type: "spring", stiffness: 700, damping: 36 }} />
            </span>
          </button>}
          {setFx && (
            <div className="mt-2 rounded-[14px] p-2" style={{ background: "var(--sos-surface-2)" }}>
              <div className="flex items-center justify-between px-0.5 pb-1.5">
                <span className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Effects</span>
                <span className="text-[11px]" style={{ color: "var(--sos-text-2)" }}>
                  {fx === "auto" ? `Auto · ${fxLevel === "full" ? "Full" : "Light"}${fxReason ? ` (${fxReason})` : ""}` : fx === "full" ? "Glass blur & cursor light" : fx === "lite" ? "Light on the GPU" : "Flat, no glow"}
                </span>
              </div>
              <div role="radiogroup" aria-label="Effects quality" className="flex gap-1 p-0.5 rounded-[11px]" style={{ background: "var(--sos-surface)" }}>
                {FX_PREFS.map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={fx === v} onClick={() => setFx(v)}
                    className="flex-1 h-8 rounded-[9px] text-[12px] font-semibold transition-colors" data-no-button-glow
                    style={fx === v ? { background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" } : { color: "var(--sos-text-2)" }}>
                    {v === "auto" ? "Auto" : v === "full" ? "Full" : v === "lite" ? "Light" : "Off"}
                  </button>
                ))}
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    root,
  );
};

/** Sun · Moon · Palette pill. The palette opens the theme menu (or toggles aura where there are no themes). */
export const ThemeSwitch: React.FC<{ size?: "sm" | "md"; className?: string; compact?: boolean }> = ({ size = "sm", className = "", compact = false }) => {
  const { dark, aura, toggleDark, toggleAura, setTheme, theme } = useTheme();
  const [menu, setMenu] = useState(false);
  const palRef = useRef<HTMLButtonElement>(null);
  const box = size === "md" ? "w-9 h-9" : "w-7 h-7";
  const ico = size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";
  const btn = (active: boolean, onClick: () => void, label: string, icon: React.ReactNode, ref?: React.Ref<HTMLButtonElement>) => (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      className={`${box} rounded-full flex items-center justify-center transition-colors`}
      style={{
        background: active ? "var(--sos-surface)" : "transparent",
        color: active ? "var(--sos-text-1)" : "var(--sos-text-3)",
        boxShadow: active ? "0 1px 3px rgba(16,24,40,0.12)" : "none",
      }}
      aria-label={label}
      aria-pressed={active}
      title={label}
    >
      {icon}
    </button>
  );
  const root = () => palRef.current?.closest(".studio-os-root") || null;
  return (
    <div className={`inline-flex items-center p-1 rounded-full sos-theme-pill ${className}`} style={{ background: "var(--sos-surface-2)" }}>
      {!compact && theme !== "signal" && <>
      {btn(!dark, () => dark && themeChange(toggleDark, root()), "Light mode", <Sun className={ico} />)}
      {btn(dark, () => !dark && themeChange(toggleDark, root()), "Dark mode", <Moon className={ico} />)}
      <span className="w-px h-4 mx-0.5" style={{ background: "var(--sos-border)" }} />
      </>}
      {setTheme
        ? btn(menu, () => setMenu((v) => !v), "Theme & aura", <Palette className={ico} style={{ color: menu ? undefined : "var(--sos-primary)" }} />, palRef)
        : btn(aura, () => themeChange(toggleAura, root()), aura ? "Aura background: on" : "Aura background: off", <Sparkles className={ico} />, palRef)}
      {setTheme && <ThemeMenu anchor={palRef.current} open={menu} onClose={() => setMenu(false)} />}
    </div>
  );
};
