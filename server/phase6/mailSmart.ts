/**
 * Smart mail: every new conversation is looked at once. A meeting gets its time and reminders, urgent mail gets a mark,
 * and Today, the Mail folders and the reminders all read the same row. Nothing here ever writes to the other person.
 */
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { cleanEmailBody, lookAtMail, type MailLook } from "../../lib/ai/index.js";
import { ownDatabase, privateWork } from "../database.js";
import { ownerMember } from "../mysql/hooks.js";
import type { Tx } from "../mysql/store.js";
import { parseMessage, shouldSkip, type GmailClient } from "../phase3/gmail.js";
import { feeNumbersFor, isConfidential, loadStudioCtx, matchClientByEmails, matchProject, type StudioCtx } from "../phase3/studioData.js";
import { getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { joinLink, moment, onClock, readInvite, zoneName, type Invite } from "./mailDates.js";
import type { Account } from "./mail.js";

const T = "studio_mail_smart", HOUR = 36e5, DAY = 864e5;
const work = <R>(f: (tx: Tx) => Promise<R>) => privateWork(T, f);
export interface Smart {
  id: string; account: string; thread_id: string; message_id: string | null; subject: string | null; who: string | null; who_email: string | null; project_id: string | null; hidden: boolean; summary: string | null;
  urgent: boolean; why: string | null; reply: boolean;
  /** booked = in the schedule, asked = they want one and it is not settled, off = the owner said no, cancelled = called off. */
  state: "booked" | "asked" | "off" | "cancelled" | null; title: string | null; starts_at: string | null; ends_at: string | null; all_day: boolean; zone: string | null; place: string | null; link: string | null; note: string | null; source: "invite" | "ai" | "owner" | null; uid: string | null; seq: number; repeats: string | null;
  remind: number; told_first: boolean; told_soon: boolean; seen_at: string | null; done_at: string | null; message_at: string | null; updated_at: string;
}
type Found = Partial<Smart> & { state: NonNullable<Smart["state"]> };

// ---------------------------------------------------------------------------
// What counts
// ---------------------------------------------------------------------------
const MEET = /\b(meet(ing|s|up)?|calls?|zoom|google meet|teams|webex|calendly|(re)?schedul\w*|catch[- ]?up|appointment|interview|invit\w+|demo|availab\w+|slots?|calendar|hop on|jump on|let'?s (talk|speak|connect)|milte|milna|milenge|baat kar\w*)\b/i;
const URGENT = /\b(urgent\w*|asap|a\.s\.a\.p|immediate\w*|right away|today|tonight|eod|end of (the )?day|tomorrow|deadline|critical|emergency|overdue|past due|final (notice|reminder)|last (reminder|date|chance)|action required|expir\w+|suspen\w+|failed|blocked|stuck|jaldi|turant|aaj hi)\b/i;
/** Is this email worth an AI look? Bulk mail never is; automatic mail only when Gmail itself calls it important. */
export function worthALook(m: ReturnType<typeof parseMessage>, own: string[], hasMeeting: boolean): boolean {
  const sent = m.labelIds.includes("SENT") || own.includes(m.from.email), skip = shouldSkip(m, own[0] || ""), text = `${m.subject}\n${cleanEmailBody(m.body).slice(0, 6000)}`;
  if (sent) return hasMeeting || MEET.test(text);
  if (skip === "category" || skip === "newsletter" || (skip === "noreply" && !m.labelIds.includes("IMPORTANT"))) return false;
  return hasMeeting || MEET.test(text) || URGENT.test(text);
}
export const fromInvite = (i: Invite): Found | null => i.reply ? null : ({ state: i.cancelled ? "cancelled" : "booked", source: "invite", title: i.title, starts_at: i.starts_at, ends_at: i.ends_at, all_day: i.all_day, zone: i.zone, place: i.place, link: i.link, uid: i.uid || null, seq: i.seq, repeats: i.repeats, note: null });
/** The AI's words → a time. An unclear time zone is said, never hidden. */
export function fromLook(m: NonNullable<MailLook["meeting"]>, text: string, studio: string, theirs: string | null): Found {
  const said = zoneName(m.timezone), zone = said || (theirs && zoneName(theirs)) || studio, starts = m.date && m.time ? moment(m.date, m.time, zone) : null, unsure = Boolean(starts && !said && zone !== studio);
  return {
    state: m.status === "cancelled" ? "cancelled" : m.status === "fixed" && starts && !unsure ? "booked" : "asked", source: "ai", title: m.title, starts_at: starts, ends_at: starts ? new Date(Date.parse(starts) + (m.minutes || 60) * 60e3).toISOString() : null,
    all_day: false, zone, place: m.place || null, link: joinLink(text), uid: null, seq: 0, repeats: null, note: unsure ? `They gave no time zone. Read as ${zone.split("/").pop()!.replace(/_/g, " ")} time` : null,
  };
}
const label = (iso: string, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso)).replace(/\s?([ap])m/i, (_x, a) => ` ${a.toLowerCase()}m`);
/** What the new email changes about the meeting we already know. null = nothing. */
export function merge(prev: Smart | null, now: Found | null, zone: string, at = Date.now()): { change: Partial<Smart>; news: "new" | "moved" | "asks" | "cancelled" | null } | null {
  if (!now) return null;
  const known = prev?.state && prev.state !== "cancelled" ? prev : null, same = known?.starts_at && now.starts_at && Math.abs(Date.parse(known.starts_at) - Date.parse(now.starts_at)) < 60e3;
  if (now.source === "invite" && known?.uid && known.uid === now.uid && (now.seq || 0) < known.seq) return null; // an older copy of the same invite
  if (now.state === "cancelled") return known && known.state !== "off" ? { change: { state: "cancelled", note: "Called off by email" }, news: "cancelled" } : null;
  if (known?.state === "off" && (same || !now.starts_at)) return null;
  if (known?.state === "booked" && now.state === "asked") {
    if (!now.starts_at || same || Date.parse(known.starts_at || "") < at) return now.starts_at && !same ? { change: { ...now, told_first: false, told_soon: false }, news: "new" } : null;
    return { change: { note: `They ask to move it to ${label(now.starts_at, zone)}` }, news: "asks" }; // the agreed time stays until the owner says so
  }
  if (known && same) return { change: { state: known.state === "off" ? "off" : now.state === "booked" ? "booked" : known.state, link: now.link || known.link, place: now.place || known.place, ends_at: now.source === "invite" ? now.ends_at : known.ends_at, uid: now.uid || known.uid, seq: Math.max(now.seq || 0, known.seq), repeats: now.repeats || known.repeats, note: now.state === "booked" ? null : known.note }, news: null };
  if (known && !now.starts_at) return null; // they still talk about it, without a new time
  return { change: { ...now, link: now.link || known?.link || null, told_first: false, told_soon: false }, news: known?.starts_at ? "moved" : "new" };
}
export const upcoming = (r: Smart, now = Date.now()) => (r.state === "booked" || r.state === "asked") && (r.starts_at ? Date.parse(r.ends_at || r.starts_at) > now : !r.done_at && Date.parse(r.message_at || "") > now - 14 * DAY);
/** Still asks for the owner: urgent mail nobody opened or answered. */
export const pressing = (r: Smart, now = Date.now()) => r.urgent && !r.seen_at && !r.done_at && Date.parse(r.message_at || "") > now - 7 * DAY;

// ---------------------------------------------------------------------------
// Reading and writing the rows
// ---------------------------------------------------------------------------
/** All rows that still matter. Mail itself must work even if this cannot be read. */
export async function smartRows(): Promise<Smart[]> {
  if (!ownDatabase()) return [];
  return work((tx) => tx.rows(T, "WHERE (t.state IN ('booked','asked') AND (t.ends_at > UTC_TIMESTAMP(6) OR (t.starts_at IS NULL AND t.message_at > UTC_TIMESTAMP(6) - INTERVAL 14 DAY))) OR ((t.urgent=1 OR t.reply=1 OR t.summary IS NOT NULL) AND t.message_at > UTC_TIMESTAMP(6) - INTERVAL 30 DAY) ORDER BY t.starts_at LIMIT 800") as Promise<Smart[]>).catch((e) => { console.error("[mail-smart] read", e?.code || e?.message); return []; });
}
const mark = (threads: { account: string; thread_id: string }[], patch: Partial<Smart>, only: "seen_at" | "done_at") => !ownDatabase() || !threads.length ? Promise.resolve() : work(async (tx) => {
  for (const t of threads) { const r = (await tx.row(T, "WHERE t.account=? AND t.thread_id=? FOR UPDATE", t.account, t.thread_id)) as Smart | null; if (r && !r[only]) await tx.change(T, r as any, { ...patch, updated_at: tx.now }); }
}).catch((e) => console.error("[mail-smart] mark", e?.code || e?.message));
const stamp = () => new Date().toISOString();
export const smartSeen = (threads: { account: string; thread_id: string }[]) => mark(threads, { seen_at: stamp() }, "seen_at");
export const smartAnswered = (threads: { account: string; thread_id: string }[]) => mark(threads, { done_at: stamp(), seen_at: stamp(), reply: false }, "done_at");

const tell = async (tx: Tx, kind: string, title: string, body: string, r: Pick<Smart, "account" | "thread_id" | "hidden">) => {
  const member_id = await ownerMember(tx);
  if (member_id) await tx.insert("studio_notifications", { member_id, kind, title: (r.hidden ? title.split(": ")[0] : title).slice(0, 200), body: (r.hidden ? "Open Mail to see it" : body).slice(0, 200), url: `/studio-os/mail?open=${encodeURIComponent(`${r.account}|${r.thread_id}`)}` });
};

/** Which open tasks belong to which conversation. A task made by itself knows only its message, so the inbox item says the conversation. */
export async function taskThreads(sb: SupabaseClient): Promise<Map<string, { id: string; key: string; title: string }[]>> {
  const { data } = await sb.from("studio_tasks").select("id, key, title, source_ref").like("source_ref", "gmail:%").neq("status", "done").is("archived_at", null).order("created_at", { ascending: false }).limit(500);
  const tasks = (data || []) as any[], out = new Map<string, { id: string; key: string; title: string }[]>();
  if (!tasks.length) return out;
  const { data: items } = await sb.from("studio_inbox_items").select("applied_entity_ref, gmail_account, thread_id").in("applied_entity_ref", tasks.map((t) => `task:${t.id}`)).not("thread_id", "is", null).limit(1000);
  const from = new Map(((items || []) as any[]).map((i) => [String(i.applied_entity_ref).slice(5), `${i.gmail_account}:${i.thread_id}`]));
  for (const t of tasks) { const [, account, thread] = String(t.source_ref).split("#")[0].split(":"), key = from.get(t.id) || `${account}:${thread}`; out.set(key, [...(out.get(key) || []), { id: t.id, key: t.key, title: t.title }]); }
  return out;
}

// ---------------------------------------------------------------------------
// Looking at mail
// ---------------------------------------------------------------------------
function calendarPart(part: any): any | null {
  if (!part) return null;
  if (/^text\/calendar$/i.test(part.mimeType || "") || /^application\/ics$/i.test(part.mimeType || "") || /\.ics$/i.test(part.filename || "")) if (part.body?.data || part.body?.attachmentId) return part;
  for (const p of part.parts || []) { const f = calendarPart(p); if (f) return f; }
  return null;
}
interface LookAt { sb: SupabaseClient; ctx: StudioCtx; account: Account; gmail: GmailClient; own: string[]; thread: string; prev: Smart | null; canModify: boolean; /** The owner pressed the button. */ asked?: boolean; ai: boolean }
async function look(o: LookAt): Promise<Smart | "later" | null> {
  const t = await o.gmail.getThread(o.thread), raw = (t.messages || []).filter((m: any) => !(m.labelIds || []).includes("DRAFT")), list = raw.map(parseMessage);
  const last = list[list.length - 1];
  if (!last) return null;
  const zone = o.ctx.timezone, mine = (m: (typeof list)[number]) => m.labelIds.includes("SENT") || o.own.includes(m.from.email), sent = mine(last), theirs = [...list].reverse().find((m) => !mine(m)) || last;
  const match = matchClientByEmails(o.ctx, [theirs.from.email, ...theirs.to]), { data: k } = await o.sb.from("studio_email_threads").select("client_id, project_id").eq("gmail_account", o.account.email).eq("thread_id", o.thread).maybeSingle();
  const client = (k as any)?.client_id || match?.client.id || null, words = `${last.subject}\n${cleanEmailBody(last.body).slice(0, 4000)}`;
  // A project named in the email, or the only one this client has open.
  const open_ = client ? o.ctx.projects.filter((p) => p.client_id === client && !["lost", "paid", "delivered"].includes(p.status)) : [];
  const project = (k as any)?.project_id || o.prev?.project_id || matchProject(o.ctx, words, { clientId: client })?.id || (open_.length === 1 ? open_[0].id : null), hidden = isConfidential(o.ctx, client, project);
  const base: Partial<Smart> = { message_id: last.id, subject: last.subject.slice(0, 300), who: (theirs.from.name || theirs.from.email).slice(0, 120), who_email: theirs.from.email.slice(0, 200), project_id: project, hidden, message_at: last.internalDate };
  const fresh = !o.prev || o.prev.message_id !== last.id;
  if (fresh) Object.assign(base, sent ? { done_at: stamp(), seen_at: stamp(), reply: false } : { done_at: null, seen_at: last.labelIds.includes("UNREAD") ? null : stamp(), urgent: false, why: null, reply: false });

  // 1. A calendar invite says everything exactly.
  let found: Found | null = null;
  const old = o.asked ? -1 : list.findIndex((m) => m.id === o.prev?.message_id);
  for (let i = raw.length - 1; i > old && !found; i--) {
    const part = calendarPart(raw[i].payload);
    if (!part) continue;
    const ics = part.body.data ? Buffer.from(part.body.data, "base64url").toString("utf8") : part.body.size > 500_000 ? "" : (await o.gmail.getAttachment(raw[i].id, part.body.attachmentId)).toString("utf8"), invite = readInvite(ics, zone);
    if (invite) { found = fromInvite(invite); break; }
  }
  // 2. Otherwise the words, but only when they are worth it.
  if (o.asked || (!found && worthALook(last, o.own, Boolean(o.prev?.state && upcoming(o.prev))))) {
    if (!o.ai) return "later";
    const some = list.slice(-3), said = await lookAtMail({ subject: last.subject, timezone: zone, confidential: hidden, feeNumbers: feeNumbersFor(o.ctx, client), emails: some.map((m) => ({ from: mine(m) ? "Shyam" : m.from.name || m.from.email, sent: onClock(m.internalDate, zone), text: m.body })) }, o.ctx.aiProvider);
    Object.assign(base, { summary: said.summary || null, ...(sent ? {} : { urgent: said.urgent, why: said.urgent ? said.urgent_reason || null : null, reply: said.needs_reply }) });
    if (!found && said.meeting) found = fromLook(said.meeting, some.map((m) => m.body).join("\n"), zone, match?.client.timezone || null);
  }
  const news = merge(o.prev, found, zone), row = await work(async (tx) => {
    const now = (await tx.row(T, "WHERE t.account=? AND t.thread_id=? FOR UPDATE", o.account.email, o.thread)) as Smart | null, patch = { ...base, ...(news?.change || {}) };
    const r = (now ? await tx.change(T, now as any, { ...patch, updated_at: tx.now }) : await tx.insert(T, { id: crypto.randomUUID(), account: o.account.email, thread_id: o.thread, ...patch })) as unknown as Smart;
    if (fresh && !sent && !r.seen_at && Date.parse(last.internalDate) > Date.now() - 12 * HOUR) {
      const at = r.starts_at ? `, ${label(r.starts_at, zone)}` : "";
      if (news?.news && (news.news === "cancelled" || upcoming(r))) await tell(tx, "mail_meeting", `${{ new: r.state === "booked" ? "New meeting" : "Meeting request", moved: "Meeting moved", asks: "They ask to move a meeting", cancelled: "Meeting called off" }[news.news]}: ${r.title}`, news.news === "asks" ? r.note || "" : `${r.who}${at}`, r);
      else if (r.urgent) await tell(tx, "mail_urgent", `Urgent email: ${r.who}`, r.why || r.summary || r.subject || "", r);
    }
    return r;
  });
  if (fresh && !sent && o.canModify && (upcoming(row) || row.urgent) && !last.labelIds.includes("IMPORTANT")) await o.gmail.modifyThread(o.thread, ["IMPORTANT"], []).catch(() => {});
  return row;
}

interface Deps { owner(req: Request, res: Response): Promise<SupabaseClient | null>; accounts(sb: SupabaseClient): Promise<Account[]>; gmailFor(sb: SupabaseClient, a: Account): Promise<GmailClient>; canModify(a: Account): boolean }
const stuck = new Map<string, number>(); // messages the AI could not read; after three tries they are left alone
const QUERY = "newer_than:4d {in:inbox in:sent} -category:promotions -category:social -category:forums -in:chats -in:drafts";
export async function scanMail(sb: SupabaseClient, d: Deps, budget = 45_000): Promise<{ looked: number; waiting: number }> {
  const start = Date.now(), all = await d.accounts(sb), own = all.map((a) => a.email.toLowerCase()), ctx = await loadStudioCtx(sb);
  let looked = 0, waiting = 0, ai = true, slips = 0;
  for (const account of all) {
    try {
      const gmail = (await d.gmailFor(sb, account)).quiet(), [found, unread] = await Promise.all([gmail.listMessageIds(QUERY, 100), gmail.listThreads("is:unread -in:trash -in:spam", 500)]);
      const newest = new Map<string, string>();
      for (const m of found.messages || []) if (!newest.has(m.threadId)) newest.set(m.threadId, m.id);
      const rows = await work((tx) => tx.rows(T, "WHERE t.account=? AND (t.message_at > UTC_TIMESTAMP(6) - INTERVAL 45 DAY OR t.ends_at > UTC_TIMESTAMP(6))", account.email)) as Smart[], known = new Map(rows.map((r) => [r.thread_id, r]));
      // Read in Gmail itself: the marks go here too.
      const still = new Set((unread.threads || []).map((t) => t.id));
      if (still.size < 500) await smartSeen(rows.filter((r) => !r.seen_at && !still.has(r.thread_id) && Date.parse(r.updated_at) < Date.now() - 60e3).map((r) => ({ account: r.account, thread_id: r.thread_id })));
      for (const [thread, message] of newest) {
        const prev = known.get(thread) || null;
        if (prev?.message_id === message) continue;
        if (Date.now() - start > budget || looked >= 40) { waiting++; continue; }
        try {
          const r = await look({ sb, ctx, account, gmail, own, thread, prev, canModify: d.canModify(account), ai: ai && (stuck.get(message) || 0) < 3 });
          if (r === "later" && (stuck.get(message) || 0) >= 3) await work(async (tx) => { const x = (await tx.row(T, "WHERE t.account=? AND t.thread_id=? FOR UPDATE", account.email, thread)) as any; if (x) await tx.change(T, x, { message_id: message, updated_at: tx.now }); else await tx.insert(T, { id: crypto.randomUUID(), account: account.email, thread_id: thread, message_id: message }); });
          else if (r === "later") waiting++; else looked++;
        } catch (e: any) {
          if (e?.busy) { waiting++; break; } // Google wants a pause: the rest waits for the next look
          stuck.set(message, (stuck.get(message) || 0) + 1); waiting++;
          console.warn(`[mail-smart] ${e?.name || "Error"} ${String(e?.code || e?.status || "")}`); // never the email itself
          if (++slips >= 3) ai = false; // the AI is away: invites still go on, words wait for the next look
        }
      }
    } catch (e: any) { console.warn(`[mail-smart] account: ${e?.name || "Error"}`); }
  }
  if (stuck.size > 500) stuck.clear();
  return { looked, waiting };
}

const view = (r: Smart) => ({ ...r, upcoming: upcoming(r), pressing: pressing(r) });
export function registerMailSmart(app: Express, d: Deps) {
  const THREAD = z.object({ account: z.string().email(), thread_id: z.string().regex(/^[\w-]{1,64}$/) });
  const safe = (fn: (sb: SupabaseClient, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    const sb = await d.owner(req, res);
    if (!sb) return;
    try { await fn(sb, req, res); } catch (e: any) { console.error("[mail-smart]", e?.code || e?.name || e?.message); if (!res.headersSent) res.status(e?.status === 404 ? 404 : 502).json({ error: e?.name === "AIUnavailableError" ? "The AI is not available right now. Try again in a minute." : "That did not work. Please try again." }); }
  };
  /** What Today and Mail show: the schedule and urgent mail. Only from our own table, so it is quick. */
  app.get("/api/studio-os/mail/agenda", safe(async (sb, _req, res) => {
    const [all, { data: owed }] = await Promise.all([smartRows(), sb.from("studio_email_threads").select("gmail_account, thread_id").eq("needs_reply", true).eq("last_from", "client").is("archived_at", null).limit(300)]), rows = all.map(view);
    const replies = new Set([...((owed || []) as any[]).map((k) => `${k.gmail_account}:${k.thread_id}`), ...rows.filter((r) => r.reply && !r.done_at).map((r) => `${r.account}:${r.thread_id}`)]).size;
    res.json({ replies, meetings: rows.filter((r) => r.upcoming).sort((a, b) => String(a.starts_at || "9").localeCompare(String(b.starts_at || "9"))).slice(0, 60), urgent: rows.filter((r) => r.pressing && !r.upcoming).sort((a, b) => String(b.message_at).localeCompare(String(a.message_at))).slice(0, 20) });
  }));
  app.post("/api/studio-os/mail/smart/look", safe(async (sb, req, res) => {
    const b = THREAD.safeParse(req.body || {}), all = await d.accounts(sb), account = all.find((a) => a.email === b.data?.account);
    if (!b.success || !account) return res.status(404).json({ error: "Account not connected." });
    const prev = await work((tx) => tx.row(T, "WHERE t.account=? AND t.thread_id=?", account.email, b.data.thread_id)) as Smart | null;
    const r = await look({ sb, ctx: await loadStudioCtx(sb), account, gmail: await d.gmailFor(sb, account), own: all.map((a) => a.email.toLowerCase()), thread: b.data.thread_id, prev, canModify: d.canModify(account), ai: true, asked: true });
    res.json({ smart: r && r !== "later" ? view(r) : null });
  }));
  /** The owner's own words: put it in the schedule, or change it. */
  const plan = THREAD.extend({ title: z.string().trim().min(1).max(160), starts_at: z.string().datetime({ offset: true }), minutes: z.number().int().min(5).max(1440).default(60), place: z.string().trim().max(400).default(""), remind: z.number().int().refine((n) => [10, 30, 60, 180, 1440].includes(n)).default(60), subject: z.string().max(400).optional(), who: z.string().max(200).optional() });
  app.post("/api/studio-os/mail/smart/meeting", safe(async (sb, req, res) => {
    const b = plan.safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Give the meeting a name and a time." });
    if (Date.parse(b.data.starts_at) < Date.now() - 60e3) return res.status(400).json({ error: "Choose a time that is still to come." });
    if (!(await d.accounts(sb)).some((a) => a.email === b.data.account)) return res.status(404).json({ error: "Account not connected." });
    const { account, thread_id, title, minutes, place, remind } = b.data, starts_at = new Date(b.data.starts_at).toISOString(), link = joinLink(place);
    const row = await work(async (tx) => {
      const now = (await tx.row(T, "WHERE t.account=? AND t.thread_id=? FOR UPDATE", account, thread_id)) as Smart | null, moved = !now?.starts_at || Date.parse(now.starts_at) !== Date.parse(starts_at);
      const patch = { state: "booked", source: "owner", title, starts_at, ends_at: new Date(Date.parse(starts_at) + minutes * 60e3).toISOString(), all_day: false, place: link ? null : place || null, link: link || (place ? null : now?.link ?? null), note: null, remind, seen_at: tx.now, ...(moved ? { repeats: null } : {}), ...(moved || remind !== now?.remind ? { told_first: false } : {}), ...(moved ? { told_soon: false } : {}) };
      return (now ? await tx.change(T, now as any, { ...patch, updated_at: tx.now }) : await tx.insert(T, { id: crypto.randomUUID(), account, thread_id, subject: b.data.subject || null, who: b.data.who || null, message_at: tx.now, ...patch })) as unknown as Smart;
    });
    res.json({ smart: view(row) });
  }));
  app.post("/api/studio-os/mail/smart/act", safe(async (_sb, req, res) => {
    const b = z.object({ id: z.string().uuid(), action: z.enum(["confirm", "dismiss", "restore", "done", "undone"]), was: z.enum(["booked", "asked"]).optional() }).safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Invalid request." });
    const row = await work(async (tx) => {
      const r = (await tx.row(T, "WHERE t.id=? FOR UPDATE", b.data.id)) as Smart | null;
      if (!r) return null;
      const a = b.data.action, patch: Partial<Smart> = a === "confirm" ? { state: "booked", note: null, seen_at: tx.now } : a === "dismiss" ? { state: "off", seen_at: tx.now } : a === "restore" ? { state: b.data.was || "booked" } : a === "done" ? { done_at: tx.now, seen_at: tx.now } : { done_at: null, seen_at: null };
      if (a === "confirm" && !r.starts_at) throw Object.assign(new Error("no time"), { code: "NO_TIME" });
      return (await tx.change(T, r as any, { ...patch, updated_at: tx.now })) as unknown as Smart;
    });
    return row ? res.json({ smart: view(row) }) : res.status(404).json({ error: "This is no longer here." });
  }));
  app.all("/api/cron/mail-smart", async (req, res) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized" });
    const sb = getServiceSupabase();
    if (!sb || !ownDatabase()) return res.status(503).json({ error: "Not available." });
    try { res.json({ ok: true, ...(await scanMail(sb, d)) }); } catch (e: any) { console.error("[mail-smart]", e?.code || e?.name); res.status(500).json({ error: "Smart mail failed." }); }
  });
}
