import {PrivateAmount} from "../privacy";
import React,{useCallback,useEffect,useState} from "react";
import {supabase} from "../../lib/supabase";
import {askConfirm} from "../../components/ConfirmDialog";
type Transfer={id:string;invoice_id:string;amount:number;reference:string;paid_on:string};
export function TransferQueue({invoices,refresh}:{invoices:{id:string;number?:string;currency?:string}[];refresh:()=>void}){
 const [rows,setRows]=useState<Transfer[]>([]),[msg,setMsg]=useState(""),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{const result=await supabase?.from("studio_transfer_reports").select("id,invoice_id,amount,reference,paid_on").is("confirmed_at",null).order("created_at");if(result?.error)setMsg("Transfer reports could not be loaded.");else setRows(result?.data||[]);},[]);
 useEffect(()=>{load();window.addEventListener("focus",load);return()=>window.removeEventListener("focus",load)},[load]);
 if(!rows.length && !msg)return null;
 return <section className="sos-card p-4 space-y-3"><h2>Transfers awaiting bank confirmation</h2>{rows.map(r=>{const i=invoices.find(x=>x.id===r.invoice_id);return <div key={r.id} className="flex flex-wrap gap-3 items-center"><span>{i?.number || r.invoice_id} · <PrivateAmount text={[(i?.currency || ""),r.amount].join(" ").trim()}/> · {r.paid_on} · {r.reference}</span><button className="sos-jelly sos-jelly-ghost px-3 min-h-10" disabled={busy} onClick={async()=>{if(!await askConfirm("Confirm you matched this transfer to a bank receipt?"))return;setBusy(true);const result=await supabase?.rpc("studio_confirm_transfer",{p_report:r.id});setBusy(false);if(result?.error)setMsg(result.error.message);else{setMsg("");await load();refresh();}}}>Confirm receipt</button></div>})}{msg && <p role="status">{msg}</p>}</section>;
}
