/**
 * Wakes an AI that subscribed over MCP Events (ChatGPT, shown as Nova): signed webhooks, Standard Webhooks style.
 * An event carries only ids, never script, prompt or brief text.
 */
import crypto from "node:crypto";
import { lookup } from "node:dns/promises";
import net from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WakeResult } from "./wakeClaude.js";

export const FIX_EVENT = "prompt_fix.requested";
export const EDIT_REQUESTED = "edit.requested", EDIT_DECIDED = "edit.decided";
const SUBS = "studio_ai_event_subscriptions";
export const EVENT_LIST = [{
  name: FIX_EVENT, title: "Prompt fix requested", delivery: ["webhook"],
  description: "The owner of Studio OS asked you to fix one prompt. When it fires, call get_fix_request and follow its task. The event names the request; it holds no script or prompt text.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  payloadSchema: { type: "object", properties: { request_id: { type: ["string", "null"] }, prompt_code: { type: ["string", "null"] }, test: { type: "boolean" } } },
}];
const NO_INPUT = { type: "object", properties: {}, additionalProperties: false }, ORDER = { type: "object", required: ["job_id"], properties: { job_id: { type: "string", description: "Id of the edit order" } } };
/** Only Nova edits video this way, so only ChatGPT sees these. */
const EDIT_EVENTS = [
  { name: EDIT_REQUESTED, title: "Video edit requested", delivery: ["webhook"], description: "The owner of Studio OS gave you a video to edit. When it fires, call get_edit_order with job_id and follow the order. The event holds only the id.", inputSchema: NO_INPUT, payloadSchema: ORDER },
  { name: EDIT_DECIDED, title: "Video edit plan answered", delivery: ["webhook"], description: "The owner approved your edit plan, asked for changes, or stopped the edit. When it fires, call get_edit_decision with job_id. The event holds only the id.", inputSchema: NO_INPUT, payloadSchema: ORDER },
];
export const eventsFor = (aiKey: string) => (aiKey === "chatgpt" ? [...EVENT_LIST, ...EDIT_EVENTS] : EVENT_LIST);

export function secretKey(secret: string): Buffer | null {
  if (!/^whsec_[A-Za-z0-9+/_-]+={0,2}$/.test(secret)) return null;
  const key = Buffer.from(secret.slice(6).replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return key.length >= 24 && key.length <= 64 ? key : null;
}
export const signWebhook = (key: Buffer, id: string, ts: string, body: string) => "v1," + crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");

export function privateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  // Only global unicast (2000::/3) is allowed; that leaves out loopback, link-local, unique-local and mapped IPv4.
  return !/^[23][0-9a-f]{3}:/.test(v) || v.startsWith("2001:db8:");
}
/** Public https only: no IPs, local names, ports, logins or fragments. */
export function callbackUrl(raw: unknown): string | null {
  try {
    const u = new URL(String(raw));
    if (String(raw).length > 2000 || u.protocol !== "https:" || u.port || u.username || u.password || u.hash) return null;
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, "")) || !u.hostname.includes(".") || /\.(local|localhost|internal|lan|home|test|invalid|example)$/i.test(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}
async function post(url: string, secret: string, subId: string, payload: unknown, msgId: string) {
  const key = secretKey(secret);
  if (!key || !callbackUrl(url)) throw new Error("bad subscription");
  const ips = await lookup(new URL(url).hostname, { all: true });
  if (!ips.length || ips.some((i) => privateIp(i.address))) throw new Error("callback is not public");
  const body = JSON.stringify(payload), ts = String(Math.floor(Date.now() / 1000));
  return fetch(url, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000), body,
    headers: { "content-type": "application/json", "webhook-id": msgId, "webhook-timestamp": ts, "webhook-signature": signWebhook(key, msgId, ts, body), "X-MCP-Subscription-Id": subId },
  });
}

type Principal = { aiKey: string; clientId: string; grantId: string };
class EventError extends Error { constructor(public code: number, message: string, public data?: unknown) { super(message); } }
const subId = (who: Principal, url: string, name: string) => "sub_" + crypto.createHash("sha256").update([who.clientId, url, name, "{}"].join("\n")).digest("hex").slice(0, 32);

/** events/list, events/subscribe, events/unsubscribe. Returns null when the method is not one of them. */
export async function handleEvents(sb: SupabaseClient, method: string, params: any, who: Principal): Promise<{ result: unknown } | { error: { code: number; message: string; data?: unknown } } | null> {
  if (!["events/list", "events/subscribe", "events/unsubscribe"].includes(method)) return null;
  try {
    if (method === "events/list") return { result: { resultType: "complete", events: eventsFor(who.aiKey) } };
    const name = String(params?.name || "");
    if (!eventsFor(who.aiKey).some((e) => e.name === name)) throw new EventError(-32023, "Unknown event.");
    if (params?.arguments && Object.keys(params.arguments).length) throw new EventError(-32602, "This event takes no arguments.");
    const url = callbackUrl(params?.delivery?.url);
    if (!url) throw new EventError(-32602, "delivery.url must be a public https address.");
    const id = subId(who, url, name);
    if (method === "events/unsubscribe") {
      const { error } = await sb.from(SUBS).delete().eq("id", id).eq("client_id", who.clientId);
      if (error) throw new EventError(-32603, "Could not save. Try again.");
      return { result: {} };
    }
    const secret = String(params?.delivery?.secret || "");
    if (params?.delivery?.mode !== "webhook" || !secretKey(secret)) throw new EventError(-32602, "delivery needs mode webhook and a whsec_ secret.");
    const { data: old } = await sb.from(SUBS).select("id").eq("id", id).maybeSingle();
    if (!old) {
      const challenge = crypto.randomBytes(24).toString("base64url");
      let echoed = "", reason = "timeout";
      try {
        const r = await post(url, secret, id, { type: "verification", challenge }, "msg_verification_" + crypto.randomBytes(9).toString("hex"));
        if (!r.ok) reason = r.status >= 500 ? "http_5xx" : "http_4xx";
        else { reason = "challenge_failed"; const text = (await r.text()).slice(0, 2000); try { echoed = String(JSON.parse(text)?.challenge || ""); } catch { echoed = text.trim(); } }
      } catch { /* reason stays */ }
      const a = Buffer.from(echoed), b = Buffer.from(challenge);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new EventError(-32015, "The callback address did not confirm itself.", { reason });
    }
    const ttl = params?.ttlMs === null ? null : Math.min(7 * 864e5, Math.max(36e5, Number(params?.ttlMs) || 864e5));
    const refreshBefore = ttl === null ? null : new Date(Date.now() + ttl).toISOString();
    const { error } = await sb.from(SUBS).upsert({ id, ai_key: who.aiKey, client_id: who.clientId, grant_id: who.grantId, event_name: name, url, secret, refresh_before: refreshBefore, updated_at: new Date().toISOString() });
    if (error) throw new EventError(-32603, "Could not save. Try again.");
    return { result: { resultType: "complete", id, refreshBefore, cursor: null, truncated: false } };
  } catch (e) {
    if (e instanceof EventError) return { error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } };
    return { error: { code: -32603, message: "Something went wrong." } };
  }
}

/** Subscriptions that still belong to a live, unchanged connection. */
export async function liveSubscriptions(sb: SupabaseClient, aiKey?: string, name = FIX_EVENT) {
  let q = sb.from(SUBS).select("id,ai_key,url,secret,grant_id,refresh_before,studio_mcp_access_clients!inner(grant_id,revoked_at)").eq("event_name", name).is("studio_mcp_access_clients.revoked_at", null);
  if (aiKey) q = q.eq("ai_key", aiKey);
  const { data } = await q;
  return ((data as any[]) || []).filter((s) => s.studio_mcp_access_clients?.grant_id === s.grant_id && (!s.refresh_before || new Date(s.refresh_before).getTime() > Date.now()));
}
export const wakeByEvent = (sb: SupabaseClient, aiKey: string, data: { request_id: string | null; prompt_code: string | null; test?: boolean }) => sendEvent(sb, aiKey, FIX_EVENT, data);
/** `eventId` is given again when the same event is sent again later, so the receiver can drop a repeat. */
export async function sendEvent(sb: SupabaseClient, aiKey: string, name: string, data: Record<string, unknown>, eventId = "evt_" + crypto.randomBytes(12).toString("hex")): Promise<WakeResult> {
  const subs = await liveSubscriptions(sb, aiKey, name);
  if (!subs.length) return { ok: false, error: "This AI is not subscribed any more. Ask it to subscribe again (steps in Settings)." };
  const timestamp = new Date().toISOString();
  const send = async (s: any): Promise<WakeResult> => {
    let last = "Could not reach this AI. Try again.";
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, 600 * i));
      try {
        // webhook-id is the event id, the same on every try.
        const r = await post(s.url, s.secret, s.id, { eventId, name, timestamp, data, cursor: null }, eventId);
        r.body?.cancel().catch(() => {});
        if (r.ok) return { ok: true };
        if (r.status === 410) { await sb.from(SUBS).delete().eq("id", s.id); return { ok: false, error: "This AI ended its subscription. Ask it to subscribe again (steps in Settings)." }; }
        last = `This AI's app refused the call (${r.status}).`;
        if (r.status < 500 && r.status !== 425 && r.status !== 429) break;
      } catch { /* try again */ }
    }
    return { ok: false, error: last };
  };
  const out = await Promise.all(subs.map(send));
  return out.find((r) => r.ok) || out[0];
}
