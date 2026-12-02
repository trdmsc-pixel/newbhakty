import React,{useCallback,useEffect,useState,useRef} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ReviewMedia,fmtTime,type ReviewMediaHandle} from "./ReviewMedia";

type Kind="cut"|"decision"|"delivery";
type Item={file?:string;assetVersion?:string;label:string;note:string;state?:string;seconds?:number;source?:string;shots?:string[]};
type Pack={id:string;kind:Kind;title:string;items:Item[];approver:string|null;response:string|null;response_note:string|null;created_at:string};
type Media={id:string;label:string;url:string;final?:boolean;asset?:boolean;current?:boolean;shots?:string[]};
type Note={id:string;body:string;deliverable_id:string;timecode:number|null};
const names={cut:"Cut changes",decision:"Decision pack",delivery:"Final delivery"};
const actionClass="sos-jelly sos-jelly-ghost min-h-10 px-3";
const HandoffItem: React.FC<{item:Item;media?:Media;resolve:(s:string)=>Promise<string>}> = ({item,media,resolve}) => {
 const [open,setOpen]=useState(false);
 const player=useRef<ReviewMediaHandle>(null);
 return <li className="border-t py-2" style={{borderColor:"var(--sos-border)"}}>
   <strong>{item.label}</strong> {item.state && <small> · {item.state}</small>}<p className="whitespace-pre-wrap">{item.note}</p>
   {media ? <button className={actionClass} onClick={()=>setOpen(!open)}>{open?"Close preview":"View version"}</button>:<small>Version is no longer shared.</small>}
   {open && media && <div><ReviewMedia url={media.url} resolveUrl={resolve} ref={player}/>{item.seconds!=null && <button className={actionClass} onClick={()=>player.current?.seek(item.seconds!)}>Jump to {fmtTime(item.seconds)}</button>}</div>}
 </li>;
}
export const Handoffs: React.FC<{db:SupabaseClient|null;projectId:string;clientId:string;studio?:boolean}> = ({db,projectId,clientId,studio=false}) => {
 const [packs,setPacks]=useState<Pack[]>([]),[media,setMedia]=useState<Media[]>([]),[notes,setNotes]=useState<Note[]>([]),[people,setPeople]=useState<{id:string;name:string}[]>([]);
 const [active,setActive]=useState(false),[kind,setKind]=useState<Kind>("cut"),[title,setTitle]=useState(""),[who,setWho]=useState(""),[items,setItems]=useState<Item[]>([]),[choice,setChoice]=useState(""),[note,setNote]=useState(""),[source,setSource]=useState(""),[seconds,setSeconds]=useState(""),[state,setState]=useState("Addressed");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[replies,setReplies]=useState<Record<string,string>>({}),[contact,setContact]=useState(""),[canDecide,setCanDecide]=useState(false);
 const load=useCallback(async()=>{
  if(!db)return;
  const files=studio?db.from("studio_deliverables").select("id,title,version,url,is_final").eq("shared_with_client",true).is("archived_at",null):db.from("portal_deliverables").select("id,title,version,url,is_final");
  const assets=studio?db.from("studio_assets").select("id,name,current_version_id").eq("portal_visible",true).neq("status","draft").is("archived_at",null):db.from("portal_assets").select("id,name,current_version_id,shot_ids");
  const [p,f,a]=await Promise.all([db.from("studio_handoffs").select("*").eq("project_id",projectId).order("created_at",{ascending:false}),files.eq("project_id",projectId),assets.eq("project_id",projectId)]);
  if(p.error || f.error || a.error){setError("Could not load project handoffs.");return;}
  const versions=a.data.length?await db.from(studio?"studio_asset_versions":"portal_asset_versions").select("id,asset_id,version,url").in("asset_id",a.data.map(x=>x.id)): {data:[],error:null};
  if(versions.error){setError("Could not load reference versions.");return;}
  setPacks(p.data);setMedia([...f.data.map(x=>({id:x.id,label:[x.title,x.version].filter(Boolean).join(" · "),url:x.url,final:x.is_final})),...(versions.data||[]).map(v=>{const asset=a.data.find(x=>x.id===v.asset_id)!;return {id:v.id,label:asset.name+" · v"+v.version,url:v.url,asset:true,current:asset.current_version_id===v.id,shots:("shot_ids" in asset?asset.shot_ids:[]) as string[]};})]);
  if(studio){
   const [n,c]=await Promise.all([db.from("studio_review_comments").select("id,body,deliverable_id,timecode").eq("project_id",projectId).eq("from_studio",false).is("parent_id",null).is("resolved_at",null).is("archived_at",null),db.from("studio_client_contacts").select("id,name").eq("client_id",clientId).eq("is_portal_user",true).in("portal_role",["admin","approver"]).is("archived_at",null)]);
   if(n.error || c.error){setError("Could not load review notes or approvers.");return;}setNotes(n.data);setPeople(c.data);
  }else{
   const [c,r]=await Promise.all([db.rpc("portal_contact_id"),db.rpc("portal_me")]);setContact(c.data || "");setCanDecide(!r.error && ["admin","approver"].includes(r.data?.role));
  }
 },[db,projectId,clientId,studio]);
 useEffect(()=>{load();window.addEventListener("focus",load);return()=>window.removeEventListener("focus",load)},[load]);
 const resolve=useCallback(async(url:string)=>{if(!url.startsWith("storage://studio-review/"))return url;const result=await db?.storage.from("studio-review").createSignedUrl(url.slice("storage://studio-review/".length),3600);return result?.data?.signedUrl || "";},[db]);
 async function write(fn:string,args:Record<string,unknown>){if(!db||busy)return false;setBusy(true);setError("");try{const {error:e}=await db.rpc(fn,args);if(e){setError(e.message);return false;}await load();return true;}finally{setBusy(false);}}
 const options=media.filter(m=>kind==="delivery"?m.final:kind==="cut"?!m.asset:!m.asset || m.current);
 const selected=options.find(x=>x.id===choice);
 if(!studio&&!packs.length&&!error)return null;
 return <section className="sos-card p-5 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="sos-display text-lg font-semibold">Project handoffs</h2>{studio && <button className={actionClass} onClick={()=>setActive(!active)}>{active?"Close editor":"Prepare handoff"}</button>}</div>
 {error && <p role="alert">{error} <button className="underline" onClick={()=>{setError("");load()}}>Retry</button></p>}
 {active && <div className="handoff-form">
 <label>Handoff type<select value={kind} onChange={e=>{setKind(e.target.value as Kind);setItems([]);setChoice("");setSource("");setNote("");}}>{Object.entries(names).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
 <label>{kind==="decision"?"Decision requested":"Title"}<input maxLength={400} value={title} onChange={e=>setTitle(e.target.value)}/></label>
 <label>Approver<select value={who} onChange={e=>setWho(e.target.value)}><option value="">Any project approver</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 {kind==="cut" && <label>Original review note<select value={source} onChange={e=>{setSource(e.target.value);setNote(notes.find(x=>x.id===e.target.value)?.body || "");}}><option value="">Studio change</option>{notes.map(n=><option key={n.id} value={n.id}>{n.timecode!=null?fmtTime(n.timecode)+" · ":""}{n.body}</option>)}</select></label>}
 <label>{kind==="delivery"?"Shared final file":"Shared version"}<select value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Select a version</option>{options.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
 {kind==="cut" && <><label>Disposition<select value={state} onChange={e=>setState(e.target.value)}>{["Addressed","Needs a decision","Carried forward"].map(x=><option key={x}>{x}</option>)}</select></label><label>Revised time in seconds<input type="number" min="0" step="0.1" value={seconds} onChange={e=>setSeconds(e.target.value)}/></label></>}
 <label>{kind==="delivery"?"Delivery requirement (format, language or master)":"Review note"}<textarea value={note} onChange={e=>setNote(e.target.value)} /></label>
 <button disabled={!selected || !note.trim() || (kind==="cut" && Number(seconds)<0)} onClick={()=>{if(!selected)return;setItems([...items,{[selected.asset?"assetVersion":"file"]:selected.id,label:selected.label,note:note.trim(),...(kind==="cut"?{state,source,seconds:seconds?Number(seconds):undefined}:{})}]);setNote("");setSource("");setSeconds("");}}>Add to handoff</button>
 {items.map((x,i)=><div key={i}>{x.label} · {x.note} <button onClick={()=>setItems(items.filter((_,j)=>j!==i))}>Remove</button></div>)}
 <button disabled={busy || !title.trim() || !items.length} onClick={async()=>{if(await write("studio_share_handoff",{p_project:projectId,p_kind:kind,p_title:title,p_approver:who || null,p_items:items})){setActive(false);setItems([]);setTitle("");}}}>Share with client</button></div>}
 {packs.map(p=><details key={p.id} className="border-t py-2" style={{borderColor:"var(--sos-border)"}}><summary className="cursor-pointer py-2"><strong>{p.title}</strong> · {names[p.kind]} · {p.response==="accepted"?"Accepted":p.response==="changes"?"Changes requested":"Awaiting decision"}</summary>
 <ul>{p.items.map((x,i)=><HandoffItem key={i} item={x} media={media.find(m=>m.id===(x.file||x.assetVersion))} resolve={resolve}/>)}</ul>
 {p.items.some(x=>x.assetVersion && media.find(m=>m.id===x.assetVersion)?.current===false) && <p role="status">A newer reference exists. Review linked shots before the next generation.</p>}
 {p.response_note && <p>{p.response_note}</p>}
 {!studio && canDecide && (!p.approver || contact===p.approver) && !p.response && <div className="handoff-form"><label>Feedback or missing file<textarea value={replies[p.id]||""} onChange={e=>setReplies({...replies,[p.id]:e.target.value})}/></label>
 {["accepted","changes"].map(r=><button disabled={busy || (r==="changes" && !replies[p.id]?.trim()) || (r==="accepted" && p.items.some(x=>!media.some(m=>m.id===(x.file || x.assetVersion))))} key={r} onClick={()=>write("portal_answer_handoff",{p_id:p.id,p_response:r,p_note:replies[p.id]||""})}>{r==="accepted"?p.kind==="delivery"?"Acknowledge delivery":"Approve these versions":p.kind==="delivery"?"Report missing file":"Request changes"}</button>)}</div>}
 </details>)}</section>;
}
