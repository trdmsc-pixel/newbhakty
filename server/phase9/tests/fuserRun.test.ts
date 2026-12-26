import assert from "node:assert/strict";
import test from "node:test";
import { approvedFuserPlan, fuserRunJob, MUSE, museInputs, planFuser, submitFuser } from "../fuserRun.js";
const wrap = (o:any) => ({structuredContent:o});
const prompt = { id:"p24", kind:"video", prompt:"Use Image 1 and @image2.", settings:{model:MUSE,duration:"15s",aspect:"21:9",resolution:"720p"}, references:[
  {key:"image2",type:"image" as const,url:"https://example.com/2.png"},
  {key:"image1",type:"image" as const,url:"https://example.com/1.png"},
]};
test("validates ordered image refs and exact supported Muse settings",()=>{
  const p=museInputs(prompt);
  assert.deepEqual(p.refs.map(r=>r.key),["image1","image2"]);
  assert.equal(p.inputs[0].value,"Use @Image1 and @Image2.");
  assert.throws(()=>museInputs({...prompt,settings:{...prompt.settings,resolution:"1080p"}}),/720p only/);
  assert.throws(()=>museInputs({...prompt,references:[{...prompt.references[0],key:"image1",type:"video"}]}),/image references only/);
  assert.throws(()=>museInputs({...prompt,settings:{...prompt.settings,model:"FalSeedance2Node"}}),/not yet validated/);
});
test("quote first, all ordered image nodes wired, explicit exact cap before one paid submission",async()=>{
  const calls:Array<[string,any]> = [];
  const call=async(tool:string,args:any)=>{
    calls.push([tool,args]);
    if(tool==="canvas_edit" && args.newCanvas) return wrap({canvasId:"canvas",createdNodeIds:{muse:"muse-node"},url:"https://fuser.studio/canvas"});
    if(tool==="media_import") return wrap({url:args.url.replace("example.com","assets.fuser.studio")});
    if(tool==="canvas_edit") return wrap({createdNodeIds:{ref1:"r1",ref2:"r2"}});
    if(tool==="run_start" && args.dryRun) return wrap({status:"quoted",quote:{credits:3306.3,nodeIds:["muse-node"],blockers:[],guessedNodeIds:[],unpricedNodeIds:[]}});
    return wrap({status:"started",runId:"run123"});
  };
  const plan=await planFuser(call,"fuser",prompt,async r=>r.url!);
  assert.equal(calls.filter(([t,a])=>t==="run_start"&&!a.dryRun).length,0);
  const wired=calls.find(([t,a])=>t==="canvas_edit"&&a.canvasId)![1];
  assert.deepEqual(wired.diff.setReferences,[{from:["ref1.imageOut","ref2.imageOut"],to:"muse-node.referenceImages"}]);
  assert.deepEqual(wired.diff.nodes.map((n:any)=>n.inputs[0].value),["https://assets.fuser.studio/1.png","https://assets.fuser.studio/2.png"]);
  assert.throws(()=>approvedFuserPlan(prompt,"fuser",plan.token,3000),/expired or/);
  assert.throws(()=>approvedFuserPlan({...prompt,prompt:"changed"},"fuser",plan.token,3306.3),/expired or/);
  const confirmed=approvedFuserPlan(prompt,"fuser",plan.token,3306.3);
  assert.equal(await submitFuser(call,confirmed),"run123");
  assert.equal(calls.at(-1)![1].maxCredits,3306.3);
  assert.equal(calls.at(-1)![1].requireExactNodeIds,true);
  assert.throws(()=>approvedFuserPlan(prompt,"fuser",plan.token,3306.3),/expired or/);
});
test("result polling reports completed video and actual run charge, not balance delta",()=>{
  const job=fuserRunJob(wrap({status:"completed",chargedCredits:3306.3,nodes:[{nodeId:"muse-node",status:"succeeded",outputs:["https://assets.fuser.studio/output.mp4"]}]}),"run123","muse-node");
  assert.equal(job.status,"completed"); assert.equal(job.urls.length,1); assert.equal(job.credits,3306.3);
});
