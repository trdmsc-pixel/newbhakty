import assert from "node:assert/strict";
import test from "node:test";
import { calculatedDraft, makeInvoiceTicket, readInvoiceTicket, MCP_INVOICE_TOOLS } from "../mcpInvoices.js";
import { deliverInvoiceShare, prepareInvoiceShare } from "../mcpInvoiceDelivery.js";

const aid="11111111-1111-4111-8111-111111111111";
const gid="22222222-2222-4222-8222-222222222222";
const stamp="2026-12-06T15:00:00+00:00";
const draft={client_id:aid,issue_date:"2026-12-06",due_date:"2026-12-20",currency:"INR",tax_mode:"CGST_SGST",gst_rate:18,lines:[{name:"Cut",quantity:2,rate:500}],tds_pct:10} as const;
test("the same studio invoice engine calculates GST/TDS; foreign invoices require confirmed FX",()=>{
  const a=calculatedDraft({...draft,lines:[...draft.lines]},aid,{legalName:"Synthetic company"},{displayName:"Synthetic client"});
  assert.equal(a.total,1180);
  assert.equal(a.amount_payable,1080);
  assert.equal(a.doc.cgst,90);
  assert.equal(a.doc.sgst,90);
  assert.throws(()=>calculatedDraft({...draft,lines:[...draft.lines],currency:"USD",tax_mode:"EXPORT_LUT"},aid,{},{}),/exchange rate/);
});
test("signed approval binds action, revision, grant and expiration",()=>{
  const old=process.env.STUDIO_MCP_APPROVAL_KEY;
  process.env.STUDIO_MCP_APPROVAL_KEY="local-synthetic-invoice-test";
  try {
    const expected={id:aid,action:"issue" as const,revision:stamp};
    const input={...expected,clientId:"a".repeat(43),grantId:gid};
    const t=makeInvoiceTicket(input);
    assert.equal(readInvoiceTicket(t,expected)?.grantId,gid);
    assert.equal(readInvoiceTicket(t,{...expected,action:"send"}),null);
    assert.equal(readInvoiceTicket(t,{...expected,revision:"stale"}),null);
    assert.equal(readInvoiceTicket(makeInvoiceTicket(input,Date.now()-5),expected),null);
    assert.equal(readInvoiceTicket(t.slice(0,-1)+(t.endsWith("A")?"B":"A"),expected),null);
  } finally {
    if(old===undefined) delete process.env.STUDIO_MCP_APPROVAL_KEY;
    else process.env.STUDIO_MCP_APPROVAL_KEY=old;
  }
});
test("issue and external delivery require different explicit connector scopes",()=>{
  assert.equal(MCP_INVOICE_TOOLS.find((t)=>t.name==="studio_prepare_invoice_issue")?.scope,"invoices.issue");
  assert.equal(MCP_INVOICE_TOOLS.find((t)=>t.name==="studio_prepare_invoice_send")?.scope,"invoices.send");
  assert.equal(MCP_INVOICE_TOOLS.find((t)=>t.name==="studio_get_invoice")?.annotations.readOnlyHint,true);
});
test("an invoice linked to a different client never yields a send preview",async()=>{
  const data:Record<string,any>={studio_invoices:{id:aid,number:"INV-FIXTURE",client_id:aid,project_id:gid,status:"issued",public_token:"fixture-no-real-token"},studio_invoice_projects:[],studio_projects:[{id:gid,title:"Fixture",client_id:gid}]};
  const db={from(table:string) {
    const chain:any={};
    for(const method of ["select","eq","in","order"]) chain[method]=()=>chain;
    chain.maybeSingle=async()=>({data:data[table],error:null});
    chain.then=(cb:any)=>Promise.resolve({data:data[table],error:null}).then(cb);
    return chain;
  }};
  await assert.rejects(prepareInvoiceShare(db as any,aid,"https://example.invalid"),/different client/);
});
test("stale share fails before any email, activity or portal mutation",async()=>{
  const seen:string[]=[];
  const fake={from(table:string) {
    seen.push(table);
    const q:any={ maybeSingle:async()=>({data:null,error:null}) };
    for (const n of ["update","eq","neq","select"]) q[n]=()=>q;
    return q;
  }};
  await assert.rejects(deliverInvoiceShare(fake as any,{inv:{id:aid,updated_at:stamp},to:["fake@example.invalid"]} as any,"Test owner",true), /changed since preview/);
  assert.deepEqual(seen,["studio_invoices"]);
});
