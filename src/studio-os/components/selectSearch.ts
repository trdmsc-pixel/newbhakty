/** Search for themed dropdowns: case-insensitive, every word must match the option's name or id. Pure. */
export interface SearchableOpt { value: string; text: string; search?: string }

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

/** Options matching the query, in their original order, each with its index in the full list. */
export function filterOptions<T extends SearchableOpt>(opts: T[], query: string): { opt: T; index: number }[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  const all = opts.map((opt, index) => ({ opt, index }));
  if (!words.length) return all;
  return all.filter(({ opt }) => {
    const hay = norm(`${opt.search ?? opt.text} ${opt.value}`);
    // also match ids written with spaces or without separators: "seedance 2", "seedance2" → "seedance-2-0"
    const flat = hay.replace(/[\s._:/-]+/g, "");
    return words.every((w) => hay.includes(w) || flat.includes(w.replace(/[\s._:/-]+/g, "")));
  });
}

/** Next highlighted row for an arrow key over a filtered list (wraps; -1 when the list is empty). */
export function moveHighlight(cur: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (cur < 0 || cur >= count) return dir === 1 ? 0 : count - 1;
  return (cur + dir + count) % count;
}
