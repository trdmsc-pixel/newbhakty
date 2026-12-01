/**
 * Shared light / dark / aura theme pieces for Studio OS and the client portal —
 * the same look and toggle the admin has (drifting colour aura behind glass panels).
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Moon, Sparkles, Sun } from "lucide-react";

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

export interface ThemeState {
  dark: boolean;
  aura: boolean;
  toggleDark: () => void;
  toggleAura: () => void;
}
export const ThemeCtx = createContext<ThemeState>({ dark: false, aura: false, toggleDark: () => {}, toggleAura: () => {} });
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

/** Sun · Moon · Sparkles pill — same control as the admin. */
export const ThemeSwitch: React.FC<{ size?: "sm" | "md"; className?: string }> = ({ size = "sm", className = "" }) => {
  const { dark, aura, toggleDark, toggleAura } = useTheme();
  const box = size === "md" ? "w-9 h-9" : "w-7 h-7";
  const ico = size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";
  const btn = (active: boolean, onClick: () => void, label: string, icon: React.ReactNode) => (
    <button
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
  return (
    <div className={`inline-flex items-center p-1 rounded-full sos-theme-pill ${className}`} style={{ background: "var(--sos-surface-2)" }}>
      {btn(!dark, () => dark && toggleDark(), "Light mode", <Sun className={ico} />)}
      {btn(dark, () => !dark && toggleDark(), "Dark mode", <Moon className={ico} />)}
      <span className="w-px h-4 mx-0.5" style={{ background: "var(--sos-border)" }} />
      {btn(aura, toggleAura, aura ? "Aura background: on" : "Aura background: off", <Sparkles className={ico} />)}
    </div>
  );
};
