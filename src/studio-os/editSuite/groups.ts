/** Which group a picture or video belongs to, from its title, label and tags. The Files page and the Drive folders both use this. */
export const RX = { frames: /master|frame|key ?art|hero|shot|wide/i, chars: /char|actor|face|cast|person|portrait|lead/i, plates: /locat|plate|env|backg|\bbg\b|\bset\b|ghat|street|interior|exterior/i, props: /prop|object|instrument|item|product|vehicle/i };
export const GROUPS = ["Videos", "Characters", "Locations", "Props", "Master frames", "Other images"] as const;
export type Group = (typeof GROUPS)[number];
export const isVideo = (url: string, kind?: string | null) => kind === "video" || /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url);
export const groupOf = (text: string, video: boolean): Group => (video ? "Videos" : RX.chars.test(text) ? "Characters" : RX.plates.test(text) ? "Locations" : RX.props.test(text) ? "Props" : RX.frames.test(text) ? "Master frames" : "Other images");
/** Where a group lives inside a project or episode folder. */
export const pathOf = (g: Group): string[] => (g === "Videos" ? ["Videos"] : ["Images", g]);
