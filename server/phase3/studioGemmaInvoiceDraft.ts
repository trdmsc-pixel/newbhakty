import { romanHindi } from "../../lib/ai/romanHindi.js";
export function asksForStudioInvoiceDraft(input:string){
  const q=romanHindi(input).trim();
  return /\binvoices?\b/i.test(q) && /\b(?:create|draft|prepare|make|banao|bana|banado|banayein)\b/i.test(q)
    && !/^\s*(?:how|what|why|which|should|show|list|find)\b/i.test(q)
    && !/\b(?:send|issue|bhejo|bhej)\b/i.test(q.replace(/\b(?:do not|don.t|never|without)\s+(?:send|issue)(?:ing)?\b/gi,""));
}
export function studioInvoiceAmounts(q:string){
  const amounts=new Set<number>();
  const re=/(?:₹|\$|€|£|INR\b|USD\b|EUR\b|GBP\b|\bRs\.?\s*)\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?|(?<![\w-])(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?\s*(?:INR\b|USD\b|EUR\b|GBP\b|rupees?\b|dollars?\b|rupaye\b|rs\b)|\b(?:amount|rate|fee|total)\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?/giu;
  for(const m of q.matchAll(re)){
    const raw=m[1]||m[3]||m[5],scale=(m[2]||m[4]||m[6]||"").toLowerCase();
    const n=Number(raw.replaceAll(",",""))*(scale==="k"?1000:scale?100000:1);
    if(Number.isFinite(n)&&n>0)amounts.add(n);
  }
  return amounts;
}
const normalize=(s:string)=>" "+s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim()+" ";
export function matchStudioInvoiceClient<T extends {name?:unknown;organisation?:unknown}>(question:string,clients:T[]){
  const q=normalize(question);
  const candidates=clients.filter(client=>{
    const name=String(client.name??""),org=String(client.organisation??"");
    return [name,org,...Array.from(name.matchAll(/\(([^()]+)\)/g),m=>m[1])].some(v=>v.trim().length>=4&&q.includes(normalize(v)));
  });
  return candidates.length===1?candidates[0]:undefined;
}
export function proposeOnlyRequestedDraft(actions:unknown,amounts:Set<number>,clientName?:string){
  if(!Array.isArray(actions))return [];
  return actions.filter(a=>a?.tool==="create_invoice"&&(!clientName||typeof a.args?.client_name==="string"&&a.args.client_name.toLowerCase()===clientName.toLowerCase())
    &&Array.isArray(a.args?.lines)&&a.args.lines.length>0&&a.args.lines.every((l:any)=>typeof l?.amount==="number"&&amounts.has(l.amount))).slice(0,1);
}
