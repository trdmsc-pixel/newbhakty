/** Native Fuser graph adapter. No paid request occurs until the exact dry-run price has been approved. */
import { createHash, randomUUID } from "node:crypto";
import type { PromptRef } from "../../src/studio-os/prompts/models.js";
import { payloads, textOf } from "./promptGenerate.js";

export const MUSE = "FalMuseVideoNode";
type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;
import { fuserGraphInputs, type FuserInputs, type FuserPrompt } from "./fuserInputs.js";
import { isFuserNodeId, type FuserSchema } from "../../src/studio-os/prompts/fuserSchema.js";
export type FuserPlan = { canvasId: string; nodeId: string; quotedNodeIds: string[]; credits: number; token: string; fingerprint: string; serverId: string; expires: number; url?: string; inputs: FuserInputs; revision:number; warnings:string[]; mapping:Array<{key:string;socket:string;label:string}> };
const pending = new Map<string, FuserPlan>();
const data = (result: any, key: string) => {
  const d = payloads(result).find(x => x && typeof x === "object" && key in x);
  if (result?.isError || !d) throw new Error(textOf(result).slice(0, 220) || "Fuser did not return " + key);
  return d;
};

/** Fuser refuses a node name over 60 characters, so every name we give is cut to fit. */
export const nodeLabel = (s: string, max = 60) => { const t = s.replace(/\s+/g, " ").trim(); return t.length <= max ? t : t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…"; };
const fingerprint = (p: FuserPrompt, serverId: string) => createHash("sha256").update(JSON.stringify({ id:p.id, serverId, kind:p.kind, prompt:p.prompt, negative:p.negative, settings:p.settings, references:p.references })).digest("hex");
export async function planFuser(call: Call, serverId: string, p: FuserPrompt, mirror: (r: PromptRef) => Promise<string>) {
  const type = String(p.settings?.model||"");
  if (!isFuserNodeId(type)) throw new Error("Choose a real Fuser model node from the synced catalog.");
  const catalog = data(await call("catalog_search",{types:[type],context:"Studio OS checks the selected model sockets before preparing a render."}),"nodeTypes");
  const schema = catalog.nodeTypes.find((n:any)=>n.type===type) as FuserSchema | undefined;
  if (!schema || !Array.isArray(schema.inputs)) throw new Error("No live schema for this Fuser node. Sync models again.");
  const { assigned, inputs, buckets, warnings } = fuserGraphInputs(schema,p);
  const token = randomUUID();
  const context = "Studio OS prepares an image or video generation graph and exact price.";
  const canvas = data(await call("canvas_edit",{ newCanvas:{name:("Studio OS · " + (p.code || "prompt") + " · " + (p.title || "")).slice(0,110)}, diff:{nodes:[{ref:"target",type,label:nodeLabel(type===MUSE?"Muse Video 2.0":schema.purpose?.split(/[:—]/,1)[0]||type),inputs}]}, idempotencyKey:token + ":canvas", context }), "createdNodeIds");
  const canvasId = canvas.canvasId, nodeId = canvas.createdNodeIds?.target;
  if (!canvasId || !nodeId) throw new Error("Fuser did not return prepared canvas and model node IDs.");
  // Limit transfer concurrency; result order is the exact Studio OS list order.
  const imported:string[]=[];
  for(let i=0;i<assigned.length;i+=5){
    const urls=await Promise.all(assigned.slice(i,i+5).map(async a=>{
      const source=await mirror(a.ref);
      const asset=data(await call("media_import",{canvasId,url:source,context}),"url");
      if(!/^https:\/\//i.test(asset.url)) throw new Error("Fuser failed to prepare @"+a.ref.key);
      if(asset.mimeType&&!String(asset.mimeType).startsWith(a.ref.type+"/")) throw new Error("Fuser imported @"+a.ref.key+" with the wrong media type.");
      return asset.url as string;
    }));
    imported.push(...urls);
  }
  let revision=Number(canvas.revision);
  if (assigned.length) {
    const nodes=assigned.map((a,i)=>{
      const media=a.ref.type, cap=media[0].toUpperCase()+media.slice(1);
      return {ref:"ref"+(i+1),type:cap+"Node",label:nodeLabel(cap+" "+a.ref.key.match(/\d+$/)?.[0]+(a.ref.label?" · "+a.ref.label:"")),inputs:[{id:media,value:imported[i]}],width:290};
    });
    const groups=[...buckets.entries()];
    const created:Record<string,string>={};
    // Fuser canvas_edit recommends <=30 new nodes. Large multimodal jobs are built in bounded batches.
    for(let i=0;i<nodes.length;i+=25){
      const batch=nodes.slice(i,i+25);
      const result=data(await call("canvas_edit",{canvasId,idempotencyKey:token+":refs:"+i,context,diff:{nodes:batch}}),"createdNodeIds");
      if(result.toolWiringError||batch.some(n=>!result.createdNodeIds?.[n.ref]))throw new Error("Fuser failed to create all visible media nodes.");
      Object.assign(created,result.createdNodeIds);
    }
    const from=(a:any)=>created["ref"+(a.index+1)]+"."+a.ref.type+"Out";
    const setReferences=groups.filter(([,a])=>a[0].socket.multiple).map(([socket,a])=>({from:a.map(from),to:nodeId+"."+socket}));
    const edges=groups.filter(([,a])=>!a[0].socket.multiple).map(([socket,a])=>({from:from(a[0]),to:nodeId+"."+socket}));
    const wired=data(await call("canvas_edit",{canvasId,idempotencyKey:token+":wire",context,diff:{setReferences,edges}}),"createdNodeIds");
    if(wired.toolWiringError)throw new Error("Fuser failed to wire all references.");
    const actual=data(await call("canvas_get",{canvasId,nodeIds:[nodeId],context}),"edges");
    revision=Number(actual.revision);
    const received=(actual.edges||[]).filter((e:any)=>String(e.to).startsWith(nodeId+"."));
    if(received.length!==assigned.length) throw new Error("Fuser did not preserve all reference connections. Nothing will run.");
    for(const [socket,items] of groups) {
      const expected=items.map(a=>created["ref"+(a.index+1)]+"."+a.ref.type+"Out");
      const got=received.filter((e:any)=>e.to===nodeId+"."+socket).map((e:any)=>e.from);
      if(JSON.stringify(got)!==JSON.stringify(expected)) throw new Error("Fuser changed the order or mapping of "+socket+". Nothing will run.");
    }
  }
  if(!Number.isFinite(revision)) throw new Error("Fuser did not return a canvas revision; cannot lock this quote.");
  const out=data(await call("run_start",{canvasId,nodeIds:[nodeId],dryRun:true,context}),"quote");
  const q=out.quote;
  if (out.status!=="quoted"||q.blockers?.length||q.guessedNodeIds?.length||q.unpricedNodeIds?.length||!Number.isFinite(q.credits)||q.credits<0||q.nodeIds?.length!==1||q.nodeIds[0]!==nodeId) throw new Error("Fuser could not quote this exact run: "+(q.blockers?.map((b:any)=>b.message).join("; ")||out.error||"invalid or incomplete quote"));
  for(const [id,plan] of pending) if(plan.expires<Date.now()) pending.delete(id);
  const mapping=assigned.map(a=>({key:a.ref.key,socket:a.socket.id,label:a.ref.label||""}));
  const plan:FuserPlan={canvasId,nodeId,quotedNodeIds:q.nodeIds,credits:q.credits,token,expires:Date.now()+10*60_000,serverId,fingerprint:fingerprint(p,serverId),url:canvas.url,inputs,revision,warnings,mapping};
  pending.set(token,plan);
  return plan;
}

export function approvedFuserPlan(p: FuserPrompt, serverId: string, token: string, cap: number) {
  const plan = pending.get(token);
  if (!plan || plan.expires < Date.now() || plan.serverId !== serverId || plan.fingerprint !== fingerprint(p,serverId) || cap !== plan.credits) throw new Error("Fuser quote expired or the prompt/settings/references changed. Prepare and confirm a new quote.");
  return plan;
}
export async function submitFuser(call: Call, plan: FuserPlan) {
  // Consume approval before attempting the paid request; a transport failure must never trigger a fresh run automatically.
  pending.delete(plan.token);
  const current=data(await call("canvas_get",{canvasId:plan.canvasId,nodeIds:[plan.nodeId],context:"Verify the approved canvas is unchanged."}),"revision");
  if(current.revision!==plan.revision) throw new Error("The Fuser canvas changed after quote approval. Prepare a new exact quote.");
  const out = data(await call("run_start",{canvasId:plan.canvasId,nodeIds:[plan.nodeId],quotedNodeIds:plan.quotedNodeIds,requireExactNodeIds:true,maxCredits:plan.credits,idempotencyKey:plan.token+":run",context:"Studio OS runs an explicitly approved image or video model."}), "status");
  if (!out.runId || !["started","completed"].includes(out.status)) throw new Error(out.error || "Fuser refused the approved run; check its saved canvas.");
  return out.runId as string;
}
export function fuserRunJob(result: any, id: string, nodeId: string) {
  const run = data(result,"nodes");
  const node = run.nodes.find((n:any)=>n.nodeId===nodeId);
  if (!node) throw new Error("Fuser returned no result for the requested model node.");
  const status = node.status === "succeeded" ? "completed" : ["failed","cancelled","skipped"].includes(node.status) ? "failed" : run.status === "failed" || run.status === "cancelled" ? "failed" : node.status === "pending" ? "queued" : "processing";
  return {job_id:id,status,urls:(node.outputs || []).filter((u:any)=>typeof u==="string"&&/^https:\/\//i.test(u)),error:node.error,credits:Number.isFinite(run.chargedCredits)?run.chargedCredits:undefined};
}
