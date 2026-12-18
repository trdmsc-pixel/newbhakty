import type { Express, Request, Response } from "express";
import { extractBearerToken, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";
import { mcpCall } from "./mcpAuth.js";

const discoverPremiereEditModels = (() => {
const allowedVideoRoles=new Set(["source_video","edit_video","input_video","video_to_edit","video_references","video_reference","reference_videos"]);
const sourceRoles=new Set(["source_video","edit_video","input_video","video_to_edit"]);
const editModes=["video_edit","video-edit","edit"];
const listNames=["models_list","video_models_list","list_video_models","list_models","models_explore","get_video_models","video_models","models_catalog","get_model_catalog","list_generation_models"];
const textArray=(v)=>Array.isArray(v)?[...new Set(v.filter(x=>typeof x==="string"&&x.length<80))].slice(0,50):[];
const modelID=/^[a-z0-9][a-z0-9._:/-]{1,90}$/i;
const object=(v)=>v&&typeof v==="object"&&!Array.isArray(v);
const values=(p)=>Array.isArray(p?.options)?p.options:Array.isArray(p?.enum)?p.enum:[];
function normalizeVideoEdit(m) {
 if(!object(m))return null;
 const id=m.id??m.model_id??m.slug;
 const kind=m.output_type??m.kind??m.type;
 if(typeof id!=="string"||!modelID.test(id)||id==="auto"||m.enabled===false||m.available===false||(kind&&kind!=="video"))return null;
 const params=Array.isArray(m.parameters)?Object.fromEntries(m.parameters.filter(p=>typeof p?.name==="string").map(p=>[p.name,p])):m.parameters??{};
 const inputs=Array.isArray(m.medias)?m.medias:[];
 const roles=textArray([...(Array.isArray(m.roles)?m.roles:[]),...inputs.flatMap(p=>Array.isArray(p?.roles)?p.roles:p?.role?[p.role]:[]),...Object.keys(params).filter(x=>sourceRoles.has(x))]);
 const role=roles.find(r=>sourceRoles.has(r))??roles.find(r=>allowedVideoRoles.has(r));
 const mode=editModes.find(x=>values(params.mode).includes(x));
 const dedicated=m.supports_video_edit===true||m.capabilities?.video_edit===true||textArray(m.tags).some(x=>/^(video[-_]edit|video[-_]to[-_]video)$/i.test(x)) || /(?:^|[_-])(?:video[_-]edit|edit[_-]video)(?:[_-]|$)/i.test(id);
 if(!role||(!mode&&!sourceRoles.has(role)&&!dedicated))return null;
 const fromClip=/(?:duration.*aspect.ratio|aspect.ratio.*duration).{0,35}ignor/i.test(String(params.mode?.description??""));
 const nums=Array.isArray(m.durations)?m.durations:values(params.duration);
 const duration_options=[...new Set(nums.filter(x=>typeof x==="number"&&x>0&&x<=120))].slice(0,60);
 const min=Number(params.duration?.min??m.duration_range?.min),max=Number(params.duration?.max??m.duration_range?.max);
 return {id,model_id:id,label:String(m.name??m.label??id).slice(0,100),kind:"video",source_role:role,edit_mode:mode??null,from_clip:fromClip,
   resolutions:textArray(m.resolutions??values(params.resolution)),aspect_ratios:fromClip?[]:textArray(m.aspect_ratios??values(params.aspect_ratio)),
   duration_options:fromClip?[]:duration_options,
   duration_min:!fromClip&&Number.isInteger(min)&&min>0?min:null,duration_max:!fromClip&&Number.isInteger(max)&&max>=min&&max<=120?max:null};
}
function unwrap(r){
 const candidates=[r?.structuredContent,r?.structured_content,r,...(Array.isArray(r?.content)?r.content.flatMap(x=>{try{return [JSON.parse(x.text)];}catch{return [];}}):[])];
 return candidates.find(x=>Array.isArray(x?.items)||Array.isArray(x?.models)||Array.isArray(x?.data))??null;
}
async function discoverEditModels(call, take?: (row: any) => boolean){
 const deadline=Date.now()+44000;
 const original=call;
 call=async(tool,args)=>{
   const remaining=deadline-Date.now();
   if(remaining<=0)throw Error("Catalog deadline reached.");
   let timer: ReturnType<typeof setTimeout> | undefined;
   try {return await Promise.race([original(tool,args),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Catalog deadline reached.")),remaining);})]);}
   finally{if(timer)clearTimeout(timer);}
 };
 const listed=await call("tools/list",{});
 const tools=Array.isArray(listed?.tools)?listed.tools:[];
 const tool=listNames.map(n=>tools.find(t=>t?.name===n)).find(Boolean);
 if(!tool)return {models:[],complete:false,reason:"no_catalog"};
 const props=tool.inputSchema?.properties??{};
 const args: Record<string, unknown>={};
 if(props.action?.enum?.includes("list"))args.action="list";
 for(const key of ["type","kind","output_type"])if(props[key]&&(!props[key].enum||props[key].enum.includes("video"))){args[key]="video";break;}
 if(props.limit)args.limit=Math.max(props.limit.minimum??1,Math.min(60,props.limit.maximum??60));
 if(props.context)args.context="Read video edit model capabilities for Premiere.";
 if((tool.inputSchema?.required??[]).some(k=>!(k in args)))return {models:[],complete:false,reason:"catalog_needs_unsupported_input"};
 const ck=["after","cursor","page_token","next_page_token"].find(k=>props[k]);
 const found=new Map(),seen=new Set();
 const result=(complete,reason)=>({models:[...found.values()],complete,reason});
 for(let i=0;i<5;i++){
  let raw;try{raw=await call(tool.name,args);}catch(e){if(i===0)throw e;return result(false,"catalog_incomplete");}
  if(raw?.isError)return result(false,"catalog_error");
  const p=unwrap(raw);
  if(!p)return result(false,"unrecognized_catalog");
  for(const row of (p.items??p.models??p.data).slice(0,100)){
   const model=normalizeVideoEdit(row);
   if(model){
    found.set(model.model_id,model);
    if(take?.(row))return result(false,"selected_model_found");
   }
  }
  const cursor=p.next_page_token??p.next_cursor??p.nextCursor;
  if(!cursor)return result(p.has_more!==true,p.has_more===true?"missing_cursor":null);
  if(!ck||typeof cursor!=="string"||cursor.length>1024||seen.has(cursor))return result(false,"invalid_cursor");
  seen.add(cursor);args[ck]=cursor;
 }
 return result(false,"page_limit");
}

return discoverEditModels;
})();

export async function findPremiereEditModel(serverId: string, modelId: string) {
  let selected: any;
  const catalog = await discoverPremiereEditModels(
    (tool: string, args: Record<string, unknown>) => mcpCall(serverId, tool, args),
    (row: any) => {
      if ((row.id ?? row.model_id ?? row.slug) !== modelId) return false;
      selected = { ...row, id: modelId, output_type: row.output_type ?? row.kind ?? row.type };
      return true;
    },
  );
  if (!selected) throw Error(catalog.complete
    ? "This connector did not list the selected video edit model."
    : "Could not verify the selected edit model in this connector’s live catalog.");
  return selected;
}

export function registerPremiereEditCatalog(app: Express) {
  app.post("/api/studio-os/premiere/edit-models", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const bearer = extractBearerToken(req);
    if (!bearer || !(await verifyOwnerJwt(bearer)).ok) return res.status(401).json({ error: "Sign in as a Studio OS owner." });
    const id = req.body?.server_id;
    if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return res.status(400).json({ error: "Select a connector." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Studio OS connector service is unavailable." });
    const { data: server, error } = await sb.from("studio_mcp_servers").select("id").eq("id", id).eq("enabled", true).eq("purpose", "generate").maybeSingle();
    if (error) return res.status(503).json({ error: "Could not check connector access." });
    if (!server) return res.status(404).json({ error: "This connector is not enabled." });
    try {
      const result = await discoverPremiereEditModels((tool: string, args: Record<string, unknown>) => mcpCall(server.id, tool, args));
      return res.json({ server_id: server.id, ...result });
    } catch (e: any) {
      return res.status(e?.status === 401 ? 401 : 502).json({ error: e?.status === 401 ? "Reconnect this MCP in Studio OS." : "The connector’s model list could not be read." });
    }
  });
}
