import test from "node:test";
import assert from "node:assert/strict";
import { copyRules,withinCopyLimit,redactAdminPrompt } from "../adminCopy.js";
import { selectAdminProposals } from "../adminCopilot.js";
import { prepare } from "../../../src/admin/copilot/adminActions";
import { prepareRecord,recordContext } from "../../../src/admin/copilot/adminRecords";

test("copy rules are tailored to headline, CTA, SEO, alt, film and real testimonial",()=>{
  assert.equal(copyRules("Hero headline",undefined,undefined).intent,"headline");
  assert.equal(copyRules("Book a call button",undefined,99).cap,38);
  assert.equal(copyRules("SEO title",undefined,undefined).cap,60);
  assert.equal(copyRules("Meta description",undefined,undefined).cap,155);
  assert.equal(copyRules("Image alt",undefined,undefined).intent,"alt");
  assert.equal(copyRules("Film logline",undefined,undefined).intent,"film_logline");
  assert.match(copyRules("Endorsement quote",undefined,undefined).guide,/only the supplied real quotation/);
  assert.equal(withinCopyLimit("one two enormous",8),"one two");
  assert.doesNotMatch(redactAdminPrompt("token: testing-only-123 example@example.com"),/testing-only|example@/);
});
test("draft settings, and ambiguous records or separate publish",()=>{
  const fields=[{key:"hp_hero_line1",label:"Hero headline",type:"text",value:"Before",truncated:false}];
  const records={works:[],logos:[],navigation:[],testimonials:[],portfolioTabs:[],pricing:[],inquiries:[]};
  const change={tool:"set_settings",args:{changes:[{key:"hp_hero_line1",value:"FILMS THAT HOLD ATTENTION"}]}};
  const publish={tool:"publish",args:{}};
  assert.deepEqual(selectAdminProposals([publish],{fields,records},"publish"),[publish]);
  assert.deepEqual(selectAdminProposals([publish],{fields,records},"think about publishing"),[]);
  assert.deepEqual(selectAdminProposals([change,publish],{fields,records},"publish"),[change]);
  const p=prepare([change],{settings:{hp_hero_line1:"Before"},works:[],logos:[]});
  assert.equal(p.actions[0].tool,"set_settings");
  assert.ok(p.actions[0].lines[0].includes("FILMS"));
});
test("record edits match exact eligible IDs and include scope-specific feedback",()=>{
  const records={works:[{id:"w1",title:"Fixture",description:"Old"},{id:"w2",title:"Closed",confidential:true}],navigation:[{id:"n1",label:"Contact",target_url:"/contact"}]};
  assert.equal(prepareRecord(records,{group:"works",id:"w1",patch:{description:"New"}})?.previous.description,"Old");
  assert.equal(prepareRecord(records,{group:"works",id:"w2",patch:{published:true}}),null);
  assert.equal(prepareRecord(records,{group:"works",id:"w1",patch:{confidential:false}}),null);
  assert.equal(prepareRecord(records,{group:"navigation",id:"n1",patch:{target_url:"/brand-films"}})?.edit.patch.target_url,"/brand-films");
  assert.equal((recordContext(records) as any).works.length,1);
});
