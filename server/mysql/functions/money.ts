/** Money: bank receipts, matching them to invoices, tax deducted, payer names and the year's summary. */
import { Refused, round, type Row, type Tx } from "../store.js";
import { invoiceDue, moneyLog, moneyNotify } from "../hooks.js";
import { blank, btrim, dayText, daysBetween, glue, left, money as two, txt, UUID } from "../words.js";
import { castDate, castNumber, sqlTime, type Fn } from "./tools.js";
import { upsert } from "./studio.js";

const no = (m: string, state?: string): never => { throw new Refused(m, state); };
const can = (tx: Tx) => { if (!tx.who.isOwner && tx.who.role !== "service_role") no("not_permitted"); };
/** Adding and taking away without the tiny leftovers computers make. */
const exact = (n: number) => round(n, 6);
export const fmt = (n: any): string => two(n ?? 0)!.replace(/\.00$/, "");
export const norm = (t: any): string => String(t ?? "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
const has = (p: Row, k: string) => p !== null && typeof p === "object" && k in p;
const num = (p: Row, k: string): number | null => castNumber(blank(txt(p, k)));
const id = (p: Row, k: string): string | null => { const v = blank(txt(p, k)); return v === null || UUID.test(v) ? v?.toLowerCase() ?? null : no(`invalid input syntax for type uuid: "${v}"`, "22P02"); };
const choice = (tx: Tx, table: string, column: string, type: string, v: any) => (v === null || tx.column(table, column).enum?.includes(v) !== false ? v : no(`invalid input value for enum ${type}: "${v}"`, "22P02"));
const locked = (tx: Tx, table: string, key: any) => (key == null ? Promise.resolve(null) : tx.row(table, "WHERE t.id=? FOR UPDATE", key));
const sum = (rows: Row[], f: (r: Row) => number) => exact(rows.reduce((n, r) => n + f(r), 0));

async function findClient(tx: Tx, key: string | null, name: any): Promise<string | null> {
  if (key) return key;
  const n = btrim(name).toLowerCase();
  if (!n) return null;
  const same = await tx.one("SELECT id FROM studio_clients WHERE archived_at IS NULL AND (LOWER(name)=? OR LOWER(organisation)=?) LIMIT 1", n, n);
  if (same) return same.id;
  const near = await tx.ask("SELECT id FROM studio_clients WHERE archived_at IS NULL AND (LOWER(name) LIKE ? OR LOWER(organisation) LIKE ?) LIMIT 2", `%${n}%`, `%${n}%`);
  return near.length === 1 ? near[0].id : null;
}
async function detect(tx: Tx, text: any): Promise<{ client_id: string; is_ambiguous: boolean; pattern: string } | null> {
  if (!text) return null;
  const r = await tx.one("SELECT a.client_id, a.is_ambiguous, a.pattern FROM studio_client_payer_aliases a JOIN studio_clients c ON c.id=a.client_id AND c.archived_at IS NULL WHERE a.archived_at IS NULL AND ? LIKE CONCAT('%',a.pattern_norm,'%') ORDER BY CHAR_LENGTH(a.pattern_norm) DESC, a.is_ambiguous LIMIT 1", norm(text));
  return r ? { client_id: r.client_id, is_ambiguous: Number(r.is_ambiguous) === 1, pattern: r.pattern } : null;
}
const projectByCode = async (tx: Tx, c: any): Promise<string | null> => (await tx.one("SELECT id FROM studio_projects WHERE UPPER(code)=UPPER(?) AND archived_at IS NULL LIMIT 1", c))?.id ?? null;
/** What an invoice is due, what the bank paid, and what was only written down as paid. */
async function amounts(tx: Tx, i: Row) {
  const r = await tx.ask("SELECT method='legacy_migrated' old, SUM(amount_invoice_ccy) n FROM studio_receipt_allocations WHERE invoice_id=? AND archived_at IS NULL GROUP BY old", i.id), of = (o: number) => Number(r.find((x) => Number(x.old) === o)?.n ?? 0);
  return { due: invoiceDue(i), bank: of(0), old: of(1) };
}

/* ---------- suggestions ---------- */
const dateScore = (days: number): number => {
  if (days >= -7) return 1 - Math.min(Math.max(days, 0), 180) / 360;
  const x = -days - 7, tail = x < 120 ? [0, 1e-9, -1e-9][x % 3] : 0; // x/120 does not end for these days; keep the same rounding as before
  return 0.3 * Math.max(0, 1 - x / 120 + tail);
};
const daysText = (d: number): string => (d === 0 ? "same day as issue" : d > 0 ? `${d} day${d === 1 ? "" : "s"} after issue` : `${-d} day${d === -1 ? "" : "s"} before issue`);
const score = (amount: number, who: number, days: number) => round(Number((0.5 * amount + 0.3 * who + 0.2 * days).toFixed(12)), 3);
const best = (list: Row[], n: any) => list.sort((a, b) => b.score - a.score).slice(0, Math.max(1, n ?? 8));
const tolerance = (ccy: string, n: number) => (ccy === "INR" ? Math.max(500, exact(n * 0.005)) : 0.01);
const near = (a: number, b: number, tol: number) => exact(Math.abs(a - b)) <= tol;
/** How well a single amount fits, and whether the gap looks like tax deducted. */
function fit(rem: number, want: number, tol: number) {
  const gap = exact(want - rem), same = near(rem, want, tol), short = gap > tol && gap >= exact(want * 0.009) && gap <= exact(want * 0.11);
  return { same, points: same ? 1 : rem < want ? 0.45 : 0.35, short: short ? round(gap, 2) : null };
}
const remaining = (r: Row): number => (r.fx_currency === null ? exact(r.amount_inr - r.allocated_inr) : round((r.fx_amount * exact(r.amount_inr - r.allocated_inr)) / r.amount_inr, 2));

async function suggestMatches(tx: Tx, receipt: any, limit: any): Promise<Row[]> {
  const r = await tx.get("studio_money_receipts", receipt);
  if (!r) return no("Receipt not found");
  if (exact(r.amount_inr - r.allocated_inr) <= 0.01 || r.archived_at !== null || r.status === "ignored") return [];
  const ccy = r.fx_currency ?? "INR", rem = remaining(r), tol = tolerance(ccy, rem), client = r.client_id ?? r.suggested_client_id;
  const inv: Row[] = [];
  for (const i of await tx.rows("studio_invoices", `WHERE t.status NOT IN ('draft','cancelled') AND t.currency=? ${client ? "AND t.client_id=?" : ""} ORDER BY t.id`, ...(client ? [ccy, client] : [ccy]))) {
    const m = await amounts(tx, i), want = exact(m.due - m.bank);
    if (want <= 0.01) continue;
    const name = (await tx.get("studio_clients", i.client_id))?.name ?? null, own = r.client_id !== null && i.client_id === r.client_id, maybe = r.suggested_client_id !== null && i.client_id === r.suggested_client_id, days = daysBetween(r.txn_date, i.issue_date);
    inv.push({ id: i.id, number: i.number, client_id: i.client_id, want, old: m.old, days, near: dateScore(days), who: own ? 1 : maybe ? 0.7 : 0.3, text: own ? "same client" : maybe ? "suggested client (shared payer)" : `client: ${name ?? "none"}`,
      line: (n: number) => ({ invoice_id: i.id, number: i.number, amount_invoice_ccy: n, client: name, issue_date: i.issue_date }) });
  }
  const out: Row[] = inv.map((i) => {
    const f = fit(rem, i.want, tol);
    return { kind: "single", invoices: [i.line(Math.min(rem, i.want))], score: score(f.points, i.who, i.near), confirms_legacy: i.old > 0, tds_shortfall: f.short, exact: f.same,
      reason: [f.same ? `exact ${ccy} ${fmt(i.want)}` : rem < i.want ? `part payment: ${ccy} ${fmt(rem)} of ${fmt(i.want)}` : `covers ${ccy} ${fmt(i.want)}, ${fmt(exact(rem - i.want))} left over`, i.text, daysText(i.days),
        i.old > 0 ? `confirms recorded payment of ${ccy} ${fmt(i.old)}` : null, f.short === null ? null : `short by ${fmt(exact(i.want - rem))}, TDS deducted?`].filter((x) => x !== null).join(" · ") };
  });
  const together = (set: Row[], points: number) => { if (near(rem, sum(set, (x) => x.want), tol)) out.push({ kind: "combo", invoices: set.map((x) => x.line(x.want)), score: score(points, Math.min(...set.map((x) => x.who)), Math.min(...set.map((x) => x.near))), reason: glue(`exact ${ccy} ${fmt(rem)} = `, ...set.flatMap((x, n) => (n ? [" + ", x.number] : [x.number])), " · ", set[0].text), confirms_legacy: set.some((x) => x.old > 0), tds_shortfall: null, exact: true }); };
  if (client) inv.forEach((a, x) => inv.slice(x + 1).forEach((b, y) => { together([a, b], 0.95); for (const c of inv.slice(x + y + 2)) together([a, b, c], 0.9); }));
  return best(out, limit);
}
async function suggestReceipts(tx: Tx, invoice: any, limit: any): Promise<Row[]> {
  const i = await tx.get("studio_invoices", invoice);
  if (!i) return no("Invoice not found");
  if (["draft", "cancelled"].includes(i.status)) return [];
  const m = await amounts(tx, i), want = exact(m.due - m.bank), tol = tolerance(i.currency, want);
  if (want <= 0.01) return [];
  const rec = (await tx.rows("studio_money_receipts", "WHERE t.archived_at IS NULL AND t.status IN ('unallocated','partly_allocated') AND t.category='client_receipt' AND IFNULL(t.fx_currency,'INR')=? AND (t.client_id=? OR t.suggested_client_id=? OR (t.client_id IS NULL AND t.suggested_client_id IS NULL)) AND t.amount_inr-t.allocated_inr>0.01 ORDER BY t.id", i.currency, i.client_id, i.client_id)).map((r) => {
    const own = r.client_id !== null && r.client_id === i.client_id, maybe = r.suggested_client_id !== null && r.suggested_client_id === i.client_id, days = daysBetween(r.txn_date, i.issue_date);
    return { rem: remaining(r), days, near: dateScore(days), who: own ? 1 : maybe ? 0.7 : 0.3, text: own ? "same client" : maybe ? "suggested client (shared payer)" : "client not identified",
      line: (n: number) => ({ receipt_id: r.id, ...Object.fromEntries(["txn_date", "payer_label", "amount_inr", "bank_ref", "fx_currency", "fx_amount", "fx_rate"].map((k) => [k, r[k]])), amount_invoice_ccy: n }) };
  });
  const old = m.old > 0, out: Row[] = rec.map((r) => {
    const f = fit(r.rem, want, tol);
    return { receipts: [r.line(Math.min(r.rem, want))], score: score(f.points, r.who, r.near), tds_shortfall: f.short, exact: f.same, confirms_legacy: old,
      reason: [f.same ? `exact ${i.currency} ${fmt(want)}` : r.rem < want ? `part payment: ${i.currency} ${fmt(r.rem)} of ${fmt(want)}` : `receipt is larger: ${i.currency} ${fmt(r.rem)}`, r.text, daysText(r.days), old ? "confirms recorded payment" : null, f.short === null ? null : `short by ${fmt(exact(want - r.rem))}, TDS deducted?`].filter((x) => x !== null).join(" · ") };
  });
  rec.forEach((a, x) => rec.slice(x + 1).forEach((b) => { if (near(a.rem + b.rem, want, tol)) out.push({ receipts: [a.line(a.rem), b.line(b.rem)], score: score(0.9, Math.min(a.who, b.who), Math.min(a.near, b.near)), reason: `two receipts add up to ${i.currency} ${fmt(want)} · ${a.text}`, tds_shortfall: null, exact: true, confirms_legacy: old }); }));
  return best(out, limit);
}

/* ---------- matching ---------- */
async function allocate(tx: Tx, a: Row): Promise<Row> {
  const actor = a.p_actor;
  let r = await locked(tx, "studio_money_receipts", a.p_receipt);
  if (!r || r.archived_at !== null) return no("Receipt not found");
  let i = await locked(tx, "studio_invoices", a.p_invoice);
  if (!i) return no("Invoice not found");
  if (["draft", "cancelled"].includes(i.status)) no(`Invoice ${i.number ?? "(draft)"} is ${i.status}, so it cannot take payments`);
  if (a.p_tds_invoice_ccy !== null) i = await setTds(tx, i, a.p_tds_invoice_ccy, actor);
  const ccy = r.fx_currency ?? "INR", left = exact(r.amount_inr - r.allocated_inr);
  if (left <= 0.01 && !a.p_allow_over) no("This receipt is already fully matched");
  const rate = r.fx_currency !== null ? r.fx_rate ?? r.amount_inr / r.fx_amount : null, fx = r.fx_currency !== null ? round((r.fx_amount * left) / r.amount_inr, 2) : null, m = await amounts(tx, i);
  let amt: number, inr: number;
  if (ccy === i.currency) {
    amt = a.p_amount_invoice_ccy ?? Math.min(fx ?? left, exact(m.due - m.bank));
    inr = a.p_amount_inr ?? (i.currency === "INR" ? amt : amt >= exact(fx! - 0.01) ? left : round(amt * rate!, 2));
  } else {
    if (a.p_amount_invoice_ccy === null) no(`Receipt is in ${ccy} and the invoice in ${i.currency}: give amount_invoice_ccy`);
    amt = a.p_amount_invoice_ccy;
    inr = a.p_amount_inr ?? Math.min(left, round(amt * (i.fx_rate || 1), 2));
  }
  if (amt <= 0) no(`Nothing left to allocate on ${i.number ?? "this invoice"}`);
  let room = exact(m.due - m.bank - m.old), replaced = false;
  const retired: string[] = [], retire = async (l: Row, why: string) => { await tx.change("studio_receipt_allocations", (await tx.get("studio_receipt_allocations", l.id))!, { archived_at: tx.now, archived_by: actor, archive_reason: `${why} by bank receipt of ${dayText(r!.txn_date)}` }); retired.push(l.id); room = exact(room + l.amount_invoice_ccy); };
  const old = () => tx.rows("studio_receipt_allocations", "WHERE t.invoice_id=? AND t.archived_at IS NULL AND t.method='legacy_migrated' ORDER BY t.matched_at, t.created_at", i!.id), gap = (l: Row) => Math.abs(daysBetween(l.matched_at, r!.txn_date));
  const same = (await old()).filter((l) => near(l.amount_invoice_ccy, amt, 0.5) && (near(l.amount_inr, inr, 1) || gap(l) <= 10)).sort((x, y) => gap(x) - gap(y) || Date.parse(x.created_at) - Date.parse(y.created_at))[0];
  if (same) await retire(same, "confirmed");
  if (amt > exact(room + 0.5)) for (const l of await old()) { if (amt <= exact(room + 0.5)) break; await retire(l, "replaced"); replaced = true; }
  const made = await tx.insert("studio_receipt_allocations", { receipt_id: r.id, invoice_id: i.id, amount_inr: round(inr, 2), amount_invoice_ccy: round(amt, 2), method: choice(tx, "studio_receipt_allocations", "method", "studio_alloc_method", a.p_method), confidence: a.p_confidence, matched_by: actor, note: a.p_note, allow_over: a.p_allow_over });
  if (retired.length) {
    await tx.update("studio_receipt_allocations", `t.id IN (${retired.map(() => "?").join(",")})`, retired, { replaced_by: made.id });
    const rest = exact(room - amt);
    if (replaced && rest > 0.5) await tx.insert("studio_receipt_allocations", { invoice_id: i.id, amount_invoice_ccy: round(rest, 2), amount_inr: round(rest * (i.fx_rate || 1), 2), method: "legacy_migrated", matched_by: "system", note: "Remainder of recorded payment not yet matched to a bank receipt", remainder_of: made.id });
  }
  i = (await tx.get("studio_invoices", i.id))!; r = (await tx.get("studio_money_receipts", r.id))!;
  return { allocation_id: made.id, invoice: i.number, invoice_status: i.status, invoice_paid: i.amount_paid, invoice_currency: i.currency, amount_invoice_ccy: round(amt, 2), amount_inr: round(inr, 2), receipt_status: r.status, receipt_allocated_inr: r.allocated_inr, retired_recorded_payments: retired.length };
}
async function setTds(tx: Tx, i: Row, tds: number | null, actor: any): Promise<Row> {
  if (tds !== null && (tds < 0 || tds > i.total)) no("TDS amount looks wrong");
  const n = await tx.change("studio_invoices", i, { tds_withheld: tds === null ? null : round(tds, 2) });
  await moneyLog(tx, actor, "invoice", n.id, (n.number ?? "invoice") + (tds === null ? ": TDS deduction cleared" : `: client deducted TDS ${n.currency} ${fmt(tds)}`), { tds_withheld: tds });
  return n;
}
/** Matches by itself only when exactly one invoice fits and no other receipt could be meant. */
async function autoAllocate(tx: Tx, receipt: any): Promise<Row | null> {
  const r = await tx.get("studio_money_receipts", receipt);
  if (!r || r.client_id === null || r.category !== "client_receipt" || r.status !== "unallocated" || r.archived_at !== null) return null;
  const fits: Row[] = [];
  for (const s of await suggestMatches(tx, r.id, 50)) if (s.exact && s.kind === "single" && (await tx.has("SELECT 1 FROM studio_invoices WHERE id=? AND client_id=?", s.invoices[0].invoice_id, r.client_id))) fits.push(s);
  if (fits.length !== 1 || fits[0].confirms_legacy) return null;
  const { invoice_id, amount_invoice_ccy: amt } = fits[0].invoices[0], tol = tolerance(r.fx_currency ?? "INR", amt);
  const others = await tx.rows("studio_money_receipts", "WHERE t.id<>? AND t.archived_at IS NULL AND t.status IN ('unallocated','partly_allocated') AND t.category='client_receipt' AND IFNULL(t.fx_currency,'INR')=? AND (t.client_id=? OR t.suggested_client_id=?)", r.id, r.fx_currency ?? "INR", r.client_id, r.client_id);
  if (others.some((o) => Math.abs((o.fx_currency === null ? o.amount_inr - o.allocated_inr : (o.fx_amount * (o.amount_inr - o.allocated_inr)) / o.amount_inr) - amt) <= tol + 1e-9)) return null;
  return allocate(tx, { p_receipt: r.id, p_invoice: invoice_id, p_amount_invoice_ccy: null, p_amount_inr: null, p_method: "auto_exact", p_confidence: 1, p_actor: "system_auto_match", p_tds_invoice_ccy: null, p_allow_over: false, p_note: null });
}
async function applyAliases(tx: Tx): Promise<number> {
  let n = 0;
  for (const r of await tx.rows("studio_money_receipts", "WHERE t.client_id IS NULL AND t.archived_at IS NULL ORDER BY t.id")) {
    const d = await detect(tx, `${r.payer_label ?? ""} ${r.narration}`);
    if (!d) continue;
    if (d.is_ambiguous) await tx.update("studio_money_receipts", "t.id=? AND NOT (t.suggested_client_id<=>?)", [r.id, d.client_id], { suggested_client_id: d.client_id, last_actor: "system" });
    else { await tx.update("studio_money_receipts", "t.id=?", [r.id], { client_id: d.client_id, suggested_client_id: null, last_actor: "system" }); await autoAllocate(tx, r.id); }
    n++;
  }
  return n;
}
async function addAlias(tx: Tx, client: any, name: any, pattern: any, shared: any, actor: any): Promise<Row> {
  const cid = await findClient(tx, client, name), p = pattern === null ? null : btrim(pattern);
  if (!cid) return no(`Client not found: ${name ?? client ?? "<NULL>"}`);
  const old = await tx.row("studio_client_payer_aliases", "WHERE t.client_id=? AND t.pattern_norm=? AND t.archived_at IS NULL LIMIT 1", cid, norm(p));
  const a = old ? await tx.change("studio_client_payer_aliases", old, { is_ambiguous: shared ?? false }) : await tx.insert("studio_client_payer_aliases", { client_id: cid, pattern: p, is_ambiguous: shared ?? false });
  await moneyLog(tx, actor, "payer_alias", a.id, glue('payer alias "', p, '"', shared ? " (shared payer)" : ""), { client_id: cid });
  return { alias_id: a.id, client_id: cid, receipts_identified: await applyAliases(tx) };
}

/** Logs one line of a bank statement, or completes the line already there. */
async function logReceipt(tx: Tx, p: Row, actor: string, batch: string): Promise<Row> {
  const t = (k: string) => blank(txt(p, k)), acc = (t("account_id") !== null
    ? await tx.one("SELECT id FROM studio_bank_accounts WHERE id=? AND archived_at IS NULL", id(p, "account_id"))
    : await tx.one("SELECT id FROM studio_bank_accounts WHERE account_last4=? AND archived_at IS NULL ORDER BY is_company DESC LIMIT 1", t("account_last4") ?? "4232"))?.id;
  if (!acc) no(`Unknown bank account ${txt(p, "account_last4") ?? txt(p, "account_id") ?? "<NULL>"}`);
  const day = castDate(t("txn_date"));
  if (!day) return no("txn_date is required");
  const given = num(p, "amount_inr"), amt = given === null ? null : round(given, 2);
  if (amt === null || amt <= 0) return no("amount_inr must be a positive number");
  const ref = blank(btrim(txt(p, "bank_ref")).replace(/\s+/g, "")), narr = txt(p, "narration") ?? "", payer = blank(btrim(txt(p, "payer_label")));
  let fxc = blank(btrim(txt(p, "fx_currency")).toUpperCase()), cl = await findClient(tx, id(p, "client_id"), txt(p, "client_name")), by = cl ? "given" : t("client_name") !== null ? "client_name_not_found" : null, maybe: string | null = null;
  if (fxc === "INR") fxc = null;
  const fxGiven = fxc ? num(p, "fx_amount") : null, fxa = fxGiven === null ? null : round(fxGiven, 2);
  if (fxc && (fxa === null || fxa <= 0)) no("fx_amount is required with fx_currency");
  const fxr = fxc ? num(p, "fx_rate") ?? round(amt / fxa!, 6) : null, charges = num(p, "fx_charges_inr"), valued = castDate(t("value_date"));
  if (!cl) {
    const d = await detect(tx, `${payer ?? ""} ${narr}`);
    if (d) { if (d.is_ambiguous) { maybe = d.client_id; by = `alias_suggestion:${d.pattern}`; } else { cl = d.client_id; by = `alias:${d.pattern}`; } }
  }
  const project = t("project_id") !== null ? id(p, "project_id") : t("project_code") !== null ? await projectByCode(tx, btrim(txt(p, "project_code"))) : null;
  const find = (rest: string, ...v: any[]) => tx.row("studio_money_receipts", `WHERE t.account_id=? AND ${rest} LIMIT 1`, acc, ...v);
  let x = ref ? await find("t.bank_ref=?", ref) : null;
  x ??= await find("t.bank_ref IS NULL AND t.txn_date=? AND t.amount_inr=? AND t.narration_norm=?", day, amt, norm(narr));
  if (!x && ref) x = await find("t.bank_ref IS NULL AND t.source='manual' AND t.archived_at IS NULL AND t.amount_inr=? AND ABS(DATEDIFF(t.txn_date,?))<=3 ORDER BY ABS(DATEDIFF(t.txn_date,?))", amt, day, day);
  let state = "created", auto: Row | null = null;
  if (x) {
    state = "already_existed";
    const o = x, late = o.source === "manual" && o.bank_ref === null && ref !== null;
    if ((ref && o.bank_ref === null) || (o.payer_label === null && payer) || (o.value_date === null && valued) || (o.fx_currency === null && fxc) || (o.fx_charges_inr === null && charges !== null) || (o.client_id === null && cl) || (o.narration === "" && narr)) {
      x = await tx.change("studio_money_receipts", o, { bank_ref: o.bank_ref ?? ref, narration: o.narration === "" || late ? narr || o.narration : o.narration, payer_label: o.payer_label ?? payer, value_date: o.value_date ?? valued, fx_currency: o.fx_currency ?? fxc, fx_amount: o.fx_amount ?? fxa, fx_rate: o.fx_rate ?? fxr,
        fx_charges_inr: o.fx_charges_inr ?? charges, client_id: o.client_id ?? cl, suggested_client_id: o.client_id === null && !cl ? o.suggested_client_id ?? maybe : o.suggested_client_id, txn_date: late ? day : o.txn_date, last_actor: actor });
      state = "updated";
    }
  } else x = await tx.insert("studio_money_receipts", { account_id: acc, txn_date: day, value_date: valued, narration: narr, bank_ref: ref, amount_inr: amt, fx_currency: fxc, fx_amount: fxa, fx_rate: fxr, fx_charges_inr: charges, payer_label: payer, client_id: cl, suggested_client_id: maybe, project_id: project,
    category: choice(tx, "studio_money_receipts", "category", "studio_receipt_category", t("category") ?? "client_receipt"), status: ["no_invoice_expected", "ignored"].includes(txt(p, "status")!) ? txt(p, "status") : "unallocated", source: ["claude_connector", "statement_import"].includes(actor) ? actor : "manual", source_batch_id: batch, last_actor: actor, notes: t("notes") });
  if (state !== "already_existed") auto = await autoAllocate(tx, x.id);
  x = (await tx.get("studio_money_receipts", x.id))!;
  const name = (await tx.get("studio_clients", x.client_id ?? x.suggested_client_id))?.name ?? null, open = ["unallocated", "partly_allocated"].includes(x.status);
  return { status: state, receipt_id: x.id, txn_date: x.txn_date, amount_inr: x.amount_inr, payer_label: x.payer_label, bank_ref: x.bank_ref, fx: x.fx_currency === null ? null : glue(x.fx_currency, " ", fmt(x.fx_amount), " @ ", x.fx_rate === null ? null : rateText(x.fx_rate)), client: x.client_id !== null ? name : null,
    suggested_client: x.client_id === null && x.suggested_client_id !== null ? name : null, client_detected_by: by, receipt_status: x.status, auto_allocated: auto, suggestions: open ? await suggestMatches(tx, x.id, 4) : [] };
}
/** One to four decimals: "84.0", "83.5", "84.1235". */
const rateText = (n: number): string => { const v = round(n, 4); return v >= 10000 ? "####.####" : v.toFixed(4).replace(/0{1,3}$/, ""); };

export const moneyFns: Record<string, Fn> = {
  async studio_money_add_alias(tx, a) { can(tx); return addAlias(tx, a.p_client, a.p_client_name, a.p_pattern, a.p_ambiguous, a.p_actor); },
  async studio_money_allocate(tx, a) { can(tx); return allocate(tx, a); },
  async studio_money_apply_aliases(tx) { return applyAliases(tx); },
  async studio_money_auto_allocate(tx, a) { can(tx); return autoAllocate(tx, a.p_receipt); },
  async studio_money_can(tx) { return tx.who.isOwner || tx.who.role === "service_role"; },
  async studio_money_client_from_payer(tx, a) {
    can(tx);
    const r = await tx.get("studio_money_receipts", a.p_receipt), name = btrim(a.p_name);
    if (!r) return no("Receipt not found");
    if (!name) no("Give the client a name");
    let cid = await findClient(tx, null, name), alias: Row | null = null;
    if (!cid) {
      cid = (await tx.insert("studio_clients", { name, organisation: name, currency: ["USD", "EUR"].includes(r.fx_currency) ? r.fx_currency : "INR", notes: "Created from a bank receipt in Money" })).id;
      await moneyLog(tx, a.p_actor, "client", cid, `created client ${name} from bank payer`, { receipt_id: r.id });
    }
    const pattern = blank(btrim(a.p_pattern)) ?? blank(btrim(r.payer_label));
    await tx.change("studio_money_receipts", r, { client_id: cid, suggested_client_id: null, last_actor: a.p_actor });
    if (pattern && norm(pattern).length >= 3) alias = await addAlias(tx, cid, null, pattern, false, a.p_actor);
    await autoAllocate(tx, r.id);
    return { client_id: cid, alias };
  },
  async studio_detect_client(tx, a) { const d = await detect(tx, a.p_text); return d ? [d] : []; },
  async studio_money_flag_overdue(tx) {
    let n = 0;
    for (const i of await tx.ask(`SELECT inv.id, inv.number, inv.currency, inv.amount_payable, inv.due_date, c.name FROM studio_invoices inv LEFT JOIN studio_clients c ON c.id=inv.client_id WHERE inv.status='issued' AND inv.due_date < UTC_DATE() - INTERVAL 30 DAY AND IFNULL(c.is_demo,0)=0
      AND NOT EXISTS (SELECT 1 FROM studio_receipt_allocations a WHERE a.invoice_id=inv.id AND a.archived_at IS NULL) ORDER BY inv.id`)) {
      if (i.number !== null && (await tx.has("SELECT 1 FROM studio_notifications WHERE kind='money_overdue' AND title LIKE ? AND created_at > ? - INTERVAL 7 DAY", `${i.number} %`, sqlTime(tx.now)))) continue;
      await moneyNotify(tx, "money_overdue", glue(i.number, " is ", daysBetween(tx.now, i.due_date), " days overdue"), `${i.name ?? "Client"} · ${i.currency} ${fmt(i.amount_payable)} outstanding, nothing received yet.`, "/studio-os/money");
      n++;
    }
    return n;
  },
  async studio_money_register_external_invoice(tx, a) {
    can(tx);
    const p = a.p ?? {}, cid = await findClient(tx, id(p, "client_id"), txt(p, "client_name")), number = btrim(txt(p, "number_text"));
    if (!cid) no(`Client not found: ${txt(p, "client_name") ?? "<NULL>"}`);
    if (!number) no("number_text is required");
    const given = num(p, "total"), total = given === null ? null : round(given, 2);
    if (total === null || total <= 0) return no("total must be positive");
    const ccy = (blank(txt(p, "currency")) ?? "INR").toUpperCase(), fx = num(p, "fx_rate") ?? 1;
    if (await tx.has("SELECT 1 FROM studio_invoices WHERE number=?", number)) no(`An invoice numbered ${number} already exists`);
    const codes: string[] = Array.isArray(p.project_codes) ? p.project_codes.map((x: any) => (x === null ? "" : String(x))) : [];
    const inv = await tx.insert("studio_invoices", { number, origin: "external", kind: "tax_invoice", status: "issued", client_id: cid, project_id: codes.length ? await projectByCode(tx, codes[0]) : null, issue_date: castDate(blank(txt(p, "issue_date"))) ?? tx.now.slice(0, 10), due_date: castDate(blank(txt(p, "due_date"))),
      currency: ccy, fx_rate: fx, total, amount_payable: total, total_in_base: round(total * fx, 2), tds_withheld: num(p, "tds_withheld"), doc: { number, external: true, currency: ccy, total, notes: txt(p, "notes") ?? "" }, source: "external" });
    if (codes.length) for (const x of await tx.ask(`SELECT id FROM studio_projects WHERE UPPER(code) IN (${codes.map(() => "UPPER(?)").join(",")}) AND archived_at IS NULL`, ...codes)) await tx.insert("studio_invoice_projects", { invoice_id: inv.id, project_id: x.id });
    await moneyLog(tx, a.p_actor, "invoice", inv.id, `tracked external invoice ${inv.number} · ${ccy} ${fmt(total)}`, { client_id: cid });
    return { invoice_id: inv.id, number: inv.number, status: inv.status, suggested_receipts: await suggestReceipts(tx, inv.id, 4) };
  },
  async studio_money_set_checkpoint(tx, a) {
    can(tx);
    if (a.p_as_of === null || a.p_balance === null) no("as_of_date and closing_balance are required");
    const b = await tx.row("studio_bank_accounts", "WHERE t.account_last4=? AND t.archived_at IS NULL ORDER BY t.is_company DESC LIMIT 1", blank(a.p_last4) ?? "4232");
    if (!b) return no(`Unknown bank account ••${a.p_last4 ?? "<NULL>"}`);
    const row = { closing_balance: round(a.p_balance, 2), last_txn_date: a.p_last_txn, source: a.p_actor === "claude_connector" ? "claude_connector" : "manual" };
    const k = await upsert(tx, "studio_bank_checkpoints", ["account_id", "as_of_date"], { account_id: b.id, as_of_date: a.p_as_of, ...row }, () => ({ ...row, archived_at: null }));
    await moneyLog(tx, a.p_actor, "bank_checkpoint", k.id, `${b.name} balance on ${dayText(a.p_as_of)}: ₹${fmt(a.p_balance)}`, { closing_balance: a.p_balance, last_txn_date: a.p_last_txn });
    return { checkpoint_id: k.id, account: `${b.name} ••${b.account_last4}`, as_of_date: a.p_as_of, closing_balance: row.closing_balance };
  },
  async studio_money_set_tds(tx, a) {
    can(tx);
    const i = await locked(tx, "studio_invoices", a.p_invoice);
    if (!i) return no("Invoice not found");
    const n = await setTds(tx, i, a.p_tds, a.p_actor);
    return { invoice: n.number, status: n.status, amount_paid: n.amount_paid, amount_payable: n.amount_payable, tds_withheld: n.tds_withheld };
  },
  async studio_money_summary(tx, a) {
    can(tx);
    const today = tx.now.slice(0, 10), day: string = a.p_fy_start ?? today, y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0), fs = `${y}-04-01`, fe = `${y + 1}-03-31`;
    const clients = new Map((await tx.rows("studio_clients", "")).map((c) => [c.id, c])), of = (r: Row): Row => clients.get(r.client_id) ?? {};
    const all = await tx.rows("studio_money_receipts", "WHERE t.archived_at IS NULL AND t.txn_date BETWEEN ? AND ? AND t.status<>'ignored'", fs, fe), rc = all.filter((r) => !of(r).is_demo), open = (r: Row) => ["unallocated", "partly_allocated"].includes(r.status), rest = (r: Row) => r.amount_inr - r.allocated_inr;
    const invs = (await tx.rows("studio_invoices", "WHERE t.status IN ('issued','partly_paid') AND t.kind='tax_invoice'")).map((i): Row => ({ ...i, inr: (n: number) => n * (i.currency === "INR" ? 1 : i.fx_rate || 1) })), due = invs.filter((i) => !of(i).is_demo && i.amount_payable > 0.5), late = due.filter((i) => i.due_date !== null && i.due_date < today);
    const old = await tx.ask("SELECT a.amount_inr FROM studio_receipt_allocations a JOIN studio_invoices i ON i.id=a.invoice_id LEFT JOIN studio_clients c ON c.id=i.client_id WHERE a.archived_at IS NULL AND a.method='legacy_migrated' AND IFNULL(c.is_demo,0)=0");
    const ex = await tx.rows("studio_expenses", "WHERE t.archived_at IS NULL AND t.paid_on BETWEEN ? AND ?", fs, fe), home = ex.filter((e) => (e.currency ?? "INR") === "INR");
    const group = (rows: Row[], key: (r: Row) => any) => { const m = new Map<any, Row[]>(); for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]); return [...m]; };
    const bank = await tx.row("studio_bank_accounts", "WHERE t.archived_at IS NULL ORDER BY t.is_company DESC, t.created_at LIMIT 1"), k = bank && (await tx.row("studio_bank_checkpoints", "WHERE t.account_id=? AND t.archived_at IS NULL ORDER BY t.as_of_date DESC LIMIT 1", bank.id));
    const got = rc.filter((r) => r.category === "client_receipt"), spent = sum(home, (e) => e.amount), topDown = (x: Row, z: Row) => z.inr - x.inr;
    const months = Array.from({ length: 12 }, (_, n) => { const m = (n + 3) % 12, ym = `${y + (n > 8 ? 1 : 0)}-${String(m + 1).padStart(2, "0")}`, mine = rc.filter((r) => r.txn_date.startsWith(ym)); return { month: ym, label: dayText(`${ym}-01`)!.slice(3, 6), matched_inr: sum(mine, (r) => r.allocated_inr), unmatched_inr: sum(mine, rest) }; });
    return {
      fy: fyLabel(fs), fy_start: fs, fy_end: fe, as_of: today,
      received: { total_inr: sum(rc, (r) => r.amount_inr), client_receipts_inr: sum(got, (r) => r.amount_inr), other_inr: sum(rc.filter((r) => r.category !== "client_receipt"), (r) => r.amount_inr), count: rc.length, matched_inr: sum(rc, (r) => r.allocated_inr),
        unmatched_inr: sum(rc.filter(open), rest), unmatched_count: rc.filter(open).length, unidentified_count: got.filter((r) => r.client_id === null && open(r)).length },
      by_category: group(rc, (r) => r.category).map(([category, r]): Row => ({ category, inr: sum(r, (x) => x.amount_inr) })).sort(topDown), by_month: months,
      top_clients: group(rc.filter((r) => clients.has(r.client_id)), (r) => r.client_id).map(([c, r]): Row => ({ client_id: c, name: clients.get(c)!.name, confidential: clients.get(c)!.is_confidential ?? false, inr: sum(r, (x) => x.amount_inr), count: r.length })).sort(topDown).slice(0, 8),
      outstanding: { total_inr: round(sum(due, (i) => i.inr(i.amount_payable)), 2), count: due.length, overdue_count: late.length, overdue_inr: round(sum(late, (i) => i.inr(i.amount_payable)), 2), over_30_count: late.filter((i) => daysBetween(today, i.due_date) > 30).length,
        by_currency: group(due, (i) => i.currency).map(([currency, r]) => ({ currency, amount: sum(r, (i) => i.amount_payable), inr: round(sum(r, (i) => i.inr(i.amount_payable)), 2) })),
        invoices: due.sort((i, j) => (i.due_date ?? "9999").localeCompare(j.due_date ?? "9999")).map((i) => ({ invoice_id: i.id, number: i.number, client: of(i).name ?? null, confidential: of(i).is_confidential ?? false, currency: i.currency, outstanding: i.amount_payable, outstanding_inr: round(i.inr(i.amount_payable), 2), due_date: i.due_date, days_overdue: i.due_date === null ? 0 : Math.max(0, daysBetween(today, i.due_date)), status: i.status, origin: i.origin })) },
      recorded_not_matched: { count: old.length, inr: sum(old, (r) => Number(r.amount_inr)) },
      expenses: { inr: spent, other_currency: ex.filter((e) => (e.currency ?? "INR") !== "INR").map((e) => ({ currency: e.currency, amount: e.amount })), count: ex.length, by_category: group(home, (e) => e.category).map(([category, r]): Row => ({ category, inr: sum(r, (x) => x.amount) })).sort(topDown) },
      bank: bank && { name: bank.name, bank: bank.bank, account_last4: bank.account_last4, as_of_date: k?.as_of_date ?? null, closing_balance: k?.closing_balance ?? null, last_txn_date: k?.last_txn_date ?? null },
      demo_excluded: { receipts_inr: sum(all.filter((r) => of(r).is_demo), (r) => r.amount_inr), open_invoices: invs.filter((i) => of(i).is_demo).length }, net_inr: exact(sum(got, (r) => r.amount_inr) - spent),
    };
  },
  async studio_money_unallocate(tx, a) {
    can(tx);
    if (!btrim(a.p_reason)) no("Give a reason for unmatching");
    const x = await locked(tx, "studio_receipt_allocations", a.p_allocation);
    if (!x || x.archived_at !== null) return no("Allocation not found");
    await tx.change("studio_receipt_allocations", x, { archived_at: tx.now, archived_by: a.p_actor, archive_reason: left(a.p_reason, 300) });
    await tx.update("studio_receipt_allocations", "t.remainder_of=? AND t.archived_at IS NULL", [x.id], { archived_at: tx.now, archived_by: "system", archive_reason: "bank match undone" });
    const back = await tx.update("studio_receipt_allocations", "t.replaced_by=? AND t.archived_at IS NOT NULL", [x.id], { archived_at: null, archived_by: null, archive_reason: null, replaced_by: null });
    return { unallocated: x.id, restored_recorded_payments: back.length };
  },
  async studio_money_update_receipt(tx, a) {
    can(tx);
    const p = a.p ?? {}, r = await locked(tx, "studio_money_receipts", a.p_id), set = (patch: Row, where = "") => tx.update("studio_money_receipts", `t.id=?${where}`, [a.p_id], { ...patch, last_actor: a.p_actor });
    if (!r) return no("Receipt not found");
    let cl: string | null = null;
    if (has(p, "client_id") || has(p, "client_name")) {
      cl = await findClient(tx, id(p, "client_id"), txt(p, "client_name"));
      if (!cl && (blank(txt(p, "client_id")) ?? blank(txt(p, "client_name"))) !== null) no(`Client not found: ${txt(p, "client_name") ?? txt(p, "client_id")}`);
      await set({ client_id: cl, ...(cl ? { suggested_client_id: null } : {}) });
    }
    if (has(p, "project_id") || has(p, "project_code")) {
      let project = id(p, "project_id");
      if (!project && blank(txt(p, "project_code")) !== null && !(project = await projectByCode(tx, btrim(txt(p, "project_code"))))) no(`No project ${txt(p, "project_code")}`);
      await set({ project_id: project });
    }
    if (has(p, "category")) await set({ category: choice(tx, "studio_money_receipts", "category", "studio_receipt_category", txt(p, "category")) });
    if (has(p, "notes")) await set({ notes: blank(txt(p, "notes")) });
    const free = () => { if (r.allocated_inr > 0) no("Unmatch this receipt first"); };
    if (has(p, "status")) {
      const s = txt(p, "status")!;
      if (["no_invoice_expected", "ignored"].includes(s)) { free(); await set({ status: s }); }
      else if (s === "unallocated") await set({ status: s }, " AND t.status IN ('no_invoice_expected','ignored')");
      else no("Status can only be set to no_invoice_expected, ignored or unallocated");
    }
    if (has(p, "archived")) { const off = /^\s*(t|true|y|yes|on|1)\s*$/i.test(txt(p, "archived") ?? ""); if (off) free(); await set({ archived_at: off ? tx.now : null }); }
    const auto = cl ? await autoAllocate(tx, a.p_id) : null, n = (await tx.get("studio_money_receipts", a.p_id))!;
    return { receipt_id: n.id, status: n.status, client_id: n.client_id, category: n.category, auto_allocated: auto, suggestions: ["unallocated", "partly_allocated"].includes(n.status) ? await suggestMatches(tx, n.id, 4) : [] };
  },
  async studio_money_upsert_receipts(tx, a) {
    can(tx);
    const dry = Boolean(a.p_dry_run), batch = crypto.randomUUID(), n = { created: 0, updated: 0, already_existed: 0, errors: 0, auto_allocated: 0, left_to_match: 0 }, rows: Row[] = [];
    if (!["claude_connector", "manual", "statement_import"].includes(a.p_actor)) no(`unknown actor ${a.p_actor}`);
    if (!Array.isArray(a.p_rows)) return no("rows must be an array");
    if (a.p_rows.length > 500) no("At most 500 rows per call");
    for (const input of a.p_rows) {
      let res: Row = {};
      const done = await tx.attempt(async () => { res = await logReceipt(tx, input, a.p_actor, batch); if (dry) throw DRY; });
      const e = "error" in done ? done.error : null;
      if (e && e !== DRY) res = { status: "error", error: String(e.sqlMessage || e.message || e), input };
      const s = res.status;
      if (s === "error") n.errors++; else if (s === "created") n.created++; else if (s === "updated") n.updated++; else n.already_existed++;
      if (res.auto_allocated) n.auto_allocated++;
      if (["unallocated", "partly_allocated"].includes(res.receipt_status) && ["created", "updated"].includes(s)) n.left_to_match++;
      if (dry && s !== "error") { const { receipt_id: _, ...kept } = res; res = { ...kept, status: `would_${s === "created" ? "create" : s === "updated" ? "update" : "skip (already exists)"}` }; }
      rows.push(res);
    }
    if (!dry && n.left_to_match) await moneyNotify(tx, "money_unallocated", `${n.left_to_match} bank receipt${n.left_to_match === 1 ? "" : "s"} to match`, `Logged by ${a.p_actor === "claude_connector" ? "Claude" : "you"}. Open Money → Reconcile.`, "/studio-os/money");
    return { batch_id: dry ? null : batch, dry_run: a.p_dry_run, ...n, rows };
  },
  async studio_suggest_matches(tx, a) { can(tx); return suggestMatches(tx, a.p_receipt, a.p_limit); },
  async studio_suggest_receipts(tx, a) { can(tx); return suggestReceipts(tx, a.p_invoice, a.p_limit); },
  async studio_money_invoice_amounts(tx, a) { const i = await tx.get("studio_invoices", a.p_invoice), m = i && (await amounts(tx, i)); return m ? [{ due: m.due, bank_paid: m.bank, legacy_paid: m.old }] : []; },
  async studio_client_is_demo(tx, a) { return tx.has("SELECT 1 FROM studio_clients WHERE id=? AND is_demo=1", a.p_client); },
  async studio_fy_label(_, a) { return a.d === null ? null : fyLabel(a.d); },
  async studio_money_fmt(_, a) { return fmt(a.n); },
  async studio_money_norm(_, a) { return norm(a.t); },
};
const DRY = new Error("dry_run");
const fyLabel = (d: string) => { const y = Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) >= 4 ? 0 : 1); return `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`; };
