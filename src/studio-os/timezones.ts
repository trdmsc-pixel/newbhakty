/**
 * Client time zones: a short list of the zones the studio's clients are in, with the country
 * each belongs to, so the Clients screen can say "New York, United States · UTC−5" instead of
 * just the last part of the IANA name.
 */

export const DEFAULT_CLIENT_TZ = "Asia/Kolkata";

export const CLIENT_TIMEZONES: { tz: string; country: string; cc: string }[] = [
  { tz: "Asia/Kolkata", country: "India", cc: "IN" },
  { tz: "America/New_York", country: "United States", cc: "US" },
  { tz: "America/Chicago", country: "United States", cc: "US" },
  { tz: "America/Denver", country: "United States", cc: "US" },
  { tz: "America/Los_Angeles", country: "United States", cc: "US" },
  { tz: "America/Toronto", country: "Canada", cc: "CA" },
  { tz: "America/Vancouver", country: "Canada", cc: "CA" },
  { tz: "America/Sao_Paulo", country: "Brazil", cc: "BR" },
  { tz: "America/Argentina/Buenos_Aires", country: "Argentina", cc: "AR" },
  { tz: "America/Mexico_City", country: "Mexico", cc: "MX" },
  { tz: "Europe/London", country: "United Kingdom", cc: "GB" },
  { tz: "Europe/Dublin", country: "Ireland", cc: "IE" },
  { tz: "Europe/Paris", country: "France", cc: "FR" },
  { tz: "Europe/Berlin", country: "Germany", cc: "DE" },
  { tz: "Europe/Amsterdam", country: "Netherlands", cc: "NL" },
  { tz: "Europe/Zurich", country: "Switzerland", cc: "CH" },
  { tz: "Europe/Moscow", country: "Russia", cc: "RU" },
  { tz: "Asia/Dubai", country: "United Arab Emirates", cc: "AE" },
  { tz: "Asia/Kathmandu", country: "Nepal", cc: "NP" },
  { tz: "Asia/Dhaka", country: "Bangladesh", cc: "BD" },
  { tz: "Asia/Singapore", country: "Singapore", cc: "SG" },
  { tz: "Asia/Hong_Kong", country: "Hong Kong", cc: "HK" },
  { tz: "Asia/Shanghai", country: "China", cc: "CN" },
  { tz: "Asia/Tokyo", country: "Japan", cc: "JP" },
  { tz: "Australia/Sydney", country: "Australia", cc: "AU" },
  { tz: "Australia/Perth", country: "Australia", cc: "AU" },
  { tz: "Pacific/Auckland", country: "New Zealand", cc: "NZ" },
  { tz: "Africa/Johannesburg", country: "South Africa", cc: "ZA" },
];

const BY_TZ = new Map(CLIENT_TIMEZONES.map((z) => [z.tz, z]));

/** "UTC+5:30", "UTC−5" for the zone right now (follows daylight saving). */
export function utcOffsetLabel(tz: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!part) return "";
    const off = part.replace(/^GMT/, "");
    return off ? `UTC${off.replace("-", "−")}` : "UTC";
  } catch {
    return "";
  }
}

export function cityOf(tz: string): string {
  return (tz.split("/").pop() || tz).replace(/_/g, " ");
}

export function describeTimezone(tz: string | null | undefined) {
  const zone = tz || DEFAULT_CLIENT_TZ;
  const known = BY_TZ.get(zone);
  return {
    tz: zone,
    city: cityOf(zone),
    country: known?.country || "",
    cc: known?.cc || "",
    offset: utcOffsetLabel(zone),
  };
}

/** Short label for lists: "New York, US · UTC−5". */
export function shortTimezoneLabel(tz: string | null | undefined): string {
  const d = describeTimezone(tz);
  return `${d.city}${d.cc ? `, ${d.cc}` : ""}${d.offset ? ` · ${d.offset}` : ""}`;
}

// Phone country codes → a likely zone, used only to flag clients still on the India default.
const DIAL_CODES: [string, string][] = [
  ["+971", "Asia/Dubai"],
  ["+977", "Asia/Kathmandu"],
  ["+880", "Asia/Dhaka"],
  ["+353", "Europe/Dublin"],
  ["+91", "Asia/Kolkata"],
  ["+44", "Europe/London"],
  ["+33", "Europe/Paris"],
  ["+49", "Europe/Berlin"],
  ["+31", "Europe/Amsterdam"],
  ["+41", "Europe/Zurich"],
  ["+65", "Asia/Singapore"],
  ["+852", "Asia/Hong_Kong"],
  ["+86", "Asia/Shanghai"],
  ["+81", "Asia/Tokyo"],
  ["+61", "Australia/Sydney"],
  ["+64", "Pacific/Auckland"],
  ["+27", "Africa/Johannesburg"],
  ["+55", "America/Sao_Paulo"],
  ["+54", "America/Argentina/Buenos_Aires"],
  ["+52", "America/Mexico_City"],
  ["+7", "Europe/Moscow"],
  ["+1", "America/New_York"],
];

export function timezoneFromPhone(phone: string | null | undefined): string | null {
  const p = (phone || "").replace(/[\s().-]/g, "");
  if (!p.startsWith("+")) return null;
  const hit = DIAL_CODES.find(([code]) => p.startsWith(code));
  return hit ? hit[1] : null;
}

/**
 * When a client is still on the India default but a contact's phone number is from another
 * country, return the zone that number suggests, so the screen can say the zone looks unset.
 */
export function suggestedTimezone(client: { timezone?: string; contacts?: { phone?: string }[] }): string | null {
  if ((client.timezone || DEFAULT_CLIENT_TZ) !== DEFAULT_CLIENT_TZ) return null;
  for (const c of client.contacts || []) {
    const tz = timezoneFromPhone(c.phone);
    if (tz && tz !== DEFAULT_CLIENT_TZ) return tz;
  }
  return null;
}
