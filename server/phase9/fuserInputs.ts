/** Pure catalog-driven Fuser input planning. Never drop media, substitute another model, or invent sockets. */
import { randomInt } from "node:crypto";
import type { PromptRef } from "../../src/studio-os/prompts/models.js";
import { fuserEndSocket, fuserMediaKind, fuserMediaSockets, fuserOutputSupported, fuserStartSocket, type FuserSchema, type FuserSocket, type FuserValue } from "../../src/studio-os/prompts/fuserSchema.js";
export type FuserPrompt = { id:string; code?:string; title?:string; kind:string; prompt:string; negative?:string; settings?:Record<string,any>; references?:PromptRef[] };
export type FuserInputs = Array<{id:string;value:FuserValue}>;
type WiredRef = {ref:PromptRef;socket:FuserSocket;index:number};
const fail = (message:string):never => {throw new Error(message+" Nothing will run or be charged.");};
const aspectSizes:Record<string,string[]> = {"1:1":["square_hd","square","1024x1024","512sq","768sq"],"16:9":["landscape_16_9","1024x576"],"9:16":["portrait_16_9","576x1024"],"4:3":["landscape_4_3","1024x768"],"3:4":["portrait_4_3","768x1024"],"3:2":["landscape_3_2"],"2:3":["portrait_3_2"]};
const ratio = (v:string) => {const m=v.match(/^(\d+)[:x](\d+)$/i);return m?Number(m[1])/Number(m[2]):null};
function exactEnum(i:FuserSocket,value:unknown) {return i.values?.find(x=>String(x).toLowerCase()===String(value).toLowerCase());}
function validate(i:FuserSocket,value:unknown):FuserValue {
  if(i.kind==="enum") {const found=exactEnum(i,value); if(found==null) fail(i.id+" does not offer "+String(value)); return found!;}
  if(i.kind==="number") {if(typeof value!=="number"||!Number.isFinite(value)||i.min!=null&&value<i.min||i.max!=null&&value>i.max) fail(i.id+" needs a number within its provider limits");return value as number;}
  if(i.kind==="boolean") {if(typeof value!=="boolean") fail(i.id+" needs true or false");return value as boolean;}
  if(i.kind==="text") {
    if(i.multiple) {if(!Array.isArray(value)||value.some(x=>typeof x!=="string")||i.max!=null&&value.length>i.max) fail(i.id+" requires a valid text list");return value as string[];}
    if(typeof value!=="string") fail(i.id+" needs text");return value as string;
  }
  return fail("Cannot set a media socket as a hidden literal");
}
export function fuserGraphInputs(schema:FuserSchema,p:FuserPrompt) {
  const s=p.settings||{}, media=fuserMediaSockets(schema), fields=new Map(schema.inputs.map(i=>[i.id,i]));
  if(s.model!==schema.type||p.kind!==schema.category||!fuserOutputSupported(schema)) fail("Selected Fuser node does not produce the requested image/video.");
  if(s.free) fail("Fuser generation requires its quoted credits.");
  const configured=s.fuser_params||{};
  if(configured && (typeof configured!=="object"||Array.isArray(configured))) fail("Invalid Fuser model settings.");
  const values=new Map<string,FuserValue>(), warnings:string[]=[];
  for(const [id,val] of Object.entries(configured)) {
    const i=fields.get(id);
    if(!i||fuserMediaKind(i)||/^(prompt|text_prompt|scene_description|detection_prompt|negative_prompt|duration|aspect_ratio|aspectRatio|resolution|image_size)$/.test(id)) fail("Unknown or conflicting Fuser setting: "+id);
    if(/safety_checker|nsfw_filter/.test(id)&&val===false) fail("Cannot turn off safety screening.");
    values.set(id,validate(i!,val));
  }
  const promptSocket=schema.inputs.find(i=>i.kind==="text"&&/^(prompt|text_prompt|scene_description|detection_prompt)$/.test(i.id));
  const negSocket=fields.get("negative_prompt");
  const sourcePrompt=p.prompt||"";
  if(!promptSocket&&sourcePrompt.trim()) warnings.push("This model has no text-prompt socket; your prompt is not sent.");
  if(promptSocket?.required&&!sourcePrompt.trim()) fail("Enter the required "+promptSocket.id+".");
  if(!negSocket&&p.negative&&promptSocket) warnings.push("This model has no separate negative prompt socket; avoidance wording is appended to the prompt.");
  if(!negSocket&&p.negative&&!promptSocket) warnings.push("This model cannot use the negative prompt.");
  if(negSocket&&p.negative!=null) values.set(negSocket.id,p.negative);
  // Preserve reference-list order exactly. Mention index must match the order within its media type.
  const refs=p.references||[], ordinal:Record<string,number>={image:0,video:0,audio:0};
  const assigned:WiredRef[]=[], buckets=new Map<string,WiredRef[]>();
  for(const [index,r] of refs.entries()) {
    const n=++ordinal[r.type];
    if(r.key.toLowerCase()!==r.type+n||!/^https:\/\//i.test(r.mirror_url||r.url||"")) fail("Reference "+r.key+" requires a public URL and ordered, consecutive "+r.type+" keys.");
    const slots=media.filter(i=>fuserMediaKind(i)===r.type);
    const explicit=r.fuser_socket;
    let chosen:FuserSocket|undefined;
    if(explicit) {chosen=slots.find(i=>i.id===explicit); if(!chosen)fail("@"+r.key+" is assigned to an incompatible "+explicit+" socket");}
    else if(r.role==="start_image") chosen=slots.find(fuserStartSocket);
    else if(r.role==="end_image") chosen=slots.find(fuserEndSocket);
    else {
      const mode=String(values.get("mode")||fields.get("mode")?.defaultValue||"generate");
      // Named reference arrays first; do not put ambiguous wardrobe/mask/style images into wrong singular inputs.
      const arrays=slots.filter(i=>i.multiple&&/^(referenceImages|referenceVideos|referenceAudio|references|ingredients|images|videos|image|video|people)$/.test(i.id));
      if(r.type==="video"&&["edit","extend"].includes(mode)) chosen=slots.find(i=>i.id==="video"&&!i.multiple)||arrays[0];
      else if(arrays.length===1) chosen=arrays[0];
      else if(slots.length===1) chosen=slots[0];
      else {
        // One explicit required source, or the model's clearly documented primary start socket.
        const required=slots.filter(i=>i.required);
        if(required.length===1&&!buckets.has(required[0].id)) chosen=required[0];
        else {const start=slots.filter(fuserStartSocket);if(start.length===1&&!buckets.has(start[0].id)) chosen=start[0];}
      }
    }
    if(!chosen) fail("@"+r.key+" needs a compatible Fuser socket. Assign it explicitly in Reference settings.");
    const prev=buckets.get(chosen!.id)||[];
    if((!chosen!.multiple&&prev.length)||chosen!.multiple&&chosen!.max!=null&&prev.length>=chosen!.max) fail(chosen!.id+" cannot accept @"+r.key+"; its reference capacity is exceeded.");
    if(!explicit&&r.type==="image"&&r.role!=="start_image"&&fuserStartSocket(chosen!)&&!chosen!.multiple) warnings.push("@"+r.key+" is used as this model's first frame, not a general visual reference.");
    const a={ref:r,socket:chosen!,index};assigned.push(a);buckets.set(chosen!.id,[...prev,a]);
  }
  const has=(id:string)=>!!buckets.get(id)?.length;
  for(const i of media) if(i.required&&!has(i.id)) fail("This Fuser model requires media socket "+i.id+". Attach and assign the source.");
  // Known mode-specific constraints absent from raw primitive types.
  const variant=String(values.get("model")??fields.get("model")?.defaultValue??"");
  const mode=String(values.get("mode")??fields.get("mode")?.defaultValue??"");
  const frames=media.filter(fuserEndSocket).filter(i=>has(i.id));
  if(frames.length&&!media.filter(fuserStartSocket).some(i=>has(i.id))&&schema.type!=="FalMinimaxH3Node") fail("An ending frame requires a first frame.");
  if(["edit","extend","reframe","reference"].includes(mode) && fields.has("video") && !has("video") && !(schema.type==="FalMuseVideoNode"&&mode==="edit"&&has("videos"))) fail("Selected "+mode+" mode requires a source video.");
  if(schema.type==="FalMuseVideoNode"&&mode==="generate"&&has("video")) fail("Muse's single video socket is for Extend mode; use the videos reference socket.");
  if(schema.type==="FalMuseVideoNode"&&mode==="extend"&&has("videos")) fail("Muse Extend requires one source video, not the Edit/reference videos socket.");
  if(schema.type==="FalMuseVideoNode"&&mode==="edit"&&!has("videos")) fail("Muse Edit requires at least one video on its videos socket.");
  if(schema.type==="GeminiOmniNode"&&has("images")&&has("video")) fail("Gemini Omni cannot combine image references and a video.");
  if(schema.type==="RunwayActTwoNode"&&(has("characterVideo")===has("characterImage"))) fail("Act-Two needs exactly one character image OR character video, and a performance video.");
  if(schema.type==="RunwayVideoNode"&&variant==="gen4_turbo"&&!has("image")) fail("Gen-4 Turbo needs a start image.");
  if(schema.type==="FalMinimaxH3ReframeNode"&&!has("video")) fail("MiniMax Reframe requires a source video.");
  if(schema.type==="FalMinimaxH3Node"&&variant==="h3-max-turbo"&&has("referenceImages")) fail("H3 Max Turbo does not accept image references.");
  if(schema.type==="FalKling21VideoNode"&&has("endImage")&&variant!=="2.5-turbo-pro") fail("Kling 2.X ending frames require 2.5 Turbo Pro.");
  if(schema.type==="FalSeedanceLiteNode"&&has("endImage")&&(buckets.get("image")?.length||0)!==1) fail("Seedance Lite requires exactly one first frame to use an end frame.");
  if(schema.type==="FalKling4VideoNode"&&has("endImage")&&(has("referenceImages")||has("referenceVideos"))) fail("Kling 4 does not use an end frame in reference mode.");
  if(schema.type==="FalMagi2VideoNode"&&has("image")&&(has("referenceImages")||has("referenceVideos")||has("referenceAudio"))) fail("Magi start frames cannot be combined with references.");
  if(schema.type==="FalViduReferenceNode"&&(buckets.get("images")?.length||0)>4) fail("Vidu Reference supports at most four images.");
  if(schema.type==="FalHeygenNode"&&!has("audio")&&!sourcePrompt.trim()) fail("HeyGen needs audio or a speech prompt.");
  if(schema.type==="FalRecraftV4Node"&&values.get("output_type")==="vector") fail("Studio OS image results require raster output, not vector.");
  const duration=Number(String(s.duration||"").replace(/s$/i,"")), durationSocket=fields.get("duration");
  if(s.duration&&durationSocket) {
    if(!Number.isInteger(duration)||duration<=0) fail("Invalid duration.");
    values.set("duration",durationSocket.kind==="enum"?validate(durationSocket,exactEnum(durationSocket,duration)??exactEnum(durationSocket,duration+"s")??duration):validate(durationSocket,duration));
  } else if(s.duration&&schema.category==="video"&&schema.type!=="FalWan22VideoNode") warnings.push("Provider controls duration for this model (usually source clip duration).");
  if(schema.type==="FalWan22VideoNode"&&s.duration) {
    const fps=Number(values.get("frames_per_second")??fields.get("frames_per_second")?.defaultValue??24);
    const frames=duration*fps+1;
    values.set("num_frames",validate(fields.get("num_frames")!,frames));
  }
  if(schema.type==="FalGrokImagineVideoNode"&&(buckets.get("images")?.length||0)>1&&duration>10) fail("Grok with multiple images has a 10s maximum.");
  if(schema.type==="FalSeedance2Node"&&["standard","fast","mini"].includes(variant)&&duration>15) fail("Seedance 2.0 variants have a 15s maximum.");
  if(schema.type==="FalViduNode"&&variant==="q2"&&duration>8) fail("Vidu Q2 supports at most 8 seconds.");
  const ar=fields.get("aspect_ratio")||fields.get("aspectRatio"), size=fields.get("image_size"), res=fields.get("resolution");
  if(s.aspect&&ar) {
    const eq=exactEnum(ar,s.aspect)??ar.values?.find(v=>ratio(v)!=null&&ratio(s.aspect)!=null&&Math.abs(ratio(v)!-ratio(s.aspect)!)<0.04);
    if(!eq) fail("This model does not offer aspect "+s.aspect);values.set(ar.id,eq!);
  } else if(s.aspect&&size&&!ar) {
    const eq=exactEnum(size,s.aspect)??(aspectSizes[s.aspect]||[]).map(v=>exactEnum(size,v)).find(Boolean);
    if(!eq) fail("This model has no image size matching "+s.aspect);values.set(size.id,eq!);
  } else if(s.aspect&&!ar&&!size) warnings.push("This node has no aspect setting; its output/source determines the aspect.");
  if(s.resolution&&res) values.set(res.id,validate(res,s.resolution));
  else if(s.resolution&&schema.type==="FalMuseVideoNode"&&String(s.resolution).toLowerCase()!=="720p") fail("Muse Video 2.0 is 720p only.");
  else if(s.resolution&&schema.type==="FalMagi2VideoNode"&&String(s.resolution).toLowerCase()!=="1080p") fail("Magi 2 is 1080p only.");
  else if(s.resolution&&!res&&!["FalMuseVideoNode","FalMagi2VideoNode"].includes(schema.type)) warnings.push("This node does not expose a resolution socket; its provider default will be used.");
  if(schema.type==="FalKling4VideoNode"&&variant==="v4.5-preview"&&(mode==="edit"||s.resolution==="720p")) fail("Kling 4.5 Preview only generates at 480p/1080p; use Kling 4.0 for edits/720p.");
  if(schema.type==="FalKling4VideoNode"&&variant==="v4"&&(duration>30||["4:3","3:4"].includes(s.aspect))) fail("Kling 4.0 supports at most 30s and not 4:3/3:4.");
  // Prompt reference citations index the model's ordered reference socket, not start/end or secondary sockets. Never silently renumber.
  const normalized=sourcePrompt.replace(/@?\b(image|video|audio)\s*(\d+)\b/gi,(_m,t,n)=>{
    const key=t.toLowerCase()+n;
    if(!assigned.some(a=>a.ref.key.toLowerCase()===key)) {if(_m.startsWith("@"))fail("Prompt cites missing reference @"+key);return _m;} // ordinary prose may describe an image number; only attached keys are refs
    const a=assigned.find(a=>a.ref.key.toLowerCase()===key)!;
    const b=buckets.get(a.socket.id)!;
    const local=b.indexOf(a)+1;
    if(a.socket.multiple&&local!==Number(n)) fail("Reference @"+key+" would be renumbered inside "+a.socket.id+". Use a consistent socket assignment/order or remove its index citation.");
    if(!a.socket.multiple) return _m; // single-image or frame sockets do not have a reference array index
    const cap=t[0].toUpperCase()+t.slice(1).toLowerCase();
    const desc=a.socket.description||"";
    return /\b(?:Image|Video|Audio) 1\b/.test(desc)&&!/@(?:Image|Video|Audio)/.test(desc) ? cap+" "+n : "@"+cap+n;
  });
  if(promptSocket&&(sourcePrompt.trim()||p.negative)) values.set(promptSocket.id,normalized+(!negSocket&&p.negative?"\nAvoid: "+p.negative:""));
  for(const i of schema.inputs) {
    if(fuserMediaKind(i)||values.has(i.id)) continue;
    if(/^(enable_safety_checker|nsfw_filter)$/.test(i.id)&&i.kind==="boolean") { values.set(i.id,true);continue;}
    if(i.defaultValue!==undefined&&i.required) values.set(i.id,validate(i,i.defaultValue));
    else if(i.required&&i.id==="seed"&&i.kind==="number") values.set(i.id,Math.min(i.max??2147483647,Math.max(i.min??0,randomInt(0,2147483647))));
    else if(i.required&&i.kind==="text"&&i.id==="negative_prompt") values.set(i.id,"");
    else if(i.required&&!promptSocket?.id.includes(i.id)) fail("Missing required model setting "+i.id+".");
  }
  // Provider's input schema order is stable. Explicit settings and references are retained exactly.
  const inputs:FuserInputs=schema.inputs.filter(i=>values.has(i.id)).map(i=>({id:i.id,value:values.get(i.id)!}));
  return {inputs,assigned,buckets,warnings};
}
