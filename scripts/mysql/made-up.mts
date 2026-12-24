/** Made-up rows full of awkward values, for the local database checks. */
import { isArray, isJson, type Column, type Schema } from "../../server/mysql/ddl.js";

let seed = Number(process.env.SEED || 7);
export const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
export const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
export const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join("");
export const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
const words = ["नमस्ते जय श्री राम", "🎬🔥 final v2", "it's \"quoted\" \\ back\\slash", "  spaces around  ", "line\nbreak\ttab", "ÀÉ ß 漢字", "Plain", "plain", "100% _under_", "0", "null", "x".repeat(200)];
const json = () => pick<any>([{}, [], { b: 1, a: [1, 2.5, null, true, "नमस्ते"], nested: { "key with 'quote'": "🔥\\n" } }, [{ url: "https://x.y/a?b=1&c=2", n: -0.25 }], "text", 12345678901, null, { big: "y".repeat(5000) }]);
const time = () => new Date(1.6e12 + rnd() * 2e11).toISOString().slice(0, 19) + pick(["", ".5", ".123456", ".000001", ".100000"]);

export const madeUp = (schema: Schema) => {
function allowed(name: string, c: Column): any[] | null {
  if (c.enum) return c.enum;
  for (const k of schema[name].constraints) {
    if (k.kind !== "c" || k.columns.length !== 1 || k.columns[0] !== c.name) continue;
    const m = /ANY \(ARRAY\[([^\]]*)\]/.exec(k.def!);
    if (m) return m[1].split(", ").map((v) => v.replace(/^'|'::text$/g, ""));
  }
  return null;
}
function value(name: string, c: Column): any {
  if (name === "studio_mcp_money_views") {
    if (c.name === "definition") return { type: pick(["records", "report"]), filters: { q: "नमस्ते" } };
    if (c.name === "name" || c.name === "name_key") return hex(20);
  }
  const set = allowed(name, c);
  if (set) return pick(set.map((v) => (/^(small)?int/.test(c.type) ? Number(v) : v)));
  if (name === "studio_bank_accounts" && c.name === "account_last4") return String(1000 + Math.floor(rnd() * 8999));
  if (c.name === "fx_currency" || c.name === "fx_amount") return null;
  if (name === "studio_handoffs" && c.name === "items") return [{ t: "नमस्ते" }];
  if (name === "studio_mcp_servers" && c.name === "url") return `https://${hex(8)}.example`;
  if (name === "studio_premiere_edit_runs") {
    if (c.name === "input_fingerprint") return hex(64);
    if (c.name === "request_id") return hex(32);
    if (c.name === "upload_confirmed") return false;
    if (c.name === "clip_id") return null;
  }
  if (!c.notNull && rnd() < 0.2) return null;
  if (isArray(c.type)) return c.type === "uuid[]" ? [uuid()] : /int/.test(c.type) ? pick([[], [1, 2, 3]]) : pick([[], ["a,b", 'q"x', "नमस्ते", "", "{c}"], ["one"]]);
  if (isJson(c.type)) return c.notNull ? json() ?? {} : json();
  if (/^numeric/.test(c.type)) return c.type === "numeric(4,3)" ? pick([0, 1, 0.125]) : pick([1, 1234.5, 99999.99, 0.25]);
  switch (c.type) {
    case "uuid": return uuid();
    case "boolean": return rnd() < 0.5;
    case "smallint": case "integer": return 1 + Math.floor(rnd() * 400);
    case "bigint": return 5000000000 + Math.floor(rnd() * 1e6);
    case "date": return time().slice(0, 10);
    case "time without time zone": return pick(["07:30:00", "23:59:59.5"]);
    case "timestamp with time zone": return time() + pick(["Z", "+05:30"]);
    case "timestamp without time zone": return time();
  }
  return pick(words) + (rnd() < 0.7 ? hex(6) : "");
}
return value;
};
