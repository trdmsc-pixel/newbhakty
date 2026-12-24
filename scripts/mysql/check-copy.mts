/**
 * Local proof that the MySQL tables hold exactly what the Postgres tables hold.
 * Adds awkward made-up rows to a throwaway Postgres copy, copies them, compares row by row,
 * then sends the same bad rows to both sides and checks that both refuse or accept them alike.
 * Needs PGREF (psql arguments) and MYSQL_TEST_URL (a new, empty, local database). It removes nothing.
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { createAll, isJson, q, type Column, type Schema } from "../../server/mysql/ddl.js";
import { brokenLinks, CONNECTION, copyTable, prepare, type Row, type Source } from "../../server/mysql/copy.js";
import { toMysql } from "../../server/mysql/values.js";
import { hex, madeUp, pick, uuid } from "./made-up.mjs";

const url = process.env.MYSQL_TEST_URL || "";
if (!/@127\.0\.0\.1:/.test(url)) throw new Error("Only a local test database is allowed.");
const schema: Schema = JSON.parse(fs.readFileSync(new URL("../../server/mysql/schema.json", import.meta.url), "utf8"));
const args = [...(process.env.PGREF || "").split(" "), "-X", "-q", "-At"];
function pg(sql: string, keepGoing = false): { out: string; err: string } {
  const r = spawnSync("psql", keepGoing ? args : [...args, "-v", "ON_ERROR_STOP=1"], { input: `set timezone='UTC';\nset session_replication_role=replica;\n${sql}`, encoding: "utf8", maxBuffer: 1 << 29 });
  if (r.status && !keepGoing) throw new Error(r.stderr.slice(0, 400));
  return { out: r.stdout, err: r.stderr };
}

const value = madeUp(schema);
const names = Object.keys(schema);
const db = await mysql.createConnection({ uri: url, ...CONNECTION });
await prepare(db);
const [old] = await db.query<any[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE()");
if (Number(old[0].n)) throw new Error("The MySQL test database must be new and empty.");
for (const sql of createAll(schema)) await db.query(sql);
await db.query("SET foreign_key_checks=0");

const insert = (n: string, row: Row) => {
  const cols = Object.keys(row).map((c) => `"${c}"`).join(",");
  return `insert into public.${n}(${cols}) select ${cols} from jsonb_populate_record(null::public.${n}, $j$${JSON.stringify(row)}$j$::jsonb);\n`;
};
let sql = "";
for (const n of names) for (let i = 0; i < 40; i++) {
  const row: Row = Object.fromEntries(schema[n].columns.filter((c) => !c.generated).map((c) => [c.name, value(n, c)]));
  if (schema[n].columns.some((c) => c.name === "id" && c.type === "integer")) row.id = i + 1;
  sql += insert(n, row);
}
pg(sql, true); // a made-up row that breaks a rule is simply not added

const source: Source = {
  async *rows(t) {
    const out = pg(`select to_jsonb(x) from public.${t} x`).out.trim();
    yield out ? out.split("\n").map((l) => JSON.parse(l)) : [];
  },
};
let rows = 0, wrong = 0;
const empty: string[] = [];
for (const n of names) {
  const r = await copyTable(db, n, schema[n], source).catch((e) => ({ table: n, from: -1, to: 0, missing: 0, extra: 0, error: String(e.message).slice(0, 300) }));
  rows += r.to;
  if (!r.from) empty.push(n);
  if (r.from !== r.to || r.missing || r.extra) { wrong++; console.log("DIFFERENT", JSON.stringify(r)); }
}
console.log(`${names.length} tables, ${rows} rows compared, ${wrong} tables differ, no test rows in: ${empty.join(", ") || "none"}`);
const links = await brokenLinks(db, schema);
console.log(`link checker sees the made-up broken links: ${links.length > 0}`);

// The same bad or repeated row must be refused, or accepted, by both.
type Try = { n: string; c: Column; row: Row; bad: any };
const tries: Try[] = [];
for (const n of names) {
  const cols = schema[n].columns.filter((c) => !c.generated);
  const pk = schema[n].constraints.find((k) => k.kind === "p")!.columns;
  const have = pg(`select to_jsonb(x) from public.${n} x limit 4`).out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  for (const base of have) for (const c of cols) {
    const row = Object.fromEntries(cols.map((x) => [x.name, base[x.name]]));
    for (const p of pk) {
      const col = cols.find((x) => x.name === p)!;
      row[p] = col.type === "uuid" ? uuid() : col.type === "integer" ? 9000 + tries.length : col.type === "text" ? hex(12) : row[p];
    }
    const bad = c.type === "text" ? pick(["", "   ", "not allowed", null]) : /int|numeric/.test(c.type) ? pick([-1, 0, 501, null]) : isJson(c.type) ? pick<any>([[], {}, "x"])
      : c.type === "uuid" ? pick([null, uuid()]) : c.type === "boolean" ? pick([null, true]) : null;
    if (!pk.includes(c.name)) row[c.name] = bad;
    tries.push({ n, c, row, bad });
  }
}
const answers = pg(tries.map((t, i) => `begin;\n${insert(t.n, t.row)}\\if :ERROR\n\\echo T${i} no :LAST_ERROR_MESSAGE\n\\else\n\\echo T${i} ok\n\\endif\nrollback;\n`).join(""), true).out;
const pgSays = new Map([...answers.matchAll(/^T(\d+) (.*)$/gm)].map((m) => [Number(m[1]), m[2]]));
let refused = 0, disagree = 0;
for (const [i, t] of tries.entries()) {
  const cols = schema[t.n].columns.filter((c) => !c.generated);
  let b = "ok";
  await db.beginTransaction();
  try { await db.query(`INSERT INTO ${q(t.n)} (${cols.map((x) => q(x.name)).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((x) => toMysql(x, t.row[x.name]))); } catch (e: any) { b = e.message; }
  await db.rollback();
  const a = pgSays.get(i) ?? "no answer";
  if (a !== "ok" && b !== "ok") refused++;
  if ((a === "ok") !== (b === "ok") && disagree++ < 14) console.log("RULE DIFFERS", t.n, t.c.name, JSON.stringify(t.bad), "| postgres:", a.slice(0, 130), "| mysql:", b.slice(0, 130));
}
console.log(`${tries.length} rule tries, ${refused} refused by both, ${disagree} disagreements`);
await db.end();
process.exit(wrong || disagree ? 1 : 0);
