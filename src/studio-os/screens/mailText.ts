/** Splits an email into what was written now and the older emails quoted under it. */
const STARTS = [/^On [^\n]{6,240}(?:\n[^\n]{0,160})?wrote:[ \t]*$/m, /^-{2,} ?Original Message ?-{2,}[ \t]*$/im, /^(?:_{10,}[ \t]*\n+)?\*?From:\*? [^\n]+\n(?:\*?(?:Sent|Date|To|Cc):\*? [^\n]*\n)+/m];
export function splitQuote(text: string): { now: string; older: string } {
  const t = text.replace(/\r\n/g, "\n"), whole = { now: t, older: "" };
  const fwd = t.search(/^-{5,} ?Forwarded message/im);
  let at = Math.min(...STARTS.map((r) => { const i = t.search(r); return i < 0 ? Infinity : i; }));
  if (at === Infinity) { const m = /(?:^>[^\n]*(?:\n|$)|^[ \t]*\n)+$/m.exec(t); if (m && m[0].includes(">") && m.index + m[0].length >= t.trimEnd().length) at = m.index; }
  // A forwarded email is the content itself, and answers written between the quoted lines must stay readable.
  if (at === Infinity || (fwd >= 0 && fwd < at)) return whole;
  const now = t.slice(0, at).trimEnd(), older = t.slice(at).trim(), lines = older.split("\n").filter((l) => l.trim());
  const marked = lines.findIndex((l) => l.startsWith(">"));
  if (!now.trim() || (marked >= 0 && marked < 4 && lines.slice(marked).filter((l) => !l.startsWith(">")).length > 6)) return whole;
  return { now, older };
}
/** "a@x, Ben <b@x>" becomes names, short enough for one line. */
export const people = (list: string): string[] => (list.match(/(?:"[^"]*"|[^,"])+/g) || []).map((p) => { const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(p); return (m ? m[1].trim() || m[2] : p).trim(); }).filter(Boolean);
export const shortPeople = (list: string) => { const l = people(list); return l.length > 2 ? `${l[0]} and ${l.length - 1} others` : l.join(" and "); };
