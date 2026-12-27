import React from "react";
import { MotionConfig } from "motion/react";
import {
  AuraBackdrop, FX_PREFS, STUDIO_THEME_IDS, ThemeCtx, useFxQuality, useStoredFlag, useStoredString, useThemeFont,
  type FxPref, type ThemeId,
  isMatte,
} from "../studio-os/aura";
import { usePointerGlow } from "../studio-os/motion";

// The legacy portal persisted "false" even when the user had never made a choice.
// Use new keys for the appearance rollout, then retain each explicit preference.
const KEY = "tcs_client_portal_appearance";
export const DEFAULT_PORTAL_THEME: ThemeId = "cutting";

export function PortalAppearance({ children }: React.PropsWithChildren) {
  // Every client starts on Light Table and may pick any Studio OS theme; the layout is the same in all of them.
  const [theme, setTheme] = useStoredString<ThemeId>(`${KEY}_theme`, DEFAULT_PORTAL_THEME, STUDIO_THEME_IDS);
  useThemeFont(theme);
  const [darkPick, toggleDark] = useStoredFlag(`${KEY}_dark`, true);
  const dark = darkPick || theme === "signal"; // Signal Deck is a dark console
  const [aura, toggleAura] = useStoredFlag(`${KEY}_aura`, true);
  const [fx, setFx] = useStoredString<FxPref>(`${KEY}_fx`, "auto", FX_PREFS);
  const { level: fxLevel, reason: fxReason } = useFxQuality(fx);
  usePointerGlow(".client-workspace");
  const auraOn = aura && !isMatte(theme) && fxLevel !== "off";
  return (
    <ThemeCtx.Provider value={{ theme, setTheme, allowPrism: true, sameLayout: true, dark, toggleDark, aura, toggleAura, fx, setFx, fxLevel, fxReason }}>
      <MotionConfig reducedMotion="user">
        <div data-sos-theme={theme} data-sos-fx={fxLevel} className={`studio-os-root client-workspace${dark ? " studio-os-dark" : ""}${auraOn ? " studio-os-aura" : ""}`}>
          <AuraBackdrop on={auraOn} />
          {children}
        </div>
      </MotionConfig>
    </ThemeCtx.Provider>
  );
}
