/**
 * Runway MCP (mcp.runwayml.com) — read from Runway's own words, not guessed.
 *
 *  • Models: the MODELS tables in generate_video / generate_image (`model` field), the "MODEL NAMES" lists for labels,
 *    per-model resolutions, ratios, durations and reference limits, filtered to what `whoami` says this workspace can run.
 *  • Prices: the per-model "credits/s" (video) and "credits/image" (image) rates Runway publishes in those descriptions.
 *  • Balance: whoami → credits.total.
 *  • Generation: only generate_video / generate_image (never product-marketing, multishot, ads …), with Runway's
 *    camelCase, object-shaped inputs: promptText, ratio, duration, resolution | imageSize, startFrame {url},
 *    endFrame {url}, referenceImages [{url, tag}], referenceVideos [{url}], referenceAudio [{url}].
 *  • Status: get_task { id } (it takes nothing else).
 */
import { ownFile } from "../../src/lib/fileUrls.js";
import type { PromptRef } from "../../src/studio-os/prompts/models.js";

export const isRunway = (s: { name?: string; url?: string } | null | undefined) => /runwayml\.com/i.test(String(s?.url || "")) || /^runway$/i.test(String(s?.name || "").trim());
export const RUNWAY_TOOL = { video: "generate_video", image: "generate_image" } as const;

export type RunwayModel = {
  model_id: string; label: string; kind: "video" | "image";
  resolutions: string[]; aspect_ratios: string[]; duration_min?: number; duration_max?: number; duration_options?: number[];
  limits: { image: number; video: number; audio: number }; frames: boolean;
  /** takes referenceImages (else only start/end frames) · takes an end frame */
  refs?: boolean; end?: boolean;
  /** Published rates: video credits per second, image credits per image — keyed by resolution / imageSize ("default" when flat). */
  credits_per_second: Record<string, number>;
  notes: string;
  /** Runway can't take start/end frames together with reference images on this model. */
  exclusive_frames?: boolean;
};

const prop = (t: any, k: string) => t?.inputSchema?.properties?.[k] || {};
const desc = (t: any, k: string) => String(prop(t, k).description || "");
const RES = /^(\d{3,4}p|\d(?:\.\d)?k)$/i;
const AR = /^\d{1,2}(?:\.\d)?:\d{1,2}(?:\.\d)?$/;

/** "- `kling-4` = Kling 4.0" */
function labels(text: string) {
  const m = new Map<string, string>();
  for (const x of text.matchAll(/^\s*-\s*`([a-z0-9][a-z0-9._-]+)`\s*=\s*(.+?)\s*$/gim)) m.set(x[1], x[2]);
  return m;
}
/** The markdown table rows that start with a model id: | id | a | b | … | */
function tableRows(text: string, ids: Set<string>) {
  const rows = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    if (!/^\s*\|/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length > 2 && ids.has(cells[0])) rows.set(cells[0], cells);
  }
  return rows;
}
/** The "- <id> — …" picking-heuristic line for each model. */
function heuristicLines(text: string, ids: string[]) {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^\s*-\s*([a-z0-9][a-z0-9._-]+)(?:\s*\([^)]*\))?\s*[—–-]\s/.exec(line);
    if (m && ids.includes(m[1])) out.set(m[1], line);
  }
  return out;
}
/** "seedance-2/-fast/-mini" → "seedance-2, seedance-2-fast, seedance-2-mini" */
const expandSlashes = (t: string) => t.replace(/\b([a-z0-9][a-z0-9.-]*?)((?:\/-[a-z0-9]+)+)/gi, (_m, base: string, rest: string) => [base, ...rest.split("/").filter(Boolean).map((x) => base + x)].join(", "));
const idRe = (id: string) => `(?<![\\w.-])${id.replace(/[.]/g, "\\.")}(?![\\w.-])`;
/** The cap a description sets for each model: "seedance-2.5: up to 10 videos"; "kling-4: 5 and 30s"; "Up to 10 clips for seedance-2.5 or 5 for seedance-2.5-flash" */
function capsIn(text: string, ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const t = expandSlashes(text);
  for (const id of ids) {
    const r = idRe(id);
    const m = new RegExp(`${r}\\s*(?::|takes)?\\s*(?:up to\\s+)?(\\d{1,2})\\b(?!\\s*(?:s\\b|seconds|p\\b))`, "i").exec(t)
      || new RegExp(`(\\d{1,2})\\s+(?:clips?\\s+|videos?\\s+)?for\\s+${r}`, "i").exec(t)
      || new RegExp(`${r}[^.;]*?(?:take|takes)\\s+(?:up to\\s+)?(\\d{1,2})\\s+(?:clips|videos)`, "i").exec(t);
    if (m) out.set(id, Number(m[1]));
  }
  // "seedance-2, seedance-2-fast, seedance-2-mini: 3 and 15s" — a list before one colon shares its number
  for (const seg of t.split(/;|\.\s/)) {
    const m = /([a-z0-9.,\- ]+?):\s*(?:up to\s+)?(\d{1,2})\b(?!\s*s\b)/i.exec(seg);
    if (!m) continue;
    for (const id of namesIn(m[1], ids)) if (!out.has(id)) out.set(id, Number(m[2]));
  }
  return out;
}
/** Ids a segment like "seedance-2-fast & seedance-2-mini" / "Veo" / "kling-3-4k and kling-o3-4k" names. */
function namesIn(seg: string, ids: string[]): string[] {
  const parts = seg.toLowerCase().split(/\s*(?:,|&|\band\b)\s*/).map((x) => x.trim()).filter(Boolean);
  const hit = new Set<string>();
  for (const p of parts) {
    if (ids.includes(p)) hit.add(p);
    else if (/^[a-z]+$/.test(p)) ids.filter((id) => id.startsWith(p + "-") || id === p).forEach((id) => hit.add(id)); // "veo" → veo-3.1
  }
  return [...hit];
}
/** "seedance-2.5: 480p/720p/1080p/4k. kling-4-flash: fixed 720p. Veo: 720p/1080p (1080p requires 8s)." */
function perModelLists(text: string, ids: string[], item: RegExp): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const seg of text.split(/(?<=[.;)])\s+|\n/)) {
    const m = /^\s*-?\s*([A-Za-z0-9.\-&, ]+?):\s*(?:fixed\s+)?((?:[A-Za-z0-9.:]+)(?:\s*[\/,]\s*[A-Za-z0-9.:]+)*)/.exec(seg);
    if (!m) continue;
    const vals = m[2].split(/\s*[\/,]\s*/).map((v) => v.trim().replace(/[.,;:]+$/, "")).filter((v) => item.test(v));
    if (!vals.length) continue;
    for (const id of namesIn(m[1], ids)) if (!out.has(id)) out.set(id, vals);
  }
  return out;
}
const normRes = (r: string) => r.toLowerCase().replace(/^2160p$/, "4k").replace(/^1440p$/, "2k");

/** "30 credits/s at 720p …, 68 credits/s at 1080p" · "2/7/10/21 credits/s at 360p/720p/1080p/4k" · "43 credits/second" */
export function videoRates(line: string): Record<string, number> {
  const out: Record<string, number> = {};
  // only the plain generation price: drop clauses about input video, extension, audio-to-video and other models
  const clean = line.split(/(?<=[.;])\s+/).map((s) => s.replace(/\([^)]*\)/g, "")).filter((s) => /credits?\s*\/\s*s|credits? per second|credits?\/second/i.test(s))
    .map((s) => s.split(/;|,?\s+(?:with any input video|extending|audio-to-video|plus|billed on)\b|\s+vs\.?\s+/i)[0]);
  for (const s of clean) {
    for (const m of s.matchAll(/(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*)\s*credits?\s*(?:\/\s*s(?:ec(?:ond)?)?|per\s+second)\b(?:\s+at\s+((?:\d{3,4}p|\dk)(?:\/(?:\d{3,4}p|\dk))*))?/gi)) {
      const nums = m[1].split("/").map(Number);
      const res = m[2] ? m[2].split("/").map(normRes) : [];
      if (res.length && res.length === nums.length) res.forEach((r, i) => (out[r] ??= nums[i]));
      else if (res.length === 1 && nums.length === 1) out[res[0]] ??= nums[0];
      else if (!res.length && nums.length === 1) out.default ??= nums[0];
    }
    // "4 credits/s at 480p, 6 at 768p" style tails: "N at RES"
    for (const m of s.matchAll(/,\s*(\d+(?:\.\d+)?)\s+at\s+(\d{3,4}p|\dk)\b/gi)) out[normRes(m[2])] ??= Number(m[1]);
  }
  return out;
}
/** "4/6/12 credits per image at 1K/2K/4K" · "1K (default, 7 credits), 2K (14 credits)" · "7 credits/image at 1K and 8 at 2K" · "(2 credits/image)" */
export function imageRates(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const clean = text.replace(/\bplus\b[^.;]*/gi, "").replace(/\bwith (?:any )?references?\b[^.;]*/gi, "");
  for (const m of clean.matchAll(/(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+)\s*credits?\s*(?:\/\s*image|per\s+(?:returned\s+)?image)?\s*(?:by quality[^.]*?)?\s+at\s+((?:\d(?:\.\d)?K)(?:\/\d(?:\.\d)?K)+)/gi)) {
    const nums = m[1].split("/").map(Number), res = m[2].split("/");
    if (nums.length === res.length) res.forEach((r, i) => (out[r.toUpperCase()] ??= nums[i]));
  }
  for (const m of clean.matchAll(/at\s+((?:\d(?:\.\d)?K)(?:\/\d(?:\.\d)?K)+)\s*:\s*(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+)/gi)) {
    const res = m[1].split("/"), nums = m[2].split("/").map(Number);
    if (nums.length === res.length) res.forEach((r, i) => (out[r.toUpperCase()] ??= nums[i]));
  }
  for (const m of clean.matchAll(/(\d(?:\.\d)?K)\s*\((?:default,\s*)?(\d+(?:\.\d+)?)\s*credits?\)/gi)) out[m[1].toUpperCase()] ??= Number(m[2]);
  for (const m of clean.matchAll(/(\d+(?:\.\d+)?)\s*credits?\s*(?:\/\s*image|per image)?\s*at\s+(\d(?:\.\d)?K)(?:\s*(?:or|and)\s*(\d(?:\.\d)?K))?/gi)) { out[m[2].toUpperCase()] ??= Number(m[1]); if (m[3]) out[m[3].toUpperCase()] ??= Number(m[1]); }
  for (const m of clean.matchAll(/(?:,|and)\s*(\d+(?:\.\d+)?)\s+at\s+(\d(?:\.\d)?K)\b/gi)) out[m[2].toUpperCase()] ??= Number(m[1]);
  if (!Object.keys(out).length) {
    const flat = /(\d+(?:\.\d+)?)\s*credits?\s*(?:\/\s*image|per image)/i.exec(clean) || /\((\d+(?:\.\d+)?)\s*credits?\)/i.exec(clean);
    if (flat) out.default = Number(flat[1]);
  }
  return out;
}

/** Reference-image maxima named in text: "kling-4: max 10 …; Kling O3: max 7; WAN: max 10" · "Limits: ideogram-4 and fibo-1.5: 1; grok…: 3" */
function refMaxima(text: string, ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const seg of text.split(/;|\(|\)|\.\s/)) {
    const m = /([A-Za-z0-9.\-&, ]+?):\s*(?:max\s*)?(\d{1,2})\b/.exec(seg.replace(/^\s*Limits:\s*/i, ""));
    if (!m) continue;
    const who = m[1].trim().toLowerCase();
    let hit = namesIn(who, ids);
    {
      // family names: "Kling O3" → kling-o3-*, "WAN" → wan3*, "GPT Image 2.5 and 2.6 variants" → gpt-image-2.5*, gpt-image-2.6*
      const fam = who.replace(/\s+variants?$/, "");
      if (/^kling o3$/.test(fam)) hit = [...hit, ...ids.filter((i) => i.startsWith("kling-o3"))];
      else if (/^wan$/.test(fam)) hit = [...hit, ...ids.filter((i) => i.startsWith("wan"))];
      else if (/^grok$/.test(fam)) hit = [...hit, ...ids.filter((i) => i.startsWith("grok-imagine-1.5") && !/lite/.test(i))];
      if (/gpt image/.test(fam)) hit = [...hit, ...ids.filter((i) => [...fam.matchAll(/(\d\.\d)/g)].some((v) => i.startsWith(`gpt-image-${v[1]}`)))];
    }
    for (const id of hit) if (!out.has(id)) out.set(id, Number(m[2]));
  }
  return out;
}

/** The whole catalog. `whoami` (optional) narrows it to models this workspace can run. */
export function runwayCatalog(tools: any[], whoami?: any): RunwayModel[] {
  const out: RunwayModel[] = [];
  const v = tools.find((t) => t.name === RUNWAY_TOOL.video);
  const im = tools.find((t) => t.name === RUNWAY_TOOL.image);
  const availV: string[] | null = Array.isArray(whoami?.availableVideoGenerationModels) ? whoami.availableVideoGenerationModels : null;
  const availI: string[] | null = Array.isArray(whoami?.availableImageModels) ? whoami.availableImageModels : null;
  const sunset = new Map<string, string>(((whoami?.modelDeprecations || []) as any[]).filter((d) => d?.modelId && !d.retired).map((d) => [d.modelId, String(d.sunsetAt || "").slice(0, 10)]));
  const retired = new Set<string>(((whoami?.modelDeprecations || []) as any[]).filter((d) => d?.retired || d?.unavailable).map((d) => d.modelId));

  if (v) {
    const md = desc(v, "model");
    const names = labels(md);
    const ids = [...names.keys()];
    const rows = tableRows(md, new Set(ids));
    const lines = heuristicLines(md, ids);
    const resLists = perModelLists(desc(v, "resolution").split("\n\n")[0], ids, RES);
    const refsDesc = desc(v, "referenceImages");
    const maxRefs = refMaxima(refsDesc, ids);
    const vidDesc = desc(v, "referenceVideos").split("\n\n")[0];
    const audDesc = desc(v, "referenceAudio").split("\n\n")[0];
    // only models the field's first sentence names ("seedance-2.5, seedance-2.5-flash, minimax-h3-highspeed … only")
    const audioOk = new Set(namesIn(audDesc.split(/\s+only\b/i)[0], ids));
    const vidOk = new Set(namesIn(expandSlashes(vidDesc).split(/:/).slice(0, 2).join(" ").replace(/act-two[^.]*?\.\s*/i, ""), ids));
    const vidCaps = new Map([...capsIn(vidDesc.replace(/^act-two:[^.]*\.\s*/i, ""), ids)].filter(([id]) => vidOk.has(id) || /seedance|kling-4|gemini-omni-1\.[12]|minimax-h3/.test(id)));
    const audCaps = new Map([...capsIn(audDesc, ids)].filter(([id]) => audioOk.has(id)));
    for (const id of ids) {
      const c = rows.get(id);
      if (!c) continue; // motion/performance tools (kling-3-motion-control, act-two) have no generation row
      if (availV && !availV.includes(id)) continue;
      if (retired.has(id)) continue;
      const [, t2v, i2v, v2v, end, refs, audio, durs, ratios, maxRes] = c;
      if (!/^[Y*]$/.test(t2v) && i2v !== "Y") continue;
      const line = lines.get(id) || "";
      // durations: "4-30" or "4, 6, 8"
      let duration_min: number | undefined, duration_max: number | undefined, duration_options: number[] | undefined;
      const range = /^(\d+)\s*-\s*(\d+)$/.exec(durs || "");
      if (range) { duration_min = +range[1]; duration_max = +range[2]; }
      else if (/\d/.test(durs || "")) duration_options = durs.split(/\s*,\s*/).map(Number).filter((n) => n > 0);
      // reference images: the per-model max, else 1 start image for image-to-video models
      const lineMax = Number(/up to (\d+) (?:reference )?images/i.exec(line)?.[1]) || undefined;
      const imgMax = refs === "Y" ? (maxRefs.get(id) ?? lineMax ?? (id.startsWith("seedance-2.5") ? 10 : 9)) : i2v === "Y" ? (end === "Y" ? 2 : 1) : 0;
      const vidMax = vidCaps.get(id) ?? 0;
      const audMax = audio === "Y" ? audCaps.get(id) ?? (/^ltx/.test(id) && audioOk.has(id) ? 1 : 0) : 0;
      const resolutions = (resLists.get(id) || []).map(normRes);
      const ladder = ["480p", "720p", "1080p", "4k"];
      const res = resolutions.length ? [...new Set(resolutions)] : ladder.slice(0, Math.max(1, ladder.indexOf(normRes(maxRes || "720p")) + 1)).filter((r) => r !== "480p" || /seedance|wan|grok/.test(id));
      const rates = videoRates(line);
      const label = names.get(id) || id;
      const exclusive = !/^kling-4/.test(id) && refs === "Y";
      out.push({
        model_id: id, label, kind: "video",
        resolutions: res,
        aspect_ratios: (ratios || "").split("/").map((r) => r.trim()).filter((r) => AR.test(r)),
        duration_min, duration_max, duration_options,
        limits: { image: imgMax, video: vidMax, audio: audMax },
        frames: i2v === "Y",
        refs: refs === "Y", end: end === "Y",
        credits_per_second: rates,
        exclusive_frames: exclusive,
        notes: [
          Object.keys(rates).length ? "Runway published rate (credits/s)" : "Runway publishes no rate for this model",
          `max ${maxRes}`, audio === "Y" ? "audio" : null, refs === "Y" ? `up to ${imgMax} reference images` : i2v === "Y" ? "start image only" : null,
          /^\*$/.test(t2v) ? "needs a start image" : null,
          sunset.has(id) ? `sunsets ${sunset.get(id)}` : null,
        ].filter(Boolean).join(" · "),
      });
    }
  }

  if (im) {
    const md = desc(im, "model");
    const names = labels(md);
    const ids: string[] = prop(im, "model").enum || [...names.keys()];
    const lines = heuristicLines(md, ids);
    const table = tableRows(md, new Set(ids));
    const ratioDesc = desc(im, "ratio");
    const sizeDesc = desc(im, "imageSize");
    const ratioLists = perModelLists(ratioDesc, ids, AR);
    const sizeLists = perModelLists(sizeDesc, ids, /^\d(?:\.\d)?K$/i);
    const sizeLines = new Map<string, string>();
    for (const l of sizeDesc.split("\n")) { const m = /^\s*-\s*([^:]+):/.exec(l); if (m) for (const id of namesIn(m[1], ids)) sizeLines.set(id, l); }
    const sizesOf = (l?: string) => {
      if (!l || /not configurable/i.test(l)) return null;
      const head = l.slice(l.indexOf(":") + 1).split(/\.\s/)[0];
      const v = [...new Set((head.match(/\b\d(?:\.\d)?K\b/gi) || []).map((x) => x.toUpperCase()))];
      return v.length ? v : null;
    };
    const refsDesc = desc(im, "referenceImages");
    const maxRefs = refMaxima(refsDesc.slice(refsDesc.search(/Limits:/i)), ids);
    const noRefs = new Set(namesIn((/NOT accepted by ([^(.]+)/i.exec(refsDesc)?.[1] || ""), ids));
    for (const id of ids) {
      if (availI && !availI.includes(id)) continue;
      if (retired.has(id)) continue;
      if (/-layers$|vectorize|style-transfer|precise-edit|^fibo-edit/.test(id)) continue; // need a source image, not prompt generation
      const line = lines.get(id) || "";
      const row = table.get(id);
      const rates = { ...imageRates(sizeLines.get(id) || ""), ...imageRates(line) };
      const tableMax = Number(/up to (\d+) (?:reference|tagged )?(?:references|images)/i.exec(row?.join(" ") || line)?.[1]) || undefined;
      const imgMax = noRefs.has(id) || /no references?/i.test(row?.join(" ") || "") ? 0 : maxRefs.get(id) ?? tableMax ?? 0;
      out.push({
        model_id: id, label: names.get(id) || id, kind: "image",
        resolutions: sizesOf(sizeLines.get(id)) || (sizeLists.get(id) || []).map((s) => s.toUpperCase()).filter((s) => s !== "AUTO"),
        aspect_ratios: (ratioLists.get(id) || []).filter((r) => AR.test(r)),
        limits: { image: id === "gen-4-image-turbo" ? 3 : imgMax, video: 0, audio: 0 },
        frames: false, refs: true, end: false,
        credits_per_second: rates,
        notes: [Object.keys(rates).length ? "Runway published rate (credits per image)" : "Runway publishes no rate for this model", row?.[2]?.slice(0, 90), sunset.has(id) ? `sunsets ${sunset.get(id)}` : null].filter(Boolean).join(" · "),
      });
    }
  }
  return out;
}

/** References a Runway model can't take, said plainly — Studio OS refuses the run rather than dropping them. */
export function runwayRefWarnings(m: Pick<RunwayModel, "limits" | "frames" | "exclusive_frames" | "label"> | null, refs: PromptRef[], kind: "video" | "image"): string[] {
  if (!m) return [];
  const w: string[] = [];
  const imgs = refs.filter((r) => r.type === "image");
  const frames = imgs.filter((r) => r.role === "start_image" || r.role === "end_image");
  const plain = imgs.filter((r) => !frames.includes(r));
  const vids = refs.filter((r) => r.type === "video"), auds = refs.filter((r) => r.type === "audio");
  const lim = m.limits || { image: 0, video: 0, audio: 0 };
  if (kind === "video" && frames.length && !m.frames) w.push(`Runway's ${m.label} takes no start/end image.`);
  if (kind === "video" && frames.length && (plain.length || vids.length || auds.length) && m.exclusive_frames) w.push(`Runway's ${m.label} can't mix a start/end image with reference images, clips or audio — use one or the other.`);
  if (imgs.length > lim.image) w.push(`Runway's ${m.label} takes ${lim.image ? `up to ${lim.image} image${lim.image > 1 ? "s" : ""}` : "no image references"} — ${imgs.length - lim.image} of your image reference${imgs.length - lim.image > 1 ? "s" : ""} can't be sent.`);
  if (vids.length > lim.video) w.push(`Runway's ${m.label} takes ${lim.video ? `up to ${lim.video} reference clip${lim.video > 1 ? "s" : ""}` : "no reference clips"}.`);
  if (auds.length > lim.audio) w.push(`Runway's ${m.label} takes ${lim.audio ? `up to ${lim.audio} audio clip${lim.audio > 1 ? "s" : ""}` : "no audio references"}.`);
  return w;
}

/** The exact arguments for generate_video / generate_image. Reference urls must already be public (our storage copy). */
export function runwayArgs(kind: "video" | "image", p: { code?: string; prompt: string; negative?: string | null; settings?: Record<string, any>; regenerate?: boolean }, refs: PromptRef[], m: Pick<RunwayModel, "frames" | "limits" | "refs" | "end"> | null) {
  const s = p.settings || {};
  const url = (r: PromptRef) => r.mirror_url || r.url;
  const args: Record<string, unknown> = { promptText: p.negative ? `${p.prompt}\n\nAvoid: ${p.negative}` : p.prompt };
  if (s.model && !/^(default|auto|any)$/.test(String(s.model))) args.model = s.model;
  if (s.aspect && AR.test(String(s.aspect))) args.ratio = s.aspect;
  const imgs = refs.filter((r) => r.type === "image" && url(r));
  if (kind === "video") {
    const secs = parseInt(String(s.duration || ""), 10);
    if (secs) args.duration = secs;
    if (s.resolution) args.resolution = String(s.resolution).toLowerCase();
    if (s.audio === false && s.model !== "h3-max") args.generateAudio = false;
    const start = imgs.find((r) => r.role === "start_image"), end = imgs.find((r) => r.role === "end_image");
    const plain = imgs.filter((r) => r !== start && r !== end);
    if (m && m.refs === false) {
      // frames-only model: images fill the start frame, then the end frame — never referenceImages
      const queue = [...plain];
      const s0 = start || queue.shift();
      const e0 = end || (m.end ? queue.shift() : undefined);
      if (s0) args.startFrame = { url: url(s0) };
      if (e0) args.endFrame = { url: url(e0) };
    } else {
      if (start) args.startFrame = { url: url(start) };
      if (end) args.endFrame = { url: url(end) };
      if (plain.length) args.referenceImages = plain.map((r) => ({ url: url(r), tag: r.key }));
    }
    const vids = refs.filter((r) => r.type === "video" && url(r));
    if (vids.length) args.referenceVideos = vids.map((r) => ({ url: url(r) }));
    const auds = refs.filter((r) => r.type === "audio" && url(r));
    if (auds.length) args.referenceAudio = auds.map((r) => ({ url: url(r) }));
  } else {
    const size = String(s.resolution || "").toUpperCase();
    if (/^(1K|1\.5K|2K|3K|4K|8K)$/.test(size)) args.imageSize = size;
    const n = Math.min(4, Math.max(1, Number(s.count) || 1));
    if (n > 1) args.count = n;
    if (imgs.length) args.referenceImages = imgs.map((r) => ({ url: url(r), tag: r.key }));
  }
  // Studio OS's Generate button is an explicit request: a second press is a deliberate re-roll, not a duplicate.
  if (p.regenerate) args.confirmRepeat = true;
  args.rationale = `Studio OS prompt ${p.code || ""}: generate one ${kind} from the studio's prompt and references`.trim();
  return args;
}

/** A Runway task: get_task's status (PENDING / THROTTLED / RUNNING / SUCCEEDED / FAILED / CANCELLED) and output urls. */
export function runwayTask(out: any, id: string, payloads: (r: any) => any[], textOf: (r: any) => string, MEDIA_URL: RegExp) {
  const t = textOf(out);
  let status = "", progress: number | undefined, error: string | undefined;
  const urls = new Set<string>();
  for (const p of payloads(out)) {
    const visit = (o: any, depth = 0) => {
      if (!o || typeof o !== "object" || depth > 8) return;
      if (Array.isArray(o)) return o.forEach((x) => visit(x, depth + 1));
      if (!status && typeof o.status === "string") status = o.status;
      if (progress == null && typeof o.progress === "number") progress = o.progress <= 1 ? o.progress * 100 : o.progress;
      if (!error && typeof (o.failure || o.error || o.failureReason) === "string") error = o.failure || o.error || o.failureReason;
      for (const k of ["url", "uri", "downloadUrl", "outputUrl"]) if (typeof o[k] === "string" && /^https:/.test(o[k]) && !/thumb|preview/i.test(k)) urls.add(o[k]);
      if (Array.isArray(o.output)) o.output.forEach((x: any) => typeof x === "string" && /^https:/.test(x) && urls.add(x));
      Object.values(o).forEach((x) => visit(x, depth + 1));
    };
    visit(p);
  }
  if (!status) status = /\bSUCCEEDED\b/i.test(t) ? "SUCCEEDED" : /\b(FAILED|CANCELL?ED)\b/i.test(t) ? "FAILED" : /\bRUNNING\b/i.test(t) ? "RUNNING" : "PENDING";
  if (progress == null) { const m = /(\d{1,3}(?:\.\d+)?)\s?%/.exec(t); if (m) progress = Number(m[1]); }
  for (const m of t.matchAll(MEDIA_URL)) urls.add(m[0]);
  const raw = status.toUpperCase();
  const norm = raw === "SUCCEEDED" ? "completed" : /FAIL|CANCEL/.test(raw) ? "failed" : raw === "RUNNING" ? "processing" : "queued";
  // only finished media, never the source images we sent
  const media = [...urls].filter((u) => !ownFile(u) && !/_thumb\./.test(u));
  return { job_id: id, status: norm, urls: norm === "completed" ? media : [], pct: progress != null ? Math.max(0, Math.min(100, Math.round(progress))) : undefined, error: norm === "failed" ? (error || t.slice(0, 300) || "Runway couldn't finish this.") : undefined };
}

/** Task ids from a generation result: { taskId } / { taskIds } / "Task ID: <uuid>". */
export function runwayTaskIds(out: any, payloads: (r: any) => any[], textOf: (r: any) => string): string[] {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ids = new Set<string>();
  for (const p of payloads(out)) {
    const visit = (o: any, depth = 0) => {
      if (!o || typeof o !== "object" || depth > 8) return;
      for (const [k, v] of Object.entries(o)) {
        if (/^task_?id$/i.test(k) && typeof v === "string" && UUID.test(v)) ids.add(v);
        if (/^task_?ids$/i.test(k) && Array.isArray(v)) v.forEach((x) => typeof x === "string" && UUID.test(x) && ids.add(x));
        if (/^tasks$/i.test(k) && Array.isArray(v)) v.forEach((x: any) => typeof x?.id === "string" && UUID.test(x.id) && ids.add(x.id));
        visit(v, depth + 1);
      }
    };
    visit(p);
  }
  for (const m of textOf(out).matchAll(/task[\s_-]*id[`"'*:\s]+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)) ids.add(m[1]);
  return [...ids].slice(0, 4);
}
