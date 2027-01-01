import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { registerOwnerPlannerRoutes } from "../ownerPlanner.js";
import { plannerPrivateFetch } from "../../database.js";

test("planner owner gate, narrow bridge, progress CAS and private PDF routes (mocked upstream)",async()=>{
 const OWNER="11111111-1111-4111-8111-111111111111",OTHER="22222222-2222-4222-8222-222222222222";
 const OWNER_TOKEN="fixture.owner.signature",OTHER_TOKEN="fixture.other.signature",BAD_TOKEN="fixture.bad.signature";
 const savedFetch=globalThis.fetch;
 const env=["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"] as const;
 const before=Object.fromEntries(env.map(k=>[k,process.env[k]]));
 process.env.SUPABASE_URL="https://studio-fixture.supabase.co";
 process.env.SUPABASE_SERVICE_ROLE_KEY="fake-service-role-for-local-test";
 let configUrl="https://hub-fixture.supabase.co/functions/v1/hub/studio-plan",configEnabled=true,configuredOwner=OWNER,upstreamRedirect=false;
 let status="planned",revision:number|null=null,progress:number|null=null,bridgeCalls=0,memberActive=true;
 let files=new Map<string,Buffer>();
 const json=(v:any,code=200)=>new Response(JSON.stringify(v),{status:code,headers:{"Content-Type":"application/json"}});
 const block=()=>({day:"2027-01-01",start:600,end:660,title:"Synthetic work",kind:"work",key:"test-block",active:false,status,status_at:revision,progress_percent:progress,schedule_state:"elapsed",overdue_unconfirmed:status!=="done",health:"should not escape"});
 const plan=()=>({schema_version:1,today:"2027-01-01",dates:[{day:"2027-01-01",own:true,blocks:[block(),{...block(),start:1320,end:390,title:"Synthetic overnight sleep",kind:"sleep",key:"overnight",schedule_state:"upcoming"}]}],current:null,upcoming:null,actual_kind:null,health:{private:true},money:{private:true}});
 const fixtureFetch:typeof fetch=async(input,init)=>{
  const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  if(u.hostname==="127.0.0.1")return savedFetch(input,init);
  const h=new Headers(init?.headers||(input instanceof Request?input.headers:undefined));
  const method=init?.method||(input instanceof Request?input.method:"GET");
  if(u.hostname==="studio-fixture.supabase.co"){
   if(u.pathname==="/auth/v1/user"){
    const a=h.get("authorization");
    if(a==="Bearer "+OWNER_TOKEN||a==="Bearer "+OTHER_TOKEN)return json({id:a==="Bearer "+OWNER_TOKEN?OWNER:OTHER,email:a==="Bearer "+OWNER_TOKEN?"owner@example.invalid":"other@example.invalid",aud:"authenticated",role:"authenticated"});
    return json({message:"Rejected"},401);
   }
   if(u.pathname==="/rest/v1/studio_owner_planner_config")return json(configEnabled?[{owner_user_id:configuredOwner,life_hub_url:configUrl,enabled:true}]:[]);
   if(u.pathname==="/rest/v1/studio_members")return json(memberActive?[{id:"member"}]:[]);
   if(u.pathname==="/storage/v1/object/list/studio-owner-documents"&&method==="POST"){
    const list=JSON.parse(String(init?.body));assert.equal(list.prefix,OWNER);
    return json([...files].map(([path,b])=>({name:path.slice(OWNER.length+1),created_at:"2027-01-01T00:00:00Z",metadata:{size:b.length}})));
   }
   const uploadPrefix="/storage/v1/object/studio-owner-documents/";
   const authPrefix="/storage/v1/object/authenticated/studio-owner-documents/";
   if(u.pathname.startsWith(uploadPrefix)&&method==="POST"){
    const path=decodeURIComponent(u.pathname.slice(uploadPrefix.length));assert.ok(path.startsWith(OWNER+"/"));
    files.set(path,Buffer.from(init?.body as Uint8Array));return json({Key:"studio-owner-documents/"+path});
   }
   if((u.pathname.startsWith(authPrefix)||u.pathname.startsWith(uploadPrefix))&&method==="GET"){
    const path=decodeURIComponent(u.pathname.slice(u.pathname.startsWith(authPrefix)?authPrefix.length:uploadPrefix.length));assert.ok(path.startsWith(OWNER+"/"));
    const bytes=files.get(path);return bytes?new Response(new Uint8Array(bytes),{headers:{"content-type":"application/pdf"}}):json({},404);
   }
  }
  if(u.hostname==="hub-fixture.supabase.co"&&u.pathname==="/functions/v1/hub/studio-plan"){
   bridgeCalls++;assert.equal(h.get("authorization"),"Bearer "+OWNER_TOKEN);assert.equal(init?.redirect,"error");if(upstreamRedirect)return new Response("",{status:302,headers:{Location:"https://untrusted.invalid/"}});
   assert.equal(u.searchParams.get("from"),"2027-01-01");
   if(method==="POST"){
    const v=JSON.parse(String(init?.body));
    if(v.expected_status_at!==revision)return json({},409);
    if(v.status)status=v.status;if("progress_percent" in v)progress=v.progress_percent;
    revision=1_798_761_600_000+(revision?revision%1000+1:0);
   }
   return json(plan());
  }
  throw Error("Unexpected fixture request: "+u.pathname);
 };
 // Simulate the live Hostinger gateway: config and storage never exist here.
 globalThis.fetch=async(input,init)=>{
  const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  if(u.pathname.includes("studio_owner_planner_config")||u.pathname.startsWith("/storage/v1/")) throw Error("Private Supabase request was routed through Hostinger gateway");
  return fixtureFetch(input,init);
 };
 const privateFetch:typeof fetch=async(input,init)=>{
  const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  assert.equal(u.hostname,"studio-fixture.supabase.co");
  assert.ok(u.pathname.includes("studio_owner_planner_config")||u.pathname.startsWith("/storage/v1/"));
  return fixtureFetch(input,init);
 };
 // Production transport must refuse auth, ordinary REST, other buckets, redirects and foreign origins before network.
 for(const path of ["/auth/v1/user","/rest/v1/studio_members","/rest/v1/studio_owner_planner_config/extra","/storage/v1/object/list/other-bucket"]){
  await assert.rejects(plannerPrivateFetch("https://studio-fixture.supabase.co"+path),/rejected/);
 }
 await assert.rejects(plannerPrivateFetch("https://untrusted.invalid/rest/v1/studio_owner_planner_config"),/rejected/);
 await assert.rejects(plannerPrivateFetch("https://studio-fixture.supabase.co/rest/v1/studio_owner_planner_config",{method:"POST"}),/rejected/);
 const app=express();app.use(express.json());registerOwnerPlannerRoutes(app,privateFetch);
 const server=app.listen(0,"127.0.0.1"); await new Promise<void>(resolve=>server.once("listening",resolve));
 const address=server.address() as {port:number};
 const root="http://127.0.0.1:"+address.port+"/api/studio-os/planner";
 const date="?from=2027-01-01&to=2027-01-07";
 const call=(suffix="",token?:string,body?:unknown)=>savedFetch(root+suffix,{method:body===undefined?"GET":"POST",headers:{...(token?{authorization:"Bearer "+token}:{}),...(body!==undefined?{"content-type":"application/json"}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 try{
  assert.equal((await call(date)).status,401);
  assert.equal((await call(date,"malformed")).status,401);
  assert.equal((await call(date,BAD_TOKEN)).status,401);
  assert.equal((await call(date,OTHER_TOKEN)).status,403);
  assert.equal(bridgeCalls,0);
  configEnabled=false;assert.equal((await call(date,OWNER_TOKEN)).status,503);configEnabled=true;
  configuredOwner=OTHER;assert.equal((await call(date,OWNER_TOKEN)).status,403);configuredOwner=OWNER;
  configUrl="https://attacker.invalid/functions/v1/hub/studio-plan";assert.equal((await call(date,OWNER_TOKEN)).status,503);assert.equal(bridgeCalls,0);configUrl="https://hub-fixture.supabase.co/functions/v1/hub/studio-plan";
  upstreamRedirect=true;assert.equal((await call(date,OWNER_TOKEN)).status,502);upstreamRedirect=false;
  memberActive=false;assert.equal((await call(date,OWNER_TOKEN)).status,403);memberActive=true;
  assert.equal((await call("?from=2027-01-01&to=2027-01-08",OWNER_TOKEN)).status,400);
  let res=await call(date,OWNER_TOKEN);assert.equal(res.status,200);assert.match(res.headers.get("cache-control")||"",/no-store/);
  let dto=await res.json();assert.equal(dto.health,undefined);assert.equal(dto.money,undefined);assert.equal(dto.dates[0].blocks[0].health,undefined);assert.equal(dto.dates[0].blocks[0].status,"planned");assert.equal(dto.dates[0].blocks[0].progress_percent,null);assert.equal(dto.dates[0].blocks[1].start,1320);assert.equal(dto.dates[0].blocks[1].end,390);assert.equal(dto.dates[0].blocks[1].kind,"sleep");
  assert.equal((await call(date,OWNER_TOKEN,{key:"test-block",expected_status_at:null,progress_percent:101})).status,400);
  res=await call(date,OWNER_TOKEN,{key:"test-block",expected_status_at:null,status:"active",progress_percent:25});assert.equal(res.status,200);dto=await res.json();assert.equal(dto.dates[0].blocks[0].progress_percent,25);
  assert.equal((await call(date,OWNER_TOKEN,{key:"test-block",expected_status_at:null,status:"done"})).status,409);assert.equal(status,"active");
  res=await call(date,OWNER_TOKEN,{key:"test-block",expected_status_at:revision,status:"done"});assert.equal(res.status,200);dto=await res.json();assert.equal(dto.dates[0].blocks[0].status,"done");assert.equal(dto.dates[0].blocks[0].progress_percent,25);
  assert.equal((await call(date,OWNER_TOKEN,{key:"test-block",expected_status_at:null,status:"skipped"})).status,409);assert.equal(status,"done");
  assert.equal((await call("/documents",OTHER_TOKEN)).status,403);
  assert.equal((await call("/documents",OWNER_TOKEN,{name:"test.pdf",base64:Buffer.from("not pdf").toString("base64")})).status,400);
  const pdf=Buffer.from("%PDF-1.4\nfixture only\n%%EOF");
  res=await call("/documents",OWNER_TOKEN,{name:"test.pdf",base64:pdf.toString("base64")});assert.equal(res.status,201);
  const doc=await res.json();res=await call("/documents",OWNER_TOKEN);assert.equal(res.status,200);assert.equal((await res.json()).documents.length,1);
  assert.equal((await call("/documents/"+encodeURIComponent(doc.id),OTHER_TOKEN)).status,403);
  res=await call("/documents/"+encodeURIComponent(doc.id),OWNER_TOKEN);assert.equal(res.status,200);assert.deepEqual(Buffer.from((await res.json()).base64,"base64"),pdf);
 }finally{
  globalThis.fetch=savedFetch;
  for(const k of env){const v=before[k];if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await new Promise<void>(r=>server.close(()=>r()));
 }
});
