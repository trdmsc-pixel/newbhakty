/**
 * Model catalogs and credit quotes, read live from a signed-in MCP — works for any MCP, not just Higgsfield.
 *
 *   POST /api/studio-os/mcp-models/sync  { server_id }            → studio_mcp_models (+ a report and the MCP's tool list)
 *   POST /api/studio-os/mcp-quote        { server_id, kind, settings, references } → { credits, unit, exact }
 *
 * Sync looks in three places, in order of trust:
 *   1. catalog tools the MCP offers (models_explore, list_models, get_features, pricing…) — ids, labels, limits, prices
 *   2. `model` enums / oneOf in the generate tools' input schemas
 *   3. model ids quoted in the `model` field's description
 * Seeded / Claude-synced rows are never overwritten with blanks.
 */
import type { Express, Request, Response } from "express";
import { getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { mcpCall } from "./mcpAuth.js";
import { mapArgs, payloads, refPlan, textOf, walk } from "./promptGenerate.js";
import { higgsfieldPayload, type PromptRef } from "../../src/studio-os/prompts/models.js";
import { isRunway, runwayCatalog, runwayLive, runwayModel, runwayRefWarnings, type RunwayModel } from "./runway.js";
import { fuserBalance, fuserCatalog, fuserSpent, isFuser } from "./fuser.js";

type Found = {
  model_id: string; label?: string; kind?: "video" | "image" | "agent"; limits?: Record<string, number>; frames?: boolean; roles?: string[];
  duration_min?: number; duration_max?: number; duration_options?: number[]; resolutions?: string[]; aspect_ratios?: string[];
  credits_per_second?: Record<string, number>; notes?: string; via: string;
  /** Runs without credits on this MCP: Higgsfield "Unlimited" (supports_unlim), PixVerse "Relax" (off_peak). null = known not to. */
  free_mode?: "unlimited" | "relax" | null;
  /** Ratios Studio OS offers although the MCP only gave examples ("e.g. 16:9, 9:16, 1:1") — sent unchanged, flagged unverified. */
  aspect_unverified?: string[];
};
const ID_RE = /^[a-z0-9][a-z0-9._:/-]{1,60}$/i;
const isGenTool = (n: string) => /generat|create|text_?to|image_?to|t2v|i2v|t2i|render|make_/.test(n);
const kindOf = (n: string, d = ""): "video" | "image" | null => (/video|t2v|i2v|clip|motion/.test(n + " " + d.slice(0, 80).toLowerCase()) ? "video" : /image|photo|t2i|picture/.test(n) ? "image" : null);
const MODEL_KEYS = ["model", "model_id", "model_version", "model_name", "version"];
const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : undefined);
const nice = (id: string) => id.replace(/[_-]+/g, " ").replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\bV(\d)/g, "V$1");

/** Fill a catalog tool's required args sensibly: action → "list", type/kind → video|image. */
export function catalogCalls(t: any): Record<string, unknown>[] {
  const props = t.inputSchema?.properties || {};
  const req: string[] = t.inputSchema?.required || [];
  const base: Record<string, unknown> = {};
  let typeKey: string | null = null;
  for (const k of req) {
    const p = props[k] || {};
    const en: any[] = p.enum || [];
    if (/^(type|kind|media_type|category)$/.test(k)) { typeKey = k; continue; }
    if (en.length) base[k] = en.find((x) => /^list|all|models?$/.test(String(x))) ?? en[0];
    else if (/action|mode/.test(k)) base[k] = "list";
    else return []; // unknown required input — don't guess
  }
  if (!typeKey && props.type?.enum?.some((x: string) => /video/.test(x))) typeKey = "type";
  if (!typeKey) return [base];
  const en: string[] = props[typeKey]?.enum || ["video", "image"];
  return ["video", "image"].filter((k) => !props[typeKey!]?.enum || en.includes(k)).map((k) => ({ ...base, [typeKey!]: k }));
}

/** Pull model-like objects out of any JSON a catalog tool returns. */
export function modelsFromResult(result: any, kindHint: "video" | "image" | null, via: string): Found[] {
  const out = new Map<string, Found>();
  for (const p of payloads(result)) walk(p, (_k, v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    const id = [v.model_id, v.model, v.id, v.value, v.key, v.slug].find((x) => typeof x === "string" && ID_RE.test(x) && !/^[0-9a-f-]{36}$/.test(x));
    if (!id) return;
    const hasModelish = ["label", "name", "title", "display_name", "description", "purpose", "durations", "duration", "resolutions", "credits", "price", "cost", "pricing", "credits_per_second", "medias", "aspect_ratios"].some((k) => k in v);
    if (!hasModelish) return;
    const f: Found = out.get(id) || { model_id: id, via };
    f.label ||= [v.label, v.display_name, v.name, v.title].find((x) => typeof x === "string" && x.length < 60);
    const k = kindOf(String(v.output_type || v.type || v.kind || v.category || "").toLowerCase()) || kindHint;
    if (k) f.kind = k;
    const durs = v.durations || v.duration_options || v.allowed_durations || v.duration?.options;
    if (Array.isArray(durs)) f.duration_options = durs.map(num).filter((n): n is number => !!n);
    const durationParam = Array.isArray(v.parameters) ? v.parameters.find((p: any) => p?.name === "duration") : undefined;
    const dmin = num(v.duration_min ?? v.min_duration ?? v.duration_range?.min ?? v.duration?.min ?? durationParam?.min);
    const dmax = num(v.duration_max ?? v.max_duration ?? v.duration_range?.max ?? v.duration?.max ?? durationParam?.max);
    if (dmin) f.duration_min = dmin;
    if (dmax) f.duration_max = dmax;
    const res = v.resolutions || v.qualities || v.resolution?.options || v.resolution?.enum;
    if (Array.isArray(res)) f.resolutions = res.map(String).slice(0, 10);
    // Higgsfield-style parameters: [{ name: "resolution", options: ["1k","2k","4k"] }] (Soul models call it "quality").
    if (Array.isArray(v.parameters) && !f.resolutions?.length) {
      const ps = v.parameters.filter((x: any) => x && Array.isArray(x.options));
      const tier = ps.find((x: any) => x.name === "resolution") || ps.find((x: any) => /^(quality|image_size)$/.test(x.name) && x.options.some((o: any) => /^\d+(\.\d+)?k$|^\d{3,4}p$/i.test(String(o))));
      if (tier) f.resolutions = tier.options.map(String).slice(0, 10);
      const dur = ps.find((x: any) => x.name === "duration");
      if (dur && !f.duration_options) f.duration_options = dur.options.map(num).filter((n: any): n is number => !!n);
    }
    if (Array.isArray(v.medias)) {
      // A provider can describe reference roles separately from its media object type.
      const limits: Record<string, number> = {};
      let frames = false;
      for (const m of v.medias) {
        const slots = [m?.name, ...(Array.isArray(m?.roles) ? m.roles : [])].map((x) => String(x || "").toLowerCase());
        const max = num(m?.max);
        if (slots.some((x) => /^(start|end)_(frame|image)$/.test(x))) frames = true;
        for (const k of ["image", "video", "audio"]) {
          const validSlot = (x: string) => x === k || x === k + "_references" || x === "reference_" + k;
          if (!slots.some(validSlot)) continue;
          // Higgsfield groups mixed reference types into one field, with separate bounds in its role descriptions.
          const roleText = String(m?.description || "").split("|").find((part) => part.trim().toLowerCase().startsWith(k + "_references"));
          const perRole = num(roleText?.match(/\bmax\s+(\d+)/i)?.[1]);
          const bound = perRole ?? (slots.filter((x) => /^(?:image|video|audio)(?:_references)?$/.test(x)).length <= 1 ? max : undefined);
          if (bound != null && bound >= 0) limits[k] = Math.max(limits[k] ?? 0, bound);
        }
      }
      if (Object.keys(limits).length) f.limits = limits;
      if (frames) f.frames = true;
    }
    const ar = v.aspect_ratios || v.aspectRatios || v.aspect_ratio?.options || v.aspect_ratio?.enum;
    if (Array.isArray(ar)) f.aspect_ratios = ar.map(String).slice(0, 12);
    // prices: {credits_per_second: {...}} | {credits: 5} | {pricing: {"720p": 5}} | {price_per_second: 3}
    const pr = v.credits_per_second || v.pricing || v.prices || v.price_per_second || v.credits_per_sec;
    if (pr && typeof pr === "object") f.credits_per_second = Object.fromEntries(Object.entries(pr).map(([a, b]) => [a, num(b)]).filter(([, b]) => b != null)) as Record<string, number>;
    else if (num(pr) != null) f.credits_per_second = { default: num(pr)! };
    if (typeof v.supports_unlim === "boolean") f.free_mode = v.supports_unlim ? "unlimited" : null;
    else if (typeof v.supports_relax === "boolean" || typeof v.off_peak === "boolean") f.free_mode = v.supports_relax || v.off_peak ? "relax" : null;
    const purpose = [v.purpose, v.description, v.agentRecommendation?.summary].find((x) => typeof x === "string");
    if (purpose && !f.notes) f.notes = purpose.slice(0, 200);
    out.set(id, f);
  });
  return [...out.values()];
}

/** Read an advertised paginated catalog, without treating a partial response as exhaustive. */
export async function readPagedModelCatalog(
  call: (args: Record<string, unknown>) => Promise<any>,
  args: Record<string, unknown>,
  kind: "video" | "image" | null,
  via: string,
) {
  const models: Found[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  const stop = (error: string) => ({ models, complete: false, error });
  for (let page = 0; page < 8; page++) {
    try {
      const out = await call(after ? { ...args, after } : args);
      const data = payloads(out);
      const invalid = data.find((p) => p?.error || p?.status === "error");
      if (out?.isError || invalid) return stop("Provider rejected a catalog page.");
      const envelope = data.find((p) => Array.isArray(p?.items));
      if (!envelope) return stop("Provider did not return a catalog page.");
      const rows = modelsFromResult(out, kind, via);
      models.push(...rows);
      const next = data.map((p) => p?.next_page_token).find((x) => typeof x === "string" && x.length);
      if (!next) {
        return data.some((p) => p?.has_more === true)
          ? stop("Provider reports more models but returned no cursor.")
          : { models, complete: true };
      }
      if (seen.has(next)) return stop("Provider repeated a catalog cursor.");
      seen.add(next);
      after = next;
    } catch (e: any) {
      return stop(String(e?.message || "Catalog request failed."));
    }
  }
  return stop("Catalog pagination reached its per-sync limit.");
}

/** YAML/TOON-style text catalogs (Magnific): "models[52]:\n  - slug: x\n    name: X\n    durations[3]: 5,8,10 …" */
export function modelsFromText(text: string, kind: "video" | "image" | null, via: string): Found[] {
  const out: Found[] = [];
  const blocks = text.split(/\n\s*-\s+(?=(?:slug|id|model_id|model):\s)/).slice(1);
  for (const b of blocks) {
    const id = b.match(/^(?:slug|id|model_id|model):\s*"?([^"\n]+?)"?\s*$/m)?.[1]?.trim();
    if (!id || !ID_RE.test(id)) continue;
    // Only the item's own fields (4-space indent relative to "- "), not nested ones.
    const own = (k: string) => b.match(new RegExp(`^\\s{2,4}${k}(?:\\[\\d+\\])?:\\s*(.+)$`, "m"))?.[1]?.trim();
    const list = (k: string) => { const v = own(k); return v ? v.split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean) : undefined; };
    const f: Found = { model_id: id, via };
    const name = b.match(/^\s{2,4}name:\s*"?([^"\n]+?)"?\s*$/m)?.[1];
    if (name && name.length < 60) f.label = name;
    if (kind) f.kind = kind;
    const durs = list("durations")?.map(Number).filter((n) => n > 0);
    if (durs?.length) {
      f.duration_min = Math.min(...durs); f.duration_max = Math.max(...durs);
      // A continuous run (4,5,6…30) is a range; keep explicit options only for gaps (5,10).
      if (durs.length < 3 || durs.some((d, i) => i && d - durs[i - 1] !== 1)) f.duration_options = durs;
    }
    const res = list("resolutions");
    if (res?.length) f.resolutions = res.slice(0, 10);
    const ar = list("aspectRatios") || list("aspect_ratios");
    if (ar?.length) f.aspect_ratios = ar.slice(0, 12);
    if (/supportsStartFrame:\s*true/.test(b) || /\n\s+keyframes:/.test(b)) f.frames = true;
    const summary = b.match(/summary:\s*"?([^"\n]+)"?/)?.[1] || own("description");
    if (summary) f.notes = summary.replace(/^"|"$/g, "").slice(0, 200);
    out.push(f);
  }
  return out;
}

/** Capabilities-style catalogs: { models: { "<id>": { display_name, parameters: { duration:{enum}, quality:{enum}, aspect_ratio:{enum}, images:{max_count}, … } } } } */
export function modelsFromCapabilities(result: any, kind: "video" | "image", via: string, reference = false): Found[] {
  const out: Found[] = [];
  for (const p of payloads(result)) {
    const map = p?.models;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [id, m] of Object.entries<any>(map)) {
      if (!ID_RE.test(id) || !m || typeof m !== "object") continue;
      const prm = m.parameters || {};
      const en = (k: string) => (Array.isArray(prm[k]?.enum) ? prm[k].enum : null);
      const durs: number[] = (en("duration") || []).map(num).filter((n: any): n is number => !!n && n > 0);
      const f: Found = { model_id: id, label: m.display_name || m.metadata?.display_name, kind, via };
      if (durs.length) { f.duration_min = Math.min(...durs); f.duration_max = Math.max(...durs); }
      const q = en("quality") || en("resolution");
      if (q?.length) f.resolutions = q.map(String);
      const ar = en("aspect_ratio");
      if (ar?.length) f.aspect_ratios = ar.map(String);
      const relax = prm.off_peak || prm.relax || prm.relax_mode;
      if (relax && typeof relax.supported === "boolean" && !reference) f.free_mode = relax.supported ? "relax" : null;
      if (reference) {
        f.limits = {
          image: prm.images?.supported === false ? 0 : Number(prm.images?.max_count) || 0,
          video: prm.videos?.supported === false ? 0 : Number(prm.videos?.max_count) || 0,
          audio: prm.audios?.supported === false ? 0 : Number(prm.audios?.max_count) || 0,
        };
      } else if (prm.images?.max_count != null) {
        f.limits = { image: Number(prm.images.max_count) || 0, video: 0, audio: 0 };
        f.frames = kind === "video" && Number(prm.images.max_count) >= 1;
      }
      out.push(f);
    }
  }
  return out;
}

const normId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** A quoted token that reads like a model id: letters + digits + a separator ("seedance-2-0", "wan2.7-image-pro"), not a size/ratio. */
const looksLikeModel = (id: string) => ID_RE.test(id) && /[a-z]/i.test(id) && /\d/.test(id) && /[-.]/.test(id) && !/^\d+(\.\d+)?(p|k|s|x)?$/i.test(id) && !/^v\d+-/.test(id) && !/^(https?|asset|generation|upload|cloned)[:/]/i.test(id);

/**
 * Models a generate tool names only in its prose (KreatorFlow: list_models returns images only; its video models are
 * written into generate_video's description as `Seedance 2.0 ("seedance-2-0", 480p/720p, 4–12 s)`), plus the tool's
 * default model ("Defaults to Seedance 2.5") so a kind is never left empty. Sizes / durations / ratios come from the
 * text next to each id, else from the tool's own resolution / aspect_ratio option descriptions.
 */
export function modelsFromDescription(t: any, kind: "video" | "image", via: string): Found[] {
  const props = t.inputSchema?.properties?.params?.properties || t.inputSchema?.properties || {};
  const key = MODEL_KEYS.find((x) => x in props);
  if (!key) return [];
  const mp = props[key] || {};
  if (mp.enum?.length || mp.anyOf || mp.oneOf) return [];
  const desc = String(t.description || "");
  const mdesc = String(mp.description || "");
  const { res: toolRes, ar: toolAr, arExample } = toolOptions(t);
  const unverified = (have: string[]) => (arExample ? COMMON_AR.filter((x) => !have.includes(x)) : []);
  // Reference slots this tool really has: one start image (first_frame) or an image array; clip and voice arrays.
  const props0 = props;
  const imgArr = Object.keys(props0).find((k) => /^(images|image_references|reference_images|image_urls)$/.test(k) && props0[k].type === "array");
  const imgOne = Object.keys(props0).find((k) => /^(image|first_frame|start_image|start_frame|image_url)$/.test(k));
  const vidKey = Object.keys(props0).find((k) => /^(reference_videos|video_references|videos)$/.test(k));
  const audKey = Object.keys(props0).find((k) => /^(audio_references|reference_audio|audios)$/.test(k));
  const allSents = sentences(desc + "\n" + Object.values<any>(props0).map((p) => p?.description || "").join("\n"));
  const audMax = Number(/up to\s*(\d+)\s*audio[_ ]references/i.exec(desc + " " + (audKey ? props0[audKey].description || "" : ""))?.[1]) || 99;
  const limitsFor = (label?: string, own = "") => {
    const names = label ? [label, label.split(/\s+/).slice(1).join(" ")].filter((x) => x.length > 2).map((x) => x.toLowerCase()) : [];
    // the model's own text counts whole; elsewhere a sentence must name it ("Seedance 2.5" never matches "Seedance 2.5 Flash")
    const about = (re: RegExp) => re.test(own) || allSents.some((x) => re.test(x) && names.some((n) => new RegExp(`(^|[^a-z0-9.])${esc(n)}(?![a-z0-9.]|\\s+flash)`, "i").test(x)));
    return {
      image: imgArr ? 99 : imgOne ? 1 : 0,
      video: vidKey && about(/reference_videos|reference clips|video_role/i) ? 99 : 0,
      audio: audKey && about(/audio[_ ]references|lip sync/i) ? audMax : 0,
    };
  };
  const out = new Map<string, Found>();
  for (const src of [desc, mdesc]) {
    const sents = sentences(src);
    const idsIn = (x: string) => [...x.matchAll(/[`"“']([a-z0-9][a-z0-9._:/-]{2,60})[`"”']/gi)].map((m) => ({ id: m[1], at: m.index || 0 })).filter((h) => looksLikeModel(h.id));
    sents.forEach((sent, i) => {
      for (const h of idsIn(sent)) {
        if (out.has(h.id)) continue;
        // This model's text: its sentence, plus the next one or two while they name no other model
        // ("Kling 4.0 (model …), Kling 4.0 Flash (model …). 720p or 1080p, 3 to 15 seconds (Kling 4.0: up to 30)").
        let seg = sent;
        for (let j = i + 1; j < Math.min(sents.length, i + 3) && !idsIn(sents[j]).length; j++) seg += " " + sents[j];
        const before = sent.slice(Math.max(0, h.at - 80), h.at).replace(/\s+(?:is|are)\s+(?:also\s+)?available(?:\s+too)?\s*/i, " ");
        const label = /([A-Z][A-Za-z0-9.+]*(?:\s+[A-Za-z0-9.+]+){0,4}?)\s*[(:,–-]?\s*(?:model\s*[:=]?\s*)?[(]?\s*$/.exec(before)?.[1]?.trim();
        const f: Found = { model_id: h.id, kind, via };
        if (label && label.length < 40 && !/^(Also|Use|Pass|Set|The|With|Defaults?|Advanced)\b/.test(label)) f.label = label;
        // sizes, skipping ones the text rules out ("480p is also available, no 1080p or 4K")
        const res: string[] = [];
        for (const m of seg.matchAll(/\b(\d{3,4}p|\dk)\b/gi)) {
          const lead = seg.slice(Math.max(0, (m.index || 0) - 24), m.index);
          if (/\b(no|not|without)\b[^,.;()]*$/i.test(lead)) continue;
          const v = m[1].toLowerCase();
          if (!res.includes(v)) res.push(v);
        }
        if (res.length) f.resolutions = res.sort((x, y) => parseInt(x) * (/k$/.test(x) ? 1000 : 1) - parseInt(y) * (/k$/.test(y) ? 1000 : 1));
        else if (toolRes.length) f.resolutions = toolRes;
        const ar = [...new Set(seg.match(/\b\d{1,2}:\d{1,2}\b/g) || [])];
        if (ar.length > 1) f.aspect_ratios = ar; // the model's own explicit list ("in 16:9, 9:16 or 1:1")
        else { if (toolAr.length) f.aspect_ratios = toolAr; f.aspect_unverified = unverified(toolAr); }
        if (kind === "video") {
          const d = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})[\s-]*(?:s|sec|secs|seconds?)\b/i.exec(seg);
          if (d) { f.duration_min = Number(d[1]); f.duration_max = Number(d[2]); }
          // per-model cap inside a shared range: "(Kling 4.0: up to 30) (4.0 Flash: up to 20)"
          if (f.label) for (const name of [f.label, f.label.split(/\s+/).slice(1).join(" ")].filter((x) => x.length > 2)) {
            const cap = new RegExp(`${esc(name)}\\s*:\\s*up to\\s*(\\d{1,2})`, "i").exec(seg);
            if (cap) { f.duration_max = Number(cap[1]); break; }
          }
        }
        if (kind === "video") f.limits = limitsFor(f.label, seg.slice(seg.indexOf(h.id)));
        out.set(h.id, f);
      }
    });
  }
  // The default model, under the id "default" (mapArgs leaves `model` out, so the MCP picks it).
  const def = /defaults?\s+to\s+([A-Z][A-Za-z0-9.+]*(?:\s+[A-Za-z0-9.+]+){0,3}?)(?=\s*(?:[.;,(]|$|when|unless|if))/i.exec(mdesc + " " + desc)?.[1]?.trim();
  if (def) {
    const f: Found = { model_id: "default", label: `${def} (default)`, kind, via, ...(toolRes.length ? { resolutions: toolRes } : {}), ...(toolAr.length ? { aspect_ratios: toolAr } : {}), aspect_unverified: unverified(toolAr), notes: `${t.name} without a model — ${via} picks ${def}.` };
    if (kind === "video") {
      f.limits = limitsFor(def);
      // "Unlimited passes … cover Seedance 2.5 (up to 30 s; 720p or 1080p)"
      const cap = new RegExp(`${esc(def)}\\s*\\(up to\\s*(\\d{1,2})\\s*s`, "i").exec(desc);
      if (cap) { f.duration_min = 4; f.duration_max = Number(cap[1]); }
    }
    out.set("default", f);
  }
  return [...out.values()];
}

const sentences = (text: string) => text.split(/\n+|(?<=[.;:])\s+(?=[A-Z(])/).map((x) => x.trim()).filter(Boolean);
/** Standard ratios offered when a tool lists its ratios only as examples ("e.g. 16:9, 9:16, 1:1"). */
const COMMON_AR = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
/** A generate tool's own size / ratio options: its enums, else the values quoted in their descriptions. */
export function toolOptions(t: any): { res: string[]; ar: string[]; arExample: boolean } {
  const props = t.inputSchema?.properties?.params?.properties || t.inputSchema?.properties || {};
  const quotedVals = (x: string, re: RegExp) => [...new Set([...String(x || "").matchAll(/[`"“']([^`"”']{1,12})[`"”']/g)].map((m) => m[1]).filter((v) => re.test(v)))];
  const RES = /^(\d{3,4}p|\dk)$/i, AR = /^\d{1,2}:\d{1,2}$/;
  const resKey = ["resolution", "quality"].find((k) => k in props && (props[k].enum || []).some((v: string) => RES.test(v))) || ["resolution", "quality"].find((k) => k in props);
  const res: string[] = resKey ? ((props[resKey].enum || []).filter((v: string) => RES.test(v)).length ? props[resKey].enum.filter((v: string) => RES.test(v)) : quotedVals(props[resKey].description, RES)) : [];
  const arKey = ["aspect_ratio", "aspectRatio", "aspect"].find((k) => k in props);
  const ar: string[] = arKey ? ((props[arKey].enum || []).filter((v: string) => AR.test(v)).length ? props[arKey].enum.filter((v: string) => AR.test(v)) : quotedVals(props[arKey].description, AR)) : [];
  const arExample = !!arKey && !props[arKey].enum && /\be\.?g\.?|such as|for example/i.test(String(props[arKey].description || ""));
  return { res, ar, arExample };
}

type PriceAsk = { id: string; label?: string; kind: string; resolution?: string; seconds: number; others?: string[] };
/**
 * Credits for one run, read from an MCP's published price text (tool descriptions / account info) when it has no quote
 * tool. A price sentence belongs to the model it names, or else to the nearest model named before it; with several
 * models named, the most specific name wins ("Seedance 2.5 Flash" over "Seedance 2.5").
 */
export function priceFromText(text: string, m: PriceAsk): number | null {
  if (!text) return null;
  const keyOf = (id: string, label?: string) => [id, (label || "").replace(/\(default\)/i, "")].map(normId).filter((k) => k.length >= 4 && k !== "default");
  const mine = keyOf(m.id, m.label);
  const all = [...new Set([...mine, ...(m.others || []).map(normId).filter((k) => k.length >= 4 && k !== "default")])];
  const owner = (sent: string) => { const n = normId(sent); return all.filter((k) => n.includes(k)).sort((a, b) => b.length - a.length)[0] || null; };
  const sents = sentences(text);
  let current: string | null = null;
  for (const sent of sents) {
    const o = owner(sent);
    if (o) current = o;
    if (!/\d/.test(sent) || !/credits?|\bcr\b/i.test(sent)) continue;
    const who = o || current;
    const isMine = who ? mine.includes(who) : all.length <= 1;
    if (!isMine) continue;
    const v = readPrice(sent, m);
    if (v != null) return v;
  }
  return null;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const round2 = (n: number) => Math.round(n * 100) / 100;
function readPrice(s: string, m: PriceAsk): number | null {
  const N = "(\\d+(?:\\.\\d+)?)";
  const PER_S = "\\s*(?:credits?|cr)?\\s*(?:\\/\\s*s(?:ec(?:ond)?)?\\b|per\\s+sec(?:ond)?|a\\s+second|each\\s+second)";
  const CR = "\\s*(?:credits?|cr)\\b";
  const video = m.kind === "video";
  const res = (m.resolution || "").toLowerCase();
  // "50 credits per 15 seconds at 720p and 36 at 480p"
  const block = /(\d+(?:\.\d+)?)\s*credits?\s*per\s*(\d+)\s*(?:s|sec|secs|seconds?)\b([^.;]*)/i.exec(s);
  if (block && video) {
    const per = Number(block[2]) || 1;
    const pairs: [string, number][] = [];
    const first = /^\s*(?:at|for|@|in)\s*(\d{3,4}p|\dk)/i.exec(block[3]);
    if (first) pairs.push([first[1].toLowerCase(), Number(block[1])]);
    for (const x of block[3].matchAll(/(\d+(?:\.\d+)?)\s*(?:credits?\s*)?(?:at|for)\s*(\d{3,4}p|\dk)/gi)) if (!pairs.some(([r]) => r === x[2].toLowerCase()) || x.index) pairs.push([x[2].toLowerCase(), Number(x[1])]);
    const hit = pairs.find(([r]) => r === res) || (first ? [first[1], Number(block[1])] : null) || ["", Number(block[1])];
    if (res && pairs.length && !pairs.some(([r]) => r === res)) return null; // this size isn't priced
    return Math.round((Number(hit[1]) / per) * m.seconds);
  }
  // "low 1/2 (2K/4K), medium 2/4 (2K/4K), high 3/7 (2K/4K)" — tier by quality, first size is the default
  const tiers = [...s.matchAll(/\b([a-z]+)\s+(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\s*\(\s*(\w+)\s*\/\s*(\w+)\s*\)/gi)];
  if (tiers.length && !video) {
    const t = tiers.find((x) => x[1].toLowerCase() === res) || tiers.find((x) => /medium|standard|default/i.test(x[1])) || tiers[0];
    const sizeIdx = [t[4], t[5]].findIndex((z) => z.toLowerCase() === res);
    return Number(sizeIdx === 1 ? t[3] : t[2]);
  }
  if (res) {
    let r = new RegExp(`${esc(res)}\\s*[:=(–-]?\\s*${N}${PER_S}`, "i").exec(s) || new RegExp(`${N}${PER_S}\\s*(?:at|for|@|in)\\s*${esc(res)}`, "i").exec(s);
    if (r) return round2(Number(r[1]) * (video ? m.seconds : 1));
    r = new RegExp(`${esc(res)}\\s*[:=(–-]?\\s*${N}${CR}`, "i").exec(s) || new RegExp(`${N}${CR}\\s*(?:at|for|@|in|\\()\\s*${esc(res)}`, "i").exec(s);
    if (r) return video && /second|\/\s*s\b/i.test(s) ? round2(Number(r[1]) * m.seconds) : Number(r[1]);
  }
  let r = new RegExp(`${N}${PER_S}`, "i").exec(s);
  if (r && video) return round2(Number(r[1]) * m.seconds);
  r = new RegExp(`${N}${CR}\\s*(?:per|an?|each|\\/|for\\s+(?:an?|one|each))\\s*(?:image|picture|photo|generation|render)`, "i").exec(s);
  if (r && !video) return Number(r[1]);
  return null;
}
/** A JSON price table in an account result: { pricing: { "<model>": { "720p": 12 } | 12 } } → credits for this run. */
function priceFromJson(result: any, m: PriceAsk): number | null {
  const keys = [m.id, (m.label || "").replace(/\(default\)/i, "")].map(normId).filter((k) => k.length >= 4 && k !== "default");
  if (!keys.length) return null;
  let hit: number | null = null;
  for (const p of payloads(result)) walk(p, (k, v) => {
    if (hit != null || !keys.includes(normId(k))) return;
    const perSec = (o: any) => num(o?.credits_per_second ?? o?.per_second ?? o?.creditsPerSecond);
    let n = num(v) ?? (v && typeof v === "object" ? num(v[m.resolution || ""]) ?? perSec(v[m.resolution || ""]) ?? perSec(v) ?? num(v.credits ?? v.price ?? v.cost) : undefined);
    if (n == null) return;
    const isRate = m.kind === "video" && (perSec(v) != null || /second|per_s/i.test(JSON.stringify(v).slice(0, 200)));
    hit = isRate ? round2(n * m.seconds) : n;
  });
  return hit;
}

export async function syncModels(serverId: string) {
  const sb = getServiceSupabase()!;
  const { data: srv } = await sb.from("studio_mcp_servers").select("id,name,url").eq("id", serverId).eq("purpose", "generate").maybeSingle();
  if (!srv) throw Object.assign(new Error("MCP not found."), { status: 404 });
  const via = srv.name;
  const list: any = await mcpCall(serverId, "tools/list", {});
  const tools: any[] = list?.tools || [];
  const found = new Map<string, Found>();
  const add = (f: Found) => {
    const prev = found.get(f.model_id);
    found.set(f.model_id, prev ? { ...f, ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))) } : f);
  };
  const report: Record<string, any> = { tools: tools.length, catalog_tools: [] as string[], generate_tools: [] as string[], errors: [] as string[] };
  // Runway: its own model tables + whoami availability — never parameter names or other tools' prose.
  const rw = isRunway(srv);
  let runwayGaps = false; // a model Runway didn't answer for keeps its saved row
  if (rw) {
    const who = payloads(await mcpCall(serverId, "whoami", {}).catch((e: any) => { report.errors.push(`whoami: ${e.message}`); return null; })).find((x: any) => x && typeof x === "object" && !x._text) || null;
    // Runway answers "which models" and "what does each take" itself; a connection without those tools has them in prose.
    const has = (n: string) => tools.some((t) => t.name === n);
    if (has("list_models") && has("get_model")) {
      const live = await runwayLive((name, args) => mcpCall(serverId, name, args), who);
      live.models.forEach((m) => add({ ...(m as any), via }));
      report.errors.push(...live.errors);
      runwayGaps = live.errors.length > 0;
      report.catalog_tools.push(`list_models + get_model → ${found.size}`);
    } else {
      for (const m of runwayCatalog(tools, who)) add({ ...(m as any), via });
      report.catalog_tools.push(`generate_video + generate_image model tables${who ? " (whoami availability)" : ""} → ${found.size}`);
    }
    report.generate_tools.push("generate_video", "generate_image");
  }

  // Fuser: image/video node types from catalog_search — never their input sockets.
  const fz = !rw && isFuser(srv, tools);
  if (fz) {
    const ms = await fuserCatalog((name, args) => mcpCall(serverId, name, args), via, report);
    for (const m of ms) add(m as Found);
    report.generate_tools.push("canvas_edit + run_start");
  }
  // 0) capabilities tools (PixVerse style): models map per mode, with reference limits
  const caps = rw || fz ? null : tools.find((t) => /^capabilit/i.test(t.name) || /_capabilities$/i.test(t.name));
  if (caps) {
    const modes: string[] = String(caps.inputSchema?.properties?.mode?.description || "video, image, reference").split(/[\s,]+|\bor\b/).filter((m: string) => ["video", "image", "reference"].includes(m));
    for (const mode of [...new Set(modes.length ? modes : ["video", "image", "reference"])]) {
      try {
        const out = await mcpCall(serverId, caps.name, { mode });
        const ms = modelsFromCapabilities(out, mode === "image" ? "image" : "video", via, mode === "reference");
        // reference mode only adds limits to video models; it never creates rows on its own
        if (mode === "reference") ms.forEach((m) => { const prev = found.get(m.model_id); if (prev) prev.limits = m.limits; });
        else ms.forEach(add);
        report.catalog_tools.push(`${caps.name}{"mode":"${mode}"} → ${ms.length}`);
      } catch (e: any) {
        report.errors.push(`${caps.name}(${mode}): ${e.message}`);
      }
    }
  }
  // 1) other catalog tools — only when capabilities gave nothing; never app/template/audio/asset catalogs
  // Main video/image catalogs first (Magnific has 300+ tools: video_models_list must not lose out to retouch/upscale lists).
  // Prefer the explicit paginated catalog over older explore/price tools that return a subset.
  const runCatalogs = !found.size && !rw && !fz;
  const hasCursor = (t: any) => t.inputSchema?.properties?.after;
  const paged = runCatalogs
    ? tools.find((t) => t.name === "models_list" && hasCursor(t))
      || tools.find((t) => t.name === "models_explore" && hasCursor(t) && t.inputSchema?.properties?.action?.enum?.includes("list"))
    : null;
  let partialCatalog = (fz && report.errors.length > 0) || runwayGaps;
  if (paged) {
    const scans = await Promise.all(catalogCalls(paged).slice(0, 2).map(async (args) => {
      const maxLimit = num(paged.inputSchema?.properties?.limit?.maximum);
      const pageArgs = maxLimit ? { ...args, limit: Math.min(60, maxLimit) } : args;
      const result = await readPagedModelCatalog((page) => mcpCall(serverId, paged.name, page), pageArgs, (args.type as any) || null, via);
      return { args, ...result };
    }));
    for (const result of scans) {
      result.models.forEach(add);
      report.catalog_tools.push(`${paged.name}${JSON.stringify(result.args)} → ${result.models.length}`);
      if (!result.complete) {
        partialCatalog = true;
        report.errors.push(`${paged.name}: ${"error" in result ? result.error : "Catalog pagination did not complete."}`);
      }
    }
  }
  const rank = (n: string) => (/^(videos?|images?)_models?_list$|^list_(video|image)_models$/i.test(n) ? 0 : /(video|image)/i.test(n) && /list|explore|catalog/i.test(n) ? 1 : 2);
  const catalogs = !runCatalogs ? [] : tools
    .filter((t) => t !== paged && /model|catalog|feature|pricing|price|explore/i.test(t.name) && !isGenTool(t.name.toLowerCase()) && !/upload|delete|train|import|mini_app|template|audio|voice|music|studio|banner|asset|retouch|upscale|modify|speak|models3d|_show$|_settings$|agent_/i.test(t.name))
    .sort((a, b) => rank(a.name) - rank(b.name)).slice(0, paged ? 3 : 4);
  for (const t of catalogs) {
    for (const args of catalogCalls(t).slice(0, 2)) {
      try {
        const out = await mcpCall(serverId, t.name, args);
        const k = (args.type as any) || kindOf(t.name.toLowerCase());
        let ms = modelsFromResult(out, k, via);
        if (!ms.length) ms = modelsFromText(textOf(out), k, via);
        ms.forEach(add);
        report.catalog_tools.push(`${t.name}${Object.keys(args).length ? JSON.stringify(args) : ""} → ${ms.length}`);
      } catch (e: any) {
        report.errors.push(`${t.name}: ${e.message}`);
      }
    }
  }
  // 2) + 3) generate tools' schemas
  for (const t of rw || fz ? [] : tools) {
    const name = String(t.name || "").toLowerCase();
    if (!isGenTool(name)) continue;
    const k = kindOf(name, t.description || "");
    if (!k) continue;
    const props = t.inputSchema?.properties?.params?.properties || t.inputSchema?.properties || {};
    const key = MODEL_KEYS.find((x) => x in props);
    if (!key) continue;
    report.generate_tools.push(t.name);
    const p = props[key];
    const ids: string[] = [...(p.enum || []), ...((p.anyOf || p.oneOf || []).flatMap((x: any) => x.enum || (x.const ? [x.const] : [])))];
    const labels = new Map<string, string>(((p.anyOf || p.oneOf || []) as any[]).filter((x) => x.const && x.title).map((x) => [x.const, x.title]));
    if (!ids.length && typeof p.description === "string") {
      for (const m of p.description.matchAll(/[`'"]([a-z0-9][a-z0-9._:/-]{1,40})[`'"]/gi)) if (!/^(model|string|default)$/i.test(m[1])) ids.push(m[1]);
    }
    for (const id of ids) if (typeof id === "string" && ID_RE.test(id)) add({ model_id: id, label: labels.get(id), kind: k, via });
    // 2b) models named only in the tool's prose + its default (KreatorFlow's Seedance video models)
    const prose = modelsFromDescription(t, k, via);
    const listed = [...found.values()].filter((f) => f.kind === k);
    for (const f of prose) {
      // only when this MCP lists no models of this kind at all (Higgsfield/PixVerse/Magnific never get a "default" row)
      if (f.model_id === "default" && listed.length) continue;
      if (found.has(f.model_id)) { const prev = found.get(f.model_id)!; found.set(f.model_id, { ...f, ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))) }); }
      else add(f);
    }
    if (prose.length) report.catalog_tools.push(`${t.name} (description) → ${prose.length}`);
    // catalog models (list_models) that came without sizes / ratios take the generate tool's own options
    const opt = toolOptions(t);
    const hasRefInput = Object.keys(props).some((x) => /image|frame|reference|video|audio_ref|audios/.test(x) && x !== "audio");
    for (const f of found.values()) if (f.kind === k && f.via === via) {
      if (!f.aspect_ratios?.length && opt.ar.length) { f.aspect_ratios = opt.ar; f.aspect_unverified ||= opt.arExample ? COMMON_AR.filter((x) => !opt.ar.includes(x)) : []; }
      if (!f.resolutions?.length && opt.res.length) f.resolutions = opt.res;
      if (!f.limits && !hasRefInput && prose.length) f.limits = { image: 0, video: 0, audio: 0 }; // generate_image takes no references
    }
  }

  // 4) "Available models:" lists inside any tool option's description (Descript's Agent Underlord: `- claude-opus-5.5 (cost: high)`).
  //    These are AI-agent models, not image/video generators — stored as kind "agent" so the composer never offers them for generation.
  for (const t of rw || fz ? [] : tools) {
    const props = { ...(t.inputSchema?.properties || {}), ...(t.inputSchema?.properties?.params?.properties || {}) };
    for (const [key, p] of Object.entries<any>(props)) {
      const d = typeof p?.description === "string" ? p.description : "";
      const at = d.search(/available models?\s*:/i);
      if (at < 0) continue;
      let n = 0;
      for (const m of d.slice(at).matchAll(/^\s*[-*•]\s*`?([a-z0-9][a-z0-9._:/-]{1,60})`?\s*(?:\(([^)]*)\))?/gim)) {
        const id = m[1];
        const extra = (m[2] || "").trim();
        const cost = /cost\s*:\s*([a-z-]+)/i.exec(extra)?.[1];
        const alias = /alias(?:\s+(?:of|for))?\s*:?\s*([a-z0-9._-]+)/i.exec(extra)?.[1];
        add({
          model_id: id, kind: "agent", via,
          label: id === "auto" ? "Auto (agent picks)" : undefined,
          notes: [`${t.name}.${key}`, cost ? `cost: ${cost}` : null, alias ? `alias of ${alias}` : null, !cost && !alias && extra ? extra.slice(0, 80) : null].filter(Boolean).join(" · "),
        });
        n++;
      }
      if (n) report.catalog_tools.push(`${t.name}.${key} (schema list) → ${n}`);
    }
  }

  // upsert
  const { data: existing } = await sb.from("studio_mcp_models").select("model_id,source").eq("server_id", serverId);
  const have = new Map((existing || []).map((r: any) => [r.model_id, r.source]));
  const now = new Date().toISOString();
  let added = 0, updated = 0, priced = 0;
  let pos = 200 + (existing?.length || 0);
  for (const f of found.values()) {
    if (f.credits_per_second && Object.keys(f.credits_per_second).length) priced++;
    const fields: Record<string, unknown> = { synced_at: now };
    if (f.label) fields.label = f.label;
    if (f.kind) fields.kind = f.kind;
    if (f.duration_options?.length) fields.duration_options = f.duration_options;
    if (f.duration_min) fields.duration_min = f.duration_min;
    if (f.duration_max) fields.duration_max = f.duration_max;
    if (f.resolutions?.length) fields.resolutions = f.resolutions;
    if (f.aspect_ratios?.length) fields.aspect_ratios = f.aspect_ratios;
    if (fz && f.model_id !== "FalMuseVideoNode") fields.credits_per_second = {};
    else if (f.credits_per_second && Object.keys(f.credits_per_second).length) fields.credits_per_second = f.credits_per_second;
    // Runway's answer is complete, so what a model no longer has is cleared too.
    if (rw) Object.assign(fields, { duration_options: f.duration_options || null, duration_min: f.duration_min ?? null, duration_max: f.duration_max ?? null, resolutions: f.resolutions || [], aspect_ratios: f.aspect_ratios || [], credits_per_second: f.credits_per_second || {} });
    if (f.notes) fields.notes = f.notes;
    if (f.limits) fields.limits = f.limits;
    if (f.roles) fields.roles = f.roles;
    if (f.frames != null) fields.frames = f.frames;
    if (f.free_mode !== undefined) fields.free_mode = f.free_mode;
    if (f.aspect_unverified) fields.aspect_unverified = f.aspect_unverified;
    if (have.has(f.model_id)) {
      // Seeded / Claude rows keep their hand-checked numbers; only fill what the MCP adds on top.
      const src = have.get(f.model_id);
      const patch = !fz && (src === "seed" || src === "claude") ? { synced_at: now, ...(f.free_mode !== undefined ? { free_mode: f.free_mode } : {}) } : fields;
      const { error } = await sb.from("studio_mcp_models").update(patch).eq("server_id", serverId).eq("model_id", f.model_id);
      if (error) { report.errors.push("Could not update " + f.model_id + ": " + error.message); partialCatalog = true; } else updated++;
    } else {
      const { error } = await sb.from("studio_mcp_models").insert({ server_id: serverId, model_id: f.model_id, label: f.label || nice(f.model_id), kind: f.kind || "video", limits: {}, source: "mcp", position: pos++, ...fields });
      if (error) { report.errors.push("Could not add " + f.model_id + ": " + error.message); partialCatalog = true; } else added++;
    }
  }
  let removed = 0;
  if ((found.size || (fz && !report.errors.length)) && !partialCatalog) {
    const stale = (existing || []).filter((r: any) => r.source === "mcp" && !found.has(r.model_id)).map((r: any) => r.model_id);
    if (stale.length) { await sb.from("studio_mcp_models").delete().eq("server_id", serverId).eq("source", "mcp").in("model_id", stale); removed = stale.length; }
  }
  const accTool = await balanceTool(serverId).catch(() => null);
  if (accTool) {
    const acc = await mcpCall(serverId, accTool, {}).catch(() => null);
    if (acc) report.account = { tool: accTool, text: (textOf(acc) || JSON.stringify(acc.structuredContent || {})).slice(0, 4000) };
  }
  Object.assign(report, { found: found.size, added, updated, priced, removed, at: now });
  await sb.from("studio_mcp_connections").update({
    tools: tools.map((t) => ({ name: t.name, description: String(t.description || "").slice(0, isGenTool(String(t.name).toLowerCase()) || /account|balance|credit|pric|model/i.test(t.name) ? 6000 : 600), input: t.inputSchema })).slice(0, 120),
    sync_report: report,
    tools_synced_at: now,
  }).eq("server_id", serverId);
  return report;
}

/* ---------- quotes ---------- */
/** Total credit balance from an account/balance tool result. */
export function creditTotal(result: any): number | null {
  let total: number | null = null, sum = 0, parts = 0;
  for (const p of payloads(result)) walk(p, (k, v, parent) => {
    if (total != null) return;
    if (/^(total|total_credits|balance|credits_total|available|available_credits|remaining|remaining_credits)$/i.test(k) && num(v) != null) total = num(v)!;
    else if (/^credits?$/i.test(k) && num(v) != null) total = num(v)!;
    else if (/^credit_(daily|monthly|package|gift)/i.test(k) && num(v) != null && parent) { sum += num(v)!; parts++; }
  });
  return total ?? (parts ? sum : null);
}
export function creditsIn(result: any): number | null {
  let best: number | null = null;
  for (const p of payloads(result)) walk(p, (k, v) => {
    if (best != null) return;
    if (/^(credits?|total_credits|credit_cost|cost|price|total|amount|credits_required|estimated_credits)$/i.test(k) && num(v) != null) best = num(v)!;
  });
  if (best == null) {
    const m = textOf(result).match(/(\d+(?:\.\d+)?)\s*(?:credits?|points?)/i);
    if (m) best = Number(m[1]);
  }
  return best;
}

/** The MCP's own balance tool (account / balance / credits …), found once per server. */
const balanceTools = new Map<string, { at: number; name: string | null }>();
export async function balanceTool(serverId: string): Promise<string | null> {
  const hit = balanceTools.get(serverId);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.name;
  const list: any = await mcpCall(serverId, "tools/list", {}).catch(() => null);
  const tools: any[] = list?.tools || [];
  const t = tools.find((x) => /^(account|balance|credits|me|get_balance|get_credits|get_account|account_get|account_info|credit_balance)$/i.test(x.name))
    || tools.find((x) => /(^|_)(balance|credits)($|_)/i.test(x.name) && !/workspace|transaction|history|usage|plans/i.test(x.name) && !(x.inputSchema?.required || []).length)
    // Runway: whoami carries credits { plan, purchased, total } (show_plans_and_credits is a UI card)
    || (tools.some((x) => x.name === "show_plans_and_credits") ? tools.find((x) => x.name === "whoami") : undefined);
  const name = t?.name || null;
  if (list) balanceTools.set(serverId, { at: Date.now(), name });
  return name;
}
export async function balanceOf(serverId: string): Promise<{ balance: number | null; tool: string | null; spent?: number | null; spent_since?: string }> {
  const tool = await balanceTool(serverId).catch(() => null);
  if (!tool) return { balance: null, tool: null };
  if (tool === "account_get") {
    // Fuser: personal credits, and this month's charges.
    const d = new Date(); const since = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
    const [acc, month] = await Promise.all([
      mcpCall(serverId, tool, { context: "Studio OS shows credits left." }).catch(() => null),
      mcpCall(serverId, tool, { kind: "runs", since, context: "Studio OS shows credits spent this month." }).catch(() => null),
    ]);
    return { balance: fuserBalance(acc) ?? creditTotal(acc), tool, spent: month ? fuserSpent(month) : null, spent_since: since };
  }
  return { balance: creditTotal(await mcpCall(serverId, tool, {}).catch(() => null)), tool };
}

/** Free-mode status for the composer: Higgsfield reports whether Unlimited is usable right now and how many are left. */
async function freeQuote(serverId: string, name: string) {
  if (/higgsfield/i.test(name)) {
    const out: any = await mcpCall(serverId, "models_explore", { action: "list", unlim: true, limit: 1, context: "Studio OS: is Unlimited usable right now" }).catch(() => null);
    let unlim: any = null;
    for (const p of payloads(out)) if (p?.unlim) unlim = p.unlim;
    return { credits: 0, unit: "credits", exact: true, free: { mode: "unlimited", available: unlim ? !!unlim.available : null, remaining: unlim?.remaining ?? null, expires_at: unlim?.expires_at ?? null } };
  }
  return { credits: null, unit: "credits", exact: false, free: { mode: "relax", available: null, remaining: null, expires_at: null } };
}

export async function quote(serverId: string, body: { kind: string; prompt?: string; settings?: Record<string, any>; references?: PromptRef[] }) {
  const sb = getServiceSupabase()!;
  const { data: srv } = await sb.from("studio_mcp_servers").select("name,url").eq("id", serverId).eq("purpose", "generate").maybeSingle();
  if (!srv) throw Object.assign(new Error("MCP not found."), { status: 404 });
  const prompt = body.prompt || "quote";
  if (body.settings?.free) return freeQuote(serverId, srv.name);
  if (/higgsfield/i.test(srv.name + srv.url)) {
    const { params } = higgsfieldPayload({ prompt, kind: body.kind, settings: body.settings, references: (body.references || []).filter((r) => r.media_id) });
    const tool = body.kind === "image" ? "estimate_image_cost" : "estimate_video_cost";
    const out = await mcpCall(serverId, tool, { params, context: "Studio OS composer price preview" });
    if (out?.isError) throw new Error(textOf(out).slice(0, 200) || "Quote refused.");
    return { credits: creditsIn(out), unit: "credits", exact: true };
  }
  const list: any = await mcpCall(serverId, "tools/list", {});
  // Magnific: simulate_cost { tool, arguments } prices any generator, read-only.
  if ((list?.tools || []).some((x: any) => x.name === "simulate_cost")) {
    const s = body.settings || {};
    const dur = parseInt(String(s.duration || ""), 10);
    const args: Record<string, unknown> = body.kind === "image"
      ? { ...(s.model && s.model !== "auto" ? { mode: s.model } : {}), count: Number(s.count) || 1, ...(s.aspect ? { aspectRatio: s.aspect } : {}), ...(s.resolution ? { resolution: s.resolution } : {}), ...((body.references || []).length ? { pendingImageReferenceCount: Math.min(12, (body.references || []).filter((r) => r.type === "image").length) } : {}) }
      : { ...(s.model && s.model !== "auto" ? { slug: s.model } : {}), duration: dur || 5, ...(s.resolution ? { resolution: s.resolution } : {}), ...(s.aspect ? { aspectRatio: s.aspect } : {}), ...((body.references || []).some((r) => r.type === "video") ? { hasVideoReference: true } : {}), ...((body.references || []).length ? { hasReferenceInput: true } : {}) };
    const out = await mcpCall(serverId, "simulate_cost", { tool: body.kind === "image" ? "images_generate" : "video_generate", arguments: args });
    let credits: number | null = null, exact = false;
    for (const p of payloads(out)) if (p && typeof p === "object" && "credits" in p) { credits = num(p.payment?.userPayableCredits ?? p.credits) ?? null; exact = p.certainty === "exact"; }
    const { balance } = await balanceOf(serverId);
    return { credits, unit: "credits", exact, balance, ...(credits == null ? { note: `${srv.name} couldn't price these settings` } : {}) };
  }
  const want = body.kind === "image" ? /image/ : /video/;
  // Only a generation price tool counts: skip mini-app/template/audio quotes (PixVerse's mini_app_quote needs an app_id)
  // and any tool that requires arguments we can't fill from a prompt's settings.
  const fillable = /^(prompt|model|model_id|duration|seconds|resolution|quality|aspect_ratio|aspect|mode|kind|type|params|context|count)$/i;
  const t = (list?.tools || []).find((x: any) => /estimat|quote|cost|price/i.test(x.name)
    && !/mini_?app|template|audio|voice|music|studio|batch|gpu|asset|ads?_/i.test(x.name)
    && (want.test(x.name) || !/image|video/.test(x.name))
    && ((x.inputSchema?.required || []) as string[]).every((r) => fillable.test(r)));
  if (!t) {
    // No non-billing quote tool (KreatorFlow): estimate from model-specific rates only — never the balance or a generic rate.
    return estimate(serverId, srv, list?.tools || [], body);
  }
  const out = await mcpCall(serverId, t.name, mapArgs(t, { prompt, settings: body.settings }, body.references || []));
  return { credits: out?.isError ? null : creditsIn(out), unit: "credits", exact: true };
}

/**
 * Studio prices verified outside the MCP (the provider's website), per second at one size. The connector's own surcharge
 * is applied on top from its account tool (KreatorFlow get_account: creditMultiplier 1.1, "rounded to the nearest credit,
 * never less than the studio price").
 */
export const VERIFIED_RATES: { host: RegExp; model: string; kind: "video" | "image"; resolution: string; studioPerSecond: number; source: string }[] = [
  { host: /kreatorflow\.ai/i, model: "seedance25", kind: "video", resolution: "720p", studioPerSecond: 4.4, source: "kreatorflow.ai: Seedance 2.5 720p — 66 credits for 15 s, 88 for 20 s" },
];
export const connectorPrice = (studio: number, mult: number) => Math.max(Math.ceil(studio - 1e-9), Math.round(studio * mult));

type Estimate = { credits: number | null; unit: string; exact: false; estimate: true; basis?: string; note?: string; balance: number | null; warnings?: string[] };
export async function estimate(serverId: string, srv: { name: string; url: string }, tools: any[], body: { kind: string; settings?: Record<string, any>; references?: PromptRef[] }): Promise<Estimate> {
  const sb = getServiceSupabase()!;
  const accTool = await balanceTool(serverId).catch(() => null);
  const acc = accTool ? await mcpCall(serverId, accTool, {}).catch(() => null) : null;
  const { data: rows } = await sb.from("studio_mcp_models").select("model_id,label,credits_per_second,notes").eq("server_id", serverId);
  const runway = isRunway(srv) ? await runwayModel((name, args) => mcpCall(serverId, name, args), serverId, String(body.settings?.model || "")).catch(() => null) : null;
  return estimateFrom({ srv, tools, acc, rows: rows || [], body, runway });
}

/** The estimate itself, with no I/O: the MCP's tools, its account result and the synced model rows in, credits out. */
export function estimateFrom({ srv, tools, acc, rows, body, runway }: { runway?: RunwayModel | null; srv: { name: string; url: string }; tools: any[]; acc: any; rows: any[]; body: { kind: string; settings?: Record<string, any>; references?: PromptRef[] } }): Estimate {
  const s = body.settings || {};
  const kind = body.kind === "image" ? "image" : "video";
  const PLAIN = /^(videos?_generate|generate_videos?|create_videos?|text_to_video|images?_generate|generate_images?|create_images?|text_to_image)$/;
  // the plain generator first — never a side tool such as generate_product_marketing_video
  const gen = tools.filter((x) => isGenTool(String(x.name).toLowerCase()) && kindOf(String(x.name).toLowerCase(), x.description || "") === kind)
    .sort((a, b) => (PLAIN.test(a.name) ? 0 : 1) - (PLAIN.test(b.name) ? 0 : 1));
  const balance = acc ? creditTotal(acc) : null;
  let mult = 1;
  if (acc) for (const p of payloads(acc)) walk(p, (k, v) => { if (/^(credit_?multiplier|price_?multiplier)$/i.test(k) && num(v)) mult = num(v)!; });
  if (mult === 1 && /kreatorflow\.ai/i.test(srv.url)) mult = 1.1; // stated on get_account: connector runs cost 10% more
  const row: any = (rows || []).find((r: any) => r.model_id === String(s.model || ""));
  const label = row?.label;
  const name = String(label || s.model || "this model").replace(/\s*\(default\)/i, "");
  const res = s.resolution ? String(s.resolution) : undefined;
  const secs = parseInt(String(s.duration || ""), 10) || 5;
  // Every model the price text could be about — synced rows and every model the tools' own text names — so a sentence
  // about "Seedance 2.5 Flash" is never read as Seedance 2.5's price, even if Flash isn't synced.
  const named = gen.flatMap((t) => modelsFromDescription(t, kind, srv.name)).filter((f) => f.model_id !== "default");
  const others = [...(rows || []).filter((r: any) => r !== row).flatMap((r: any) => [r.model_id, String(r.label || "").replace(/\(default\)/i, "")]),
    ...named.filter((f) => f.model_id !== String(s.model || "")).flatMap((f) => [f.model_id, f.label || ""])].filter((x) => normId(x) !== normId(name));
  const m = { id: String(s.model || ""), label, others, kind, resolution: res, seconds: secs };
  if (isRunway(srv)) {
    const cat = runway || runwayCatalog(tools).find((x) => x.model_id === String(s.model || "")) || null;
    const rwWarn = runwayRefWarnings(cat, body.references || [], kind);
    const rates = cat?.credits_per_second || {};
    const k = kind === "image" ? String(s.resolution || "").toUpperCase() : String(res || "").toLowerCase().replace(/^2160p$/, "4k");
    const per = num(rates[k] ?? rates.default ?? (!k ? (kind === "video" ? rates["720p"] : Object.values(rates)[0]) : undefined));
    const n = kind === "image" ? Math.max(1, Number(s.count) || 1) : (parseInt(String(s.duration || ""), 10) || 10);
    const rname = cat?.label || name;
    const at2 = `${kind === "image" ? `${n} image${n > 1 ? "s" : ""}` : `${n}s`}${k ? ` at ${k}` : ""}`;
    const o = (credits: number | null, basis?: string, note?: string): Estimate => ({ credits, unit: "credits", exact: false, estimate: true, basis, note, balance, ...(rwWarn.length ? { warnings: rwWarn } : {}) });
    if (per != null) return o(Math.ceil(Math.max(per * n, cat?.min_credits || 0) - 1e-9), `Runway's published ${rname} rate · ${per} credits/${kind === "image" ? "image" : "s"} · ${at2}`);
    const meas = row?.credits_per_second && /measured/i.test(row?.notes || "") ? num(row.credits_per_second[String(s.resolution || "")] ?? row.credits_per_second.default) : undefined;
    if (meas != null) return o(Math.round(meas * n), `measured from your last ${rname} run · ${at2}`);
    return o(null, undefined, `Estimate unavailable — Runway publishes no rate for ${rname}${k ? ` at ${k}` : ""}. Studio OS measures it from your first run.`);
  }
  const warnings = refWarnings(gen[0], body.references || [], srv.name);
  const out = (credits: number | null, basis?: string, note?: string): Estimate => ({ credits, unit: "credits", exact: false, estimate: true, basis, note, balance, ...(warnings.length ? { warnings } : {}) });
  const at = `${kind === "image" ? "1 image" : `${secs}s`}${res ? ` at ${res}` : ""}`;

  // Fuser: the node's catalog price (per second, per resolution, or a flat "from" price per run).
  if (isFuser(srv, tools)) {
    if (s.model !== "FalMuseVideoNode") return out(null, undefined, "The selected Fuser variant, options and media are priced by an exact graph quote before generation.");
    const r = row?.credits_per_second || {};
    const key = res || "";
    const per = num(r[key] ?? r[key.toLowerCase()] ?? r.default);
    const run = num(r["run:" + key] ?? r["run:" + key.toLowerCase()] ?? r.run);
    if (per != null) return out(Math.ceil(per * (kind === "image" ? 1 : secs) - 1e-9), `Fuser's ${name} price · ${per} credits/${kind === "image" ? "image" : "s"} · ${at}`);
    if (run != null) return out(run, `Fuser's ${name} price · from ${run} credits a run${res ? ` (${res} may cost more)` : ""}`);
    return out(null, undefined, `Fuser lists no price for ${name} yet — sync Fuser in Settings, or the run shows the exact charge.`);
  }
  // 1) prices the MCP itself publishes (already connector prices)
  const pub = (acc ? priceFromJson(acc, m) : null) ?? priceFromText([...gen.map((x) => String(x.description || "")), acc ? textOf(acc) : ""].join("\n"), m);
  if (pub != null) return out(pub, `${srv.name}'s published ${name} rate · ${at}`);
  // 2) what this model really cost on an earlier run here (balance before − after)
  const measured = row?.credits_per_second && /measured/i.test(row?.notes || "") ? num(row.credits_per_second[res || ""] ?? row.credits_per_second.default) : undefined;
  if (measured != null) return out(Math.round(kind === "image" ? measured : measured * secs), `measured from your last ${name} run · ${at}`);
  // 3) studio rates verified on the provider's website, plus the connector surcharge
  const v = VERIFIED_RATES.find((r) => r.host.test(srv.url) && r.kind === kind && r.resolution === res && [normId(name), normId(String(s.model || ""))].includes(r.model));
  if (v) {
    const studio = v.studioPerSecond * (kind === "image" ? 1 : secs);
    return out(connectorPrice(studio, mult), `${srv.name} website rate ${v.studioPerSecond}/s${mult !== 1 ? ` + ${Math.round((mult - 1) * 100)}% MCP` : ""} · ${at}`);
  }
  return out(null, undefined, `Estimate unavailable — ${srv.name} publishes no verified rate for ${name}${res ? ` at ${res}` : ""}`);
}

/** References a generate tool can't take, said plainly (Studio OS refuses the run rather than dropping them). */
export function refWarnings(t: any, refs: PromptRef[], via: string): string[] {
  if (!t) return [];
  const plan = refPlan(t, refs);
  const w: string[] = [];
  if (plan.unsent.image) w.push(`${via}'s ${t.name} takes ${plan.slots.image ? `only ${plan.slots.image === 1 ? "one start image (first_frame)" : `${plan.slots.image} images`}` : "no image references"} — ${plan.unsent.image} of your image reference${plan.unsent.image > 1 ? "s" : ""} can't be sent.`);
  if (plan.unsent.video) w.push(`${via}'s ${t.name} has no slot for ${plan.unsent.video} video reference${plan.unsent.video > 1 ? "s" : ""}.`);
  if (plan.unsent.audio) w.push(`${via}'s ${t.name} has no slot for ${plan.unsent.audio} audio reference${plan.unsent.audio > 1 ? "s" : ""}.`);
  if (plan.needsFirstFrame) w.push(`${via} needs a start image (first_frame) for audio references.`);
  return w;
}

export function registerMcpModelRoutes(app: Express) {
  // Remaining credits on each signed-in MCP (its own account/balance tool). Cached a minute; fresh:true re-reads.
  const balances = new Map<string, { at: number; v: any }>();
  app.post("/api/studio-os/mcp-balance", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const ids: string[] = Array.isArray(req.body?.server_ids) ? req.body.server_ids.map(String).slice(0, 12) : [];
    const out: Record<string, { balance: number | null; tool: string | null; at: string; error?: string }> = {};
    await Promise.all(ids.map(async (id) => {
      const hit = balances.get(id);
      if (hit && !req.body?.fresh && Date.now() - hit.at < 60_000) { out[id] = hit.v; return; }
      try {
        const r = await balanceOf(id);
        const v = { ...r, at: new Date().toISOString() };
        balances.set(id, { at: Date.now(), v });
        out[id] = v;
      } catch (e: any) {
        out[id] = { balance: null, tool: null, at: new Date().toISOString(), error: e.message || "Couldn't read the balance" };
      }
    }));
    res.json({ balances: out });
  });

  app.post("/api/studio-os/mcp-models/sync", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    if (!getServiceSupabase()) return res.status(503).json({ error: "Not configured." });
    try {
      res.json(await syncModels(String(req.body?.server_id || "")));
    } catch (e: any) {
      res.status(e.status || 502).json({ error: e.message || "Sync failed." });
    }
  });

  const cache = new Map<string, { at: number; v: any }>();
  app.post("/api/studio-os/mcp-quote", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    if (!getServiceSupabase()) return res.status(503).json({ error: "Not configured." });
    const b = req.body || {};
    const key = JSON.stringify([b.server_id, b.kind, b.settings?.model, b.settings?.duration, b.settings?.resolution, b.settings?.aspect, !!b.settings?.free, (b.references || []).map((r: any) => r.type).join(",")]);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return res.json(hit.v);
    try {
      const v = await quote(String(b.server_id || ""), b);
      cache.set(key, { at: Date.now(), v });
      res.json(v);
    } catch (e: any) {
      res.status(e.status || 502).json({ error: e.message || "Quote failed." });
    }
  });
}
