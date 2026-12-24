/** Values in and out of MySQL, in exactly the form the app receives from Supabase today. */
import { isArray, isJson, type Column } from "./ddl.js";

/** App → MySQL. */
export function toMysql(c: Column, v: any): any {
  if (v === undefined || v === null) return null;
  if (isJson(c.type) || isArray(c.type)) return JSON.stringify(v);
  if (c.type === "boolean") return v === true || v === "true" || v === 1 ? 1 : 0;
  if (c.type === "timestamp with time zone") return utc(v);
  if (c.type === "timestamp without time zone") return String(v).replace("T", " ").replace(/(Z|[+-]\d\d(:?\d\d)?)$/, "");
  if (c.type === "uuid") return String(v).toLowerCase();
  return typeof v === "object" ? JSON.stringify(v) : v;
}

/** Keeps all six decimals of the second, which a JavaScript date would lose. */
export function utc(v: any): string {
  if (v instanceof Date) return v.toISOString().slice(0, 23).replace("T", " ");
  const s = String(v).trim();
  const m = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::(\d\d)(?:\.(\d{1,}))?)?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i.exec(s);
  if (!m) { const d = new Date(s); if (Number.isNaN(d.getTime())) throw new Error(`invalid input syntax for type timestamp with time zone: "${s}"`); return utc(d); }
  const zone = !m[5] || /z/i.test(m[5]) ? "Z" : m[5].length === 3 ? `${m[5]}:00` : m[5].replace(/^(...)(\d\d)$/, "$1:$2");
  const base = new Date(`${m[1]}T${m[2] || "00:00"}:${m[3] || "00"}${zone}`);
  if (Number.isNaN(base.getTime())) throw new Error(`date/time field value out of range: "${s}"`);
  return base.toISOString().slice(0, 19).replace("T", " ") + (m[4] ? "." + (m[4] + "000000").slice(0, 6) : "");
}

const trimFraction = (s: string) => s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

/** MySQL (read as text) → app. */
export function fromMysql(c: Column, v: any): any {
  if (v === null || v === undefined) return null;
  if (isJson(c.type) || isArray(c.type)) return typeof v === "string" ? JSON.parse(v) : v;
  if (c.type === "boolean") return Number(v) === 1;
  if (c.type === "timestamp with time zone") return trimFraction(String(v).replace(" ", "T")) + "+00:00";
  if (c.type === "timestamp without time zone") return trimFraction(String(v).replace(" ", "T"));
  if (c.type === "time without time zone") return trimFraction(String(v));
  if (c.type.startsWith("numeric") || ["smallint", "integer", "bigint"].includes(c.type)) return Number(v);
  return String(v);
}
