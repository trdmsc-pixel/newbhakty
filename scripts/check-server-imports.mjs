// Vercel runs the server as native ES modules: every relative import needs an explicit
// extension (".js"), or the whole API crashes at start-up. Fail the build instead.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

const root = process.cwd();
const seen = new Set();
const bad = [];
const resolve = (base, spec) => {
  const p = normalize(join(dirname(base), spec));
  for (const c of [p, p.endsWith(".js") ? p.slice(0, -3) + ".ts" : null, p + ".ts", p + ".tsx", p.endsWith(".js") ? p.slice(0, -3) + ".tsx" : null, join(p, "index.ts")]) if (c && existsSync(c) && !c.endsWith("/")) return c;
  return null;
};
const walk = (f) => {
  if (seen.has(f)) return;
  seen.add(f);
  const src = readFileSync(f, "utf8");
  const re = /^\s*(?:import|export)\s+(?!type\b)[^;]*?\s+from\s+["'](\.{1,2}\/[^"']+)["']/gm;
  for (const m of src.matchAll(re)) {
    const spec = m[1];
    if (!/\.(js|mjs|cjs|json)$/.test(spec)) bad.push(`${relative(root, f)} → "${spec}"`);
    const r = resolve(f, spec);
    if (r && /\.tsx?$/.test(r)) walk(r);
  }
};
walk(join(root, "server.ts"));
if (bad.length) {
  console.error(`\n✖ Server imports missing a file extension (would crash on Vercel):\n  ${bad.join("\n  ")}\n`);
  process.exit(1);
}
console.log(`✓ server imports OK (${seen.size} files)`);
