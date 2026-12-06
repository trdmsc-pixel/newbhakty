import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PortalAppearance } from "../src/portal/PortalAppearance";
import { ThemeSwitch, THEMES, useTheme } from "../src/studio-os/aura";

function renderWith(initial: Record<string, string> = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem(key: string) { return initial[key] ?? null; },
  } });
  const AppearanceProbe = () => {
    const { theme, fx, dark, aura, setTheme, setFx } = useTheme();
    assert.equal(typeof setTheme, "function");
    assert.equal(typeof setFx, "function");
    return <output>{`${theme}:${dark}:${aura}:${fx}`}</output>;
  };
  try { return renderToStaticMarkup(<PortalAppearance><ThemeSwitch compact size="md" /><AppearanceProbe /></PortalAppearance>); }
  finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

test("new portal starts in the real Volt Noir palette, dark with Aura and Auto effects", () => {
  assert.equal(THEMES.find((theme) => theme.id === "volt")?.name, "Volt Noir");
  const page = renderWith({ tcs_portal_dark: "false", tcs_portal_aura: "false", tcs_studio_os_theme: "yamuna" });
  assert.match(page, /data-sos-theme="volt"/);
  assert.match(page, /client-workspace studio-os-dark studio-os-aura/);
  assert.match(page, /volt:true:true:auto/);
  assert.match(page, /aria-label="Theme &amp; aura"/);
  assert.match(page, /class="sos-aura-bg"/);
});

test("remembered client choices override initial theme and stay independent of Studio OS", () => {
  const page = renderWith({
    tcs_client_portal_appearance_theme: "liquid",
    tcs_client_portal_appearance_dark: "false",
    tcs_client_portal_appearance_aura: "false",
    tcs_client_portal_appearance_fx: "off",
    tcs_studio_os_theme: "volt",
  });
  assert.match(page, /data-sos-theme="liquid" data-sos-fx="off"/);
  assert.match(page, /liquid:false:false:off/);
  assert.doesNotMatch(page, /studio-os-dark|studio-os-aura|sos-aura-bg/);
});

test("invalid stored values fall back safely to default", () => {
  const page = renderWith({ tcs_client_portal_appearance_theme: "invalid", tcs_client_portal_appearance_dark: "invalid" });
  assert.match(page, /volt:true:true:auto/);
});
