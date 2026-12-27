/** The Workspace part of Settings: what new prompts start with, how AIs show themselves, and the phone layout. */
import React, { useState } from "react";
import { useMedia } from "../useMedia";
import { SettingsView } from "./WorkspaceDeck";

const PHONE_DENSITIES = ["compact", "comfortable", "roomy"] as const;
const PHONE_TEXT_SIZES = ["small", "default", "large"] as const;
const phonePref = <T extends string,>(key: string, choices: readonly T[], fallback: T): T => {
  try { const v = localStorage.getItem(key); return choices.find((x) => x === v) ?? fallback; }
  catch { return fallback; }
};
export function usePhoneWorkspacePrefs() {
  const [density, setDensityRaw] = useState(() => phonePref("sos-ws-phone-density", PHONE_DENSITIES, "comfortable"));
  const [textSize, setTextSizeRaw] = useState(() => phonePref("sos-ws-phone-text", PHONE_TEXT_SIZES, "default"));
  return {
    density, textSize,
    setDensity(value: typeof density) { setDensityRaw(value); try { localStorage.setItem("sos-ws-phone-density", value); } catch {} },
    setTextSize(value: typeof textSize) { setTextSizeRaw(value); try { localStorage.setItem("sos-ws-phone-text", value); } catch {} },
  };
}
const PhoneWorkspaceAppearance: React.FC<{ prefs: ReturnType<typeof usePhoneWorkspacePrefs> }> = ({ prefs }) => (
  <section className="sos-card sos-ws-phone-appearance" aria-labelledby="sos-ws-phone-appearance-title">
    <h2 id="sos-ws-phone-appearance-title">Phone layout</h2>
    <p>Only affects Workspace on this device. Tap targets keep their size.</p>
    <label>Spacing
      <select value={prefs.density} onChange={(e) => prefs.setDensity(e.target.value as typeof prefs.density)}>
        <option value="compact">Compact</option><option value="comfortable">Comfortable</option><option value="roomy">Roomy</option>
      </select>
    </label>
    <label>Text size
      <select value={prefs.textSize} onChange={(e) => prefs.setTextSize(e.target.value as typeof prefs.textSize)}>
        <option value="small">Small</option><option value="default">Default</option><option value="large">Large</option>
      </select>
    </label>
    <output>Preview: Your prompt text looks like this.</output>
  </section>
);

export const WorkspaceSettings: React.FC<{ toast: (m: string, k?: any) => void }> = ({ toast }) => {
  const phone = useMedia("(max-width: 767px)"), prefs = usePhoneWorkspacePrefs();
  return <div className="space-y-4">{phone && <PhoneWorkspaceAppearance prefs={prefs} />}<SettingsView toast={toast} /></div>;
};
