import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = (filename) => readFileSync(new URL(`../src/studio-os/${filename}`, import.meta.url), "utf8");
const base = css("studio-os.css");
const themed = css("themes.css");
const liquid = css("liquid-glass.css");
const blocks = (s, selector) => [...s.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter(([, rule]) => rule.trim() === selector).map(([, , props]) => props).join(";");
function getTokens(selector, s) {
  return Object.fromEntries([...blocks(s, selector).matchAll(/(--sos-[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([, key, colour]) => [key, colour]));
}
const solid = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, ratio) => a.map((v, i) => v * ratio + b[i] * (1 - ratio));
const lum = (a) => a.map(v => v / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const propMix = (token, first = "canvas") => Number(base.match(new RegExp(`--sos-chat-${token}: color-mix\\(in srgb, var\\(--sos-${first}\\) (\\d+)%`))[1]) / 100;

for (const theme of ["volt", "liquid", "nebula", "saffron", "yamuna"]) for (const dark of [false, true]) {
  test(`${theme} ${dark ? "dark" : "light"} chat text, times, ticks, typing and fallback reach 4.5:1`, () => {
    const mode = dark ? ".studio-os-dark" : "";
    const key = `[data-sos-theme="${theme}"]`;
    const specific = theme === "liquid" ? liquid : themed;
    const tokens = {
      ...getTokens(".studio-os-root", base), ...getTokens(".studio-os-root", themed),
      ...getTokens(".studio-os-root" + mode, base), ...getTokens(".studio-os-root" + mode, themed),
      ...getTokens(".studio-os-root" + key, specific),
      ...getTokens(".studio-os-root" + mode + key, specific),
      ...getTokens(".studio-os-root" + key + mode, specific),
    };
    const canvas = solid(tokens["--sos-canvas"]);
    const main = solid(tokens["--sos-text-1"]);
    const meta = mix(solid(tokens["--sos-text-2"]), main, propMix("meta", "text-2"));
    const accent = solid(tokens["--sos-primary"]);
    const read = solid(getTokens(dark ? ".studio-os-dark .sos-chat-readable" : ".sos-chat-readable", base)["--sos-chat-read"]);
    const backgrounds = [canvas, mix(canvas, main, propMix("in")), mix(canvas, accent, propMix("out"))];
    for (const bg of backgrounds) for (const [label, colour] of [["message", main], ["metadata", meta], ["read/typing", read]]) {
      const c = contrast(colour, bg);
      assert.ok(c >= 4.5, `${label}: ${c.toFixed(2)}:1`);
    }
  });
}
