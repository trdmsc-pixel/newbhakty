import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_THEME, STUDIO_COLOURS, THEMES, STUDIO_THEMES, STUDIO_THEME_IDS, THEME_IDS } from "../src/studio-os/aura";
import { readFileSync } from "node:fs";

test("Cutroom is opt-in and the original palettes stay unchanged", () => {
  assert.deepEqual(THEMES.map(t=>t.id), ["signal","liquid","volt","yamuna"]);
  // Two Studio OS-only themes, each its own entry; the shared catalog follows untouched.
  assert.deepEqual(STUDIO_THEMES.filter(t=>!["cutroom","cutting","callboard"].includes(t.id)), THEMES);
  assert.equal(STUDIO_THEME_IDS.filter(id=>id==="cutting").length,1);
  assert.ok(!THEME_IDS.some(id=>String(id)==="cutting"));
  assert.equal(STUDIO_THEME_IDS.filter(id=>id==="cutroom").length,1);
  assert.ok(!THEME_IDS.some(id=>String(id)==="cutroom"));
});
test("the Studio workspace has three colours and a removed theme falls back to one of them", () => {
  assert.deepEqual([...STUDIO_COLOURS],["liquid","volt","yamuna"]);
  assert.ok((STUDIO_COLOURS as readonly string[]).includes(DEFAULT_THEME));
  assert.ok(!STUDIO_THEME_IDS.some(id=>["nebula","saffron"].includes(String(id))));
});
test("Cutroom's Workspace styling is theme-scoped", () => {
  const css=readFileSync(new URL("../src/studio-os/cutroom.css",import.meta.url),"utf8");
  assert.ok(css.includes('[data-sos-theme="cutroom"] .sos-workspace-wide'));
  assert.ok(css.includes('position: static !important'));
  assert.ok(css.includes('width: min(100%, calc(min(900px, 72vh)'));
  assert.ok(css.includes('min-width: 44px; min-height: 44px'));
});
