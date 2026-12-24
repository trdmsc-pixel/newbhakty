/** What a client can do in the portal. Same checks, texts and side effects as the old database functions. */
import { nextTaskKey, project, type Fn } from "./tools.js";
import { Refused, round, type Row, type Tx } from "../store.js";
import { ownerMember } from "../hooks.js";
import { viewSql } from "../views.js";
import { blank, btrim, glue, left, len, txt } from "../words.js";

const list = (tx: Tx) => tx.who.clientIds;
const mine = (tx: Tx, col: string): string => (list(tx).length ? `${col} IN (${list(tx).map(() => "?").join(",")})` : "0");
const no = (m: string, state?: string): never => { throw new Refused(m, state); };
const role = (tx: Tx) => tx.who.contactRole;
const contact = async (tx: Tx): Promise<Row | null> => tx.get("studio_client_contacts", tx.who.contactId);
const mayDecide = (tx: Tx) => { if (!["admin", "approver"].includes(role(tx))) no("not_permitted"); };
const mayTalk = (tx: Tx) => { if (["viewer", "finance"].includes(role(tx))) no("not_permitted"); };
const tellOwner = async (tx: Tx, kind: string, title: any, body: any, url: string) => { await tx.insert("studio_notifications", { member_id: await ownerMember(tx), kind, title, body, url }); };
const log = async (tx: Tx, who: any, entity: string, id: any, action: any, diff: Row) => { await tx.insert("studio_activity_log", { actor: "client", actor_name: who ?? "Client", entity_type: entity, entity_id: id, action, diff }); };
const inView = async (tx: Tx, view: string, id: any): Promise<Row | null> => { const v = viewSql(tx.who, view); return tx.one(`SELECT * FROM (${v.sql}) v WHERE v.id=? LIMIT 1`, ...v.params, id); };
const code = (c: any) => (c == null ? "" : `${c} — `);
const quietly = (n: number, s: any) => left(s, n);
const clock = (s: any) => { const t = Math.trunc(Number(s)); return `${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };

async function ownGate(tx: Tx, id: any): Promise<Row> {
  const g = await tx.row("studio_gates", `JOIN studio_projects p ON p.id=t.project_id WHERE t.id=? AND t.archived_at IS NULL AND t.portal_visible=1 AND p.archived_at IS NULL AND p.portal_visible=1 AND ${mine(tx, "p.client_id")}`, id, ...list(tx));
  if (!g) return no("not_found", "P0002");
  mayDecide(tx);
  return g;
}
async function limitMessages(tx: Tx, contactId: any) {
  if ((await tx.num("SELECT COUNT(*) FROM studio_portal_messages WHERE contact_id=? AND created_at > ? - INTERVAL 1 HOUR", contactId, tx.now.slice(0, 26).replace("T", " ").replace("+00:00", ""))) >= 20) no("rate_limited");
}
const ownPath = (p: any, client: any) => { if (String(p ?? "").split("/")[0] !== client) no("bad_path"); };

export const portal: Record<string, Fn> = {
  async portal_add_review_comment(tx, a) {
    const body = left(btrim(a.p_body), 4000);
    if (!body) no("comment_required");
    const d = await inView(tx, "portal_deliverables", a.p_deliverable);
    if (!d) return no("not_found");
    mayTalk(tx);
    if (a.p_parent !== null && !(await tx.has("SELECT 1 FROM studio_review_comments WHERE id=? AND deliverable_id=?", a.p_parent, a.p_deliverable))) no("bad_parent");
    const c = await contact(tx);
    if (a.p_frame_path !== null) ownPath(a.p_frame_path, c?.client_id);
    const r = await tx.insert("studio_review_comments", { project_id: d.project_id, deliverable_id: a.p_deliverable, parent_id: a.p_parent, timecode: a.p_timecode, frame_path: a.p_frame_path, body, from_studio: false, contact_id: c?.id, author_name: c?.name });
    const p = await tx.get("studio_projects", d.project_id);
    await tellOwner(tx, "portal_comment", glue(code(p?.code), c?.name ?? "Client", " commented on ", left(d.title, 60), a.p_timecode === null ? "" : ` at ${clock(a.p_timecode)}`), left(body, 240), `/studio-os?project=${d.project_id}&tab=files&focus=deliverable:${a.p_deliverable}`);
    return r.id;
  },
  async portal_add_upload(tx, a) {
    const p = await inView(tx, "portal_projects", a.p_project);
    if (!p) return no("not_found");
    if (a.p_path !== null) ownPath(a.p_path, p.client_id);
    if (role(tx) === "viewer") no("not_permitted");
    const who = (await contact(tx))?.name ?? null;
    const u = await tx.insert("studio_client_uploads", { client_id: p.client_id, project_id: a.p_project, contact_name: who, name: left(a.p_name, 200), path: a.p_path, size: a.p_size, mime: left(a.p_mime, 120), note: left(a.p_note, 1000), category: left(a.p_category, 40) });
    await tellOwner(tx, "portal_upload", glue(code(p.code), who ?? "Client", " uploaded ", left(a.p_name, 80)), `${p.title ?? ""}${a.p_note === null ? "" : ` — ${a.p_note}`}`, `/studio-os?project=${a.p_project}&tab=files&focus=upload:${u.id}`);
    await log(tx, who, "upload", u.id, glue("uploaded ", left(a.p_name, 80)), { project_id: a.p_project });
    return u.id;
  },
  async portal_answer_handoff(tx, a) {
    mayDecide(tx);
    if ((a.p_response !== null && !["accepted", "changes"].includes(a.p_response)) || (a.p_response === "changes" && !btrim(a.p_note))) no("Describe the change or missing file");
    const v = viewSql(tx.who, "portal_projects");
    const n = await tx.update("studio_handoffs", `t.id=? AND t.project_id IN (SELECT v.id FROM (${v.sql}) v) AND (t.approver IS NULL OR t.approver=?) AND t.response IS NULL`, [a.p_id, ...v.params, tx.who.contactId], { response: a.p_response, response_note: left(a.p_note, 2500), responded_at: tx.now, responded_by: tx.who.contactId });
    if (!n.length) no("Already answered or assigned to another approver");
  },
  async portal_approve_gate(tx, a) {
    const note = blank(left(btrim(a.p_comment), 4000)), g = await ownGate(tx, a.p_gate_id);
    if (g.status !== "waiting_on_client") no("not_awaiting_approval");
    const p = (await tx.get("studio_projects", g.project_id))!, who = (await contact(tx))?.name ?? null;
    const days = g.started_at !== null ? Math.max(0.5, round(((Date.parse(tx.now) - Date.parse(g.started_at)) / 86400000) * 2, 0) / 2) : g.actual_days ?? g.estimate_days;
    await tx.update("studio_gates", "t.id=?", [g.id], (r) => ({ status: "approved", approved_at: tx.now, actual_days: days, client_comment: note ?? r.client_comment, updated_at: tx.now }));
    const next = await tx.row("studio_gates", "WHERE t.project_id=? AND t.archived_at IS NULL AND t.order_index>? AND t.status NOT IN ('approved','skipped') ORDER BY t.order_index LIMIT 1", g.project_id, g.order_index);
    if (next?.status === "not_started") await tx.update("studio_gates", "t.id=?", [next.id], (r) => ({ status: "in_work", started_at: r.started_at ?? tx.now, updated_at: tx.now }));
    await tx.update("studio_projects", "t.id=?", [p.id], { ...(next ? { current_gate_id: next.id } : {}), last_client_touch_at: tx.now, updated_at: tx.now });
    await log(tx, who, "gate", g.id, `approved ${g.name} via portal`, { comment: note, next_gate: next?.name ?? null });
    await tellOwner(tx, "portal_approval", glue(p.code, " — ", g.name, " approved"), `${who ?? "Client"} approved ${g.name}${note === null ? "." : `: "${left(note, 200)}"`}`, "/studio-os");
    return { ok: true, project_id: p.id, next_stage: next?.name ?? null };
  },
  async portal_chat_context(tx) { return (await tx.one("SELECT c.client_id FROM studio_client_contacts c JOIN studio_clients a ON a.id=c.client_id AND a.archived_at IS NULL WHERE c.id=?", tx.who.contactId))?.client_id ?? null; },
  async portal_chat_typing(tx, a) {
    const bad = () => no("not_permitted", "42501");
    if (!tx.who.uid || a.p_client === null || a.p_active === null) bad();
    if ((!tx.who.isOwner && !list(tx).includes(a.p_client)) || !(await tx.has("SELECT 1 FROM studio_clients WHERE id=? AND archived_at IS NULL", a.p_client))
      || (a.p_thread !== null && !(await tx.has("SELECT 1 FROM studio_portal_messages WHERE id=? AND client_id=? AND archived_at IS NULL", a.p_thread, a.p_client)))) bad();
    tx.sends.push({ topic: `portal-chat:${a.p_client}`, event: "typing", payload: { side: tx.who.isOwner ? "studio" : "client", active: a.p_active, thread: a.p_thread } });
  },
  async portal_client_ids(tx) { return [...list(tx)]; },
  async portal_contact_id(tx) { return tx.who.contactId; },
  async portal_contact_role(tx) { return role(tx); },
  async portal_project_ids(tx) { const v = viewSql(tx.who, "portal_projects"); return (await tx.ask(`SELECT v.id FROM (${v.sql}) v`, ...v.params)).map((r) => r.id); },
  async portal_comment_asset(tx, a) {
    const s = await tx.get("studio_assets", a.p_asset);
    if (!s || !s.portal_visible || s.archived_at !== null || s.status === "draft" || !(await project(tx, s.project_id))) return no("not_found");
    mayTalk(tx);
    if (!btrim(a.p_body)) no("comment_required");
    const who = (await contact(tx))?.name ?? null, p = await tx.get("studio_projects", s.project_id);
    const c = await tx.insert("studio_asset_comments", { asset_id: a.p_asset, project_id: s.project_id, version_id: a.p_version ?? s.current_version_id, body: left(btrim(a.p_body), 4000), from_client: true, author_name: who, contact_id: tx.who.contactId });
    await tellOwner(tx, "portal_comment", glue(code(p?.code), who ?? "Client", " commented on ", s.name), quietly(240, a.p_body), `/studio-os?project=${s.project_id}&tab=assets&focus=asset:${a.p_asset}`);
    return c.id;
  },
  async portal_complete_task(tx, a) {
    const t = await tx.get("studio_tasks", a.p_task);
    if (!t || !t.portal_visible || t.archived_at !== null || t.responsibility !== "client" || !(await project(tx, t.project_id))) return no("not_found");
    if (role(tx) === "viewer") no("not_permitted");
    const who = (await contact(tx))?.name ?? null, p = await tx.get("studio_projects", t.project_id);
    await tx.update("studio_tasks", "t.id=?", [t.id], { status: a.p_done ? "done" : "todo", completed_at: a.p_done ? tx.now : null, updated_at: tx.now });
    await log(tx, who, "task", t.id, `${a.p_done ? "completed" : "reopened"} ${t.title}`, { note: left(a.p_note, 500), project_id: t.project_id });
    await tellOwner(tx, "portal_task", `${code(p?.code)}${who ?? "Client"} ${a.p_done ? "completed" : "reopened"}: ${left(t.title, 100)}`, left(a.p_note, 240), `/studio-os?project=${t.project_id}&tab=tasks`);
  },
  async portal_decide_change_request(tx, a) {
    const r = await tx.get("studio_change_requests", a.p_id);
    if (!r || r.archived_at !== null || !(await project(tx, r.project_id))) return no("not_found");
    if (r.status !== "proposed") no("no_proposal");
    mayDecide(tx);
    const c = await contact(tx), p = await tx.get("studio_projects", r.project_id), word = a.p_accept ? "accepted" : "rejected", note = left(a.p_comment, 2000);
    await tx.update("studio_change_requests", "t.id=?", [r.id], { status: word, decided_at: tx.now, client_comment: note });
    await tx.insert("studio_approvals", { project_id: r.project_id, client_id: r.client_id, entity_type: "change_request", entity_id: r.id, entity_name: r.title, decision: word, comment: note, contact_id: c?.id, contact_name: c?.name });
    if (a.p_accept) await tx.insert("studio_tasks", { key: await nextTaskKey(tx, r.project_id), project_id: r.project_id, title: left(`Update scope & invoice: ${r.title}`, 160),
      description: `Client accepted change proposal${r.currency === null || r.proposed_amount === null ? "" : ` — ${r.currency} ${r.proposed_amount}`}${r.proposed_days === null ? "" : `, +${r.proposed_days} days`}. Update fees, invoice and dates manually.`,
      type: "task", status: "todo", priority: "high", assignee_member_id: await ownerMember(tx), source: "portal", source_ref: `portal:cr:${r.id}`, portal_visible: false });
    await tellOwner(tx, "portal_change_request", glue(p?.code, " — change proposal ", a.p_accept ? "accepted" : "declined", ": ", left(r.title, 80)), left(a.p_comment, 240), `/studio-os?project=${r.project_id}&tab=changes&focus=cr:${r.id}`);
  },
  async portal_get_email_pref(tx) { return (await tx.one(`SELECT email_pref FROM studio_clients WHERE ${mine(tx, "id")} LIMIT 1`, ...list(tx)))?.email_pref ?? null; },
  async portal_link_contact(tx) {
    if (!tx.who.uid) no("not_signed_in");
    const c = await contact(tx);
    if (!c) return { ok: false };
    await tx.update("studio_client_contacts", "t.id=?", [c.id], (r) => ({ auth_user_id: r.auth_user_id ?? tx.who.uid, portal_last_login_at: tx.now, updated_at: tx.now }));
    return { ok: true, name: c.name, organisation: (await tx.get("studio_clients", c.client_id))?.organisation ?? null, login_id: c.portal_login_id, must_set_password: c.must_set_password };
  },
  async portal_mark_messages_delivered(tx) { await tx.update("studio_portal_messages", `t.from_studio=1 AND t.delivered_to_client_at IS NULL AND t.archived_at IS NULL AND ${mine(tx, "t.client_id")}`, list(tx), { delivered_to_client_at: tx.now }); },
  async portal_mark_messages_read(tx) { await tx.update("studio_portal_messages", `t.from_studio=1 AND t.read_by_client_at IS NULL AND t.archived_at IS NULL AND ${mine(tx, "t.client_id")}`, list(tx), (r) => ({ read_by_client_at: tx.now, delivered_to_client_at: r.delivered_to_client_at ?? tx.now })); },
  async portal_mark_notifications_read(tx) { await tx.update("studio_portal_notifications", `t.read_at IS NULL AND ${mine(tx, "t.client_id")}`, list(tx), { read_at: tx.now }); },
  async portal_me(tx) { return { role: role(tx), email_kinds: (await tx.row("studio_clients", `WHERE ${mine(tx, "t.id")} LIMIT 1`, ...list(tx)))?.email_kinds ?? null }; },
  async portal_password_was_set(tx) { await tx.update("studio_client_contacts", "t.id=?", [tx.who.contactId], { must_set_password: false, updated_at: tx.now }); },
  async portal_read_visible_messages(tx, a) {
    const ids: string[] = a.p_ids ?? [], me = tx.who.contactId, among = ids.map(() => "?").join(",");
    if (!ids.length) return;
    const seen = await tx.ask(`SELECT id FROM studio_portal_messages m WHERE id IN (${among}) AND archived_at IS NULL AND from_studio=1 AND ${mine(tx, "client_id")} AND NOT EXISTS (SELECT 1 FROM portal_message_receipts r WHERE r.message_id=m.id AND r.contact_id=?)`, ...ids, ...list(tx), me);
    await tx.statement(async () => { for (const m of seen) await tx.insert("portal_message_receipts", { message_id: m.id, contact_id: me }); });
    await tx.update("studio_portal_messages", `t.id IN (${among}) AND t.read_by_client_at IS NULL AND EXISTS (SELECT 1 FROM portal_message_receipts r WHERE r.message_id=t.id AND r.contact_id=?)`, [...ids, me], (r) => ({ read_by_client_at: tx.now, delivered_to_client_at: r.delivered_to_client_at ?? tx.now }));
  },
  async portal_report_transfer(tx, a) {
    if (!["admin", "finance"].includes(role(tx))) no("not_permitted");
    const ref = btrim(a.p_reference), tomorrow = new Date(Date.parse(tx.now.slice(0, 10)) + 86400000).toISOString().slice(0, 10);
    if (a.p_amount <= 0 || a.p_date > tomorrow || len(ref) < 1 || len(ref) > 150) no("Check the transfer details");
    const i = await inView(tx, "portal_invoices", a.p_invoice);
    if (!i || i.status === "paid") no("Invoice unavailable");
    const c = await contact(tx);
    await tx.insert("studio_transfer_reports", { invoice_id: a.p_invoice, client_id: c?.client_id, contact_id: c?.id, amount: a.p_amount, paid_on: a.p_date, reference: ref });
  },
  async portal_request_changes(tx, a) {
    const note = left(btrim(a.p_comment), 4000);
    if (len(note) < 2) no("comment_required");
    const g = await ownGate(tx, a.p_gate_id);
    if (g.status !== "waiting_on_client") no("not_awaiting_approval");
    const p = (await tx.get("studio_projects", g.project_id))!, c = await contact(tx), who = c?.name ?? null, owner = await ownerMember(tx), n = g.revision_round + 1, over = n > g.revisions_included;
    await tx.update("studio_gates", "t.id=?", [g.id], { status: "revising", revision_round: n, client_comment: note, updated_at: tx.now });
    await tx.update("studio_projects", "t.id=?", [p.id], { last_client_touch_at: tx.now, updated_at: tx.now });
    let points = note.split(/\n+/).map((l: string) => btrim(l.replace(/^\s*([-*•–]|\d+[.)])\s*/, ""))).filter((x: string) => len(x) > 1);
    if (!points.length) points = [note];
    const ids: string[] = [];
    for (const point of points.slice(0, 15)) ids.push((await tx.insert("studio_tasks", { key: await nextTaskKey(tx, p.id), project_id: p.id, gate_id: g.id, title: left(`${g.name} R${n}: ${point}`, 160),
      description: `Client change request (round ${n} of ${g.revisions_included} included)\n\n${note}`, type: "task", status: "todo", priority: "high", estimate_hours: 1, assignee_member_id: owner, source: "portal", source_ref: `portal:gate:${g.id}:r${n}`,
      promised_to_contact_id: tx.who.contactId, promised_to_name: who, channel: "portal", portal_visible: false })).id);
    await log(tx, who, "gate", g.id, `requested changes on ${g.name} (round ${n})`, { comment: note, over_included: over, tasks: ids });
    await tellOwner(tx, over ? "portal_changes_over" : "portal_changes", glue(p.code, " — changes on ", g.name, over ? ` (round ${n}, beyond ${g.revisions_included} included)` : ` (round ${n})`), `${who ?? "Client"}: "${left(note, 240)}"`, "/studio-os");
    return { ok: true, project_id: p.id, round: n, over_included: over, task_ids: ids, points: points.length };
  },
  async portal_resolve_review_comment(tx, a) {
    mayTalk(tx);
    const v = viewSql(tx.who, "portal_deliverables");
    if (!(await tx.update("studio_review_comments", `t.id=? AND t.deliverable_id IN (SELECT v.id FROM (${v.sql}) v)`, [a.p_comment, ...v.params], { resolved_at: a.p_resolved ? tx.now : null })).length) no("not_found");
  },
  async portal_review_asset(tx, a) {
    const s = await tx.get("studio_assets", a.p_asset);
    if (!s || !s.portal_visible || s.archived_at !== null || !(await project(tx, s.project_id))) return no("not_found");
    if (s.status !== "in_review") no("not_awaiting_review");
    mayDecide(tx);
    if (a.p_version !== null && !(await tx.has("SELECT 1 FROM studio_asset_versions WHERE id=? AND asset_id=?", a.p_version, a.p_asset))) no("bad_version");
    if (a.p_approve === false && len(btrim(a.p_comment)) < 2) no("comment_required");
    const who = (await contact(tx))?.name ?? null, p = await tx.get("studio_projects", s.project_id);
    await tx.update("studio_assets", "t.id=?", [s.id], (r) => ({ status: a.p_approve ? "approved" : "changes_requested", approved_version_id: a.p_approve ? a.p_version ?? r.current_version_id : r.approved_version_id }));
    await tx.insert("studio_approvals", { project_id: s.project_id, client_id: p?.client_id, entity_type: "asset", entity_id: s.id, entity_name: s.name, version_id: a.p_version ?? s.current_version_id, decision: a.p_approve ? "approved" : "changes_requested", comment: left(a.p_comment, 2000), contact_id: tx.who.contactId, contact_name: who });
    await tellOwner(tx, "portal_approval", `${code(p?.code)}${s.name}${a.p_approve ? " approved" : " — changes requested"}`, left(a.p_comment, 240), `/studio-os?project=${s.project_id}&tab=assets&focus=asset:${s.id}`);
  },
  async portal_review_shot(tx, a) {
    const s = await tx.get("studio_shots", a.p_shot);
    if (!s || !s.portal_visible || s.archived_at !== null || !(await project(tx, s.project_id))) return no("not_found");
    if (s.status !== "client_review") no("not_awaiting_review");
    mayDecide(tx);
    if (a.p_approve === false && len(btrim(a.p_comment)) < 2) no("comment_required");
    const who = (await contact(tx))?.name ?? null, p = await tx.get("studio_projects", s.project_id), name = glue("Shot ", s.shot_code);
    await tx.update("studio_shots", "t.id=?", [s.id], { status: a.p_approve ? "approved" : "revision_requested" });
    await tx.insert("studio_approvals", { project_id: s.project_id, client_id: p?.client_id, entity_type: "deliverable", entity_id: s.id, entity_name: name, version_id: s.preview_deliverable_id, decision: a.p_approve ? "approved" : "changes_requested", comment: left(a.p_comment, 2000), contact_id: tx.who.contactId, contact_name: who });
    await tellOwner(tx, "portal_approval", glue(code(p?.code), name, a.p_approve ? " approved" : " — changes requested"), left(a.p_comment, 240), `/studio-os?project=${s.project_id}&tab=production&focus=shot:${s.id}`);
  },
  async portal_send_message(tx, a) {
    const body = left(btrim(a.p_body), 4000);
    if (!body) no("message_required");
    const c = await contact(tx);
    if (!c) return no("not_a_portal_user");
    const p = a.p_project_id === null ? null : await inView(tx, "portal_projects", a.p_project_id);
    if (a.p_project_id !== null && p?.code == null) no("project_not_found");
    await limitMessages(tx, c.id);
    const m = await tx.insert("studio_portal_messages", { client_id: c.client_id, contact_id: c.id, project_id: a.p_project_id, body, from_studio: false, author_name: c.name });
    await tellOwner(tx, "portal_message", `${code(p?.code)}Message from ${c.name ?? "a client"}`, left(body, 240), `/studio-os?client=${c.client_id}`);
    return { ok: true, id: m.id };
  },
  async portal_send_thread_message(tx, a) {
    const body = left(btrim(a.p_body), 8000), files = a.p_attachments ?? [];
    if (!body && !Array.isArray(files)) no("cannot get array length of a non-array", "22023");
    if (!body && !files.length) no("message_required");
    const c = await contact(tx);
    if (!c) return no("not_a_portal_user");
    const p = a.p_project_id === null ? null : await inView(tx, "portal_projects", a.p_project_id);
    if (a.p_project_id !== null && p?.code == null) no("project_not_found");
    if (a.p_parent !== null && !(await tx.has("SELECT 1 FROM studio_portal_messages WHERE id=? AND client_id=?", a.p_parent, c.client_id))) no("bad_parent");
    if (!Array.isArray(files) || files.length > 10) no("bad_attachments");
    for (const f of files) ownPath(txt(f, "path"), c.client_id);
    await limitMessages(tx, c.id);
    const m = await tx.insert("studio_portal_messages", { client_id: c.client_id, contact_id: c.id, project_id: a.p_project_id, body, from_studio: false, author_name: c.name, subject: left(a.p_subject, 200), parent_id: a.p_parent, attachments: files });
    await tellOwner(tx, "portal_message", `${code(p?.code)}${left(a.p_subject, 80) ?? `Message from ${c.name ?? "a client"}`}`, left(body, 240), a.p_project_id !== null ? `/studio-os?project=${a.p_project_id}&tab=emails` : `/studio-os?client=${c.client_id}`);
    return { ok: true, id: m.id };
  },
  async portal_set_email_kinds(tx, a) {
    if (role(tx) !== "admin") no("not_permitted");
    const kinds = (a.p_kinds ?? []).filter((k: string) => ["review_ready", "new_version", "final_delivery", "message"].includes(k));
    await tx.update("studio_clients", mine(tx, "t.id"), list(tx), { email_kinds: kinds.length ? kinds : null });
  },
  async portal_set_email_pref(tx, a) {
    if (a.p_pref !== null && !["instant", "digest", "portal"].includes(a.p_pref)) no("invalid_pref");
    await tx.update("studio_clients", mine(tx, "t.id"), list(tx), { email_pref: a.p_pref, updated_at: tx.now });
    if (a.p_pref === "portal") await tx.update("studio_portal_notifications", `t.email_status='pending' AND ${mine(tx, "t.client_id")}`, list(tx), { email_status: "skipped" });
    return a.p_pref;
  },
  async portal_studio_info(tx) {
    if (!list(tx).length && !tx.who.isOwner) return null;
    const s = await tx.row("studio_settings", "WHERE t.archived_at IS NULL ORDER BY t.created_at LIMIT 1");
    if (!s) return null;
    const days = await tx.rows("studio_holidays", "WHERE t.is_active=1 AND t.archived_at IS NULL AND t.region IN ('IN','GLOBAL') AND t.holiday_date BETWEEN CURRENT_DATE - INTERVAL 62 DAY AND CURRENT_DATE + INTERVAL 400 DAY ORDER BY t.holiday_date");
    return { timezone: s.timezone ?? "Asia/Kolkata", opens_at: s.studio_opens_at?.slice(0, 5) ?? null, closes_at: s.studio_closes_at?.slice(0, 5) ?? null, work_days: s.work_days, holidays: days.map((h) => ({ date: h.holiday_date, name: h.name })) };
  },
  async portal_submit_change_request(tx, a) {
    if (len(btrim(a.p_title)) < 2) no("title_required");
    const p = await inView(tx, "portal_projects", a.p_project);
    if (p?.code == null) return no("not_found");
    mayDecide(tx);
    const c = await contact(tx);
    const r = await tx.insert("studio_change_requests", { project_id: a.p_project, client_id: c?.client_id, title: left(btrim(a.p_title), 200), description: left(a.p_description, 4000), contact_id: c?.id, contact_name: c?.name });
    await tellOwner(tx, "portal_change_request", `${p.code} — change request: ${left(a.p_title, 100)}`, left(a.p_description, 240), `/studio-os?project=${a.p_project}&tab=changes&focus=cr:${r.id}`);
    await log(tx, c?.name, "change_request", r.id, `submitted change request ${left(a.p_title, 80)}`, { project_id: a.p_project });
    return r.id;
  },
};
