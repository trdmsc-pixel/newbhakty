import React, {useState} from "react";
import {supabase} from "./portalSupabase";

export function TransferReport({id,currency}:{id:string;currency:string}) {
  const [open,setOpen]=useState(false), [message,setMessage]=useState(""), [busy,setBusy]=useState(false);
  return <div>{open ? <form className="handoff-form" onSubmit={async e=>{
    e.preventDefault(); if(!supabase || busy) return;
    const form=new FormData(e.currentTarget); setBusy(true);
    const {error}=await supabase.rpc("portal_report_transfer",{p_invoice:id,p_amount:Number(form.get("amount")),p_date:form.get("paidOn"),p_reference:form.get("reference")});
    setBusy(false);setMessage(error ? error.code==="23505"?"This reference was already reported.":error.message : "Sent to studio finance for confirmation."); if(!error)setOpen(false);
  }}>
    <label>Amount ({currency})<input name="amount" required type="number" min="0.01" step="0.01"/></label>
    <label>Transfer date<input required type="date" name="paidOn"/></label>
    <label>Bank reference<input required maxLength={150} name="reference"/></label>
    <button disabled={busy}>Submit transfer</button><button type="button" onClick={()=>setOpen(false)}>Cancel</button>
  </form>:<button className="sos-jelly sos-jelly-ghost px-3 min-h-10" onClick={()=>setOpen(true)}>I’ve sent payment</button>}
  {message && <p role="status">{message}</p>}</div>;
}
