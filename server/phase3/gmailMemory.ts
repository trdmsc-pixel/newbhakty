/**
 * Google allows one mailbox 6,000 "units" a minute, and one conversation costs 40 to 120 of them. So every conversation
 * is asked for once and kept; after that Google is only asked what has changed since (2 units).
 * This file also counts what was spent, so background work steps back before the person who is reading has to wait.
 */
import crypto from "crypto";
import { ownDatabase, privateWork } from "../database.js";

const T = "studio_mail_cache", MINUTE = 60_000, DAY = 864e5;
export const BUSY = "Google asked for a short pause. New mail comes in about a minute";
export class GmailBusyError extends Error { busy = true; status = 429; constructor() { super(BUSY); this.name = "GmailBusyError"; } }

// ---------------------------------------------------------------- what a question costs
export function cost(method: string, path: string, format?: string): number {
  const full = format === "full" || format === "raw";
  if (method !== "GET") return /\/send$/.test(path) ? 100 : 10;
  if (/^\/threads\/./.test(path)) return full ? 120 : 40;
  if (path === "/threads") return 10;
  if (/^\/messages\/[^/]+$/.test(path) || /^\/drafts\/./.test(path)) return full ? 60 : 20;
  if (/\/attachments\//.test(path)) return 20;
  if (path === "/messages" || path === "/drafts") return 5;
  return path === "/history" ? 2 : 1;
}
export const LIMIT = { person: 5_200, quiet: 2_400 }, WAIT = { person: 9_000, quiet: 25_000 };
interface Purse { spent: { at: number; units: number }[]; until: number }
const purses = new Map<string, Purse>();
const purse = (a: string) => purses.get(a) || (purses.set(a, { spent: [], until: 0 }), purses.get(a)!);
/** How long this question has to wait. 0: go now. */
export function pause(p: Purse, units: number, quiet: boolean, now = Date.now()): number {
  if (p.until > now) return p.until - now;
  p.spent = p.spent.filter((s) => s.at > now - MINUTE);
  let over = p.spent.reduce((n, s) => n + s.units, 0) + units - (quiet ? LIMIT.quiet : LIMIT.person);
  if (over <= 0) return 0;
  for (const s of p.spent) if ((over -= s.units) <= 0) return s.at + MINUTE - now;
  return 0;
}
export async function pay(account: string, units: number, quiet: boolean) {
  if (!account) return;
  const p = purse(account), start = Date.now();
  for (;;) {
    const wait = pause(p, units, quiet);
    if (!wait) { p.spent.push({ at: Date.now(), units }); return; }
    if (Date.now() - start + wait > (quiet ? WAIT.quiet : WAIT.person)) throw new GmailBusyError();
    await new Promise((r) => setTimeout(r, Math.min(wait + 20, 2_000)));
  }
}
/** Google itself said stop: nobody asks again for a while. */
export const holdOff = (account: string, ms = 30_000) => { if (account) purse(account).until = Date.now() + ms; };
export const isQuota = (status: number, message: string) => (status === 429 || status === 403) && /quota|rate.?limit|too many|resource.?exhausted/i.test(message);

// ---------------------------------------------------------------- what is remembered
interface Kept { sum: any; seen: string }
type Ask = (path: string, params: Record<string, string | undefined>) => Promise<any>;
const newer = (a: string, b: string) => { try { return BigInt(a) > BigInt(b); } catch { return true; } };

export class Memory {
  threads = new Map<string, Kept>();
  full = new Map<string, any>();
  lists = new Map<string, string[]>();
  /** Kept from before, and no longer sure: only shown while Google does not answer. */
  old = new Map<string, any>();
  /** Deleted for good: not asked for again for some hours. */
  missing = new Map<string, number>();
  cursor = ""; at = 0; rev = 0;
  private syncing: Promise<void> | null = null;
  private loading: Promise<void> | null = null;
  private dirty = new Set<string>();
  private gone = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(readonly account: string, private store = true) {}

  ready(): Promise<void> {
    return (this.loading ??= (async () => {
      if (!this.store || !ownDatabase()) return;
      const rows = await privateWork(T, (tx) => tx.rows(T, "WHERE t.account=? ORDER BY t.saved_at DESC LIMIT 900", this.account));
      let low = "";
      for (const r of rows as any[]) {
        try {
          const body = JSON.parse(r.body);
          if (String(r.thread_id).startsWith("list:")) { this.lists.set(String(r.thread_id).slice(5), body); continue; }
          if (Date.parse(r.saved_at) < Date.now() - 5 * DAY) { this.old.set(r.thread_id, body); continue; }
          this.threads.set(r.thread_id, { sum: body, seen: r.seen });
          if (!low || newer(low, r.seen)) low = r.seen;
        } catch { /* a line that cannot be read is asked for again */ }
      }
      this.cursor = low;
    })().catch((e) => { console.warn(`[mail-cache] ${e?.code || e?.name || "Error"}`); }));
  }

  /** Bring what is kept up to date: Google says which conversations changed, and most changes are only a mark. */
  sync(ask: Ask): Promise<void> {
    if (Date.now() - this.at < 3_000) return Promise.resolve();
    return (this.syncing ??= this.catchUp(ask).finally(() => { this.syncing = null; }));
  }
  private async catchUp(ask: Ask) {
    await this.ready();
    const began = Date.now(), rev = this.rev;
    if (!this.cursor) return this.startOver(ask, began);
    const records: any[] = [];
    let page: string | undefined, end = this.cursor;
    try {
      for (let i = 0; ; i++) {
        const d = await ask("/history", { startHistoryId: this.cursor, maxResults: "500", pageToken: page });
        records.push(...(d.history || [])); end = d.historyId || end; page = d.nextPageToken;
        if (!page) break;
        if (i >= 9) return this.startOver(ask, began);
      }
    } catch (e: any) {
      if (e?.status === 404) return this.startOver(ask, began); // too long ago for Google to remember
      throw e;
    }
    for (const r of records) this.apply(r);
    this.cursor = end; if (rev === this.rev) this.at = began;
    this.save();
  }
  private async startOver(ask: Ask, began: number) {
    const now = await ask("/profile", {});
    for (const [id, k] of this.threads) this.old.set(id, k.sum);
    this.threads.clear(); this.full.clear(); this.rev++;
    this.cursor = String(now.historyId || ""); this.at = this.cursor ? began : 0;
  }
  private apply(r: any) {
    const id = String(r.id || "");
    for (const m of [...(r.messagesAdded || []), ...(r.messagesDeleted || [])]) {
      const t = m.message?.threadId, k = this.threads.get(t);
      if (t) { this.missing.delete(t); this.full.delete(t); if (k && newer(id, k.seen)) this.drop(t); }
    }
    for (const [list, add] of [[r.labelsAdded, true], [r.labelsRemoved, false]] as const) for (const c of list || [])
      this.mark(c.message?.threadId, add ? c.labelIds || [] : [], add ? [] : c.labelIds || [], c.message?.id);
  }
  /** Marks on a kept conversation (read, starred, archived): changed here too, without asking again. */
  mark(thread: string, add: string[], remove: string[], message?: string) {
    const change = (t: any) => t && { ...t, messages: (t.messages || []).map((m: any) => (message && m.id !== message ? m : { ...m, labelIds: [...new Set([...(m.labelIds || []).filter((l: string) => !remove.includes(l)), ...add])] })) };
    const k = this.threads.get(thread), f = this.full.get(thread);
    if (k) { k.sum = change(k.sum); this.dirty.add(thread); }
    if (f) this.full.set(thread, change(f));
    this.save();
  }
  drop(thread: string) {
    const k = this.threads.get(thread);
    if (k) this.old.set(thread, k.sum);
    this.threads.delete(thread); this.full.delete(thread); this.dirty.delete(thread); this.gone.add(thread);
  }
  /** Something was changed from here: what was on its way is not kept, and the next look asks Google again. */
  touch(thread?: string, drafts = false) {
    this.rev++; this.at = 0;
    if (thread) { this.missing.delete(thread); this.drop(thread); }
    if (drafts) for (const [id, k] of [...this.threads]) if ((k.sum.messages || []).some((m: any) => (m.labelIds || []).includes("DRAFT"))) this.drop(id);
    if (drafts) this.full.clear();
    this.save();
  }
  async keep(thread: string, whole: boolean, fetch: () => Promise<any>): Promise<any> {
    const have = whole ? this.full.get(thread) : this.threads.get(thread)?.sum;
    if (have) return have;
    if ((this.missing.get(thread) || 0) > Date.now() - 6 * 36e5) throw Object.assign(new Error("This conversation is no longer in Gmail"), { status: 404 });
    const rev = this.rev, seen = this.cursor, t = await fetch().catch((e: any) => { if (e?.status === 404) { this.missing.set(thread, Date.now()); this.old.delete(thread); } throw e; });
    if (rev !== this.rev || !seen || seen !== this.cursor) return t; // something changed meanwhile: shown now, asked again next time
    if (whole) { this.full.set(thread, t); if (this.full.size > 40) this.full.delete(this.full.keys().next().value!); }
    else { this.threads.set(thread, { sum: t, seen }); this.old.delete(thread); this.gone.delete(thread); this.dirty.add(thread); this.save(); }
    return t;
  }
  known = (thread: string) => this.threads.get(thread)?.sum || this.old.get(thread) || null;
  keepList(name: string, ids: string[]) {
    if (String(this.lists.get(name)) === String(ids)) return;
    this.lists.set(name, ids); this.dirty.add(`list:${name}`); this.save();
  }

  private save() {
    if (!this.store || this.timer || !(this.dirty.size || this.gone.size)) return;
    this.timer = setTimeout(() => { this.timer = null; void this.write(); }, 800);
    this.timer.unref?.();
  }
  private async write() {
    if (!ownDatabase()) return;
    const dirty = [...this.dirty], gone = [...this.gone].filter((id) => !this.dirty.has(id));
    this.dirty.clear(); this.gone.clear();
    try {
      await privateWork(T, async (tx) => {
        for (const id of dirty) {
          const k = this.threads.get(id), body = id.startsWith("list:") ? this.lists.get(id.slice(5)) : k?.sum;
          if (body) await tx.ask(`INSERT INTO ${T} (id, account, thread_id, seen, body, saved_at) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE seen=VALUES(seen), body=VALUES(body), saved_at=VALUES(saved_at)`,
            crypto.randomUUID(), this.account, id, k?.seen || this.cursor || "0", JSON.stringify(body));
        }
        // A conversation with something new in it is only marked as old: it can still be shown while Google does not answer.
        for (const id of gone) await tx.ask(`UPDATE ${T} SET saved_at=UTC_TIMESTAMP(6) - INTERVAL 6 DAY WHERE account=? AND thread_id=?`, this.account, id);
        await tx.ask(`DELETE FROM ${T} WHERE account=? AND saved_at < UTC_TIMESTAMP(6) - INTERVAL 45 DAY`, this.account);
      });
    } catch (e: any) { console.warn(`[mail-cache] ${e?.code || e?.name || "Error"}`); }
  }
}
const memories = new Map<string, Memory>();
export const memoryOf = (account: string): Memory => memories.get(account) || (memories.set(account, new Memory(account)), memories.get(account)!);
