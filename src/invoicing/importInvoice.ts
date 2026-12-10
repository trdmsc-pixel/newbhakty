import { CURRENCIES, type TaxMode } from "./engine.js";
import { detectProjects, type ProjectLite } from "./detect.js";
import type { InvoiceLineData } from "./types.js";

const tidy = (s = "") => s.trim().replace(/[ \t]+/g, " ");
const key = (s = "") => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const moneyToken = /(?:[₹$€£]\s*)?-?\d[\d,]*(?:\.\d+)?/g;
const value = (s: string) => Number(s.replace(/[^\d.-]/g, ""));
const round = (n: number) => Math.round(n * 100) / 100;
const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
export function parseInvoiceDate(s = ""): string {
  let y = 0, m = 0, d = 0;
  const iso = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  const word = s.match(/\b(\d{1,2})[\s.-]+([a-z]{3,9})[,\s.-]+(\d{4})\b/i);
  const wordFirst = s.match(/\b([a-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/i);
  const num = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (iso) [,y,m,d] = iso.map(Number);
  else if (word) { d=+word[1]; m=months.indexOf(word[2].toLowerCase().slice(0,3))+1; y=+word[3]; }
  else if (wordFirst) { m=months.indexOf(wordFirst[1].toLowerCase().slice(0,3))+1; d=+wordFirst[2]; y=+wordFirst[3]; }
  // Never silently pick US vs day-first for ambiguous numeric dates.
  else if (num && (+num[1] > 12 || +num[2] > 12 || +num[1] === +num[2])) {
    const [a,b] = [+num[1],+num[2]]; [m,d]=a>12?[b,a]:[a,b]; y=+num[3];
  }
  const out = new Date(Date.UTC(y,m-1,d));
  return y>=1990 && y<=2100 && out.getUTCDate()===d && out.getUTCMonth()+1===m ? out.toISOString().slice(0,10) : "";
}

export type ImportClient = {id:string; name:string; organisation?:string; contacts?:{name?:string; email?:string}[]; directory_archived_at?:string};
export type ImportLine = Pick<InvoiceLineData, "name"|"description"|"quantity"|"rate"|"discountPct"|"sacCode">;
export interface ParsedInvoice {
  number: string; issueDate:string; dueDate:string; currency:string; fxRate:number | null;
  clientId:string; projectIds:string[]; customer:Record<string,string>;
  lines:ImportLine[]; printedTotal:number|null; taxMode:TaxMode; gstRate:number;
  discountType:"PERCENT"|"FLAT"|""; discountValue:number; otherCharges:number;
  roundOff:boolean; tdsPct:number; notes:string; terms:string; declaration:string; placeOfSupply:string; warnings:string[];
}

export function analyzeInvoice(text: string, clients: ImportClient[], projects: ProjectLite[], billing: Record<string,{gstin?:string; companyName?:string}> = {}): ParsedInvoice {
  const raw = text.replace(/\r/g,"").split("\n").map(s=>s.trim().replace(/[\t\u00A0]/g," ")).filter(Boolean);
  const rows = raw.map(s=>tidy(s));
  if(rows.slice(0,7).some(s=>/^(?:pro[ -]?forma(?: invoice)?|credit note)\b/i.test(s))) throw new Error("This is not an issued invoice. Pro formas and credit notes are not supported by this importer.");
  function field(re:RegExp, standalone=false) {
    for(let i=0;i<rows.length;i++){const match=rows[i].match(re);if(match) return tidy(match[1] || (standalone ? rows[i+1] : ""));}
    return "";
  }
  const numberRaw=field(/^(?:tax\s+)?(?:invoice\s*(?:no\.?|number|#)|inv\s*(?:no\.?|#))\s*[:#-]?\s*(.*)$/i,true);
  const number=numberRaw.replace(/\s{2,}.*$|\s+(?:date|issued|due)\b.*$/i,"").trim();
  const cleanNumber=/^[a-z0-9][a-z0-9._/() -]{0,79}$/i.test(number)&&/\d/.test(number)?number:"";
  const issueDate=parseInvoiceDate(field(/^(?:invoice\s+date|issue(?:d)?\s+(?:date|on)|date)\s*[:\-]?\s*(.*)$/i,true));
  const dueDate=parseInvoiceDate(field(/^(?:due\s+date|payment\s+due|due\s+on)\s*[:\-]?\s*(.*)$/i,true));
  const billAt=rows.findIndex(s=>/^(?:bill(?:ed)?\s+to|client|customer|recipient)\s*(?::|$|\s{1,})/i.test(s)&&!/^client (?:id|gstin|ref)/i.test(s));
  const billBound = rows.slice(billAt+1,billAt+9).findIndex(s=>/^(?:ship\s+to|(?:tax\s+)?invoice|description\s+|item\s+|s\.?\s*no\.?\s+|project\s*:|service\s+|total\b|due date)/i.test(s));
  const customerStart=billAt<0?"":rows[billAt].replace(/^(?:bill(?:ed)?\s+to|client|customer|recipient)\s*[:\-]?\s*/i,"");
  const customerBlock=billAt<0?[]:[customerStart,...rows.slice(billAt+1,billAt+(billBound>=0?billBound+1:5))].filter(Boolean);
  const customerText=customerBlock.join("\n");
  const billedName=customerBlock.find(s=>!/^(?:GSTIN|PAN|email|phone|VAT|tax id)\s*[:#]/i.test(s)&&!s.includes("@"))||"";
  const email=customerText.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0]||"";
  const gstin=customerText.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/i)?.[0]?.toUpperCase()||"";
  const address=customerBlock.filter(s=>s!==billedName&&!/GSTIN|\bPAN\b|@|^(?:email|phone|contact|date|tax id)\b/i.test(s)).join("\n");
  const pan=customerText.match(/\b[A-Z]{5}\d{4}[A-Z]\b/i)?.[0]?.toUpperCase();
  const phone=customerText.match(/(?:phone|tel|mobile)\s*[:#-]?\s*([+\d][\d ()-]{6,})/i)?.[1]?.trim();
  const customer:Record<string,string>={};
  if(billedName) customer.displayName=billedName;
  if(address) customer.billingAddress=address;
  if(email) customer.email=email;
  if(gstin) customer.gstin=gstin;
  if(pan) customer.pan=pan;
  if(phone) customer.phone=phone;

  const amounts=(re:RegExp)=>{const s=field(re);const n=s.match(moneyToken)?.at(-1);return n===undefined?null:value(n);};
  const printedTotal=amounts(/^(?:grand\s+total|invoice\s+total|total\s+invoice(?:\s+amount)?|total\s+amount|total\s+incl\.?\s+(?:gst|tax)|total)(?:\s*\([A-Z]{3}\))?\s*[:\-]?\s*((?:[A-Z]{3}\s+|[₹$€£]\s*)?-?[\d,.]+)\b/i);
  const declared=field(/^currency\s*[:\-]?\s*(.*)$/i);
  const monetaryRows=rows.filter(s=>/subtotal|total|amount due|currency/i.test(s)).join(" ");
  const codes=[...new Set([...declared.matchAll(/\b[A-Z]{3}\b/gi),...monetaryRows.matchAll(/\b[A-Z]{3}\b/g)].map(m=>m[0].toUpperCase()).filter(c=>(CURRENCIES as readonly string[]).includes(c)))];
  const currency=codes.length===1?codes[0]:codes.length>1?"":monetaryRows.includes("₹")?"INR":monetaryRows.includes("€")?"EUR":monetaryRows.includes("£")?"GBP":"";
  const subtotal=amounts(/^(?:sub\s*total|taxable\s+(?:value|amount))\s*[:\-]?\s*(.*)$/i);
  const cgst=amounts(/^c\s*gst\b\s*(.*)$/i)||0, sgst=amounts(/^s\s*gst\b\s*(.*)$/i)||0, igst=amounts(/^i\s*gst\b\s*(.*)$/i)||0;
  const explicitRate=field(/^(?:[CSI]?GST|tax)(?:\s+rate)?\s*[:(]*\s*(\d+(?:\.\d+)?)\s*%/i);
  const taxMode:TaxMode=igst>0?"IGST":cgst>0&&sgst>0?"CGST_SGST":/\b(?:export\s+under\s+LUT|letter of undertaking)\b/i.test(text)?"EXPORT_LUT":"NONE";
  const discountText=field(/^(?:invoice\s+)?discount\s*[:\-]?\s*(.*)$/i);
  const discN=discountText.match(moneyToken)?.at(-1);
  const discountValue=discN?Math.abs(value(discN)):0;
  const discountType=discountValue>0?(discountText.includes("%")&&discountText.match(moneyToken)?.length===1?"PERCENT":"FLAT"):"";
  const taxBase=subtotal===null ? null : subtotal-(discountType==="PERCENT"?subtotal*discountValue/100:discountValue);
  const gstRate=taxBase && cgst+sgst+igst>0?round((cgst+sgst+igst)*100/taxBase):Number(explicitRate||0);
  const otherCharges=amounts(/^(?:other\s+charges|shipping(?:\s+charges)?|delivery\s+charges)\s*[:\-]?\s*(.*)$/i)||0;
  const tdsPct=Number(field(/^tds(?:\s+rate)?\s*[:(]*\s*(\d+(?:\.\d+)?)\s*%/i)||0);
  const fx=field(/^(?:fx|exchange|conversion)\s*rate\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const warnings:string[]=[];
  if(!cleanNumber) warnings.push("Invoice number not confidently detected. Enter the number exactly as printed.");
  if(!issueDate) warnings.push("Confirm invoice date. Ambiguous numeric dates are not guessed.");
  if(!currency) warnings.push("Confirm currency. An unqualified dollar sign does not resolve to USD.");
  if(!printedTotal) warnings.push("Confirm the printed invoice total from the original.");
  if(taxMode==="NONE" && /(?:^|\n)\s*(?:GST|VAT|Tax)\s*[:(\d]/i.test(text)) warnings.push("Review the invoice tax; a generic tax label does not identify a GST mode.");
  if(cgst!==sgst && (cgst||sgst)) warnings.push("Check split GST amounts; this editor calculates equal CGST and SGST.");
  if(tdsPct || /\b(?:amount\s+paid|payment\s+received|paid\s+to\s+date)\b/i.test(text)) warnings.push("Import does not record payments. Reconcile paid amounts separately in Money.");
  const head=rows.findIndex(s=>/\b(description|particulars|item|service)\b.*\b(qty|quantity|rate|amount|price|total)\b/i.test(s));
  const end=head<0?0:rows.findIndex((s,i)=>i>head&&/^(?:sub\s*total|grand\s+total|total\b|taxable value|discount\b|amount due|CGST|SGST|IGST)\b/i.test(s));
  const lineRows=head<0?[]:raw.slice(head+1,end<0?raw.length:end);
  const lines:ImportLine[]=[];
  for(const line of lineRows){
    const m=line.match(/^(.*?)\s+([\d.]+)\s+(?:(?:[A-Z]{3}|[₹$€£])\s*)?([\d,.]+)\s+(?:(?:[A-Z]{3}|[₹$€£])\s*)?([\d,.]+)\s*$/);
    if(!m || !m[1].trim() || +m[2]<=0) continue;
    const qty=Number(m[2]), rate=value(m[3]), total=value(m[4]);
    if(rate<=0 || Math.abs(round(qty*rate)-total)>0.05) {warnings.push("A line did not reconcile; compare the full item list and discounts.");continue;}
    const sac=m[1].match(/\s+(\d{6}|\d{8})\s*$/)?.[1]||"";
    const name=tidy(m[1].replace(/^\d+\s*[.)]?\s+/,"").replace(/\s+(?:\d{6}|\d{8})\s*$/,""));
    if(name) lines.push({name,description:"",quantity:qty,rate,discountPct:0,sacCode:sac});
  }
  if(!lines.length) warnings.push("Line items could not be read confidently. Re-enter them in the editor; no placeholder amounts are invented.");
  if(subtotal!==null && lines.length && Math.abs(subtotal-lines.reduce((s,l)=>s+l.quantity*l.rate,0))>0.05) warnings.push("Extracted line items do not match the printed subtotal. Check whether any rows were missed.");

  const scores=clients.filter(c=>!c.directory_archived_at).map(c=>{
    const bill=billing[c.id];
    const names=[c.name,c.organisation,bill?.companyName,...(c.contacts||[]).map(x=>x.name)].map(s=>key(s||"")).filter(s=>s.length>=4);
    const exact=names.includes(key(billedName));
    const emailMatch=email&&(c.contacts||[]).some(x=>x.email?.toLowerCase()===email.toLowerCase());
    const gstMatch=gstin&&key(bill?.gstin||"")===key(gstin);
    return {id:c.id,score:(gstMatch?10:0)+(emailMatch?6:0)+(exact?5:0)};
  }).sort((a,b)=>b.score-a.score);
  const clientId=scores[0]?.score>=5&&scores[0].score>(scores[1]?.score||0)?scores[0].id:"";
  if(!clientId) warnings.push("Client is not an unambiguous match. Choose the billing client manually.");
  const projectHint=field(/^(?:project(?:\s+(?:name|code|ref))?)\s*[:#]\s*(.*)$/i);
  const notes=field(/^notes?\s*:\s*(.*)$/i);
  const terms=field(/^(?:payment\s+terms|terms(?:\s+and\s+conditions)?)\s*:\s*(.*)$/i);
  const candidates=projects.filter(p=>p.client_id===clientId);
  const exactProject=projectHint?candidates.filter(p=>key(p.code)===key(projectHint)||key(p.title)===key(projectHint)):[];
  const matches=clientId && (projectHint||lines.length) ? detectProjects({lines:lines as InvoiceLineData[],notes:[notes,projectHint].filter(Boolean).join("\n"),total:printedTotal||0,subtotal:subtotal||0},clientId,candidates):[];
  const projectIds=exactProject.length===1?[exactProject[0].id]:matches.filter(m=>m.score>=0.65).map(m=>m.projectId);
  if(!projectIds.length) warnings.push("Project not auto-selected. Review and link it in the editor if applicable.");
  return {number:cleanNumber,issueDate,dueDate,currency,fxRate:currency==="INR"?1:fx?Number(fx):null,clientId,projectIds,customer,lines,printedTotal,taxMode,gstRate,discountType,discountValue,otherCharges,tdsPct,roundOff:/^round\s*off\b/im.test(text),notes,terms,declaration:field(/^declaration\s*:\s*(.*)$/i),placeOfSupply:field(/^place of supply\s*:\s*(.*)$/i),warnings:[...new Set(warnings)]};
}
