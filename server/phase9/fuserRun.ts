/** Native Fuser graph adapter. No paid request occurs until the exact dry-run price has been approved. */
import { createHash, randomUUID } from "node:crypto";
import type { PromptRef } from "../../src/studio-os/prompts/models.js";
import { payloads, textOf } from "./promptGenerate.js";

export const MUSE = "FalMuseVideoNode";
type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;
type Prompt = { id: string; code?: string; title?: string; kind: string; prompt: string; negative?: string; settings?: Record<string, any>; references?: PromptRef[] };
type Inputs = Array<{id: string; value: string | number | boolean | string[]}>;
export type FuserPlan = { canvasId: string; nodeId: string; quotedNodeIds: string[]; credits: number; token: string; fingerprint: string; serverId: string; expires: number; url?: string; inputs: Inputs };
const pending = new Map<string, FuserPlan>();
const data = (result: any, key: string) => {
  const d = payloads(result).find(x => x && typeof x === "object" && key in x);
  if (result?.isError || !d) throw new Error(textOf(result).slice(0, 220) || "Fuser did not return " + key);
  return d;
};

export function museInputs(p: Prompt) {
  const s = p.settings || {}, refs = p.references || [];
  if (p.kind !== "video" || s.model !== MUSE) throw new Error("This Fuser model is available in the catalog but direct Studio OS generation is not yet validated. Only Muse Video 2.0 is currently executable.");
  if (!p.prompt?.trim()) throw new Error("Enter a prompt first.");
  const duration = Number(String(s.duration || "").replace(/s$/, ""));
  if (!Number.isInteger(duration) || duration < 4 || duration > 30) throw new Error("Muse Video 2.0 duration must be 4–30 seconds.");
  const aspect = s.aspect || "16:9";
  if (!["auto","16:9","9:16","1:1","4:3","3:4","21:9"].includes(aspect)) throw new Error("Muse Video 2.0 does not support this aspect ratio.");
  if (s.resolution && String(s.resolution).toLowerCase() !== "720p") throw new Error("Fuser Muse Video 2.0 outputs 720p only.");
  if (s.free) throw new Error("Muse on Fuser requires credits.");
  if (refs.some(r => r.type !== "image" || (r.role && r.role !== "image_references"))) throw new Error("This Studio OS integration currently supports Muse image references only, not start/end frames, video or audio references. Nothing will run or be charged.");
  if (refs.length > 20) throw new Error("Muse accepts at most 20 image references.");
  const sorted = [...refs].sort((a, b) => Number(a.key.match(/\d+$/)?.[0]) - Number(b.key.match(/\d+$/)?.[0]));
  if (sorted.some((r, i) => r.key.toLowerCase() !== "image" + (i + 1) || !/^https:\/\//i.test(r.mirror_url || r.url || ""))) throw new Error("Every Muse reference needs a public URL and consecutive image1…imageN keys. Nothing will run or be charged.");
  const prompt = (p.prompt + (p.negative ? "\nAvoid: " + p.negative : "")).replace(/@?\bimage\s*(\d+)\b/gi, "@Image$1");
  return { refs: sorted, inputs: [{id:"prompt",value:prompt},{id:"mode",value:"generate"},{id:"duration",value:duration},{id:"aspect_ratio",value:aspect}] as Inputs };
}
const fingerprint = (p: Prompt, serverId: string) => createHash("sha256").update(JSON.stringify({ id:p.id, serverId, ...museInputs(p) })).digest("hex");

export async function planFuser(call: Call, serverId: string, p: Prompt, mirror: (r: PromptRef) => Promise<string>) {
  const { refs, inputs } = museInputs(p);
  const token = randomUUID();
  const context = "Studio OS prepares a Muse video and an exact credit quote.";
  const canvas = data(await call("canvas_edit",{ newCanvas:{name:("Studio OS · " + (p.code || "prompt") + " · " + (p.title || "")).slice(0,110)}, diff:{nodes:[{ref:"muse",type:MUSE,label:"Muse Video 2.0",inputs}]}, idempotencyKey:token + ":canvas", context }), "createdNodeIds");
  const canvasId = canvas.canvasId, nodeId = canvas.createdNodeIds?.muse;
  if (!canvasId || !nodeId) throw new Error("Fuser did not return the prepared canvas and Muse node IDs.");
  // Import all assets before wiring. Promise.all preserves original ordered reference list.
  const imported = await Promise.all(refs.map(async r => {
    const source = await mirror(r);
    const asset = data(await call("media_import",{canvasId,url:source, context}), "url");
    if (!/^https:\/\//i.test(asset.url)) throw new Error("Fuser failed to prepare " + r.key);
    return asset.url as string;
  }));
  if (refs.length) {
    const nodes = refs.map((r,i) => ({ref:"ref"+(i+1),type:"ImageNode",label:"Image "+(i+1)+(r.label?" · "+r.label:""),inputs:[{id:"image",value:imported[i]}],width:290}));
    const wired = data(await call("canvas_edit",{canvasId,idempotencyKey:token+":refs",context,diff:{nodes,setReferences:[{from:nodes.map(n=>n.ref+".imageOut"),to:nodeId+".referenceImages"}]}}), "createdNodeIds");
    if (wired.toolWiringError || nodes.some(n=>!wired.createdNodeIds?.[n.ref])) throw new Error("Fuser did not wire all ordered references. Nothing will run or be charged.");
  }
  const out = data(await call("run_start",{canvasId,nodeIds:[nodeId],dryRun:true,context}), "quote");
  const q = out.quote;
  if (out.status !== "quoted" || q.blockers?.length || q.guessedNodeIds?.length || q.unpricedNodeIds?.length || !Number.isFinite(q.credits) || q.credits <= 0 || q.nodeIds?.length !== 1 || q.nodeIds[0] !== nodeId) throw new Error("Fuser could not quote this exact Muse run: " + (q.blockers?.map((b:any)=>b.message).join("; ") || out.error || "invalid or incomplete quote"));
  for (const [id, plan] of pending) if (plan.expires < Date.now()) pending.delete(id);
  const plan: FuserPlan = { canvasId,nodeId,quotedNodeIds:q.nodeIds,credits:q.credits,token,expires:Date.now()+10*60_000,serverId,fingerprint:fingerprint(p,serverId),url:canvas.url,inputs };
  pending.set(token,plan);
  return plan;
}

export function approvedFuserPlan(p: Prompt, serverId: string, token: string, cap: number) {
  const plan = pending.get(token);
  if (!plan || plan.expires < Date.now() || plan.serverId !== serverId || plan.fingerprint !== fingerprint(p,serverId) || cap !== plan.credits) throw new Error("Fuser quote expired or the prompt/settings/references changed. Prepare and confirm a new quote.");
  return plan;
}
export async function submitFuser(call: Call, plan: FuserPlan) {
  // Consume approval before attempting the paid request; a transport failure must never trigger a fresh run automatically.
  pending.delete(plan.token);
  const out = data(await call("run_start",{canvasId:plan.canvasId,nodeIds:[plan.nodeId],quotedNodeIds:plan.quotedNodeIds,requireExactNodeIds:true,maxCredits:plan.credits,idempotencyKey:plan.token+":run",context:"Studio OS runs an explicitly approved Muse video."}), "status");
  if (!out.runId || !["started","completed"].includes(out.status)) throw new Error(out.error || "Fuser refused the approved run; check its saved canvas.");
  return out.runId as string;
}
export function fuserRunJob(result: any, id: string, nodeId: string) {
  const run = data(result,"nodes");
  const node = run.nodes.find((n:any)=>n.nodeId===nodeId);
  if (!node) throw new Error("Fuser returned no result for the requested Muse node.");
  const status = node.status === "succeeded" ? "completed" : ["failed","cancelled","skipped"].includes(node.status) ? "failed" : run.status === "failed" || run.status === "cancelled" ? "failed" : node.status === "pending" ? "queued" : "processing";
  return {job_id:id,status,urls:(node.outputs || []).filter((u:any)=>typeof u==="string"&&/^https:\/\//i.test(u)),error:node.error,credits:Number.isFinite(run.chargedCredits)?run.chargedCredits:undefined};
}
