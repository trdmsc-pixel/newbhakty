/** One label for every revision surface (sticker, history, dropdown, tooltip): "NOVA REVISION V9". */
/** The studio's own names for its AIs. Display only: ids, connections and stored history keep the real product ids. */
export const AI_LABELS: Record<string, string> = { claude: "Claude", chatgpt: "Nova", gemini: "Gemini", muse: "Muse" };
const HUMAN = /^(studio|manual|original|edited|web|owner|user|mcp|)$/i;

/** Who made a revision, from the version's stored source: a known AI, any other MCP client by its own name, else the studio. */
export function actorName(src?: string | null): string {
  const s = String(src || "").trim().toLowerCase();
  if (AI_LABELS[s]) return AI_LABELS[s];
  if (HUMAN.test(s)) return "Chanting Studio";
  return s.split(/[-_\s]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
export const revisionLabel = (src: string | null | undefined, version: number) => `${actorName(src).toUpperCase()} REVISION V${version}`;
