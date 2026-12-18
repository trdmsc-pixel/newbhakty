import type { Express, Request, Response } from "express";
import { createHash } from "node:crypto";
import { verifyOwnerJwt, extractBearerToken, getServiceSupabase } from "../studioOsRoutes.js";
import { mcpCall } from "./mcpAuth.js";
import { findPremiereEditModel } from "./premiereEditCatalog.js";
const MEDIA=/^[a-f0-9-]{20,64}$/i;

function verifyPreview(bytes: Uint8Array, unused: unknown, expected: number) {
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const code=(p:number)=>String.fromCharCode(...bytes.subarray(p,p+4));
 function boxes(start:number,end:number){
  const out:{kind:string;start:number;end:number}[]=[];let j=start;
  while(j+8<=end){const small=v.getUint32(j),h=small===1?16:8;if(j+h>end)throw Error("Invalid MP4 atom.");
   const size=small===1?Number(v.getBigUint64(j+8)):small||end-j;
   if(!Number.isSafeInteger(size)||size<h||j+size>end||out.length>10000)throw Error("Invalid MP4 atom.");
   out.push({kind:code(j+4),start:j+h,end:j+size});j+=size;
  }
  if(j!==end)throw Error("Incomplete MP4 file.");return out;
 }
 const top=boxes(0,bytes.length),moov=top.find(x=>x.kind==="moov");
 if(!moov||!top.some(x=>x.kind==="ftyp")||!top.some(x=>x.kind==="mdat")||top.some(x=>x.kind==="moof"))throw Error("Video-only MP4 required.");
 const tracks=boxes(moov.start,moov.end).filter(x=>x.kind==="trak");
 if(tracks.length!==1)throw Error("A single video track without audio is required.");
 const media=boxes(tracks[0].start,tracks[0].end).find(x=>x.kind==="mdia");
 if(!media)throw Error("Invalid video track.");
 const items=boxes(media.start,media.end),h=items.find(x=>x.kind==="hdlr"),m=items.find(x=>x.kind==="mdhd");
 if(!h||!m||h.start+12>h.end||code(h.start+8)!=="vide"||m.start+20>m.end)throw Error("Video track required.");
 const version=v.getUint8(m.start),at=m.start+(version===1?20:12),wide=version===1;
 if((version!==0&&version!==1)||at+(wide?12:8)>m.end)throw Error("Invalid video timing.");
 const scale=v.getUint32(at),duration=wide?Number(v.getBigUint64(at+4)):v.getUint32(at+4);
 if(!scale||!duration||!Number.isSafeInteger(duration)||Math.abs(duration/scale-expected)>.075)throw Error("Export duration does not match the selected cut.");
 return duration/scale;
}
const REF=/^[a-zA-Z0-9_.:/-]{8,300}$/;
const KEY=/^[a-f0-9]{32}$/i;
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MODEL=/^[a-z0-9][a-z0-9_-]{2,79}$/i;

function resolveEditSpec(model: any, requested: string){
 const options=(p:any)=>Array.isArray(p?.options)?p.options:Array.isArray(p?.enum)?p.enum:[];
 const p=model?.parameters;
 const params=Array.isArray(p)?Object.fromEntries(p.filter((v:any)=>typeof v?.name==="string").map((v:any)=>[v.name,v])):p||{};
 const roles=(Array.isArray(model?.medias)?model.medias:[]).flatMap((v:any)=>Array.isArray(v?.roles)?v.roles:[]);
 const tags=Array.isArray(model?.tags)?model.tags:[];
 const id=String(model?.id||model?.model_id||"").toLowerCase();
 if(model?.output_type!=="video"||!MODEL.test(id)||/(voice|dub|lip.?sync|upscale|relight|restyle|motion.control|extend)/i.test(id))throw Error("This model is not a supported video-to-video editor.");
 const explicitRole=["source_video","input_video","edit_video","video_to_edit"].find(x=>roles.includes(x)||x in params);
 const mode=["video_edit","video-edit","edit"].find(x=>options(params.mode).includes(x));
 if(!roles.includes("video_references")&&!roles.includes("reference_videos")&&!roles.includes("video_reference")&&!explicitRole)throw Error("This model cannot take the selected cut as input.");
 const dedicated=/(?:^|_)(?:video_edit|edit_video|videoshop_edit)(?:_|$)/.test(id)||tags.some((x:any)=>/^(video[-_]edit|video[-_]to[-_]video)$/i.test(String(x)));
 if(!mode&&!explicitRole&&!dedicated) throw Error("This model has reference input but does not expose an edit mode.");
 const slot=["resolution","quality"].find(key=>key in params && options(params[key]).length>0);
 const res=slot?options(params[slot!]).filter((v:any)=>typeof v==="string"&&/^(?:[1-9]\d{2,3}p|[1-9]k)$/i.test(v)&&v!=="480p"):[];
 if(requested!=="default"&&!res.includes(requested))throw Error("Choose an output resolution supported by this model.");
 if(requested==="default"&&res.length)throw Error("Choose an output resolution before quoting.");
 return {editMode:mode||null,videoRole:explicitRole||"video_references",resolutionParam:requested==="default"?null:slot};
}

const RES=/^(?:default|[1-9]\d{2,3}p|[1-9]k)$/i;
const unbox=r=>{
 if(r?.isError)throw Error("Higgsfield rejected the request.");
 if(r?.structuredContent)return r.structuredContent;
 for(const c of r?.content||[]){if(c?.type==="text"){try{return JSON.parse(c.text);}catch{}}}
 return r;
};
function prepareEditParams({clipId,model,resolution,prompt,references=[],editSpec}){
 if(!UUID.test(clipId)||!MODEL.test(model)||!RES.test(resolution)||!editSpec||typeof prompt!=="string"||!prompt.trim()||prompt.length>12000||!Array.isArray(references)||references.length>10||
    references.some(r=>!["image","audio"].includes(r?.type)||!UUID.test(r?.media_id)))throw Error("Set a confirmed cut, compatible edit model, resolution and prompt.");
 return {model,...(editSpec.editMode?{mode:editSpec.editMode}:{}),prompt:prompt.trim(),...(editSpec.resolutionParam?{[editSpec.resolutionParam]:resolution}:{}),count:1,use_unlim:false,use_credits:true,
   medias:[{role:"video",value:clipId},...references.map(r=>({role:r.type,value:r.media_id}))]};
}
function fingerprint(params){
 return createHash("sha256").update(JSON.stringify(params)).digest("hex");
}
function checkedQuote(result,videoRole){
 const q=unbox(result),cost=q?.cost;
 if(q?.error||!REF.test(q?.quote_ref)||!Number.isSafeInteger(cost?.credits)||cost.credits<0||!Number.isFinite(cost?.credits_exact)||cost.credits_exact<0||
   q?.input_check?.required_media_present===false||Object.entries(q?.adjustments||{}).some(([key,value]: [string,any])=> !/^medias\[\d+\]\.role$/.test(key) || !["video","image","audio"].includes(value?.requested) || value?.used!==value.requested+"_references"&&!(value?.requested==="video"&&value?.used===videoRole)))throw Error("Higgsfield did not return an unadjusted, confirmable credit quote.");
 return {ref:q.quote_ref,credits:cost.credits,exactCredits:cost.credits_exact};
}
function createQuoteFlow({call,loadRun,storeQuote,claim,saveResult,clock=Date.now}){
 return {
  async quote({owner,requestId}){
   if(!KEY.test(requestId))throw Error("Invalid edit request.");
   const row=await loadRun(owner,requestId);
   if(!row||!["uploaded","quoted"].includes(row.state)||!row.uploadConfirmed||!UUID.test(row.serverId))throw Error("Private upload has not been confirmed.");
   const params=prepareEditParams(row);
   const q=checkedQuote(await call(row.serverId,"estimate_video_cost",{params,context:"Quote the selected Premiere video edit"}),row.editSpec?.videoRole);
   const hash=fingerprint(params),expiresAt=clock()+120000;
   await storeQuote(owner,requestId,{fingerprint:hash,quoteRef:q.ref,credits:q.credits,exactCredits:q.exactCredits,expiresAt});
   return {state:"quoted",requestId,credits:q.credits,exactCredits:q.exactCredits,expiresAt};
  },
  async submit({owner,requestId,approvedCredits}){
   if(!KEY.test(requestId)||!Number.isSafeInteger(approvedCredits)||approvedCredits<0)throw Error("Confirm the displayed credit quote first.");
   const row=await loadRun(owner,requestId);
   if(!row)throw Error("Edit request not found.");
   if(["submitting","check_provider","queued"].includes(row.state))return {state:row.state,jobId:row.jobId??null};
   if(row.state!=="quoted"||!row.uploadConfirmed||row.credits!==approvedCredits||row.expiresAt<=clock()||
     row.fingerprint!==fingerprint(prepareEditParams(row))||!REF.test(row.quoteRef))throw Error("The quote changed or expired. Fetch a fresh quote.");
   // claim must atomically transition quoted -> submitting, with the quote fields matched in storage.
   if(!await claim(owner,requestId,row.fingerprint,row.quoteRef,approvedCredits))return {state:"submitting"};
   try {
    const sent=unbox(await call(row.serverId,"generate_video",{params:{ref:row.quoteRef},context:"Submit the approved Premiere video edit quote"}));
    if(sent?.error||sent?.unlim_choice)throw Error("Higgsfield did not accept the quoted request.");
    const jobId=sent?.results?.find(x=>REF.test(x?.id))?.id;
    if(!jobId)throw Error("No job ID returned; submission status needs checking.");
    await saveResult(owner,requestId,"queued",jobId);
    return {state:"queued",jobId};
   }catch(e){await saveResult(owner,requestId,"check_provider",null);throw e;}
  }
 };
}
const TABLE="studio_premiere_edit_runs";
const safeInput=(x)=>Object.fromEntries(["model","resolution","prompt","references","duration","editSpec"].filter(k=>x[k]!==undefined).map(k=>[k,x[k]]));
function clean(out,mention){if(out.error)throw Error(mention);return out.data;}
function createRunStore(db,now=()=>new Date()){
 const select=(owner,requestId)=>db.from(TABLE).select("state,server_id,project_id,input,input_fingerprint,upload_confirmed,clip_id,quote_ref,quote_fingerprint,credits,credits_exact,quote_expires_at,provider_job_id").eq("owner_id",owner).eq("request_id",requestId).maybeSingle();
 const shape=r=>r&&({...safeInput(r.input||{}),state:r.state,serverId:r.server_id,projectId:r.project_id,inputFingerprint:r.input_fingerprint,clipId:r.clip_id,uploadConfirmed:r.upload_confirmed,quoteRef:r.quote_ref,fingerprint:r.quote_fingerprint,credits:r.credits,exactCredits:Number(r.credits_exact),expiresAt:Date.parse(r.quote_expires_at),jobId:r.provider_job_id});
 const changes=(owner,requestId,patch)=>db.from(TABLE).update({...patch,updated_at:now().toISOString()}).eq("owner_id",owner).eq("request_id",requestId);
 return {
  async reserve({owner,requestId,projectId,serverId,input,fingerprint}){
   const row={owner_id:owner,request_id:requestId,project_id:projectId,server_id:serverId,input:safeInput(input),input_fingerprint:fingerprint};
   const r=await db.from(TABLE).insert(row);
   if(r.error&&r.error.code!=="23505")throw Error("Could not reserve the edit request.");
   const existing=clean(await select(owner,requestId),"Could not reload the edit request.");
   if(!existing||existing.input_fingerprint!==fingerprint)throw Error("The request ID belongs to a different edit.");
   return {created:!r.error,run:shape(existing)};
  },
  async markUploaded(owner,requestId,clipId){
   const r=await changes(owner,requestId,{clip_id:clipId,upload_confirmed:true,state:"uploaded"}).eq("state","preparing").select("request_id").maybeSingle();
   if(!clean(r,"Could not save uploaded asset."))throw Error("The upload is no longer pending.");
  },
  async loadRun(owner,requestId){return shape(clean(await select(owner,requestId),"Could not read the edit."));},
  async storeQuote(owner,requestId,q){
   const r=await changes(owner,requestId,{state:"quoted",quote_ref:q.quoteRef,quote_fingerprint:q.fingerprint,credits:q.credits,credits_exact:q.exactCredits,quote_expires_at:new Date(q.expiresAt).toISOString()}).in("state",["uploaded","quoted"]).eq("upload_confirmed",true).select("request_id").maybeSingle();
   if(!clean(r,"Could not save the quote."))throw Error("The edit no longer accepts a quote.");
  },
  async claim(owner,requestId,fingerprint,quoteRef,credits){
   const r=await changes(owner,requestId,{state:"submitting"}).eq("state","quoted").eq("quote_ref",quoteRef).eq("quote_fingerprint",fingerprint).eq("credits",credits).eq("upload_confirmed",true).gt("quote_expires_at",now().toISOString()).select("request_id").maybeSingle();
   return !!clean(r,"Could not confirm the quote.");
  },
  async saveResult(owner,requestId,state,jobId){
   if(!["queued","check_provider"].includes(state))throw Error("Invalid job state.");
   const r=await changes(owner,requestId,{state,provider_job_id:jobId}).eq("state","submitting").select("request_id").maybeSingle();
   if(!clean(r,"Could not save the provider job state."))throw Error("The job no longer awaits a result.");
  }
 };
}
function requireMediaUpload(payload,trustedHosts,now=Date.now()){
 const u=payload?.uploads?.[0];
 if(payload?.error||payload?.uploads?.length!==1||u.method!=="PUT"||u.content_type!=="video/mp4"||!MEDIA.test(u.media_id))throw Error("Provider did not return the expected upload contract.");
 const url=new URL(u.upload_url);
 if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash||!trustedHosts.has(url.hostname.toLowerCase()))throw Error("Unverified upload destination.");
 if(!Number.isFinite(u.expires_in_seconds)||u.expires_in_seconds<1||u.expires_in_seconds>3600)throw Error("Invalid private upload expiry.");
 if(!url.searchParams.has("X-Amz-Signature")&&!url.searchParams.has("X-Goog-Signature")&&!url.searchParams.has("sig")&&!url.searchParams.has("Signature"))throw Error("Provider destination is not signed.");
 return {url:url.href,mediaId:u.media_id,expiresAt:now+u.expires_in_seconds*1000};
}
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requestKey = /^[a-f0-9]{32}$/;
const small = 1_300_000; // base64 stays below both the native bridge and server request limits.
function unwrap(r: any): any {
  if (r?.isError) throw Error("Higgsfield refused this request.");
  if (r?.structuredContent) return r.structuredContent;
  for (const c of r?.content || []) if (c?.type === "text") try { return JSON.parse(c.text); } catch {}
  return r;
}
async function ownerFor(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const sb = getServiceSupabase(), token = extractBearerToken(req);
  if (!sb) { res.status(503).json({ error: "Studio OS is unavailable." }); return null; }
  if (!token || !(await verifyOwnerJwt(token)).ok) { res.status(401).json({ error: "Sign in as a Studio OS owner." }); return null; }
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user?.id) { res.status(401).json({ error: "Studio OS session expired." }); return null; }
  return { sb, owner: user.id };
}
function uploadHosts() {
  return new Set(["upload.higgsfield.ai"]);
}
export function registerPremierePrivateEdit(app: Express) {
  app.post("/api/studio-os/premiere/edit-prepare", async (req: Request, res: Response) => {
    const ctx = await ownerFor(req,res); if (!ctx) return;
    const { sb, owner } = ctx, b = req.body || {};
    if (!requestKey.test(b.request_id) || !uuid.test(b.project_id) || !uuid.test(b.server_id) ||
        typeof b.video_base64 !== "string" || b.video_base64.length> Math.ceil(small/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.video_base64) ||
        !Number.isFinite(b.cut_seconds) || b.cut_seconds<=0 || b.cut_seconds>15) return res.status(400).json({error:"Choose a valid exported cut. This build accepts private cuts up to 1.3 MB without altering their quality."});
    const bytes = Buffer.from(b.video_base64,"base64");
    const input = {model:b.model,resolution:b.resolution,prompt:b.prompt,references:b.references||[],duration:b.cut_seconds,editSpec:null as any};
    try { if(bytes.length>small)throw Error("Cut exceeds the preview relay limit.");
      verifyPreview(bytes,undefined,b.cut_seconds);prepareEditParams({...input,editSpec:{},clipId:"00000000-0000-0000-0000-000000000000"});
    } catch(e:any){return res.status(400).json({error:String(e.message).slice(0,200)});}
    const hosts=uploadHosts();
    if(!hosts.size)return res.status(503).json({error:"The private Higgsfield upload destination is not configured."});
    const [project,server] = await Promise.all([
      sb.from("studio_projects").select("id").eq("id",b.project_id).maybeSingle(),
      sb.from("studio_mcp_servers").select("id,url").eq("id",b.server_id).eq("enabled",true).eq("purpose","generate").maybeSingle()
    ]);
    if(project.error||server.error)return res.status(503).json({error:"Could not check project or connector."});
    if(!project.data||server.data?.url?.replace(/\/+$/,"")!=="https://mcp.higgsfield.ai/mcp")return res.status(404).json({error:"Choose a valid project and its signed-in Higgsfield connector."});
    try {
      const model=await findPremiereEditModel(b.server_id,input.model);
      if(String(model?.id||model?.model_id||"")!==input.model)throw Error("The connector did not verify that model.");
      input.editSpec=resolveEditSpec(model,input.resolution);
    } catch(e:any){return res.status(400).json({error:String(e.message||"Could not verify edit capability.").slice(0,175)});}
    // Auxiliary media must already be part of this same project.
    if(input.references.length){
      const {data,error}=await sb.from("studio_prompts").select("references").eq("project_id",b.project_id).is("archived_at",null).limit(900);
      if(error)return res.status(503).json({error:"Could not check project references."});
      const allowed=new Set((data||[]).flatMap(p=>Array.isArray(p.references)?p.references.map((r:any)=>r.type+":"+r.media_id):[]));
      if(input.references.some((r:any)=>!allowed.has(r.type+":"+r.media_id)))return res.status(400).json({error:"Use saved Higgsfield references from this project."});
    }
    const store=createRunStore(sb);
    const hash=createHash("sha256").update(JSON.stringify({...input,project:b.project_id,connector:b.server_id})).update(bytes).digest("hex");
    try{
      const row=await store.reserve({owner,requestId:b.request_id,projectId:b.project_id,serverId:b.server_id,input,fingerprint:hash});
      if(!row.created)return res.json({requestId:b.request_id,state:row.run.state});
      const upload=unwrap(await mcpCall(b.server_id,"media_upload",{method:"upload_url",filename:"premiere-"+b.request_id+".mp4",content_type:"video/mp4"}));
      const signed=requireMediaUpload(upload,hosts);
      if(Date.now()>=signed.expiresAt)throw Error("Private upload authorization expired.");
      const put=await fetch(signed.url,{method:"PUT",headers:{"content-type":"video/mp4"},body:bytes as any,redirect:"error",signal:AbortSignal.timeout(12000)});
      await put.body?.cancel().catch(()=>{});
      if(!put.ok)throw Error("Private upload did not complete.");
      const confirmed=unwrap(await mcpCall(b.server_id,"media_confirm",{type:"video",media_id:signed.mediaId}));
      if(!confirmed?.results?.some((m:any)=>m.media_id===signed.mediaId && /^(confirmed|ready|complete|completed|success|uploaded)$/i.test(m.status)))
        throw Error("Higgsfield did not confirm the private media.");
      await store.markUploaded(owner,b.request_id,signed.mediaId);
      return res.json({requestId:b.request_id,state:"uploaded"});
    }catch{
      return res.status(502).json({error:"Could not prepare the private cut. No paid job was submitted."});
    }
  });
  for(const phase of ["quote","submit"] as const) {
    app.post("/api/studio-os/premiere/edit-"+phase,async (req:Request,res:Response)=>{
      const ctx=await ownerFor(req,res);if(!ctx)return;
      const flow=createQuoteFlow({call:mcpCall,...createRunStore(ctx.sb)});
      const requestId=req.body?.request_id;
      try {
        const result=phase==="quote" ? await flow.quote({owner:ctx.owner,requestId}) :
          await flow.submit({owner:ctx.owner,requestId,approvedCredits:req.body?.approved_credits});
        return res.json(result);
      } catch (e:any) {
        const known=String(e?.message||"");
        return res.status(409).json({error:/quote changed or expired|credit quote first/i.test(known)?known:phase==="quote"?"Higgsfield did not return a confirmed credit quote.":"Submit could not be confirmed; do not retry this edit automatically."});
      }
    });
  }
}
