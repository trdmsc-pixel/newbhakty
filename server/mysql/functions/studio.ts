/** Studio functions: AI fixes, chat receipts, feedback, invoices, connector access, versions and the client directory. */
import { randomBytes } from "node:crypto";
import { canProject, granted, rowRule, type Action } from "../rules.js";
import { canon, differs, Refused, round, type Row, type Tx } from "../store.js";
import { invoiceDue, moneyLog, ownerMember, textHash } from "../hooks.js";
import { viewSql } from "../views.js";
import views from "../views.json" with { type: "json" };
import type { Column } from "../ddl.js";
import { applyExtras, extrasMoved, type FixExtras } from "../../../src/studio-os/prompts/fixExtras.js";
import { fromMysql } from "../values.js";
import { blank, btrim, left, len, txt, UUID } from "../words.js";
import { castDate, castNumber, indiaToday, later, sqlTime, type Fn } from "./tools.js";

const no = (m: string, state?: string): never => { throw new Refused(m, state); };
const lock = (tx: Tx, table: string, id: any) => (id == null ? Promise.resolve(null) : tx.row(table, "WHERE t.id=? FOR UPDATE", id));
const marks = (a: any[]) => a.map(() => "?").join(",");
const ownerOnly = (tx: Tx, m = "Owner sign-in required") => { if (!tx.who.uid || !tx.who.isOwner) no(m, "42501"); };
const say = (tx: Tx, r: Row, author: string, type: string, body: any, more: Row = {}) => tx.insert("studio_ai_fix_messages", { request_id: r.id, project_id: r.project_id, round: r.round, author, type, body, ...more });
const FEEDBACK = /^(approval|message|asset_comment|review_comment|change_request|upload):[a-f0-9-]{36}$/;
const FEED = (views as unknown as Record<string, Column[]>).studio_feedback_source, TIME = { name: "read_at", type: "timestamp with time zone" } as Column;
const STATES = ["new", "reviewing", "in_progress", "resolved"];
/** Adds or changes one row found by its unique columns. */
export async function upsert(tx: Tx, table: string, keys: string[], row: Row, change: (old: Row) => Row): Promise<Row> {
  const old = await tx.row(table, `WHERE ${keys.map((k) => `t.\`${k}\`=?`).join(" AND ")} FOR UPDATE`, ...keys.map((k) => row[k]));
  return old ? tx.change(table, old, change(old)) : tx.insert(table, row);
}
const feedbackThere = async (tx: Tx, ids: string[]) => { const v = viewSql({ ...tx.who, role: "service_role" }, "studio_feedback_source"); return (await tx.ask(`SELECT v.feedback_id FROM (${v.sql}) v WHERE v.feedback_id IN (${marks(ids)})`, ...v.params, ...ids)).map((r) => String(r.feedback_id)); };
const setState = (tx: Tx, id: string, state: string) => upsert(tx, "studio_feedback_workflow", ["feedback_id"], { feedback_id: id, state, updated_by: tx.who.uid }, () => ({ state, updated_by: tx.who.uid, updated_at: tx.now }));

/** Whether this person may do this to this row, by the same rules as for direct changes. */
async function mayTouch(tx: Tx, table: string, action: Action, id: string) { if (!granted(tx.who, table, action, false)) return false; const r = rowRule(tx.who, table, action, "t"); return tx.has(`SELECT 1 FROM ${table} t WHERE t.id=? AND ${r.sql}`, id, ...r.params); }

export const studio: Record<string, Fn> = {
  async studio_ai_fix_accept(tx, a) {
    const r = await lock(tx, "studio_ai_fix_requests", a.p_request);
    if (!r) return { ok: false, reason: "missing" };
    if (r.status === "applied") return { ok: true, already: true, revision: r.applied_revision };
    if (r.status !== "proposed" || (a.p_round !== null && r.round !== a.p_round)) return { ok: false, reason: "closed", status: r.status };
    const m = await tx.row("studio_ai_fix_messages", "WHERE t.request_id=? AND t.round=? AND t.type='proposal' ORDER BY t.created_at DESC LIMIT 1", r.id, r.round), offer = m?.proposal ?? null, text = txt(offer, "new_prompt");
    if (!text) return { ok: false, reason: "missing" };
    const p = await lock(tx, "studio_prompts", r.prompt_id);
    if (!p || p.archived_at !== null) return { ok: false, reason: "missing" };
    const hash = textHash(p.prompt, p.negative);
    if (a.p_hash !== null && hash !== a.p_hash) return { ok: false, reason: "changed", hash };
    const extras: FixExtras = { settings: offer.settings, references: offer.references };
    if (!a.p_force && extrasMoved(p, extras)) return { ok: false, reason: "changed", hash };
    const more = applyExtras(p, extras), before = { settings: p.settings, tool: p.tool, references: p.references };
    const negative = "new_negative" in offer ? blank(txt(offer, "new_negative")) : p.negative, words = text !== btrim(p.prompt) || (blank(negative) ?? "") !== (blank(p.negative) ?? "");
    const prev = p.current_version ?? ((await tx.num("SELECT MAX(version) FROM studio_prompt_versions WHERE prompt_id=?", p.id)) || 1);
    const by = ["claude", "chatgpt", "gemini"].includes(r.provider) ? r.provider : r.ai_name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "mcp";
    const saved = await tx.change("studio_prompts", p, { ...more, status: "ready", ...(words ? { prompt: text, negative } : {}), ...(!words ? {} : { revised_at: later(), revised_by: by, revision_note: left(blank(m!.body) ?? `Fixed by ${r.ai_name}`, 600) }) });
    if (Object.keys(more).length) await tx.change("studio_ai_fix_messages", m!, { proposal: { ...offer, applied: { before, after: { settings: saved.settings, tool: saved.tool, references: saved.references } } } });
    if (txt(saved.revision_request, "fix_request") === r.id) await tx.change("studio_prompts", saved, { revision_request: { ...saved.revision_request, status: "done", done_at: tx.now, revision: saved.revision } });
    await tx.change("studio_ai_fix_requests", r, { status: "applied", closed_at: tx.now, applied_revision: saved.revision, previous_version: prev, updated_at: tx.now });
    await say(tx, r, "owner", "decision", "Accepted");
    return { ok: true, revision: saved.revision };
  },
  async studio_ai_fix_create(tx, a) {
    const p = await lock(tx, "studio_prompts", a.p_prompt);
    if (!p || p.archived_at !== null) return no("That prompt is not available.");
    const latest = await tx.num("SELECT MAX(version) FROM studio_prompt_versions WHERE prompt_id=?", p.id), issues: string[] = a.p_issues ?? [];
    const r = await tx.insert("studio_ai_fix_requests", { project_id: p.project_id, prompt_id: p.id, episode: p.episode, ai_key: a.p_key, client_id: a.p_client, provider: a.p_provider, ai_name: a.p_name, issues, base_version: p.current_version ?? (latest || 1), base_hash: textHash(p.prompt, p.negative) });
    await say(tx, { ...r, round: 1 }, "owner", "comment", a.p_body ?? "");
    await tx.change("studio_prompts", p, { revision_request: { status: "open", feedback: blank(a.p_body) ?? (a.p_issues === null ? null : issues.filter((x) => x !== null).join(", ")), issues, at: tx.now, fix_request: r.id } });
    return r.id;
  },
  async studio_ai_fix_decide(tx, a) {
    const act = a.p_action, again = { arrived_at: null, checking_at: null, writing_at: null, called_at: tx.now, call_attempts: 0, error: null, updated_at: tx.now };
    if (!["redirect", "answer", "refuse", "cancel"].includes(act)) no("Bad action");
    const r = await lock(tx, "studio_ai_fix_requests", a.p_request);
    const open = r && (act === "cancel" ? ["queued", "called", "reading", "question", "proposed", "redirected", "failed"].includes(r.status) : r.status === (act === "answer" ? "question" : "proposed") && r.round === a.p_round);
    if (!r || !open) return false;
    const n = await tx.change("studio_ai_fix_requests", r, act === "redirect" ? { status: "redirected", round: r.round + 1, ...again } : act === "answer" ? { status: "redirected", ...again } : { status: act === "refuse" ? "refused" : "cancelled", closed_at: tx.now, updated_at: tx.now });
    const talk = act === "redirect" || act === "answer";
    await say(tx, n, "owner", talk ? "comment" : "decision", talk ? a.p_body ?? "" : [act === "refuse" ? "Refused" : "Cancelled", blank(a.p_body)].filter((x) => x !== null).join(": "));
    if (!talk) {
      const p = await lock(tx, "studio_prompts", n.prompt_id);
      if (p && txt(p.revision_request, "fix_request") === n.id && txt(p.revision_request, "status") === "open") await tx.change("studio_prompts", p, { revision_request: { ...p.revision_request, status: "cancelled", done_at: tx.now } });
    }
    return true;
  },
  async studio_ai_fix_reply(tx, a) {
    if (a.p_type !== null && !["proposal", "question"].includes(a.p_type)) no("Bad reply type");
    const r = await lock(tx, "studio_ai_fix_requests", a.p_request);
    if (!r || r.round !== a.p_round || !["queued", "called", "reading", "redirected", "failed"].includes(r.status)) return false;
    const n = await tx.change("studio_ai_fix_requests", r, { status: a.p_type === "proposal" ? "proposed" : "question", arrived_at: r.arrived_at ?? tx.now, last_seen_at: tx.now, error: null, updated_at: tx.now });
    await say(tx, n, "ai", a.p_type, a.p_body, { proposal: a.p_proposal });
    return true;
  },
  async studio_auth_user_id_by_email(tx, a) { return (await tx.one("SELECT id FROM auth_users WHERE LOWER(email)=LOWER(?) LIMIT 1", a.p_email))?.id ?? null; },
  async studio_chat_receipts(tx, a) {
    const ids: string[] = a.p_ids ?? [], read = a.p_read;
    if (!tx.who.uid || !tx.who.isOwner || read === null || (read && a.p_client === null) || ids.length > 500) no("not_permitted", "42501");
    if (!ids.length) return;
    await tx.update("studio_portal_messages", `t.id IN (${marks(ids)}) AND t.archived_at IS NULL AND t.from_studio=0 AND (? IS NULL OR t.client_id=?) AND (t.delivered_to_studio_at IS NULL OR (? AND t.read_by_studio_at IS NULL))`, [...ids, a.p_client, a.p_client, read],
      (m) => ({ delivered_to_studio_at: m.delivered_to_studio_at ?? tx.now, read_by_studio_at: read ? m.read_by_studio_at ?? tx.now : m.read_by_studio_at }));
  },
  async studio_confirm_transfer(tx, a) {
    if (!tx.who.isOwner) no("Owner required");
    const r = await lock(tx, "studio_transfer_reports", a.p_report);
    if (!r) return no("query returned no rows", "P0002");
    if (r.confirmed_at !== null) return;
    const i = await tx.row("studio_invoices", "WHERE (t.id=? OR t.payment_id=?) AND t.client_id=? LIMIT 1 FOR UPDATE", r.invoice_id, r.invoice_id, r.client_id);
    let due: number, paid: number, mirror: string | null;
    if (i) {
      if (["cancelled", "draft"].includes(i.status)) no("Invoice unavailable");
      due = Math.max(0, round((i.total ?? 0) - Number(txt(i.doc, "tdsAmount") ?? 0), 6)); paid = round((i.amount_paid ?? 0) + r.amount, 6);
      if (paid > due) no("Transfer exceeds the remaining balance. Reconcile manually.");
      await tx.change("studio_invoices", i, { status: paid === due ? "paid" : "partly_paid", amount_paid: paid, amount_payable: round(due - paid, 6), doc: { ...(i.doc ?? {}), amountPaid: paid }, updated_at: tx.now });
      await tx.insert("studio_invoice_payments", { invoice_id: i.id, amount: r.amount, currency: i.currency, amount_in_base: round(r.amount * (i.fx_rate ?? 1), 2), paid_on: r.paid_on, method: "Bank transfer", reference: r.reference });
      mirror = i.payment_id ?? (await tx.one("SELECT id FROM studio_payments WHERE project_id=? AND invoice_no=? AND archived_at IS NULL LIMIT 1", i.project_id, i.number))?.id ?? null;
    } else {
      const p = await tx.row("studio_payments", "JOIN studio_projects j ON j.id=t.project_id AND j.client_id=? WHERE t.id=? AND t.archived_at IS NULL FOR UPDATE", r.client_id, r.invoice_id);
      if (!p) return no("query returned no rows", "P0002");
      due = round(p.amount - (p.tds_amount ?? 0), 6); paid = round((p.received_amount ?? 0) + r.amount, 6); mirror = p.id;
      if (paid > due) no("Transfer exceeds the remaining balance");
    }
    if (mirror && !(await tx.update("studio_payments", "t.id=? AND t.archived_at IS NULL", [mirror], { received_amount: paid, status: paid === due ? "paid" : "partly_paid", received_at: paid === due ? tx.now : null, updated_at: tx.now })).length) no("Linked payment unavailable");
    await tx.change("studio_transfer_reports", r, { confirmed_at: tx.now });
  },
  async studio_feedback_feed(tx, a) {
    ownerOnly(tx);
    const cap = Math.max(0, Math.min(a.p_limit ?? 80, 150)), v = viewSql({ ...tx.who, role: "service_role" }, "studio_feedback_source"), me = tx.who.uid;
    if ((a.p_before_at === null) !== (a.p_before_id === null) || len(a.p_before_id) > 90) no("Invalid cursor", "22023");
    const from = `FROM (${v.sql}) f LEFT JOIN studio_feedback_workflow w ON w.feedback_id=f.feedback_id LEFT JOIN studio_feedback_receipts rr ON rr.feedback_id=f.feedback_id AND rr.user_id=?`, base = [...v.params, me];
    const seen = "(CASE WHEN rr.user_id IS NOT NULL THEN rr.read_at ELSE f.native_read_at END)", state = "IFNULL(w.state,f.initial_state)";
    const unseen = await tx.ask(`SELECT f.project_id, IFNULL(f.tab,'overview') tab, COUNT(*) n ${from} WHERE ${seen} IS NULL GROUP BY f.project_id, f.tab`, ...base);
    const byProject: Row = {};
    for (const u of unseen) if (u.project_id) { const p = (byProject[u.project_id] ??= { total: 0, tabs: {} }); p.total += Number(u.n); p.tabs[u.tab] = Number(u.n); }
    // One line per project for the panel's first screen; only with a first page, never while paging.
    const sums = cap && a.p_before_at === null ? await tx.ask(`SELECT f.project_id, f.client_id, MAX(f.client_name) client_name, COUNT(*) total, SUM(${state}<>'resolved') open_n, SUM(${seen} IS NULL) unread_n, MAX(f.created_at) last_at ${from} GROUP BY f.project_id, f.client_id`, ...base) : [];
    const created = FEED.find((c) => c.name === "created_at")!;
    const projects = sums.map((s) => ({ project_id: s.project_id, client_id: s.client_id, client_name: s.client_name, total: Number(s.total), open: Number(s.open_n), unread: Number(s.unread_n), last_at: fromMysql(created, s.last_at) }));
    const where: string[] = [], w: any[] = [], add = (s: string, ...p: any[]) => { where.push(s); w.push(...p); };
    if (a.p_no_project) add("f.project_id IS NULL"); else if (a.p_project !== null) add("f.project_id=?", a.p_project);
    if (a.p_client !== null) add("f.client_id=?", a.p_client);
    if (a.p_kind !== null) add("f.kind=?", a.p_kind);
    if (a.p_status !== null) add(`${state}=?`, a.p_status);
    if (a.p_exclude_resolved) add(`${state}<>'resolved'`);
    if (a.p_unread) add(`${seen} IS NULL`);
    for (const t of left(btrim(a.p_search), 120).toLowerCase().split(/\s+/).filter(Boolean)) add("INSTR(LOWER(CONCAT_WS(' ',f.title,f.body,f.project_title,f.project_code,f.client_name,f.author_name)) COLLATE utf8mb4_bin,?)>0", t);
    if (a.p_before_at !== null) add("(f.created_at<? OR (f.created_at=? AND f.feedback_id<?))", sqlTime(a.p_before_at), sqlTime(a.p_before_at), a.p_before_id);
    const rows = cap ? await tx.ask(`SELECT f.*, ${state} state, ${seen} read_at ${from} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY f.created_at DESC, f.feedback_id DESC LIMIT ${cap + 1}`, ...base, ...w) : [];
    const items = rows.slice(0, cap).map((r) => { const o: Row = Object.fromEntries(FEED.filter((c) => !["native_read_at", "initial_state"].includes(c.name)).map((c) => [c.name, fromMysql(c, r[c.name])])); return { ...o, state: r.state, read_at: fromMysql(TIME, r.read_at) } as Row; }), end = items[items.length - 1];
    return { items, unreadCount: unseen.reduce((n, u) => n + Number(u.n), 0), unreadByProject: byProject, projects, nextCursor: rows.length > cap && end ? { createdAt: end.created_at, id: end.feedback_id } : null };
  },
  async studio_feedback_set_read(tx, a) {
    ownerOnly(tx);
    if (a.p_read === null || !FEEDBACK.test(a.p_feedback ?? "") || !(await feedbackThere(tx, [a.p_feedback])).length) no("Feedback no longer available", "P0002");
    await upsert(tx, "studio_feedback_receipts", ["user_id", "feedback_id"], { user_id: tx.who.uid, feedback_id: a.p_feedback, read_at: a.p_read ? tx.now : null }, (o) => ({ read_at: a.p_read ? o.read_at ?? tx.now : null }));
  },
  async studio_feedback_set_status(tx, a) {
    ownerOnly(tx);
    if (!STATES.includes(a.p_status)) no("Invalid status", "22023");
    if (!FEEDBACK.test(a.p_feedback ?? "") || !(await feedbackThere(tx, [a.p_feedback])).length) no("Feedback no longer available", "P0002");
    await setState(tx, a.p_feedback, a.p_status);
  },
  async studio_feedback_set_statuses(tx, a) {
    ownerOnly(tx);
    if (!STATES.includes(a.p_status)) no("Invalid feedback status", "22023");
    const ids: any[] = a.p_feedback_ids ?? [];
    if (!ids.length || ids.length > 250 || ids.some((x) => !FEEDBACK.test(x ?? ""))) no("Select between 1 and 250 valid feedback items", "22023");
    const there = (await feedbackThere(tx, ids)).sort();
    for (const id of there) await setState(tx, id, a.p_status);
    if (there.length !== new Set(ids).size) no("One or more selected feedback items are no longer available", "P0002");
    return there.length;
  },
  async studio_import_invoice_document(tx, a) {
    if (!tx.who.isOwner) no("not_permitted");
    const p = a.p ?? {}, num = btrim(txt(p, "number")), client = blank(txt(p, "client_id")), picked: string[] = a.p_projects ?? [], n = (k: string) => { return castNumber(txt(p, k)); };
    const rawTotal = n("total"), total = rawTotal === null ? null : round(rawTotal, 2), fx = n("fx_rate"), ccy = txt(p, "currency"), issued = castDate(txt(p, "issue_date")), due = castDate(blank(txt(p, "due_date"))), doc = p.doc, hash = blank(txt(p, "sha256"));
    if (client !== null && !UUID.test(client)) no(`invalid input syntax for type uuid: "${client}"`, "22P02");
    if (!/^[\p{L}\p{N}][\p{L}\p{N}./_() -]{0,79}$/u.test(num) || !/[0-9]/.test(num) || num.toUpperCase() === "DRAFT") no("Enter a valid original invoice number (up to 80 characters).");
    if (!client || !(await tx.has("SELECT 1 FROM studio_clients WHERE id=? AND archived_at IS NULL", client))) no("Select an active billing client.");
    if (picked.length > 30) no("Every project must belong to the selected client.");
    for (const id of picked) if (!(await tx.has("SELECT 1 FROM studio_projects WHERE id=? AND archived_at IS NULL AND client_id=?", id, client))) no("Every project must belong to the selected client.");
    if (!["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD", "JPY", "CHF"].includes(ccy ?? "") || fx === null || fx <= 0 || fx > 100000 || (ccy === "INR" && fx !== 1) || total === null || total <= 0 || total > 1e10 || !issued || (due && due < issued) || (hash && !/^[a-f0-9]{64}$/.test(hash)))
      no("Check the invoice dates, currency, exchange rate and amount.");
    if (!doc || typeof doc !== "object" || Array.isArray(doc) || JSON.stringify(doc).length > 120000 || !Array.isArray(doc.lines) || Number(txt(doc, "total") ?? -1) !== total) no("Invalid invoice document.");
    if (doc.lines.length < 1 || doc.lines.length > 100 || doc.lines.some((l: any) => !btrim(txt(l, "name")))) no("Add between 1 and 100 named line items.");
    await tx.ask("SELECT 1 FROM studio_invoice_settings WHERE id=1 FOR UPDATE"); // same lock as ordinary issuing; an import never uses up a number
    if (await numberTaken(tx, num)) no(`Invoice ${num} already exists. Open the existing record instead.`);
    if (hash && (await tx.has("SELECT 1 FROM studio_invoices WHERE source='document_import' AND source_id=?", hash))) no("This exact file was already imported. Open the existing invoice instead.");
    const inv = await tx.insert("studio_invoices", { number: num, origin: "external", source: "document_import", source_id: hash, kind: "tax_invoice", status: "issued", client_id: client, project_id: picked[0] ?? null, issue_date: issued, due_date: due, currency: ccy, fx_rate: fx, total, amount_payable: total,
      total_in_base: round(total! * fx!, 2), amount_paid: 0, doc: { ...doc, number: num, status: "GENERATED", amountPaid: 0, issueDate: issued, dueDate: due, currency: ccy, fxRate: fx, customerId: client }, shared_with_client: false, public_token: randomBytes(18).toString("hex") });
    await tx.statement(async () => { for (const id of new Set(picked)) await tx.insert("studio_invoice_projects", { invoice_id: inv.id, project_id: id }); });
    return inv;
  },
  async studio_invoice_public(tx, a) {
    if (len(a.p_token) < 20) return null;
    const i = await tx.row("studio_invoices", "WHERE t.public_token=? AND t.number IS NOT NULL LIMIT 1", a.p_token);
    if (!i) return null;
    await tx.update("studio_invoices", "t.id=?", [i.id], (r) => ({ viewed_at: r.viewed_at ?? tx.now }));
    return Object.fromEntries(["number", "status", "kind", "currency", "total", "amount_payable", "amount_paid", "due_date", "doc"].map((k) => [k, i[k]]));
  },
  studio_issue_invoice: (tx, a) => issue(tx, a.p_id),
  async studio_issue_mcp_invoice(tx, a) {
    if (!tx.who.isOwner) no("not_permitted");
    const i = await lock(tx, "studio_invoices", a.p_id);
    if (!i || i.updated_at !== a.p_revision || i.status !== "draft" || i.number !== null) return no("invoice_revision_changed");
    if (i.project_id !== null) {
      if (!(await tx.has("SELECT 1 FROM studio_projects WHERE id=? AND client_id=? AND archived_at IS NULL", i.project_id, i.client_id))) no("invoice_project_client_mismatch");
      if (!(await tx.has("SELECT 1 FROM studio_invoice_projects WHERE invoice_id=? AND project_id=?", i.id, i.project_id))) await tx.insert("studio_invoice_projects", { invoice_id: i.id, project_id: i.project_id });
    }
    return issue(tx, i.id);
  },
  async studio_mcp_access_decide(tx, a) {
    const r = await tx.row("studio_mcp_access_requests", "WHERE t.id=? AND t.decided_at IS NULL AND t.expires_at>? FOR UPDATE", a.p_request, sqlTime(tx.now));
    const c = r && (await tx.row("studio_mcp_access_clients", "WHERE t.id=? AND t.revoked_at IS NULL FOR UPDATE", r.client_id));
    if (!r || !c) return false;
    let grant: string | null = null;
    if (a.p_code !== null) {
      if (a.p_scopes?.length === 0 || (a.p_scopes && !a.p_scopes.every((s: string) => (r.requested_scopes ?? []).includes(s)))) return false;
      grant = crypto.randomUUID();
      await tx.change("studio_mcp_access_clients", c, { scopes: a.p_scopes, approved_by: a.p_owner, grant_id: grant, connected_at: null });
    }
    await tx.change("studio_mcp_access_requests", r, { decided_at: tx.now, grant_id: grant, code_hash: a.p_code, code_expires_at: later(300) });
    return true;
  },
  async studio_mcp_access_exchange(tx, a) {
    const c = await tx.row("studio_mcp_access_clients", "WHERE t.id=? AND t.revoked_at IS NULL AND t.grant_id IS NOT NULL FOR UPDATE", a.p_client), now = sqlTime(tx.now);
    if (!c || !c.scopes?.length) return null;
    let until = later(30 * 86400);
    if (a.p_code !== null) {
      const used = await tx.update("studio_mcp_access_requests", "t.code_hash=? AND t.client_id=? AND t.grant_id=? AND t.resource=? AND t.challenge=? AND t.consumed_at IS NULL AND t.code_expires_at>?", [a.p_code, c.id, c.grant_id, a.p_resource, a.p_challenge, now], { consumed_at: tx.now });
      if (!used.length) return null;
    } else if (a.p_refresh !== null) {
      const t = await tx.row("studio_mcp_access_tokens", "WHERE t.refresh_hash=? AND t.client_id=? AND t.grant_id=? AND t.resource=? AND t.refresh_expires_at>? FOR UPDATE", a.p_refresh, c.id, c.grant_id, a.p_resource, now);
      if (!t) return null;
      if (t.refresh_used_at !== null) { // a used key came back: end the whole permission, ask the owner again
        await tx.change("studio_mcp_access_clients", c, { grant_id: null, scopes: [], connected_at: null });
        return null;
      }
      until = t.refresh_expires_at;
      await tx.change("studio_mcp_access_tokens", t, { refresh_used_at: tx.now, expires_at: earlier(tx.now, t.expires_at) });
    } else return null;
    await tx.insert("studio_mcp_access_tokens", { access_hash: a.p_access_next, refresh_hash: a.p_refresh_next, client_id: c.id, grant_id: c.grant_id, resource: a.p_resource, expires_at: earlier(later(900), until), refresh_expires_at: until });
    await tx.change("studio_mcp_access_clients", c, { connected_at: c.connected_at ?? tx.now });
    return c.scopes;
  },
  async studio_mcp_record_payment(tx, a) {
    const c = await tx.row("studio_mcp_access_clients", "WHERE t.id=? AND t.grant_id=? AND t.revoked_at IS NULL FOR UPDATE", a.p_client, a.p_grant), amt = a.p_amount, ref = a.p_reference ?? "";
    if (!c?.scopes?.includes("invoices.payments.write")) no("Payment permission missing or revoked");
    if (!a.p_request || !a.p_invoice || !a.p_expected || a.p_currency === null || amt === null || amt <= 0 || amt > 1e8 || amt !== round(amt, 2) || !a.p_date || a.p_date > indiaToday() || len(ref) > 160 || a.p_preview === null || (a.p_receipt !== null && ref)) no("Invalid payment details");
    const print = { invoice: a.p_invoice, revision: a.p_expected, currency: a.p_currency, amount: amt, date: a.p_date, receipt: a.p_receipt, reference: ref };
    const prior = await lock(tx, "studio_mcp_payment_requests", a.p_request);
    if (prior) {
      if (prior.client_id !== a.p_client || JSON.stringify(canon(prior.payload)) !== JSON.stringify(canon(print))) no("Payment request id already used");
      return { ...prior.result, replayed: true };
    }
    const r = a.p_receipt === null ? null : await lock(tx, "studio_money_receipts", a.p_receipt); // receipt before invoice, like every other match
    if (a.p_receipt !== null && (!r || r.archived_at !== null || r.category !== "client_receipt" || !["unallocated", "partly_allocated"].includes(r.status) || r.txn_date !== a.p_date || (r.fx_currency ?? "INR") !== "INR" || a.p_currency !== "INR" || round(r.amount_inr - r.allocated_inr, 6) < amt)) no("Receipt is not eligible for this payment");
    const i = await lock(tx, "studio_invoices", a.p_invoice);
    if (!i || i.number === null || i.kind !== "tax_invoice" || !["issued", "partly_paid"].includes(i.status) || i.updated_at !== a.p_expected || i.currency !== a.p_currency) return no("Invoice changed, is closed, or does not accept this currency");
    if (r && (r.client_id === null || r.client_id !== i.client_id)) no("Receipt must belong to the invoiced client");
    const applied = await tx.num("SELECT IFNULL(SUM(amount_invoice_ccy),0) FROM studio_receipt_allocations WHERE invoice_id=? AND archived_at IS NULL", i.id), room = round(invoiceDue(i) - applied, 6);
    if (amt > room) no("Payment exceeds the remaining invoice balance");
    if (await tx.has(`SELECT 1 FROM studio_receipt_allocations a LEFT JOIN studio_invoice_payments p ON p.id=a.legacy_payment_id LEFT JOIN studio_money_receipts b ON b.id=a.receipt_id WHERE a.invoice_id=? AND a.archived_at IS NULL AND (a.receipt_id=?
      OR (a.amount_invoice_ccy=? AND COALESCE(p.paid_on,b.txn_date,DATE(a.matched_at))=?) OR (?<>'' AND COALESCE(p.reference,b.bank_ref)=?))`, i.id, a.p_receipt, amt, a.p_date, ref, ref)) no("Possible duplicate payment; reconcile in Studio OS");
    let out: Row = { invoice_id: i.id, number: i.number, currency: i.currency, amount: amt, paid_on: a.p_date, receipt_id: a.p_receipt, balance_after: round(room - amt, 6) };
    if (a.p_preview) return { ...out, preview: true, recorded: false };
    if (!r) await tx.insert("studio_invoice_payments", { id: a.p_request, invoice_id: i.id, amount: amt, currency: i.currency, amount_in_base: round(amt * (i.fx_rate || 1), 2), paid_on: a.p_date, method: "bank", reference: blank(ref), note: "Recorded via owner-authorized Studio OS MCP (not bank-matched)" });
    else await tx.insert("studio_receipt_allocations", { receipt_id: r.id, invoice_id: i.id, amount_inr: amt, amount_invoice_ccy: amt, method: "manual", matched_by: "studio_mcp", note: "Existing receipt applied via Studio OS MCP" });
    const n = (await tx.get("studio_invoices", i.id))!;
    out = { ...out, recorded: true, bank_matched: Boolean(r), status: n.status, amount_paid: n.amount_paid, outstanding: n.amount_payable };
    await moneyLog(tx, "studio_mcp", "invoice", i.id, "Recorded invoice payment via scoped MCP", { mcp_client_id: a.p_client, request_id: a.p_request, amount: amt, currency: i.currency, paid_on: a.p_date, receipt_id: a.p_receipt });
    await tx.insert("studio_mcp_payment_requests", { id: a.p_request, client_id: a.p_client, payload: print, result: out });
    return out;
  },
  async studio_mcp_set_invoice_memo(tx, a) {
    const i = await lock(tx, "studio_invoices", a.p_id);
    if (!i || i.updated_at !== a.p_revision || ["draft", "cancelled"].includes(i.status) || i.number === null) no("invoice_revision_changed");
    return upsert(tx, "studio_mcp_invoice_memos", ["invoice_id"], { invoice_id: a.p_id, notes: a.p_notes, updated_at: tx.now }, () => ({ notes: a.p_notes, updated_at: tx.now }));
  },
  async studio_move_portal_directory(tx, a) {
    const c = await lock(tx, "studio_client_contacts", a.p_contact_id), to = a.p_destination_client_id;
    if (!c || c.archived_at !== null || (!c.is_portal_user && c.directory_client_id === null)) return no("That portal contact is not active.", "P0002");
    const now = c.directory_client_id ?? c.client_id;
    if (a.p_expected_directory_client_id !== now) no("The portal placement changed. Refresh Clients before moving it.", "40001");
    if (to === null || to === now) no("Choose a different client.", "22023");
    const open = await tx.ask("SELECT id FROM studio_clients WHERE id IN (?,?) AND archived_at IS NULL AND (id<>? OR directory_archived_at IS NULL) ORDER BY id FOR UPDATE", c.client_id, to, to);
    if (open.length !== (c.client_id === to ? 1 : 2)) no("The original or destination client is unavailable.", "P0002");
    const mail = btrim(c.email).toLowerCase();
    if ((await tx.rows("studio_client_contacts", "WHERE t.id<>? AND t.archived_at IS NULL AND IFNULL(t.directory_client_id,t.client_id)=?", c.id, to)).some((o) => (o.auth_user_id !== null && o.auth_user_id === c.auth_user_id) || (mail && btrim(o.email).toLowerCase() === mail)))
      no("That person already has a contact in the destination. Resolve the duplicate first.", "23505");
    await tx.change("studio_client_contacts", c, { directory_client_id: to === c.client_id ? null : to, updated_at: tx.now });
    await tx.insert("studio_activity_log", { actor: "member", actor_name: left(a.p_actor, 255), entity_type: "client", entity_id: to, action: "moved a portal login in the client directory", diff: { contact_id: c.id, prior_directory_client_id: now, directory_client_id: to, portal_scope_client_id: c.client_id } });
    return { directory_client_id: to, portal_scope_client_id: c.client_id };
  },
  async studio_os_can_access_project(tx, a) { const r = canProject(tx.who, "p.id"); return tx.who.isOwner || tx.has(`SELECT 1 FROM studio_projects p WHERE p.id=? AND ${r.sql}`, a.p_project_id, ...r.params); },
  async studio_os_can_access_client(tx, a) { const r = canProject(tx.who, "p.id"); return tx.who.isOwner || tx.has(`SELECT 1 FROM studio_projects p WHERE p.client_id=? AND p.archived_at IS NULL AND ${r.sql}`, a.p_client_id, ...r.params); },
  async studio_os_is_owner(tx) { return tx.who.isOwner; },
  async studio_os_member_id(tx) { return tx.who.memberId; },
  async studio_owner_member(tx) { return ownerMember(tx); },
  async is_bhakty_admin(tx) { return tx.who.siteAdmin; },
  async studio_os_whoami(tx) {
    if (!tx.who.uid) return { ok: false };
    const m = await tx.get("studio_members", tx.who.memberId);
    if (m && m.user_id === null) await tx.change("studio_members", m, { user_id: tx.who.uid, updated_at: tx.now });
    if (!m && !tx.who.isOwner) return { ok: false };
    return { ok: true, member_id: m?.id ?? null, name: m?.name ?? "Owner", role: tx.who.isOwner ? "owner" : m!.role, is_owner: tx.who.isOwner };
  },
  async studio_project_fees(tx) { return tx.who.isOwner ? (await tx.rows("studio_projects", "WHERE t.archived_at IS NULL")).map((p) => ({ project_id: p.id, fee_amount: p.fee_amount })) : []; },
  async studio_publish_asset_version(tx, a) {
    const s = await lock(tx, "studio_assets", a.p_asset);
    if (!s || s.archived_at !== null || !(await mayTouch(tx, "studio_assets", "select", s.id)) || !(await mayTouch(tx, "studio_assets", "update", s.id))) return no("Asset unavailable");
    const n = (await tx.num("SELECT IFNULL(MAX(version),0) FROM studio_asset_versions WHERE asset_id=?", s.id)) + 1;
    const v = await tx.insert("studio_asset_versions", { asset_id: s.id, version: n, url: a.p_url, label: blank(a.p_label) ?? `v${n}` });
    if (!(await mayTouch(tx, "studio_asset_versions", "insert", v.id))) no('new row violates row-level security policy for table "studio_asset_versions"', "42501");
    await tx.change("studio_assets", s, { current_version_id: v.id });
    return n;
  },
  async studio_restore_prompt_version(tx, a) {
    const p = await tx.get("studio_prompts", a.p_prompt);
    if (!p) return no("Prompt not found");
    if (!tx.who.isOwner && !(tx.who.memberId && (await studio.studio_os_can_access_project(tx, { p_project_id: p.project_id })))) no("Not allowed");
    const v = await tx.row("studio_prompt_versions", "WHERE t.prompt_id=? AND t.version=? LIMIT 1", a.p_prompt, a.p_version);
    if (!v) return no(`Version ${a.p_version ?? "<NULL>"} not found`);
    const latest = await tx.num("SELECT MAX(version) FROM studio_prompt_versions WHERE prompt_id=?", a.p_prompt), from = p.current_version ?? latest;
    tx.flags.add("restoring");
    try { await tx.update("studio_prompts", "t.id=?", [p.id], (r) => ({ prompt: v.prompt, negative: v.negative, title: v.title ?? r.title, current_version: a.p_version === latest ? null : a.p_version, updated_at: tx.now })); } finally { tx.flags.delete("restoring"); }
    await tx.insert("studio_activity_log", { actor: "member", actor_name: null, entity_type: "prompt", entity_id: p.id, action: `restored prompt version v${a.p_version}`, diff: { from, to: a.p_version, latest } });
    return { current: a.p_version, latest, from };
  },
  async studio_set_client_directory_archive(tx, a) {
    const c = await lock(tx, "studio_clients", a.p_client_id), hide = a.p_hidden;
    if (!c || c.archived_at !== null) return no("Client record is unavailable.", "P0002");
    if (hide === null) no("Choose whether to hide the client.", "22023");
    if (hide === (c.directory_archived_at !== null)) return { hidden: hide };
    if (hide && (/^internal/i.test(c.name) || !(await tx.has("SELECT 1 FROM studio_client_contacts WHERE archived_at IS NULL AND client_id=? AND directory_client_id IS NOT NULL AND is_portal_user=1", c.id))
      || (await tx.has("SELECT 1 FROM studio_client_contacts WHERE archived_at IS NULL AND IFNULL(directory_client_id,client_id)=?", c.id)))) no("Only a historical portal client with no contacts listed here can be hidden.", "23514");
    await tx.change("studio_clients", c, { directory_archived_at: hide ? tx.now : null });
    await tx.insert("studio_activity_log", { actor: "member", actor_name: left(a.p_actor, 255), entity_type: "client", entity_id: c.id, action: hide ? "hid historical portal client from active directory" : "restored client to active directory" });
    return { hidden: hide };
  },
  async studio_share_handoff(tx, a) {
    if (!tx.who.isOwner) no("Owner required");
    if (a.p_approver !== null && !(await tx.has("SELECT 1 FROM studio_client_contacts c JOIN studio_projects p ON p.client_id=c.client_id WHERE p.id=? AND c.id=? AND c.is_portal_user=1 AND c.archived_at IS NULL AND c.portal_role IN ('admin','approver')", a.p_project, a.p_approver))) no("Choose a project approver");
    if (a.p_items !== null && !Array.isArray(a.p_items)) no("cannot get array length of a non-array", "22023");
    if (a.p_items?.length > 80 || JSON.stringify(a.p_items ?? "").length > 60000) no("Pack is too large");
    for (const x of a.p_items ?? []) {
      const file = txt(x, "file"), version = txt(x, "assetVersion");
      if (file === null && version === null) no("Select a shared version for each item");
      if (file !== null && !(await tx.has(`SELECT 1 FROM studio_deliverables WHERE id=? AND project_id=? AND shared_with_client=1 AND archived_at IS NULL ${a.p_kind === "delivery" ? "AND is_final=1" : ""}`, file, a.p_project))) no("File is unavailable or not final");
      if (version !== null && !(await tx.has("SELECT 1 FROM studio_asset_versions v JOIN studio_assets s ON s.id=v.asset_id WHERE v.id=? AND s.project_id=? AND s.portal_visible=1 AND s.status<>'draft' AND s.archived_at IS NULL AND v.archived_at IS NULL", version, a.p_project))) no("Reference is not shared");
    }
    await tx.insert("studio_handoffs", { project_id: a.p_project, kind: a.p_kind, title: a.p_title === null ? null : btrim(a.p_title), approver: a.p_approver, items: a.p_items });
  },
  async website_apply_setting_diff(tx, a) {
    const list = a.p_changes, bad = () => no("Invalid website setting diff", "22023"), text = (v: any) => v === null || typeof v === "string", big = (v: any) => v !== null && Buffer.byteLength(v) > 65536;
    if (!Array.isArray(list) || !list.length || list.length > 400 || Buffer.byteLength(JSON.stringify(list)) > 550000) return bad();
    for (const x of list) if (!x || typeof x !== "object" || Array.isArray(x) || !("before" in x && "value" in x) || typeof x.key !== "string" || !/^(hp_[a-z0-9_]{1,120}|contact_email|footer_logo_url|navbar_logo_url|whatsapp_number)$/.test(x.key) || !text(x.before) || !text(x.value) || big(x.before) || big(x.value) || x.before === x.value) bad();
    if (new Set(list.map((x: Row) => x.key)).size !== list.length) bad();
    const live = new Map((await tx.rows("site_settings", "ORDER BY t.`key` FOR UPDATE")).map((r) => [r.key, r]));
    const stale = list.filter((x: Row) => differs(live.get(x.key)?.value, x.before)).map((x: Row) => x.key).sort();
    if (stale.length) return { status: "conflict", conflicts: stale };
    for (const x of list) {
      const old = live.get(x.key);
      if (x.value === null) { if (old) await tx.remove("site_settings", [old]); }
      else if (old) await tx.change("site_settings", old, { value: x.value, updated_at: tx.now });
      else await tx.insert("site_settings", { key: x.key, value: x.value, updated_at: tx.now });
    }
    return { status: "applied" };
  },
};

const earlier = (a: string, b: string) => (Date.parse(a) <= Date.parse(b) ? a : b);
export const numberTaken = (tx: Tx, n: string) => tx.has("SELECT 1 FROM studio_invoices WHERE LOWER(TRIM(number))=LOWER(?)", n);

/** Gives a draft its number. Asking twice changes nothing. */
async function issue(tx: Tx, id: any): Promise<Row> {
  if (!tx.who.isOwner) no("not_permitted");
  const i = await lock(tx, "studio_invoices", id);
  if (!i) return no("invoice_not_found");
  if (i.number !== null) return i;
  const s = (await lock(tx, "studio_invoice_settings", 1)) ?? { data: {}, next_number: 1, numbering_fy: null }, y = Number(i.issue_date.slice(0, 4)) - (Number(i.issue_date.slice(5, 7)) >= 4 ? 0 : 1), fy = `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  let seq: number = txt(s.data, "numberingResetsFY") === "true" && s.numbering_fy !== fy ? 1 : s.next_number, num: string;
  for (;; seq++) {
    num = (txt(s.data, "invoicePrefix") ?? "INV-") + (txt(s.data, "invoiceSuffixBeforeNumber") ?? "").replaceAll("{FY}", fy) + String(seq).padStart(Number(txt(s.data, "invoicePadding") ?? 5), "0") + (txt(s.data, "invoiceSuffix") ?? "").replaceAll("{FY}", fy);
    if (i.kind === "credit_note") num = `CN-${num}`;
    if (!(await numberTaken(tx, num))) break;
  }
  await tx.update("studio_invoice_settings", "t.id=1", [], { next_number: seq + 1, numbering_fy: fy, updated_at: tx.now });
  return tx.change("studio_invoices", i, { number: num, sequence: seq, financial_year: fy, status: i.status === "draft" ? "issued" : i.status, public_token: i.public_token ?? randomBytes(18).toString("hex"), doc: i.doc && typeof i.doc === "object" && !Array.isArray(i.doc) ? { ...i.doc, number: num } : i.doc, updated_at: tx.now });
}
