/**
 * Copilot "Command mode" — runs Studio OS by plain sentences, no AI involved.
 * Each sentence becomes the same validated tool actions the AI mode proposes
 * (shown as an Action Plan you approve, with Undo), or an instant answer.
 * Several commands can be chained with a new line, ";" or " then ".
 */
import * as chrono from "chrono-node";
import { format, isBefore, parseISO, startOfDay } from "date-fns";
import { parseQuickAdd } from "./nlParser";
import type { StudioClient, StudioGate, StudioProject, StudioTask } from "./types";

export interface CommandCtx {
  projects: StudioProject[];
  clients: StudioClient[];
  gates: StudioGate[];
  tasks: StudioTask[];
  now?: Date;
}

export type ToolAction = { tool: string; args: Record<string, any> };
export type CommandResult =
  | { kind: "actions"; actions: ToolAction[]; notes: string[] }
  | { kind: "answer"; text: string; pending?: string }
  | { kind: "unknown"; text: string };

/**
 * Turns natural phrasings into the canonical commands the parsers expect:
 * "please create a new client called Nova Foods" → "add client Nova Foods",
 * "make an invoice for CompoSecure …" → "invoice CompoSecure …", "I need to call Ravi" → "add task call Ravi".
 */
export function canonical(input: string): string {
  let s = input.trim().replace(/^(please|pls|kindly|can you|could you|would you|hey|ok|okay|copilot)[,!\s]+/i, "").replace(/^(please|pls)\s+/i, "");
  const VERB = "(?:create|make|add|start|set\\s*up|open|register|raise|generate|draft|prepare|book|log|new)";
  const NOUN: [string, string][] = [
    ["(?:client|customer|brand)", "add client"],
    ["(?:project|job|production)", "new project"],
    ["(?:task|todo|to-do|reminder)", "add task"],
    ["(?:invoice|bill|tax invoice)", "invoice"],
    ["(?:stage|gate|step|phase)", "add stage"],
    ["(?:contact|contact person)", "add contact"],
  ];
  for (const [noun, canon] of NOUN) {
    const re = new RegExp(`^(?:i\\s+(?:want|need|would like)\\s+to\\s+)?(?:${VERB}\\s+)?(?:a|an|the|one|me\\s+an?)?\\s*(?:new\\s+)?${noun}\\b[:\\s,-]*(?:(?:called|named|titled|for|with name)\\s+(?=\\S))?`, "i");
    const m = s.match(re);
    if (m && (m[0].match(new RegExp(VERB, "i")) || /\bnew\b/i.test(m[0]) || canon === "invoice" || /^\s*(client|task|todo|project)\b/i.test(s))) {
      const rest = s.slice(m[0].length).trim();
      // "invoice for X" keeps "for" out of the client name; projects keep "… for <client>".
      return `${canon} ${rest}`.trim();
    }
  }
  if (/^(bill|charge)\s+/i.test(s)) return s.replace(/^(bill|charge)\s+/i, "invoice ");
  if (/^i\s+(?:need|have|must|should)\s+to\s+/i.test(s)) return s.replace(/^i\s+(?:need|have|must|should)\s+to\s+/i, "add task ");
  return s;
}

/** Follow-up prompts when a command is missing its details (the next message completes it). */
const ASK: Record<string, string> = {
  "add client": "What's the client called? You can add contact, email, phone, GSTIN — e.g. “Nova Foods, contact Ravi ravi@nova.in +91 98100 12345”.",
  "new project": "What's the project called and who is it for? e.g. “Diwali launch film for CompoSecure, ad film, deadline 20 Dec”.",
  "add task": "What's the task? e.g. “send storyboard to client #COM friday !high 2h”.",
  invoice: "Who is it for and how much? e.g. “CompoSecure $2500 for Tokenisation extended cut, tds 10%”.",
  "add stage": "Which stage and project? e.g. “Colour grade to COM after G5, 3 days”.",
  "add contact": "Who, and for which client? e.g. “Priya priya@composecure.com to CompoSecure”.",
};

const CURRENCIES: [RegExp, string][] = [
  [/\$|\busd\b|dollars?/i, "USD"],
  [/€|\beur\b|euros?/i, "EUR"],
  [/£|\bgbp\b|pounds?/i, "GBP"],
  [/\baed\b|dirhams?/i, "AED"],
  [/\bsgd\b/i, "SGD"],
  [/\baud\b/i, "AUD"],
  [/\bcad\b/i, "CAD"],
  [/₹|\binr\b|\brs\.?\b|rupees?|\blakh|\blac\b|\bcr\b|crore/i, "INR"],
];

const AMOUNT_RE = /(₹|\$|€|£|rs\.?\s*|inr\s*|usd\s*)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|l|lakh|lac|lakhs|cr|crore|m|mn|million)?\b/gi;
/** The money amount in a phrase: one with a currency or unit wins, else the last number ("Episode 4 1.5L" → 150000). */
export function pickAmount(seg: string): { value: number; text: string } | null {
  const all = [...seg.matchAll(AMOUNT_RE)].filter((m) => m[2]);
  if (!all.length) return null;
  const m = all.find((x) => x[1] || x[3]) || all[all.length - 1];
  const v = parseAmount(m[0]);
  return v ? { value: v, text: m[0] } : null;
}

/** "1.5L", "50k", "₹2,50,000", "$2500", "3 lakh" → number */
export function parseAmount(s: string): number | null {
  const m = s.match(/(?:₹|\$|€|£|rs\.?\s*|inr\s*|usd\s*)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|l|lakh|lac|lakhs|cr|crore|m|mn|million)?\b/i);
  if (!m) return null;
  let n = parseFloat(m[1].replace(/,/g, ""));
  const u = (m[2] || "").toLowerCase();
  if (u === "k" || u === "thousand") n *= 1e3;
  else if (["l", "lakh", "lac", "lakhs"].includes(u)) n *= 1e5;
  else if (u === "cr" || u === "crore") n *= 1e7;
  else if (["m", "mn", "million"].includes(u)) n *= 1e6;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}
const currencyOf = (s: string) => CURRENCIES.find(([re]) => re.test(s))?.[1];

function dateIn(s: string, now: Date): string | undefined {
  const r = chrono.parse(s, now, { forwardDate: true })[0];
  return r ? format(r.start.date(), "yyyy-MM-dd") : undefined;
}

/** A project mentioned by code (#COM / ARC) or clearly by title. */
function findProject(text: string, projects: StudioProject[]): StudioProject | undefined {
  const live = projects.filter((p) => !(p as any).archived_at);
  const codeHit = live
    .filter((p) => new RegExp(`(^|[^A-Za-z0-9])#?${p.code.replace(/[^A-Za-z0-9]/g, "")}(?![A-Za-z0-9])`, "i").test(text))
    .sort((a, b) => b.code.length - a.code.length)[0];
  if (codeHit) return codeHit;
  const lower = text.toLowerCase();
  return live
    .filter((p) => p.title.length >= 5 && lower.includes(p.title.toLowerCase().split(/\s+[—-]\s+/)[0].trim()))
    .sort((a, b) => b.title.length - a.title.length)[0];
}

/** The client whose name / organisation appears in the text (longest match wins). */
function findClient(text: string, clients: StudioClient[]): StudioClient | undefined {
  const lower = ` ${text.toLowerCase()} `;
  let best: { c: StudioClient; len: number } | undefined;
  for (const c of clients) {
    for (const n of [c.name, c.organisation]) {
      const k = (n || "").toLowerCase().trim();
      if (k.length < 3) continue;
      const parts = [...k.split(/\s*\/\s*/), ...k.split(/\s*[()]\s*/)].map((x) => x.trim()).filter((x) => x.length >= 3);
      for (const part of [k, ...parts]) {
        if (lower.includes(part) && (!best || part.length > best.len)) best = { c, len: part.length };
      }
    }
  }
  return best?.c;
}

const PROJECT_STATUS: [RegExp, string][] = [
  [/\bon[\s-]?hold\b|\bhold\b|\bpause[d]?\b/i, "on_hold"],
  [/\bactive\b|\bin production\b|\bconfirmed\b|\bgo live\b/i, "active"],
  [/\bdelivered\b/i, "delivered"],
  [/\bpaid\b/i, "paid"],
  [/\blost\b|\bcancel(?:led|ed)?\b/i, "lost"],
  [/\bparked\b/i, "parked"],
  [/\bquoted\b|\bquote sent\b/i, "quoted"],
  [/\blead\b/i, "lead"],
];
const GATE_STATUS: [RegExp, string][] = [
  [/\bapproved?\b|\bsigned off\b|\bcomplete[d]?\b|\bdone\b|\bfinished\b/i, "approved"],
  [/\bwaiting\b|\bsent for (?:approval|review)\b|\bwith client\b|\bin review\b|\breview\b/i, "waiting_on_client"],
  [/\brevis(?:ing|ion)s?\b|\bchanges?\b/i, "revising"],
  [/\bskip(?:ped)?\b/i, "skipped"],
  [/\bin work\b|\bstart(?:ed)?\b|\bbegin\b|\bworking on\b|\bin progress\b/i, "in_work"],
  [/\bnot started\b|\breset\b/i, "not_started"],
];
const TASK_STATUS: [RegExp, string][] = [
  [/\bdone\b|\bcomplete[d]?\b|\bfinish(?:ed)?\b|\bclose[d]?\b/i, "done"],
  [/\bin progress\b|\bstart(?:ed)?\b|\bworking\b/i, "in_progress"],
  [/\bwaiting\b|\bon client\b/i, "waiting_on_client"],
  [/\breview\b/i, "in_review"],
  [/\brevis(?:e|ing)\b/i, "revising"],
  [/\bbacklog\b/i, "backlog"],
  [/\btodo\b|\bto do\b|\breopen\b/i, "todo"],
];
const PRIORITY = (s: string) => (/\burgent\b|!urgent/i.test(s) ? "urgent" : /\bhigh\b|!high|\bimportant\b/i.test(s) ? "high" : /\blow\b|!low/i.test(s) ? "low" : undefined);
const PROJECT_TYPE: [RegExp, string][] = [
  [/music video/i, "music_video"],
  [/\btrailer|teaser/i, "trailer"],
  [/\bseries|episodes?\b/i, "series"],
  [/\breel|shorts?\b|social\b/i, "reel"],
  [/\bexplainer\b/i, "explainer"],
  [/\binternal\b/i, "internal"],
  [/\bown film|feature\b/i, "own_film"],
  [/\bad film|commercial|tvc|brand film|\bad\b/i, "ad_film"],
];

function newCode(title: string, projects: StudioProject[]) {
  const words = title.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  let base = (words.length >= 2 ? words.slice(0, 3).map((w) => w[0]).join("") : (words[0] || "PRJ").slice(0, 3)).slice(0, 4);
  if (base.length < 2) base = (base + "X").slice(0, 2);
  const taken = new Set(projects.map((p) => p.code.toUpperCase()));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 99; i++) if (!taken.has(`${base}${i}`.slice(0, 5))) return `${base}${i}`.slice(0, 5);
  return base;
}

// ───────────────────────────────────────────── parsers (one sentence each)

type Parsed = ToolAction[] | { answer: string; pending?: string } | null;

type ParsedOut = Parsed | { answer: string; pending?: string };

function parseOne(raw: string, c: CommandCtx): ParsedOut {
  const s = canonical(raw.trim().replace(/[.]+$/, ""));
  const now = c.now || new Date();
  if (!s) return null;
  // A bare intent ("create a new client") → ask for the details; the reply completes it.
  const bare = Object.keys(ASK).find((k) => s.toLowerCase() === k);
  if (bare) return { answer: ASK[bare], pending: bare };

  // Mail
  if (/\b(fetch|check|sync|get|pull|refresh|load)\b.*\b(mails?|emails?|inbox|gmail)\b/i.test(s) || /^(new )?(mails?|emails?)\??$/i.test(s)) {
    return [{ tool: "sync_mail", args: {} }];
  }

  // Payments: "received 50k on INV-45790 via UPI"
  const invNo = s.match(/\b((?:CN-)?[A-Z]{2,5}-?\d{3,7}[A-Z0-9-]*)\b/i);
  if (invNo && /\b(record|received?|got|log|payment|paid)\b/i.test(s) && !/\binvoice for\b/i.test(s)) {
    const withoutNo = s.replace(invNo[0], " ");
    const amount = parseAmount(withoutNo);
    if (!amount) return { answer: `How much was received on ${invNo[1].toUpperCase()}? e.g. “received 50k on ${invNo[1].toUpperCase()} via UPI”.` };
    const method = (withoutNo.match(/\b(upi|neft|imps|rtgs|bank transfer|bank|wise|paypal|card|cash|cheque|check)\b/i) || [])[1];
    const ref = (withoutNo.match(/\b(?:ref(?:erence)?|utr)[:\s#]*([A-Za-z0-9-]{4,})/i) || [])[1];
    return [{ tool: "record_payment", args: { invoice_number: invNo[1].toUpperCase(), amount, ...(method ? { method: /bank|neft|imps|rtgs/i.test(method) ? "Bank transfer" : method.length <= 4 ? method.toUpperCase() : method[0].toUpperCase() + method.slice(1) } : {}), ...(ref ? { reference: ref } : {}), ...(dateIn(withoutNo.replace(/\d[\d,.]*\s*(k|l|lakh|cr)?/gi, ""), now) ? { paid_on: dateIn(withoutNo.replace(/\d[\d,.]*\s*(k|l|lakh|cr)?/gi, ""), now) } : {}) } }];
  }

  // Invoices: "invoice CompoSecure $2500 for Tokenisation extended cut, tds 10%, no gst"
  if (/\binvoice\b/i.test(s) && !/\b(unpaid|outstanding|overdue|list|show)\b/i.test(s)) {
    const project = findProject(s, c.projects);
    const client = findClient(s, c.clients) || (project ? c.clients.find((x) => x.id === project.client_id) : undefined);
    if (!client && !project) return { answer: `Which client or project is the invoice for? e.g. “CompoSecure $2500 for Tokenisation extended cut”.${c.clients.length ? ` Clients: ${c.clients.slice(0, 8).map((x) => x.name).join(", ")}${c.clients.length > 8 ? "…" : ""}` : ""}`, pending: s };
    const currency = currencyOf(s);
    const tds = (s.match(/\btds\s*(\d{1,2}(?:\.\d+)?)\s*%?/i) || [])[1];
    const noGst = /\b(no|without|zero|0%?)\s*gst\b|\bgst\s*(none|no|0)\b/i.test(s);
    const due = (s.match(/\b(?:due|net)\s*(?:in\s*)?(\d{1,3})\s*days?\b/i) || [])[1];
    // Items: "A $1000 + B $500" or one item "for <scope>"
    const body = s.replace(/^.*?\binvoice\b/i, "").replace(/\btds\s*\d+(\.\d+)?\s*%?/gi, "").replace(/\b(no|without)\s*gst\b|\bgst\s*\w+/gi, "").replace(/\b(?:due|net)\s*(?:in\s*)?\d+\s*days?\b/gi, "");
    const segs = body.split(/\s\+\s|;|\band\b(?=[^,]*\d)/i).map((x) => x.trim()).filter(Boolean);
    const lines: { name: string; amount: number }[] = [];
    for (const seg of segs) {
      const picked = pickAmount(seg);
      if (!picked) continue;
      const amount = picked.value;
      let name = seg
        .replace(picked.text, " ")
        .replace(/\b(usd|inr|eur|gbp|aed|dollars?|rupees?)\b/gi, " ")
        .replace(/^\s*(for|of|to|on)\s+/i, "");
      if (client) {
        const names = [client.name, client.organisation, ...String(client.name).split(/\s*[/()]\s*/), ...String(client.organisation || "").split(/\s*[/()]\s*/)].map((x) => (x || "").trim()).filter((x) => x.length >= 3).sort((x, y) => y.length - x.length);
        for (const n of names) name = name.replace(new RegExp(`(^|\\b)${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\b|$)`, "i"), " ");
      }
      if (project) name = name.replace(new RegExp(`#?\\b${project.code}\\b`, "i"), " ");
      for (let i = 0; i < 4; i++) name = name.replace(/^\s*(?:(?:for|of|to|on|at|worth)\s+|[-—,:]\s*)/i, "").replace(/\s{2,}/g, " ").replace(/^[,\s-]+|[,\s-]+$/g, "").trim();
      lines.push({ name: name || project?.title || "Professional services", amount });
    }
    if (!lines.length) return { answer: `How much, and for what? e.g. “$2500 for Tokenisation extended cut” (add “tds 10%”, “no gst” or more items with “+”).`, pending: s };
    return [
      {
        tool: "create_invoice",
        args: {
          ...(client ? { client_name: client.name } : {}),
          ...(project ? { project_code: project.code } : {}),
          lines,
          ...(currency ? { currency } : {}),
          ...(noGst ? { gst: "none" } : {}),
          ...(tds ? { tds_pct: Number(tds) } : {}),
          ...(due ? { due_in_days: Number(due) } : {}),
        },
      },
    ];
  }

  // Add a contact to an existing client: "add contact Priya priya@x.com to CompoSecure"
  const contact = s.match(/^(?:add|new)\s+contact\s+(.+?)\s+(?:to|for|at)\s+(.+)$/i);
  if (contact) {
    const client = findClient(contact[2], c.clients);
    if (!client) return { answer: `I can't find the client “${contact[2]}”. Add it first: “add client ${contact[2]}”.` };
    const email = (contact[1].match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0];
    const phone = (contact[1].match(/\+?\d[\d\s-]{8,}\d/) || [])[0];
    const name = contact[1].replace(email || "", "").replace(phone || "", "").replace(/[,<>()]/g, " ").replace(/\s+/g, " ").trim();
    return [{ tool: "update_client", args: { client_name: client.name, add_contact: { name: name || email || "Contact", ...(email ? { email } : {}), ...(phone ? { phone: phone.replace(/\s+/g, " ") } : {}) } } }];
  }

  // New client: "add client Nova Foods, contact Ravi ravi@nova.in +91 98…, gstin 27ABCDE1234F1Z5, Mumbai"
  const nc = s.match(/^(?:add|create|new)\s+(?:a\s+)?client:?\s+(.+)$/i);
  if (nc) {
    const rest = nc[1];
    const email = (rest.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0];
    const phone = (rest.match(/\+?\d[\d\s-]{8,}\d/) || [])[0];
    const gstin = (rest.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/i) || [])[0];
    const contactName = (rest.match(/\bcontact(?: person)?:?\s+([A-Za-z][A-Za-z .'-]{1,40}?)(?=\s*(?:[,<(]|\S+@|\+?\d|$))/i) || [])[1];
    const name = rest.split(/,|\bcontact\b|\bwith\b|[\w.+-]+@|\bgstin\b|\+?\d{6,}/i)[0].trim().replace(/^["“]|["”]$/g, "");
    const country = (rest.match(/\b(india|usa|united states|uk|united kingdom|uae|dubai|singapore|canada|australia|germany)\b/i) || [])[1];
    if (!name) return { answer: ASK["add client"], pending: "add client" };
    return [{ tool: "create_client", args: { name, ...(contactName ? { contact_name: contactName.trim() } : {}), ...(email ? { email } : {}), ...(phone ? { phone: phone.replace(/\s+/g, " ") } : {}), ...(gstin ? { gstin: gstin.toUpperCase() } : {}), ...(country ? { country: /usa|united states/i.test(country) ? "United States" : /uk|united kingdom/i.test(country) ? "United Kingdom" : /uae|dubai/i.test(country) ? "United Arab Emirates" : country[0].toUpperCase() + country.slice(1).toLowerCase() } : {}) } }];
  }

  // Add a stage: "add stage Colour grade to COM after G5, 3 days, client approval"
  const st = s.match(/^(?:add|insert|new)\s+(?:a\s+)?(?:stage|gate|step|phase):?\s+(.+?)\s+(?:to|in|for|on)\s+(.+)$/i);
  if (st) {
    const project = findProject(st[2], c.projects);
    if (!project) return { answer: `Which project? I couldn't find “${st[2]}”.` };
    const after = (st[2].match(/\bafter\s+(G\d+)\b/i) || [])[1];
    const days = (st[2].match(/(\d+(?:\.\d+)?)\s*(?:working\s*)?days?\b/i) || [])[1];
    return [{ tool: "add_gate", args: { project_code: project.code, name: st[1].replace(/^["“]|["”]$/g, "").trim(), ...(after ? { after_gate_code: after.toUpperCase() } : {}), ...(days ? { estimate_days: Number(days) } : {}), ...(/\bclient approv/i.test(st[2]) ? { needs_client_approval: true } : {}) } }];
  }

  // New project: "new project Diwali launch film for Nova Foods, trailer, deadline 20 Dec, code NOVA"
  const np = s.match(/^(?:new|create|add|start)\s+(?:a\s+)?project:?\s+(.+)$/i);
  if (np) {
    const rest = np[1];
    const forIdx = rest.search(/\s+for\s+/i);
    const title = (forIdx > 0 ? rest.slice(0, forIdx) : rest.split(",")[0]).replace(/^["“]|["”]$/g, "").trim();
    const client = findClient(forIdx > 0 ? rest.slice(forIdx) : rest, c.clients);
    if (!client) return { answer: `Who is “${title}” for? Reply with the client name${c.clients.length ? ` (${c.clients.slice(0, 6).map((x) => x.name).join(", ")}…)` : ""}. New client? Say “add client <name>” first.`, pending: `new project ${title} for` };
    const code = ((rest.match(/\bcode\s+([A-Za-z0-9]{2,5})\b/i) || [])[1] || newCode(title, c.projects)).toUpperCase();
    const type = PROJECT_TYPE.find(([re]) => re.test(rest))?.[1];
    const deadline = /\b(deadline|due|by|deliver(?:y)?)\b/i.test(rest) ? dateIn(rest.replace(/^.*?\b(deadline|due|by|deliver(?:y)?)\b/i, ""), now) : undefined;
    return [{ tool: "create_or_update_project", args: { project_code: code, title, client_name: client.name, status: PROJECT_STATUS.find(([re]) => re.test(rest))?.[1] || "lead", ...(type ? { type, template: type === "music_video" ? "music_video" : type === "internal" ? "internal" : "film" } : {}), ...(deadline ? { hard_deadline: deadline } : {}) } }];
  }

  // Tasks by key: "COM-14 done", "start JOS-2 and COM-10", "JOS-3 due friday high"
  const keys = [...s.matchAll(/\b([A-Z][A-Z0-9]{1,5}-\d{1,4})\b/gi)].map((m) => m[1].toUpperCase()).filter((k) => c.tasks.some((t) => t.key.toUpperCase() === k));
  if (keys.length) {
    const status = TASK_STATUS.find(([re]) => re.test(s))?.[1];
    const due = /\b(due|by|deadline)\b/i.test(s) ? dateIn(s.replace(/^.*?\b(due|by|deadline)\b/i, ""), now) : undefined;
    const doDate = /\b(do|work on( it)?|schedule)\b/i.test(s) && !due ? dateIn(s, now) : undefined;
    const priority = PRIORITY(s);
    const nowFlag = /\b(add to|put in|move to) now\b/i.test(s) ? true : /\b(remove from|take out of) now\b/i.test(s) ? false : undefined;
    const est = (s.match(/(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\b/i) || [])[1];
    const patch = { ...(status ? { status } : {}), ...(due ? { due_date: due } : {}), ...(doDate ? { do_date: doDate } : {}), ...(priority ? { priority } : {}), ...(nowFlag !== undefined ? { is_in_now: nowFlag } : {}), ...(est ? { estimate_hours: Number(est) } : {}) };
    if (Object.keys(patch).length) return [{ tool: "update_tasks", args: { updates: keys.map((task_key) => ({ task_key, ...patch })) } }];
  }

  // Stage status: "COM first draft approved", "COM G7 sent for approval", "JOS G2 estimate 4 days"
  const proj = findProject(s, c.projects);
  if (proj) {
    const gates = c.gates.filter((g) => g.project_id === proj.id);
    const gCode = (s.match(/\b(G\d{1,2})\b/i) || [])[1];
    const lower = s.toLowerCase();
    const gate = gCode
      ? gates.find((g) => g.code.toUpperCase() === gCode.toUpperCase())
      : gates.filter((g) => g.name.length >= 3 && lower.includes(g.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0] ||
        gates.find((g) => g.name.split(/\s+/).some((w) => w.length >= 5 && lower.includes(w.toLowerCase())));
    if (gate && !/\b(project status|status to)\b/i.test(s)) {
      const nameWords = gate.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      const cleaned = s.split(/\s+/).filter((w) => !nameWords.some((n) => w.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(n.slice(0, 5)))).join(" ");
      const status = GATE_STATUS.find(([re]) => re.test(cleaned))?.[1];
      const est = (s.match(/(?:estimate|takes?|needs?)\s*(\d+(?:\.\d+)?)\s*(?:working\s*)?days?/i) || [])[1];
      const round = (s.match(/\b(?:revision|round)\s*(\d{1,2})\b/i) || [])[1];
      if (status || est || round) return [{ tool: "update_gate", args: { project_code: proj.code, gate_code: gate.code, ...(status ? { status } : {}), ...(est ? { estimate_days: Number(est) } : {}), ...(round ? { revision_round: Number(round) } : {}) } }];
    }
    // Project fields: status / priority / deadline / promise
    const status = PROJECT_STATUS.find(([re]) => re.test(s.replace(proj.title, " ")))?.[1];
    const prio = (s.match(/\b(p[123])\b/i) || [])[1]?.toLowerCase() || (/\b(urgent|top priority)\b/i.test(s) ? "p1" : undefined);
    const deadline = /\b(deadline|hard deadline|due)\b/i.test(s) ? dateIn(s.replace(/^.*?\b(deadline|due)\b/i, ""), now) : undefined;
    const promised = /\b(promise[d]?|promised date|eta)\b/i.test(s) ? dateIn(s.replace(/^.*?\b(promise[d]?|eta)\b/i, ""), now) : undefined;
    const isTaskish = /^(add|create|new|remind|todo|task)\b/i.test(s);
    if (!isTaskish && (status || prio || deadline || promised)) {
      return [{ tool: "create_or_update_project", args: { project_code: proj.code, ...(status ? { status } : {}), ...(prio ? { priority: prio } : {}), ...(deadline ? { hard_deadline: deadline } : {}), ...(promised ? { promised_date: promised } : {}) } }];
    }
    // Questions about one project
    if (/^(status|how is|how's|what'?s up with|update on|show)\b/i.test(s) || /\?$/.test(s)) {
      const cur = gates.find((g) => g.id === proj.current_gate_id);
      const open = c.tasks.filter((t) => t.project_id === proj.id && t.status !== "done" && !(t as any).archived_at);
      return {
        answer: `**${proj.code} · ${proj.title}**\n- Status: ${proj.status.replace(/_/g, " ")} · health ${String(proj.health || "on_track").replace(/_/g, " ")}\n- Stage: ${cur ? `${cur.code} ${cur.name} (${cur.status.replace(/_/g, " ")})` : "—"}\n- Forecast: ${proj.forecast_date || "—"}${proj.hard_deadline ? ` · deadline ${proj.hard_deadline}` : ""}\n- Open tasks: ${open.length}${open.slice(0, 5).map((t) => `\n  - ${t.key} ${t.title}${t.due_date ? ` · due ${t.due_date}` : ""}`).join("")}`,
      };
    }
  }

  // New task: "add task send storyboard to client #COM friday !high 2h", "remind me to call Ravi tomorrow"
  const nt = s.match(/^(?:add|create|new)\s+(?:a\s+)?(?:task|todo|to-do)s?:?\s+(.+)$/i) || s.match(/^(?:task|todo|to-do):\s*(.+)$/i) || s.match(/^remind me to\s+(.+)$/i);
  if (nt) {
    const q = parseQuickAdd(nt[1], c.projects, c.gates, now);
    const project = q.projectCode ? c.projects.find((p) => p.code === q.projectCode) : findProject(nt[1], c.projects);
    const gate = q.gateId ? c.gates.find((g) => g.id === q.gateId) : undefined;
    return [{ tool: "create_tasks", args: { tasks: [{ title: q.title, ...(project ? { project_code: project.code } : {}), ...(gate ? { gate_code: gate.code } : {}), ...(q.dueDate ? { due_date: q.dueDate } : {}), ...(q.priority !== "normal" ? { priority: q.priority } : {}), estimate_hours: q.estimateHours, type: q.type === "reply_owed" ? "follow_up" : q.type } ] } }];
  }

  // Quick answers
  const today = format(now, "yyyy-MM-dd");
  const open = c.tasks.filter((t) => t.status !== "done" && !(t as any).archived_at);
  const code = (t: StudioTask) => c.projects.find((p) => p.id === t.project_id)?.code || "";
  const row = (t: StudioTask) => `- ${t.key} ${t.title}${t.due_date ? ` · due ${t.due_date}` : ""}${code(t) ? ` · ${code(t)}` : ""}`;
  if (/\boverdue\b|\blate tasks\b/i.test(s) && !/invoice/i.test(s)) {
    const list = open.filter((t) => t.due_date && isBefore(parseISO(t.due_date), startOfDay(now)));
    return { answer: list.length ? `**${list.length} overdue**\n${list.slice(0, 15).map(row).join("\n")}` : "Nothing overdue." };
  }
  if (/\b(today|my day|due today|what'?s due|focus)\b/i.test(s)) {
    const list = open.filter((t) => t.is_in_now || t.due_date === today || t.do_date === today);
    return { answer: list.length ? `**Today (${list.length})**\n${list.slice(0, 15).map(row).join("\n")}` : "Nothing scheduled for today." };
  }
  if (/\b(at risk|late projects|behind)\b/i.test(s)) {
    const list = c.projects.filter((p) => ["at_risk", "late"].includes(String(p.health)) && !["delivered", "paid", "lost", "parked"].includes(p.status));
    return { answer: list.length ? list.map((p) => `- **${p.code}** ${p.title} · ${String(p.health).replace(/_/g, " ")}${p.hard_deadline ? ` · deadline ${p.hard_deadline}` : ""}`).join("\n") : "No projects at risk." };
  }
  if (/^(list|show)\s+(clients|all clients)\b/i.test(s)) return { answer: c.clients.slice(0, 40).map((x) => `- ${x.name}${x.organisation && x.organisation !== x.name ? ` (${x.organisation})` : ""}`).join("\n") || "No clients yet." };
  if (/^(list|show)\s+(active )?projects\b/i.test(s)) {
    const list = c.projects.filter((p) => !["delivered", "paid", "lost", "parked"].includes(p.status));
    return { answer: list.map((p) => `- **${p.code}** ${p.title} · ${p.status.replace(/_/g, " ")}`).join("\n") || "No active projects." };
  }
  if (/^(help|commands|what can you do|\?)$/i.test(s)) return { answer: HELP };

  return null;
}

export const HELP = `**Command mode** runs Studio OS from plain sentences. No AI, instant, and every change shows as a plan you approve (with Undo).

**Tasks**
- add task send storyboard to client #COM friday !high 2h
- remind me to call Ravi tomorrow
- COM-14 done · start JOS-2 · JOS-3 due next monday · COM-10 add to now

**Projects**
- new project Diwali launch film for Nova Foods, trailer, deadline 20 Dec
- GAU2 on hold · JOS active · COM deadline 15 Jan · COM p1
- status COM

**Process (stages)**
- COM first draft approved · COM G7 sent for approval · JOS G2 estimate 4 days
- add stage Colour grade to COM after G5, 3 days, client approval

**Clients**
- add client Nova Foods, contact Ravi ravi@nova.in +91 98100 00000, gstin 27ABCDE1234F1Z5
- add contact Priya priya@composecure.com to CompoSecure

**Invoices & payments**
- invoice CompoSecure $2500 for Tokenisation extended cut, tds 10%
- invoice #JOS 1.5L for Episode 3 + Episode 4 1.5L
- received 50k on INV-45790 via UPI

**Mail & quick answers**
- fetch new mail
- overdue · today · projects at risk · list clients · list projects

Chain several with a new line, “;” or “then”.`;

/** Starts with a command verb or known pattern — i.e. a fresh command, not a reply to a follow-up. */
export const looksLikeCommand = (t: string) =>
  /^(please\s+)?(add|create|make|new|start|set|change|mark|move|invoice|bill|record|received?|got|fetch|check|sync|status|list|show|remind|help|overdue|today|what|how)\b/i.test(t.trim()) ||
  /^#?[A-Z][A-Z0-9]{1,5}(-\d+)?\b/.test(t.trim()) && /^#?[A-Z0-9-]+$/.test(t.trim().split(/\s+/)[0]) && t.trim().split(/\s+/)[0].length <= 8 && /[A-Z]{2}/.test(t.trim().split(/\s+/)[0]);

export function runCommand(text: string, ctx: CommandCtx, pending?: string): CommandResult {
  // Reply to a follow-up question: complete the pending command.
  const input = pending && !looksLikeCommand(text) ? `${pending} ${text}` : text;
  const parts = input.split(/\n+|;|\s+then\s+/i).map((x) => x.trim()).filter(Boolean);
  const actions: ToolAction[] = [];
  const notes: string[] = [];
  const answers: string[] = [];
  const missed: string[] = [];
  let nextPending: string | undefined;
  for (const p of parts) {
    const r = parseOne(p, ctx);
    if (!r) missed.push(p);
    else if (Array.isArray(r)) actions.push(...r);
    else {
      answers.push(r.answer);
      if (r.pending) nextPending = r.pending;
    }
  }
  if (actions.length) {
    if (missed.length) notes.push(`Didn't understand: ${missed.map((m) => `“${m}”`).join(", ")}`);
    return { kind: "actions", actions, notes: [...notes, ...answers] };
  }
  if (answers.length) return { kind: "answer", text: answers.join("\n\n") + (missed.length ? `\n\n_Didn't understand: ${missed.map((m) => `“${m}”`).join(", ")}_` : ""), pending: nextPending };
  return { kind: "unknown", text: `I couldn't turn that into a command. Try one of these, or switch to **AI mode** for free-form questions.\n\n${HELP}` };
}
