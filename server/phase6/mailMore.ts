/** Mail beyond reading and replying: folders, labels, stars, trash, spam, many at once, drafts, attachments, the original look. */
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { type GmailClient } from "../phase3/gmail.js";
import * as later from "./mailLater.js";
import { smartAnswered, smartRows, smartSeen, taskThreads } from "./mailSmart.js";
import { bucket, walk, header, htmlToText, type Account } from "./mail.js";

export interface MailFile { filename: string; mimeType: string; data: Buffer }
export interface MailLabel { id: string; name: string }
interface Deps {
  owner(req: Request, res: Response): Promise<SupabaseClient | null>;
  accounts(sb: SupabaseClient): Promise<Account[]>;
  gmailFor(sb: SupabaseClient, a: Account): Promise<GmailClient>;
  canModify(a: Account): boolean;
}

const FOLDERS: Record<string, string> = {
  important: "in:inbox is:important", unread: "in:inbox is:unread", all: "in:inbox", starred: "is:starred", sent: "in:sent", drafts: "in:drafts",
  archive: "-in:inbox -in:sent -in:drafts -in:spam -in:trash", everything: "", spam: "in:spam", trash: "in:trash",
};
/** Folder + typed words → a Gmail search. A search looks everywhere, not only in the inbox. null = this account has no such label. */
export function mailQuery(filter: string, search: string, labels: MailLabel[]): string | null {
  if (filter.startsWith("label:")) {
    const name = filter.slice(6);
    if (!labels.some((l) => l.name === name)) return null;
    return [`label:"${name.replace(/"/g, "")}"`, search].filter(Boolean).join(" ");
  }
  const base = FOLDERS[filter] ?? FOLDERS.all;
  return [search && base.startsWith("in:inbox") ? "" : base, search].filter(Boolean).join(" ");
}

const labelCache = new Map<string, { at: number; list: MailLabel[] }>();
/** The labels a person made (not Gmail's own), kept for five minutes. */
export async function labelNames(accountId: string, gmail: GmailClient): Promise<MailLabel[]> {
  const hit = labelCache.get(accountId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.list;
  const answer = await gmail.labels().catch(() => null);
  if (!answer) return hit?.list || []; // no answer is not "no labels"
  const list = (answer.labels || []).filter((l) => l.type === "user").map((l) => ({ id: l.id, name: l.name }));
  labelCache.set(accountId, { at: Date.now(), list });
  return list;
}

const safeName = (s: string) => s.replace(/[\r\n"\\/]/g, "_").slice(0, 180);
/** Puts the written part and the files into one multipart/mixed body. */
export function wrapWithFiles(type: string, body: string[], files: MailFile[]): string[] {
  const b = `sosf_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return [
    `Content-Type: multipart/mixed; boundary="${b}"`, "", `--${b}`, type, "", ...body,
    ...files.flatMap((f) => {
      const n = safeName(f.filename), mime = /^[\w.+-]+\/[\w.+-]+$/.test(f.mimeType) ? f.mimeType : "application/octet-stream";
      const ascii = /^[\x20-\x7E]*$/.test(n);
      return [`--${b}`, `Content-Type: ${mime}`, `Content-Disposition: attachment; ${ascii ? `filename="${n}"` : `filename*=UTF-8''${encodeURIComponent(n)}`}`, "Content-Transfer-Encoding: base64", "", (f.data.toString("base64").match(/.{1,76}/g) || [""]).join("\r\n")];
    }),
    `--${b}--`,
  ];
}

export const ACTIONS: Record<string, [string[], string[]]> = {
  read: [[], ["UNREAD"]], unread: [["UNREAD"], []], important: [["IMPORTANT"], []], unimportant: [[], ["IMPORTANT"]],
  star: [["STARRED"], []], unstar: [[], ["STARRED"]], archive: [[], ["INBOX"]], inbox: [["INBOX"], ["SPAM"]], spam: [["SPAM"], ["INBOX"]], notspam: [["INBOX"], ["SPAM"]],
};
const THREAD = z.string().regex(/^[\w-]{1,64}$/);

/** The inline pictures of an email (cid:…) with where to get them. */
function inlineParts(part: any, out: { cid: string; id: string; mime: string; size: number }[] = []) {
  const cid = (part?.headers || []).find((h: any) => String(h.name).toLowerCase() === "content-id")?.value;
  if (cid && part.body?.attachmentId && /^image\/(png|jpe?g|gif|webp)$/i.test(part.mimeType || "")) out.push({ cid: String(cid).replace(/[<>]/g, ""), id: part.body.attachmentId, mime: part.mimeType, size: part.body.size || 0 });
  (part?.parts || []).forEach((p: any) => inlineParts(p, out));
  return out;
}

export function registerMailMore(app: Express, { owner, accounts, gmailFor, canModify }: Deps) {
  const account = async (sb: SupabaseClient, email: unknown, res: Response) => {
    const a = (await accounts(sb)).find((x) => x.email === email);
    if (!a) res.status(404).json({ error: "Account not connected." });
    return a;
  };

  /** The folder column: labels of every account and how many conversations are unread. */
  app.get("/api/studio-os/mail/folders", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const only = typeof req.query.account === "string" ? req.query.account : "";
    const unread: Record<string, number> = {}, labels = new Map<string, { name: string; unread: number; accounts: string[] }>();
    const [{ data: known }, smart, tasks] = await Promise.all([sb.from("studio_email_threads").select("gmail_account, thread_id, needs_reply, last_from").eq("needs_reply", true).eq("last_from", "client"), smartRows(), taskThreads(sb)]), b = bucket(known || [], smart, tasks);
    await Promise.all((await accounts(sb)).filter((a) => !only || a.email === only).map(async (a) => {
      try {
        const gmail = await gmailFor(sb, a);
        // How many in each smart folder nobody has opened yet.
        const [fresh, vital] = await Promise.all([gmail.listThreads("is:unread -in:trash -in:spam", 500), gmail.listThreads("in:inbox is:unread is:important", 100)].map((p) => p.then((r) => new Set((r.threads || []).map((t) => t.id)), () => new Set<string>())));
        for (const f of ["needs_reply", "has_task", "meetings"] as const) unread[f] = (unread[f] || 0) + b[f](a.email).filter((t) => fresh.has(t)).length;
        unread.important = (unread.important || 0) + new Set([...vital, ...[...b.meetings(a.email), ...b.urgent(a.email)].filter((t) => fresh.has(t))]).size;
        const mine = (await labelNames(a.id, gmail)).slice(0, 40);
        const [inbox, spam, drafts, ...rest] = await Promise.all([gmail.label("INBOX"), gmail.label("SPAM"), gmail.label("DRAFT"), ...mine.map((l) => gmail.label(l.id).catch(() => null))]);
        unread.all = (unread.all || 0) + (inbox.threadsUnread || 0);
        unread.spam = (unread.spam || 0) + (spam.threadsUnread || 0);
        unread.drafts = (unread.drafts || 0) + (drafts.threadsTotal || 0);
        mine.forEach((l, i) => {
          const e = labels.get(l.name) || { name: l.name, unread: 0, accounts: [] };
          e.unread += rest[i]?.threadsUnread || 0; e.accounts.push(a.email); labels.set(l.name, e);
        });
      } catch { /* an account that needs a new sign-in shows in the list itself */ }
    }));
    for (const l of await later.open()) if (l.status !== "done" && (!only || l.account === only)) { const k = l.kind === "snooze" ? "snoozed" : "scheduled"; unread[k] = (unread[k] || 0) + 1; }
    res.json({ unread, labels: [...labels.values()].sort((a, b) => a.name.localeCompare(b.name)) });
  });

  app.post("/api/studio-os/mail/label", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const b = z.object({ account: z.string().email(), name: z.string().trim().min(1).max(80) }).safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Give the label a name." });
    const a = await account(sb, b.data.account, res);
    if (!a) return;
    try { await (await gmailFor(sb, a)).createLabel(b.data.name); labelCache.delete(a.id); res.json({ ok: true }); }
    catch (err: any) { res.status(502).json({ error: err?.message || "Could not create the label." }); }
  });

  /** One action on one or many conversations. Nothing is ever deleted for good: trash can be undone for 30 days. */
  const modify = z.object({
    account: z.string().email().optional(), thread_id: THREAD.optional(),
    threads: z.array(z.object({ account: z.string().email(), thread_id: THREAD })).max(100).optional(),
    action: z.enum(["read", "unread", "important", "unimportant", "star", "unstar", "archive", "inbox", "spam", "notspam", "trash", "untrash", "label", "unlabel"]),
    label: z.string().trim().min(1).max(200).optional(),
  });
  app.post("/api/studio-os/mail/modify", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const b = modify.safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Invalid request." });
    const { action, label } = b.data;
    const list = b.data.threads?.length ? b.data.threads : b.data.account && b.data.thread_id ? [{ account: b.data.account, thread_id: b.data.thread_id }] : [];
    if (!list.length || ((action === "label" || action === "unlabel") && !label)) return res.status(400).json({ error: "Invalid request." });
    const all = await accounts(sb);
    if (list.some((t) => !all.some((a) => a.email === t.account))) return res.status(404).json({ error: "Account not connected." });
    const shut = all.find((a) => !canModify(a) && list.some((t) => t.account === a.email));
    if (shut) return res.status(403).json({ error: "Reconnect this account to allow read/archive changes (new Gmail permission)." });
    // Before a conversation goes to the trash, an email waiting in it must stop: Gmail could still send it.
    if (action === "trash") try { await later.forget(list, true); } catch (e: any) { return res.status(409).json({ error: e?.message || "Please try again in a minute." }); }
    let failed = 0, why = "";
    await Promise.all(all.map(async (a) => {
      const mine = list.filter((t) => t.account === a.email);
      if (!mine.length) return;
      try {
        const gmail = await gmailFor(sb, a);
        let change = ACTIONS[action];
        if (action === "label" || action === "unlabel") {
          let id = (await labelNames(a.id, gmail)).find((l) => l.name === label)?.id;
          if (!id && action === "label") { id = (await gmail.createLabel(label!)).id; labelCache.delete(a.id); }
          if (!id) return;
          change = action === "label" ? [[id], []] : [[], [id]];
        }
        for (let i = 0; i < mine.length; i += 10) {
          const done = await Promise.allSettled(mine.slice(i, i + 10).map((t) => (action === "trash" ? gmail.trashThread(t.thread_id) : action === "untrash" ? gmail.untrashThread(t.thread_id) : gmail.modifyThread(t.thread_id, change[0], change[1]))));
          for (const d of done) if (d.status === "rejected") { failed++; why = d.reason?.message || why; }
        }
      } catch (err: any) { failed += mine.length; why = err?.message || why; }
    }));
    if (["archive", "inbox", "spam"].includes(action)) await later.forget(list, false).catch(() => {}); // moved by hand: no longer put aside
    if (action === "read") await smartSeen(list);
    if (action === "unimportant" || action === "trash" || action === "spam") await smartAnswered(list);
    if (failed) console.warn(`[mail] Gmail refused "${action}" for ${failed}: ${why.slice(0, 160)}`);
    if (failed === list.length) return res.status(502).json({ error: why || "Gmail update failed." });
    res.json({ ok: true, changed: list.length - failed, failed });
  });

  /** The email as its sender designed it. The page shows it in a locked frame: no scripts, and no outside pictures until asked. */
  app.get("/api/studio-os/mail/html", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    if (!/^[\w-]{6,64}$/.test(String(req.query.message_id))) return res.status(400).json({ error: "Invalid request." });
    const a = await account(sb, req.query.account, res);
    if (!a) return;
    try {
      const gmail = await gmailFor(sb, a), m = await gmail.getMessage(String(req.query.message_id)), acc = { plain: "", html: "", attachments: [] as any[] };
      walk(m.payload, acc);
      let html = acc.html.slice(0, 2_000_000), budget = 6_000_000;
      for (const p of inlineParts(m.payload)) {
        if (!html.includes(`cid:${p.cid}`) || p.size > budget) continue;
        budget -= p.size;
        const data = await gmail.getAttachment(m.id, p.id).catch(() => null);
        if (data) html = html.split(`cid:${p.cid}`).join(`data:${p.mime};base64,${data.toString("base64")}`);
      }
      res.set("Cache-Control", "private, no-store").json({ html });
    } catch (err: any) { res.status(err?.status === 404 ? 404 : 502).json({ error: err?.message || "Could not load the email." }); }
  });

  /** An unfinished email, ready to go on writing. */
  app.get("/api/studio-os/mail/draft", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    if (!THREAD.safeParse(req.query.thread_id).success) return res.status(400).json({ error: "Invalid request." });
    const a = await account(sb, req.query.account, res);
    if (!a) return;
    try {
      const gmail = await gmailFor(sb, a), one = THREAD.safeParse(req.query.draft_id);
      const d = one.success ? await gmail.getDraft(one.data).catch((e: any) => { if (e?.status === 404) return null; throw e; }) : await gmail.draftOf(String(req.query.thread_id));
      if (!d) return res.status(404).json({ error: "This draft is no longer in Gmail." });
      const m = d.message, acc = { plain: "", html: "", attachments: [] as any[] };
      walk(m.payload, acc);
      res.json({
        draft_id: d.id, thread_id: m.threadId, later: (await later.open()).find((l) => l.kind === "send" && l.draft_id === d.id && l.account === a.email) || null, to: header(m, "To"), cc: header(m, "Cc"), bcc: header(m, "Bcc"), subject: header(m, "Subject"), body: (acc.plain || htmlToText(acc.html)).slice(0, 50_000),
        in_reply_to: header(m, "In-Reply-To"), references: header(m, "References"),
        carry: acc.attachments.filter((x) => x.attachment_id).map((x) => ({ message_id: m.id, attachment_id: x.attachment_id, filename: x.filename, mimeType: x.mimeType, size: x.size })),
      });
    } catch (err: any) { res.status(502).json({ error: err?.message || "Could not open the draft." }); }
  });

  app.post("/api/studio-os/mail/draft-delete", async (req, res) => {
    const sb = await owner(req, res);
    if (!sb) return;
    const b = z.object({ account: z.string().email(), draft_id: THREAD }).safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Invalid request." });
    const a = await account(sb, b.data.account, res);
    if (!a) return;
    try { await later.stopSending(a.email, b.data.draft_id); await (await gmailFor(sb, a)).deleteDraft(b.data.draft_id); res.json({ ok: true }); }
    catch (err: any) { res.status(502).json({ error: err?.message || "Could not discard the draft." }); }
  });
}
