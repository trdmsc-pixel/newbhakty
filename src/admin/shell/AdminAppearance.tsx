import React, { useEffect, useState } from "react";
import { Check, Monitor, Moon, Sparkles, Sun } from "lucide-react";
import { FX_PREFS, STUDIO_THEME_IDS, THEMES, useFxQuality } from "../../studio-os/aura";
import "../../studio-os/studio-os.css";
import "../../studio-os/themes.css";
import "../../studio-os/liquid-glass.css";
import "../../studio-os/theme-fx.css";
import "../../studio-os/prism.css";
import "../../studio-os/signal.css";
import "./adminAppearance.css";

const storage = "tcs_admin_appearance_v1";
const modes = ["light", "dark", "system"] as const;
const densities = ["comfortable", "compact"] as const;
const sizes = ["small", "regular", "large", "larger"] as const;
const contrasts = ["standard", "more"] as const;
const labels = {light:"Light", dark:"Dark", system:"System", auto:"Auto", full:"Full", lite:"Reduced", off:"Off",
  comfortable:"Comfortable", compact:"Compact", small:"S", regular:"M", large:"L", larger:"XL", standard:"Standard", more:"More"};

function readPreferences() {
  const get = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
  let record: Record<string,unknown> = {};
  try { record = JSON.parse(get(storage) || "{}") ?? {}; } catch { /* use legacy preferences */ }
  function pick<T extends string>(key: string, options: readonly T[], fallback: T): T {
    const value = record[key] ?? get("tcs_admin_studio_" + key);
    return options.find(option => option === value) ?? fallback;
  }
  return {
    theme: pick("theme", STUDIO_THEME_IDS, "volt"),
    mode: pick("mode", modes, get("tcs_admin_volt_dark") === "false" ? "light" : "dark"),
    aura: typeof record.aura === "boolean" ? record.aura : (get("tcs_admin_studio_aura") ?? get("tcs_admin_volt_glass")) === "true",
    fx: pick("fx", FX_PREFS, "auto"),
    density: pick("density", densities, "comfortable"),
    size: pick("size", sizes, "regular"),
    contrast: pick("contrast", contrasts, "standard"),
  };
}

export function useAdminAppearance() {
  const [saved, save] = useState(readPreferences);
  const [preview, setPreview] = useState(saved);
  const [error, setError] = useState(false);
  const [prefersDark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [reduce, setReduce] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const color = matchMedia("(prefers-color-scheme: dark)");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { setDark(color.matches); setReduce(motion.matches); };
    color.addEventListener("change",sync);
    motion.addEventListener("change",sync);
    return () => { color.removeEventListener("change",sync); motion.removeEventListener("change",sync); };
  }, []);
  const { theme, mode, fx, aura, density, size, contrast } = preview;
  const quality = useFxQuality(fx);
  const level = reduce && quality.level === "full" ? "lite" : quality.level;
  const dark = mode === "dark" || (mode === "system" && prefersDark);
  const dirty = JSON.stringify(saved) !== JSON.stringify(preview);
  const cancel = () => { setPreview(saved); setError(false); };
  const apply = () => {
    try { localStorage.setItem(storage, JSON.stringify(preview)); save(preview); setError(false); }
    catch { setError(true); }
  };
  return {
    preview, dirty, error, apply, cancel, dark, level, aura, reduce,
    change: (patch: Partial<typeof preview>) => setPreview(prev => ({ ...prev, ...patch })),
    attributes: { "data-sos-theme": theme, "data-sos-fx": level, "data-density": density, "data-size": size, "data-contrast": contrast },
    className: `tcs-admin tcs-admin-studio studio-os-root ${dark ? "tcs-admin-dark studio-os-dark" : ""} ${aura && level !== "off" ? "studio-os-aura a-admin-glass" : ""}`,
  };
}

export type AdminAppearanceState = ReturnType<typeof useAdminAppearance>;

export function AdminAppearance({ appearance }: { appearance: AdminAppearanceState }) {
  const {preview, dirty, error, change, apply, cancel, dark, level} = appearance;
  const {theme, aura, fx} = preview;
  function segments(key: Exclude<keyof typeof preview, "aura"|"theme">, title: string, options: readonly (keyof typeof labels)[]) {
    return <div className="a-display-row">
      <h3>{title}</h3>
      <div className="a-admin-studio-segments" role="group" aria-label={title}>
        {options.map(value => <button type="button" key={value} aria-pressed={preview[key] === value}
          title={key==="size" ? value : undefined} onClick={() => change({[key]:value})}>
          {value==="light" ? <Sun size={15}/> : value==="dark" ? <Moon size={15}/> : value==="system" ? <Monitor size={15}/> : null}
          {labels[value]}
        </button>)}
      </div>
    </div>;
  }
  return <div className="a-admin-appearance-grid" onKeyDown={e=>{if(e.key==="Escape" && dirty) cancel();}}>
    <section className="a-publish-panel a-admin-appearance-panel" aria-label="Colour theme">
      <h2>Colour theme</h2>
      <div className="a-admin-theme-grid" role="group" aria-label="Colour theme">
        {THEMES.map(t=>{
          const palette = dark ? t.prev.d : t.prev.l;
          return <button type="button" key={t.id} onClick={()=>change({theme:t.id})} aria-pressed={theme===t.id}
            data-admin-palette={t.id} className="a-admin-theme-option" title={t.note}>
            <span aria-hidden="true" className="a-admin-theme-thumb" style={{background:!dark && t.id==="signal"?"#fff8ea":palette.bg,borderColor:palette.line}}>
              <span style={{background:palette.card,borderColor:palette.line}}><i style={{background:palette.line}}/><b style={{background:palette.fill}}/><b style={{background:palette.acc}}/></span>
            </span>
            <span className="a-admin-theme-name">{t.name}{theme===t.id && <Check size={15}/>}</span>
          </button>;
        })}
      </div>
      {segments("mode","Display mode",modes)}
    </section>
    <section className="a-publish-panel a-admin-appearance-panel" aria-label="Display preferences">
      <div className="a-display-row"><h2>Effects & readability</h2>
        <button type="button" className="a-publish-secondary" role="switch" aria-label="Aura" aria-checked={aura && level!=="off"}
          disabled={fx==="off"} onClick={()=>change({aura:!aura})}><Sparkles size={15}/> Aura {aura && level!=="off" ? "on":"off"}</button>
      </div>
      {segments("fx","Effects",FX_PREFS)}
      {segments("density","Density",densities)}
      {segments("size","Text size",sizes)}
      {segments("contrast","Contrast",contrasts)}
      <small>Active effects · {labels[level]}{appearance.reduce && " · Reduced motion"}</small>
    </section>
    <div className="a-appearance-actions">
      <span role="status">{error ? "Device storage unavailable. Changes are in preview." : dirty ? "Live preview · Unsaved" : "Website admin only · This device"}</span>
      <button type="button" className="a-publish-secondary" disabled={!dirty} onClick={cancel}>Cancel</button>
      <button type="button" className="a-publish-primary" disabled={!dirty} onClick={apply}>Apply</button>
    </div>
  </div>;
}
