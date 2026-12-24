/**
 * The studio's automatic rules: what happens by itself when a row is added, changed or removed.
 * Per table they run in the order of their old names, because one can build on another.
 */
import { createHash } from "node:crypto";
import { differs, Refused, round, type Change, type Hooks, type Row, type Tx } from "./store.js";
import { blank, dayText, glue, left, money, plain2, revisionTitle, rupees, txt, btrim } from "./words.js";

type Rule = (c: Change) => Promise<void> | void;

/* ---------- shared pieces ---------- */
export const invoiceDue = (i: Row): number => Math.max(0, round((i.total ?? 0) - Number(i.tds_withheld ?? blank(txt(i.doc, "tdsAmount")) ?? 0), 6));
/** The amount due with as many decimals as the invoice was written with. */
const dueText = (i: Row, due: number) => { const n = (v: any) => String(v ?? "").split(".")[1]?.length ?? 0; return due.toFixed(i.tds_withheld !== null ? 2 : Math.max(n(i.total), n(blank(txt(i.doc, "tdsAmount"))))); };
export const isDemo = async (tx: Tx, client: any) => client != null && (await tx.has("SELECT 1 FROM studio_clients WHERE id=? AND is_demo=1", client));
export const ownerMember = async (tx: Tx): Promise<string | null> => (await tx.one("SELECT id FROM studio_members WHERE role='owner' AND is_active=1 AND archived_at IS NULL ORDER BY created_at LIMIT 1"))?.id ?? null;
export const textHash = (prompt: any, negative: any) => createHash("md5").update(`${prompt ?? ""}\x1f${negative ?? ""}`).digest("hex");

export async function moneyLog(tx: Tx, actor: any, entity: string, id: any, action: string | null, diff: Row = {}) {
  const kind = ({ claude_connector: "ai", system_auto_match: "system", system: "system" } as Row)[actor] ?? "member";
  const name = ({ claude_connector: "Claude", system_auto_match: "Auto-match", system: "Studio OS" } as Row)[actor] ?? "Shyam";
  await tx.insert("studio_activity_log", { actor: kind, actor_name: name, entity_type: entity, entity_id: id, action, diff: { ...diff, source: actor ?? "manual" } });
}
export async function moneyNotify(tx: Tx, kind: string, title: any, body: any, url?: string | null) {
  const owner = await ownerMember(tx);
  if (owner) await tx.insert("studio_notifications", { member_id: owner, kind, title, body, url: url ?? "/studio-os/money" });
}
export async function recomputeReceipt(tx: Tx, id: any) {
  const amt = await tx.num("SELECT COALESCE(SUM(amount_inr),0) FROM studio_receipt_allocations WHERE receipt_id=? AND archived_at IS NULL", id);
  await tx.update("studio_money_receipts", "t.id=?", [id], (r) => ({ allocated_inr: amt, status: amt <= 0 ? (["no_invoice_expected", "ignored"].includes(r.status) ? r.status : "unallocated") : amt >= round(r.amount_inr - 0.01, 6) ? "allocated" : "partly_allocated" }));
}
export async function notifyClient(tx: Tx, project: any, kind: string, title: any, body: any, major: boolean, gate: any = null, ref: any = null) {
  const p = await tx.one("SELECT client_id, portal_visible FROM studio_projects WHERE id=? AND archived_at IS NULL", project);
  if (!p?.client_id || !Number(p.portal_visible)) return;
  if (!(await tx.has("SELECT 1 FROM studio_client_contacts WHERE client_id=? AND is_portal_user=1 AND archived_at IS NULL", p.client_id))) return;
  await tx.insert("studio_portal_notifications", { client_id: p.client_id, project_id: project, kind, title: left(title, 200), body: left(body, 600), major, email_status: major ? "pending" : "none", gate_id: gate, ref_id: ref });
}
export async function syncPaidGate(tx: Tx, project: any) {
  if (!project) return;
  const s = await tx.ask(`SELECT inv.status FROM studio_invoices inv WHERE inv.number IS NOT NULL AND inv.status<>'cancelled' AND (inv.project_id=? OR EXISTS (SELECT 1 FROM studio_invoice_projects l WHERE l.invoice_id=inv.id AND l.project_id=?))
    UNION ALL SELECT pay.status FROM studio_payments pay WHERE pay.project_id=? AND pay.archived_at IS NULL AND pay.status NOT IN ('draft','cancelled') AND NOT EXISTS (SELECT 1 FROM studio_invoices x WHERE x.payment_id=pay.id)`, project, project, project);
  if (!s.length) return; // no invoices yet: leave "Paid" as set by hand
  const paid = s.filter((x) => x.status === "paid").length, target = paid === s.length ? "approved" : paid || s.some((x) => x.status === "partly_paid") ? "in_work" : "not_started";
  await tx.update("studio_gates", "t.project_id=? AND t.code='G10' AND t.status<>? AND t.status<>'skipped'", [project, target], (g) => ({
    status: target, approved_at: target === "approved" ? g.approved_at ?? tx.now : null, started_at: target !== "not_started" ? g.started_at ?? tx.now : g.started_at }));
}
/** Tells open chat windows of one client to look again: once per change, never more. */
export function chatRefresh(tx: Tx, client: any) {
  if (!client || tx.flags.has(`chat:${client}`)) return;
  tx.flags.add(`chat:${client}`);
  tx.sends.push({ topic: `portal-chat:${client}`, event: "refresh", payload: {} });
}

/* ---------- rules ---------- */
const touch: Rule = (c) => { c.next.updated_at = c.tx.now; };
const changed = (c: Change, n: string) => differs(c.next[n], c.prev[n]);

const guardProject: Rule = (c) => {
  if (!c.direct || c.tx.who.role !== "authenticated" || c.tx.who.isOwner) return;
  if (c.action === "insert") throw new Refused("only the owner can create projects");
  if (["fee_amount", "is_confidential", "client_id", "portal_visible", "is_public_showcase"].some((n) => changed(c, n))) throw new Refused("not allowed to change this field");
};
const guardDirectory: Rule = async (c) => {
  if (c.action === "update" && (c.next.archived_at === null || c.prev.archived_at !== null)) return;
  if (await c.tx.has("SELECT 1 FROM studio_client_contacts WHERE archived_at IS NULL AND directory_client_id IS NOT NULL AND (client_id=? OR directory_client_id=?)", c.prev.id, c.prev.id))
    throw new Refused("This client is linked to moved portal contacts. Restore their placement before deleting or disabling this client.", "23514");
};
const AI = ["claude", "chatgpt", "gemini", "mcp"];
const versioning: Rule = async ({ tx, next, prev }) => {
  if (tx.flags.has("restoring") || (!differs(next.prompt, prev.prompt) && !differs(next.negative, prev.negative))) return;
  let v = await tx.num("SELECT COALESCE(MAX(version),0) FROM studio_prompt_versions WHERE prompt_id=?", next.id);
  if (v === 0) {
    await tx.insert("studio_prompt_versions", { prompt_id: prev.id, project_id: prev.project_id, version: 1, title: prev.title, prompt: prev.prompt, negative: prev.negative, settings: prev.settings ?? {}, source: AI.includes(prev.source) ? prev.source : "original", note: "Original", created_at: prev.created_at });
    v = 1;
  }
  const revised = differs(next.revised_at, prev.revised_at), src = revised ? next.revised_by ?? "studio" : "studio";
  let note = revised ? next.revision_note : "Edited in Studio OS";
  if (prev.current_version !== null && prev.current_version < v) note = `${note ?? "Edited"} (from v${prev.current_version})`; // edited after a restore: say which version it grew from
  await tx.insert("studio_prompt_versions", { prompt_id: next.id, project_id: next.project_id, version: v + 1, title: next.title, prompt: next.prompt, negative: next.negative, settings: next.settings ?? {}, source: src, note, feedback: AI.includes(src) ? txt(next.revision_request, "feedback") : null });
  Object.assign(next, { revision: v, current_version: null, revised_at: tx.now, revised_by: src, revision_note: note });
  if (AI.includes(src) && txt(next.revision_request, "status") === "open") next.revision_request = { ...next.revision_request, status: "done", done_at: tx.now, revision: v };
};
const invoiceGuard: Rule = async ({ tx, action, next, prev }) => {
  if (next.status === "cancelled") {
    if (action === "update" && prev.status !== "cancelled" && (await tx.has("SELECT 1 FROM studio_receipt_allocations WHERE invoice_id=? AND archived_at IS NULL AND method<>'legacy_migrated'", next.id)))
      throw new Refused(`Unmatch the bank receipts on ${next.number ?? "this invoice"} before cancelling it`);
    return;
  }
  if (next.status === "draft") return;
  const paid = action === "update" ? await tx.num("SELECT COALESCE(SUM(amount_invoice_ccy),0) FROM studio_receipt_allocations WHERE invoice_id=? AND archived_at IS NULL", next.id) : 0, due = invoiceDue(next);
  next.amount_paid = round(paid, 2);
  next.amount_payable = Math.max(0, round(round(due - paid, 6), 2));
  next.status = paid > 0 && paid >= round(due - 0.5, 6) ? "paid" : paid > 0 ? "partly_paid" : "issued";
  next.doc = { ...(next.doc ?? {}), amountPaid: next.amount_paid };
};
const invoiceAfter: Rule = async ({ tx, action, next, prev }) => {
  const insert = action === "insert", moved = differs(next.status, prev.status);
  if (next.payment_id !== null && !["draft", "cancelled"].includes(next.status) && (insert || differs(next.amount_paid, prev.amount_paid) || moved))
    await tx.update("studio_payments", "t.id=? AND t.archived_at IS NULL", [next.payment_id], (p) => ({ received_amount: next.amount_paid, status: ["paid", "partly_paid"].includes(next.status) ? next.status : p.status === "overdue" ? "overdue" : "sent", received_at: next.status === "paid" ? p.received_at ?? tx.now : null }));
  if (insert || !moved || ["draft", "cancelled"].includes(prev.status) || next.status === "cancelled") return;
  await moneyLog(tx, "system", "invoice", next.id, `${next.number ?? "invoice"} is now ${next.status.replace(/_/g, " ")}`, { amount_paid: next.amount_paid, currency: next.currency, from: prev.status });
  if (next.status === "paid" && !(await isDemo(tx, next.client_id))) await moneyNotify(tx, "money_invoice_paid", `${next.number ?? "Invoice"} is fully paid`, `${next.currency} ${money(next.amount_paid)} received.`, "/studio-os/money");
};
const paidGate: Rule = async ({ tx, table, next, prev }) => {
  await syncPaidGate(tx, next.project_id ?? prev.project_id);
  if (table === "studio_invoices") for (const r of await tx.ask("SELECT project_id FROM studio_invoice_projects WHERE invoice_id=?", next.id ?? prev.id)) await syncPaidGate(tx, r.project_id);
};
const paymentAdded: Rule = async ({ tx, next }) => {
  if (next.amount <= 0) return;
  const inv = await tx.get("studio_invoices", next.invoice_id);
  if (["draft", "cancelled"].includes(inv?.status)) return;
  await tx.insert("studio_receipt_allocations", { invoice_id: next.invoice_id, amount_invoice_ccy: next.amount, amount_inr: next.amount_in_base || round(next.amount * (inv?.fx_rate ?? 1), 2), method: "legacy_migrated", legacy_payment_id: next.id,
    note: [next.method, next.reference, next.note].filter(Boolean).join(" · ") || null, matched_by: tx.who.uid ? "manual" : "system", matched_at: next.paid_on });
};
const paymentRemoved: Rule = async ({ tx, prev }) => { await tx.update("studio_receipt_allocations", "t.legacy_payment_id=? AND t.archived_at IS NULL", [prev.id], { archived_at: tx.now, archived_by: tx.who.uid ? "manual" : "system", archive_reason: "payment entry removed on the invoice" }); };
const allocGuard: Rule = async ({ tx, next }) => {
  if (next.archived_at !== null) return;
  const inv = await tx.get("studio_invoices", next.invoice_id);
  if (!inv) throw new Refused("Invoice not found");
  if (["draft", "cancelled"].includes(inv.status)) throw new Refused(`Invoice ${inv.number ?? "(draft)"} is ${inv.status}, so it cannot take payments`);
  let used = await tx.one("SELECT SUM(amount_invoice_ccy) n FROM studio_receipt_allocations WHERE invoice_id=? AND archived_at IS NULL AND id<>?", next.invoice_id, next.id);
  const due = invoiceDue(inv);
  if (round(Number(used!.n ?? 0) + next.amount_invoice_ccy, 6) > round(due + 0.5, 6) && !next.allow_over) throw new Refused(`That would over-pay ${inv.number}: ${used!.n === null ? 0 : plain2(used!.n)} ${inv.currency} already applied of ${dueText(inv, due)} ${inv.currency} due`);
  if (next.receipt_id === null) return;
  const rec = await tx.get("studio_money_receipts", next.receipt_id);
  if (!rec || rec.archived_at !== null) throw new Refused("Receipt not found");
  used = await tx.one("SELECT SUM(amount_inr) n FROM studio_receipt_allocations WHERE receipt_id=? AND archived_at IS NULL AND id<>?", next.receipt_id, next.id);
  if (round(Number(used!.n ?? 0) + next.amount_inr, 6) > round(rec.amount_inr + 0.01, 6) && !next.allow_over) throw new Refused(`That would use more than the receipt: ₹${used!.n === null ? 0 : plain2(used!.n)} already applied of ₹${plain2(rec.amount_inr)}`);
};
const allocAfter: Rule = async ({ tx, action, next, prev }) => {
  const gone = action === "delete";
  if (!gone) {
    if (next.receipt_id !== null) await recomputeReceipt(tx, next.receipt_id);
    await tx.update("studio_invoices", "t.id=?", [next.invoice_id], { updated_at: tx.now });
  }
  if (action !== "insert") {
    if (prev.receipt_id !== null && (gone || differs(prev.receipt_id, next.receipt_id))) await recomputeReceipt(tx, prev.receipt_id);
    if (gone || prev.invoice_id !== next.invoice_id) await tx.update("studio_invoices", "t.id=?", [prev.invoice_id], { updated_at: tx.now });
  }
  if (gone) return;
  const inv: Row = (await tx.get("studio_invoices", next.invoice_id)) ?? {}, legacy = next.method === "legacy_migrated";
  const label = glue(inv.number ?? "invoice", " · ", inv.currency, " ", money(next.amount_invoice_ccy));
  if (action === "insert" && next.archived_at === null) {
    await moneyLog(tx, next.matched_by, "allocation", next.id, glue(legacy ? "recorded payment on " : "matched receipt to ", label), { receipt_id: next.receipt_id, invoice_id: next.invoice_id, invoice: inv.number ?? null, amount_invoice_ccy: next.amount_invoice_ccy, amount_inr: next.amount_inr, method: next.method, confidence: next.confidence, allow_over: next.allow_over });
    if (next.method === "auto_exact" && !(await isDemo(tx, inv.client_id))) {
      const rec: Row = (await tx.get("studio_money_receipts", next.receipt_id)) ?? {};
      await moneyNotify(tx, "money_auto_match", `Payment auto-matched to ${inv.number ?? "invoice"}`, glue(rec.payer_label ?? "Bank receipt", " · ₹", rupees(next.amount_inr), " on ", dayText(rec.txn_date)), "/studio-os/money");
    }
  } else if (action === "update" && prev.archived_at === null && next.archived_at !== null)
    await moneyLog(tx, next.archived_by ?? "manual", "allocation", next.id, glue(legacy ? "retired recorded payment on " : "unmatched receipt from ", label), { receipt_id: next.receipt_id, invoice_id: next.invoice_id, reason: next.archive_reason });
};
const receiptAudit: Rule = async ({ tx, action, next, prev }) => {
  if (action === "insert") return moneyLog(tx, next.last_actor, "receipt", next.id, glue("logged receipt ₹", rupees(next.amount_inr), " from ", next.payer_label ?? "unknown payer", " (", dayText(next.txn_date), ")"),
    { bank_ref: next.bank_ref, fx_currency: next.fx_currency, fx_amount: next.fx_amount, client_id: next.client_id, batch: next.source_batch_id });
  const d = (n: string) => differs(next[n], prev[n]), was: Row = {}, quiet = ["no_invoice_expected", "ignored"];
  for (const n of ["client_id", "project_id", "category"]) if (d(n)) was[n] = [prev[n], next[n]];
  if (d("notes")) was.notes = true;
  if (d("archived_at")) was.archived = next.archived_at !== null;
  if (d("status") && (quiet.includes(next.status) || quiet.includes(prev.status)) && next.allocated_inr === prev.allocated_inr) was.status = [prev.status, next.status];
  if (Object.keys(was).length) await moneyLog(tx, next.last_actor, "receipt", next.id, "updated receipt", was);
  if (["bank_ref", "narration", "amount_inr", "txn_date", "fx_amount", "fx_rate"].some(d)) await moneyLog(tx, next.last_actor, "receipt", next.id, "updated bank details", { bank_ref: next.bank_ref, amount_inr: next.amount_inr, txn_date: next.txn_date });
};
const decision = (a: any) => (String(a ?? "").startsWith("approved ") ? "approved" : String(a ?? "").startsWith("requested changes ") ? "changes_requested" : null);
const activityToApproval: Rule = async ({ tx, next }) => {
  const kind = decision(next.action);
  if (next.actor !== "client" || next.entity_type !== "gate" || !kind) return;
  const g = await tx.get("studio_gates", next.entity_id);
  if (!g) return;
  const p = await tx.get("studio_projects", g.project_id);
  await tx.insert("studio_approvals", { project_id: g.project_id, client_id: p?.client_id ?? null, entity_type: "gate", entity_id: g.id, entity_name: g.name, decision: kind, comment: txt(next.diff, "comment"), contact_id: tx.who.contactId, contact_name: next.actor_name });
};
const approvalNote: Rule = async ({ tx, next }) => {
  const note = txt(next.diff, "comment");
  if (next.actor !== "client" || next.entity_type !== "gate" || decision(next.action) !== "approved" || !btrim(note)) return;
  const g = await tx.one("SELECT g.project_id, p.client_id FROM studio_gates g JOIN studio_projects p ON p.id=g.project_id WHERE g.id=?", next.entity_id);
  if (g?.client_id) await tx.insert("studio_portal_messages", { client_id: g.client_id, project_id: g.project_id, gate_id: next.entity_id, body: `✅ Approved — ${note}`, from_studio: false, author_name: next.actor_name, via: "portal" });
};
const assetReady: Rule = async ({ tx, action, next, prev }) => {
  if (next.portal_visible && next.status === "in_review" && (action === "insert" || prev.status !== "in_review" || differs(prev.current_version_id, next.current_version_id)))
    await notifyClient(tx, next.project_id, "review_ready", glue(next.name, " is ready for your review"), next.description ?? "", !next.share_quiet, next.gate_id, next.id);
};
const assetComment: Rule = async ({ tx, next }) => {
  if (next.from_client) return;
  const a = await tx.get("studio_assets", next.asset_id);
  if (a?.portal_visible && a.status !== "draft") await notifyClient(tx, next.project_id, "asset_comment", `The studio replied on ${a.name}`, left(next.body, 400), false, a.gate_id, a.id);
};
const changeProposal: Rule = async ({ tx, next, prev }) => { if (next.status === "proposed" && prev.status !== "proposed") await notifyClient(tx, next.project_id, "message", glue("Proposal ready: ", next.title), next.proposal_note ?? "Please review the cost and timeline for your requested change.", true); };
const deliverable: Rule = async ({ tx, action, next, prev }) => {
  if (!next.shared_with_client || next.archived_at !== null || !(action === "insert" || !prev.shared_with_client || (next.is_final && !prev.is_final))) return;
  await notifyClient(tx, next.project_id, next.is_final ? "final_delivery" : "new_version", next.is_final ? glue("Final files are ready: ", next.title) : glue("New version shared: ", next.title, next.version === null ? "" : ` ${next.version}`), "Open the project in your portal to view it.", true, next.gate_id, next.id);
};
const gateMoved: Rule = async ({ tx, next, prev }) => {
  if (next.status === prev.status || !next.portal_visible) return;
  if (next.status === "waiting_on_client") await notifyClient(tx, next.project_id, "review_ready", glue(next.name, " is ready for your review"), "Open the project to approve or request changes.", true, next.id);
  else if (next.status === "in_work" && prev.status === "not_started") await notifyClient(tx, next.project_id, "stage_started", glue(next.name, " has started"), null, false, next.id);
  else if (next.status === "approved" && prev.status !== "waiting_on_client") await notifyClient(tx, next.project_id, "stage_done", glue(next.name, " is complete"), null, false, next.id);
};
const messageSent: Rule = async ({ tx, next }) => {
  if (!next.from_studio) return;
  const g = await tx.get("studio_gates", next.gate_id);
  await tx.insert("studio_portal_notifications", { client_id: next.client_id, project_id: next.project_id, kind: "message", title: g?.name != null ? `Note from the studio on ${g.name}` : "New message from the studio", body: left(next.body, 400), major: true, email_status: "none", gate_id: next.gate_id, ref_id: next.id });
};
const projectMoved: Rule = async ({ tx, next, prev }) => {
  const say = ({ active: " is in production", on_hold: " is paused", delivered: " has been delivered" } as Row)[next.status];
  if (next.status !== prev.status && say) await notifyClient(tx, next.id, "project_status", glue(next.title, say), null, false);
  else if (next.closed_at !== null && prev.closed_at === null) await notifyClient(tx, next.id, "project_closed", glue(next.title, " is complete"), "Thank you! Final files stay available in your portal.", false);
};
const reviewReply: Rule = async ({ tx, next }) => {
  if (!next.from_studio) return;
  const d = await tx.get("studio_deliverables", next.deliverable_id);
  await notifyClient(tx, next.project_id, "comment_reply", `The studio replied on ${d?.title ?? "your review"}`, left(next.body, 300), false, null, next.deliverable_id);
};
const revisionMoved: Rule = async ({ tx, next, prev }) => {
  if (next.source !== "portal" || !String(next.source_ref ?? "").startsWith("portal:gate:") || next.status === prev.status) return;
  const title = revisionTitle(next.title);
  if (next.status === "done") await notifyClient(tx, next.project_id, "revision_addressed", "Your change was addressed", title, false, next.gate_id, next.id);
  else if (["in_progress", "revising"].includes(next.status) && ["todo", "backlog"].includes(prev.status)) await notifyClient(tx, next.project_id, "revision_started", "Working on your change", title, false, next.gate_id, next.id);
};
const chatMoved: Rule = ({ tx, action, next, prev }) => {
  if (action === "update" && !differs(next, prev)) return;
  chatRefresh(tx, action === "delete" ? prev.client_id : next.client_id);
  if (action === "update" && differs(next.client_id, prev.client_id)) chatRefresh(tx, prev.client_id);
};
const receiptSeen: Rule = async ({ tx, next }) => { chatRefresh(tx, (await tx.one("SELECT client_id FROM studio_portal_messages WHERE id=?", next.message_id))?.client_id); };

/* ---------- which rule belongs where ---------- */
type Entry = { on: string; of?: string[]; run: Rule };
const at = (on: string, run: Rule, ...of: string[]): Entry => ({ on, run, of: of.length ? of : undefined });
const BEFORE: Record<string, Entry[]> = {
  studio_clients: [at("delete", guardDirectory), at("update", guardDirectory, "archived_at"), at("update", touch)],
  studio_invoice_payments: [at("delete", paymentRemoved)],
  studio_invoices: [at("insert update", invoiceGuard)],
  studio_projects: [at("update", touch), at("insert update", guardProject)],
  studio_prompts: [at("update", versioning), at("update", touch)],
  studio_receipt_allocations: [at("insert update", allocGuard), at("update", touch)],
};
for (const t of `assets bank_accounts bank_checkpoints change_requests client_contacts client_payer_aliases deliverables email_threads expenses gates generation_blocks gmail_accounts holidays inbox_items
  mcp_servers members money_receipts payments settings shots tasks time_entries`.trim().split(/\s+/)) BEFORE[`studio_${t}`] = [at("update", touch)];
const AFTER: Record<string, Entry[]> = {
  portal_message_receipts: [at("insert", receiptSeen)],
  studio_activity_log: [at("insert", activityToApproval), at("insert", approvalNote)],
  studio_asset_comments: [at("insert", assetComment)],
  studio_assets: [at("insert update", assetReady)],
  studio_change_requests: [at("update", changeProposal)],
  studio_deliverables: [at("insert", deliverable), at("update", deliverable, "shared_with_client", "is_final")],
  studio_gates: [at("update", gateMoved, "status")],
  studio_invoice_payments: [at("insert", paymentAdded)],
  studio_invoice_projects: [at("insert delete", paidGate)],
  studio_invoices: [at("insert delete", paidGate), at("update", paidGate, "status", "project_id", "number"), at("insert update", invoiceAfter)],
  studio_money_receipts: [at("insert update", receiptAudit)],
  studio_payments: [at("insert delete", paidGate), at("update", paidGate, "status", "archived_at")],
  studio_portal_messages: [at("insert", messageSent), at("insert update delete", chatMoved)],
  studio_projects: [at("update", projectMoved, "status", "closed_at")],
  studio_receipt_allocations: [at("insert update delete", allocAfter)],
  studio_review_comments: [at("insert", reviewReply)],
  studio_tasks: [at("update", revisionMoved, "status")],
};
const run = async (list: Entry[] | undefined, c: Change) => { for (const e of list || []) if (e.on.split(" ").includes(c.action) && (!e.of || c.action !== "update" || e.of.some((n) => c.named.has(n)))) await e.run(c); };
export const hooks: Hooks = { before: (c) => run(BEFORE[c.table], c), after: (c) => run(AFTER[c.table], c) };
