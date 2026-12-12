import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { previewGemmaActions } from "../../phase7/copilot.js";

const waitId="9bcad246-95bf-45b0-b33b-e86d4c70b842";
const records=[
  {source:"studio_projects",records:[{code:"TEST",status:"active"}]},
  {source:"studio_tasks",records:[{key:"TASK-17",status:"todo"}]},
  {source:"studio_feedback_feed",records:[{feedback_id:"review_comment:"+waitId,state:"new"}]},
];
test("Gemma validates records and describes changes without touching database",async()=>{
  const sb=new Proxy({}, {get(){throw new Error("unexpected database access");}}) as SupabaseClient;
  const actions=await previewGemmaActions(sb,[
    {tool:"create_or_update_project",args:{project_code:"TEST",status:"on_hold"}},
    {tool:"update_tasks",args:{updates:[{task_key:"TASK-17",status:"done"}]}},
    {tool:"update_feedback",args:{feedback_id:"review_comment:"+waitId,status:"reviewing"}},
    {tool:"update_settings",args:{work_hours_per_day:80}},
  ],records);
  assert.deepEqual(actions.map(a=>a.tool),["create_or_update_project","update_tasks","update_feedback"]);
  assert.ok(actions.every(a=>a.id&&a.title&&a.lines.length));
  assert.equal((await previewGemmaActions(sb,[{tool:"update_tasks",args:{updates:[{task_key:"NO-SUCH-TASK",status:"done"}]}},{tool:"invoice_review",args:{invoice_id:waitId,action:"send"}}],records)).length,0);
});
test("invoice send previews exact recipient, subject and body without write or delivery; issue is separate",async()=>{
  const old=process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only-signing-key";
  try {
    const revision="2030-01-01T00:00:00.000Z";
    const data:Record<string,any>={
      studio_invoices:{id:waitId,status:"issued",client_id:waitId,number:"INV-FIXTURE",updated_at:revision,public_token:"fixture-public",total:900,currency:"INR",doc:{customerSnapshot:{displayName:"Sample",email:"sample@example.invalid"}}},
      studio_invoice_projects:[],studio_client_contacts:[{email:"portal@example.invalid"}],
    };
    const db={from(table:string){
      assert.ok(Object.hasOwn(data,table), "unexpected read: "+table);
      const chain:any={};
      for(const method of ["select","eq","is","order"])chain[method]=()=>chain;
      chain.maybeSingle=async()=>({data:data[table],error:null});
      chain.then=(then:any)=>Promise.resolve({data:data[table],error:null}).then(then);
      return chain;
    }} as unknown as SupabaseClient;
    const actions=await previewGemmaActions(db,[{tool:"invoice_review",args:{invoice_id:waitId,action:"send"}},
      {tool:"invoice_review",args:{invoice_id:waitId,action:"issue"}}],[{source:"studio_invoices",records:[{id:waitId}]}]);
    assert.equal(actions.length,1);
    assert.match(actions[0].lines.join("\n"),/To: portal@example.invalid, sample@example.invalid/);
    assert.match(actions[0].lines.join("\n"),/Subject: Invoice INV-FIXTURE from The Chanting Studio/);
    assert.match(actions[0].lines.join("\n"),/Email draft:\nHi Sample,/);
    assert.match((actions[0].args as {approval:string}).approval,/^\d+\.[A-Za-z0-9_-]{43}$/);
  } finally {
    if(old===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=old;
  }
});
