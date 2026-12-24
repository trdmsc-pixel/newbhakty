/** Local proof of the copier: a made-up Postgres (PGREF) copied into a new, empty MySQL (MYSQL_TEST_URL), changed, copied again, and everybody's view of both compared. */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { SERVER } from "../../server/mysql/auth.js";
import { CONNECTION } from "../../server/mysql/copy.js";
import type { Schema } from "../../server/mysql/ddl.js";
import { mirror, type From } from "../../server/mysql/mirror.js";
import { Rest } from "../../server/mysql/rest.js";
import { whoIs } from "../../server/mysql/rules.js";

const uri = process.env.MYSQL_TEST_URL || "", load = (f: string) => JSON.parse(fs.readFileSync(new URL(`../../server/mysql/${f}`, import.meta.url), "utf8")), schema: Schema = load("schema.json"), views = load("views.json");
if (!/@127\.0\.0\.1:/.test(uri)) throw new Error("Only local test databases are allowed.");
const pg = (sql: string) => { const r = spawnSync("psql", [...(process.env.PGREF || "").split(" "), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: `set timezone='UTC';\n${sql}`, encoding: "utf8", maxBuffer: 1 << 29 }); if (r.status) throw new Error(r.stderr.slice(0, 400)); return r.stdout.trim(); };
const from: From = { url: "http://old", key: "k", fetch: (async (u: any) => {
  const x = new URL(u), name = x.pathname.split("/").pop()!, p = x.searchParams;
  if (name === "studio_move_logins") return new Response(pg("select public.studio_move_logins()"));
  const order = p.get("order")!.replace(/\.asc/g, ""), total = pg(`select count(*) from public.${name}`);
  return new Response(pg(`select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select ${p.get("select")!.split(",").map((c) => `"${c}"`)} from public.${name} order by ${order} limit ${p.get("limit")} offset ${p.get("offset")}) x`), { status: 200, headers: { "content-range": `0-1/${total}` } });
}) as any };
const db = await mysql.createConnection({ uri, ...CONNECTION }), sum = (r: any) => r.tables.reduce((a: any, t: any) => ({ rows: a.rows + t.rows, added: a.added + t.added, changed: a.changed + t.changed, removed: a.removed + t.removed, left: a.left + t.left }), { rows: 0, added: 0, changed: 0, removed: 0, left: 0 });
const one = await mirror(db, schema, from); console.log("first copy", sum(one));
const two = await mirror(db, schema, from); console.log("again", sum(two));
pg(`set session_replication_role=replica; update public.studio_tasks set title=title||' ✎' where id in (select id from public.studio_tasks limit 3); delete from public.studio_expenses where id in (select id from public.studio_expenses limit 2);
  with x as (select id, key, row_number() over (order by id) n from public.studio_tasks limit 2) update public.studio_tasks t set key='swap'||n from x where x.id=t.id;`);
const three = await mirror(db, schema, from); console.log("after changes", sum(three));
const pool = mysql.createPool({ uri, ...CONNECTION }), rest = new Rest({ pool, schema, views }), ask = async (s: string, p: any[]) => (await pool.query<any[]>(s, p))[0];
let same = 0, stricter = 0; const bad: string[] = [], STRICT = new Set((process.env.STRICTER || "").split(","));
for (const l of pg(`${fs.readFileSync(new URL("who-sees-what.sql", import.meta.url), "utf8")} select who||'|'||what||'|'||saw from seen;`).split("\n")) {
  const [id, what, saw] = l.split("|"); if (!(what in schema) && !(what in views)) continue;
  const u = id === "visitor" ? null : (await ask("SELECT id,email FROM auth_users WHERE id=?", [id]))[0], who = u ? await whoIs(ask, one.logins.owners, { role: "authenticated", uid: u.id, email: u.email }) : { ...SERVER, role: "anon" as const };
  const mine = await rest.seen(who, what); if (mine === saw) same++; else if (STRICT.has(what)) stricter++; else bad.push(`${id} ${what}: Postgres ${saw}, MySQL ${mine}`);
}
console.log(`who sees what: ${same} the same, ${stricter} stricter on purpose, ${bad.length} different`); bad.slice(0, 15).forEach((b) => console.log(b));
process.exit(sum(three).left + sum(one).left + sum(two).added + bad.length ? 1 : 0);
