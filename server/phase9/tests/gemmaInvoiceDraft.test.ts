import test from "node:test";
import assert from "node:assert/strict";
import {asksForStudioInvoiceDraft,matchStudioInvoiceClient,proposeOnlyRequestedDraft,studioInvoiceAmounts} from "../../phase3/studioGemmaInvoiceDraft.js";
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
test("accepts a verified price supplied in a follow-up, never a guessed amount or issue/send",()=>{
 const amounts=studioInvoiceAmounts("Draft an invoice for The Chanting Studio. Invoice details: Video editing, ₹15,000.");
 assert.deepEqual([...amounts],[15000]);
 const action=(amount:number,name="The Chanting Studio")=>({tool:"create_invoice",args:{client_name:name,lines:[{name:"Video editing",amount}]}});
 const ok=action(15000);
 assert.deepEqual(proposeOnlyRequestedDraft([action(15500),action(15000,"Wrong client"),{tool:"invoice_review",args:{action:"send"}},ok],amounts,"The Chanting Studio"),[ok]);
 assert.deepEqual(proposeOnlyRequestedDraft([action(0)],new Set(),"The Chanting Studio"),[]);
 assert.deepEqual([...studioInvoiceAmounts("2.5k USD for editing")],[2500]);
});
