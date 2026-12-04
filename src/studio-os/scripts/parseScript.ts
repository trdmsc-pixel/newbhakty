/**
 * Client scripts → beats. Pure (no DOM / pdf.js) so it runs in the browser and in tests.
 *
 * Profiles:
 *  - "labeled": block-labeled scripts like Joshua's — VISUAL (+ reference image, (direction)), V.O., ON CAMERA,
 *    section headings (STANDARD OPENING, GOING DEEPER…). One beat = one visual + the V.O. over it.
 *  - "generic": anything else — one beat per paragraph; Claude refines it with attach_script.
 */

export type BeatKind = "visual" | "on_camera" | "archival";
export type Treatment = "generate" | "stock" | "recreate" | "skip";

export interface ScriptBeat {
  id: string;               // B01, B02…
  segment: string;          // STANDARD OPENING, STORY, GOING DEEPER…
  kind: BeatKind;
  treatment: Treatment;     // on_camera → skip; archival → stock (or recreate); visual → generate
  pages: number[];          // PDF pages this beat spans (reference images live there)
  direction: string;        // what we see
  vo: string;               // narration / words over it
  est_seconds: number;      // from V.O. length (~150 wpm)
  characters: string[];
  location?: string;
  time?: string;
  transition?: string;
  notes: string[];          // director notes ("Note to Shyam: …")
  continuity?: string[];    // filled by Claude
  props?: string[];         // filled by Claude
}
export interface ScriptCast { name: string; traits: string[]; beats: string[] }
export interface ParsedScript {
  profile: "labeled" | "generic";
  title: string;
  subtitle?: string;
  episode?: number;
  revised?: string;
  pages: number;
  beats: ScriptBeat[];
  cast: ScriptCast[];
  notes: { beat: string; text: string }[];
}

export interface PageLines { page: number; lines: { text: string; size: number }[] }

const LABEL_VISUAL = /^VISUAL\b\s*(?:\(([^)]*)\))?\s*:?$/i;
const LABEL_VO = /^V\.?\s?O\.?\s*:?$/i;
const LABEL_CAM = /^\(?\s*ON[\s-]CAMERA\s*\)?\s*:?$/i;
const STOP = new Set("The A An And But He She They His Her Their It Its This That These Those Then When What Where Why How Yes No Note Visual Morning Evening Night Day One Two Friends Instead Stop News Kill Don't I I'm In On At As Of For To With From By Part Here Welcome Townspeople Crowd Blood".split(" "));
const TIMES = /\b(dawn|sunrise|morning|noon|midday|afternoon|dusk|sunset|evening|night|midnight)\b/i;
const PLACES = /\b(market(?:place)?|street|temple|courtyard|riverbank|river|ghat|village|palace|forest|house|home|hut|road|field|shore|bank of the [A-Z]\w+)\b/i;

const words = (s: string) => (s.match(/\S+/g) || []).length;
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();

/** Make lines from pdf.js text items (grouped by baseline). */
export function linesFromItems(items: { str: string; transform: number[]; height?: number; width?: number }[]) {
  const rows: { y: number; parts: { x: number; s: string; h: number; w: number }[] }[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const y = it.transform[5], x = it.transform[4], h = Math.abs(it.height || it.transform[3] || 10);
    let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, h * 0.4));
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x, s: it.str, h, w: it.width || 0 });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const parts = r.parts.sort((a, b) => a.x - b.x);
      // join glyph runs: add a space only where there is a visible gap (pdf.js splits words mid-run)
      let text = "";
      parts.forEach((p, i) => {
        const prev = parts[i - 1];
        const gap = prev ? p.x - (prev.x + prev.w) : 0;
        const space = prev && prev.w > 0 ? gap > p.h * 0.18 : !!prev;
        text += (space && !/\s$/.test(text) && !/^\s/.test(p.s) ? " " : "") + p.s;
      });
      return { text: tidy(text), size: Math.max(...parts.map((p) => p.h)) };
    })
    .filter((l) => l.text);
}

export function parseScript(pages: PageLines[]): ParsedScript {
  const all = pages.flatMap((p) => p.lines.map((l) => ({ ...l, page: p.page })))
    .filter((l) => !/^\d{1,3}$/.test(l.text)); // page numbers
  const labeled = all.filter((l) => LABEL_VISUAL.test(l.text) || LABEL_VO.test(l.text) || LABEL_CAM.test(l.text)).length >= 3;
  return labeled ? parseLabeled(all, pages.length) : parseGeneric(all, pages.length);
}

type Line = { text: string; size: number; page: number };

function header(all: Line[], stop: number) {
  const head = all.slice(0, Math.min(stop, 6)).map((l) => l.text);
  const epLine = head.find((h) => /episode\s+\d+/i.test(h)) || "";
  const episode = Number(epLine.match(/episode\s+(\d+)/i)?.[1]) || undefined;
  const revised = epLine.match(/revised\s+([\d./-]+)/i)?.[1] || head.join(" ").match(/revised\s+([\d./-]+)/i)?.[1];
  const title = head.find((h) => h !== epLine && h === h.toUpperCase() && h.length > 6) || head[0] || "Script";
  const subtitle = head.filter((h) => h !== title && h !== epLine).find((h) => !isSection(h)) || undefined;
  return { title, subtitle, episode, revised };
}
const isSection = (t: string) =>
  t.length >= 4 && t.length <= 48 && t === t.toUpperCase() && /[A-Z]{3}/.test(t) && !/[.!?"“”]$/.test(t)
  && !LABEL_VISUAL.test(t) && !LABEL_VO.test(t) && !LABEL_CAM.test(t);

function parseLabeled(all: Line[], pageCount: number): ParsedScript {
  const firstLabel = all.findIndex((l) => LABEL_VISUAL.test(l.text) || LABEL_VO.test(l.text) || LABEL_CAM.test(l.text) || (isSection(l.text) && /OPENING|INTRO|COLD OPEN|TEASER|SCENE/.test(l.text)));
  const head = header(all, firstLabel < 0 ? 3 : firstLabel);
  const beats: ScriptBeat[] = [];
  let segment = "STORY", mode: "visual" | "vo" | "cam" | null = null, cur: ScriptBeat | null = null;
  let paren = false, sawOpening = false;
  const open = (kind: BeatKind, page: number, transition?: string) => {
    cur = {
      id: `B${String(beats.length + 1).padStart(2, "0")}`, segment, kind,
      treatment: kind === "on_camera" ? "skip" : kind === "archival" ? "stock" : "generate",
      pages: [page], direction: "", vo: "", est_seconds: 0, characters: [], notes: [], transition,
    };
    beats.push(cur);
    return cur;
  };
  const touch = (b: ScriptBeat, page: number) => { if (!b.pages.includes(page)) b.pages.push(page); };
  const realWorld = () => /GOING DEEPER|TODAY|HISTORY|CONTEXT|ARCHIV/i.test(segment);

  for (let i = Math.max(0, firstLabel); i < all.length; i++) {
    const l = all[i], t = l.text;
    const mv = t.match(LABEL_VISUAL);
    if (mv) {
      const tr = mv[1]?.trim();
      open(realWorld() ? "archival" : "visual", l.page, tr || undefined);
      mode = "visual"; paren = false; continue;
    }
    if (LABEL_CAM.test(t)) { open("on_camera", l.page); mode = "cam"; continue; }
    if (LABEL_VO.test(t)) {
      // V.O. belongs to the open visual beat unless it already has narration
      const b = cur as ScriptBeat | null;
      if (!b || b.kind === "on_camera" || b.vo) open(realWorld() ? "archival" : "visual", l.page);
      mode = "vo"; continue;
    }
    if (isSection(t) && l.size >= 0) {
      if (/OPENING|INTRO|TEASER/.test(t)) sawOpening = true;
      segment = sawOpening && !/OPENING|INTRO|TEASER/.test(t) ? t : t;
      // after the opening, the first labelled visual starts the story
      mode = null; cur = null; continue;
    }
    if (!cur) { if (segment !== "STORY" && /OPENING/.test(segment) === false) continue; open("visual", l.page); mode = "visual"; }
    const b = cur as unknown as ScriptBeat;
    if (segment !== b.segment && /OPENING/.test(b.segment) && mode === "visual") { /* keep */ }
    touch(b, l.page);
    const startsParen = t.startsWith("(");
    if (startsParen) paren = true;
    if (paren || (mode === "visual" && !b.vo)) {
      b.direction = tidy(`${b.direction} ${t}`);
      if (t.includes(")")) paren = false;
    } else if (mode === "cam" || b.kind === "on_camera") {
      b.vo = tidy(`${b.vo} ${t}`);
    } else {
      b.vo = tidy(`${b.vo} ${t}`);
    }
    // after the opening section, the next labelled beat is part of the story
    if (/OPENING/.test(segment) && b.kind === "on_camera" && /here[’']?s the story|let[’']?s begin|our story/i.test(b.vo)) segment = "STORY";
  }

  return finish({ profile: "labeled", ...head, pages: pageCount, beats: beats.filter((b) => b.direction || b.vo) });
}

function parseGeneric(all: Line[], pageCount: number): ParsedScript {
  const head = header(all, 3);
  const beats: ScriptBeat[] = [];
  let buf: Line[] = [];
  const flush = () => {
    const text = tidy(buf.map((l) => l.text).join(" "));
    if (words(text) >= 4) beats.push({
      id: `B${String(beats.length + 1).padStart(2, "0")}`, segment: "SCRIPT", kind: "visual", treatment: "generate",
      pages: [...new Set(buf.map((l) => l.page))], direction: text, vo: "", est_seconds: 0, characters: [], notes: [],
    });
    buf = [];
  };
  for (const l of all.slice(3)) {
    if (isSection(l.text)) { flush(); continue; }
    buf.push(l);
    if (/[.!?"”]$/.test(l.text) && words(buf.map((x) => x.text).join(" ")) > 45) flush();
  }
  flush();
  return finish({ profile: "generic", ...head, pages: pageCount, beats });
}

/** Characters, traits, notes, time/place carry-over, timing. */
function finish(s: Omit<ParsedScript, "cast" | "notes">): ParsedScript {
  const notes: { beat: string; text: string }[] = [];
  // director notes: "Note to Shyam: …" up to the closing bracket
  for (const b of s.beats) {
    const m = b.direction.match(/Note to [A-Z][\w]*\s*:\s*([^)]*?)(?=\s+[A-Z][a-z]+ (?:withdraw|watch|look|turn|run|walk)\b|\)|$)/);
    if (m) { const text = tidy(m[0]); b.notes.push(text); notes.push({ beat: b.id, text }); }
  }
  // cast = capitalised names seen at least twice in on-screen directions (or V.O. when a script has no directions)
  const pool = s.beats.filter((b) => b.kind !== "on_camera").map((b) => b.direction || b.vo).join(" ");
  const counts = new Map<string, number>();
  for (const m of pool.matchAll(/\b([A-Z][a-z]{2,})\b/g)) if (!STOP.has(m[1])) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  const placeLike = (n: string) => new RegExp(`\\b(?:the|in|into|across)\\s+${n}\\b`).test(pool);
  const names = [...counts.entries()].filter(([n, c]) => c >= 2 && !PLACES.test(n) && !TIMES.test(n) && !placeLike(n)).map(([n]) => n);
  const cast: ScriptCast[] = names.map((name) => ({ name, traits: [], beats: [] }));
  let loc: string | undefined, time: string | undefined;
  for (const b of s.beats) {
    const text = `${b.direction} ${b.kind === "on_camera" ? "" : b.vo}`;
    if (b.kind === "visual") {
      b.characters = names.filter((n) => new RegExp(`\\b${n}\\b`).test(b.direction || b.vo));
      for (const n of b.characters) cast.find((c) => c.name === n)!.beats.push(b.id);
      const t = text.match(TIMES)?.[1]; if (t) time = t.toLowerCase();
      const placed = [...text.matchAll(/\b(?:in|at|near|by|beside)\s+(?:the\s+)?(?:[a-z]+-century\s+)?([A-Z][\w-]+)/g)].map((m) => m[1]).find((n) => !names.includes(n) && !STOP.has(n));
      const p = text.match(PLACES)?.[1];
      if (placed || p) loc = [p && p.toLowerCase(), placed].filter(Boolean).join(", ");
      b.location = loc; b.time = time;
    }
    // traits: "Nityananda is tall. He wears jewelry…" / "Haridas is shorter…"
    for (const c of cast) {
      for (const m of b.direction.matchAll(new RegExp(`\\b${c.name}\\s+(?:is|was|wears|has)\\s+([^.()]+)`, "g"))) {
        const tr = tidy(m[0]);
        if (!/\b(looks?|sees?|approach|runs?|strikes?|falls?|raises?|studies|moved|by)\b/.test(tr) && !c.traits.includes(tr)) c.traits.push(tr);
      }
    }
    b.direction = b.direction.replace(/^\(\s*/, "").replace(/\s*\)$/, "");
    b.est_seconds = b.vo ? Math.max(3, Math.round(words(b.vo) / 2.5)) : b.direction ? 4 : 0;
  }
  // "He wears jewelry" right after a trait sentence belongs to that character
  for (const b of s.beats) {
    const m = [...b.direction.matchAll(/\b([A-Z][a-z]{2,}) is ([^.]+)\.\s+(?:He|She) ((?:wears|has) [^.()]+)/g)];
    for (const x of m) { const c = cast.find((k) => k.name === x[1]); if (c && !c.traits.includes(x[3])) c.traits.push(tidy(x[3])); }
  }
  return { ...s, cast: cast.sort((a, b) => b.beats.length - a.beats.length), notes };
}

/** Coverage of a breakdown by linked prompts. */
export function coverage(beats: ScriptBeat[], linked: Set<string>) {
  const need = beats.filter((b) => b.treatment === "generate" || b.treatment === "recreate");
  const done = need.filter((b) => linked.has(b.id));
  return { need: need.length, done: done.length, missing: need.filter((b) => !linked.has(b.id)).map((b) => b.id) };
}

/* ---------- prompts ↔ beats ---------- */
export interface MatchPrompt { id: string; title: string; prompt?: string; kind?: string; tags?: string[]; script_beat?: string | null }
const MSTOP = new Set("the and with from that this then into onto over under their them they his her him she he its are was were has have had for but not all any one two three four five six seven shot shots runs run real time true human speed hard cut cuts between transitions every plays slow motion ramps style photorealism film grain camera lens lenses frame light no on in at of to a an as by is it be or ep episode prompt".split(" "));
const stem = (w: string) => w.replace(/(ing|ed|es|s|e|y)$/, "");
const mtoks = (s: string) => (s.toLowerCase().replace(/[’']s\b/g, "").match(/[a-z]{3,}/g) || []).filter((w) => !MSTOP.has(w)).map(stem);
/** Is this prompt a shot (not a character / location / prop reference sheet)? */
export const isShotPrompt = (p: MatchPrompt) =>
  p.kind === "video" || /\bE\d+[-\s]?B\d+\b|\bshot\b|\bscene\b/i.test(p.title) && !(p.tags || []).some((t) => /^(character|location|prop|costume|style|real figure)$/i.test(t));

/**
 * Link shot prompts to script beats: text similarity (rarer words count more) + story order
 * (prompts in their Workspace order map to beats in script order — a beat may take several prompts).
 * Returns { promptId: beatId } for prompts that should be linked.
 */
export function autoMatch(beats: ScriptBeat[], prompts: MatchPrompt[], opts: { onlyUnlinked?: boolean } = {}) {
  const bs = beats.filter((b) => b.treatment !== "skip");
  const ps = prompts.filter(isShotPrompt);
  if (!bs.length || !ps.length) return {} as Record<string, string>;
  const bt = bs.map((b) => new Set(mtoks(`${b.direction} ${b.direction} ${b.vo} ${b.characters.join(" ")} ${b.segment}`)));
  const pt = ps.map((p) => {
    const title = p.title.replace(/^.*?\bE\d+[-\s]?B\d+\b/i, "");
    return { title: new Set(mtoks(title)), body: new Set(mtoks((p.prompt || "").slice(0, 2500))) };
  });
  const df = new Map<string, number>();
  for (const s of bt) for (const w of s) df.set(w, (df.get(w) || 0) + 1);
  const idf = (w: string) => Math.log(1 + bs.length / (df.get(w) || bs.length));
  const sim = pt.map(({ title, body }) => bt.map((b) => {
    let s = 0;
    for (const w of title) if (b.has(w)) s += 2.2 * idf(w);
    for (const w of body) if (b.has(w) && !title.has(w)) s += 0.35 * idf(w);
    return s;
  }));
  // monotonic alignment: dp[i][j] = best score with prompt i on beat j (beat index never decreases)
  const n = ps.length, m = bs.length, NEG = -1e9;
  const dp = Array.from({ length: n }, () => new Array(m).fill(NEG));
  const from = Array.from({ length: n }, () => new Array(m).fill(-1));
  // scale-free costs: stacking prompts on one beat or skipping beats costs a share of the typical match score
  const avg = sim.flat().reduce((x, y) => x + y, 0) / (n * m) || 1;
  const STACK = avg * 1.6, SKIP = avg * 0.9, DRIFT = avg * 0.25;
  const expect = (i: number) => (n === 1 ? 0 : (i * (m - 1)) / (n - 1));
  for (let j = 0; j < m; j++) dp[0][j] = sim[0][j] - DRIFT * Math.abs(j - expect(0));
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < m; j++) {
      let best = NEG, arg = -1;
      for (let k = 0; k <= j; k++) {
        const v = dp[i - 1][k] - (k === j ? STACK : Math.max(0, j - k - 1) * SKIP);
        if (v > best) { best = v; arg = k; }
      }
      dp[i][j] = best + sim[i][j] - DRIFT * Math.abs(j - expect(i));
      from[i][j] = arg;
    }
  }
  let j = dp[n - 1].indexOf(Math.max(...dp[n - 1]));
  const out: Record<string, string> = {};
  for (let i = n - 1; i >= 0; i--) {
    if (!opts.onlyUnlinked || !ps[i].script_beat) out[ps[i].id] = bs[j].id;
    j = from[i][j] >= 0 ? from[i][j] : j;
  }
  return out;
}

/** "E5-B5 → B6" style label for the prompts a beat covers (uses the prompt's own shot code, else its code). */
export function coverLabel(prompts: { code: string; title: string }[]) {
  const codes = prompts.map((p) => p.title.match(/\bE(\d+)[-\s]?B(\d+)\b/i)).map((m, i) => (m ? { ep: m[1], n: Number(m[2]) } : { code: prompts[i].code.replace(/^.*-/, "") }));
  if (codes.length && codes.every((c: any) => c.n !== undefined)) {
    const ns = (codes as { ep: string; n: number }[]).map((c) => c.n).sort((a, b) => a - b);
    const ep = (codes[0] as any).ep;
    const consecutive = ns.every((x, i) => i === 0 || x === ns[i - 1] + 1);
    return ns.length === 1 ? `E${ep}-B${ns[0]}` : consecutive ? `E${ep}-B${ns[0]}–B${ns[ns.length - 1]}` : `E${ep}-B${ns.join(", B")}`;
  }
  return codes.map((c: any) => (c.n !== undefined ? `E${c.ep}-B${c.n}` : c.code)).join(", ");
}
