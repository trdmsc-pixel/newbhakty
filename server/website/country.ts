/** A visitor's country from the browser's time zone. No outside service, no address stored. */
const canonical = (tz: string) => { try { return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone; } catch { return ""; } };
let zones: Map<string, string> | null = null;
function all() {
  if (zones) return zones;
  zones = new Map();
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
    const code = String.fromCharCode(a, b);
    let list: string[] = [];
    try { const l = new Intl.Locale(`und-${code}`) as any; list = l.getTimeZones?.() || l.timeZones || []; } catch { /* not a country */ }
    // Old codes (UK for GB) share zones with today's; keep the one that names itself.
    if (new Intl.DisplayNames("en", { type: "region", fallback: "none" }).of(code)) for (const z of list) { const c = canonical(z); if (c && !zones.has(c)) zones.set(c, new Intl.Locale(`und-${code}`).maximize().region || code); }
  }
  return zones;
}
export const countryCode = (tz: unknown): string => (typeof tz === "string" && tz.length < 60 && tz.includes("/") ? all().get(canonical(tz)) || "" : "");
export const countryName = (code: string): string => (code ? new Intl.DisplayNames("en", { type: "region" }).of(code) || "" : "");
