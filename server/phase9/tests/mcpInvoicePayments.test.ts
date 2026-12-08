import assert from "node:assert/strict";
import test from "node:test";
import { scopedMcpTools } from "../claudeMcp.js";
import { callMcpInvoices } from "../mcpInvoices.js";

const name = "studio_record_invoice_payment";
const id = "31000000-0000-4000-8000-000000000001";
const grantId = "31000000-0000-4000-8000-000000000002";
const args = { id, expected_updated_at: "2026-12-07T06:00:00Z", request_id: id, currency: "INR", amount: 50000, paid_on: "2026-12-07" };
test("payment writes are not added to old OAuth scopes", () => {
  assert.equal(scopedMcpTools(["finance.write","invoices.write"]).some(t => t.name === name), false);
  assert.equal(scopedMcpTools(["invoices.payments.write"]).find(t => t.name === name)?.securitySchemes[0].scopes[0], "invoices.payments.write");
});
test("requires a server-bound grant and defaults payment calls to preview", async () => {
  const sb = {rpc: async (n:string,p:Record<string,unknown>) => {
    assert.equal(n,"studio_mcp_record_payment");
    assert.equal(p.p_grant,grantId);
    assert.equal(p.p_preview,true);
    assert.equal(p.p_amount,50000);
    return {data:{preview:true},error:null};
  }} as any;
  await assert.rejects(callMcpInvoices(sb,name,args),/OAuth payment permission/);
  await assert.rejects(callMcpInvoices(sb,name,{...args,paid_on:"2026-02-30"},{clientId:"fixture",grantId}),/paid_on/);
  assert.deepEqual(await callMcpInvoices(sb,name,args,{clientId:"fixture",grantId}),{preview:true});
});
