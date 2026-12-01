/**
 * Works out which project(s) an invoice is for, from its own details:
 *  - only the invoice client's projects are candidates
 *  - each item / description line is matched on its own, so one invoice can map to several projects
 *  - words are compared by stem (tokenisation ≈ tokenized), rare words count more than common
 *    ones (“metal” in every CompoSecure title counts little, “ticketing” a lot)
 *  - a project code written in the invoice, or an amount equal to the project fee (or half of it), adds weight
 */
import type { InvoiceData } from "./types";

export interface ProjectLite {
  id: string;
  code: string;
  title: string;
  client_id: string;
  fee_amount?: number | null;
  currency?: string;
  status?: string;
}

export interface ProjectMatch {
  projectId: string;
  score: number; // 0..1+
  reason: string;
}

const STOP = new Set(
  "the a an and or of for to in on with by at from as is be this that film video ad ads advert advertisement project secs sec seconds second duration minute minutes min tier studio grade ai cinematic generative generation production post edit editing cut final remaining advance balance billed only total invoice amount usd inr eur per x".split(" ")
);

function stem(w: string) {
  return w
    .replace(/(isations?|izations?)$/, "")
    .replace(/(ised|ized|ises|izes|ise|ize)$/, "")
    .replace(/(ings?|ed|es|s)$/, "")
    .replace(/(ation|ment)$/, "");
}

export function tokens(s: string): string[] {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w))
    .map(stem)
    .filter((w) => w.length > 1);
}

const amounts = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, ""))).filter((n) => n >= 50);

export function detectProjects(doc: Pick<InvoiceData, "lines" | "notes" | "total" | "subtotal">, clientId: string | null, projects: ProjectLite[]): ProjectMatch[] {
  const cands = projects.filter((p) => !clientId || p.client_id === clientId);
  if (!cands.length) return [];
  if (cands.length === 1) return [{ projectId: cands[0].id, score: 0.6, reason: "only project for this client" }];

  // Document frequency of each stem across candidate titles → rare words weigh more.
  const titleToks = new Map(cands.map((p) => [p.id, [...new Set(tokens(p.title))]]));
  const df = new Map<string, number>();
  titleToks.forEach((ts) => ts.forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const idf = (t: string) => Math.log(1 + cands.length / (df.get(t) || 1));

  // Segments: each item name, each description line, and notes.
  const segs: string[] = [];
  (doc.lines || []).forEach((l) => {
    const desc = String(l.description || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
    if (desc.length) desc.forEach((d) => segs.push(`${d}`));
    segs.push(l.name || "");
  });
  if (doc.notes) segs.push(String(doc.notes));
  const whole = segs.join(" \n ");

  const best = new Map<string, ProjectMatch>();
  const bump = (m: ProjectMatch) => {
    const cur = best.get(m.projectId);
    if (!cur || m.score > cur.score) best.set(m.projectId, m);
  };

  for (const seg of segs) {
    const st = new Set(tokens(seg));
    if (!st.size) continue;
    const scored = cands
      .map((p) => {
        const ts = titleToks.get(p.id) || [];
        const total = ts.reduce((s, t) => s + idf(t), 0) || 1;
        const hit = ts.filter((t) => st.has(t) || [...st].some((w) => w.length >= 5 && t.length >= 5 && (w.startsWith(t) || t.startsWith(w))));
        const got = hit.reduce((s, t) => s + idf(t), 0);
        // A distinctive word found only in this project's title (e.g. “agentic”, “ticketing”) is strong on its own.
        const unique = hit.some((t) => (df.get(t) || 0) === 1 && t.length >= 5);
        return { p, score: Math.max(got / total, unique ? 0.55 : 0), hit };
      })
      .sort((a, b) => b.score - a.score);
    const top = scored[0];
    // Clear winner on this line (and not a tie with the runner-up).
    if (top && top.score >= 0.34 && top.score - (scored[1]?.score || 0) >= 0.1) {
      bump({ projectId: top.p.id, score: Math.min(1, top.score), reason: `“${seg.slice(0, 60)}” ↔ ${top.p.title} (${top.hit.join(", ")})` });
    }
  }

  // Project code written anywhere.
  for (const p of cands) {
    if (new RegExp(`\\b${p.code.replace(/[^A-Za-z0-9]/g, "")}\\b`, "i").test(whole) && p.code.length >= 3) bump({ projectId: p.id, score: 0.95, reason: `mentions ${p.code}` });
  }

  // The project's full fee written in the invoice (e.g. “50% of total $2000”) — a hint, not proof.
  const nums = amounts(whole);
  for (const p of cands) {
    const fee = Number(p.fee_amount) || 0;
    if (!fee || !nums.some((n) => Math.abs(n - fee) < 1)) continue;
    const cur = best.get(p.id);
    bump({ projectId: p.id, score: Math.min(1, (cur?.score || 0) + 0.45), reason: `${cur ? cur.reason + " + " : ""}mentions the ${p.code} fee` });
  }

  return [...best.values()].filter((m) => m.score >= 0.4).sort((a, b) => b.score - a.score);
}
