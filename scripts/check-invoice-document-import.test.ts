import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeInvoice, parseInvoiceDate } from "../src/invoicing/importInvoice";
import { computeTotals } from "../src/invoicing/engine";

const clients=[{id:"alpha",name:"Alpha",organisation:"Alpha Films",contacts:[{email:"accounts@alpha.example"}]},{id:"beta",name:"Beta",organisation:"Beta Films"}];
const projects=[{id:"trailer",client_id:"alpha",code:"ALP-01",title:"Riverbank Trailer"},{id:"spot",client_id:"alpha",code:"ALP-02",title:"Summer Campaign"},{id:"other",client_id:"beta",code:"BET-01",title:"Riverbank Trailer"}];
const invoice=`TAX INVOICE
Invoice No: OLD/2025-0042
Invoice Date: 27 Oct 2025
Due Date: 10 Nov 2025
Currency: INR
Billed To: Alpha Films
accounts@alpha.example
GSTIN: 07ABCDE1234F1Z5
12 Old Road, New Delhi
Project: ALP-01
Description Qty Rate Amount
1. Riverbank Trailer 998391 2 25,000.00 50,000.00
Subtotal: 50,000.00
Discount: 2,000.00
CGST (9%): 4,320.00
SGST (9%): 4,320.00
Grand Total: INR 56,640.00
Notes: First milestone
Payment Terms: 14 days
`;
test("discovers historical fields, client/project and reconciled tax",()=>{
  const x=analyzeInvoice(invoice,clients,projects,{alpha:{gstin:"07ABCDE1234F1Z5"}});
  assert.equal(x.number,"OLD/2025-0042");
  assert.equal(x.issueDate,"2025-10-27"); assert.equal(x.dueDate,"2025-11-10");
  assert.equal(x.currency,"INR"); assert.equal(x.clientId,"alpha"); assert.deepEqual(x.projectIds,["trailer"]);
  assert.equal(x.customer.email,"accounts@alpha.example");
  assert.equal(x.lines[0].sacCode,"998391");
  assert.equal(x.lines[0].quantity,2);
  assert.equal(x.terms,"14 days");
  assert.equal(x.gstRate,18);
  assert.equal(computeTotals({ ...x, discountType: x.discountType || undefined }).total,x.printedTotal);
});
test("ambiguous dates, ambiguous currency, and issuer-only matches are not guessed",()=>{
  assert.equal(parseInvoiceDate("11/12/2025"),"");
  assert.equal(parseInvoiceDate("30 February 2025"),"");
  assert.equal(parseInvoiceDate("12/31/2025"),"2025-12-31");
  const x=analyzeInvoice("Alpha Films\nInvoice #: XX-01\nInvoice Date: 12/11/2025\nTotal $800",clients,projects);
  assert.equal(x.clientId,"");assert.equal(x.currency,"");assert.equal(x.issueDate,"");
  assert.deepEqual(x.lines,[]);
});
test("uses only the billing client projects and refuses tied client identity",()=>{
  const x=analyzeInvoice(invoice,[...clients,{id:"other",name:"Other",organisation:"Alpha Films",contacts:[{email:"accounts@alpha.example"}]}],projects);
  assert.equal(x.clientId,""); assert.deepEqual(x.projectIds,[]);
});
test("does not claim payments or guess discounts from failed rows",()=>{
  const x=analyzeInvoice(invoice.replace("50,000.00\nSubtotal","40,000.00\nSubtotal")+"\nAmount paid INR 5000",clients,projects);
  assert.equal(x.lines.length,0); assert.ok(x.warnings.some(w=>w.includes("does not record payments")));
});
test("does not convert other document types into issued invoices",()=>{
  assert.throws(()=>analyzeInvoice("PRO FORMA INVOICE\nInvoice No: PR-002",clients,projects),/not an issued invoice/);
});
