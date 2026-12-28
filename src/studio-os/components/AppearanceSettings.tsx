import React, { useEffect, useRef, useState } from "react";
import { Check, Moon, Palette, Sun } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type TableColour, isMatte, STUDIO_THEMES, FX_PREFS, TouchSwitch, WorkspacePicker, themeChange, useTheme, type Contrast, type Surfaces, type Density, type FxPref, type Relief, type TextSize, type ThemeId } from "../aura";
import { FontPicker, SIZES, SUBSIZES, WEIGHTS, type TypeLook, type TypeLooks } from "../type/type";

type Look = { theme?: ThemeId; tableColour?: TableColour; dark: boolean; aura: boolean; fx?: FxPref; density?: Density; textSize?: TextSize; contrast?: Contrast; surfaces?: Surfaces; relief?: Relief; type?: TypeLooks };

const same = (a: Look, b: Look) =>
  a.theme === b.theme && a.tableColour === b.tableColour && a.dark === b.dark && a.aura === b.aura && a.fx === b.fx && a.density === b.density && a.textSize === b.textSize && a.contrast === b.contrast && a.surfaces === b.surfaces && a.relief === b.relief && JSON.stringify(a.type || {}) === JSON.stringify(b.type || {});

/** Settings → Appearance. Every change previews live on the whole app; Apply keeps it, Cancel (or leaving the page)
 *  restores the look you had when you opened Settings. */
export const AppearanceSettings: React.FC = () => {
  const t = useTheme();
  const look: Look = { theme: t.theme, tableColour: t.tableColour, dark: t.dark, aura: t.aura, fx: t.fx, density: t.density, textSize: t.textSize, contrast: t.contrast, surfaces: t.surfaces, relief: t.relief, type: t.type };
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
    if (to.tableColour && to.tableColour !== now.tableColour) c.setTableColour?.(to.tableColour);
    if (to.dark !== now.dark) c.toggleDark();
    if (to.aura !== now.aura) c.toggleAura();
    if (to.fx && to.fx !== now.fx) c.setFx?.(to.fx);
    if (to.density && to.density !== now.density) c.setDensity?.(to.density);
    if (to.textSize && to.textSize !== now.textSize) c.setTextSize?.(to.textSize);
    if (to.contrast && to.contrast !== now.contrast) c.setContrast?.(to.contrast);
    if (to.surfaces && to.surfaces !== now.surfaces) c.setSurfaces?.(to.surfaces);
    if (to.relief && to.relief !== now.relief) c.setRelief?.(to.relief);
    if (JSON.stringify(to.type || {}) !== JSON.stringify(now.type || {})) c.setType?.(to.type || {});
  };
  // Leaving Settings without Apply puts the previous look back.
  useEffect(() => () => { if (!same(lookRef.current, savedRef.current)) restore(savedRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const root = () => rootRef.current?.closest(".studio-os-root") || null;
  const deck = t.theme === "signal";
  const type: TypeLook = (t.theme && t.type?.[t.theme]) || {};
  const place = STUDIO_THEMES.find((x) => x.id === t.theme)?.name || "this workspace";
  const setType = (part: Partial<TypeLook>) => {
    const next = JSON.parse(JSON.stringify({ ...type, ...part })) as TypeLook, all = { ...t.type };
    if (Object.keys(next).length) all[t.theme!] = next; else delete all[t.theme!];
    t.setType?.(all);
  };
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
        <WorkspacePicker wide root={root} />
      )}

      <TouchSwitch root={root} />

      <div className="space-y-4">
        {row("Mode", deck ? "Signal Deck is always a dark console." : "Light or dark, per device.",
          seg("Mode", t.dark || deck ? "dark" : "light", [{ v: "light", label: <><Sun className="w-4 h-4" />Light</> }, { v: "dark", label: <><Moon className="w-4 h-4" />Dark</> }] as const,
            (v) => (v === "dark") !== t.dark && themeChange(t.toggleDark, root()), deck))}
        {!isMatte(t.theme) && row("Aura background", t.theme === "cutroom" ? "Cutroom stays matte; your aura setting returns in other themes." : "Soft glow behind glass panels.",
          seg("Aura background", t.aura ? "on" : "off", [{ v: "off", label: "Off" }, { v: "on", label: "On" }] as const, (v) => (v === "on") !== t.aura && themeChange(t.toggleAura, root())))}
        {t.setFx && row("Effects", t.fx === "auto" ? `Auto picks ${t.fxLevel === "full" ? "Full" : "Light"}${t.fxReason ? ` (${t.fxReason})` : ""} for this device.` : "Glass blur, cursor light and glow.",
          seg("Effects", t.fx, FX_PREFS.map((v) => ({ v, label: v === "auto" ? "Auto" : v === "full" ? "Full" : v === "lite" ? "Light" : "Off" })), t.setFx))}
        {t.setDensity && row("Density", "Tightest fits the most on a tablet or phone.",
          seg("Density", t.density, [{ v: "comfortable", label: "Comfortable" }, { v: "compact", label: "Compact" }, { v: "tight", label: "Tight" }, { v: "tightest", label: "Tightest" }] as const, t.setDensity))}
        {t.setTextSize && row("Text size", "Scales the page content; menus keep their size.",
          seg("Text size", t.textSize, [{ v: "xs", label: <span className="text-[10px]" aria-label="Smallest">A</span> }, { v: "s", label: <span className="text-[12px]">A</span> }, { v: "m", label: <span className="text-[14px]">A</span> }, { v: "l", label: <span className="text-[16px]">A</span> }, { v: "xl", label: <span className="text-[18px]">A</span> }] as const, t.setTextSize))}
        {t.setRelief && row("3D effect", t.relief === "auto" ? (isMatte(t.theme) || t.theme === "cutroom" ? "Auto uses depth in this workspace." : "Auto keeps this workspace's own look.") : "Panels and buttons, in every workspace.",
          seg("3D effect", t.relief, [{ v: "auto", label: "Auto" }, { v: "depth", label: "Depth" }, { v: "raised", label: "Raised" }, { v: "flat", label: "Off" }] as const, t.setRelief))}
        {t.setSurfaces && row("Workspace panels", "Solid colour-codes each area. Glow is the softer, lit look.",
          seg("Workspace panels", t.surfaces, [{ v: "solid", label: "Solid" }, { v: "glow", label: "Glow" }] as const, t.setSurfaces))}
        {t.setContrast && row("Contrast", "More makes secondary text and borders stronger.",
          seg("Contrast", t.contrast, [{ v: "standard", label: "Standard" }, { v: "more", label: "More" }] as const, t.setContrast))}
      </div>

      {t.setType && t.theme && (
        <div className="space-y-4">
          <div className="pt-2">
            <h3 className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Fonts in {place}</h3>
            <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Each workspace keeps its own. Change the workspace above to set another</p>
          </div>
          {row("Text font", "Everything you read and press.", <FontPicker key={"t" + t.theme} label="Text font" value={type.text} own="Workspace's own" pick={(text) => setType({ text })} />)}
          {row("Heading font", type.text && !type.title ? "Follows the text font until you choose one." : "Page and section titles.", <FontPicker key={"h" + t.theme} label="Heading font" value={type.title} own={type.text ? "Same as text" : "Workspace's own"} pick={(title) => setType({ title })} />)}
          {([["head", "Headings"], ["sub", "Subheadings"], ["body", "Body text"]] as const).map(([k, name]) => <React.Fragment key={k}>{row(name, k === "head" ? "Page and section titles." : k === "sub" ? "Card titles, names and labels." : "Paragraphs, lists and fields.",
            seg(name, type[k] || "auto", WEIGHTS.map((v) => ({ v, label: <span style={{ fontWeight: v === "lighter" ? 400 : v === "bolder" ? 700 : 500 }}>{v === "lighter" ? "Less bold" : v === "bolder" ? "Bold" : "Normal"}</span> })), (v) => setType({ [k]: v === "auto" ? undefined : v })))}</React.Fragment>)}
          {row("Heading size", "Fits itself to phone, tablet and desktop.",
            seg("Heading size", type.size || "auto", SIZES.map((v) => ({ v, label: v === "s" ? "Small" : v === "l" ? "Large" : "Normal" })), (v) => setType({ size: v === "auto" ? undefined : v })))}
          {row("Subheading size", "Card titles, names and labels.",
            seg("Subheading size", type.subsize || "auto", SUBSIZES.map((v) => ({ v, label: <span style={{ fontSize: { xs: 11, s: 13, auto: 15, l: 17, xl: 19 }[v] }} aria-label={{ xs: "Smallest", s: "Small", auto: "Normal", l: "Large", xl: "Largest" }[v]}>A</span> })), (v) => setType({ subsize: v === "auto" ? undefined : v })))}
        </div>
      )}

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
