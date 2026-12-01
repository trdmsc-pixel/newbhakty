/**
 * Admin Copilot — Command mode. Plain sentences → website edits, no AI.
 * Fields are found by matching your words against every setting's label and
 * section, so it covers the whole admin without hard-coded phrases.
 */
import { ALL_FIELDS, FIELD, type AdminData } from "./adminActions";

export type RawAction = { tool: string; args: any };
export type AdminCommandResult = { kind: "actions"; actions: RawAction[]; notes: string[] } | { kind: "answer"; text: string } | { kind: "unknown"; text: string };

const STOP = new Set("the a an of on in for to at my our site website homepage page please section text field setting settings value option".split(" "));
const stem = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(ing|es|s)$/, "");
const toks = (s: string) => s.split(/[\s_›/·()\-—,]+/).map(stem).filter((w) => w.length > 0 && !STOP.has(w));
const ALIASES: [RegExp, string][] = [
  [/\bheadline\b|\bheading\b|\btitle\b/gi, "headline"],
  [/\bcolou?r\b/gi, "colour"],
  [/\bbg\b/gi, "background"],
  [/\bcta\b/gi, "button"],
  [/\bwa\b|\bwhats ?app\b/gi, "whatsapp"],
  [/\bnav\b/gi, "menu"],
  [/\bclients?\b|\blogos?\b/gi, "brand"],
  [/\bphone bar\b|\bbottom bar\b/gi, "mobile bar"],
];
const alias = (s: string) => ALIASES.reduce((t, [re, to]) => t.replace(re, to), s);

interface Hit { key: string; score: number; label: string; order?: number; exact?: boolean }
/** Best matching settings for a phrase (optionally only certain field types). */
export function findFields(phrase: string, types?: string[]): Hit[] {
  const q = toks(alias(phrase));
  if (!q.length) return [];
  const exactKey = ALL_FIELDS.find((f) => f.key === phrase.trim());
  if (exactKey) return [{ key: exactKey.key, score: 9, label: `${exactKey.section} › ${exactKey.label}` }];
  const hits: Hit[] = [];
  for (const f of ALL_FIELDS) {
    if (types && !types.includes(f.type)) continue;
    const label = toks(alias(f.label));
    const ctx = [...label, ...toks(alias(f.section)), ...toks(f.key.replace(/^hp_/, ""))];
    let score = 0;
    for (const w of q) {
      if (label.includes(w)) score += 1.2;
      else if (ctx.includes(w)) score += 0.8;
      else if (ctx.some((c) => c.length >= 4 && w.length >= 4 && (c.startsWith(w) || w.startsWith(c)))) score += 0.5;
    }
    // Extra words in a label (e.g. the "B" in "Headline B line 1") count against it, so the main field wins.
    const extra = label.filter((w) => !q.includes(w)).length;
    // Ad-variant and A/B fields only win when asked for by name.
    const variant = /^hp_v_|_b_/.test(f.key) && !q.some((w) => ["brand", "epic", "variant", "b", "lane", "ab"].includes(w)) ? 0.25 : 0;
    const norm = score / q.length - extra * 0.15 - variant;
    if (score > 0) hits.push({ key: f.key, score: norm, label: `${f.section} › ${f.label}`, order: hits.length, exact: extra === 0 } as Hit);
  }
  return hits.sort((a, b) => b.score - a.score || (a.order ?? 0) - (b.order ?? 0));
}

/** A clear winner; on an exact-label tie the field earliest on the page wins (the plan card shows which). */
const pick = (hits: Hit[]) => {
  const top = hits[0];
  if (!top || top.score < 0.75) return null;
  if (!hits[1] || top.score - hits[1].score >= 0.12) return top;
  return top.exact && Math.abs(top.score - hits[1].score) < 0.001 ? top : null;
};
const choices = (hits: Hit[]) => hits.slice(0, 4).map((h) => `- ${h.label} \`${h.key}\``).join("\n");

function parseOne(raw: string, d: AdminData): RawAction[] | { answer: string } | null {
  const s = raw.trim().replace(/[.!]+$/, "");
  if (!s) return null;

  if (/^(help|commands|what can you do|\?)$/i.test(s)) return { answer: HELP };
  if (/^(publish|go live|push live|publish (all )?(the )?changes|make it live|save and publish)$/i.test(s)) return [{ tool: "publish", args: {} }];

  // FAQ: "add faq Do you work with agencies? Yes — we white-label…"  or  "add faq Q | A"
  const fq = s.match(/^add (?:a )?(?:faq|question):?\s*(.+?)(?:\?|\s\|\s)\s*(.+)$/i);
  if (fq) return [{ tool: "add_faq", args: { q: fq[1].trim().replace(/\?*$/, "?"), a: fq[2].trim() } }];

  // Selected Work: "hide project Metal Ticketing", "feature Arculus", "publish work Dhruva"
  const wk = s.match(/^(publish|show|unhide|hide|unpublish|feature|unfeature|make confidential|mark confidential|make public)\s+(?:the\s+)?(?:project|work|film|video)?\s*(.+)$/i);
  if (wk) {
    const target = wk[2].toLowerCase();
    const w = d.works.find((x) => x.title.toLowerCase() === target) || d.works.filter((x) => x.title.toLowerCase().includes(target) || target.includes(x.title.toLowerCase())).sort((a, b) => b.title.length - a.title.length)[0];
    if (w) {
      const v = wk[1].toLowerCase();
      const args: any = { title: w.title };
      if (/^(publish|show|unhide)$/.test(v)) args.published = true;
      else if (/^(hide|unpublish)$/.test(v)) args.published = false;
      else if (v === "feature") args.featured = true;
      else if (v === "unfeature") args.featured = false;
      else if (/confidential/.test(v)) args.confidential = true;
      else if (v === "make public") args.confidential = false;
      return [{ tool: "update_work", args }];
    }
  }

  // Brand logos: "hide logo Versace", "show brand Flipkart"
  const lg = s.match(/^(hide|show|remove|add back)\s+(?:the\s+)?(?:logo|brand|client logo)\s+(.+)$/i);
  if (lg) return [{ tool: "update_logo", args: { name: lg[2].trim(), visible: /^(show|add back)$/i.test(lg[1]) } }];

  // Toggles: "hide testimonials section", "turn on whatsapp bar", "disable focused layout for ad visitors"
  const tg = s.match(/^(hide|show|turn on|turn off|switch on|switch off|enable|disable|remove|add)\s+(?:the\s+)?(.+)$/i);
  if (tg) {
    const on = /^(show|turn on|switch on|enable|add)$/i.test(tg[1]);
    const hits = findFields(tg[2], ["toggle"]);
    const best = pick(hits) || (hits[0] && hits[0].score >= 0.6 ? hits[0] : null);
    if (best) return [{ tool: "set_settings", args: { changes: [{ key: best.key, value: on ? "true" : "false" }] } }];
    if (hits.length) return { answer: `Which one do you mean?\n${choices(hits)}` };
  }

  // Explicit set: "set hero headline line 1 to CINEMA AT AI SPEED", "change background colour to #000", "hp_hero_line1 = X"
  const st = s.match(/^(?:set|change|make|update|put|rename)\s+(?:the\s+)?(.+?)\s+(?:to|=|as|into)\s+(.+)$/i) || s.match(/^([a-z0-9_ ›]+?)\s*[:=]\s*(.+)$/i);
  if (st) {
    const value = st[2].trim().replace(/^["“'](.*)["”']$/, "$1");
    // Prefer fields whose type fits the value (colour, number, on/off, option, else text).
    const fit = /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)
      ? ["color"]
      : /^-?\d+(\.\d+)?\s*(px|%|s|ms)?$/i.test(value)
        ? ["number", "text"]
        : /^(on|off|true|false|yes|no)$/i.test(value)
          ? ["toggle"]
          : ALL_FIELDS.some((f) => f.type === "select" && f.options?.some((o) => o.value.toLowerCase() === value.toLowerCase()))
            ? ["select"]
            : ["text", "textarea", "list"];
    // "set start a project button to BOOK A CALL" → every text field currently reading "START A PROJECT".
    const said = st[1].replace(/\b(button|label|text|title|heading|headline|line|copy|pill|cta)s?\b/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
    if (said.split(" ").length >= 2) {
      const buttonish = /\b(button|label|pill|cta)s?\b/i.test(st[1]);
      const byValue = ALL_FIELDS.filter(
        (f) => (f.type === "text" || f.type === "textarea") && String(d.settings[f.key] ?? f.def).trim().toLowerCase() === said && (!buttonish || /button|label|pill|cta/i.test(f.label))
      );
      if (byValue.length) return [{ tool: "set_settings", args: { changes: byValue.map((f) => ({ key: f.key, value })) } }];
    }
    const typed = findFields(st[1], fit);
    const hits = pick(typed) ? typed : findFields(st[1]);
    const best = pick(hits);
    if (!best) return { answer: hits.length ? `Which setting do you mean for “${st[1]}”?\n${choices(hits)}\n\nTip: you can also use the exact key, e.g. \`${hits[0].key} = ${value}\`.` : `I couldn't find a setting called “${st[1]}”.` };
    const f = FIELD.get(best.key)!;
    if (f.type === "list" && !value.trim().startsWith("[")) return [{ tool: "set_settings", args: { changes: [{ key: best.key, value: JSON.stringify(value.split(/\s*,\s*/).filter(Boolean)) }] } }];
    return [{ tool: "set_settings", args: { changes: [{ key: best.key, value }] } }];
  }

  // Select shorthand: "hero layout cinema", "header mode sticky"
  for (const f of ALL_FIELDS.filter((x) => x.type === "select" && x.options)) {
    const opt = f.options!.find((o) => new RegExp(`\\b${o.value.replace(/[_-]/g, "[ _-]?")}\\b$`, "i").test(s));
    if (!opt) continue;
    const rest = s.replace(new RegExp(`${o2re(opt.value)}$`, "i"), "").trim();
    const hits = findFields(rest, ["select"]);
    if (hits[0]?.key === f.key && hits[0].score >= 0.75) return [{ tool: "set_settings", args: { changes: [{ key: f.key, value: opt.value }] } }];
  }

  // Questions: "what is the hero headline", "show consent mode"
  const qn = s.match(/^(?:what(?:'s| is)|show me|current|value of)\s+(?:the\s+)?(.+?)\??$/i);
  if (qn) {
    const textHits = findFields(qn[1], ["text", "textarea"]);
    const hits = textHits[0]?.score >= 0.75 ? textHits : findFields(qn[1]);
    if (hits[0]) return { answer: hits.slice(0, 3).map((h) => `**${h.label}** \`${h.key}\`\n${(d.settings[h.key] ?? FIELD.get(h.key)?.def ?? "").slice(0, 400) || "—"}`).join("\n\n") };
  }
  if (/^(list|show)\s+(projects|works|selected work)$/i.test(s)) return { answer: d.works.map((w) => `- ${w.title} · ${w.published ? "published" : "hidden"}${w.featured ? " · featured" : ""}${w.confidential ? " · confidential" : ""}`).join("\n") || "No projects." };
  if (/^(list|show)\s+(logos|brands)$/i.test(s)) return { answer: d.logos.map((l) => `- ${l.name} · ${l.is_visible === false ? "hidden" : "shown"}`).join("\n") || "No logos." };
  return null;
}
const o2re = (v: string) => v.replace(/[_-]/g, "[ _-]?");

export const HELP = `**Command mode** edits the website from plain sentences. No AI, instant. Changes go to your **draft**: say **publish** (or use the sidebar button) to go live. Every change can be undone.

**Change any text, colour or number**
- set hero headline line 1 to CINEMA AT AI SPEED
- change background colour to #0B0B0D
- set start a project button to BOOK A CALL
- hp_statement = We make brand films…   *(exact keys work too)*

**Switch things on/off**
- hide testimonials section · show numbers section
- turn on whatsapp bar · disable focused layout for ad visitors

**Pick an option**
- hero layout cinema · header mode smart · consent mode eu

**Selected Work & brands**
- hide project Metal Ticketing · feature Arculus · publish work Dhruva
- hide logo Versace · show brand Flipkart

**FAQ**
- add faq Do you work with agencies? Yes — we white-label for agencies worldwide.

**Look things up**
- what is the hero headline · list projects · list logos

**Go live**
- publish

Chain several with a new line, “;” or “then”.`;

export function runAdminCommand(text: string, d: AdminData): AdminCommandResult {
  const parts = text.split(/\n+|;|\s+then\s+/i).map((x) => x.trim()).filter(Boolean);
  const actions: RawAction[] = [];
  const answers: string[] = [];
  const missed: string[] = [];
  for (const p of parts) {
    const r = parseOne(p, d);
    if (!r) missed.push(p);
    else if (Array.isArray(r)) actions.push(...r);
    else answers.push(r.answer);
  }
  // Merge consecutive setting changes into one plan step.
  const merged: RawAction[] = [];
  for (const a of actions) {
    const last = merged[merged.length - 1];
    if (a.tool === "set_settings" && last?.tool === "set_settings") last.args.changes.push(...a.args.changes);
    else merged.push(a.tool === "set_settings" ? { tool: a.tool, args: { changes: [...a.args.changes] } } : a);
  }
  if (merged.length) return { kind: "actions", actions: merged, notes: [...answers, ...(missed.length ? [`Didn't understand: ${missed.map((m) => `“${m}”`).join(", ")}`] : [])] };
  if (answers.length) return { kind: "answer", text: answers.join("\n\n") + (missed.length ? `\n\n_Didn't understand: ${missed.map((m) => `“${m}”`).join(", ")}_` : "") };
  return { kind: "unknown", text: `I couldn't turn that into a change. Try one of these, or switch to **AI mode** to just describe what you want.\n\n${HELP}` };
}
