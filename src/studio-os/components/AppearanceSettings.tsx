import React, { useEffect, useRef, useState } from "react";
import { Check, Moon, Palette, Sun } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { FX_PREFS, STUDIO_THEMES, themeChange, useTheme, type Contrast, type Surfaces, type Density, type FxPref, type TextSize, type ThemeId } from "../aura";

type Look = { theme?: ThemeId; dark: boolean; aura: boolean; fx?: FxPref; density?: Density; textSize?: TextSize; contrast?: Contrast; surfaces?: Surfaces };

const same = (a: Look, b: Look) =>
  a.theme === b.theme && a.dark === b.dark && a.aura === b.aura && a.fx === b.fx && a.density === b.density && a.textSize === b.textSize && a.contrast === b.contrast && a.surfaces === b.surfaces;

/** Settings → Appearance. Every change previews live on the whole app; Apply keeps it, Cancel (or leaving the page)
 *  restores the look you had when you opened Settings. */
export const AppearanceSettings: React.FC = () => {
  const t = useTheme();
  const look: Look = { theme: t.theme, dark: t.dark, aura: t.aura, fx: t.fx, density: t.density, textSize: t.textSize, contrast: t.contrast, surfaces: t.surfaces };
  const [saved, setSaved] = useState<Look>(look);
  const lookRef = useRef(look);
  lookRef.current = look;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const ctxRef = useRef(t);
  ctxRef.current = t;
  const rootRef = useRef<HTMLDivElement>(null);
  const dirty = !same(look, saved);

  const restore = (to: Look) => {
    const c = ctxRef.current, now = lookRef.current;
    if (to.theme && to.theme !== now.theme) c.setTheme?.(to.theme);
    if (to.dark !== now.dark) c.toggleDark();
    if (to.aura !== now.aura) c.toggleAura();
    if (to.fx && to.fx !== now.fx) c.setFx?.(to.fx);
    if (to.density && to.density !== now.density) c.setDensity?.(to.density);
    if (to.textSize && to.textSize !== now.textSize) c.setTextSize?.(to.textSize);
    if (to.contrast && to.contrast !== now.contrast) c.setContrast?.(to.contrast);
    if (to.surfaces && to.surfaces !== now.surfaces) c.setSurfaces?.(to.surfaces);
  };
  // Leaving Settings without Apply puts the previous look back.
  useEffect(() => () => { if (!same(lookRef.current, savedRef.current)) restore(savedRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const root = () => rootRef.current?.closest(".studio-os-root") || null;
  const deck = t.theme === "signal";
  const seg = <T extends string>(label: string, value: T | undefined, options: readonly { v: T; label: React.ReactNode }[], set?: (v: T) => void, disabled = false) => (
    <div role="radiogroup" aria-label={label} className="flex gap-1 p-1 rounded-[14px] w-full max-w-[520px]" style={{ background: "var(--sos-surface-2)", opacity: disabled ? 0.55 : 1 }}>
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} disabled={disabled || !set} onClick={() => value !== o.v && set?.(o.v)}
          className="flex-1 min-h-[40px] px-2 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors" data-no-button-glow
          style={value === o.v ? { background: "var(--sos-surface)", color: "var(--sos-text-1)", boxShadow: "inset 0 0 0 1.5px var(--sos-primary), 0 1px 3px rgba(0,0,0,.14)" } : { color: "var(--sos-text-2)" }}>
          {o.label}
        </button>
      ))}
    </div>
  );
  const row = (title: string, hint: string, control: React.ReactNode) => (
    <div className="grid gap-2 @md/settings:grid-cols-[minmax(0,220px)_1fr] @md/settings:items-center">
      <div>
        <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{title}</p>
        <p className="text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>{hint}</p>
      </div>
      {control}
    </div>
  );

  return (
    <section ref={rootRef} className="sos-card p-6 space-y-5" aria-labelledby="sos-appearance-h">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Palette className="w-5 h-5" /></span>
        <div className="min-w-0">
          <h2 id="sos-appearance-h" className="text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Appearance</h2>
          <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Changes preview live on this device. Apply keeps them; Cancel puts your previous look back.</p>
        </div>
      </div>

      {t.setTheme && (
        <div role="radiogroup" aria-label="Colour theme" className="grid gap-2.5 grid-cols-2 @md/settings:grid-cols-3 @3xl/settings:grid-cols-6">
          {STUDIO_THEMES.map((th) => {
            const pv = t.dark || th.id === "signal" ? th.prev.d : th.prev.l;
            const on = t.theme === th.id;
            return (
              <button key={th.id} type="button" role="radio" aria-checked={on}
                onClick={() => !on && themeChange(() => t.setTheme!(th.id), root(), th.id === "signal" || deck)}
                className="relative text-left rounded-[16px] p-1.5 transition-shadow"
                style={{ background: "var(--sos-surface-2)", boxShadow: on ? "0 0 0 2px var(--sos-primary)" : "inset 0 0 0 1px var(--sos-border)" }}>
                <span aria-hidden className="block h-[64px] rounded-[11px] p-2" style={{ background: pv.bg }}>
                  <span className="block h-full rounded-[8px] p-1.5 space-y-1" style={{ background: pv.card, border: `1px solid ${pv.line}` }}>
                    <i className="block h-1.5 rounded-full" style={{ background: pv.line, width: "70%" }} />
                    <i className="block h-1.5 rounded-full" style={{ background: pv.line, width: "46%" }} />
                    <span className="flex gap-1 pt-0.5"><b className="h-2.5 w-6 rounded-full" style={{ background: pv.fill }} /><b className="h-2.5 w-4 rounded-full" style={{ background: pv.acc }} /></span>
                  </span>
                </span>
                <span className="block px-1 pt-1.5 text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{th.name}</span>
                <span className="block px-1 pb-0.5 text-[11.5px] truncate" style={{ color: "var(--sos-text-2)" }}>{th.note}</span>
                {on && <span aria-hidden className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full flex items-center justify-center" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}><Check className="w-3 h-3" strokeWidth={3} /></span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-4">
        {row("Mode", deck ? "Signal Deck is always a dark console." : "Light or dark, per device.",
          seg("Mode", t.dark || deck ? "dark" : "light", [{ v: "light", label: <><Sun className="w-4 h-4" />Light</> }, { v: "dark", label: <><Moon className="w-4 h-4" />Dark</> }] as const,
            (v) => (v === "dark") !== t.dark && themeChange(t.toggleDark, root()), deck))}
        {t.theme !== "cutting" && row("Aura background", t.theme === "cutroom" ? "Cutroom stays matte; your aura setting returns in other themes." : "Soft glow behind glass panels.",
          seg("Aura background", t.aura ? "on" : "off", [{ v: "off", label: "Off" }, { v: "on", label: "On" }] as const, (v) => (v === "on") !== t.aura && themeChange(t.toggleAura, root())))}
        {t.setFx && row("Effects", t.fx === "auto" ? `Auto picks ${t.fxLevel === "full" ? "Full" : "Light"}${t.fxReason ? ` (${t.fxReason})` : ""} for this device.` : "Glass blur, cursor light and glow.",
          seg("Effects", t.fx, FX_PREFS.map((v) => ({ v, label: v === "auto" ? "Auto" : v === "full" ? "Full" : v === "lite" ? "Light" : "Off" })), t.setFx))}
        {t.setDensity && row("Density", "Tight fits the most on a tablet or phone.",
          seg("Density", t.density, [{ v: "comfortable", label: "Comfortable" }, { v: "compact", label: "Compact" }, { v: "tight", label: "Tight" }] as const, t.setDensity))}
        {t.setTextSize && row("Text size", "Scales the page content; menus keep their size.",
          seg("Text size", t.textSize, [{ v: "xs", label: <span className="text-[10px]" aria-label="Smallest">A</span> }, { v: "s", label: <span className="text-[12px]">A</span> }, { v: "m", label: <span className="text-[14px]">A</span> }, { v: "l", label: <span className="text-[16px]">A</span> }, { v: "xl", label: <span className="text-[18px]">A</span> }] as const, t.setTextSize))}
        {t.setSurfaces && row("Workspace panels", "Solid colour-codes each area. Glow is the softer, lit look.",
          seg("Workspace panels", t.surfaces, [{ v: "solid", label: "Solid" }, { v: "glow", label: "Glow" }] as const, t.setSurfaces))}
        {t.setContrast && row("Contrast", "More makes secondary text and borders stronger.",
          seg("Contrast", t.contrast, [{ v: "standard", label: "Standard" }, { v: "more", label: "More" }] as const, t.setContrast))}
      </div>

      <div className="rounded-[16px] p-4 space-y-1.5" style={{ background: "var(--sos-canvas, var(--sos-surface-2))", border: "1px solid var(--sos-border)" }} aria-label="Preview sample">
        <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>JOS-P3 · Opening — diya lit at dusk</p>
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Secondary text: slow dolly-in, warm tungsten key, teal sky.</p>
        <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Quiet metadata · Seedance 2.5 · 21:9 · 8s</p>
        <div className="flex gap-2 pt-1.5">
          <span className="px-3 h-8 rounded-full inline-flex items-center text-[12.5px] font-semibold" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}>Primary action</span>
          <span className="px-3 h-8 rounded-full inline-flex items-center text-[12.5px] font-semibold" style={{ background: "var(--sos-surface)", color: "var(--sos-primary)", border: "1px solid var(--sos-border)" }}>Secondary</span>
        </div>
      </div>

      <AnimatePresence>
        {dirty && (
          <motion.div role="status" aria-live="polite" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
            className="sticky bottom-[calc(88px+env(safe-area-inset-bottom))] md:bottom-4 z-10 flex flex-wrap items-center gap-2 justify-between rounded-[16px] p-3 pl-4"
            style={{ background: "var(--sos-surface)", border: "1px solid var(--sos-border)", boxShadow: "0 10px 30px rgba(0,0,0,.18)" }}>
            <span className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Previewing a new look</span>
            <span className="flex gap-2">
              <button type="button" onClick={() => themeChange(() => restore(saved), root())} className="px-4 h-10 rounded-full text-[13px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>Cancel</button>
              <button type="button" onClick={() => setSaved(look)} className="px-4 h-10 rounded-full text-[13px] font-semibold" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }}>Apply</button>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
