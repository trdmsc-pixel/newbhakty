/**
 * Mail for later: an email that goes out at a chosen time, and a conversation that leaves the inbox and comes back.
 * A waiting email is a Gmail draft; only its number and its time are kept here. Gmail removes a draft when it sends it,
 * so trying again after a broken connection can never send the same email twice.
 */
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ownDatabase, privateWork } from "../database.js";
import { ownerMember } from "../mysql/hooks.js";
import type { Tx } from "../mysql/store.js";
import { GmailAuthError, type GmailClient } from "../phase3/gmail.js";
import { verifyCronOrOwnerAuth, getServiceSupabase } from "../studioOsRoutes.js";
import type { Account } from "./mail.js";

export interface Later { id: string; kind: "send" | "snooze"; account: string; thread_id: string; draft_id: string | null; subject: string | null; project_id: string | null; due_at: string; status: "waiting" | "working" | "done" | "cancelled" | "failed"; tries: number; claimed_at: string | null; note: string | null }
interface Deps {
  owner(req: Request, res: Response): Promise<SupabaseClient | null>;
  accounts(sb: SupabaseClient): Promise<Account[]>;
  gmailFor(sb: SupabaseClient, a: Account): Promise<GmailClient>;
  canModify(a: Account): boolean; canSend(a: Account): boolean;
  noteSent(sb: SupabaseClient, account: string, threadId: string | null | undefined, subject: string, projectId?: string | null): Promise<void>;
}
type Thread = { account: string; thread_id: string };

const TABLE = "studio_mail_later", DAY = 864e5;
const work = <T>(f: (tx: Tx) => Promise<T>) => privateWork(TABLE, f);
export const WHEN = z.string().datetime({ offset: true });
export const soonEnough = (iso: string | undefined, now = Date.now()) => { const t = Date.parse(iso || ""); return t >= now + 45_000 && t <= now + 366 * DAY; };

/** Everything waiting, and conversations that came back in the last three days. Mail itself must work even if this cannot be read. */
export async function open(): Promise<Later[]> {
  if (!ownDatabase()) return [];
  return work((tx) => tx.rows(TABLE, "WHERE t.status IN ('waiting','working') OR (t.kind='snooze' AND t.status='done' AND t.due_at > UTC_TIMESTAMP(6) - INTERVAL 3 DAY) ORDER BY t.due_at LIMIT 500") as Promise<Later[]>).catch((e) => { console.error("[mail-later] read", e?.code || e?.message); return []; });
}
const add = (tx: Tx, row: Partial<Later>) => tx.insert(TABLE, { id: crypto.randomUUID(), status: "waiting", tries: 0, ...row });
const set = (tx: Tx, row: Later, change: Partial<Later>) => tx.change(TABLE, row, { ...change, updated_at: tx.now });

export async function sendAt(row: Pick<Later, "account" | "thread_id" | "draft_id" | "subject" | "project_id" | "due_at">): Promise<{ id: string; due_at: string }> {
  const r = await work((tx) => add(tx, { ...row, kind: "send" })).catch(() => { throw new Error("The email is safe in Drafts, but its time could not be saved. Please try again."); });
  return { id: r.id, due_at: row.due_at };
}
/** Takes a waiting email out of the queue. Refuses when it is going out this moment or has gone, so an edited copy cannot follow it. */
export const stopSending = (account: string, draft: string): Promise<Later | null> => !ownDatabase() ? Promise.resolve(null) : work(async (tx) => {
  const rows = (await tx.rows(TABLE, "WHERE t.kind='send' AND t.account=? AND t.draft_id=? AND t.status IN ('waiting','working','done') FOR UPDATE", account, draft)) as Later[];
  if (rows.some((r) => r.status !== "waiting")) throw new Error("This email is going out now or has already gone. Look in Sent.");
  for (const r of rows) await set(tx, r, { status: "cancelled" });
  return rows[0] || null;
});
export const goOn = (id: string) => work(async (tx) => { const r = (await tx.get(TABLE, id)) as Later | null; if (r?.status === "cancelled") await set(tx, r, { status: "waiting" }); });
/** The person moved these by hand, so nothing is waiting for them any more. */
export async function forget(threads: Thread[], sending: boolean): Promise<void> {
  if (!ownDatabase()) return;
  await work(async (tx) => {
    for (const t of threads) for (const r of (await tx.rows(TABLE, "WHERE t.account=? AND t.thread_id=? AND t.status IN ('waiting','working') FOR UPDATE", t.account, t.thread_id)) as Later[]) {
      if (r.kind === "send" && !sending) continue;
      if (r.kind === "send" && r.status === "working") throw new Error("An email in this conversation is going out right now.");
      await set(tx, r, { status: "cancelled" });
    }
  });
}

const tell = async (tx: Tx, title: string, body: string) => {
  const member_id = await ownerMember(tx);
  if (member_id) await tx.insert("studio_notifications", { member_id, kind: "mail_later", title, body: body.slice(0, 200), url: "/studio-os/mail" });
};

type Outcome = { status: Later["status"]; note?: string | null; tell?: [string, string] };
/** What becomes of one that is due. Exported so every way it can go wrong is tested. */
export async function carryOut(l: Later, gmail: Pick<GmailClient, "sendDraft" | "getThreadSummary" | "modifyThread">, sent: (thread: string | null) => Promise<void>, now = Date.now()): Promise<Outcome> {
  const name = l.subject || "(no subject)", failed = (why: string): Outcome => ({ status: "failed", note: why, tell: ["A scheduled email was not sent", `${name}. ${why}`] });
  const again = (note: string | null): Outcome => (l.tries >= 10 ? (l.kind === "send" ? failed("Gmail did not answer. The email is in Drafts unless you see it in Sent.") : { status: "failed", note, tell: ["A snoozed email could not come back", `${name}. Look in Archive.`] }) : { status: "waiting", note });
  try {
    if (l.kind === "send") {
      if (now - Date.parse(l.due_at) > DAY && l.note !== "unsure") return failed("Its time passed more than a day ago. The email is in Drafts.");
      const r = await gmail.sendDraft(l.draft_id!);
      await sent(r?.threadId || l.thread_id || null).catch((e) => console.error("[mail-later] history", e?.message));
      return { status: "done", note: null };
    }
    const labels = new Set<string>(((await gmail.getThreadSummary(l.thread_id)).messages || []).flatMap((m: any) => m.labelIds || []));
    if (labels.has("TRASH") || labels.has("SPAM")) return { status: "cancelled" };
    if (labels.has("INBOX")) return { status: "done" }; // a new reply already brought it back
    await gmail.modifyThread(l.thread_id, ["INBOX", "UNREAD"], []);
    return { status: "done", tell: ["Back in your inbox", name] };
  } catch (e: any) {
    if (e instanceof GmailAuthError) return l.kind === "send" ? failed("Reconnect the Gmail account in Settings. The email is in Drafts.") : again("sign-in");
    if (e?.status === 404) {
      if (l.kind === "snooze") return { status: "cancelled" };
      // The answer to an earlier try was lost and the draft is gone: that try did send it.
      if (l.note === "unsure") { await sent(l.thread_id || null).catch(() => {}); return { status: "done", note: null }; }
      return failed("Its draft was deleted in Gmail.");
    }
    if (l.kind === "send" && (e?.status === 400 || e?.status === 403)) return failed(`${e.message || "Gmail refused it"}. The email is in Drafts.`);
    return again(l.kind === "send" && (!e?.status || e.status >= 500 || l.note === "unsure") ? "unsure" : null);
  }
}

export function registerMailLater(app: Express, d: Deps) {
  const THREADS = z.array(z.object({ account: z.string().email(), thread_id: z.string().regex(/^[\w-]{1,64}$/), subject: z.string().max(400).optional() })).min(1).max(100);

  app.post("/api/studio-os/mail/snooze", async (req, res) => {
    const sb = await d.owner(req, res);
    if (!sb) return;
    const b = z.object({ threads: THREADS, until: WHEN }).safeParse(req.body || {});
    if (!b.success || !soonEnough(b.data.until)) return res.status(400).json({ error: "Choose a time from one minute to one year from now." });
    const all = await d.accounts(sb), { threads, until } = b.data;
    for (const t of threads) { const a = all.find((x) => x.email === t.account); if (!a) return res.status(404).json({ error: "Account not connected." }); if (!d.canModify(a)) return res.status(403).json({ error: "Reconnect this account in Settings to allow this." }); }
    try {
      // The time is saved first: an email may never leave the inbox without a way back.
      const rows = await work(async (tx) => {
        const out: Later[] = [];
        for (const t of threads) {
          for (const old of (await tx.rows(TABLE, "WHERE t.kind='snooze' AND t.account=? AND t.thread_id=? AND t.status IN ('waiting','done') FOR UPDATE", t.account, t.thread_id)) as Later[]) await set(tx, old, { status: "cancelled" });
          out.push((await add(tx, { kind: "snooze", account: t.account, thread_id: t.thread_id, subject: t.subject || null, due_at: until })) as Later);
        }
        return out;
      });
      const bad: Later[] = []; let why = "";
      for (let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map(async (r) => { try { await (await d.gmailFor(sb, all.find((a) => a.email === r.account)!)).modifyThread(r.thread_id, [], ["INBOX"]); } catch (e: any) { bad.push(r); why = e?.message || why; } }));
      if (bad.length) await work(async (tx) => { for (const r of bad) { const x = (await tx.get(TABLE, r.id)) as Later | null; if (x) await set(tx, x, { status: "cancelled" }); } });
      if (bad.length === rows.length) return res.status(502).json({ error: why || "Gmail update failed." });
      res.json({ ok: true, ids: rows.filter((r) => !bad.includes(r)).map((r) => r.id), failed: bad.length });
    } catch (e: any) { res.status(503).json({ error: e?.code ? "Could not save the time. Please try again." : e?.message || "Could not snooze." }); }
  });

  /** Takes back a snooze (the conversation returns to the inbox) or a scheduled email (it stays in Drafts). */
  app.post("/api/studio-os/mail/later-cancel", async (req, res) => {
    const sb = await d.owner(req, res);
    if (!sb) return;
    const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).safeParse(req.body || {});
    if (!b.success) return res.status(400).json({ error: "Invalid request." });
    try {
      const rows = await work(async (tx) => {
        const list = (await tx.rows(TABLE, `WHERE t.id IN (${b.data.ids.map(() => "?").join(",")}) FOR UPDATE`, ...b.data.ids)) as Later[];
        if (list.some((r) => r.kind === "send" && r.status !== "waiting" && r.status !== "cancelled")) throw new Error("This email is going out now or has already gone. Look in Sent.");
        const mine = list.filter((r) => r.status === "waiting");
        for (const r of mine) await set(tx, r, { status: "cancelled" });
        return mine;
      });
      const all = await d.accounts(sb);
      for (const r of rows.filter((x) => x.kind === "snooze")) {
        const a = all.find((x) => x.email === r.account);
        try { if (!a) throw new Error("Account not connected."); await (await d.gmailFor(sb, a)).modifyThread(r.thread_id, ["INBOX"], []); }
        catch (e) { await goOn(r.id); throw e; }
      }
      res.json({ ok: true, cancelled: rows.length });
    } catch (e: any) { res.status(409).json({ error: e?.code ? "Please try again in a minute." : e?.message || "Could not take it back." }); }
  });

  app.all("/api/cron/mail-later", async (req, res) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized" });
    const sb = getServiceSupabase();
    if (!sb || !ownDatabase()) return res.status(503).json({ error: "Not available." });
    try {
      // Taken under a lock, so two server processes never pick up the same one.
      const due = await work(async (tx) => {
        const rows = (await tx.rows(TABLE, "WHERE (t.status='waiting' AND t.due_at<=UTC_TIMESTAMP(6)) OR (t.status='working' AND t.claimed_at<UTC_TIMESTAMP(6)-INTERVAL 5 MINUTE) ORDER BY t.due_at LIMIT 20 FOR UPDATE")) as Later[], out: Later[] = [];
        for (const r of rows) { const note = r.kind === "send" && r.status === "working" ? "unsure" : r.note, tries = r.tries + 1; await set(tx, r, { status: "working", claimed_at: tx.now, tries, note }); out.push({ ...r, tries, note }); }
        return out;
      });
      const all = await d.accounts(sb);
      const one = async (l: Later) => {
        const a = all.find((x) => x.email === l.account);
        let out: Outcome;
        if (!a || (l.kind === "send" && !d.canSend(a))) out = { status: "failed", tell: [l.kind === "send" ? "A scheduled email was not sent" : "A snoozed email could not come back", `${l.subject || "(no subject)"}. Reconnect the Gmail account in Settings.`] };
        else {
          let gmail: GmailClient | null = null, stop: any = null;
          try { gmail = await d.gmailFor(sb, a); } catch (e) { stop = e; }
          const broken = async () => { throw stop instanceof GmailAuthError ? stop : Object.assign(new Error("Google did not answer"), { status: 429 }); }; // nothing was sent yet
          out = await carryOut(l, gmail || { sendDraft: broken, getThreadSummary: broken, modifyThread: broken }, (thread) => d.noteSent(sb, l.account, thread, l.subject || "", l.project_id));
        }
        await work(async (tx) => { const r = (await tx.get(TABLE, l.id)) as Later | null; if (r) await set(tx, r, { status: out.status, note: out.note ?? null }); if (out.tell) await tell(tx, ...out.tell); });
        return out.status;
      };
      const done: string[] = [];
      for (let i = 0; i < due.length; i += 5) done.push(...(await Promise.all(due.slice(i, i + 5).map((l) => one(l).catch((e) => { console.error("[mail-later]", e?.code || e?.message); return "error"; })))));
      res.json({ ok: true, done });
    } catch (e: any) { console.error("[mail-later]", e?.code || e?.message); res.status(500).json({ error: "Mail for later failed." }); }
  });
}
