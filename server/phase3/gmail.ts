import crypto from "crypto";
import type { Request } from "express";
import { GmailBusyError, cost, holdOff, isQuota, memoryOf, pay, type Memory } from "./gmailMemory.js";

// modify = read + labels (read/unread, important, archive); send + compose for
// replies the owner explicitly sends from Studio OS. Nothing is ever auto-sent.
export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.compose",
];
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

function env(k: string) {
  const v = process.env[k];
  return typeof v === "string" ? v.trim() : "";
}

export function googleConfigured(): boolean {
  return Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
}

export function baseUrlFromRequest(req: Request): string {
  const configured = env("APP_URL") || env("PUBLIC_APP_URL");
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000").split(",")[0].trim();
  return `${host.startsWith("localhost") ? "http" : proto}://${host}`;
}

export function redirectUri(req: Request): string {
  return env("GOOGLE_REDIRECT_URI") || `${baseUrlFromRequest(req)}/api/studio-os/gmail/callback`;
}

function stateKey(): string {
  return env("GOOGLE_CLIENT_SECRET") || env("INGEST_HMAC_SECRET");
}

export function signState(data: Record<string, unknown>, minutes = 10): string {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + minutes * 60 * 1000, n: crypto.randomBytes(8).toString("hex") })).toString("base64url");
  const sig = crypto.createHmac("sha256", stateKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyState(state: string): Record<string, any> | null {
  const [body, sig] = String(state || "").split(".");
  if (!body || !sig || !stateKey()) return null;
  const expected = crypto.createHmac("sha256", stateKey()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function buildAuthUrl(req: Request, state: string, loginHint?: string): string {
  const params = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  if (loginHint) params.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeCode(req: Request, code: string): Promise<{ refresh_token?: string; access_token: string; scope?: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      redirect_uri: redirectUri(req),
      grant_type: "authorization_code",
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${data?.error || res.status}: ${data?.error_description || "token exchange failed"}`);
  return data;
}

export class GmailAuthError extends Error {}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      grant_type: "refresh_token",
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data?.error === "invalid_grant" || res.status === 400 || res.status === 401) {
      throw new GmailAuthError(data?.error_description || "Refresh token expired or revoked");
    }
    throw new Error(data?.error_description || `Token refresh failed (${res.status})`);
  }
  return data.access_token;
}

export class GmailClient {
  private readonly memory: Memory | null;
  /** With the mailbox's address, conversations are remembered and the cost is counted. `background` work gives way to the person reading. */
  constructor(private accessToken: string, readonly account = "", private background = false) { this.memory = account ? memoryOf(account) : null; }
  /** The same mailbox, for work nobody is waiting for. */
  quiet(): GmailClient { return new GmailClient(this.accessToken, this.account, true); }

  private async call(method: string, path: string, query = "", body?: unknown, format?: string): Promise<any> {
    for (let again = false; ; again = true) {
      await pay(this.account, cost(method, path, format), this.background);
      const res = await fetch(`${API}${path}${query}`, {
        ...(method === "GET" ? {} : { method }),
        headers: { Authorization: `Bearer ${this.accessToken}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status === 204) return {};
      const data: any = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const message = data?.error?.message || `Gmail HTTP ${res.status}`;
      if (isQuota(res.status, `${message} ${data?.error?.status || ""} ${data?.error?.errors?.[0]?.reason || ""}`)) {
        // Too many at the same moment is over in a second; a used up minute is not.
        if (/concurrent/i.test(message) && !again) { await new Promise((r) => setTimeout(r, 1200)); continue; }
        holdOff(this.account, /concurrent/i.test(message) ? 3_000 : undefined);
        console.warn("[gmail] Google asked for a pause");
        throw new GmailBusyError();
      }
      const err: any = new Error(message);
      err.status = res.status;
      throw err;
    }
  }

  private async get(path: string, params: Record<string, string | string[] | undefined> = {}): Promise<any> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
      else qs.set(k, v);
    }
    return this.call("GET", path, qs.toString() ? `?${qs}` : "", undefined, typeof params.format === "string" ? params.format : undefined);
  }
  private async kept(id: string, whole: boolean, fetch: () => Promise<any>): Promise<any> {
    if (!this.memory) return fetch();
    await this.memory.sync((path, params) => this.get(path, params));
    return this.memory.keep(id, whole, fetch);
  }
  /** A conversation as it was last seen, for when Google does not answer. */
  async lastKnown(id: string): Promise<any | null> { await this.memory?.ready(); return this.memory?.known(id) || null; }
  async savedList(name: string): Promise<string[] | null> { await this.memory?.ready(); return this.memory?.lists.get(name) || null; }
  keepList(name: string, ids: string[]) { this.memory?.keepList(name, ids); }

  profile(): Promise<{ emailAddress: string; historyId: string }> {
    return this.get("/profile");
  }

  listMessageIds(q: string, max = 25): Promise<{ messages?: Array<{ id: string; threadId: string }> }> {
    return this.get("/messages", { q, maxResults: String(max) });
  }

  async historySince(startHistoryId: string): Promise<{ ids: string[]; historyId: string }> {
    const ids = new Set<string>();
    let pageToken: string | undefined;
    let latest = startHistoryId;
    for (let page = 0; page < 5; page++) {
      const data = await this.get("/history", { startHistoryId, historyTypes: "messageAdded", pageToken, maxResults: "100" });
      for (const h of data.history || []) {
        for (const m of h.messagesAdded || []) if (m?.message?.id) ids.add(m.message.id);
      }
      latest = data.historyId || latest;
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
    return { ids: [...ids], historyId: latest };
  }

  getMessage(id: string): Promise<any> {
    return this.get(`/messages/${id}`, { format: "full" });
  }

  /** Attachment bytes (Gmail returns base64url). */
  async getAttachment(messageId: string, attachmentId: string): Promise<Buffer> {
    const j = await this.get(`/messages/${messageId}/attachments/${attachmentId}`);
    return Buffer.from(String(j?.data || "").replace(/-/g, "+").replace(/_/g, "/"), "base64");
  }

  getThreadMeta(id: string): Promise<any> {
    return this.get(`/threads/${id}`, { format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date", "Message-ID"] });
  }

  listThreads(q: string, max = 25, pageToken?: string): Promise<{ threads?: Array<{ id: string; snippet: string }>; nextPageToken?: string; resultSizeEstimate?: number }> {
    return this.get("/threads", { q, maxResults: String(max), pageToken });
  }

  getThread(id: string): Promise<any> {
    return this.kept(id, true, () => this.get(`/threads/${id}`, { format: "full" }));
  }

  getThreadSummary(id: string): Promise<any> {
    return this.kept(id, false, () => this.get(`/threads/${id}`, { format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date"] }));
  }

  private async post(path: string, body: unknown): Promise<any> {
    const r = await this.call("POST", path, "", body);
    const thread = /^\/threads\/([^/]+)\//.exec(path)?.[1] || r?.threadId || r?.message?.threadId;
    if (!/\/modify$|^\/labels/.test(path)) this.memory?.touch(thread, /^\/(drafts|messages\/send)/.test(path));
    return r;
  }

  async deleteDraft(id: string): Promise<void> {
    await this.call("DELETE", `/drafts/${id}`).catch((e: any) => { if (e?.status !== 404) throw e?.busy ? e : new Error(`Draft delete failed (${e?.status || "no answer"})`); });
    this.memory?.touch(undefined, true);
  }

  async modifyThread(id: string, addLabelIds: string[], removeLabelIds: string[]) {
    const r = await this.post(`/threads/${id}/modify`, { addLabelIds, removeLabelIds });
    if (this.memory) { this.memory.touch(); this.memory.mark(id, addLabelIds, removeLabelIds); }
    return r;
  }

  labels(): Promise<{ labels?: Array<{ id: string; name: string; type: string }> }> {
    return this.get("/labels");
  }

  label(id: string): Promise<{ id: string; name: string; type: string; threadsUnread?: number; threadsTotal?: number }> {
    return this.get(`/labels/${encodeURIComponent(id)}`);
  }

  createLabel(name: string) {
    return this.post("/labels", { name, labelListVisibility: "labelShow", messageListVisibility: "show" });
  }

  trashThread(id: string) {
    return this.post(`/threads/${id}/trash`, {});
  }

  untrashThread(id: string) {
    return this.post(`/threads/${id}/untrash`, {});
  }

  /** The draft that belongs to a conversation, if there is one. */
  async draftOf(threadId: string): Promise<any | null> {
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await this.get("/drafts", { maxResults: "100", pageToken });
      const hit = (r.drafts || []).filter((d: any) => d?.message?.threadId === threadId)[0];
      if (hit) return this.get(`/drafts/${hit.id}`, { format: "full" });
      pageToken = r.nextPageToken;
      if (!pageToken) break;
    }
    return null;
  }

  getDraft(id: string): Promise<any> {
    return this.get(`/drafts/${id}`, { format: "full" });
  }

  /** Sends a draft. Gmail removes the draft when it goes, so the same one can never go twice. */
  sendDraft(id: string) {
    return this.post(`/drafts/send`, { id });
  }

  sendRaw(raw: string, threadId?: string) {
    return this.post(`/messages/send`, { raw, ...(threadId ? { threadId } : {}) });
  }

  draftRaw(raw: string, threadId?: string) {
    return this.post(`/drafts`, { message: { raw, ...(threadId ? { threadId } : {}) } });
  }

  async createDraft(opts: { threadId: string; from: string; to: string; subject: string; inReplyTo?: string; body: string }): Promise<{ id: string; messageId: string }> {
    const encodeHeader = (s: string) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
    const subject = /^re:/i.test(opts.subject) ? opts.subject : `Re: ${opts.subject || ""}`.trim();
    const lines = [
      `From: ${opts.from}`,
      `To: ${opts.to}`,
      `Subject: ${encodeHeader(subject)}`,
      opts.inReplyTo ? `In-Reply-To: ${opts.inReplyTo}` : "",
      opts.inReplyTo ? `References: ${opts.inReplyTo}` : "",
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      opts.body,
    ].filter((l, i, arr) => l !== "" || i === arr.length - 2);
    const raw = Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
    const data = await this.post("/drafts", { message: { raw, threadId: opts.threadId } });
    return { id: data.id, messageId: data.message?.id };
  }
}

// ---------------------------------------------------------------------------
// Message parsing & filtering
// ---------------------------------------------------------------------------
export interface ParsedMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  from: { name: string; email: string };
  to: string[];
  cc: string[];
  subject: string;
  date: string;
  messageIdHeader?: string;
  body: string;
  isNewsletter: boolean;
  internalDate: string;
}

export function parseAddress(raw: string): { name: string; email: string } {
  const m = raw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim(), email: m[2].trim().toLowerCase() };
  return { name: "", email: raw.trim().toLowerCase() };
}

function splitAddresses(raw: string): string[] {
  return (raw || "")
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((s) => parseAddress(s).email)
    .filter((e) => e.includes("@"));
}

function decode(data?: string): string {
  if (!data) return "";
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

function findBody(part: any): { plain: string; html: string } {
  let plain = "";
  let html = "";
  const walk = (p: any) => {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = decode(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = decode(p.body.data);
    (p.parts || []).forEach(walk);
  };
  walk(part);
  return { plain, html };
}

export function parseMessage(msg: any): ParsedMessage {
  const headers: Record<string, string> = {};
  for (const h of msg.payload?.headers || []) headers[String(h.name).toLowerCase()] = String(h.value);
  const { plain, html } = findBody(msg.payload);
  const precedence = (headers["precedence"] || "").toLowerCase();
  return {
    id: msg.id,
    threadId: msg.threadId,
    labelIds: msg.labelIds || [],
    from: parseAddress(headers["from"] || ""),
    to: splitAddresses(headers["to"] || ""),
    cc: splitAddresses(headers["cc"] || ""),
    subject: headers["subject"] || "",
    date: headers["date"] || "",
    messageIdHeader: headers["message-id"],
    body: plain || htmlToText(html),
    isNewsletter: Boolean(headers["list-unsubscribe"] || headers["list-id"] || precedence === "bulk" || precedence === "list"),
    internalDate: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : new Date().toISOString(),
  };
}

const NOREPLY = /(no-?reply|do-?not-?reply|donotreply|notifications?@|mailer-daemon|postmaster|newsletter|bounce|updates@|alerts?@|news@|marketing@)/i;
const SKIP_LABELS = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS", "SPAM", "TRASH", "DRAFT", "CHAT"];

export function shouldSkip(m: ParsedMessage, accountEmail: string): string | null {
  if (m.labelIds.some((l) => SKIP_LABELS.includes(l))) return "category";
  const sent = m.labelIds.includes("SENT") || m.from.email === accountEmail.toLowerCase();
  if (sent) return null;
  if (NOREPLY.test(m.from.email)) return "noreply";
  if (m.isNewsletter) return "newsletter";
  return null;
}

export const SYNC_QUERY = "newer_than:3d -category:promotions -category:social -category:forums -in:chats";
