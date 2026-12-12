import { asksForStudioInvoiceDraft, matchStudioInvoiceClient } from "./studioGemmaInvoiceDraft.js";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row=Record<string,unknown>;
type Section={area:string;table:string;fields:string;sort:string;archived?:boolean;projectKey?:string;clientKey?:string};
const catalog:Section[]=[
 {area:"projects",table:"studio_projects",fields:"id,code,title,status,priority,health,hard_deadline,promised_date,forecast_date,client_id,is_confidential",sort:"updated_at",archived:true,projectKey:"id",clientKey:"client_id"},
 {area:"clients",table:"studio_clients",fields:"id,name,organisation,timezone,is_confidential",sort:"updated_at",archived:true,clientKey:"id"},
 {area:"tasks",table:"studio_tasks",fields:"key,title,project_id,type,status,priority,do_date,due_date,completed_at",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"production",table:"studio_gates",fields:"project_id,code,name,status,started_at,sent_for_approval_at,approved_at,revision_round",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"production",table:"studio_shots",fields:"project_id,shot_code,title,status,episode,sequence,scene,duration_s",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"production",table:"studio_deliverables",fields:"project_id,title,version,shared_with_client",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"assets",table:"studio_assets",fields:"project_id,kind,name,status,downloadable,portal_visible",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"writing",table:"studio_scripts",fields:"project_id,episode,version,title,pages,status,is_current",sort:"updated_at",projectKey:"project_id"},
 {area:"writing",table:"studio_prompts",fields:"project_id,code,title,kind,tool,status",sort:"updated_at",archived:true,projectKey:"project_id"},
 {area:"approvals",table:"studio_approvals",fields:"project_id,client_id,entity_type,entity_name,decision,created_at",sort:"created_at",projectKey:"project_id",clientKey:"client_id"},
 {area:"approvals",table:"studio_change_requests",fields:"project_id,client_id,title,status,proposed_days,proposed_at,decided_at",sort:"updated_at",archived:true,projectKey:"project_id",clientKey:"client_id"},
 {area:"finance",table:"studio_invoices",fields:"id,number,kind,status,project_id,client_id,issue_date,due_date,currency,total,amount_paid,amount_payable",sort:"due_date",projectKey:"project_id",clientKey:"client_id"},
 {area:"finance",table:"studio_expenses",fields:"project_id,category,amount,currency,paid_on,is_company",sort:"paid_on",archived:true,projectKey:"project_id"},
 {area:"communications",table:"studio_email_threads",fields:"subject,project_id,client_id,last_message_at,needs_reply",sort:"last_message_at",archived:true,projectKey:"project_id",clientKey:"client_id"},
 {area:"communications",table:"studio_inbox_items",fields:"source,received_at,raw_text,matched_client_id,matched_project_id,status",sort:"received_at",archived:true,projectKey:"matched_project_id",clientKey:"matched_client_id"},
 {area:"communications",table:"studio_portal_messages",fields:"project_id,client_id,from_studio,read_by_studio_at,read_by_client_at,created_at",sort:"created_at",archived:true,projectKey:"project_id",clientKey:"client_id"},
];
export const studioAreas=["overview","projects","clients","tasks","production","assets","writing","approvals","finance","communications"] as const;
export type StudioGemmaArea=(typeof studioAreas)[number];

export function safeStudioQuestion(question:string){
 return question.replace(/\b(?:Bearer\s+|(?:api[_ -]?key|api[_ -]?token|password|secret)\s*[:=]\s*)[^\s,;]{7,}/gi,"[credential removed]")
 .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[credential removed]")
 .replace(/\bhttps?:\/\/[^\s<>]+/gi,"[link removed]")
 .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,"[email removed]");
}
function cells(row:Row,skip:Set<string>){
 return Object.fromEntries(Object.entries(row).flatMap<[string,string|number|boolean]>(([key,value])=>{
  if(skip.has(key)||value===null||value===undefined)return [];
  return typeof value==="string"?[[key,safeStudioQuestion(value).slice(0,key==="raw_text"?650:180)]]:
    typeof value==="number"||typeof value==="boolean"?[[key,value]]:[];
 }));
}
export function inferStudioAreas(question:string,area:StudioGemmaArea){
 if(area!=="overview")return new Set<string>([area]);
 const tests:Record<string,RegExp>={
  finance:/invoice|pay(?:ment|able|ment status)|paid|expense|cashflow|overdue|paisa|finance|money|खर्च|इनवॉइस|पैसे/i,
  tasks:/task|todo|due|deadline|pending work|kaam|काम|टास्क/i,
  production:/shot|gate|sequence|delivery|production|episode|cut/i,
  approvals:/approv|feedback|revision|change request/i,
  assets:/asset|reference|deliverable|file/i,
  writing:/prompt|script|screenplay|dialogue|script version/i,
  clients:/client|client list|company/i,
  communications:/mail|inbox|reply|portal message|communication|ईमेल|मेल/i,
 };
 if(/whole studio|full workspace|all (?:sections|studio)|poora studio|पूरा स्टूडियो/i.test(question))return new Set<string>(studioAreas.filter(k=>k!=="overview"));
 const chosen=Object.keys(tests).filter(k=>tests[k].test(question));
 return new Set<string>(chosen.length?chosen.slice(0,5):["projects","tasks","approvals","production"]);
}

export async function loadStudioGemmaEvidence(sb:SupabaseClient,question:string,area:StudioGemmaArea,projectCode?:string,includeConfidential=false){
 const [{data:projects,error:pe},{data:clients,error:ce}] = await Promise.all([
   sb.from("studio_projects").select("id,code,title,client_id,is_confidential").is("archived_at",null).order("updated_at",{ascending:false}).limit(350),
   sb.from("studio_clients").select("id,name,organisation,is_confidential").is("archived_at",null).limit(350),
 ]);
 if(pe||ce)throw Error("Studio access could not be verified.");
 let catalogProjects=(projects??[]) as Array<Record<string,any>>,catalogClients=(clients??[]) as Array<Record<string,any>>;
 const clientsById=new Map(catalogClients.map(x=>[x.id,x]));
 if(projectCode&&!catalogProjects.some(p=>String(p.code).toLowerCase()===projectCode.toLowerCase())){
   const {data,error}=await sb.from("studio_projects").select("id,code,title,client_id,is_confidential").is("archived_at",null).ilike("code",projectCode).maybeSingle();
   if(!error&&data)catalogProjects=[data,...catalogProjects];
 }
 const safeClients=new Map(catalogClients.filter(c=>includeConfidential||!c.is_confidential).map(c=>[c.id,c]));
 const safeProjects=new Map(catalogProjects.filter(p=>(includeConfidential||!p.is_confidential)&&(!p.client_id||clientsById.has(p.client_id)&&safeClients.has(p.client_id))).map(p=>[p.id,p]));
 let exact=projectCode?Array.from(safeProjects.values()).find(p=>String(p.code).toLowerCase()===projectCode.toLowerCase()):undefined;
 if(projectCode&&!exact)return {evidence:[],sources:[],missing:["The project is not available under the selected access settings."],projectFound:false};
 if(!exact&&!projectCode){
  const normalize=(s:string)=>" "+s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim()+" ";
  const q=normalize(question);
  const matches=Array.from(safeProjects.values()).filter(p=>[String(p.code||""),String(p.title||"")].some(s=>s.trim().length>=4&&q.includes(normalize(s))));
  if(matches.length===1)exact=matches[0];
 }
 const areas=inferStudioAreas(question,area);
 if(exact)areas.add("projects");
 const invoiceClient=asksForStudioInvoiceDraft(question)?matchStudioInvoiceClient(question,Array.from(safeClients.values())):undefined;
 if(invoiceClient)areas.add("clients");
 const matching=catalog.filter(s=>areas.has(s.area)).slice(0,18);
 const out=await Promise.all(matching.map(async section=>{
   const q=sb.from(section.table).select(section.fields).order(section.sort,{ascending:false,nullsFirst:false}).limit(36);
   if(section.archived)q.is("archived_at",null);
   if(exact&&section.projectKey)q.eq(section.projectKey,exact.id);
   if(section.table==="studio_clients"&&(invoiceClient?.id||exact?.client_id))q.eq("id",invoiceClient?.id||exact!.client_id);
   const {data,error}=await q;
   if(error)return {section,records:[] as Row[], unavailable:true,truncated:false};
   const rows=(data??[]) as unknown as Row[];
   const safe=rows.flatMap(r=>{
    const projectId=section.projectKey?r[section.projectKey]:null,clientId=section.clientKey?r[section.clientKey]:null;
    if(projectId&&!safeProjects.has(projectId)||clientId&&!safeClients.has(clientId)||r.is_confidential&&!includeConfidential)return [];
    const skip=new Set(["id","is_confidential","client_id","project_id","matched_client_id","matched_project_id"]);
    if(section.table==="studio_invoices")skip.delete("id");
    if(section.table==="studio_inbox_items"){
      // Only mail explicitly requested; never include unmatched/personal inbox items by default.
      if(r.source!=="gmail"||!/(?:mail|email|inbox)/i.test(question)||(!projectId&&!clientId)||!["pending","accepted"].includes(String(r.status)))skip.add("raw_text");
    }
    const reduced=cells(r,skip);
    const project=projectId?safeProjects.get(projectId):null, client=clientId?safeClients.get(clientId):null;
    return [{...reduced,...(project?{project:safeStudioQuestion(String(project.code)).slice(0,60)}:{}),...(client?{client:safeStudioQuestion(String(client.name)).slice(0,120)}:{})}];
   });
   return {section,records:safe.slice(0,16),unavailable:false,truncated:rows.length>=36||safe.length>16};
 }));
 let chars=0;
 const evidence=out.flatMap(s=>{
   const accepted=s.records.filter(r=>{const size=JSON.stringify(r).length;if(chars+size>24500)return false;chars+=size;return true;});
   return accepted.length?[{section:s.section.area,source:s.section.table,records:accepted}]:[];
 });
 if(areas.has("approvals")){
   const {data,error}=await sb.rpc("studio_feedback_feed",{p_limit:24,p_project:exact?.id??null});
   if(!error&&Array.isArray(data?.items)){
     const records=data.items.filter((r:Row)=>typeof r.feedback_id==="string" &&
       (!r.project_id||safeProjects.has(r.project_id))&&(!r.client_id||safeClients.has(r.client_id))&&
       (includeConfidential||Boolean(r.project_id||r.client_id)))
       .map((r:Row)=>cells({feedback_id:r.feedback_id,title:r.title,status:r.status??r.state,project_code:r.project_code},new Set()));
     if(records.length)evidence.push({section:"approvals",source:"studio_feedback_feed",records});
   }
 }
 const missing=out.filter(x=>x.unavailable).map(x=>x.section.area);
 return {evidence,sources:evidence.map(e=>({section:e.section,rows:e.records.length,source:e.source})),missing:[...new Set(missing)],projectFound:true,invoiceClient:invoiceClient?String(invoiceClient.name):undefined,project:exact?safeStudioQuestion(String(exact.code)):null,partial:out.some(x=>x.truncated)||chars>24000};
}
