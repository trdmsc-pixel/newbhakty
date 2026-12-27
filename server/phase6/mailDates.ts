/** Dates in emails: calendar invites, local times in any time zone, and safe links to join a call. No network, no database. */

const parts = (t: number, tz: string) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(t).map((p) => [p.type, p.value])) as Record<string, string>;
const WINDOWS: Record<string, string> = {
  "India Standard Time": "Asia/Kolkata", "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver", "Pacific Standard Time": "America/Los_Angeles",
  "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik", "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest", "Central European Standard Time": "Europe/Warsaw",
  "Arabian Standard Time": "Asia/Dubai", "Singapore Standard Time": "Asia/Singapore", "China Standard Time": "Asia/Shanghai", "Tokyo Standard Time": "Asia/Tokyo", "AUS Eastern Standard Time": "Australia/Sydney", "Argentina Standard Time": "America/Argentina/Buenos_Aires", "UTC": "UTC",
  EST: "America/New_York", EDT: "America/New_York", ET: "America/New_York", CST: "America/Chicago", CDT: "America/Chicago", CT: "America/Chicago", MST: "America/Denver", MDT: "America/Denver", PST: "America/Los_Angeles", PDT: "America/Los_Angeles", PT: "America/Los_Angeles", IST: "Asia/Kolkata", GMT: "UTC", BST: "Europe/London", CET: "Europe/Berlin", CEST: "Europe/Berlin",
};
/** The IANA name of a time zone, or null when it is not one we know. */
export function zoneName(name: string | null | undefined): string | null {
  const n = String(name || "").trim().replace(/^"|"$/g, "");
  if (!n) return null;
  const z = WINDOWS[n] || WINDOWS[n.toUpperCase()] || n;
  if (!/^(UTC|[A-Za-z_]+\/[\w+/-]+)$/.test(z)) return null;
  try { new Intl.DateTimeFormat("en", { timeZone: z }); return z; } catch { return null; }
}
/** "2026-12-29" and "16:30" on a clock in that zone → the moment itself. */
export function moment(date: string, time: string, zone: string): string | null {
  const want = Date.parse(`${date}T${time.length === 5 ? time : time.padStart(5, "0")}:00Z`);
  if (Number.isNaN(want)) return null;
  let at = want;
  for (let i = 0; i < 3; i++) { const p = parts(at, zone); at += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); }
  return new Date(at).toISOString();
}
/** What the clock and the calendar say in that zone, for the AI to count "tomorrow" from. */
export function onClock(iso: string, zone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

const JOIN = /https:\/\/(?:[\w-]+\.)*(?:zoom\.us\/(?:j|my|w|s)\/|meet\.google\.com\/[a-z]|teams\.microsoft\.com\/(?:l\/meetup-join|meet)\/|teams\.live\.com\/meet\/|webex\.com\/|whereby\.com\/|gotomeet(?:ing)?\.com\/|meet\.jit\.si\/|around\.co\/)[^\s<>"')\]]*/i;
/** Only links of known meeting services: no other link from an email ever becomes a Join button. */
export const joinLink = (text: string): string | null => JOIN.exec(text || "")?.[0].replace(/[.,;:!?]+$/, "").slice(0, 900) || null;

export interface Invite { uid: string; seq: number; cancelled: boolean; reply: boolean; title: string; starts_at: string; ends_at: string; all_day: boolean; zone: string; place: string | null; link: string | null; repeats: string | null; organizer: string | null }
const plain = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
/** Reads the first event of a calendar file. null = there is nothing usable in it. */
export function readInvite(ics: string, studioZone: string): Invite | null {
  const lines = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/), method = (lines.find((l) => /^METHOD:/i.test(l)) || "").slice(7).trim().toUpperCase();
  const from = lines.findIndex((l) => /^BEGIN:VEVENT/i.test(l)), to = lines.findIndex((l, i) => i > from && /^END:VEVENT/i.test(l));
  if (from < 0 || to < 0) return null;
  const ev = lines.slice(from + 1, to), get = (name: string) => {
    let depth = 0; // an alarm inside the event has fields of the same names
    for (const l of ev) { if (/^BEGIN:/i.test(l)) depth++; else if (/^END:/i.test(l)) depth--; else if (!depth) { const m = /^([\w-]+)((?:;[^:"]*(?:"[^"]*")?[^:"]*)*):(.*)$/.exec(l); if (m && m[1].toUpperCase() === name) return { how: m[2], value: m[3] }; } }
    return null;
  };
  /** Outlook's own names we do not know: the calendar file says how far from UTC they are. */
  const offset = (tzid: string) => { const block = ics.replace(/\r?\n[ \t]/g, "").split(/BEGIN:VTIMEZONE/i).find((b) => b.includes(`TZID:${tzid}`)); const m = /BEGIN:STANDARD[\s\S]*?TZOFFSETTO:([+-])(\d\d)(\d\d)/i.exec(block || ""); return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null; };
  const when = (f: { how: string; value: string } | null): { at: string; day: boolean; zone: string } | null => {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(f?.value.trim() || "");
    if (!m) return null;
    const date = `${m[1]}-${m[2]}-${m[3]}`, tzid = (/TZID=([^;:]+)/i.exec(f!.how)?.[1] || "").replace(/"/g, ""), zone = zoneName(tzid) || studioZone;
    if (!m[4]) { const at = moment(date, "00:00", studioZone); return at && { at, day: true, zone: studioZone }; }
    if (m[7]) { const t = Date.parse(`${date}T${m[4]}:${m[5]}:00Z`); return Number.isNaN(t) ? null : { at: new Date(t).toISOString(), day: false, zone: studioZone }; }
    const off = tzid && !zoneName(tzid) ? offset(tzid) : null;
    if (off !== null) { const t = Date.parse(`${date}T${m[4]}:${m[5]}:00Z`) - off * 60e3; return Number.isNaN(t) ? null : { at: new Date(t).toISOString(), day: false, zone: studioZone }; }
    const at = moment(date, `${m[4]}:${m[5]}`, zone); return at ? { at, day: false, zone } : null;
  };
  const start = when(get("DTSTART")), end = when(get("DTEND"));
  if (!start) return null;
  const d = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(get("DURATION")?.value || ""), length = d ? (Number(d[1] || 0) * 1440 + Number(d[2] || 0) * 60 + Number(d[3] || 0)) * 60e3 : 0;
  const ends = end && end.at > start.at ? end.at : new Date(Date.parse(start.at) + (length || (start.day ? 864e5 : 36e5))).toISOString();
  const place = plain(get("LOCATION")?.value || ""), all = [place, get("X-GOOGLE-CONFERENCE")?.value, get("X-MICROSOFT-SKYPETEAMSMEETINGURL")?.value, get("URL")?.value, plain(get("DESCRIPTION")?.value || "")].filter(Boolean).join("\n");
  return {
    uid: (get("UID")?.value || "").slice(0, 250), seq: Number(get("SEQUENCE")?.value) || 0, cancelled: method === "CANCEL" || /^CANCELLED/i.test(get("STATUS")?.value || ""), reply: ["REPLY", "COUNTER", "REFRESH"].includes(method),
    title: plain(get("SUMMARY")?.value || "").slice(0, 200) || "Meeting", starts_at: start.at, ends_at: ends, all_day: start.day, zone: start.zone, place: place && !/^https?:/i.test(place) ? place.replace(/\s+/g, " ").slice(0, 200) : null, link: joinLink(all), repeats: (get("RRULE")?.value || "").slice(0, 200) || null,
    organizer: /mailto:([^\s;]+)/i.exec(get("ORGANIZER")?.value || "")?.[1]?.toLowerCase() || null,
  };
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** The next time of a daily or weekly meeting after `after`, on the same clock time in its own zone. null = it has ended, or repeats in a way we do not follow. */
export function nextTime(starts: string, rule: string, zone: string, after: number): string | null {
  const r = Object.fromEntries(rule.toUpperCase().split(";").map((x) => x.split("="))) as Record<string, string>, step = Math.max(1, Number(r.INTERVAL) || 1);
  if (!["DAILY", "WEEKLY"].includes(r.FREQ)) return null;
  const p = parts(Date.parse(starts), zone), day0 = Date.parse(`${p.year}-${p.month}-${p.day}T00:00:00Z`), until = /^(\d{4})(\d\d)(\d\d)/.exec(r.UNTIL || ""), last = until ? Date.parse(`${until[1]}-${until[2]}-${until[3]}T23:59:59Z`) : Infinity;
  const on = (r.BYDAY || "").split(",").map((d) => DAYS.indexOf(d.slice(-2))).filter((d) => d >= 0), week0 = day0 - ((new Date(day0).getUTCDay() + 6) % 7) * 864e5;
  let count = 0;
  for (let i = 0; i < 366 * 6; i++) {
    const day = day0 + i * 864e5, wd = new Date(day).getUTCDay();
    if (r.FREQ === "DAILY" ? i % step || (on.length && !on.includes(wd)) : Math.floor((day - week0) / (7 * 864e5)) % step || (on.length ? !on.includes(wd) : wd !== new Date(day0).getUTCDay())) continue;
    const at = moment(new Date(day).toISOString().slice(0, 10), `${p.hour}:${p.minute}`, zone);
    if (!at || day > last || (r.COUNT && ++count > Number(r.COUNT))) return null;
    if (Date.parse(at) > after) return at;
  }
  return null;
}
