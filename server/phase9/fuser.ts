/**
 * Fuser (mcp.fuser.studio) is a node canvas, not a one-call generator. Its catalog_search returns node types — each
 * image or video model is a node ("KlingVideoNode" …) with input sockets (prompt, duration, resolution …) and a price.
 * The generic sync must never read those sockets as models; this reads the nodes themselves.
 */
import { payloads, textOf, walk } from "./promptGenerate.js";

export type FuserModel = {
  model_id: string; label?: string; kind: "video" | "image"; notes?: string; via: string;
  duration_options?: number[]; duration_min?: number; duration_max?: number; resolutions?: string[]; aspect_ratios?: string[]; limits?: Record<string, number>; frames?: boolean;
  /** credits per second ("default" or per resolution), or per run under "run" for a flat price */
  credits_per_second?: Record<string, number>;
};

export const isFuser = (srv: { url?: string | null; name?: string | null }, tools: any[] = []) =>
  /fuser\.studio/i.test(String(srv.url || "")) || /^fuser$/i.test(String(srv.name || "").trim())
  || (tools.some((t) => t.name === "catalog_search") && tools.some((t) => t.name === "canvas_edit"));

const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : undefined);
/** Inputs, sources and plumbing — never offered as a generation model. */
const NOT_MODELS = /^(Text|Image|Video|Audio|Mesh|Utility|Recipe|Group|Note|Number|Boolean|Chat|Prompt|List|Join|Split|Concat|Output|Input|Primitive|Sticky|Comment)Node$/;
const TYPE_RE = /^[A-Z][A-Za-z0-9_]*Node$/;
const nice = (t: string) => t.replace(/^Fal/, "").replace(/Node$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2").trim();

function opts(i: any): any[] {
  const o = i?.options ?? i?.enum ?? i?.values ?? i?.choices ?? i?.allowed;
  return Array.isArray(o) ? o.map((x: any) => (x && typeof x === "object" ? x.value ?? x.id ?? x.label : x)) : [];
}

function priceOf(v: any): Record<string, number> | undefined {
  const per = num(v.pricePerSecond ?? v.creditsPerSecond ?? v.perSecond ?? v.price_per_second ?? v.credits_per_second);
  if (per != null) return { default: per };
  const pr = v.pricing ?? v.prices ?? v.priceTable;
  if (pr && typeof pr === "object" && !Array.isArray(pr)) {
    const perSec = /second|per_?s\b|\/s\b/i.test(JSON.stringify(pr).slice(0, 400)) || /second/i.test(String(v.priceUnit || v.unit || ""));
    const flat = Object.fromEntries(Object.entries(pr).map(([k, b]) => [k, num(b) ?? num((b as any)?.credits) ?? num((b as any)?.price)]).filter(([, b]) => b != null)) as Record<string, number>;
    if (Object.keys(flat).length) return perSec ? flat : Object.fromEntries(Object.entries(flat).map(([k, b]) => [k === "default" ? "run" : `run:${k}`, b]));
  }
  const flat = num(v.price ?? v.credits ?? v.cost ?? v.startingPrice ?? v.startingCredits ?? v.fromCredits ?? v.minCredits ?? v.priceFrom ?? v.estimatedCredits);
  if (flat != null) return /second/i.test(String(v.priceUnit || v.unit || v.per || "")) ? { default: flat } : { run: flat };
  const s = [v.price, v.cost, v.priceText, v.pricing].find((x) => typeof x === "string") as string | undefined;
  if (s) {
    const ps = s.match(/(\d+(?:\.\d+)?)\s*(?:credits?)?\s*(?:\/|per\s*)\s*(?:s|sec|second)\b/i);
    if (ps) return { default: Number(ps[1]) };
    const f = s.match(/(\d+(?:\.\d+)?)\s*credits?/i);
    if (f) return { run: Number(f[1]) };
  }
  return undefined;
}

/** Node types out of a catalog_search result (JSON first; a text listing as a fallback). */
export function fuserModelsFrom(result: any, kind: "video" | "image" | null, via: string): FuserModel[] {
  const out = new Map<string, FuserModel>();
  for (const p of payloads(result)) walk(p, (_k, v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    const type = [v.type, v.nodeType, v.node_type, v.key, v.id].find((x) => typeof x === "string" && TYPE_RE.test(x));
    if (!type || NOT_MODELS.test(type)) return;
    const cat = String(v.category ?? v.output ?? v.outputType ?? v.outputs?.[0]?.type ?? "").toLowerCase();
    const k: "video" | "image" | null = /video/.test(cat) ? "video" : /image/.test(cat) ? "image" : /video/i.test(type) ? "video" : /image/i.test(type) ? "image" : kind;
    if (!k || /audio|text|mesh|3d|speech|voice|music|primitive/.test(cat)) return;
    const prev = out.get(type);
    const f: FuserModel = prev || { model_id: type, kind: k, via };
    const head = typeof v.purpose === "string" ? v.purpose.match(/^([^:—–]{2,40}?)\s*(?::|\s[—–]\s)/)?.[1]?.trim() : undefined;
    f.label ||= [v.label, v.name, v.title, v.displayName, v.model, head].find((x) => typeof x === "string" && x.length < 70) || nice(type);
    const note = [v.goodAt, v.bestFor, v.purpose, v.description, v.summary].find((x) => typeof x === "string");
    if (note && !f.notes) f.notes = note.slice(0, 220);
    if (type === "FalMuseVideoNode") f.label = "Muse Video 2.0";
    if (type !== "FalMuseVideoNode" && f.notes && !f.notes.includes("Not yet executable")) f.notes = f.notes.slice(0, 170) + " · Not yet executable in Studio OS";
    const inputs: any[] = Array.isArray(v.inputs) ? v.inputs : v.inputs && typeof v.inputs === "object" ? Object.entries(v.inputs).map(([id, x]: any) => ({ id, ...(x || {}) })) : [];
    if (inputs.length) {
      const count = (input: any) => input.multiple ? num(input.max) : 1;
      const limits: Record<string, number> = { image: 0, video: 0, audio: 0 };
      for (const input of inputs) {
        const id = String(input.id || "").toLowerCase();
        if (input.kind === "image" && !/^(image|startframe|start_frame|firstframe|first_frame|endframe|end_frame)$/.test(id)) limits.image = Math.max(limits.image, count(input) ?? 0);
        if (input.kind === "image" && id === "image") limits.image = Math.max(limits.image, count(input) ?? 0);
        if (input.kind === "video") limits.video = Math.max(limits.video, count(input) ?? 0);
        if (input.kind === "media" && /audio/.test(id)) limits.audio = Math.max(limits.audio, count(input) ?? 0);
      }
      f.limits = limits;
      f.frames = inputs.some(i => i.kind === "image" && !i.multiple && /^(image|startframe|start_frame|firstframe|first_frame)$/.test(i.id));
    }
    if (type === "FalMuseVideoNode") {
      f.resolutions = ["720p"];
      f.limits = { image: 20, video: 5, audio: 5 };
    }
    for (const i of inputs) {
      const id = String(i?.id ?? i?.name ?? "").toLowerCase();
      const o = opts(i);
      if (/^duration(_seconds)?$/.test(id)) {
        const d = o.map(num).filter((n): n is number => !!n);
        if (d.length) f.duration_options = d;
        if (num(i.min)) f.duration_min = num(i.min);
        if (num(i.max)) f.duration_max = num(i.max);
      } else if (/^(resolution|quality|image_size)$/.test(id) && o.length && !f.resolutions?.length) f.resolutions = o.map(String).slice(0, 10);
      else if (/^(aspect_?ratio|aspectratio)$/.test(id) && o.length) f.aspect_ratios = o.map(String).slice(0, 12);
    }
    const live = Array.isArray(v.prices) ? v.prices.find((q: any) => q.variant === "generate" && num(q.credits) != null) : undefined;
    const minSeconds = num(live?.settings?.match(/^(\d+)s$/)?.[1]);
    const pr = type === "FalMuseVideoNode" && minSeconds ? { default: num(live.credits)! / minSeconds } : priceOf(v);
    if (pr) f.credits_per_second = { ...(f.credits_per_second || {}), ...pr };
    out.set(type, f);
  });
  if (!out.size) {
    // Text listing: "- KlingVideoNode (Kling 3): cinematic motion … from 40 credits"
    for (const line of textOf(result).split(/\n/)) {
      const m = line.match(/\b([A-Z][A-Za-z0-9_]*Node)\b(?:\s*[(\u2014:–-]+\s*([^):\u2014–\n]{2,60}))?/);
      if (!m || NOT_MODELS.test(m[1])) continue;
      const k = /video/i.test(m[1] + line) ? "video" : /image/i.test(m[1] + line) ? "image" : kind;
      if (!k) continue;
      const f: FuserModel = out.get(m[1]) || { model_id: m[1], kind: k, via, label: (m[2] || "").trim() || nice(m[1]) };
      const ps = line.match(/(\d+(?:\.\d+)?)\s*credits?\s*(?:\/|per\s*)\s*(?:s|sec|second)\b/i);
      const fl = line.match(/(\d+(?:\.\d+)?)\s*credits?/i);
      if (ps) f.credits_per_second = { default: Number(ps[1]) }; else if (fl) f.credits_per_second = { run: Number(fl[1]) };
      if (!f.notes) f.notes = line.replace(/^\s*[-*•]\s*/, "").slice(0, 220);
      out.set(m[1], f);
    }
  }
  return [...out.values()];
}

/** Read Fuser's image and video nodes: recommended + every model per category, then full inputs and prices per node. */
export async function fuserCatalog(call: (tool: string, args: Record<string, unknown>) => Promise<any>, via: string, report: Record<string, any>) {
  const found = new Map<string, FuserModel>();
  const merge = (m: FuserModel) => {
    const p = found.get(m.model_id);
    found.set(m.model_id, p ? { ...p, ...Object.fromEntries(Object.entries(m).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))), credits_per_second: { ...(p.credits_per_second || {}), ...(m.credits_per_second || {}) } } as FuserModel : m);
  };
  report.fuser_raw = [] as string[];
  const ctx = { context: "Studio OS lists the image and video models available for prompts." };
  for (const category of ["video", "image"] as const) {
    for (const args of [{ category }]) {
      try {
        const out = await call("catalog_search", { ...args, ...ctx });
        if (out?.isError) throw new Error(textOf(out).slice(0, 250) || "Catalog request refused");
        const ms = fuserModelsFrom(out, category, via);
        if (!ms.length) throw new Error("Provider returned no recognized model nodes; catalog will not replace existing rows.");
        ms.forEach(merge);
        report.catalog_tools.push(`catalog_search${JSON.stringify(args)} → ${ms.length}`);
        if (report.fuser_raw.length < 3) report.fuser_raw.push((textOf(out) || JSON.stringify(out?.structuredContent || out || {})).slice(0, 3000));
      } catch (e: any) { report.errors.push(`catalog_search(${category}): ${e.message}`); }
    }
  }
  // full inputs and prices, ten node types per call
  const ids = [...found.keys()];
  for (let i = 0; i < ids.length; i += 10) {
    try {
      const out = await call("catalog_search", { types: ids.slice(i, i + 10), ...ctx });
      if (out?.isError) throw new Error(textOf(out).slice(0, 250) || "Node detail request refused");
      fuserModelsFrom(out, null, via).filter((m) => found.has(m.model_id)).forEach((m) => merge({ ...m, kind: found.get(m.model_id)!.kind }));
      if (i === 0 && report.fuser_raw.length < 4) report.fuser_raw.push((textOf(out) || JSON.stringify(out?.structuredContent || out || {})).slice(0, 3000));
    } catch (e: any) { report.errors.push(`catalog_search(types): ${e.message}`); }
  }
  return [...found.values()];
}

/** Credits spent, from account_get's charge totals. */
export function fuserSpent(acc: any): number | null {
  let spent: number | null = null;
  for (const p of payloads(acc)) walk(p, (k, v, parent) => {
    if (spent != null) return;
    const inTotals = parent && typeof parent === "object" && Object.keys(parent).some((x) => /charge|spend|spent|usage/i.test(x));
    if (/^(chargeTotals|charge_totals|totalCharged|total_charged|spent|totalSpent|total_spent|monthlySpend|monthly_spend|spend)$/i.test(k)) {
      const n = num(v) ?? num(v?.total) ?? num(v?.credits) ?? num(v?.all);
      if (n != null) spent = n;
    } else if (inTotals && /^(total|credits|all)$/i.test(k) && num(v) != null) spent = num(v)!;
  });
  return spent;
}

/** The personal credit balance from account_get (not a workspace's, unless that's all there is). */
export function fuserBalance(acc: any): number | null {
  let personal: number | null = null, any: number | null = null;
  for (const p of payloads(acc)) walk(p, (k, v, parent) => {
    const n = num(v);
    if (n == null || !/^(credits|balance|remaining|available|creditBalance|credit_balance|creditsRemaining|credits_remaining|personalCredits|personal_credits)$/i.test(k)) return;
    const isWs = parent && typeof parent === "object" && ("role" in parent || "workspaceId" in parent || "workspace_id" in parent);
    if (!isWs && personal == null) personal = n;
    if (any == null) any = n;
  });
  return personal ?? any;
}
