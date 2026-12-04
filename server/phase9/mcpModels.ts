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
import { mapArgs, payloads, textOf, walk } from "./promptGenerate.js";
import { higgsfieldPayload, type PromptRef } from "../../src/studio-os/prompts/models.js";

type Found = {
  model_id: string; label?: string; kind?: "video" | "image" | "agent"; limits?: Record<string, number>; frames?: boolean;
  duration_min?: number; duration_max?: number; duration_options?: number[]; resolutions?: string[]; aspect_ratios?: string[];
  credits_per_second?: Record<string, number>; notes?: string; via: string;
  /** Runs without credits on this MCP: Higgsfield "Unlimited" (supports_unlim), PixVerse "Relax" (off_peak). null = known not to. */
  free_mode?: "unlimited" | "relax" | null;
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
    const k = kindOf(String(v.type || v.kind || v.category || "").toLowerCase()) || kindHint;
    if (k) f.kind = k;
    const durs = v.durations || v.duration_options || v.allowed_durations || v.duration?.options;
    if (Array.isArray(durs)) f.duration_options = durs.map(num).filter((n): n is number => !!n);
    const dmin = num(v.duration_min ?? v.min_duration ?? v.duration?.min), dmax = num(v.duration_max ?? v.max_duration ?? v.duration?.max);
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

export async function syncModels(serverId: string) {
  const sb = getServiceSupabase()!;
  const { data: srv } = await sb.from("studio_mcp_servers").select("id,name,url").eq("id", serverId).maybeSingle();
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

  // 0) capabilities tools (PixVerse style): models map per mode, with reference limits
  const caps = tools.find((t) => /^capabilit/i.test(t.name) || /_capabilities$/i.test(t.name));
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
  const rank = (n: string) => (/^(videos?|images?)_models?_list$|^list_(video|image)_models$/i.test(n) ? 0 : /(video|image)/i.test(n) && /list|explore|catalog/i.test(n) ? 1 : 2);
  const catalogs = found.size ? [] : tools
    .filter((t) => /model|catalog|feature|pricing|price|explore/i.test(t.name) && !isGenTool(t.name.toLowerCase()) && !/upload|delete|train|import|mini_app|template|audio|voice|music|studio|banner|asset|retouch|upscale|modify|speak|models3d|_show$|_settings$|agent_/i.test(t.name))
    .sort((a, b) => rank(a.name) - rank(b.name)).slice(0, 4);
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
  for (const t of tools) {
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
  }

  // 4) "Available models:" lists inside any tool option's description (Descript's Agent Underlord: `- claude-opus-5.5 (cost: high)`).
  //    These are AI-agent models, not image/video generators — stored as kind "agent" so the composer never offers them for generation.
  for (const t of tools) {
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
    if (f.credits_per_second && Object.keys(f.credits_per_second).length) fields.credits_per_second = f.credits_per_second;
    if (f.notes) fields.notes = f.notes;
    if (f.limits) fields.limits = f.limits;
    if (f.frames != null) fields.frames = f.frames;
    if (f.free_mode !== undefined) fields.free_mode = f.free_mode;
    if (have.has(f.model_id)) {
      // Seeded / Claude rows keep their hand-checked numbers; only fill what the MCP adds on top.
      const src = have.get(f.model_id);
      const patch = src === "seed" || src === "claude" ? { synced_at: now, ...(f.free_mode !== undefined ? { free_mode: f.free_mode } : {}) } : fields;
      await sb.from("studio_mcp_models").update(patch).eq("server_id", serverId).eq("model_id", f.model_id);
      updated++;
    } else {
      await sb.from("studio_mcp_models").insert({ server_id: serverId, model_id: f.model_id, label: f.label || nice(f.model_id), kind: f.kind || "video", limits: {}, source: "mcp", position: pos++, ...fields });
      added++;
    }
  }
  let removed = 0;
  if (found.size) {
    const stale = (existing || []).filter((r: any) => r.source === "mcp" && !found.has(r.model_id)).map((r: any) => r.model_id);
    if (stale.length) { await sb.from("studio_mcp_models").delete().eq("server_id", serverId).eq("source", "mcp").in("model_id", stale); removed = stale.length; }
  }
  Object.assign(report, { found: found.size, added, updated, priced, removed, at: now });
  await sb.from("studio_mcp_connections").update({
    tools: tools.map((t) => ({ name: t.name, description: String(t.description || "").slice(0, 600), input: t.inputSchema })).slice(0, 120),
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
  const t = tools.find((x) => /^(account|balance|credits|me|get_balance|get_credits|get_account|account_info|credit_balance)$/i.test(x.name))
    || tools.find((x) => /(^|_)(balance|credits)($|_)/i.test(x.name) && !/workspace|transaction|history|usage|plans/i.test(x.name) && !(x.inputSchema?.required || []).length);
  const name = t?.name || null;
  if (list) balanceTools.set(serverId, { at: Date.now(), name });
  return name;
}
export async function balanceOf(serverId: string): Promise<{ balance: number | null; tool: string | null }> {
  const tool = await balanceTool(serverId).catch(() => null);
  if (!tool) return { balance: null, tool: null };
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
  const { data: srv } = await sb.from("studio_mcp_servers").select("name,url").eq("id", serverId).maybeSingle();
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
    const { balance } = await balanceOf(serverId);
    return { credits: null, unit: "credits", exact: false, balance, note: `${srv.name} doesn't publish prices through its MCP` };
  }
  const out = await mcpCall(serverId, t.name, mapArgs(t, { prompt, settings: body.settings }, body.references || []));
  return { credits: out?.isError ? null : creditsIn(out), unit: "credits", exact: true };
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
    const key = JSON.stringify([b.server_id, b.kind, b.settings?.model, b.settings?.duration, b.settings?.resolution, b.settings?.aspect, !!b.settings?.free, (b.references || []).length]);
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
