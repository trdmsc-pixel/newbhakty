import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { registerOwnerPlannerRoutes } from "../ownerPlanner.js";

test("planner owner gate, narrow bridge, progress CAS and private PDF routes (mocked upstream)",async()=>{
 const OWNER="11111111-1111-4111-8111-111111111111",OTHER="22222222-2222-4222-8222-222222222222";
 const key="fake-local-test-bridge-secret-not-production";
 const savedFetch=globalThis.fetch;
 const env=["STUDIO_PLANNER_OWNER_USER_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","STUDIO_PLANNER_BRIDGE_SECRET","LIFE_HUB_PLANNER_URL"] as const;
 const before=Object.fromEntries(env.map(k=>[k,process.env[k]]));
 process.env.STUDIO_PLANNER_OWNER_USER_ID=OWNER;
 process.env.SUPABASE_URL="https://studio-fixture.supabase.co";
 process.env.SUPABASE_SERVICE_ROLE_KEY="fake-service-role-for-local-test";
 process.env.STUDIO_PLANNER_BRIDGE_SECRET=key;
 process.env.LIFE_HUB_PLANNER_URL="https://hub-fixture.supabase.co/functions/v1/hub/studio-plan";
 let status="planned",revision:number|null=null,progress:number|null=null,bridgeCalls=0,memberActive=true;
 let files=new Map<string,Buffer>();
 const json=(v:any,code=200)=>new Response(JSON.stringify(v),{status:code,headers:{"Content-Type":"application/json"}});
 const block=()=>({day:"2027-01-01",start:600,end:660,title:"Synthetic work",kind:"work",key:"test-block",active:false,status,status_at:revision,progress_percent:progress,schedule_state:"elapsed",overdue_unconfirmed:status!=="done",health:"should not escape"});
 const plan=()=>({schema_version:1,today:"2027-01-01",dates:[{day:"2027-01-01",own:true,blocks:[block()]}],current:null,upcoming:null,actual_kind:null,health:{private:true},money:{private:true}});
 globalThis.fetch=async(input,init)=>{
  const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  if(u.hostname==="127.0.0.1")return savedFetch(input,init);
  const h=new Headers(init?.headers||(input instanceof Request?input.headers:undefined));
  const method=init?.method||(input instanceof Request?input.method:"GET");
  if(u.hostname==="studio-fixture.supabase.co"){
   if(u.pathname==="/auth/v1/user"){
    const a=h.get("authorization");
    if(a==="Bearer owner-jwt"||a==="Bearer other-jwt")return json({id:a==="Bearer owner-jwt"?OWNER:OTHER,email:a==="Bearer owner-jwt"?"owner@example.invalid":"other@example.invalid",aud:"authenticated",role:"authenticated"});
    return json({message:"Rejected"},401);
   }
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
   bridgeCalls++;assert.equal(h.get("authorization"),"Bearer "+key);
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
 const app=express();app.use(express.json());registerOwnerPlannerRoutes(app);
 const server=app.listen(0,"127.0.0.1"); await new Promise<void>(resolve=>server.once("listening",resolve));
 const address=server.address() as {port:number};
 const root="http://127.0.0.1:"+address.port+"/api/studio-os/planner";
 const date="?from=2027-01-01&to=2027-01-07";
 const call=(suffix="",token?:string,body?:unknown)=>savedFetch(root+suffix,{method:body===undefined?"GET":"POST",headers:{...(token?{authorization:"Bearer "+token}:{}),...(body!==undefined?{"content-type":"application/json"}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 try{
  assert.equal((await call(date)).status,401);
  assert.equal((await call(date,"other-jwt")).status,403);
  assert.equal(bridgeCalls,0);
  memberActive=false;assert.equal((await call(date,"owner-jwt")).status,403);memberActive=true;
  assert.equal((await call("?from=2027-01-01&to=2027-01-08","owner-jwt")).status,400);
  let res=await call(date,"owner-jwt");assert.equal(res.status,200);assert.match(res.headers.get("cache-control")||"",/no-store/);
  let dto=await res.json();assert.equal(dto.health,undefined);assert.equal(dto.money,undefined);assert.equal(dto.dates[0].blocks[0].health,undefined);assert.equal(dto.dates[0].blocks[0].status,"planned");assert.equal(dto.dates[0].blocks[0].progress_percent,null);
  assert.equal((await call(date,"owner-jwt",{key:"test-block",expected_status_at:null,progress_percent:101})).status,400);
  res=await call(date,"owner-jwt",{key:"test-block",expected_status_at:null,status:"active",progress_percent:25});assert.equal(res.status,200);dto=await res.json();assert.equal(dto.dates[0].blocks[0].progress_percent,25);
  assert.equal((await call(date,"owner-jwt",{key:"test-block",expected_status_at:null,status:"done"})).status,409);assert.equal(status,"active");
  assert.equal((await call("/documents","other-jwt")).status,403);
  assert.equal((await call("/documents","owner-jwt",{name:"test.pdf",base64:Buffer.from("not pdf").toString("base64")})).status,400);
  const pdf=Buffer.from("%PDF-1.4\nfixture only\n%%EOF");
  res=await call("/documents","owner-jwt",{name:"test.pdf",base64:pdf.toString("base64")});assert.equal(res.status,201);
  const doc=await res.json();res=await call("/documents","owner-jwt");assert.equal(res.status,200);assert.equal((await res.json()).documents.length,1);
  assert.equal((await call("/documents/"+encodeURIComponent(doc.id),"other-jwt")).status,403);
  res=await call("/documents/"+encodeURIComponent(doc.id),"owner-jwt");assert.equal(res.status,200);assert.deepEqual(Buffer.from((await res.json()).base64,"base64"),pdf);
 }finally{
  globalThis.fetch=savedFetch;
  for(const k of env){const v=before[k];if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await new Promise<void>(r=>server.close(()=>r()));
 }
});
