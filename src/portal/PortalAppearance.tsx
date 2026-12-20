import React from "react";
import { MotionConfig } from "motion/react";
import {
  AuraBackdrop, FX_PREFS, ThemeCtx, useFxQuality, useStoredFlag, useStoredString,
  type FxPref, type ThemeId,
} from "../studio-os/aura";
import { usePointerGlow } from "../studio-os/motion";

// The legacy portal persisted "false" even when the user had never made a choice.
// Use new keys for the appearance rollout, then retain each explicit preference.
const KEY = "tcs_client_portal_appearance";
export const DEFAULT_PORTAL_THEME: ThemeId = "volt";

export function PortalAppearance({ children }: React.PropsWithChildren) {
  // Fixed brand: every client sees the studio's palette. Light/dark, aura and effects remain the client's choice.
  const theme = DEFAULT_PORTAL_THEME;
  const setTheme = React.useCallback((_t: ThemeId) => {}, []);
  const [dark, toggleDark] = useStoredFlag(`${KEY}_dark`, true);
  const [aura, toggleAura] = useStoredFlag(`${KEY}_aura`, true);
  const [fx, setFx] = useStoredString<FxPref>(`${KEY}_fx`, "auto", FX_PREFS);
  const { level: fxLevel, reason: fxReason } = useFxQuality(fx);
  usePointerGlow(".client-workspace");
  const auraOn = aura && fxLevel !== "off";
  return (
    <ThemeCtx.Provider value={{ theme, setTheme, lockTheme: true, dark, toggleDark, aura, toggleAura, fx, setFx, fxLevel, fxReason }}>
      <MotionConfig reducedMotion="user">
        <div data-sos-theme={theme} data-sos-fx={fxLevel} className={`studio-os-root client-workspace${dark ? " studio-os-dark" : ""}${auraOn ? " studio-os-aura" : ""}`}>
          <AuraBackdrop on={auraOn} />
          {children}
        </div>
      </MotionConfig>
    </ThemeCtx.Provider>
  );
}
