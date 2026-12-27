/**
 * Fuser (mcp.fuser.studio) is a node canvas, not a one-call generator. Its catalog_search returns node types — each
 * image or video model is a node ("KlingVideoNode" …) with input sockets (prompt, duration, resolution …) and a price.
 * The generic sync must never read those sockets as models; this reads the nodes themselves.
 */
import { FUSER_SCHEMA_PREFIX, fuserEndSocket, fuserMediaKind, fuserOutputSupported, fuserStartSocket, type FuserSchema } from "../../src/studio-os/prompts/fuserSchema.js";
import { payloads, textOf, walk } from "./promptGenerate.js";

export type FuserModel = {
  model_id: string; label?: string; kind: "video" | "image"; notes?: string; via: string;
  duration_options?: number[]; duration_min?: number; duration_max?: number; resolutions?: string[]; aspect_ratios?: string[]; limits?: Record<string, number>; frames?: boolean; roles?: string[];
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
    if (!type || NOT_MODELS.test(type) || /^(FalFlorence2CaptionNode|FalMoondreamNextNode)$/.test(type)) return;
    const cat = String(v.category ?? v.output ?? v.outputType ?? v.outputs?.[0]?.type ?? "").toLowerCase();
    const k: "video" | "image" | null = /video/.test(cat) ? "video" : /image/.test(cat) ? "image" : /video/i.test(type) ? "video" : /image/i.test(type) ? "image" : kind;
    if (!k || /audio|text|mesh|3d|speech|voice|music|primitive/.test(cat)) return;
    const prev = out.get(type);
    const f: FuserModel = prev || { model_id: type, kind: k, via };
    const head = typeof v.purpose === "string" ? v.purpose.match(/^([^:—–]{2,40}?)\s*(?::|\s[—–]\s)/)?.[1]?.trim() : undefined;
    f.label ||= [v.label, v.name, v.title, v.displayName, v.model, head].find((x) => typeof x === "string" && x.length < 70) || nice(type);
    const note = [v.goodAt, v.bestFor, v.purpose, v.description, v.summary].find((x) => typeof x === "string");
    if (note && !f.notes) f.notes = note.slice(0, 220);
    const names:Record<string,string>={FalMuseVideoNode:"Muse Video 2.0",FalMuseImageNode:"Muse Image",FalGeminiImageNode:"Gemini Image · Nano Banana",OpenAIGPTImageNode:"GPT Image",FalSeedance2Node:"Seedance 2 · 2.6 / 2.5 / 2.0",FalSeedanceLiteNode:"Seedance Lite / Pro",FalHappyWanVideoNode:"Happy Wan Video",FalKling4VideoNode:"Kling 4.5 / 4.0",FalKling30VideoNode:"Kling 3.0",FalKling21VideoNode:"Kling 2.6 / 2.5",FalMinimaxH3Node:"MiniMax H3 Max",FalSeedreamNode:"Seedream",FalWan3VideoNode:"Wan 3.0",FalWan26VideoNode:"Wan 2.6"};
    if (names[type]) f.label=names[type];

    const inputs: any[] = Array.isArray(v.inputs) ? v.inputs : v.inputs && typeof v.inputs === "object" ? Object.entries(v.inputs).map(([id, x]: any) => ({ id, ...(x || {}) })) : [];
    if (inputs.length) {
      const schema:FuserSchema={type,category:k,output:String(v.output||k),purpose:note,inputs};
      if(!fuserOutputSupported(schema)) return;
      // Reuse existing text[] roles column for versioned Fuser schema metadata, no DB migration.
      f.roles=[FUSER_SCHEMA_PREFIX+JSON.stringify(schema)];
      const limits:Record<string,number>={image:0,video:0,audio:0};
      for(const input of inputs) {
        const media=fuserMediaKind(input);
        if(media) limits[media]+=input.multiple ? (num(input.max)??99) : 1;
      }
      f.limits=limits;
      f.frames=inputs.some(i=>fuserStartSocket(i)||fuserEndSocket(i));
      const modes=inputs.filter(i=>i.kind==="enum"&&/^(model|model_type|mode|version|operation)$/.test(i.id));
      if(modes.length) f.notes=((f.notes||"").slice(0,170)+" · Model-specific options").trim();
      const required=inputs.filter(i=>fuserMediaKind(i)&&i.required);
      if(required.length) f.notes=((f.notes||"").slice(0,170)+" · Required: "+required.map(i=>i.id).join(", ")).slice(0,240);
    }
    if (type === "FalMuseVideoNode") {
      f.resolutions = ["720p"];
      f.limits = { image: 20, video: 5, audio: 5 };
    }
    if (type === "FalMagi2VideoNode") f.resolutions = ["1080p"];
    for (const i of inputs) {
      const id = String(i?.id ?? i?.name ?? "").toLowerCase();
      const o = opts(i);
      if (/^duration(_seconds)?$/.test(id)) {
        const d = o.map(v=>num(String(v).replace(/s$/i,""))).filter((n):n is number=>!!n);
        if (d.length) f.duration_options = d;
        if (num(i.min)) f.duration_min = num(i.min);
        if (num(i.max)) f.duration_max = num(i.max);
      } else if (id === "resolution" && o.length && !f.resolutions?.length) f.resolutions = o.map(String).slice(0, 10);
      else if (/^(aspect_?ratio|aspectratio)$/.test(id) && o.length) f.aspect_ratios = o.map(String).slice(0, 12);
    }
    if(!f.aspect_ratios?.length) {
      const sizes=inputs.find(i=>i.id==="image_size");
      if(sizes){
        const m:Record<string,string>={square:"1:1",square_hd:"1:1",landscape_16_9:"16:9",portrait_16_9:"9:16",landscape_4_3:"4:3",portrait_4_3:"3:4",landscape_3_2:"3:2",portrait_3_2:"2:3","1024x1024":"1:1","1024x768":"4:3","768x1024":"3:4","1024x576":"16:9","576x1024":"9:16",auto:"auto"};
        f.aspect_ratios=[...new Set(opts(sizes).map(s=>m[String(s)]).filter(Boolean))];
      }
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
  const batches=[] as string[][];
  for(let i=0;i<ids.length;i+=10)batches.push(ids.slice(i,i+10));
  for(let i=0;i<batches.length;i+=3){
    const runs=await Promise.all(batches.slice(i,i+3).map(async types=>{
      try{return {types,out:await call("catalog_search",{types,...ctx})};}
      catch(e:any){return {types,error:e.message};}
    }));
    for(const run of runs){
      if(run.error){report.errors.push("catalog_search(types): "+run.error);continue;}
      const out=run.out;
      if(out?.isError){report.errors.push("Node detail request refused: "+textOf(out).slice(0,250));continue;}
      const rows=fuserModelsFrom(out,null,via).filter(m=>found.has(m.model_id)&&m.roles?.length);
      rows.forEach(m=>merge({...m,kind:found.get(m.model_id)!.kind}));
      if(rows.length!==run.types.length) report.errors.push("Fuser returned incomplete input metadata; affected models must be resynced.");
      if(i===0&&report.fuser_raw.length<4)report.fuser_raw.push((textOf(out)||JSON.stringify(out?.structuredContent||out||{})).slice(0,3000));
    }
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
