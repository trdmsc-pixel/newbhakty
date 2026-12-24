/**
 * Local proof that the MySQL tables hold exactly what the Postgres tables hold.
 * Adds awkward made-up rows to a throwaway Postgres copy, copies them, compares row by row,
 * then sends the same bad rows to both sides and checks that both refuse or accept them alike.
 * Needs PGREF (psql arguments) and MYSQL_TEST_URL (a new, empty, local database). It removes nothing.
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { createAll, isArray, isJson, q, type Column, type Schema } from "../../server/mysql/ddl.js";
import { brokenLinks, CONNECTION, copyTable, prepare, type Row, type Source } from "../../server/mysql/copy.js";
import { toMysql } from "../../server/mysql/values.js";

const url = process.env.MYSQL_TEST_URL || "";
if (!/@127\.0\.0\.1:/.test(url)) throw new Error("Only a local test database is allowed.");
const schema: Schema = JSON.parse(fs.readFileSync(new URL("../../server/mysql/schema.json", import.meta.url), "utf8"));
const args = [...(process.env.PGREF || "").split(" "), "-X", "-q", "-At"];
function pg(sql: string, keepGoing = false): { out: string; err: string } {
  const r = spawnSync("psql", keepGoing ? args : [...args, "-v", "ON_ERROR_STOP=1"], { input: `set timezone='UTC';\nset session_replication_role=replica;\n${sql}`, encoding: "utf8", maxBuffer: 1 << 29 });
  if (r.status && !keepGoing) throw new Error(r.stderr.slice(0, 400));
  return { out: r.stdout, err: r.stderr };
}

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join("");
const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
const words = ["नमस्ते जय श्री राम", "🎬🔥 final v2", "it's \"quoted\" \\ back\\slash", "  spaces around  ", "line\nbreak\ttab", "ÀÉ ß 漢字", "Plain", "plain", "100% _under_", "0", "null", "x".repeat(200)];
const json = () => pick<any>([{}, [], { b: 1, a: [1, 2.5, null, true, "नमस्ते"], nested: { "key with 'quote'": "🔥\\n" } }, [{ url: "https://x.y/a?b=1&c=2", n: -0.25 }], "text", 12345678901, null, { big: "y".repeat(5000) }]);
const time = () => new Date(1.6e12 + rnd() * 2e11).toISOString().slice(0, 19) + pick(["", ".5", ".123456", ".000001", ".100000"]);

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
