/** What a prompt or file is. Workspace's Category list, its Files page and the Drive folders all read it from here, so they always agree. */
export type Cat = "location" | "character" | "charsheet" | "refsheet" | "props" | "video" | "misc";
export const CATS: { id: Cat; label: string }[] = [
  { id: "character", label: "Character" }, { id: "charsheet", label: "Character sheet" }, { id: "location", label: "Location" },
  { id: "props", label: "Props" }, { id: "refsheet", label: "Reference sheet" }, { id: "video", label: "Video" }, { id: "misc", label: "Misc" },
];
export const catsOf = (p: { title: string; tags?: string[]; kind: string }): Cat[] => {
  const tags = (p.tags || []).map((t) => t.toLowerCase());
  const hay = `${p.title} ${tags.join(" ")}`.toLowerCase();
  const has = (re: RegExp) => re.test(hay) || tags.some((t) => re.test(t));
  const out: Cat[] = [];
  if (has(/character[\s_-]*sheet|turn[\s_-]*around|model[\s_-]*sheet|expression[\s_-]*sheet/)) out.push("charsheet");
  if (has(/ref(erence)?[\s_-]*sheet|style[\s_-]*sheet|mood[\s_-]*board|color[\s_-]*script/)) out.push("refsheet");
  if (has(/@char_|\bchar(acter)?s?\b|\bhero\b|\bportrait\b/) && !out.includes("charsheet")) out.push("character");
  if (has(/@loc_|\blocation|\benv(ironment)?s?\b|\bset\b|\bbackground|\bscene|\blandscape|\binterior|\bexterior/)) out.push("location");
  if (has(/@prop_|\bprops?\b|\bobject|\bitem/)) out.push("props");
  if (p.kind === "video") out.push("video");
  if (!out.length) out.push("misc");
  return out;
};
/** The Files page's collections. */
export const RX = { frames: /master|frame|key ?art|hero|shot|wide/i, chars: /char|actor|face|cast|person|portrait|lead/i, plates: /locat|plate|env|backg|\bbg\b|\bset\b|ghat|street|interior|exterior/i, props: /prop|object|instrument|item|product|vehicle/i };
export const GROUPS = ["Videos", "Characters", "Character sheets", "Locations", "Props", "Reference sheets", "Master frames", "Misc"] as const;
export type Group = (typeof GROUPS)[number];
const FOLDER: Record<Cat, Group> = { character: "Characters", charsheet: "Character sheets", location: "Locations", props: "Props", refsheet: "Reference sheets", video: "Videos", misc: "Misc" };
export const isVideo = (url: string, kind?: string | null) => kind === "video" || /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url);
/** The one folder of a file. Clips go to Videos. A picture follows its own @CHAR, @LOC or @PROP name, then the prompt's tags, then its title. Only what Workspace calls Misc is looked at the way the Files page does. */
export const groupOf = (p: { title: string; tags?: string[]; label?: string }, video: boolean): Group => {
  if (video) return "Videos";
  const own = /^@?(char|loc|prop)[_-]/i.exec((p.label || "").trim())?.[1].toLowerCase();
  if (own) return own === "char" ? "Characters" : own === "loc" ? "Locations" : "Props";
  for (const x of [{ title: "", tags: p.tags }, { title: p.title }]) { const c = catsOf({ ...x, kind: "image" })[0]; if (c !== "misc") return FOLDER[c]; }
  const text = `${p.label || ""} ${p.title} ${(p.tags || []).join(" ")}`;
  return RX.chars.test(text) ? "Characters" : RX.plates.test(text) ? "Locations" : RX.props.test(text) ? "Props" : RX.frames.test(text) ? "Master frames" : "Misc";
};
/** Where a group lives inside a project or episode folder. */
export const pathOf = (g: Group): string[] => (g === "Videos" ? ["Videos"] : ["Images", g]);
