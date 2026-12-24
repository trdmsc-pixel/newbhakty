/** Small text, number and date helpers that behave exactly like their Postgres namesakes. */
import { round } from "./store.js";

export const btrim = (s: any): string => String(s ?? "").replace(/^ +| +$/g, "");
export const blank = (s: any): string | null => (s === null || s === undefined || s === "" ? null : String(s));
export const left = (s: any, n: number): any => (s === null || s === undefined ? null : [...String(s)].slice(0, n).join(""));
export const len = (s: any): number => [...String(s ?? "")].length;
/** `obj->>'key'` */
export const txt = (o: any, k: string): string | null => { const v = o && typeof o === "object" ? o[k] : null; return v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v); };
/** One value of a mixed text: anything missing makes the whole text missing. */
export const glue = (...p: any[]): string | null => (p.some((x) => x === null || x === undefined) ? null : p.join(""));
const grouped = (n: number, lang: string, digits = 2) => round(n, digits).toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const money = (n: any): string | null => (n === null || n === undefined ? null : grouped(Number(n), "en-US"));
export const rupees = (n: any): string | null => (n === null || n === undefined ? null : grouped(Number(n), "en-IN"));
/** A number as Postgres prints it when it has two decimals. */
export const plain2 = (n: any): string => round(Number(n), 2).toFixed(2);
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayText = (d: any): string | null => (d ? `${String(d).slice(8, 10)} ${MONTHS[Number(String(d).slice(5, 7)) - 1]} ${String(d).slice(0, 4)}` : null);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86400000);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const revisionTitle = (t: any) => btrim(String(t ?? "").replace(/^[\s\S]*? R\d+:/, ""));
