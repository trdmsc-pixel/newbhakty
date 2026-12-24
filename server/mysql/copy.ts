/** Copies every table into MySQL and proves, row by row, that both sides hold the same data. */
import { createHash } from "node:crypto";
import type { Connection } from "mysql2/promise";
import { q, type Schema, type Table } from "./ddl.js";
import { fromMysql, toMysql } from "./values.js";

export type Row = Record<string, any>;
export type Source = { rows(table: string): AsyncIterable<Row[]> };

/** Every connection must be opened with these, so dates and numbers are never changed on the way. */
export const CONNECTION = { charset: "utf8mb4", timezone: "Z", dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false, jsonStrings: true } as const;
export async function prepare(db: Connection) {
  await db.query("SET SESSION wait_timeout=600, time_zone='+00:00', sql_mode='STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'");
}

const stable = (v: any): any => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v;
export const fingerprint = (t: Table, row: Row) => createHash("sha256").update(JSON.stringify(t.columns.map((c) => stable(row[c.name] ?? null)))).digest("hex");

export async function readTable(db: Connection, name: string, t: Table): Promise<Row[]> {
  const [rows] = await db.query<any[]>(`SELECT ${t.columns.map((c) => q(c.name)).join(", ")} FROM ${q(name)}`);
  return rows.map((r) => Object.fromEntries(t.columns.map((c) => [c.name, fromMysql(c, r[c.name])])));
}

export type Report = { table: string; from: number; to: number; missing: number; extra: number };

export async function copyTable(db: Connection, name: string, t: Table, source: Source): Promise<Report> {
  const cols = t.columns.filter((c) => !c.generated);
  const want = new Map<string, number>();
  let from = 0;
  for await (const batch of source.rows(name)) {
    if (!batch.length) continue;
    from += batch.length;
    for (const r of batch) { const f = fingerprint(t, r); want.set(f, (want.get(f) || 0) + 1); }
    // Small groups: shared hosting limits the size of one request.
    for (let i = 0; i < batch.length; i += 50) {
      const part = batch.slice(i, i + 50);
      await db.query(`INSERT INTO ${q(name)} (${cols.map((c) => q(c.name)).join(", ")}) VALUES ${part.map(() => `(${cols.map(() => "?").join(",")})`).join(",")}`,
        part.flatMap((r) => cols.map((c) => toMysql(c, r[c.name]))));
    }
  }
  const have = await readTable(db, name, t);
  let extra = 0;
  for (const r of have) { const f = fingerprint(t, r); const n = want.get(f); if (!n) extra++; else if (n === 1) want.delete(f); else want.set(f, n - 1); }
  return { table: name, from, to: have.length, missing: [...want.values()].reduce((a, b) => a + b, 0), extra };
}

/** Links are switched off while loading, so they are checked here one by one. */
export async function brokenLinks(db: Connection, schema: Schema): Promise<string[]> {
  const bad: string[] = [];
  for (const [name, t] of Object.entries(schema)) for (const k of t.constraints) {
    if (k.kind !== "f") continue;
    const [r] = await db.query<any[]>(`SELECT COUNT(*) n FROM ${q(name)} a LEFT JOIN ${q(k.refTable!)} b ON ${k.columns.map((c, i) => `a.${q(c)}=b.${q(k.refColumns![i])}`).join(" AND ")} WHERE ${k.columns.map((c) => `a.${q(c)} IS NOT NULL`).join(" AND ")} AND b.${q(k.refColumns![0])} IS NULL`);
    if (Number(r[0].n)) bad.push(`${name}.${k.columns.join(",")} → ${k.refTable}: ${r[0].n}`);
  }
  return bad;
}
