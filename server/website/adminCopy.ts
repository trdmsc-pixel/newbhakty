import { z } from "zod";

export const copyModes = ["auto","headline","body","cta","seo_title","seo_description","alt","faq","form","testimonial","film_title","film_logline"] as const;
export type CopyMode = typeof copyModes[number];
export const modelChoice = z.enum(["gemini"]).catch("gemini");
export const redactAdminPrompt = (s:string) => s
  .replace(/\b(?:Bearer\s+|(?:api[_ -]?key|token|password|secret)\s*[:=]\s*)[^\s,;]{7,}/gi,"[credential removed]")
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,"[email removed]")
  .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[credential removed]");
const guides: Record<Exclude<CopyMode,"auto">, [number,string]> = {
  headline: [85,"Name the concrete offer or outcome in one short line. Match the surrounding headline casing; no empty superlatives."],
  body: [400,"Write specific website copy in short readable sentences. Preserve facts and give each option a genuinely different angle."],
  cta: [38,"Use a short action verb and the real next step. No artificial urgency, surprise commitments or vague CTA."],
  seo_title: [60,"A unique readable title with the main topic early. No keyword stuffing. Use the studio name only if it fits."],
  seo_description: [155,"Summarize this exact page and who it serves, in natural search language. No rankings, guarantees or unverified claims."],
  alt: [125,"Describe the actual visible subject from the supplied facts only. No SEO stuffing. Ask for a description if there are no visual facts."],
  faq: [320,"Give a direct useful answer. Do not invent prices, turnaround, terms, or capabilities."],
  form: [110,"Clear, plain microcopy for this exact step. Never invent validation rules, promises, or contact details."],
  testimonial: [400,"Copyedit only the supplied real quotation. Preserve voice, facts, claims, and named entities. No substitute quote or new claim."],
  film_title: [55,"Write a short distinctive portfolio title using only the supplied film or brief. No invented client, category, or award."],
  film_logline: [320,"One or two lines explaining what the film shows, its premise or brief, and only evidenced craft or scope."],
};
export function inferCopyMode(field:string):Exclude<CopyMode,"auto"> {
  if (/testimonial|endorsement|client quote/i.test(field)) return "testimonial";
  if (/alt text|image alt/i.test(field)) return "alt";
  if (/seo|meta|search snippet/i.test(field)) return /title|heading/i.test(field) ? "seo_title" : "seo_description";
  if (/film title|portfolio title/i.test(field)) return "film_title";
  if (/logline|film description|editorial narrative/i.test(field)) return "film_logline";
  if (/faq|frequently asked/i.test(field)) return "faq";
  if (/form|validation|placeholder|auto.reply/i.test(field)) return "form";
  if (/button|\bcta\b|call to action/i.test(field)) return "cta";
  if (/heading|headline|title/i.test(field)) return "headline";
  return "body";
}
export function copyRules(field:string,mode:CopyMode|undefined,maxChars:number|undefined) {
  const intent = !mode || mode==="auto" ? inferCopyMode(field) : mode;
  const [defaultLimit,guide]=guides[intent];
  return {intent,cap:Math.min(maxChars??defaultLimit,["seo_title","seo_description","alt","cta"].includes(intent)?defaultLimit:2000),guide};
}
export function withinCopyLimit(value:string,cap:number) {
  const s=value.trim();
  if (Array.from(s).length<=cap) return s;
  const head=Array.from(s).slice(0,cap).join("");
  return head.replace(/\s+\S*$/u,"").trim()||head;
}
