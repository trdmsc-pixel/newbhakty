/**
 * Who may see and change what, for the same roles as today.
 * Every rule becomes part of the SQL question itself, so a row that is not allowed never leaves the database.
 */
import type { Column } from "./ddl.js";

export type Role = "anon" | "authenticated" | "service_role";
export type Who = {
  role: Role; uid: string | null; email: string | null;
  isOwner: boolean; memberId: string | null; siteAdmin: boolean;
  contactId: string | null; contactRole: string; clientIds: string[];
};
export type Sql = { sql: string; params: any[] };
export type Action = "select" | "insert" | "update" | "delete";
type Ask = (sql: string, params: any[]) => Promise<any[]>;

const YES: Sql = { sql: "1", params: [] };
const NO: Sql = { sql: "0", params: [] };
const is = (v: boolean) => (v ? YES : NO);
export const and = (...p: Sql[]): Sql => (p.some((x) => x.sql === "0") ? NO : join(p.filter((x) => x.sql !== "1"), " AND ", YES));
export const or = (...p: Sql[]): Sql => (p.some((x) => x.sql === "1") ? YES : join(p.filter((x) => x.sql !== "0"), " OR ", NO));
const join = (p: Sql[], word: string, none: Sql): Sql => (!p.length ? none : p.length === 1 ? p[0] : { sql: `(${p.map((x) => x.sql).join(word)})`, params: p.flatMap((x) => x.params) });
const raw = (sql: string, ...params: any[]): Sql => ({ sql, params });

export type Owners = { studio: string[]; site: string[] };

/** Looks up what this signed-in person is: owner, team member, client contact, or none of these. */
export async function whoIs(ask: Ask, owners: Owners, login: { role: Role; uid?: string | null; email?: string | null }): Promise<Who> {
  const uid = login.uid || null, email = login.email ?? null, low = (email || "").toLowerCase();
  const who: Who = { role: login.role, uid, email, isOwner: false, memberId: null, siteAdmin: false, contactId: null, contactRole: "viewer", clientIds: [] };
  if (login.role !== "authenticated") return who;
  who.siteAdmin = owners.site.includes(email || "");
  const [own, member, contacts] = await Promise.all([
    owners.studio.includes(email || "") ? [1] : uid ? ask("SELECT 1 FROM studio_members WHERE user_id=? AND role='owner' AND is_active=1 AND archived_at IS NULL LIMIT 1", [uid]) : [],
    uid ? ask("SELECT id FROM studio_members WHERE is_active=1 AND archived_at IS NULL AND (user_id=? OR (email IS NOT NULL AND LOWER(email)=?)) ORDER BY IFNULL(user_id=?,0) DESC LIMIT 1", [uid, low, uid]) : [],
    uid ? ask("SELECT c.id, c.portal_role, c.client_id, cl.id IS NOT NULL AS open FROM studio_client_contacts c LEFT JOIN studio_clients cl ON cl.id=c.client_id AND cl.archived_at IS NULL WHERE c.is_portal_user=1 AND c.archived_at IS NULL AND (c.auth_user_id=? OR (c.email IS NOT NULL AND LOWER(c.email)=?)) ORDER BY IFNULL(c.auth_user_id=?,0) DESC", [uid, low, uid]) : [],
  ]);
  who.isOwner = own.length > 0;
  who.memberId = member[0]?.id ?? null;
  who.contactId = contacts[0]?.id ?? null;
  who.contactRole = contacts[0]?.portal_role ?? "viewer";
  who.clientIds = [...new Set(contacts.filter((c) => Number(c.open)).map((c) => c.client_id as string))];
  return who;
}

export function canProject(w: Who, col: string): Sql {
  if (w.isOwner) return YES;
  if (!w.memberId) return NO;
  const m = w.memberId;
  return raw(`EXISTS (SELECT 1 FROM studio_projects rp LEFT JOIN studio_clients rc ON rc.id=rp.client_id WHERE rp.id=${col} AND (
    rp.owner_member_id=? OR EXISTS (SELECT 1 FROM studio_project_members rm WHERE rm.project_id=rp.id AND rm.member_id=?)
    OR EXISTS (SELECT 1 FROM studio_tasks rt WHERE rt.project_id=rp.id AND rt.assignee_member_id=? AND rt.archived_at IS NULL))
    AND ((rp.is_confidential=0 AND IFNULL(rc.is_confidential,0)=0) OR EXISTS (SELECT 1 FROM studio_project_members rm WHERE rm.project_id=rp.id AND rm.member_id=? AND rm.can_view_confidential=1)))`, m, m, m, m);
}
export function canClient(w: Who, col: string): Sql {
  if (w.isOwner) return YES;
  const p = canProject(w, "cp.id");
  return p === NO ? NO : raw(`EXISTS (SELECT 1 FROM studio_projects cp WHERE cp.client_id=${col} AND cp.archived_at IS NULL AND ${p.sql})`, ...p.params);
}
export const ownClient = (w: Who, col: string): Sql => (w.clientIds.length ? raw(`${col} IN (${w.clientIds.map(() => "?").join(",")})`, ...w.clientIds) : NO);
const PORTAL_STATUS = "'lead','quoted','active','on_hold','parked','delivered','paid'";
/** A client's own projects, as the portal shows them. */
export function openProjects(w: Who, a = "pp"): Sql {
  const mine = ownClient(w, `${a}.client_id`);
  return raw(`SELECT ${a}.id FROM studio_projects ${a} WHERE ${a}.portal_visible=1 AND ${a}.archived_at IS NULL AND ${a}.status IN (${PORTAL_STATUS}) AND ${mine.sql}`, ...mine.params);
}
const inOpen = (w: Who, col: string): Sql => { if (!w.clientIds.length) return NO; const p = openProjects(w); return raw(`${col} IN (${p.sql})`, ...p.params); };

/* ---------- table permissions ---------- */
const words = (s: string) => new Set(s.trim().split(/\s+/));
/** Old website tables nobody may reach from outside. */
const LOCKED = words("chat_users chat_sessions chat_messages client_users client_work client_tasks client_feedback site_settings_old");
const SERVER_ONLY = words(`studio_ai_event_subscriptions studio_ai_wake_targets studio_feedback_receipts studio_feedback_source studio_feedback_workflow studio_mcp_access_clients
  studio_mcp_access_requests studio_mcp_access_tokens studio_mcp_connections studio_mcp_invoice_memos studio_mcp_money_views studio_mcp_oauth_states studio_mcp_payment_requests
  studio_premiere_edit_runs studio_render_push website_admin_seo_records auth_users`);
const SIGNED_IN = words("studio_bank_accounts studio_bank_checkpoints studio_client_payer_aliases studio_money_receipts studio_receipt_allocations studio_ai_fix_messages studio_ai_fix_requests");
const READ_ONLY = words("studio_ai_fix_messages studio_ai_fix_requests");
/** Money columns of a project are only given out by the server. */
export const PROJECT_COLUMNS = words(`archived_at aspect_ratios client_id closed_at code cover_image_url created_at created_by currency current_gate_id drive_folder_url emoji episode_count forecast_date
  hard_deadline health id is_confidential is_public_showcase last_client_touch_at last_studio_touch_at owner_member_id pinned portal_visible priority promised_date review_link_url runtime_seconds status title type updated_at versions`);

export function granted(w: Who, table: string, action: Action, view: boolean): boolean {
  if (w.role === "service_role") return table !== "studio_mcp_money_views" || action !== "delete";
  if (SERVER_ONLY.has(table)) return false;
  if (view) return action === "select" && (w.role === "authenticated");
  if (w.role === "anon" && (SIGNED_IN.has(table) || (table === "studio_projects" && action === "select"))) return false;
  return !(READ_ONLY.has(table) && action !== "select");
}
export const readable = (w: Who, table: string, c: Column) => w.role !== "authenticated" || table !== "studio_projects" || PROJECT_COLUMNS.has(c.name);

/* ---------- row rules ---------- */
const OWNER_ALL = words(`studio_activity_log studio_ai_insights studio_approvals studio_asset_comments studio_asset_versions studio_assets studio_bank_accounts studio_bank_checkpoints studio_change_requests
  studio_client_contacts studio_client_payer_aliases studio_client_uploads studio_clients studio_deliverables studio_email_threads studio_expenses studio_gates studio_generation_blocks studio_gmail_accounts
  studio_gmail_processed studio_holidays studio_inbox_items studio_ingest_tokens studio_invoice_payments studio_invoice_projects studio_invoice_settings studio_invoices studio_mcp_models studio_mcp_servers
  studio_members studio_money_receipts studio_notifications studio_payments studio_portal_messages studio_portal_notifications studio_project_members studio_projects studio_prompt_versions studio_prompts
  studio_push_subscriptions studio_receipt_allocations studio_review_comments studio_review_sketches studio_scripts studio_services studio_settings studio_shot_assets studio_shots studio_tasks studio_time_entries
  studio_wa_chats studio_wa_messages`);
const MEMBER_READS = words("studio_holidays studio_mcp_models studio_mcp_servers studio_members studio_settings");
const TEAM_PROJECT = words("studio_deliverables studio_gates studio_generation_blocks studio_scripts studio_tasks studio_prompts studio_prompt_versions studio_asset_comments");
const OWN_ROWS = words("studio_push_subscriptions studio_time_entries");
/** The public website: everyone reads it, the owner and the website admin edit it. */
const SITE = words(`brand_logos images media_assets navigation_menu portfolio portfolio_tabs portfolio_works pricing pricing_tiers site_content site_settings testimonials tiers videos`);
/** Visitors only add to these. */
const INCOMING = words("analytics_events bookings submissions form_submissions visitor_locations");
const EVENTS = words("analytics_events visitor_locations");

/** The condition a row of `table` (called `a` in the question) must meet. */
export function rowRule(w: Who, table: string, action: Action, a: string): Sql {
  if (w.role === "service_role") return YES;
  if (LOCKED.has(table) || SERVER_ONLY.has(table)) return NO;
  const signed = w.role === "authenticated", read = action === "select", team = Boolean(w.memberId);
  const admin = w.isOwner || w.siteAdmin;
  if (SITE.has(table)) return is(read || admin);
  if (EVENTS.has(table) && action === "update") return NO;
  if (INCOMING.has(table)) return is(action === "insert" || (table === "form_submissions" ? w.siteAdmin : admin));
  if (table === "admin_users") return is(admin && action !== "update");
  if (table === "ledger_user_data") return w.uid ? raw(`${a}.user_id=?`, w.uid) : NO;
  if (!signed) return NO;

  const rules: Sql[] = [is(w.isOwner && OWNER_ALL.has(table))];
  if (TEAM_PROJECT.has(table)) rules.push(table === "studio_asset_comments" || team ? canProject(w, `${a}.project_id`) : NO);
  if (OWN_ROWS.has(table) && team) rules.push(raw(`${a}.member_id=?`, w.memberId));
  if (table === "studio_projects" && team && (read || action === "update")) rules.push(canProject(w, `${a}.id`));
  if (table === "studio_activity_log" && action === "insert") rules.push(is(team));
  if (table === "studio_ai_commands" && action === "update") rules.push(is(w.isOwner));
  if (read) {
    if (MEMBER_READS.has(table)) rules.push(is(team));
    if (table === "studio_clients" && team) rules.push(canClient(w, `${a}.id`));
    if (table === "studio_client_contacts" && team) rules.push(canClient(w, `${a}.client_id`));
    if (table === "studio_project_members" && team) rules.push(raw(`${a}.member_id=?`, w.memberId));
    if (table === "studio_ai_activity" || table === "studio_ai_commands") rules.push(is(w.isOwner));
    if (table === "studio_ai_fix_messages" || table === "studio_ai_fix_requests") rules.push(or(is(w.isOwner), team ? canProject(w, `${a}.project_id`) : NO));
    if (table === "studio_approvals") rules.push(inOpen(w, `${a}.project_id`));
    if (table === "studio_handoffs") rules.push(or(is(w.isOwner), inOpen(w, `${a}.project_id`)));
    if (table === "studio_change_requests") rules.push(and(raw(`${a}.archived_at IS NULL`), inOpen(w, `${a}.project_id`)));
    if (table === "studio_client_uploads") rules.push(and(raw(`${a}.archived_at IS NULL`), ownClient(w, `${a}.client_id`)));
    if (table === "studio_portal_notifications") rules.push(ownClient(w, `${a}.client_id`));
    if (table === "studio_transfer_reports") rules.push(or(is(w.isOwner), and(is(["finance", "admin"].includes(w.contactRole)), ownClient(w, `${a}.client_id`))));
    if (table === "portal_message_receipts") rules.push(or(is(w.isOwner), w.contactId ? raw(`${a}.contact_id=?`, w.contactId) : NO));
    if (table === "studio_review_comments") {
      const open = inOpen(w, "rd.project_id");
      rules.push(and(raw(`${a}.archived_at IS NULL`), open === NO ? NO : raw(`${a}.deliverable_id IN (SELECT rd.id FROM studio_deliverables rd WHERE rd.shared_with_client=1 AND rd.archived_at IS NULL AND ${open.sql})`, ...open.params)));
    }
  }
  return or(...rules);
}
