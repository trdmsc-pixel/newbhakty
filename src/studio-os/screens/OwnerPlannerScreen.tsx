import React,{useEffect,useState,useCallback,useRef} from "react";
import {CalendarRange,FileText,RefreshCw,Upload,Download,ChevronLeft,ChevronRight} from "lucide-react";
import {studioApi} from "../api";

type Status="planned"|"active"|"delayed"|"blocked"|"done"|"skipped";
type Slot={day:string;start:number;end:number;title:string;kind:string};
type Block=Slot&{key:string;active:boolean;status:Status;status_at:number|null;schedule_state:"upcoming"|"current"|"elapsed"|null;overdue_unconfirmed:boolean};
type Plan={schema_version:1;today:string;from:string;to:string;current:Slot|null;upcoming:Slot|null;actual_kind:string|null;dates:{day:string;own:boolean;blocks:Block[]}[]};
type Doc={id:string;name:string;created_at:string|null;size:number|null};
const base="/api/studio-os/planner";
const label:Record<Status,string>={planned:"Planned",active:"Reported active",delayed:"Delayed",blocked:"Blocked",done:"Done",skipped:"Skipped"};
const localDay=()=> {
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const p=(k:string)=>parts.find(v=>v.type===k)?.value||"";
 return p("year")+"-"+p("month")+"-"+p("day");
};
const shift=(d:string,n:number)=>{const x=new Date(d+"T00:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
const niceDay=(d:string)=>new Intl.DateTimeFormat("en-IN",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(d+"T00:00:00Z"));
const clock=(m:number)=>m===1440?"12:00 AM":`${Math.floor(m/60)%12||12}:${String(m%60).padStart(2,"0")} ${m>=720?"PM":"AM"}`;
const timeOf=(slot:Slot)=>`${clock(slot.start)} - ${clock(slot.end)}${slot.end<slot.start||slot.end===1440?" (+1 day)":""}`;
function toBase64(data:ArrayBuffer) {
 const bytes=new Uint8Array(data); let s="";
 for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return btoa(s);
}

function StatusForm({block,onSave,disabled}:{block:Block;onSave:(block:Block,status:Status)=>Promise<void>;disabled:boolean}){
 const [draft,setDraft]=useState<{status:Status;original:Status;revision:number|null}|null>(null);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const status=draft?.status??block.status;
 const conflicted=!!draft&&status!==block.status&&(draft.revision!==block.status_at||draft.original!==block.status);
 const changed=!!draft&&status!==block.status;
 useEffect(()=>{if(draft&&draft.status===block.status)setDraft(null);},[draft,block.status]);
 return <form className="flex flex-wrap items-end gap-2 mt-3" onSubmit={async e=>{e.preventDefault();if(!changed||conflicted||saving||disabled)return;setSaving(true);setError("");try{await onSave(block,status);setDraft(null);}catch(err){setError(err instanceof Error?err.message:"Update failed.");}finally{setSaving(false);}}}>
  <label className="text-xs flex flex-col gap-1">Status<select value={status} disabled={saving||disabled} onChange={e=>{const next=e.target.value as Status;setError("");setDraft(next===block.status?null:{status:next,original:block.status,revision:block.status_at});}} className="border rounded-md px-2 py-1 bg-transparent">{Object.entries(label).map(([key,v])=><option key={key} value={key}>{v}</option>)}</select></label>
  <button disabled={!changed||conflicted||saving||disabled} className="border rounded-md px-3 py-1 text-xs disabled:opacity-40" type="submit">{saving?"Saving…":"Save status"}</button>
  {conflicted&&<p role="alert" className="basis-full text-xs text-amber-600">Status changed in Life Hub or another device. Latest: {label[block.status]}. <button type="button" className="underline" onClick={()=>{setDraft(null);setError("");}}>Use latest status</button> or select your intended status again.</p>}
  {error&&<p role="alert" className="basis-full text-xs text-red-500">{error}</p>}
 </form>;
}

export function OwnerPlannerScreen(){
 const [week,setWeek]=useState(localDay);
 const [plan,setPlan]=useState<Plan|null>(null);
 const [documents,setDocuments]=useState<Doc[]>([]);
 const [tab,setTab]=useState<"timetable"|"documents">("timetable");
 const [pending,setPending]=useState(true);
 const [planError,setPlanError]=useState("");
 const [docError,setDocError]=useState("");
 const [busy,setBusy]=useState(false);
 const request=useRef(0);
 const mutating=useRef(false);
 const input=useRef<HTMLInputElement>(null);

 const refresh=useCallback(async()=>{
  if(mutating.current)return;
  const n=++request.current;setPending(true);
  try {const p=await studioApi<Plan>(base+`?from=${week}&to=${shift(week,6)}`);
    if(n===request.current){setPlan(p);setPlanError("");}
  }catch(e){if(n===request.current){const code=(e as {status?:number})?.status;if(code===401||code===403)setPlan(null);setPlanError(e instanceof Error?e.message:"Timetable unavailable");}}
  finally{if(n===request.current)setPending(false);}
 },[week]);
 useEffect(()=>{setPlan(null);setPlanError("");void refresh();const poll=()=>{if(document.visibilityState==="visible")void refresh();};const i=setInterval(poll,15000);document.addEventListener("visibilitychange",poll);return()=>{request.current++;clearInterval(i);document.removeEventListener("visibilitychange",poll);};},[refresh]);
 const refreshDocs=useCallback(async()=>{
   setDocError("");
   try{const d=await studioApi<{documents:Doc[]}>(base+"/documents");setDocuments(d.documents||[]);}
   catch(e){setDocuments([]);setDocError(e instanceof Error?e.message:"Documents unavailable");}
 },[]);
 useEffect(()=>{if(tab==="documents")void refreshDocs();},[tab,refreshDocs]);

 async function upload(file:File|undefined){
   if(!file)return;
   if(!file.name.toLowerCase().endsWith(".pdf")||file.size>5*1024*1024){setDocError("Choose a PDF up to 5 MB.");return;}
   setBusy(true);setDocError("");
   try{await studioApi(base+"/documents",{method:"POST",body:{name:file.name,base64:toBase64(await file.arrayBuffer())}});await refreshDocs();}
   catch(e){setDocError(e instanceof Error?e.message:"Upload failed.");}
   finally{setBusy(false);if(input.current)input.current.value="";}
 }
 async function download(doc:Doc){
   setBusy(true);setDocError("");
   try{
    const payload=await studioApi<{name:string;base64:string}>(base+"/documents/"+encodeURIComponent(doc.id));
    const data=Uint8Array.from(atob(payload.base64),c=>c.charCodeAt(0));
    const url=URL.createObjectURL(new Blob([data],{type:"application/pdf"}));
    const a=document.createElement("a");a.href=url;a.download=payload.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
   }catch(e){setDocError(e instanceof Error?e.message:"Download failed.");}
   finally{setBusy(false);}
 }
 async function saveStatus(block:Block,status:Status){
  if(mutating.current)throw new Error("Another status is being saved. Try again.");
  mutating.current=true;setPending(true);
  const n=++request.current;let conflict=false;
  try{const updated=await studioApi<Plan>(base+`?from=${week}&to=${shift(week,6)}`,{method:"POST",body:{key:block.key,expected_status_at:block.status_at,status}});if(n===request.current){setPlan(updated);setPlanError("");}}
  catch(e){conflict=(e as {status?:number})?.status===409;throw e;}
  finally{mutating.current=false;setPending(false);if(conflict)void refresh();}
 }
 const blocks=plan?.dates.flatMap(d=>d.blocks)||[];
 const elapsed=(b:Block)=>b.schedule_state==="elapsed"&&b.status==="planned";
 const summary={unconfirmed:blocks.filter(elapsed).length,done:blocks.filter(b=>b.status==="done").length,blocked:blocks.filter(b=>b.status==="blocked").length,delayed:blocks.filter(b=>b.status==="delayed").length,skipped:blocks.filter(b=>b.status==="skipped").length};
 const percent=blocks.length?Math.round(summary.done/blocks.length*100):0;
 return <section aria-label="Private owner planner" className="space-y-5">
  <header className="sos-card p-5 md:p-7">
   <div className="flex flex-wrap items-start justify-between gap-4">
    <div><p className="text-xs font-semibold uppercase tracking-wider opacity-60">Private · Owner only</p>
    <h1 className="text-2xl md:text-3xl font-semibold mt-1">Weekly Planner</h1>
    <p className="text-sm opacity-75 mt-2">Your Life Hub schedule and private planning documents, in one place.</p></div>
    <div className="flex gap-2" role="tablist" aria-label="Planner views">
     <button role="tab" aria-selected={tab==="timetable"} onClick={()=>setTab("timetable")} className={`border rounded-xl px-3 py-2 flex items-center gap-2 ${tab==="timetable"?"font-semibold border-current":"opacity-70"}`}><CalendarRange size={16}/> Timetable</button>
     <button role="tab" aria-selected={tab==="documents"} onClick={()=>setTab("documents")} className={`border rounded-xl px-3 py-2 flex items-center gap-2 ${tab==="documents"?"font-semibold border-current":"opacity-70"}`}><FileText size={16}/> PDFs</button>
    </div>
   </div>
  </header>
  {tab==="timetable"?<>
   <div className="sos-card p-4 flex flex-wrap justify-between items-center gap-2">
    <div className="flex items-center gap-2"><button aria-label="Previous week" onClick={()=>{if(!mutating.current)setWeek(w=>shift(w,-7));}} className="border rounded-lg p-2"><ChevronLeft size={17}/></button><span className="text-sm font-semibold">{niceDay(week)} - {niceDay(shift(week,6))} · IST</span><button aria-label="Next week" onClick={()=>{if(!mutating.current)setWeek(w=>shift(w,7));}} className="border rounded-lg p-2"><ChevronRight size={17}/></button><button onClick={()=>{if(!mutating.current)setWeek(localDay());}} className="text-xs underline">Today</button></div>
    <button onClick={()=>void refresh()} disabled={pending} className="flex items-center gap-2 text-sm border rounded-lg px-3 py-2"><RefreshCw size={16} className={pending?"animate-spin":""}/>Refresh</button>
   </div>
   {planError?<div role="alert" className="sos-card p-5 text-sm">{planError} {plan?"Last loaded schedule shown; status changes disabled until refresh succeeds.":"No schedule or status has been assumed."}</div>:null}
   {!plan&&pending?<p role="status" className="sos-card p-4">Loading Life Hub timetable…</p>:null}
   {plan?<><div className="grid md:grid-cols-2 gap-3">
      {[["Scheduled now",plan.current],["Next scheduled",plan.upcoming]].map(([title,slot])=>{
       const s=slot as Slot|null;return <article key={String(title)} className="sos-card p-5"><p className="text-xs opacity-70 uppercase font-semibold">{String(title)}</p><h2 className="text-lg font-semibold mt-2">{s?.title||"No block reported"}</h2>{s&&<p className="text-sm opacity-75">{niceDay(s.day)} · {timeOf(s)}</p>}{title==="Scheduled now"&&<p className="text-xs mt-3 opacity-70">Actual activity: {plan.actual_kind||"Not reported"}</p>}</article>;
      })}
     </div>
     <div className="sos-card p-5"><div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">Reported progress</h2><p className="text-xs opacity-70 mt-1">Completion is calculated from confirmed Done statuses; elapsed time alone never marks a block done.</p></div><span className="text-sm font-semibold">{summary.done}/{blocks.length} done · {summary.blocked} blocked · {summary.delayed} delayed · {summary.skipped} skipped · {summary.unconfirmed} elapsed blocks pending report</span></div><div className="mt-4 h-2 rounded-full bg-current/10 overflow-hidden" role="progressbar" aria-label="Completion from confirmed done statuses" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-emerald-600" style={{width:percent+"%"}}/></div></div>
     <div className="grid lg:grid-cols-2 gap-3">
       {plan.dates.map(d=><article key={d.day} className="sos-card p-4 min-w-0"><div className="flex justify-between items-center mb-3"><h2 className="font-semibold">{niceDay(d.day)} {d.day===plan.today?"· Today":""}</h2><span className="text-xs opacity-70">{d.own?"Date-specific plan":"Weekly plan"}</span></div>
       {d.blocks.length?d.blocks.map((b,index)=><div key={b.key+"-"+index} className={`rounded-lg border p-3 mb-2 ${b.active?"ring-2 ring-emerald-500 bg-emerald-500/10":""}`}>
        <div className="flex justify-between flex-wrap gap-2"><span className="text-xs opacity-70">{timeOf(b)}</span><span className={`text-xs font-semibold ${b.status==="blocked"?"text-red-500":b.status==="delayed"?"text-amber-600":b.status==="done"?"text-emerald-600":""}`}>{b.active?"Now · ":""}{elapsed(b)?"Elapsed · unconfirmed":label[b.status]}</span></div>
        <p className="text-sm font-medium mt-1 break-words">{b.title}</p><p className="text-xs opacity-60 mt-1">{b.kind}{b.status_at!==null?" · "+new Date(b.status_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):" · no status update"}</p>
        <StatusForm block={b} onSave={saveStatus} disabled={!!planError}/>
       </div>):<p className="text-sm opacity-70">No blocks reported.</p>}
       </article>)}
     </div>
   </>:null}
  </>:<div className="sos-card p-5 space-y-4">
    <div className="flex flex-wrap justify-between gap-2 items-center"><div><h2 className="font-semibold">Private PDF documents</h2><p className="text-xs opacity-70 mt-1">Only your authenticated owner account can access these PDFs.</p></div><input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={e=>void upload(e.target.files?.[0])}/><button disabled={busy} onClick={()=>input.current?.click()} className="border rounded-xl px-4 py-2 flex items-center gap-2"><Upload size={16}/>Upload PDF</button></div>
    {docError&&<p role="alert" className="text-sm">{docError}</p>}
    {documents.map(d=><div key={d.id} className="border rounded-xl p-3 flex justify-between items-center gap-3"><div className="min-w-0"><p className="font-medium break-words">{d.name}</p><p className="text-xs opacity-60">{d.size?Math.ceil(d.size/1024)+" KB":""}</p></div><button disabled={busy} onClick={()=>void download(d)} className="border rounded-lg px-3 py-2 flex items-center gap-2 text-sm"><Download size={15}/> Download</button></div>)}
    {!documents.length&&!docError&&<p className="text-sm opacity-70">No private documents uploaded yet.</p>}
  </div>}
 </section>;
}
