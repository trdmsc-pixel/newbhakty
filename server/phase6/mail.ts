import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { cleanEmailBody, draft as aiDraft } from "../../lib/ai/index.js";
import { extractBearerToken, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";
import { GmailAuthError, GmailClient, parseAddress, refreshAccessToken } from "../phase3/gmail.js";
import { labelNames, mailQuery, registerMailMore, wrapWithFiles, type MailFile } from "./mailMore.js";
import * as later from "./mailLater.js";
import { pressing, registerMailSmart, smartAnswered, smartRows, taskThreads, upcoming, type Smart } from "./mailSmart.js";
import { feeNumbersFor, isConfidential, loadStudioCtx } from "../phase3/studioData.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function owner(req: Request, res: Response): Promise<SupabaseClient | null> {
  const check = await verifyOwnerJwt(extractBearerToken(req));
  if (!check.ok) {
    res.status(401).json({ error: "Owner sign-in required." });
    return null;
  }
  const sb = getServiceSupabase();
  if (!sb) {
    res.status(503).json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured." });
    return null;
  }
  return sb;
}

export interface Account {
  id: string;
  email: string;
  signature_text: string | null;
  signature_html: string | null;
  signature_enabled: boolean;
  granted_scopes: string | null;
}

export async function accounts(sb: SupabaseClient): Promise<Account[]> {
  const { data } = await sb
    .from("studio_gmail_accounts")
    .select("id, email, signature_text, signature_html, signature_enabled, granted_scopes")
    .eq("is_active", true)
    .is("archived_at", null)
    .not("refresh_token_secret_id", "is", null)
    .order("email");
  return (data || []) as Account[];
}

const clientCache = new Map<string, { gmail: GmailClient; exp: number }>();
export async function gmailFor(sb: SupabaseClient, acct: Account): Promise<GmailClient> {
  const hit = clientCache.get(acct.id);
  if (hit && hit.exp > Date.now()) return hit.gmail;
  const { data: token } = await sb.rpc("studio_gmail_get_token", { p_account_id: acct.id });
  if (!token) throw new GmailAuthError("No stored token — reconnect this account.");
  try {
    const gmail = new GmailClient(await refreshAccessToken(String(token)), acct.email);
    clientCache.set(acct.id, { gmail, exp: Date.now() + 40 * 60 * 1000 });
    return gmail;
  } catch (err) {
    if (err instanceof GmailAuthError) {
      await sb.from("studio_gmail_accounts").update({ needs_reconnect: true, last_error: "Reconnect needed" }).eq("id", acct.id);
    }
    throw err;
  }
}

export const canModify = (a: Account) => !a.granted_scopes || /gmail\.modify|mail\.google\.com/.test(a.granted_scopes);
export const canSend = (a: Account) => !a.granted_scopes || /gmail\.send|mail\.google\.com/.test(a.granted_scopes);

export function header(msg: any, name: string): string {
  return (msg?.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || "";
}

function decode(data?: string): string {
  return data ? Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8") : "";
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, text) => (text.replace(/<[^>]+>/g, "").trim() === href ? href : `${text} (${href})`))
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function walk(part: any, acc: { plain: string; html: string; attachments: any[] }) {
  if (!part) return;
  if (part.filename && part.body?.attachmentId) {
    acc.attachments.push({ filename: part.filename, mimeType: part.mimeType, size: part.body.size || 0, attachment_id: part.body.attachmentId });
  } else if (part.mimeType === "text/plain" && part.body?.data && !acc.plain) acc.plain = decode(part.body.data);
  else if (part.mimeType === "text/html" && part.body?.data && !acc.html) acc.html = decode(part.body.data);
  (part.parts || []).forEach((p: any) => walk(p, acc));
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textToHtml = (s: string) =>
  escapeHtml(s)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\n/g, "<br>");

const encodeHeader = (s: string) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const cleanAddr = (s: string) => s.replace(/[\r\n]/g, "").trim();

export function buildMime(opts: {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  html: string;
  inReplyTo?: string;
  references?: string;
  bcc?: string[];
  files?: MailFile[];
}): string {
  const boundary = `sos_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const headers = [
    `From: ${cleanAddr(opts.from)}`,
    `To: ${opts.to.map(cleanAddr).join(", ")}`,
    ...(opts.cc.length ? [`Cc: ${opts.cc.map(cleanAddr).join(", ")}`] : []),
    ...(opts.bcc?.length ? [`Bcc: ${opts.bcc.map(cleanAddr).join(", ")}`] : []),
    `Subject: ${encodeHeader(opts.subject.replace(/[\r\n]/g, " "))}`,
    ...(opts.inReplyTo ? [`In-Reply-To: ${cleanAddr(opts.inReplyTo)}`] : []),
    ...(opts.references || opts.inReplyTo ? [`References: ${cleanAddr(opts.references || opts.inReplyTo || "")}`] : []),
    "MIME-Version: 1.0",
  ];
  const type = `Content-Type: multipart/alternative; boundary="${boundary}"`;
  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(opts.text, "utf8").toString("base64"),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(`<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${opts.html}</div>`, "utf8").toString("base64"),
    `--${boundary}--`,
  ];
  const whole = opts.files?.length ? wrapWithFiles(type, body, opts.files) : [type, "", ...body];
  return Buffer.from([...headers, ...whole].join("\r\n"), "utf8").toString("base64url");
}

/** Resolve the signature to append: an account's signature, the studio default, or none. */
async function signatureFor(sb: SupabaseClient, all: Account[], choice: string, fromAcct: Account): Promise<{ text: string; html: string } | null> {
  if (choice === "none") return null;
  if (choice === "default") {
    const { data } = await sb.from("studio_settings").select("default_signature_text, default_signature_html").limit(1).maybeSingle();
    const text = data?.default_signature_text || "";
    return text ? { text, html: data?.default_signature_html || textToHtml(text) } : null;
  }
  const acct = choice === "account" ? fromAcct : all.find((a) => a.email === choice) || fromAcct;
  if (!acct.signature_enabled || !acct.signature_text) return null;
  return { text: acct.signature_text, html: acct.signature_html || textToHtml(acct.signature_text) };
}

/** Which conversations belong in which smart folder: one rule for the lists, the inbox and the numbers. */
export function bucket(known: any[], smart: Smart[], tasks: Map<string, unknown[]>) {
  const of = <T extends { thread_id: string }>(list: T[], account: string, who: (x: T) => string) => list.filter((x) => who(x) === account).map((x) => x.thread_id), mine = (r: Smart) => r.account;
  const b = {
    needs_reply: (a: string) => [...new Set([...of(known.filter((k) => k.needs_reply && k.last_from === "client"), a, (k: any) => k.gmail_account), ...of(smart.filter((r) => r.reply && !r.done_at), a, mine)])],
    has_task: (a: string) => [...tasks.keys()].filter((k) => k.startsWith(`${a}:`)).map((k) => k.slice(a.length + 1)).filter((t) => /^[\w-]{1,64}$/.test(t)),
    meetings: (a: string) => of(smart.filter((r) => upcoming(r)), a, mine),
    urgent: (a: string) => of(smart.filter((r) => pressing(r)), a, mine),
    any: (a: string, thread: string) => [b.needs_reply, b.has_task, b.meetings, b.urgent].some((f) => f(a).includes(thread)),
  };
  return b;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
/** After an email has gone out: the reply is no longer owed, and the studio's history says so. */
export async function noteSent(sb: SupabaseClient, account: string, threadId: string | null | undefined, subject: string, projectId?: string | null) {
  const now = new Date().toISOString();
  if (threadId) {
    await smartAnswered([{ account, thread_id: threadId }]);
    const { data: th } = await sb.from("studio_email_threads").select("id, reply_owed_task_id").eq("gmail_account", account).eq("thread_id", threadId).maybeSingle();
    if (th) {
      await sb.from("studio_email_threads").update({ needs_reply: false, last_from: "studio", last_message_at: now, draft_id: null, draft_message_id: null }).eq("id", th.id);
      if (th.reply_owed_task_id) await sb.from("studio_tasks").update({ status: "done", completed_at: now }).eq("id", th.reply_owed_task_id);
    } else if (projectId) {
      await sb.from("studio_email_threads").upsert({ gmail_account: account, thread_id: threadId, subject: subject.slice(0, 300), project_id: projectId, last_from: "studio", last_message_at: now, needs_reply: false }, { onConflict: "gmail_account,thread_id" });
    }
  }
  await sb.from("studio_activity_log").insert({ actor: "member", actor_name: "Shyam", entity_type: "email", entity_id: projectId || null, action: `sent email from ${account}: ${subject.slice(0, 120)}` });
}

export function registerMailRoutes(app: Express) {
  later.registerMailLater(app, { owner, accounts, gmailFor, canModify, canSend, noteSent });
  registerMailSmart(app, { owner, accounts, gmailFor, canModify });
  registerMailMore(app, { owner, accounts, gmailFor, canModify });
  app.get("/api/studio-os/mail/accounts", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const list = await accounts(sb);
    const { data: settings } = await sb.from("studio_settings").select("default_signature_text").limit(1).maybeSingle();
    res.json({
      accounts: list.map((a) => ({ id: a.id, email: a.email, can_send: canSend(a), can_modify: canModify(a), has_signature: Boolean(a.signature_enabled && a.signature_text) })),
      default_signature: Boolean(settings?.default_signature_text),
    });
  });

  app.get("/api/studio-os/mail/counts", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    let unreadImportant = 0;
    await Promise.all(
      (await accounts(sb)).map(async (a) => {
        try {
          const r = await (await gmailFor(sb, a)).listThreads("in:inbox is:unread is:important", 50);
          unreadImportant += r.threads?.length || 0;
        } catch {
          /* account needs reconnect — ignore in the count */
        }
      })
    );
    res.json({ unread_important: unreadImportant });
  });

  app.get("/api/studio-os/mail/threads", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const filter = String(req.query.filter || "important");
    const account = typeof req.query.account === "string" ? req.query.account : "";
    const search = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
    // Where to go on from, per account, when "Load more" is pressed.
    let from: Record<string, string> | null = null;
    try { const p = JSON.parse(String(req.query.next || "null")); if (p && typeof p === "object") from = Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === "string" && /^[\w-]{1,200}$/.test(v as string))) as Record<string, string>; } catch { /* first page */ }
    const next: Record<string, string> = {};
    const all = await accounts(sb);
    const targets = (from ? all.filter((a) => from![a.email]) : all).filter((a) => !account || a.email === account);

    // Studio OS enrichment: project/client matches, reply-owed and linked tasks.
    const { data: known } = await sb
      .from("studio_email_threads")
      .select("gmail_account, thread_id, client_id, project_id, needs_reply, last_from, reply_owed_task_id, summary")
      .in("gmail_account", targets.map((t) => t.email).length ? targets.map((t) => t.email) : ["-"])
      .order("last_message_at", { ascending: false });
    const knownMap = new Map((known || []).map((k: any) => [`${k.gmail_account}:${k.thread_id}`, k]));
    const [tasks, smart] = await Promise.all([taskThreads(sb), smartRows()]), smartOf = new Map(smart.map((r) => [`${r.account}:${r.thread_id}`, r]));
    const taskFor = (acct: string, threadId: string) => tasks.get(`${acct}:${threadId}`) || [];
    const owed = bucket(known || [], smart, tasks);
    const { data: projects } = await sb.from("studio_projects").select("id, code, emoji, title");
    const projectById = new Map((projects || []).map((p: any) => [p.id, p]));

    const set = await later.open(), aside = filter === "snoozed" || filter === "scheduled";
    const opening = filter === "all" && !search && !from;
    const out: any[] = [];
    const errors: string[] = [];
    let busy = false; // Google asked for a pause: the page looks again by itself in a minute
    await Promise.all(
      targets.map(async (a) => {
        try {
          const gmail = await gmailFor(sb, a);
          let ids: string[] = [], saved = false;
          const mine = set.filter((l) => l.account === a.email);
          if (aside) ids = mine.filter((l) => l.status !== "done" && l.kind === (filter === "snoozed" ? "snooze" : "send")).map((l) => l.thread_id);
          else if (filter === "needs_reply" || filter === "has_task" || filter === "meetings") ids = owed[filter](a.email).slice(0, 60);
          else try {
            const names = await labelNames(a.id, gmail);
            const q = mailQuery(filter, search, names);
            if (q === null) return; // a label this account does not have
            const found = await gmail.listThreads(q, 25, from?.[a.email]);
            ids = (found.threads || []).map((t) => t.id);
            // A conversation that came back belongs near the top, however old its last email is.
            if (!from && !search && ["all", "important", "unread"].includes(filter)) ids = [...new Set([...mine.filter((l) => l.status === "done").map((l) => l.thread_id), ...ids])];
            // The inbox opens with everything unread, also what is older than its first page.
            if (opening) ids = [...new Set([...((await gmail.listThreads("in:inbox is:unread", 25)).threads || []).map((t) => t.id), ...ids])];
            // ...and with everything the other folders hold, so nothing is only there.
            if (opening) ids = [...new Set([...ids, ...[...owed.meetings(a.email), ...owed.urgent(a.email), ...owed.needs_reply(a.email), ...owed.has_task(a.email)].slice(0, 40)])];
            if (filter === "important" && !search && !from) ids = [...new Set([...owed.meetings(a.email), ...owed.urgent(a.email), ...ids])];
            if (found.nextPageToken) next[a.email] = found.nextPageToken;
            if (!from && !search) gmail.keepList(filter, ids);
          } catch (e: any) {
            // Google does not answer: the mail as it was last seen is better than an empty page.
            const last = e instanceof GmailAuthError || from || search ? null : await gmail.savedList(filter);
            if (!last) throw e;
            ids = last; saved = true; busy = true;
            errors.push(`${a.email}: ${e?.busy ? "Google asked for a short pause" : "Gmail did not answer"}, so this is the mail as last seen. New mail comes in about a minute`);
          }
          const metas: any[] = []; let lost = 0;
          // A few at a time and once more after a pause: Gmail refuses too many questions at once, and an email must not go missing for that.
          const read = async (id: string) => {
            if (saved) return gmail.lastKnown(id);
            try { return await gmail.getThreadSummary(id); } catch (e: any) {
              if (e?.status === 404) return null;
              if (!e?.busy) { await new Promise((r) => setTimeout(r, 900)); const again = await gmail.getThreadSummary(id).catch(() => null); if (again) return again; } else busy = true;
              const last = await gmail.lastKnown(id); if (!last) lost++; return last;
            }
          };
          for (let i = 0; i < ids.length; i += 15) metas.push(...(await Promise.all(ids.slice(i, i + 15).map(read))));
          if (lost) errors.push(busy ? `${a.email}: ${lost} more come in about a minute` : `${a.email}: ${lost} did not load. Press Refresh`);
          for (const t of metas) {
            if (!t) continue;
            const msgs = t.messages || [];
            const last = msgs[msgs.length - 1];
            const first = msgs[0];
            const labels = new Set<string>(msgs.flatMap((m: any) => m.labelIds || []));
            const back = mine.find((l) => l.thread_id === t.id && l.status === "done"), wait = mine.find((l) => l.thread_id === t.id && l.status !== "done" && (!aside || l.kind === (filter === "snoozed" ? "snooze" : "send")));
            if (back && ["all", "important", "unread"].includes(filter) && !search && (!labels.has("INBOX") || (filter === "unread" && !labels.has("UNREAD")))) continue;
            const k: any = knownMap.get(`${a.email}:${t.id}`), s = smartOf.get(`${a.email}:${t.id}`), answered = (last?.labelIds || []).includes("SENT");
            if (["needs_reply", "has_task", "meetings", "important", "all"].includes(filter) && !search && (labels.has("TRASH") || labels.has("SPAM"))) continue;
            if (filter === "needs_reply" && answered) continue; // answered in Gmail itself
            // Put away by hand stays away, until something new arrives in it.
            if ((filter === "all" || filter === "important") && !search && !back && !labels.has("INBOX") && !(owed.any(a.email, t.id) && labels.has("UNREAD"))) continue;
            const project = k?.project_id ? projectById.get(k.project_id) : null;
            const from = parseAddress(header(last, "From"));
            out.push({
              account: a.email,
              thread_id: t.id,
              subject: header(first, "Subject") || "(no subject)",
              from_name: from.name || from.email,
              from_email: from.email,
              snippet: (last?.snippet || "").slice(0, 200),
              date: last?.internalDate ? new Date(Number(last.internalDate)).toISOString() : null,
              unread: labels.has("UNREAD"),
              top: opening && labels.has("UNREAD"),
              important: labels.has("IMPORTANT"),
              starred: labels.has("STARRED"),
              draft: labels.has("DRAFT"),
              labels: (await labelNames(a.id, gmail).catch(() => [])).filter((l) => labels.has(l.id)).map((l) => l.name),
              to_name: labels.has("SENT") || labels.has("DRAFT") ? parseAddress(header(last, "To").split(",")[0]).name || parseAddress(header(last, "To").split(",")[0]).email : "",
              message_count: msgs.length,
              needs_reply: !answered && Boolean((k?.needs_reply && k?.last_from === "client") || (s?.reply && !s.done_at)),
              smart: s ? { ...s, upcoming: upcoming(s), pressing: pressing(s) } : null,
              project: project ? { id: project.id, code: project.code, emoji: project.emoji } : null,
              tasks: taskFor(a.email, t.id),
              later: wait ? { id: wait.id, kind: wait.kind, due_at: wait.due_at, draft_id: wait.draft_id } : null,
              came_back: back && !wait ? back.due_at : null,
            });
          }
        } catch (err: any) {
          if (err?.busy) busy = true;
          errors.push(`${a.email}: ${err instanceof GmailAuthError ? "reconnect needed" : err?.message || "failed"}`);
        }
      })
    );
    const at = (x: any) => (x.came_back && x.came_back > (x.date || "") ? x.came_back : x.date || "");
    out.sort(filter === "meetings" ? (x, y) => String(x.smart?.starts_at || "9").localeCompare(String(y.smart?.starts_at || "9")) : aside ? (x, y) => String(x.later?.due_at).localeCompare(String(y.later?.due_at)) : (x, y) => Number(y.top) - Number(x.top) || at(y).localeCompare(at(x)));
    res.json({ threads: out, errors, busy, next: Object.keys(next).length ? next : null });
  });

  app.get("/api/studio-os/mail/thread/:threadId", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const acct = (await accounts(sb)).find((a) => a.email === req.query.account);
    if (!acct) return res.status(404).json({ error: "Account not connected." });
    try {
      const t = await (await gmailFor(sb, acct)).getThread(req.params.threadId);
      const messages = (t.messages || []).map((m: any) => {
        const acc = { plain: "", html: "", attachments: [] as any[] };
        walk(m.payload, acc);
        const text = acc.plain || htmlToText(acc.html);
        return {
          id: m.id,
          message_id_header: header(m, "Message-ID"),
          references: header(m, "References"),
          from: parseAddress(header(m, "From")),
          to: header(m, "To"),
          cc: header(m, "Cc"),
          date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
          subject: header(m, "Subject"),
          // Plain text only — never raw HTML — so nothing from an email can run in Studio OS.
          text: text.slice(0, 50_000),
          attachments: acc.attachments,
          unread: (m.labelIds || []).includes("UNREAD"),
          sent: (m.labelIds || []).includes("SENT"),
          draft: (m.labelIds || []).includes("DRAFT"),
          has_html: Boolean(acc.html),
          unsubscribe: (header(m, "List-Unsubscribe").match(/<(https:\/\/[^>\s]+)>/) || [])[1] || null,
        };
      });
      const labels = new Set<string>((t.messages || []).flatMap((m: any) => m.labelIds || []));
      res.json({ thread_id: t.id, account: acct.email, important: labels.has("IMPORTANT"), unread: labels.has("UNREAD"), starred: labels.has("STARRED"), in_inbox: labels.has("INBOX"), in_trash: labels.has("TRASH"), in_spam: labels.has("SPAM"),
        labels: (await labelNames(acct.id, await gmailFor(sb, acct))).filter((l) => labels.has(l.id)).map((l) => l.name), messages, smart: ((s) => (s ? { ...s, upcoming: upcoming(s), pressing: pressing(s) } : null))((await smartRows()).find((r) => r.account === acct.email && r.thread_id === t.id)) });
    } catch (err: any) {
      res.status(err?.status === 404 ? 404 : 502).json({ error: err?.message || "Could not load thread." });
    }
  });

  // Attachment download. Vercel caps responses at ~4.5 MB, so large files are
  // served in 4 MB parts (?part=0,1,…); the browser joins them into one file.
  const PART = 4_000_000;
  const attCache = new Map<string, { buf: Buffer; exp: number }>();
  app.get("/api/studio-os/mail/attachment", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const q = z
      .object({ account: z.string().email(), message_id: z.string().regex(/^[\w-]{6,64}$/), attachment_id: z.string().regex(/^[\w-]{6,2000}$/), part: z.coerce.number().int().min(0).max(40).optional() })
      .safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: "Invalid attachment request." });
    const acct = (await accounts(sb)).find((a) => a.email === q.data.account);
    if (!acct) return res.status(404).json({ error: "Account not connected." });
    try {
      const key = `${acct.id}:${q.data.message_id}:${q.data.attachment_id}`;
      let hit = attCache.get(key);
      if (!hit || hit.exp < Date.now()) {
        hit = { buf: await (await gmailFor(sb, acct)).getAttachment(q.data.message_id, q.data.attachment_id), exp: Date.now() + 5 * 60_000 };
        if (attCache.size > 6) attCache.clear();
        attCache.set(key, hit);
      }
      const total = Math.max(1, Math.ceil(hit.buf.length / PART));
      const part = q.data.part || 0;
      if (part >= total) return res.status(416).json({ error: "No such part." });
      res.set("Content-Type", "application/octet-stream");
      res.set("Cache-Control", "private, no-store");
      res.set("X-Total-Parts", String(total));
      res.set("X-Total-Bytes", String(hit.buf.length));
      res.set("Access-Control-Expose-Headers", "X-Total-Parts, X-Total-Bytes");
      return res.send(hit.buf.subarray(part * PART, (part + 1) * PART));
    } catch (err: any) {
      return res.status(err?.status === 404 ? 404 : 502).json({ error: err?.message || "Couldn't download the attachment." });
    }
  });

  const sendSchema = z.object({
    account: z.string().email(),
    to: z.array(z.string().trim().email()).max(20),
    cc: z.array(z.string().trim().email()).max(20).default([]),
    bcc: z.array(z.string().trim().email()).max(20).default([]),
    /** New files from this device, and files already in Gmail to take along (forwarding, or a draft's own). */
    files: z.array(z.object({ filename: z.string().min(1).max(200), mimeType: z.string().max(120).default("application/octet-stream"), data: z.string().max(34_000_000) })).max(20).default([]),
    carry: z.array(z.object({ message_id: z.string().regex(/^[\w-]{6,64}$/), attachment_id: z.string().regex(/^[\w-]{6,2000}$/), filename: z.string().min(1).max(200), mimeType: z.string().max(120).default("application/octet-stream") })).max(20).default([]),
    draft_id: z.string().regex(/^[\w-]{1,64}$/).optional(),
    subject: z.string().trim().max(300).default(""),
    body: z.string().max(50_000),
    thread_id: z.string().max(64).optional(),
    in_reply_to: z.string().max(500).optional(),
    references: z.string().max(4000).optional(),
    signature: z.string().max(200).default("account"), // "account" | "default" | "none" | <account email>
    mode: z.enum(["send", "draft", "later"]).default("send"),
    project_id: z.string().uuid().optional(),
    send_at: later.WHEN.optional(),
  });
  app.post("/api/studio-os/mail/send", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const parsed = sendSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: "Check the recipients and message." });
    const b = parsed.data;
    if (b.mode === "later" && !later.soonEnough(b.send_at)) return res.status(400).json({ error: "Choose a time from one minute to one year from now." });
    if (b.mode !== "draft" && !b.to.length) return res.status(400).json({ error: "Add at least one recipient." });
    const all = await accounts(sb);
    const acct = all.find((a) => a.email === b.account);
    if (!acct) return res.status(404).json({ error: "Account not connected." });
    if (b.mode !== "draft" && !canSend(acct)) return res.status(403).json({ error: "Reconnect this account to allow sending (new Gmail permission)." });

    // This draft may be waiting for its time: from here on only the new version counts.
    let old: later.Later | null = null;
    if (b.draft_id) try { old = await later.stopSending(acct.email, b.draft_id); } catch (e: any) { return res.status(409).json({ error: e?.message || "This email could not be changed." }); }

    const sig = await signatureFor(sb, all, b.signature, acct);
    const text = sig ? `${b.body.trimEnd()}\n\n--\n${sig.text}` : b.body;
    const html = sig ? `${textToHtml(b.body.trimEnd())}<br><br><div style="color:#5F6672">--<br>${sig.html}</div>` : textToHtml(b.body);
    const subject = b.thread_id && b.in_reply_to && b.subject && !/^(re|fwd?):/i.test(b.subject) ? `Re: ${b.subject}` : b.subject;

    try {
      const gmail = await gmailFor(sb, acct);
      const files: MailFile[] = b.files.map((f) => ({ filename: f.filename, mimeType: f.mimeType, data: Buffer.from(f.data, "base64") }));
      for (const c of b.carry) files.push({ filename: c.filename, mimeType: c.mimeType, data: await gmail.getAttachment(c.message_id, c.attachment_id) });
      if (files.reduce((n, f) => n + f.data.length, 0) > 24_000_000) return res.status(413).json({ error: "Attachments are over 24 MB. Share a Drive link instead." });
      const raw = buildMime({ from: acct.email, to: b.to, cc: b.cc, bcc: b.bcc, subject, text, html, inReplyTo: b.in_reply_to, references: b.references, files });
      const result = b.mode !== "send" ? await gmail.draftRaw(raw, b.thread_id) : await gmail.sendRaw(raw, b.thread_id);
      const due = b.mode === "later" ? await later.sendAt({ account: acct.email, thread_id: result?.message?.threadId || b.thread_id || "", draft_id: result.id, subject, project_id: b.project_id || null, due_at: b.send_at! }) : null;
      old = null;
      // The new copy is safe in Gmail; only now does the old draft go.
      if (b.draft_id) await gmail.deleteDraft(b.draft_id).catch(() => {});
      if (b.mode === "send") await noteSent(sb, acct.email, b.thread_id || result?.threadId, subject, b.project_id);
      res.json({ ok: true, mode: b.mode, later: due, thread_id: result?.threadId || result?.message?.threadId || b.thread_id || null });
    } catch (err: any) {
      if (old) await later.goOn(old.id).catch(() => {}); // nothing changed: the earlier version still goes at its time
      res.status(502).json({ error: err?.message || "Gmail send failed." });
    }
  });

  // AI draft for Quick Reply — returns text only; never sends or saves.
  app.post("/api/studio-os/mail/ai-draft", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const body = z.object({ account: z.string().email(), thread_id: z.string().max(64) }).safeParse(req.body || {});
    if (!body.success) return res.status(400).json({ error: "Invalid request." });
    const acct = (await accounts(sb)).find((a) => a.email === body.data.account);
    if (!acct) return res.status(404).json({ error: "Account not connected." });
    try {
      const t = await (await gmailFor(sb, acct)).getThread(body.data.thread_id);
      const inbound = [...(t.messages || [])].reverse().find((m: any) => !(m.labelIds || []).includes("SENT")) || t.messages?.[t.messages.length - 1];
      const acc = { plain: "", html: "", attachments: [] as any[] };
      walk(inbound?.payload, acc);
      const ctx = await loadStudioCtx(sb);
      const { data: k } = await sb.from("studio_email_threads").select("client_id, project_id").eq("gmail_account", acct.email).eq("thread_id", body.data.thread_id).maybeSingle();
      const project = ctx.projects.find((p) => p.id === k?.project_id);
      const from = parseAddress(header(inbound, "From"));
      const text = await aiDraft(
        {
          contactName: from.name || from.email,
          clientName: ctx.clients.find((c) => c.id === k?.client_id)?.name,
          subject: header(inbound, "Subject"),
          lastMessage: cleanEmailBody(acc.plain || htmlToText(acc.html)),
          projectContext: project ? `${project.code} — ${project.title}; status ${project.status}${project.forecast_date ? `; forecast ${project.forecast_date}` : ""}` : undefined,
          confidential: isConfidential(ctx, k?.client_id, k?.project_id),
          feeNumbers: feeNumbersFor(ctx, k?.client_id),
        },
        ctx.aiProvider
      );
      // Signature is appended at send time — strip any sign-off line the model adds after "Shyam".
      res.json({ text: text.replace(/\n+Shyam\s*$/i, "").trim() });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || "AI draft failed." });
    }
  });
}


/**
 * Create a Gmail draft (never sends). Used by the Copilot.
 * If thread_id is given, replies in-thread to the last inbound sender.
 */
export async function createDraftForCopilot(
  sb: SupabaseClient,
  o: { account?: string; thread_id?: string; to?: string[]; cc?: string[]; subject?: string; body: string; signature?: string }
): Promise<{ account: string; draft_id: string; thread_id?: string; to: string[]; subject: string }> {
  const all = await accounts(sb);
  let acct = all.find((a) => a.email === o.account);
  if (!acct && o.thread_id) {
    const { data: k } = await sb.from("studio_email_threads").select("gmail_account").eq("thread_id", o.thread_id).limit(1).maybeSingle();
    acct = all.find((a) => a.email === k?.gmail_account);
  }
  acct = acct || all.find((a) => a.email.startsWith("studio@")) || all[0];
  if (!acct) throw new Error("No Gmail account connected.");
  const gmail = await gmailFor(sb, acct);

  let to = o.to || [];
  let subject = o.subject || "";
  let inReplyTo: string | undefined;
  let references: string | undefined;
  if (o.thread_id) {
    const t = await gmail.getThread(o.thread_id);
    const msgs = t.messages || [];
    const inbound = [...msgs].reverse().find((x: any) => !(x.labelIds || []).includes("SENT")) || msgs[msgs.length - 1];
    if (!to.length && inbound) to = [parseAddress(header(inbound, "From")).email];
    if (!subject) subject = header(inbound, "Subject") || "";
    if (subject && !/^re:/i.test(subject)) subject = `Re: ${subject}`;
    inReplyTo = header(inbound, "Message-ID") || undefined;
    references = [header(inbound, "References"), inReplyTo].filter(Boolean).join(" ") || undefined;
  }
  if (!to.length) throw new Error("No recipient for the draft.");
  const sig = await signatureFor(sb, all, o.signature || "account", acct);
  const text = sig ? `${o.body.trimEnd()}\n\n--\n${sig.text}` : o.body;
  const html = sig ? `${textToHtml(o.body.trimEnd())}<br><br><div style="color:#5F6672">--<br>${sig.html}</div>` : textToHtml(o.body);
  const raw = buildMime({ from: acct.email, to, cc: o.cc || [], subject, text, html, inReplyTo, references });
  const res = await gmail.draftRaw(raw, o.thread_id);
  return { account: acct.email, draft_id: res.id, thread_id: o.thread_id, to, subject };
}

export async function deleteDraftForCopilot(sb: SupabaseClient, account: string, draftId: string) {
  const acct = (await accounts(sb)).find((a) => a.email === account);
  if (!acct) return;
  await (await gmailFor(sb, acct)).deleteDraft(draftId);
}
