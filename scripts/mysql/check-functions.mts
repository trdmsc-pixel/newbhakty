/**
 * Local proof that the rewritten functions and automatic rules do exactly what today's database does.
 * Runs the same call on a throwaway Postgres copy and on MySQL, then compares the answer, every changed row and every live message. Nothing is kept.
 * PGREF: psql arguments (a new copy). MYSQL_TEST_URL: a new, empty, local database. SEED, CASES (per function), ONLY (part of a name), SHOW.
 */
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { createAll, isArray, isJson, type Schema } from "../../server/mysql/ddl.js";
import { CONNECTION, copyTable, prepare, type Row } from "../../server/mysql/copy.js";
import { call, cast } from "../../server/mysql/functions/index.js";
import { hooks } from "../../server/mysql/hooks.js";
import { translate } from "../../server/mysql/rest.js";
import { canon, transact, type Changed, type Tx } from "../../server/mysql/store.js";
import { whoIs, type Who } from "../../server/mysql/rules.js";
import { hex, madeUp, pick, rnd, uuid } from "./made-up.mjs";

const url = process.env.MYSQL_TEST_URL || "", CASES = Number(process.env.CASES || 25), ONLY = process.env.ONLY || "", SHOW = Number(process.env.SHOW || 12);
if (!/@127\.0\.0\.1:/.test(url)) throw new Error("Only local test databases are allowed.");
const load = (f: string) => JSON.parse(fs.readFileSync(new URL(`../../server/mysql/${f}`, import.meta.url), "utf8"));
const schema: Schema = load("schema.json"), catalog: Record<string, any> = load("functions/catalog.json"), value = madeUp(schema), names = Object.keys(schema);
const args = [...(process.env.PGREF || "").split(" "), "-X", "-q", "-At"];
const now = Date.now(), ago = (days: number) => new Date(now - days * 864e5).toISOString().replace("Z", "+00:00"), day = (n: number) => ago(n).slice(0, 10);
const maybe = <T,>(v: T, p = 0.7): T | null => (rnd() < p ? v : null), some = <T,>(a: T[]) => a.filter(() => rnd() < 0.5), int = (n: number) => Math.floor(rnd() * n);

/* ---------- a small made-up studio that hangs together ---------- */
const N = 24, pool: Record<string, string[]> = Object.fromEntries(names.map((n) => [n, Array.from({ length: N }, uuid)]));
const people = { owner: uuid(), member: uuid(), admin: uuid(), approver: uuid(), viewer: uuid(), finance: uuid(), other: uuid(), stranger: uuid() }, P = Object.values(people);
const mail = (n: string) => `${n}@x.test`, MONEY = [11800, 5000, 118000.5, 999.99, 23600, 10620], rows: Record<string, Row[]> = {};
const client = (i: number) => pool.studio_clients[i], project = (i: number) => pool.studio_projects[i], owned = [0, 0, 1, 0, 2, 3, 0, 1];
const NAMES = ["Asha Films", "Bright Studio", "Demo Co", "Internal tests", "Asha Films West", "Kiran_100%"];
const special: Record<string, (r: Row, i: number) => Row | void> = {
  studio_members: (r, i) => Object.assign(r, { user_id: i === 0 ? people.owner : i === 1 ? people.member : null, role: i ? "editor" : "owner", is_active: true, archived_at: null, email: `m${i}@x.test`, name: `Member ${i}` }),
  studio_clients: (r, i) => Object.assign(r, { name: NAMES[i] ?? `Client ${i}`, organisation: pick([`Org ${i}`, NAMES[i] ?? "Org"]), archived_at: i < 4 || rnd() < 0.7 ? null : ago(3), directory_archived_at: maybe(ago(2), i < 4 ? 0 : 0.4), is_demo: i === 2, is_confidential: i === 5, email_pref: "instant" }),
  studio_client_contacts: (r, i) => Object.assign(r, i < 5 ? { auth_user_id: P[2 + i], is_portal_user: true, archived_at: null, portal_role: ["admin", "approver", "viewer", "finance", "admin"][i], email: `c${i}@x.test`, client_id: client(i < 4 ? 0 : 1), directory_client_id: i === 2 ? client(4) : null }
    : { auth_user_id: null, is_portal_user: rnd() < 0.7, archived_at: maybe(ago(1), 0.2), email: pick([null, " C1@x.test ", `z${i}@x.test`]), client_id: client(int(8)), directory_client_id: maybe(client(int(8)), 0.4) }, { portal_login_id: `TCS${i}` }),
  studio_projects: (r, i) => Object.assign(r, { code: i === 3 ? "abc" : `P${i}`, title: `Project ${i} ${pick(["🎬", "नमस्ते", ""])}`, client_id: client(owned[i] ?? int(8)), portal_visible: i < 6 || rnd() < 0.5, archived_at: i < 6 ? null : maybe(ago(2), 0.3), status: ["active", "lead", "delivered", "paid", "on_hold"][i] ?? pick(["active", "lost", "delivered"]), closed_at: maybe(ago(4), 0.2), is_confidential: i === 3, owner_member_id: i === 0 || i === 5 ? pool.studio_members[1] : pool.studio_members[0], current_gate_id: null }),
  studio_gates: (r, i) => Object.assign(r, { project_id: project(i % 5), order_index: Math.floor(i / 5), code: i >= 15 && i < 20 ? "G10" : `G${i}`, name: `Gate ${i}`, status: pick(["waiting_on_client", "waiting_on_client", "waiting_on_client", "not_started", "in_work", "approved", "skipped"]), portal_visible: rnd() < 0.9, archived_at: maybe(ago(1), 0.1), started_at: maybe(ago(rnd() * 20)), revision_round: int(3), revisions_included: 2, estimate_days: pick([1, 2.5]), actual_days: null }),
  studio_tasks: (r, i) => Object.assign(r, { project_id: project(i % 6), key: pick([`P${i % 6}-${i}`, `P${i % 6}-x${i}`, `KEY-${i}`]), title: pick(["Gate R2: fix this", "नमस्ते R1:  x", "no round"]), source: pick(["portal", "portal", "manual"]), source_ref: maybe("portal:gate:x:r2"), status: pick(["todo", "backlog", "in_progress", "done"]), gate_id: maybe(pool.studio_gates[int(20)]), responsibility: pick(["client", "client", "studio"]), portal_visible: rnd() < 0.8, archived_at: maybe(ago(1), 0.1) }),
  studio_change_requests: (r, i) => Object.assign(r, { project_id: project(i % 4), client_id: client(owned[i % 4]), status: pick(["proposed", "proposed", "submitted", "accepted"]), archived_at: null, title: `Change ${i}`, currency: maybe("INR", 0.9), proposed_amount: maybe(pick([1500, 2500.5]), 0.8), proposed_days: maybe(3) }),
  studio_assets: (r, i) => Object.assign(r, { project_id: project(i % 5), name: `Asset ${i}`, status: pick(["in_review", "in_review", "draft", "approved"]), portal_visible: rnd() < 0.85, archived_at: maybe(ago(1), 0.1), current_version_id: maybe(pool.studio_asset_versions[i]), approved_version_id: null, gate_id: null }),
  studio_asset_versions: (r, i) => Object.assign(r, { asset_id: pool.studio_assets[i], version: 1, archived_at: null }),
  studio_shots: (r, i) => Object.assign(r, { project_id: project(i % 5), shot_code: `S${i}`, status: pick(["client_review", "client_review", "approved"]), portal_visible: rnd() < 0.85, archived_at: maybe(ago(1), 0.1), preview_deliverable_id: null }),
  studio_deliverables: (r, i) => Object.assign(r, { project_id: project(i % 5), title: `File ${i}`, shared_with_client: rnd() < 0.8, archived_at: maybe(ago(1), 0.1), gate_id: maybe(pool.studio_gates[int(20)], 0.3) }),
  studio_review_comments: (r, i) => Object.assign(r, { project_id: project(i % 5), deliverable_id: pool.studio_deliverables[i % 5], parent_id: null, archived_at: null }),
  studio_handoffs: (r, i) => Object.assign(r, { project_id: project(i % 4), kind: pick(["cut", "delivery"]), title: "Pack", approver: maybe(pool.studio_client_contacts[int(2)], 0.4), items: [{ a: 1 }], response: maybe("accepted", 0.2), responded_by: null }),
  studio_portal_messages: (r, i) => Object.assign(r, { client_id: client(i % 3), contact_id: maybe(pool.studio_client_contacts[int(5)]), project_id: maybe(project(int(4))), parent_id: null, gate_id: null, from_studio: rnd() < 0.6, archived_at: maybe(ago(1), 0.1), created_at: ago(rnd() * 3), delivered_to_client_at: maybe(ago(1), 0.4), read_by_client_at: maybe(ago(1), 0.3), read_by_studio_at: maybe(ago(1), 0.3), delivered_to_studio_at: maybe(ago(1), 0.4) }),
  portal_message_receipts: (r, i) => Object.assign(r, { message_id: pool.studio_portal_messages[i], contact_id: pool.studio_client_contacts[i % 5] }),
  studio_portal_notifications: (r, i) => Object.assign(r, { client_id: client(i % 3), project_id: null, gate_id: null, read_at: maybe(ago(1), 0.3), email_status: pick(["pending", "none"]) }),
  studio_prompts: (r, i) => Object.assign(r, { code: `C${i}`, project_id: project(i % 6), title: `Prompt ${i}`, prompt: `Text ${i}`, negative: maybe("no blur"), source: pick(["studio", "claude", "chatgpt"]), revision: i % 3 ? 2 : 1, current_version: i % 3 === 1 ? 1 : null, archived_at: maybe(ago(1), 0.1), revised_at: ago(5), revised_by: "studio", revision_request: pick([null, { status: "open", feedback: "too dark" }, { status: "open", feedback: "fix", fix_request: pool.studio_ai_fix_requests[i] }]) }),
  studio_prompt_versions: (r, i) => Object.assign(r, { prompt_id: pool.studio_prompts[(i >> 1) * 1 + (i >> 2)], version: 1 + (i % 2), project_id: null, title: maybe("Old title"), prompt: `Version text ${i}` }),
  studio_ai_fix_requests: (r, i) => Object.assign(r, { prompt_id: pool.studio_prompts[i], project_id: project(i % 6), status: pick(["proposed", "proposed", "proposed", "question", "called", "applied", "failed"]), round: 1 + (i % 2), provider: pick(["claude", "chatgpt", "mcp"]), ai_name: pick(["Claude", "Nova Pro!", "--"]), base_version: 1 }),
  studio_ai_fix_messages: (r, i) => Object.assign(r, { request_id: pool.studio_ai_fix_requests[i], project_id: project(i % 6), round: 1 + (i % 2), type: "proposal", author: "ai", body: pick(["Made it brighter", ""]), proposal: pick([{ new_prompt: `Better ${i}` }, { new_prompt: `Better ${i}`, new_negative: "" }, { new_prompt: "x", new_negative: "text" }, { new_prompt: "" }]) }),
  studio_bank_accounts: (r, i) => Object.assign(r, { account_last4: i ? String(5000 + i) : "4232", archived_at: null, is_company: i < 2, name: `Bank ${i}`, bank: `B${i}` }),
  studio_client_payer_aliases: (r, i) => Object.assign(r, { client_id: client(i % 6), pattern: ["ASHA FILMS", "Bright", "DEMO", "INT", "asha", "kiran p"][i] ?? `payer ${i}`, is_ambiguous: i % 3 === 2, archived_at: i < 6 ? null : maybe(ago(1), 0.3) }),
  studio_money_receipts: (r, i) => { const fx = i % 4 === 3, c = pick([client(0), client(0), client(1), null]); return Object.assign(r, { account_id: pool.studio_bank_accounts[0], amount_inr: fx ? 83500 : pick(MONEY), fx_currency: fx ? "USD" : null, fx_amount: fx ? 1000 : null, fx_rate: fx ? maybe(83.5) : null, txn_date: day(int(200)), bank_ref: maybe(`REF${i}`), client_id: c, suggested_client_id: c ? null : maybe(client(int(3)), 0.5), project_id: null, category: rnd() < 0.85 ? "client_receipt" : "other", status: "unallocated", allocated_inr: 0, archived_at: maybe(ago(1), 0.08), payer_label: pick([null, "ASHA FILMS PVT", "Bright Pvt", "someone"]), narration: `NEFT ${i} asha` }); },
  studio_invoices: (r, i) => { const usd = i % 4 === 3, total = usd ? 1000 : pick(MONEY), c = pick([0, 0, 1, 2]), draft = i % 6 === 5; return Object.assign(r, { number: draft ? null : i === 1 ? "INV-00008" : `T/${i}`, sequence: null, kind: i % 9 === 8 ? "credit_note" : "tax_invoice", status: draft ? "draft" : i % 11 === 10 ? "cancelled" : "issued", client_id: client(c), project_id: maybe(project(c === 2 ? 4 : c === 1 ? 2 : 0)), payment_id: maybe(pool.studio_payments[i], 0.5), issue_date: day(int(260)), due_date: maybe(day(int(120) - 30)), currency: usd ? "USD" : "INR", fx_rate: usd ? 83.25 : 1, total, amount_payable: total, amount_paid: 0, total_in_base: usd ? 83250 : total, doc: pick<any>([{}, { tdsAmount: "500" }, { a: [1] }]), tds_withheld: maybe(100, 0.15), public_token: hex(36), source: null, source_id: null, viewed_at: maybe(ago(2), 0.3), origin: "studio_os", shared_with_client: rnd() < 0.7 }); },
  studio_invoice_projects: (r, i) => Object.assign(r, { invoice_id: pool.studio_invoices[i], project_id: project(i % 3) }),
  studio_payments: (r, i) => Object.assign(r, { project_id: project(i % 5), invoice_no: maybe(`T/${i}`), amount: pick(MONEY), currency: "INR", tds_amount: maybe(100, 0.3), received_amount: maybe(0), status: pick(["sent", "draft", "overdue"]), archived_at: maybe(ago(1), 0.1) }),
  studio_invoice_payments: (r, i) => Object.assign(r, { invoice_id: pool.studio_invoices[i % 5], amount: 100, amount_in_base: 100, currency: "INR", paid_on: day(int(90)) }),
  studio_receipt_allocations: (r, i) => {
    const inv = rows.studio_invoices[i], legacy = i % 3 !== 0 || !inv, rec = rows.studio_money_receipts[i], usd = inv.currency === "USD", same = !legacy && rec && !rec.archived_at && (rec.fx_currency ?? "INR") === inv.currency, n = pick([1000, inv.total, 100]), inr = usd ? n * 83 : n;
    if (i > 14 || inv.status !== "issued") return Object.assign(r, { invoice_id: inv.id, receipt_id: null, method: "legacy_migrated", amount_inr: 1, amount_invoice_ccy: 1, archived_at: ago(3), legacy_payment_id: null, replaced_by: null, remainder_of: null });
    if (same && inr <= rec.amount_inr) Object.assign(rec, { allocated_inr: inr, status: inr === rec.amount_inr ? "allocated" : "partly_allocated" });
    Object.assign(inv, { amount_paid: n, amount_payable: Math.max(0, inv.total - n), status: n >= inv.total ? "paid" : "partly_paid" });
    const ok = same && inr <= rec.amount_inr;
    return Object.assign(r, { invoice_id: inv.id, receipt_id: ok ? rec.id : null, method: ok ? "manual" : "legacy_migrated", amount_inr: inr, amount_invoice_ccy: n, archived_at: null, allow_over: true, legacy_payment_id: null, replaced_by: null, remainder_of: null, matched_at: ago(int(100)) });
  },
  studio_transfer_reports: (r, i) => Object.assign(r, { invoice_id: pick([pool.studio_invoices[i], pool.studio_payments[i]]), client_id: client(i % 2), contact_id: pool.studio_client_contacts[i % 2 ? 4 : 0], amount: pick([100, 900, 11800]), confirmed_at: maybe(ago(1), 0.1), reference: `UTR${i}` }),
  studio_invoice_settings: (r, i) => (i ? undefined : Object.assign(r, { id: 1, next_number: 8, numbering_fy: pick([null, "2026-27", "2025-26"]), data: pick<any>([{ invoicePrefix: "INV-", invoicePadding: 5 }, { invoicePrefix: "TCS/", invoiceSuffix: "/{FY}", numberingResetsFY: true, invoicePadding: "3" }, {}]) })),
  studio_mcp_access_clients: (r, i) => Object.assign(r, { id: `c${i}`, grant_id: pool.studio_mcp_access_clients[i], revoked_at: maybe(ago(1), 0.1), scopes: pick([["invoices.payments.write", "a"], ["invoices.payments.write"], ["a"]]) }),
  studio_mcp_access_requests: (r, i) => Object.assign(r, { id: `r${i}`, client_id: `c${i % 12}`, grant_id: i % 2 ? pool.studio_mcp_access_clients[i % 12] : null, code_hash: `code${i}`, challenge: "ch", resource: "res", requested_scopes: ["a", "b"], decided_at: i % 2 ? ago(0.001) : null, consumed_at: maybe(ago(0.001), 0.15), expires_at: ago(-1), code_expires_at: ago(pick([-1, -1, 1])) }),
  studio_mcp_access_tokens: (r, i) => Object.assign(r, { access_hash: `acc${i}`, refresh_hash: `ref${i}`, client_id: `c${i % 12}`, grant_id: pool.studio_mcp_access_clients[i % 12], resource: "res", expires_at: ago(pick([-1, 1])), refresh_expires_at: ago(pick([-9, -9, 1])), refresh_used_at: maybe(ago(1), 0.2) }),
  studio_mcp_payment_requests: () => undefined,
  studio_gmail_accounts: (r, i) => Object.assign(r, { email: `g${i}@x.test`, refresh_token_secret_id: null }), studio_drive_accounts: (r, i) => Object.assign(r, { email: `d${i}@x.test`, refresh_token_secret_id: null }),
  studio_settings: (r, i) => (i ? undefined : Object.assign(r, { archived_at: null, studio_opens_at: "10:00:00", studio_closes_at: maybe("19:30:00"), work_days: [1, 2, 3, 4, 5] })),
  studio_holidays: (r, i) => Object.assign(r, { holiday_date: day(i * 12 - 150), region: pick(["IN", "GLOBAL", "US"]), is_active: rnd() < 0.8, archived_at: null }),
  studio_expenses: (r) => Object.assign(r, { paid_on: day(int(300)), amount: pick(MONEY), currency: pick(["INR", "INR", "USD"]), archived_at: null, }),
  studio_bank_checkpoints: (r, i) => Object.assign(r, { account_id: pool.studio_bank_accounts[i % 2], as_of_date: day(i), closing_balance: 1000 + i, archived_at: maybe(ago(1), 0.2) }),
  site_settings: (r, i) => Object.assign(r, { key: i < 8 ? `hp_k${i}` : i === 8 ? "contact_email" : `other_${i}`, value: `v${i}` }),
  studio_approvals: (r) => { r.entity_type = pick(["asset", "gate", "deliverable", "change_request"]); r.entity_id = pick(pool[({ asset: "studio_assets", gate: "studio_gates", deliverable: "studio_deliverables", change_request: "studio_change_requests" } as any)[r.entity_type]]); return r; },
  studio_feedback_receipts: (r, i) => Object.assign(r, { user_id: people.owner, feedback_id: `message:${pool.studio_portal_messages[i]}`, read_at: maybe(ago(1)) }),
  studio_feedback_workflow: (r, i) => Object.assign(r, { feedback_id: `${pick(["message", "change_request"])}:${pick([pool.studio_portal_messages, pool.studio_change_requests])[i]}`, state: pick(["new", "resolved", "reviewing"]) }),
};
const order = [...names.filter((n) => n !== "studio_receipt_allocations"), "studio_receipt_allocations"];
let sql = "set session_replication_role=replica;\nupdate public.studio_bank_accounts set account_last4='1111' where account_last4='4232';\n";
for (const [n, id] of Object.entries(people)) sql += `insert into auth.users(id,email) values('${id}','${mail(n)}');\n`;
const old = (v: any): any => (typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v) && Date.parse(v.slice(0, 10)) > now - 40 * 864e5 ? `2024${v.slice(4)}` : v); // made-up times never look like "now"
for (const n of order) for (let i = 0; i < N; i++) {
  let row: Row = Object.fromEntries(schema[n].columns.filter((c) => !c.generated).map((c) => [c.name, old(value(n, c))]));
  for (const k of schema[n].constraints) if (k.kind === "f" && k.columns.length === 1 && pool[k.refTable!]) { const c = schema[n].columns.find((x) => x.name === k.columns[0])!; row[c.name] = !c.notNull && rnd() < 0.3 ? null : pool[k.refTable!][int(6)]; }
  for (const c of schema[n].columns) if (c.name === "id") row.id = c.type === "uuid" ? pool[n][i] : c.type === "integer" ? i + 1 : row.id;
  if ("archived_at" in row && rnd() < 0.8) row.archived_at = null;
  if ("created_by" in row) row.created_by = maybe(people.owner, 0.5);
  if (special[n]) row = special[n](row, i) as Row;
  if (row) (rows[n] ??= []).push(row);
}
for (const n of order) for (const row of rows[n] || []) { const cols = Object.keys(row).map((c) => `"${c}"`).join(","); sql += `insert into public.${n}(${cols}) select ${cols} from jsonb_populate_record(null::public.${n}, $j$${JSON.stringify(row)}$j$::jsonb);\n`; }
sql += `set session_replication_role=default;
create schema aud; grant usage on schema aud to public;
create unlogged table aud.log(n bigserial, t text, op text, new jsonb, old jsonb); create unlogged table aud.sends(topic text, event text, payload jsonb);
create function aud.note() returns trigger language plpgsql security definer as $f$ begin insert into aud.log(t,op,new,old) values(tg_table_name,lower(tg_op),case when tg_op<>'DELETE' then to_jsonb(new) end,case when tg_op<>'INSERT' then to_jsonb(old) end); return null; end $f$;
do $$ declare t text; begin for t in select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' loop execute format('create trigger zzz_note after insert or update or delete on public.%I for each row execute function aud.note()',t); end loop; end $$;
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer as $f$ insert into aud.sends values(topic,event,payload) $f$;
create function aud.run(q text) returns jsonb language plpgsql as $f$ declare r jsonb; m text; s text; begin execute q into r; return jsonb_build_object('ok',r); exception when others then get stacked diagnostics m=message_text, s=returned_sqlstate; return jsonb_build_object('error',m,'state',s); end $f$;
grant execute on all functions in schema aud to public;\n`;
const boot = spawnSync("psql", args, { input: `set timezone='UTC';\n${sql}`, encoding: "utf8", maxBuffer: 1 << 29 });
if (boot.stderr) console.log("rows Postgres refused:", [...new Set(boot.stderr.split("\n").filter((l) => /ERROR/.test(l)))].slice(0, 40).join("\n"));
const db = await mysql.createConnection({ uri: url, ...CONNECTION });
await prepare(db);
if (Number((await db.query<any[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE()"))[0][0].n)) throw new Error("The MySQL test database must be new and empty.");
for (const s of createAll(schema)) await db.query(s);
await db.query("SET foreign_key_checks=0");
for (const [n, id] of Object.entries(people)) await db.query("INSERT INTO auth_users (id,email) VALUES (?,?)", [id, mail(n)]);
const all = spawnSync("psql", args, { input: `set timezone='UTC';\n${names.map((n) => `select '${n}'||chr(9)||to_jsonb(x)::text from public.${n} x;`).join("\n")}`, encoding: "utf8", maxBuffer: 1 << 29 }).stdout, live: Record<string, Row[]> = Object.fromEntries(names.map((n) => [n, []]));
for (const l of all.split("\n")) if (l) { const at = l.indexOf("\t"); live[l.slice(0, at)].push(JSON.parse(l.slice(at + 1))); }
for (const n of names) { const r = await copyTable(db, n, schema[n], { async *rows() { yield live[n]; } }); if (r.missing || r.extra) throw new Error(`copy differs: ${n}`); }
await db.end();
console.log("tables with few rows:", names.filter((n) => live[n].length < 10).map((n) => `${n} ${live[n].length}`).join(", "));

const mypool = mysql.createPool({ uri: url, ...CONNECTION, connectionLimit: 4 });
mypool.on("connection", (c: any) => { c.query("SET time_zone='+00:00', sql_mode='STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'"); });
const shop = { pool: mypool, schema, hooks }, ask = async (s: string, p: any[]) => (await mypool.query<any[]>(s, p))[0];
type Person = { name: string; who: Who; claims: Row };
const persons: Record<string, Person> = {};
for (const [name, email] of Object.entries({ owner: "m0@x.test", member: "M1@x.test", admin: "c0@x.test", approver: "c1@x.test", viewer: "c2@x.test", finance: "C3@x.test", other: "c4@x.test", stranger: "zz@x.test" })) { const uid = (people as any)[name]; persons[name] = { name, who: await whoIs(ask, { studio: [], site: [] }, { role: "authenticated", uid, email }), claims: { role: "authenticated", sub: uid, email } }; }
persons.visitor = { name: "visitor", who: await whoIs(ask, { studio: [], site: [] }, { role: "anon" }), claims: { role: "anon" } };
persons.server = { name: "server", who: await whoIs(ask, { studio: [], site: [] }, { role: "service_role" }), claims: { role: "service_role" } };

/* ---------- what to ask ---------- */
type Case = { p: Person; label: string; pg: string; my: (keep: (o: any, tx: Tx) => boolean) => Promise<any> };
const cases: Case[] = [], PORTAL = ["admin", "admin", "admin", "approver", "viewer", "finance", "other", "stranger", "owner"], STUDIO = ["owner", "owner", "owner", "owner", "owner", "member", "admin"];
const from = (t: string, c = "id", odds = 0.93) => () => (rnd() < odds && live[t].length ? pick(live[t])[c] : uuid());
const text = () => pick<any>(["Please fix the colour", "- first point\n- second one\n3) third\n\n• x\n", " ", "", null, "नमस्ते 🔥 सुंदर", "a", "x".repeat(4100), "  spaced  "]);
const amount = () => pick<any>([null, 100, 1000, 999.99, 5000.005, 0, -5, 11800, 250000]);
const receiptRow = (): Row => { const r = pick(live.studio_money_receipts); return pick<Row>([
  { account_last4: "4232", txn_date: day(int(90)), amount_inr: pick(MONEY), narration: `NEFT ${hex(4)}`, payer_label: pick(["ASHA FILMS", "bright x", "nobody", null, "Demo"]), bank_ref: maybe(` ${hex(6)} 1`), fx_currency: pick([null, null, "usd", "INR"]), fx_amount: pick(["1000", 1000, 141.32]), notes: pick([null, "", "n"]), category: pick([null, "refund", "client_receipt"]), status: pick([null, "ignored", "paid"]) },
  { txn_date: r.txn_date, amount_inr: r.amount_inr, narration: r.narration, bank_ref: pick([r.bank_ref, `N${hex(4)}`, null]), payer_label: "Bright", fx_currency: "USD", fx_amount: 100, fx_rate: pick([84.12345, 84, null]), client_name: pick([null, "asha films", "Nobody", "Bright"]) },
  { txn_date: r.txn_date, amount_inr: String(r.amount_inr), narration: r.narration, client_id: client(int(3)), project_code: "p1", value_date: r.txn_date, fx_charges_inr: 10 },
  { amount_inr: 5 }, { txn_date: day(1) }, { txn_date: day(1), amount_inr: "abc" }, { txn_date: day(1), amount_inr: 10, category: "wrong" }, { account_last4: "0000" }, { txn_date: day(1), amount_inr: 5, fx_currency: "EUR" }]); };
const doc = (total: any) => ({ total, lines: pick<any>([[{ name: "Edit" }], [{ name: " " }], [], [{ name: "A" }, { name: "B" }], "x"]) });
const feedback = () => pick([() => `message:${from("studio_portal_messages")()}`, () => `change_request:${from("studio_change_requests")()}`, () => `asset_comment:${from("studio_asset_comments")()}`, () => "bad"])();
const custom: Record<string, () => Row> = {
  studio_ai_fix_accept: () => { const r = pick(live.studio_ai_fix_requests); return { p_request: r.id, p_round: pick([r.round, r.round, r.round, 9]), p_hash: rnd() < 0.85 ? "@hash" : "zz" }; },
  studio_ai_fix_decide: () => { const r = pick(live.studio_ai_fix_requests); return { p_request: r.id, p_action: pick(["redirect", "answer", "refuse", "cancel", "cancel", "zz"]), p_round: pick([r.round, r.round, 9]), p_body: text() }; },
  studio_ai_fix_reply: () => { const r = pick(live.studio_ai_fix_requests); return { p_request: r.id, p_round: pick([r.round, r.round, 9]), p_type: pick(["proposal", "question", "zz"]), p_body: "Answer", p_proposal: pick([null, { new_prompt: "x" }]) }; },
  studio_ai_fix_create: () => ({ p_prompt: from("studio_prompts")(), p_key: "k", p_client: maybe("c1"), p_provider: "claude", p_name: "Claude", p_issues: pick([null, [], ["light", "face"]]), p_body: pick([null, "", "Fix it"]) }),
  studio_issue_mcp_invoice: () => { const i = pick(live.studio_invoices.filter((x) => rnd() < 0.2 || x.status === "draft")) ?? live.studio_invoices[0]; return { p_id: i.id, p_revision: pick([i.updated_at, i.updated_at, i.updated_at, ago(1)]) }; },
  studio_issue_invoice: () => ({ p_id: (pick(live.studio_invoices.filter((x) => rnd() < 0.2 || x.status === "draft")) ?? live.studio_invoices[0]).id }),
  studio_mcp_set_invoice_memo: () => { const i = pick(live.studio_invoices); return { p_id: i.id, p_revision: pick([i.updated_at, i.updated_at, ago(1)]), p_notes: "memo" }; },
  studio_mcp_record_payment: () => { const c = pick(live.studio_mcp_access_clients), r = maybe(pick(live.studio_money_receipts), 0.5), i = pick(live.studio_invoices.filter((x) => !r || x.client_id === r.client_id)) ?? live.studio_invoices[0]; return { p_client: c.id, p_grant: c.grant_id, p_request: uuid(), p_invoice: i.id, p_expected: pick([i.updated_at, i.updated_at, i.updated_at, ago(1)]), p_currency: i.currency, p_amount: pick([10, 1000.5, 99999999, 0.001]), p_date: r ? r.txn_date : day(pick([1, 20, -4])), p_receipt: r?.id ?? null, p_reference: r ? pick([null, ""]) : pick([null, "UTR9"]), p_preview: rnd() < 0.3 }; },
  studio_mcp_access_decide: () => ({ p_request: from("studio_mcp_access_requests")(), p_code: maybe(hex(10), 0.8), p_scopes: pick([["a"], ["a", "b"], ["z"], [], null]), p_owner: "o" }),
  studio_mcp_access_exchange: () => { const code = rnd() < 0.4, r = pick(code ? live.studio_mcp_access_requests : live.studio_mcp_access_tokens); return { p_client: r.client_id, p_resource: pick(["res", "res", "res", "x"]), p_code: code ? r.code_hash : null, p_challenge: "ch", p_refresh: code ? null : maybe(r.refresh_hash, 0.95), p_access_next: hex(12), p_refresh_next: hex(12) }; },
  studio_move_portal_directory: () => { const c = pick(live.studio_client_contacts); return { p_contact_id: c.id, p_expected_directory_client_id: pick([c.directory_client_id ?? c.client_id, c.directory_client_id ?? c.client_id, c.client_id]), p_destination_client_id: from("studio_clients")(), p_actor: "Shyam" }; },
  studio_set_client_directory_archive: () => ({ p_client_id: pick([client(0), client(3), from("studio_clients")()]), p_hidden: pick([true, true, false, null]), p_actor: "Shyam" }),
  studio_restore_prompt_version: () => ({ p_prompt: from("studio_prompts")(), p_version: pick([1, 1, 2, 2, 9]) }),
  studio_publish_asset_version: () => ({ p_asset: from("studio_assets")(), p_url: "https://x.test/a", p_label: pick([null, "", "Final"]) }),
  studio_share_handoff: () => ({ p_project: project(int(3)), p_kind: pick(["cut", "delivery", "delivery"]), p_title: pick([" Pack ", " "]), p_approver: maybe(pool.studio_client_contacts[int(3)], 0.5), p_items: pick<any>([[], [{}], [{ file: from("studio_deliverables")() }], [{ assetVersion: from("studio_asset_versions")() }], [{ file: pool.studio_deliverables[0], assetVersion: null }]]) }),
  studio_feedback_feed: () => ({ p_limit: pick([5, 80, 0, null, 500]), ...(rnd() < 0.2 ? { p_kind: pick(["message", "approval"]) } : {}), ...(rnd() < 0.2 ? { p_status: pick(["new", "resolved"]) } : {}), p_unread: rnd() < 0.3, p_exclude_resolved: rnd() < 0.3, p_no_project: rnd() < 0.1, p_project: maybe(project(int(4)), 0.3), p_client: maybe(client(int(2)), 0.2), p_search: pick([null, null, "gate", "Asset 1", "नमस्ते", " ", "100%"]), ...(rnd() < 0.3 ? { p_before_at: ago(pick([1, 300, 900])), p_before_id: pick(["message:x", null]) } : {}) }),
  studio_feedback_set_read: () => ({ p_feedback: feedback(), p_read: pick([true, true, false, null]) }), studio_feedback_set_status: () => ({ p_feedback: feedback(), p_status: pick(["new", "resolved", "zz", null]) }),
  studio_feedback_set_statuses: () => ({ p_feedback_ids: pick([[], null, [feedback()], ...[1, 2, 3].map(() => [...new Set([1, 2, 3].map(() => `message:${pick(live.studio_portal_messages.filter((m) => !m.archived_at && !m.from_studio)).id}`))])]), p_status: pick(["resolved", "resolved", "zz"]) }),
  studio_import_invoice_document: () => { const total = pick<any>([1000, 1000, 1234.5, 0, 99.999]), odd = rnd() < 0.5; if (!odd) return { p: { number: ` OLD/${hex(3)} `, client_id: client(0), total: 1234.5, fx_rate: pick([1, "1"]), currency: "INR", issue_date: day(20), due_date: pick(["", day(5)]), sha256: pick(["", hex(64)]), doc: { total: pick([1234.5, "1234.50"]), lines: [{ name: "Edit" }], status: "x" } }, p_projects: pick([null, [], [project(0)], [project(1), project(0)]]) }; return { p: { number: pick(["OLD/7", "T/1", " t/2 ", "ABC", "", "12_(a)"]), client_id: pick([client(0), client(0), client(0), "", uuid()]), total, fx_rate: pick([1, 1, 83]), currency: pick(["INR", "INR", "USD", "XXX"]), issue_date: day(20), due_date: pick(["", day(5), day(50)]), sha256: pick(["", "ab".repeat(32), "zz"]), doc: doc(pick([total, total, total, 5])) }, p_projects: pick([null, [], [project(0)], [project(0), project(1), project(0)], [project(2)]]) }; },
  studio_confirm_transfer: () => ({ p_report: from("studio_transfer_reports")() }), studio_invoice_public: () => ({ p_token: pick([pick(live.studio_invoices).public_token, "short", null, hex(36)]) }),
  studio_chat_receipts: () => ({ p_ids: some(pool.studio_portal_messages), p_client: maybe(client(int(3)), 0.6), p_read: pick([true, true, false, null]) }),
  studio_auth_user_id_by_email: () => ({ p_email: pick(["OWNER@x.test", "zz"]) }), studio_os_cron_secret_matches: () => ({ p_token: pick([null, hex(40)]) }),
  website_apply_setting_diff: () => ({ p_changes: pick<any>([[], {}, null, ...Array.from({ length: 12 }, () => some([...live.site_settings.filter((s) => /^(hp_|contact)/.test(s.key)).map((s) => ({ key: s.key, before: rnd() < 0.93 ? s.value : "stale", value: pick([null, "new", "नया"]) })), { key: `hp_${hex(3)}`, before: null, value: "x" }]))]) }),
  studio_money_upsert_receipts: () => ({ p_rows: pick<any>([{}, "x", ...Array.from({ length: 9 }, () => Array.from({ length: 1 + int(3) }, receiptRow))]), p_actor: pick(["claude_connector", "manual", "statement_import", "zz"]), p_dry_run: rnd() < 0.3 }),
  studio_money_allocate: () => { const r = pick(live.studio_money_receipts), like = live.studio_invoices.filter((i) => i.currency === (r.fx_currency ?? "INR")); return { p_receipt: r.id, p_invoice: (rnd() < 0.85 ? pick(like) : pick(live.studio_invoices)).id, ...(rnd() < 0.4 ? { p_amount_invoice_ccy: amount() } : {}), ...(rnd() < 0.1 ? { p_amount_inr: amount() } : {}), p_method: pick(["manual", "suggested_accepted", "manual"]), ...(rnd() < 0.2 ? { p_tds_invoice_ccy: pick([100, -1, 1e9, 1180]) } : {}), p_allow_over: rnd() < 0.2, p_actor: pick(["manual", "claude_connector"]), ...(rnd() < 0.2 ? { p_note: "n", p_confidence: 0.9 } : {}) }; },
  studio_money_unallocate: () => ({ p_allocation: pick(live.studio_receipt_allocations.filter((a) => rnd() < 0.2 || !a.archived_at)).id, p_reason: pick(["wrong one", " ", "x".repeat(400)]) }),
  studio_money_update_receipt: () => ({ p_id: from("studio_money_receipts")(), p: pick<any>([{ client_id: client(0) }, { client_id: "" }, { client_name: "Bright Studio" }, { client_name: "zzz" }, { project_code: "p1" }, { project_code: "zz" }, { project_id: null }, { category: "refund" }, { category: "zz" }, { notes: "hi" }, { notes: "" }, { status: "ignored" }, { status: "unallocated" }, { status: "allocated" }, { archived: true }, { archived: "false" }, { client_name: "asha films", notes: "n", status: "no_invoice_expected" }, {}]) }),
  studio_money_register_external_invoice: () => ({ p: pick<any>([{ client_name: "asha films", number_text: ` EXT-${hex(3)} `, total: pick([5000, "11800", 1000.005]), currency: pick([null, "usd", "INR"]), fx_rate: pick([null, 83.1]), project_codes: pick([null, [], ["p0", "P1"], ["zz"]]), issue_date: pick([null, day(9)]), tds_withheld: pick([null, 10]) }, { client_name: "nope" }, { client_id: client(1), number_text: "T/2", total: 5 }, { client_id: client(1), number_text: "Q", total: 0 }, { client_id: client(1) }]) }),
  studio_money_add_alias: () => ({ p_client: maybe(client(int(4)), 0.7), p_client_name: maybe("Bright"), p_pattern: pick([" asha film ", "NEFT 1", "someone", "zz"]), p_ambiguous: pick([true, false, null]) }),
  studio_money_client_from_payer: () => ({ p_receipt: from("studio_money_receipts")(), p_name: pick(["New Person", "asha films", " ", "bright"]), ...(rnd() < 0.5 ? { p_pattern: pick(["someone", "", "ab"]) } : {}) }),
  studio_money_set_checkpoint: () => ({ p_last4: pick([null, "", "4232", "9999"]), p_as_of: pick([day(0), day(2), day(400), null]), p_balance: pick([12345.678, 0, null, 1000]), p_last_txn: maybe(day(1)), p_actor: pick(["claude_connector", "manual"]) }),
  studio_money_set_tds: () => ({ p_invoice: from("studio_invoices")(), p_tds: pick([null, 100, 100.555, -1, 1e9]) }), studio_money_summary: () => pick<Row>([{}, { p_fy_start: day(300) }, { p_fy_start: "2025-02-01" }]),
  studio_suggest_matches: () => ({ p_receipt: from("studio_money_receipts")(), p_limit: pick([1, 8, 50, null]) }), studio_suggest_receipts: () => ({ p_invoice: from("studio_invoices")(), p_limit: pick([1, 8, 50]) }),
  studio_detect_client: () => ({ p_text: pick(["Asha Films ltd", "bright", "zz", null, "neft kiran p."]) }), studio_money_fmt: () => ({ n: pick([1234567.5, 0, null, -1234.5, 99.995]) }), studio_money_norm: () => ({ t: pick(["A b-ç1", null]) }), studio_fy_label: () => ({ d: pick(["2026-03-31", "2026-04-01", "1999-05-05"]) }),
  portal_add_upload: () => ({ p_project: project(int(4)), p_name: "file.png", p_path: pick([`${client(0)}/a`, `${client(1)}/a`, "x"]), p_size: 5000000000, p_mime: "image/png", p_note: text(), p_category: maybe("ref") }),
  portal_add_review_comment: () => ({ p_deliverable: from("studio_deliverables")(), p_body: text(), p_timecode: pick([null, 3.7, 125.2, 3700]), p_parent: maybe(from("studio_review_comments")(), 0.3), p_frame_path: pick([null, null, `${client(0)}/f`, "x/f"]) }),
  portal_send_thread_message: () => ({ p_body: text(), p_project_id: maybe(project(int(5)), 0.6), p_subject: maybe("Subject"), p_parent: maybe(from("studio_portal_messages")(), 0.3), p_attachments: pick<any>([[], null, [{ path: `${client(0)}/a` }], [{ path: "x" }], {}]) }),
  portal_send_message: () => ({ p_body: text(), p_project_id: maybe(project(int(5)), 0.6) }), portal_chat_typing: () => ({ p_client: pick([client(0), client(1), null]), p_thread: maybe(from("studio_portal_messages")(), 0.4), p_active: pick([true, false, null]) }),
  portal_review_asset: () => { const a = pick(live.studio_assets); return { p_asset: a.id, p_version: maybe(rnd() < 0.8 ? a.current_version_id : uuid(), 0.5), p_approve: rnd() < 0.5, p_comment: text() }; },
  portal_review_shot: () => ({ p_shot: from("studio_shots")(), p_approve: rnd() < 0.5, p_comment: text() }), portal_approve_gate: () => ({ p_gate_id: from("studio_gates")(), p_comment: text() }), portal_request_changes: () => ({ p_gate_id: from("studio_gates")(), p_comment: text() }),
  portal_comment_asset: () => ({ p_asset: from("studio_assets")(), p_body: text() }), portal_complete_task: () => ({ p_task: from("studio_tasks")(), p_done: rnd() < 0.7, p_note: text() }), portal_decide_change_request: () => ({ p_id: from("studio_change_requests")(), p_accept: rnd() < 0.6, p_comment: text() }),
  portal_answer_handoff: () => ({ p_id: from("studio_handoffs")(), p_response: pick(["accepted", "changes", "zz"]), p_note: text() }), portal_read_visible_messages: () => ({ p_ids: some(pool.studio_portal_messages) }),
  portal_report_transfer: () => ({ p_invoice: pick([from("studio_invoices")(), from("studio_payments")()]), p_amount: pick([100, 0, 55.555]), p_date: day(pick([0, 3, 3, -1, -5])), p_reference: pick([" UTR ", " UTR2 ", "U", " ", "x".repeat(151)]) }),
  portal_resolve_review_comment: () => ({ p_comment: from("studio_review_comments")(), p_resolved: rnd() < 0.6 }), portal_set_email_kinds: () => ({ p_kinds: pick([["message", "zz", "review_ready"], [], null]) }), portal_set_email_pref: () => ({ p_pref: pick(["portal", "digest", "zz"]) }),
  portal_submit_change_request: () => ({ p_project: project(int(5)), p_title: pick(["Longer cut", "a", null, "x".repeat(300)]), p_description: text() }),
};
/** Checked separately (keys, sizes) or only used inside other functions. */
const SKIP = /token$|old_files|storage_usage|owned_gate|require_role|next_task_key|call_cron|money_log|money_notify|notify_client|sync_paid_gate|_upsert_one|recompute|emit_refresh|date_score|days_text|text_hash|invoice_due|find_client/;
const lit = (type: string, v: any): string => (v === null || v === undefined ? `null::${type}` : isArray(type) ? `array[${v.map((x: any) => lit(type.slice(0, -2), x)).join(",")}]::${type}` : isJson(type) ? `$j$${JSON.stringify(v)}$j$::${type}` : `$j$${v}$j$::${type}`);
const { functions } = await import("../../server/mysql/functions/index.js");
const missing = Object.keys(catalog).filter((n) => !SKIP.test(n) && !functions[n]);
if (missing.length) console.log("NOT WRITTEN:", missing.join(", "));
for (const name of Object.keys(functions).filter((n) => !SKIP.test(n) && n.includes(ONLY)).sort()) {
  const f = catalog[name], money = /money|suggest|invoice|mcp|ai_fix/.test(name);
  for (let i = 0; i < CASES * (money ? 2 : 1); i++) {
    const p = persons[f.open === "server" ? (i < 1 ? "owner" : "server") : i < 1 ? "visitor" : pick(name.startsWith("portal") ? PORTAL : /money|suggest/.test(name) && rnd() < 0.3 ? ["server"] : STUDIO)];
    const given = custom[name]?.() ?? Object.fromEntries(f.args.map((a: any) => [a.name, /client/.test(a.name) ? client(int(6)) : /project/.test(a.name) ? project(int(6)) : /receipt/.test(a.name) ? from("studio_money_receipts")() : from("studio_invoices")()]));
    if (given.p_hash === "@hash") { const q = live.studio_prompts.find((x) => x.id === live.studio_ai_fix_requests.find((r) => r.id === given.p_request)!.prompt_id) ?? {}; given.p_hash = (await import("../../server/mysql/hooks.js")).textHash(q.prompt, q.negative); }
    const list = Object.entries(given).map(([k, v]) => `${k} => ${lit(f.args.find((a: any) => a.name === k).type, v)}`).join(", "), fn = `public.${name}(${list})`;
    const pg = /^(SETOF|TABLE)/.test(f.returns) ? `select coalesce(jsonb_agg(to_jsonb(x)),'[]') from ${fn} x` : f.returns === "void" ? `select null::jsonb from (select ${fn}) x` : `select to_jsonb(x) from (select (${fn}) as v) y, lateral (select y.v) z(x)`;
    cases.push({ p, label: `${name} ${JSON.stringify(given)}`, pg, my: (keep) => call(shop, p.who, name, given, keep) });
  }
}
/* the automatic rules on their own: ordinary changes to every table that has any */
const RULED = [...new Set(["studio_projects", "studio_gates", "studio_tasks", "studio_assets", "studio_deliverables", "studio_change_requests", "studio_invoices", "studio_payments", "studio_prompts", "studio_portal_messages", "studio_receipt_allocations", "studio_money_receipts", "studio_invoice_payments", "studio_invoice_projects", "studio_clients", "studio_client_contacts", "studio_review_comments", "studio_asset_comments", "studio_activity_log", "studio_mcp_servers", "studio_settings", "studio_members", "studio_expenses", "studio_shots", "studio_holidays"])];
if (!ONLY || "rules".includes(ONLY)) for (const t of RULED) for (let i = 0; i < CASES * 3; i++) {
  const p = persons[pick(["server", "server", "owner"])], cols = schema[t].columns.filter((c) => !c.generated), like = (rows[t] || []).length ? pick(rows[t]) : null, target = pick(live[t]), roll = rnd();
  if (!like || !target) continue;
  const key = schema[t].constraints.find((k) => k.kind === "p")!.columns, where = (a: string) => key.map((k) => `${a}."${k}"=${lit(schema[t].columns.find((c) => c.name === k)!.type, target[k])}`).join(" and ");
  if (roll < 0.62) {
    const FAVOUR = /status|visible|shared|final|archived_at|closed_at|amount|total|prompt$|negative|receipt_id|client_id|project_id|doc|notes|category|current_version/;
    const patch: Row = Object.fromEntries(cols.filter((c) => !key.includes(c.name) && c.name !== "created_at" && rnd() < (FAVOUR.test(c.name) ? 0.4 : 0.06)).map((c) => [c.name, pick([like[c.name], like[c.name], target[c.name]])]));
    if (t === "studio_activity_log") patch.actor = "client";
    if (!Object.keys(patch).length) continue;
    cases.push({ p, label: `change ${t} ${target.id ?? JSON.stringify(target)} ${JSON.stringify(patch)}`, pg: `with x as (select * from jsonb_populate_record(null::public.${t}, ${lit("jsonb", patch)})) update public.${t} t set ${Object.keys(patch).map((c) => `"${c}"=x."${c}"`).join(",")} from x where ${where("t")} returning null::jsonb`,
      my: (keep) => transact(shop, p.who, async (tx) => { await tx.change(t, (await tx.row(t, `WHERE ${tx.byKey(t, target).sql} FOR UPDATE`, ...tx.byKey(t, target).params))!, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, cols.find((c) => c.name === k)!.enum ? v : cast(cols.find((c) => c.name === k)!.type.replace(/\(.*\)/, ""), v)])), { direct: true }); }, keep) });
  } else if (roll < 0.85) {
    const row: Row = { ...like }; for (const c of cols) if (c.name === "id") { if (c.type === "uuid") row.id = uuid(); else delete row.id; } else if (/^(updated_at|created_at)$/.test(c.name) || (c.default && rnd() < 0.2)) delete row[c.name];
    for (const [n, v] of Object.entries({ key: `K${hex(5)}`, holiday_date: day(500 + int(900)), code: `N${hex(4)}`, number: `N/${hex(4)}`, public_token: hex(36), portal_login_id: hex(5), bank_ref: hex(5), url: `https://${hex(6)}.example` })) if (n in row && row[n] !== null) row[n] = v;
    if (t === "studio_activity_log") Object.assign(row, { actor: pick(["client", "client", "member"]), entity_type: "gate", entity_id: pool.studio_gates[int(20)], action: pick(["approved Gate 1 via portal", "requested changes on Gate 2 (round 1)", "x"]), diff: pick([{ comment: "Lovely" }, { comment: " " }, {}]) });
    if (t === "studio_invoice_projects") Object.assign(row, { invoice_id: pool.studio_invoices[int(N)], project_id: project(int(6)) });
    if (t === "studio_invoice_payments") Object.assign(row, { amount: pick([10, 500, 1e7, 0]), invoice_id: pool.studio_invoices[int(N)] });
    if (t === "studio_receipt_allocations") Object.assign(row, { archived_at: null, allow_over: rnd() < 0.2, invoice_id: pool.studio_invoices[int(N)], amount_inr: 500, amount_invoice_ccy: 500, receipt_id: maybe(pool.studio_money_receipts[int(N)]), method: "legacy_migrated" });
    const c = Object.keys(row).map((x) => `"${x}"`).join(",");
    cases.push({ p, label: `add ${t} ${JSON.stringify(row)}`, pg: `with x as (select * from jsonb_populate_record(null::public.${t}, ${lit("jsonb", row)})) insert into public.${t}(${c}) select ${c} from x returning null::jsonb`,
      my: (keep) => transact(shop, p.who, async (tx) => { await tx.insert(t, Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cols.find((x) => x.name === k)!.enum ? v : cast(cols.find((x) => x.name === k)!.type.replace(/\(.*\)/, ""), v)])), { direct: true }); }, keep) });
  } else cases.push({ p, label: `remove ${t} ${JSON.stringify(Object.fromEntries(key.map((k) => [k, target[k]])))}`, pg: `delete from public.${t} t where ${where("t")} returning null::jsonb`, my: (keep) => transact(shop, p.who, async (tx) => { await tx.remove(t, [(await tx.row(t, `WHERE ${tx.byKey(t, target).sql}`, ...tx.byKey(t, target).params))!], { direct: true }); }, keep) });
}

/* ---------- run both, compare ---------- */
type Result = { ok?: any; error?: string; state?: string; changes: Changed[]; sends: any[] };
const known = new Set(all.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) || []);
const plain = (v: any, ref: Set<string>): any => {
  if (Array.isArray(v)) return v.map((x) => plain(x, ref));
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [plain(k, ref), plain(v[k], ref)]));
  if (typeof v !== "string") return typeof v === "number" ? Number(v.toPrecision(14)) : v ?? null;
  if (/^20\d\d-\d\d-\d\dT[\d:.]+\+00:00$/.test(v)) { const m = (Date.parse(v) - Date.now()) / 6e4; return m > -6 && !all.includes(v) ? `<now+${Math.round((m + 2) / 5) * 5}m>` : v; }
  return v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (x) => (known.has(x) || ref.has(x) ? x : "<new>")).replace(/^[0-9a-f]{36}$/, "<token>");
};
/** What really changed, row by row, in no particular order. */
function net(changes: Changed[], ref: Set<string>): string[] {
  const m = new Map<string, { t: string; first: Row | null; last: Row | null }>();
  for (const c of changes) { if (c.table === "studio_keys") continue; const id = `${c.table} ${JSON.stringify(schema[c.table].constraints.find((k) => k.kind === "p")!.columns.map((k) => (c.next ?? c.prev)![k]))}`, was = m.get(id); if (was) was.last = c.next; else m.set(id, { t: c.table, first: c.prev, last: c.next }); }
  return [...m].flatMap(([id, x]) => { if (!x.first && !x.last) return []; if (!x.first) return [`+ ${x.t} ${JSON.stringify(plain(x.last, ref))}`]; if (!x.last) return [`- ${id}`]; const d = Object.fromEntries(Object.keys(x.last).filter((k) => JSON.stringify(canon(x.last![k])) !== JSON.stringify(canon(x.first![k]))).map((k) => [k, x.last![k]])); return Object.keys(d).length ? [`~ ${plain(id, ref)} ${JSON.stringify(plain(d, ref))}`] : []; }).sort();
}
/** Suggestions with the same last score are a tie: either database may keep any of them, so there only the score has to match. */
const ties = (a: any[]) => (a.length && a.every((x) => x && typeof x === "object" && "score" in x) ? a.map((x) => (x.score === Math.min(...a.map((y) => y.score)) ? { score: x.score } : x)) : a);
const loose = (v: any): any => (Array.isArray(v) ? ties(v).map(loose).sort((a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0; }) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, loose(x)])) : v);
/** The same words from both databases for the same broken database rule. */
const words = (r: Result) => { const m = String(r.error).replace(/ on table "[^"]+"$/, ""); return /^23/.test(r.state!) && r.state !== "23502" ? r.state! : `${r.state} ${m}`; };
const quoteSql = (s: string) => `$run$${s}$run$`;
const script = (list: Case[]) => `set timezone='UTC';\n${list.map((c) => `begin; select set_config('request.jwt.claims',$j$${JSON.stringify(c.p.claims)}$j$,true) \\g /dev/null
set local role ${c.p.claims.role}; select aud.run(${quoteSql(c.pg)}) as r \\gset
reset role; select jsonb_build_object('r', :'r'::jsonb, 'changes', coalesce((select jsonb_agg(jsonb_build_object('table',t,'action',op,'next',new,'prev',old) order by n) from aud.log),'[]'), 'sends', coalesce((select jsonb_agg(to_jsonb(s)) from aud.sends s),'[]')); rollback;`).join("\n")}\n`;
async function postgres(list: Case[]): Promise<Result[]> {
  const p = spawn("psql", args, { stdio: ["pipe", "pipe", "pipe"] }); let out = "", err = "";
  p.stdout.setEncoding("utf8").on("data", (d) => (out += d)); p.stderr.setEncoding("utf8").on("data", (d) => (err += d)); p.stdin.end(script(list));
  await new Promise((ok) => p.on("close", ok));
  const lines = out.split("\n").filter(Boolean);
  if (lines.length !== list.length) throw new Error(`Postgres answered ${lines.length} of ${list.length}: ${err.slice(0, 500)}`);
  return lines.map((l) => { const x = JSON.parse(l); return { ...x.r, changes: x.changes, sends: x.sends }; });
}
async function mine(c: Case): Promise<Result> {
  let changes: Changed[] = [], sends: any[] = [];
  try { return { ok: await c.my((_, tx) => { changes = tx.changes; sends = tx.sends; return false; }), changes, sends }; }
  catch (e: any) { const r = e.code && e.status ? e : translate(e); return { error: r.message, state: r.code, changes: [], sends: [] }; }
}
const started = Date.now(), wanted = postgres(cases), got: Result[] = new Array(cases.length);
let next = 0; await Promise.all([1, 2, 3, 4].map(async () => { while (next < cases.length) { const i = next++; got[i] = await mine(cases[i]); } }));
const theirs = await wanted, bad: Record<string, number> = {}, tally: Record<string, [number, number]> = {}; let shown = 0;
cases.forEach((c, i) => {
  const a = theirs[i], b = got[i], ref = new Set(c.label.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) || []), name = c.label.split(" ").slice(0, /^(change|add|remove) /.test(c.label) ? 2 : 1).join(" ");
  const see = (r: Result) => (r.error !== undefined ? { error: words(r) } : { ok: JSON.stringify(loose(plain(r.ok, ref))), changes: net(r.changes, ref), sends: r.sends.map((s) => JSON.stringify(plain(s, ref))).sort() });
  const x: any = see(a), y: any = see(b); (tally[name] ??= [0, 0])[a.error !== undefined ? 1 : 0]++;
  if (JSON.stringify(x) === JSON.stringify(y)) return;
  bad[name] = (bad[name] || 0) + 1;
  if (bad[name] > 2 || shown++ >= SHOW) return;
  console.log(`\nDIFFERENT as ${c.p.name}: ${c.label.slice(0, 500)}`);
  if (x.error !== undefined || y.error !== undefined) console.log("  raw:", a.error, "|", b.error, "\n","  Postgres:", JSON.stringify(x).slice(0, 700), "\n  MySQL:   ", JSON.stringify(y).slice(0, 700));
  else { if (x.ok !== y.ok) { let k = 0; while (x.ok[k] === y.ok[k]) k++; console.log("  answer P:", x.ok.slice(Math.max(0, k - 60), k + 200), "\n  answer M:", y.ok.slice(Math.max(0, k - 60), k + 200)); }
    for (const w of ["changes", "sends"]) { const p = x[w].filter((l: string) => !y[w].includes(l)), m = y[w].filter((l: string) => !x[w].includes(l)); for (const l of p.slice(0, 3)) console.log(`  ${w} only P:`, l.slice(0, 900)); for (const l of m.slice(0, 3)) console.log(`  ${w} only M:`, l.slice(0, 900)); if (!p.length && !m.length && x[w].length !== y[w].length) console.log(`  ${w}: count ${x[w].length} and ${y[w].length}`); } }
});
console.log(`\n${cases.length} cases in ${Math.round((Date.now() - started) / 1000)} s, ${Object.values(bad).reduce((a, b) => a + b, 0)} different`, bad);
console.log("never succeeded:", Object.entries(tally).filter(([, t]) => !t[0]).map(([n]) => n).join(", ") || "none");
await mypool.end();
