import type { Express, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { extractBearerToken, getEnv, getSupabaseUrl } from "../studioOsRoutes.js";
import { plannerPrivateFetch } from "../database.js";

const PREFIX = "/api/studio-os/planner";
const BUCKET = "studio-owner-documents";
const MAX_PDF = 5 * 1024 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILENAME = /^[0-9a-f-]{36}_[a-zA-Z0-9 ._()-]{1,100}\.pdf$/;
const STATES = new Set(["planned","active","delayed","blocked","done","skipped"]);

function noStore(res: Response) {
  res.setHeader("Cache-Control","private, no-store, max-age=0");
  res.setHeader("Vary","Authorization");
}

async function owner(req: Request, res: Response, privateFetch: typeof fetch) {
  noStore(res);
  const token=extractBearerToken(req);
  if(!token || token.length>8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    res.status(401).json({error:"Valid owner sign-in required."});return null;
  }
  const url=getSupabaseUrl(), key=getEnv("SUPABASE_SERVICE_ROLE_KEY");
  // Do not use getServiceSupabase(): its storage is replaced by the generic Hostinger file store.
  // Personal PDFs are intentionally isolated in private Supabase Storage, never generic /api/files.
  const sb = url && key ? createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}) : null;
  // This is a personal planner, not a generic Studio OS owner resource.
  // A built-in email or team role alone does not grant access.
  if (!sb) {
    res.status(503).json({error:"Private planner is not configured."}); return null;
  }
  const {data,error} = await sb.auth.getUser(token);
  if (error || !data.user) { res.status(401).json({error:"Valid owner sign-in required."});return null; }
  // Keep the approved private storage/config bound to the real Supabase project;
  // the live Studio gateway is authoritative for auth and membership.
  const privateSb=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:privateFetch}});
  const {data:config,error:configError}=await privateSb.from("studio_owner_planner_config").select("owner_user_id,life_hub_url,enabled")
    .eq("id",true).eq("enabled",true).maybeSingle();
  const designated=config?.owner_user_id;
  if(configError || !designated || !ID.test(designated)) {res.status(503).json({error:"Private planner is not configured."});return null;}
  if(data.user.id!==designated) {res.status(403).json({error:"Private planner access denied."});return null;}
  const {data:member,error:memberError} = await sb.from("studio_members").select("id")
    .eq("user_id",data.user.id).eq("role","owner").eq("is_active",true).is("archived_at",null).maybeSingle();
  if (memberError || !member) { res.status(403).json({error:"Private planner access denied."}); return null; }
  return {sb:privateSb, uid:data.user.id, token, lifeHubUrl:config.life_hub_url as string};
}

function day(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value+"T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value ? value : null;
}
function dateRange(from:unknown,to:unknown) {
  const f=day(from), t=day(to);
  if (!f || !t) return null;
  const n=(Date.parse(t)-Date.parse(f))/86400000;
  return n>=0 && n<7 ? {from:f,to:t} : null;
}
function text(value:unknown,max=180) {return typeof value==="string" ? value.slice(0,max) : "";}
function baseBlock(v:any) {
  const d=day(v?.day), start=v?.start, end=v?.end;
  if (!d || !Number.isInteger(start) || !Number.isInteger(end) || start<0 || start>=1440 || end<0 || end>1440 || end===start || !text(v.title)) return null;
  return {day:d,start,end,title:text(v.title),kind:text(v.kind,40)};
}
function bridgePayload(data:any, from:string,to:string) {
  if (data?.schema_version!==1 || !Array.isArray(data.dates) || data.dates.length>7 || !day(data.today)) throw new Error("invalid bridge response");
  const dates=data.dates.map((date:any)=>{
    const d=day(date?.day);
    if (!d || d<from || d>to || !Array.isArray(date.blocks) || date.blocks.length>96) throw new Error("invalid bridge date");
    const blocks=date.blocks.map((v:any)=>{
      const b=baseBlock(v);
      if (!b || b.day!==d || typeof v.key!=="string" || v.key.length>512) throw new Error("invalid bridge block");
      const status=STATES.has(v.status)?v.status:"planned";
      const progress_percent=Number.isFinite(v.progress_percent) && v.progress_percent>=0 && v.progress_percent<=100 ? v.progress_percent : null;
      const schedule_state=["upcoming","current","elapsed"].includes(v.schedule_state)?v.schedule_state:null;
      const status_at=Number.isSafeInteger(v.status_at)&&v.status_at>=0?v.status_at:null;
      return {...b,key:v.key,active:v.active===true,status,progress_percent,status_at,schedule_state,overdue_unconfirmed:v.overdue_unconfirmed===true};
    });
    return {day:d,own:date.own===true,blocks};
  });
  return {schema_version:1,today:data.today,from,to,current:baseBlock(data.current),upcoming:baseBlock(data.upcoming),actual_kind:text(data.actual_kind,40)||null,dates};
}

export function registerOwnerPlannerRoutes(app: Express, privateFetch: typeof fetch = plannerPrivateFetch) {
  const timetable = async(req:Request,res:Response,write:boolean)=>{
    try {
      const access=await owner(req,res,privateFetch); if(!access) return;
      const range=dateRange(req.query.from,req.query.to);
      if(!range) return res.status(400).json({error:"Supply a valid one-to-seven-day date range."});
      const raw=access.lifeHubUrl?.trim();
      if(!raw) return res.status(503).json({error:"Life Hub timetable connection is not configured."});
      const u=new URL(raw);
      // Fixed configured upstream route only, not supplied by the request.
      if(u.protocol!=="https:" || !u.hostname.endsWith(".supabase.co") || u.pathname!=="/functions/v1/hub/studio-plan" || u.username || u.password || u.search || u.hash)
        return res.status(503).json({error:"Life Hub timetable connection is not configured."});
      u.searchParams.set("from",range.from); u.searchParams.set("to",range.to);
      let body:undefined|string;
      if(write){
        const v=req.body;
        if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!["key","expected_status_at","status","progress_percent"].includes(k))||typeof v.key!=="string"||v.key.length<1||v.key.length>512||!(v.expected_status_at===null||Number.isSafeInteger(v.expected_status_at)&&v.expected_status_at>=0)||(!Object.prototype.hasOwnProperty.call(v,"status")&&!Object.prototype.hasOwnProperty.call(v,"progress_percent"))||("status" in v&&!STATES.has(v.status))||("progress_percent" in v&&!(v.progress_percent===null||Number.isInteger(v.progress_percent)&&v.progress_percent>=0&&v.progress_percent<=100)))
          return res.status(400).json({error:"Invalid progress update."});
        body=JSON.stringify({key:v.key,expected_status_at:v.expected_status_at,...("status" in v?{status:v.status}:{}),...("progress_percent" in v?{progress_percent:v.progress_percent}:{})});
      }
      const r=await fetch(u,{method:write?"POST":"GET",body,headers:{Authorization:`Bearer ${access.token}`,Accept:"application/json",...(write?{"Content-Type":"application/json"}:{})},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
      if(r.status===409) return res.status(409).json({error:"The block changed in Life Hub. Refresh before updating."});
      if(write && r.status===400) return res.status(400).json({error:"Life Hub rejected this progress update."});
      if(r.status===401||r.status===403) return res.status(403).json({error:"Life Hub planner access denied."});
      if(!r.ok) return res.status(502).json({error:"Life Hub timetable is temporarily unavailable."});
      const data=bridgePayload(await r.json(),range.from,range.to);
      return res.json(data);
    } catch { return res.status(502).json({error:"Life Hub timetable is temporarily unavailable."}); }
  };
  app.get(PREFIX,(req,res)=>timetable(req,res,false));
  app.post(PREFIX,(req,res)=>timetable(req,res,true));

  app.get(PREFIX+"/documents", async(req,res)=>{
    try {
      const access=await owner(req,res,privateFetch); if(!access) return;
      const {data,error}=await access.sb.storage.from(BUCKET).list(access.uid,{limit:100,sortBy:{column:"created_at",order:"desc"}});
      if(error) return res.status(503).json({error:"Private document storage is not available."});
      const documents=(data||[]).filter(x=>FILENAME.test(x.name)).map(x=>({id:x.name,name:x.name.slice(37),created_at:x.created_at||null,size:x.metadata?.size??null}));
      return res.json({documents});
    } catch { return res.status(503).json({error:"Private document storage is not available."}); }
  });

  app.post(PREFIX+"/documents", async(req,res)=>{
    try {
      const access=await owner(req,res,privateFetch); if(!access) return;
      const b64=req.body?.base64, rawName=req.body?.name;
      if(typeof b64!=="string" || b64.length>Math.ceil(MAX_PDF/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || typeof rawName!=="string")
        return res.status(400).json({error:"Upload a PDF up to 5 MB."});
      const bytes=Buffer.from(b64,"base64");
      if(bytes.length<8 || bytes.length>MAX_PDF || bytes.subarray(0,5).toString()!=="%PDF-" || !bytes.subarray(-2048).toString().includes("%%EOF"))
        return res.status(400).json({error:"The file is not a valid PDF."});
      const label=rawName.replace(/\.pdf$/i,"").replace(/[^a-zA-Z0-9 ._()-]/g,"_").trim().slice(0,100) || "Planner";
      const id=randomUUID()+"_"+label+".pdf";
      const {error}=await access.sb.storage.from(BUCKET).upload(access.uid+"/"+id,bytes,{contentType:"application/pdf",upsert:false,cacheControl:"0"});
      if(error) return res.status(503).json({error:"Private document could not be stored."});
      return res.status(201).json({id,name:label+".pdf"});
    } catch { return res.status(503).json({error:"Private document could not be stored."}); }
  });

  app.get(PREFIX+"/documents/:name", async(req,res)=>{
    try {
      const access=await owner(req,res,privateFetch); if(!access) return;
      const name=String(req.params.name||"");
      if(!FILENAME.test(name)) return res.status(404).json({error:"Document not found."});
      const {data,error}=await access.sb.storage.from(BUCKET).download(access.uid+"/"+name);
      if(error || !data || data.size>MAX_PDF) return res.status(404).json({error:"Document not found."});
      res.setHeader("Content-Disposition","attachment");
      res.setHeader("X-Content-Type-Options","nosniff");
      return res.json({name:name.slice(37),base64:Buffer.from(await data.arrayBuffer()).toString("base64")});
    } catch { return res.status(404).json({error:"Document not found."}); }
  });
}
