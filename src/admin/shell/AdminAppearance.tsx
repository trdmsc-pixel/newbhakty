import React, { useEffect, useState } from "react";
import { Check, Moon, Monitor, Sparkles, Sun } from "lucide-react";
import { FX_PREFS, STUDIO_THEME_IDS, THEMES, useFxQuality, useStoredFlag, useStoredString, type ThemeId } from "../../studio-os/aura";
import "../../studio-os/studio-os.css";
import "../../studio-os/themes.css";
import "../../studio-os/liquid-glass.css";
import "../../studio-os/theme-fx.css";
import "../../studio-os/prism.css";
import "../../studio-os/signal.css";
import "./adminAppearance.css";

const MODES = ["light", "dark", "system"] as const;
const modeLabel = { light:"Light", dark:"Dark", system:"System" };
const fxLabel = { auto:"Auto", full:"Full", lite:"Light", off:"Off" };
export function useAdminAppearance() {
  const [theme, setTheme] = useStoredString<ThemeId>("tcs_admin_studio_theme", "volt", STUDIO_THEME_IDS);
  const legacyMode = (() => { try { return localStorage.getItem("tcs_admin_volt_dark") === "false" ? "light" : "dark"; } catch { return "dark"; } })();
  const [mode, setMode] = useStoredString("tcs_admin_studio_mode", legacyMode, MODES);
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const legacyAura = (()=>{try{return localStorage.getItem("tcs_admin_volt_glass")==="true";}catch{return false;}})();
  const [aura, toggleAura] = useStoredFlag("tcs_admin_studio_aura", legacyAura);
  const [fx, setFx] = useStoredString("tcs_admin_studio_fx", "auto", FX_PREFS);
  const quality = useFxQuality(fx);
  const requestedDark = mode === "dark" || mode === "system" && prefersDark;
  const dark = theme === "signal" || requestedDark;
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const change = () => setPrefersDark(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return {
    theme,setTheme,mode,setMode,dark,requestedDark,aura,toggleAura,fx,setFx,quality,
    attributes: { "data-sos-theme": theme, "data-sos-fx": quality.level },
    className: `tcs-admin tcs-admin-studio studio-os-root ${dark ? "tcs-admin-dark studio-os-dark" : ""} ${aura && quality.level !== "off" ? "studio-os-aura a-admin-glass" : ""}`,
  };
}

export type AdminAppearanceState = ReturnType<typeof useAdminAppearance>;

export function AdminAppearance({ appearance }: { appearance: AdminAppearanceState }) {
  const { theme,setTheme,mode,setMode,requestedDark,aura,toggleAura,fx,setFx,quality } = appearance;
  return <div className="a-admin-appearance-grid">
    <section className="a-publish-panel a-admin-appearance-panel" aria-labelledby="admin-theme-heading">
      <div><h2 id="admin-theme-heading">Colour theme</h2><p>Uses Studio OS palettes. Volt Noir is the default. These settings stay on this device and do not change the live website.</p></div>
      <div className="a-admin-theme-grid" role="group" aria-label="Colour theme">
        {THEMES.map((t)=>{
          const isDark = t.id==="signal" || requestedDark;
          const preview = isDark ? t.prev.d : t.prev.l;
          return <button type="button" key={t.id} onClick={()=>setTheme(t.id)} aria-pressed={theme===t.id} data-admin-palette={t.id}
            className="a-admin-theme-option">
            <span aria-hidden="true" className="a-admin-theme-thumb" style={{ background: preview.bg,borderColor:preview.line }}>
              <span style={{ background:preview.card,borderColor:preview.line }}><i style={{background:preview.line}}/><b style={{background:preview.fill}}/><b style={{background:preview.acc}}/></span>
            </span>
            <span className="a-admin-theme-name">{t.name}{theme===t.id && <Check size={14} aria-hidden="true"/>}</span>
            <small>{t.note}</small>
          </button>;
        })}
      </div>
    </section>
    <section className="a-publish-panel a-admin-appearance-panel" aria-labelledby="admin-mode-heading">
      <div><h2 id="admin-mode-heading">Display</h2><p>{theme==="signal" ? "Signal Deck uses its dark console palette. Your Light, Dark or System preference applies again when you select another palette." : "Use Light, Dark or match your system."}</p></div>
      <div className="a-admin-studio-segments" role="group" aria-label="Display mode">
        {MODES.map(m=><button type="button" className="sos-pill-btn" key={m} aria-pressed={mode===m} disabled={theme==="signal"} onClick={()=>setMode(m)}>
          {m==="light" ? <Sun size={14}/> : m==="dark" ? <Moon size={14}/> : <Monitor size={14}/>} {modeLabel[m]}
        </button>)}
      </div>
    </section>
    <section className="a-publish-panel a-admin-appearance-panel" aria-labelledby="admin-effects-heading">
      <div><h2 id="admin-effects-heading">Glow & effects</h2><p>Same glow as Studio OS. Light keeps the accents without animated Aura; Off removes glow.</p></div>
      <div className="a-admin-studio-segments" role="group" aria-label="Effects quality">
        {FX_PREFS.map(f=><button type="button" className="sos-pill-btn" key={f} aria-pressed={fx===f} onClick={()=>setFx(f)}>{fxLabel[f]}</button>)}
      </div>
      <button type="button" className="a-publish-secondary sos-pill-btn border" aria-pressed={aura} disabled={fx==="off"} onClick={toggleAura}>
        <Sparkles size={14} aria-hidden="true"/> Aura {aura ? "on" : "off"}
      </button>
      {fx==="auto" && <small>Auto is using {fxLabel[quality.level]} effects on this device.</small>}
    </section>
  </div>;
}
