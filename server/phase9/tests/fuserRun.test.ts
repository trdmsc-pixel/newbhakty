import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { approvedFuserPlan, fuserRunJob, MUSE, planFuser, submitFuser } from "../fuserRun.js";
import { fuserGraphInputs } from "../fuserInputs.js";
import { fuserMediaKind, fuserOutputSupported, type FuserSchema } from "../../../src/studio-os/prompts/fuserSchema.js";
const all=JSON.parse(readFileSync(new URL("./fixtures/fuser-catalog.json",import.meta.url),"utf8")) as FuserSchema[];
const schema=(id:string)=>all.find(s=>s.type===id)!;
const wrap=(o:any)=>({structuredContent:o});
const img=(key:string,socket?:string)=>({key,type:"image" as const,url:"https://example.com/"+key+".png",fuser_socket:socket});
const vid=(key:string,socket?:string)=>({key,type:"video" as const,url:"https://example.com/"+key+".mp4",fuser_socket:socket});
const aud=(key:string,socket?:string)=>({key,type:"audio" as const,url:"https://example.com/"+key+".wav",fuser_socket:socket});
const muse={id:"p24",kind:"video",prompt:"Use Image 1 and @image2.",settings:{model:MUSE,duration:"15s",aspect:"21:9",resolution:"720p"},references:[img("image1"),img("image2")]};
test("Muse exact model settings, input ordering, no silent reorder or overflow",()=>{
  const p=fuserGraphInputs(schema(MUSE),muse);
  assert.deepEqual(p.assigned.map(a=>a.ref.key),["image1","image2"]);
  assert.equal(p.inputs.find(i=>i.id==="prompt")?.value,"Use @Image1 and @Image2.");
  assert.deepEqual(p.buckets.get("referenceImages")?.map(a=>a.ref.key),["image1","image2"]);
  assert.throws(()=>fuserGraphInputs(schema(MUSE),{...muse,references:[...muse.references].reverse()}),/ordered/);
  assert.throws(()=>fuserGraphInputs(schema(MUSE),{...muse,settings:{...muse.settings,resolution:"1080p"}}),/720p only/);
  assert.throws(()=>fuserGraphInputs(schema(MUSE),{...muse,references:Array.from({length:21},(_,i)=>img("image"+(i+1)))}),/capacity/);
});
test("Image generator arrays, edit masks, mixed start/end/refs and special source roles",()=>{
  const run=(id:string,kind:string,references:any[],extra:any={})=>fuserGraphInputs(schema(id),{id,kind,prompt:"Test",settings:{model:id,...extra},references});
  assert.deepEqual(run("FalGeminiImageNode","image",[img("image1"),img("image2")]).assigned.map(a=>a.socket.id),["image","image"]);
  assert.deepEqual(run("OpenAIGPTImageNode","image",[img("image1","image"),img("image2","mask")]).assigned.map(a=>a.socket.id),["image","mask"]);
  assert.deepEqual(run("FalHappyWanVideoNode","video",[img("image1","image"),vid("video1","referenceVideos"),img("image2","referenceImages"),aud("audio1","referenceAudio")]).assigned.map(a=>a.socket.id),["image","referenceVideos","referenceImages","referenceAudio"]);
  assert.throws(()=>run("FalFASHNTryonNode","image",[img("image1","image")]),/garment_image/);
  assert.deepEqual(run("FalFASHNTryonNode","image",[img("image1","image"),img("image2","garment_image")]).assigned.map(a=>a.socket.id),["image","garment_image"]);
  assert.throws(()=>run("GeminiOmniNode","video",[img("image1"),vid("video1")]),/cannot combine/);
  assert.throws(()=>run("FalKling30VideoNode","video",[{...img("image1"),role:"end_image"}]),/requires a first frame/);
  assert.throws(()=>run("FalGrokImagineVideoNode","video",[img("image1"),img("image2")],{duration:"15s"}),/10s maximum/);
});
function mockGraph(id:string,credit=3306.3) {
  const calls:Array<[string,any]>=[], actualEdges:any[]=[];
  const call=async(tool:string,args:any)=>{
    calls.push([tool,args]);
    if(tool==="catalog_search")return wrap({nodeTypes:[schema(id)]});
    // Fuser's own limit: a longer name refuses the whole edit
    for(const n of args.diff?.nodes||[]) if(n.label.length>60) throw new Error("label: Too big: expected string to have <=60 characters");
    if(tool==="canvas_edit"&&args.newCanvas)return wrap({canvasId:"canvas",createdNodeIds:{target:"target-node"},revision:1,url:"https://fuser.studio/canvas"});
    if(tool==="media_import")return wrap({url:args.url.replace("example.com","assets.fuser.studio")});
    if(tool==="canvas_edit") {
      const ids=Object.fromEntries((args.diff.nodes||[]).map((n:any)=>[n.ref,"id-"+n.ref]));
      const edge=(from:string,to:string)=>({from:from.replace(/^ref\d+/,m=>"id-"+m),to});
      for(const e of args.diff.edges||[])actualEdges.push(edge(e.from,e.to));
      for(const e of args.diff.setReferences||[])actualEdges.push(...e.from.map((f:string)=>edge(f,e.to)));
      return wrap({createdNodeIds:ids,revision:3});
    }
    if(tool==="canvas_get")return wrap({edges:actualEdges,revision:3});
    if(tool==="run_start"&&args.dryRun)return wrap({status:"quoted",quote:{credits:credit,nodeIds:["target-node"],blockers:[],guessedNodeIds:[],unpricedNodeIds:[]}});
    return wrap({status:"started",runId:"run123"});
  };
  return {call,calls,actualEdges};
}
test("a long reference name and a long model purpose still get a quote",async()=>{
  const {call}=mockGraph(MUSE);
  const long={...muse,references:muse.references.map(r=>({...r,label:"A long continuity sheet name with the wardrobe, the place and the shot number in it"}))};
  assert.equal((await planFuser(call,"fuser",long,async r=>r.url!)).credits,3306.3);
});
test("native graph is quoted before approval and never silently renumbers a reference",async()=>{
  const {call,calls,actualEdges}=mockGraph(MUSE);
  const plan=await planFuser(call,"fuser",muse,async r=>r.url!);
  assert.equal(calls.filter(([t,a])=>t==="run_start"&&!a.dryRun).length,0);
  const created=calls.find(([t,a])=>t==="canvas_edit"&&a.diff.nodes&&a.canvasId)![1];
  const wired=calls.find(([t,a])=>t==="canvas_edit"&&a.diff.setReferences)![1];
  assert.deepEqual(wired.diff.setReferences,[{from:["id-ref1.imageOut","id-ref2.imageOut"],to:"target-node.referenceImages"}]);
  assert.deepEqual(created.diff.nodes.map((n:any)=>n.inputs[0].value),["https://assets.fuser.studio/image1.png","https://assets.fuser.studio/image2.png"]);
  assert.equal(actualEdges.length,2);
  assert.throws(()=>approvedFuserPlan(muse,"fuser",plan.token,3000),/expired or/);
  assert.throws(()=>approvedFuserPlan({...muse,prompt:"changed"},"fuser",plan.token,3306.3),/expired or/);
  const confirmed=approvedFuserPlan(muse,"fuser",plan.token,3306.3);
  assert.equal(await submitFuser(call,confirmed),"run123");
  assert.equal(calls.at(-1)![1].maxCredits,3306.3);
  assert.equal(calls.at(-1)![1].requireExactNodeIds,true);
  assert.throws(()=>approvedFuserPlan(muse,"fuser",plan.token,3306.3),/expired or/);
});
test("mixed image/audio/video nodes visible, exact single and array connections verified",async()=>{
  const id="FalHappyWanVideoNode", {call,calls,actualEdges}=mockGraph(id,111.5);
  const p={id:"mixed",kind:"video",prompt:"Test",settings:{model:id,duration:"10s",aspect:"21:9",resolution:"720p"},references:[img("image1","image"),vid("video1","referenceVideos"),img("image2","referenceImages"),aud("audio1","referenceAudio"),vid("video2","referenceVideos")]};
  await planFuser(call,"fuser",p,async r=>r.url!);
  const created=calls.find(([t,a])=>t==="canvas_edit"&&a.diff.nodes&&a.canvasId)![1];
  const wired=calls.find(([t,a])=>t==="canvas_edit"&&a.diff.setReferences)![1];
  assert.deepEqual(created.diff.nodes.map((n:any)=>n.type),["ImageNode","VideoNode","ImageNode","AudioNode","VideoNode"]);
  assert.deepEqual(wired.diff.edges,[{from:"id-ref1.imageOut",to:"target-node.image"}]);
  assert.deepEqual(wired.diff.setReferences.find((e:any)=>e.to.endsWith(".referenceVideos")).from,["id-ref2.videoOut","id-ref5.videoOut"]);
  assert.equal(actualEdges.length,5);
  assert.equal(calls.filter(([t,a])=>t==="run_start"&&!a.dryRun).length,0);
});
test("graph verification rejects provider-swapped connections before quote",async()=>{
  const {call,calls}=mockGraph(MUSE);
  await assert.rejects(planFuser(async(t,a)=>t==="canvas_get"?wrap({edges:[{from:"id-ref2.imageOut",to:"target-node.referenceImages"},{from:"id-ref1.imageOut",to:"target-node.referenceImages"}]}):call(t,a),"fuser",muse,async r=>r.url!),/changed the order/);
  assert.equal(calls.filter(([t])=>t==="run_start").length,0);
});
test("every true image/video node in the live fixture can plan a valid default graph with explicit required sources",()=>{
  const blocked:string[]=[];
  for(const s of all.filter(fuserOutputSupported)) {
    const ref:any[]=[], count:Record<string,number>={image:0,video:0,audio:0};
    const add=(i:any)=>{const k=fuserMediaKind(i)!;ref.push({key:k+(++count[k]),type:k,url:"https://example.com/"+k, fuser_socket:i.id});};
    for(const i of s.inputs)if(i.required&&fuserMediaKind(i))add(i);
    if(s.type==="RunwayActTwoNode")add(s.inputs.find(i=>i.id==="characterImage"));
    if(s.type==="FalMinimaxH3ReframeNode")add(s.inputs.find(i=>i.id==="video"));
    try { const result=fuserGraphInputs(s,{id:s.type,kind:s.category,prompt:s.inputs.some(i=>/^(prompt|text_prompt|scene_description|detection_prompt)$/.test(i.id))?"Generic scene":"",settings:{model:s.type},references:ref});
      assert.equal(result.assigned.length,ref.length);
      for(const a of result.assigned)assert.ok(s.inputs.some(i=>i.id===a.socket.id));
    } catch(e:any){blocked.push(s.type+": "+e.message);}
  }
  assert.deepEqual(blocked,[]);
});
test("result polling reports completed output and actual run charge",()=>{
  const job=fuserRunJob(wrap({status:"completed",chargedCredits:3306.3,nodes:[{nodeId:"target-node",status:"succeeded",outputs:["https://assets.fuser.studio/output.mp4"]}]}),"run123","target-node");
  assert.equal(job.status,"completed");assert.equal(job.urls.length,1);assert.equal(job.credits,3306.3);
});
