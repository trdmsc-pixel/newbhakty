import { romanHindi } from "../../lib/ai/romanHindi.js";
export function asksForStudioInvoiceDraft(input:string){
  const q=romanHindi(input).trim();
  return /\binvoices?\b/i.test(q) && /\b(?:create|draft|prepare|make|banao|bana|banado|banayein)\b/i.test(q)
    && !/^\s*(?:how|what|why|which|should|show|list|find)\b/i.test(q)
    && !/\b(?:send|issue|bhejo|bhej)\b/i.test(q.replace(/\b(?:do not|don.t|never|without)\s+(?:send|issue)(?:ing)?\b/gi,""));
}
export function studioInvoiceAmounts(q:string){
  const amounts=new Set<number>();
  const re=/(?:₹|\$|€|£|INR\b|USD\b|EUR\b|GBP\b|AED\b|AUD\b|CAD\b|SGD\b|JPY\b|CHF\b|\bRs\.?\s*)\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?|(?<![\w-])(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?\s*(?:INR\b|USD\b|EUR\b|GBP\b|AED\b|AUD\b|CAD\b|SGD\b|JPY\b|CHF\b|rupees?\b|dollars?\b|rupay[ae]s?\b|rs\b)|\b(?:amount|rate|fee|total)\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakh\b|lac\b)?/giu;
  for(const m of q.matchAll(re)){
    const raw=m[1]||m[3]||m[5],scale=(m[2]||m[4]||m[6]||"").toLowerCase();
    const n=Number(raw.replaceAll(",",""))*(scale==="k"?1000:scale?100000:1);
    if(Number.isFinite(n)&&n>0)amounts.add(n);
  }
  return amounts;
}
export type StudioInvoiceCurrency = "INR" | "USD" | "EUR" | "GBP" | "AED" | "AUD" | "CAD" | "SGD" | "JPY" | "CHF";
const currencyLabels = /(?:₹|\$|€|£|\b(?:INR|USD|EUR|GBP|AED|AUD|CAD|SGD|JPY|CHF|rupees?|dollars?|rupay[ae]s?|Rs\.?)\b)/giu;
const currencyFor = (token:string):StudioInvoiceCurrency => {
  const t=token.toUpperCase().replace(".", "");
  if (t==="₹"||t==="RS"||t.startsWith("RUPEE")||t.startsWith("RUPAY")) return "INR";
  if (t==="$"||t.startsWith("DOLLAR")) return "USD";
  if (t==="€") return "EUR";
  if (t==="£") return "GBP";
  return t as StudioInvoiceCurrency;
};
type RequestedLine={currency:StudioInvoiceCurrency;amount:number;quantity:number};
export function studioInvoiceTerms(q:string):RequestedLine[] {
  const text=romanHindi(q);
  const lines:RequestedLine[]=[];
  for(const part of text.split(/[;\n]/u)){
    const currencies=new Set([...part.matchAll(currencyLabels)].map(m=>currencyFor(m[0])));
    const amounts=[...studioInvoiceAmounts(part)];
    if(!currencies.size&&!amounts.length)continue;
    if(currencies.size!==1||amounts.length!==1)return [];
    const quantities=[...part.matchAll(/\b(?:qty|quantity)\s*[:=]?\s*(\d+(?:\.\d+)?)(?!\d|\.\d)|\b(\d+(?:\.\d+)?)\s*(?:×|[xX](?=\s|[\d$₹€£]))/giu)].map(m=>Number(m[1]||m[2]));
    const unique=new Set(quantities);
    if(unique.size!==1||quantities[0]<0.01||quantities[0]>1000)return [];
    if(quantities[0]!==1&&/\b(?:grand\s+total|total|subtotal|all\s+for|combined)\b/iu.test(part))return [];
    lines.push({currency:[...currencies][0],amount:amounts[0],quantity:quantities[0]});
  }
  return new Set(lines.map(l=>l.currency)).size===1?lines:[];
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
export function proposeOnlyRequestedDraft(actions:unknown,terms:RequestedLine[],clientName?:string){
  if(!Array.isArray(actions)||!terms.length) return [];
  const currency=terms[0].currency;
  for(const action of actions){
    const args=action?.args;
    if(action?.tool!=="create_invoice"||!args||
      (clientName&&String(args.client_name||"").toLowerCase()!==clientName.toLowerCase())||
      (args.currency!==undefined&&args.currency!==currency)||
      !Array.isArray(args.lines)||args.lines.length!==terms.length) continue;
    const remaining=[...terms];
    const verified=[];
    for(const line of args.lines){
      const candidates=remaining.map((term,index)=>({term,index})).filter(({term})=>
        line?.amount===term.amount && (line?.quantity===undefined||line.quantity===term.quantity));
      if(!candidates.length||new Set(candidates.map(({term})=>term.quantity)).size!==1)break;
      const term=remaining.splice(candidates[0].index,1)[0];
      verified.push({...line,amount:term.amount,quantity:term.quantity});
    }
    if(!remaining.length)return [{...action,args:{...args,currency,lines:verified}}];
  }
  return [];
}
