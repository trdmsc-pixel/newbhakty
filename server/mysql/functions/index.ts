/** Calls a server function by name (`/rest/v1/rpc/<name>`): who may call it, its inputs, its answer. */
import { isArray, isJson, type Column } from "../ddl.js";
import { RestError, translate } from "../rest.js";
import type { Who } from "../rules.js";
import { Refused, transact, type Row, type Shop, type Tx } from "../store.js";
import { fromMysql, toMysql } from "../values.js";
import { UUID } from "../words.js";
import catalog from "./catalog.json" with { type: "json" };
import { keys } from "./keys.js";
import { moneyFns } from "./money.js";
import { portal } from "./portal.js";
import { studio } from "./studio.js";
import type { Fn } from "./tools.js";

type Entry = { args: { name: string; type: string; default?: string }[]; returns: string; open?: "anyone" | "signed in" | "server"; asCaller?: boolean };
const LIST = catalog as unknown as Record<string, Entry>;
export const functions: Record<string, Fn> = { ...portal, ...studio, ...moneyFns, ...keys };

const YES = /^\s*(t|true|y|yes|on|1)\s*$/i, NO = /^\s*(f|false|n|no|off|0)\s*$/i;
/** An input in the form its declared type gives it. */
export function cast(type: string, v: any): any {
  if (v === null || v === undefined) return null;
  const bad = () => { throw new Refused(`invalid input syntax for type ${type}: "${typeof v === "string" ? v : JSON.stringify(v)}"`, "22P02"); };
  if (isJson(type)) return v;
  if (isArray(type)) return Array.isArray(v) ? v.map((x) => cast(type.slice(0, -2), x)) : bad();
  switch (type) {
    case "boolean": return typeof v === "boolean" ? v : YES.test(String(v)) ? true : NO.test(String(v)) ? false : bad();
    case "uuid": return UUID.test(String(v)) ? String(v).toLowerCase() : bad();
    case "numeric": { const n = typeof v === "string" && !v.trim() ? NaN : Number(v); return Number.isFinite(n) ? n : bad(); }
    case "smallint": case "bigint": case "integer": { const n = typeof v === "string" && !v.trim() ? NaN : Number(v); return Number.isInteger(n) ? n : bad(); }
    case "date": return /^\d{4}-\d\d-\d\d/.test(String(v)) && !Number.isNaN(Date.parse(String(v).slice(0, 10))) ? String(v).slice(0, 10) : bad();
    case "timestamp with time zone": { const c = { name: "", type } as Column; try { return fromMysql(c, toMysql(c, v)); } catch { return bad(); } }
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
function fallback(d: string): any {
  const m = /^'((?:[^']|'')*)'::(.+)$/.exec(d);
  if (m) return isJson(m[2]) ? JSON.parse(m[1]) : m[1].replace(/''/g, "'");
  return d.startsWith("NULL") ? null : d === "true" ? true : d === "false" ? false : Number(d);
}
export function inputs(name: string, given: Row): Row {
  const f = LIST[name], known = new Set(f?.args.map((a) => a.name));
  if (!f || !functions[name] || Object.keys(given).some((k) => !known.has(k)) || f.args.some((a) => given[a.name] === undefined && a.default === undefined)) {
    const asked = Object.keys(given).sort().join(", ");
    throw new RestError(404, "PGRST202", `Could not find the function public.${name}${asked ? `(${asked})` : " without parameters"} in the schema cache`);
  }
  return Object.fromEntries(f.args.map((a) => [a.name, given[a.name] === undefined ? fallback(a.default!) : cast(a.type, given[a.name])]));
}
export const mayCall = (w: Who, name: string) => { const o = LIST[name]?.open; return o === "anyone" || (o === "signed in" && w.role !== "anon") || (o !== undefined && w.role === "service_role"); };

/** Runs one function in one transaction and gives its answer. */
export async function call(shop: Shop, who: Who, name: string, given: Row = {}, keep?: (out: any, tx: Tx) => boolean): Promise<any> {
  try {
    const args = inputs(name, given);
    if (!mayCall(who, name)) throw new RestError(who.role === "anon" ? 401 : 403, "42501", `permission denied for function ${name}`);
    return (await transact(shop, who, (tx) => functions[name](tx, args), keep)) ?? null;
  } catch (e) { throw e instanceof RestError ? e : translate(e); }
}
export const returnsNothing = (name: string) => LIST[name]?.returns === "void";
