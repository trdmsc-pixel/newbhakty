import test from "node:test";
import assert from "node:assert/strict";
import {asksForStudioInvoiceDraft,matchStudioInvoiceClient,proposeOnlyRequestedDraft,studioInvoiceAmounts,studioInvoiceTerms} from "../../phase3/studioGemmaInvoiceDraft.js";
test("recognizes the reported Hinglish invoice request, but no amount or permission to send",()=>{
 const q="Ek draft invoice create karo for The Chanting Studio client";
 assert.equal(asksForStudioInvoiceDraft(q),true);
 assert.equal(asksForStudioInvoiceDraft("draft and send an invoice"),false);
 assert.equal(asksForStudioInvoiceDraft("How do I create a draft invoice?"),false);
 assert.equal(studioInvoiceAmounts(q).size,0);
 const good={name:"Internal (The Chanting Studio)",organisation:"The Chanting Studio"};
 assert.equal(matchStudioInvoiceClient(q,[{name:"A client"},good]),good);
 assert.equal(matchStudioInvoiceClient(q,[good,{name:"The Chanting Studio"}]),undefined);
});

const proposal=(amount:number,currency?:string,quantity?:number,client_name="Fixture Client")=>
  ({tool:"create_invoice",args:{client_name,currency,lines:[{name:"Video editing",amount,quantity}]}});
test("normalizes exact user terms for both USD and INR, with no default fallback",()=>{
 for(const [text,currency,amount,quantity] of [
   ["Video editing, USD 2.5k, qty 2.", "USD",2500,2],
   ["Video editing, ₹15,000, quantity 1", "INR",15000,1],
   ["Video editing, CAD 500, qty 1","CAD",500,1],
 ] as const){
   const verified=proposeOnlyRequestedDraft([proposal(amount)],studioInvoiceTerms(text),"Fixture Client");
   assert.equal(verified.length,1);
   assert.equal(verified[0].args.currency,currency);
   assert.equal(verified[0].args.lines[0].amount,amount);
   assert.equal(verified[0].args.lines[0].quantity,quantity);
 }
});
test("does not guess missing terms or accept conflicting model terms",()=>{
 const terms=studioInvoiceTerms("Video editing at USD 500, qty 2");
 const bad=[proposal(500,"INR",2),proposal(500,"USD",5),proposal(1500,"USD",2),proposal(500,"USD",2,"Other Client"),{tool:"invoice_review",args:{action:"send"}}];
 assert.deepEqual(proposeOnlyRequestedDraft(bad,terms,"Fixture Client"),[]);
 for(const input of ["rate 500, qty 2","USD 500","USD 500 or INR 500, qty 2","USD 500, total, qty 2","USD 500, qty 1, qty 2","USD 500, qty 0"]){
   assert.deepEqual(studioInvoiceTerms(input),[],input);
 }
});
test("preserves two individually identified lines and does not accept collapsed totals",()=>{
 const terms=studioInvoiceTerms("Editing, USD 500, qty 2; Color, USD 300, qty 1");
 assert.equal(terms.length,2);
 assert.deepEqual(proposeOnlyRequestedDraft([proposal(500)],terms),[]);
 const action={tool:"create_invoice",args:{lines:[{name:"Editing",amount:500},{name:"Color",amount:300}]}};
 const [verified]=proposeOnlyRequestedDraft([action],terms);
 assert.deepEqual(verified.args.lines.map((line:{quantity:number})=>line.quantity),[2,1]);
});
