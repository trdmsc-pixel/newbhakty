type Rule = "text"|"long"|"url"|"bool"|"order"|"tags"|readonly string[];
export const recordFields = {
  works:{title:"text",category:"text",description:"long",summary:"long",subtext:"long",creator:"text",role:"text",duration:"text",aspect:"text",slug:"text",client:"text",year:"text",workCategory:"text",tab_id:"text",ratio:["landscape","portrait","video-post"],tags:"tags",videoUrl:"url",highResVideoUrl:"url",imageUrl:"url",previewUrl:"url",published:"bool",featured:"bool",confidential:"bool"},
  logos:{name:"text",url:"url",is_visible:"bool",display_mode:["auto","original","light"],display_order:"order"},
  navigation:{label:"text",target_url:"url",display_order:"order",is_visible:"bool"},
  testimonials:{role:"text",company:"text",video_url:"url",display_order:"order"},
  portfolioTabs:{tab_title:"text",tab_type:["video","image"],display_order:"order"},
  inquiries:{status:["new","replied","archived"]},
  pricing:{name:"text",tagline:"text",price:"text",period:"text",deliverables:"tags",turnaround:"text",revisionRound:"text",popular:"bool",buttonLabel:"text",discountEnabled:"bool",discountText:"text",originalPrice:"text",offerText:"text",is_slider_enabled:"bool",glowTheme:["saffron","violet","emerald"],offerAnimation:["shimmer","pulse","none"]},
} as const satisfies Record<string,Record<string,Rule>>;
export type RecordGroup=keyof typeof recordFields;
export type WebsiteRecord={id:string;[key:string]:unknown};
export type Records=Record<RecordGroup,WebsiteRecord[]>;
export type RecordEdit={group:RecordGroup;id:string;patch:Record<string,unknown>};
export const labels:Record<RecordGroup,string>={works:"Selected Work",logos:"Brands",navigation:"Menu",testimonials:"Testimonials",portfolioTabs:"Portfolio categories",pricing:"Pricing",inquiries:"Inquiries"};
export const safeWebsiteUrl=(raw:string)=>{
  const s=raw.trim();
  if(!s)return true;
  if(/[\u0000-\u0020\\]/u.test(s))return false;
  if(s.startsWith("#")||/^\/(?!\/)/.test(s))return true;
  if(/^(?:mailto|tel):[^\s]+$/i.test(s))return true;
  try{const u=new URL(s);return (u.protocol==="https:"||u.protocol==="http:")&&!u.username&&!u.password;}catch{return false;}
};
export const unsafeText=(raw:string)=>/^\s*(?:javascript|vbscript|data):/i.test(raw)||/<\s*\/?(?:script|iframe|object|embed|svg)\b/i.test(raw);
export function prepareRecord(records:Partial<Records>,candidate:unknown):{edit:RecordEdit;previous:Record<string,unknown>;title:string;lines:string[]}|null {
  if(!candidate||typeof candidate!=="object")return null;
  const {group,id,patch}=candidate as RecordEdit;
  if(!Object.hasOwn(recordFields,group)||typeof id!=="string"||!patch||typeof patch!=="object"||Array.isArray(patch))return null;
  const row=records[group]?.find(x=>x.id===id);
  if(!row||group==="works"&&row.confidential===true)return null;
  const rules:Record<string,Rule>=recordFields[group];
  if(!Object.keys(patch).length||Object.keys(patch).length>16)return null;
  const safe:Record<string,unknown>={}, previous:Record<string,unknown>={};
  for(const [key,value] of Object.entries(patch)){
    if(!Object.hasOwn(rules,key))return null;
    const rule=rules[key];
    if(rule==="bool"&&typeof value!=="boolean"||rule==="order"&&!(typeof value==="number"&&Number.isInteger(value)&&value>=0&&value<=1000))return null;
    if(rule==="text"||rule==="long"||rule==="url"){
      if(typeof value!=="string"||value.length>(rule==="text"?220:2400)||unsafeText(value)||rule==="url"&&!safeWebsiteUrl(value))return null;
      if(["title","name","label","tab_title"].includes(key)&&!value.trim())return null;
    }else if(rule==="tags"){
      if(!Array.isArray(value)||value.length>40||!value.every(t=>typeof t==="string"&&t.length<=160&&!unsafeText(t)))return null;
    }else if(Array.isArray(rule)&&!rule.includes(value as never))return null;
    if(group==="works"&&key==="confidential"&&value===false)return null;
    if(JSON.stringify(row[key])!==JSON.stringify(value)){safe[key]=value;previous[key]=row[key];}
  }
  if(group==="works"&&safe.confidential===true)safe.published=false;
  if(!Object.keys(safe).length)return null;
  if("published" in safe&&!("published" in previous))previous.published=row.published;
  const title=String(row.title||row.name||row.label||row.client_name||row.tab_title||row.title||id);
  return {edit:{group,id,patch:safe},previous,title:labels[group]+" › "+title,lines:Object.entries(safe).map(([k,v])=>k.replaceAll("_"," ")+": "+JSON.stringify(row[k]??"")+" → "+JSON.stringify(v))};
}
export function recordContext(records:Partial<Records>={}){
  const limits={works:150,logos:120,navigation:80,testimonials:80,portfolioTabs:80,pricing:80,inquiries:100};
  return Object.fromEntries(Object.entries(recordFields).map(([key,fields])=>{
    const group=key as RecordGroup;
    const rows=(records[group]||[]).filter(r=>group==="works"?r.confidential!==true:group==="testimonials"?r.approved===true:true).slice(0,limits[group]);
    return [key,rows.map(r=>Object.fromEntries(Object.entries(r).filter(([k,v])=>(k==="id"||Object.hasOwn(fields,k)||["approved","client_name"].includes(k)||(group==="inquiries"&&["reference","received"].includes(k)))&&(typeof v==="string"||typeof v==="boolean"||typeof v==="number"||Array.isArray(v))).map(([k,v])=>[k,typeof v==="string"&&k!=="id"?v.slice(0,950):v])))];
  }));
}
