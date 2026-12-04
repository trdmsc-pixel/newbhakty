/**
 * Shared light / dark / aura theme pieces for Studio OS and the client portal —
 * the same look and toggle the admin has (drifting colour aura behind glass panels).
 */
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, Moon, Palette, Sparkles, Sun } from "lucide-react";

const read = (key: string) => {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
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
export function useStoredFlag(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => read(key));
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

/** The palettes. Names: Volt Noir (electric lime on black, after neon "volt" signage), Nebula (the original
 *  violet-indigo-rose star cloud), Saffron Dusk (marigold & temple-rose evening aarti light), Yamuna
 *  (the river at midnight — Krishna's blue, moonlit cyan, indigo). */
export const THEMES = [
  { id: "volt", name: "Volt Noir", note: "Neon lime on black", dots: ["#0A0B09", "#CCFF2E", "#2BE38F"] },
  { id: "nebula", name: "Nebula", note: "Violet · indigo · rose", dots: ["#1A1530", "#6B52E5", "#E58BD0"] },
  { id: "saffron", name: "Saffron Dusk", note: "Marigold · saffron · temple rose", dots: ["#1C0E07", "#FF8A1F", "#F45C7E"] },
  { id: "yamuna", name: "Yamuna", note: "Midnight river · moonlit cyan", dots: ["#08131F", "#0E8FBF", "#3B5BDB"] },
  { id: "liquid", name: "Liquid Glass", note: "Frosted controls · ice blue", dots: ["#111827", "#89B9F3", "#B9B5E6"] },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"];
export const THEME_IDS = THEMES.map((t) => t.id) as ThemeId[];

export interface ThemeState {
  dark: boolean;
  aura: boolean;
  toggleDark: () => void;
  toggleAura: () => void;
  theme?: ThemeId;
  setTheme?: (t: ThemeId) => void;
}
export const ThemeCtx = createContext<ThemeState>({ dark: false, aura: false, toggleDark: () => {}, toggleAura: () => {} });

/** Run a theme change as a single cross-fade (View Transitions when available — one GPU snapshot, no per-element transitions). */
export function themeChange(fn: () => void, root?: Element | null) {
  const d = document as any;
  if (typeof d.startViewTransition === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    d.startViewTransition(() => flushSync(fn));
    return;
  }
  if (root) { root.classList.add("sos-theme-fade"); setTimeout(() => root.classList.remove("sos-theme-fade"), 320); }
  fn();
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
export const ThemeMenu: React.FC<{ anchor: HTMLElement | null; open: boolean; onClose: () => void }> = ({ anchor, open, onClose }) => {
  const { dark, aura, toggleDark, toggleAura, theme, setTheme } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; origin: string }>({ left: 0, bottom: 0, origin: "bottom left" });
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const W = 288, vw = window.innerWidth, vh = window.innerHeight;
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
            <span className="text-[11.5px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sos-text-3)" }}>Theme</span>
            <span className="text-[11.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>{dark ? "Dark" : "Light"}{aura ? " · Aura" : ""}</span>
          </div>
          {setTheme && (
            <div role="radiogroup" aria-label="Colour theme" className="grid gap-1">
              {THEMES.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className="sos-theme-card"
                  onClick={() => theme !== t.id && themeChange(() => setTheme(t.id), root)}>
                  <span className="sos-theme-swatch" style={{ background: dark ? t.dots[0] : "#F4F5F2" }}>
                    <i style={{ width: 34, height: 34, left: -8, top: -8, background: `radial-gradient(closest-side, ${t.dots[1]}, transparent)` }} />
                    <i style={{ width: 34, height: 34, right: -10, bottom: -10, background: `radial-gradient(closest-side, ${t.dots[2]}, transparent)` }} />
                    <i style={{ width: 16, height: 16, left: 15, top: 15, background: t.dots[1], boxShadow: `0 0 12px ${t.dots[1]}` }} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-bold leading-tight" style={{ color: "var(--sos-text-1)" }}>{t.name}</span>
                    <span className="block text-[11.5px] leading-snug truncate" style={{ color: "var(--sos-text-2)" }}>{t.note}</span>
                  </span>
                  {theme === t.id && <span className="w-5 h-5 rounded-full grid place-items-center shrink-0" style={{ background: "var(--sos-primary-fill)" }}><Check className="w-3 h-3" strokeWidth={3} /></span>}
                </button>
              ))}
            </div>
          )}
          <div className="mt-2 p-1 rounded-[14px] flex gap-1" style={{ background: "var(--sos-surface-2)" }}>
            {seg(!dark, "Light", <Sun className="w-3.5 h-3.5" />, () => dark && themeChange(toggleDark, root))}
            {seg(dark, "Dark", <Moon className="w-3.5 h-3.5" />, () => !dark && themeChange(toggleDark, root))}
          </div>
          <button type="button" onClick={() => themeChange(toggleAura, root)} role="switch" aria-checked={aura}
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
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    root,
  );
};

/** Sun · Moon · Palette pill. The palette opens the theme menu (or toggles aura where there are no themes). */
export const ThemeSwitch: React.FC<{ size?: "sm" | "md"; className?: string }> = ({ size = "sm", className = "" }) => {
  const { dark, aura, toggleDark, toggleAura, setTheme } = useTheme();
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
      {btn(!dark, () => dark && themeChange(toggleDark, root()), "Light mode", <Sun className={ico} />)}
      {btn(dark, () => !dark && themeChange(toggleDark, root()), "Dark mode", <Moon className={ico} />)}
      <span className="w-px h-4 mx-0.5" style={{ background: "var(--sos-border)" }} />
      {setTheme
        ? btn(menu, () => setMenu((v) => !v), "Theme & aura", <Palette className={ico} style={{ color: menu ? undefined : "var(--sos-primary)" }} />, palRef)
        : btn(aura, () => themeChange(toggleAura, root()), aura ? "Aura background: on" : "Aura background: off", <Sparkles className={ico} />, palRef)}
      {setTheme && <ThemeMenu anchor={palRef.current} open={menu} onClose={() => setMenu(false)} />}
    </div>
  );
};
