/** Outside services connected by their MCP address: signing in, their tools, and using them. Generators have their own table and code (phase9/mcp*). */
import crypto from "node:crypto";
import { privateWork } from "../database.js";
import { CONNECTORS } from "../mysql/ddl.js";
import { open, seal } from "../mysql/functions/keys.js";
import type { Tx } from "../mysql/store.js";
import { clientAddress, discover, labelFrom, register, speak, tokenRequest } from "../phase9/mcpAuth.js";

export const T = "studio_connectors";
export const work = <R>(f: (tx: Tx) => Promise<R>) => privateWork(Object.keys(CONNECTORS), f);
export interface Tool { name: string; title: string; about: string; reads: boolean; schema: any }
export interface Connector { id: string; slug: string | null; name: string; url: string; enabled: boolean; secret: string | null; signed_in: boolean; way: "oauth" | "key" | "open" | null; account: string | null; tools: Tool[]; ai_tools: string[]; last_error: string | null; connected_at: string | null; created_at: string; updated_at: string }
/** Everything needed to speak to the service, kept as one sealed text. */
interface Secret { /** The owner's own app at this service, typed in by hand. */ own?: boolean; client?: string; client_secret?: string | null; redirect?: string; issuer?: string; token_endpoint?: string; resource?: string; access?: string; refresh?: string; until?: number | null; key?: string; header?: string; pending?: { state: string; verifier: string; at: number } }
const refused = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** Only public https addresses: a connector must never reach the server's own network. */
export function goodUrl(raw: string): string {
  let u: URL; try { u = new URL(raw.trim()); } catch { throw refused("That is not a web address."); }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password) throw refused("The address must start with https:// and hold no password.");
  if (!h.includes(".") || /^[\d.]+$|^\[|:|(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h) || (u.port && u.port !== "443")) throw refused("That address is not reachable from the internet.");
  u.hash = ""; return u.toString().replace(/\/$/, (m) => (u.pathname === "/" ? "" : m));
}
export const get = (id: string) => work((tx) => tx.get(T, id)) as Promise<Connector | null>;
const must = async (id: string) => { const c = /^[0-9a-f-]{36}$/.test(id) ? await get(id) : null; if (!c) throw refused("That connector is not here any more.", 404); return c; };
const secretOf = (c: Connector): Secret => { try { return c.secret ? JSON.parse(open(c.secret, c.id)) : {}; } catch { return {}; } };
export const change = (id: string, patch: Partial<Connector>, secret?: Secret) => work(async (tx) => { const r = await tx.get(T, id); return r ? ((await tx.change(T, r, { ...patch, ...(secret ? { secret: seal(JSON.stringify(secret), id) } : {}), updated_at: tx.now })) as unknown as Connector) : null; });

/** What the page may see. The sealed sign-in is not in it. */
export const shown = (c: Connector) => ({ id: c.id, slug: c.slug, name: c.name, url: c.url, enabled: c.enabled, signed_in: c.signed_in, own_app: secretOf(c).own === true, way: c.way, account: c.account, tools: c.tools, ai_tools: c.ai_tools, last_error: c.last_error, connected_at: c.connected_at });

const asTool = (t: any): Tool => {
  const a = t.annotations || {}, verb = /^(?:[\w]+[-_.])?(get|list|search|read|find|fetch|query|describe|view|lookup|check|show|count|download)/i.test(String(t.name));
  // The service says whether a tool only reads. When it says nothing, only a clear reading name counts, and a "destructive" mark always wins.
  return { name: String(t.name).slice(0, 120), title: String(t.title || a.title || t.name).slice(0, 120), about: String(t.description || "").slice(0, 700), reads: a.destructiveHint === true ? false : typeof a.readOnlyHint === "boolean" ? a.readOnlyHint : verb, schema: JSON.stringify(t.inputSchema || {}).length < 12_000 ? t.inputSchema || {} : { type: "object" } };
};

const turns = new Map<string, Promise<Secret>>();
async function fresh(c: Connector): Promise<Secret> {
  const s = secretOf(c);
  if (!s.access || !s.until || s.until - Date.now() > 60_000) return s;
  if (!s.refresh) { await change(c.id, { signed_in: false, last_error: "The sign-in ran out. Connect it again." }); throw refused(`${c.name} signed out. Connect it again.`, 409); }
  // One renewal at a time: many services accept each renewal key only once.
  const at = turns.get(c.id) || (async () => {
    try {
      const t = await tokenRequest(s.token_endpoint!, { grant_type: "refresh_token", refresh_token: s.refresh!, client_id: s.client!, ...(s.resource ? { resource: s.resource } : {}) }, s.client_secret);
      const next = { ...s, access: t.access_token, refresh: t.refresh_token || s.refresh, until: t.expires_in ? Date.now() + t.expires_in * 1000 : null };
      await change(c.id, { last_error: null }, next); return next;
    } catch (e: any) { await change(c.id, { last_error: "The sign-in could not be renewed. Connect it again." }); throw refused(`${c.name} did not renew the sign-in. Connect it again.`, 409); }
  })().finally(() => turns.delete(c.id));
  turns.set(c.id, at);
  return at;
}
async function say(c: Connector, tool: string, args: Record<string, unknown>) {
  const s = await fresh(c);
  try { return await speak(s.access ? { token: s.access, url: c.url } : s.key ? { token: s.key, url: c.url, header: s.header } : { token: "", url: c.url }, tool, args); }
  catch (e: any) { if (e?.status === 401) await change(c.id, { last_error: `${c.name} refused the sign-in. Connect it again.` }); throw e; }
}
/** What AIs may use after the tools were read again: what was allowed and is still there, and every new tool that only looks. */
export const allowedAfter = (before: Pick<Connector, "tools" | "ai_tools">, now: Tool[]) => now.filter((t) => before.ai_tools.includes(t.name) || (t.reads && !before.tools.some((x) => x.name === t.name))).map((t) => t.name);
/** Reads the list of tools again. */
export async function learn(id: string): Promise<Connector> {
  const c = await must(id), r: any = await say(c, "tools/list", {}), tools: Tool[] = (Array.isArray(r?.tools) ? r.tools : []).slice(0, 200).map(asTool);
  return (await change(id, { tools, ai_tools: allowedAfter(c, tools), signed_in: true, last_error: null, connected_at: c.connected_at || new Date().toISOString() }))!;
}

export async function add(p: { slug?: string | null; name: string; url: string }): Promise<Connector> {
  const url = goodUrl(p.url);
  return work(async (tx) => {
    const old = await tx.row(T, "WHERE t.url=? LIMIT 1", url);
    if (old) return old as unknown as Connector;
    if ((await tx.num("SELECT COUNT(*) FROM studio_connectors")) >= 60) throw refused("That is the most connectors Studio OS keeps. Remove one first.");
    return (await tx.insert(T, { id: crypto.randomUUID(), slug: p.slug || null, name: p.name, url })) as unknown as Connector;
  });
}
/** Starts a sign-in. A service that needs none is connected at once. */
export async function start(id: string, redirect: string): Promise<{ url?: string; connected?: true }> {
  const c = await must(id), s = secretOf(c);
  let meta; try { meta = await discover(c.url); }
  catch (e) { try { await learn(id); await change(id, { way: "open" }); return { connected: true }; } catch { throw refused(`${c.name} did not offer a sign-in. If it gives you an API key, add that instead.`, 502); } }
  for (const u of [meta.authorization_endpoint, meta.token_endpoint, meta.registration_endpoint]) if (u) goodUrl(u);
  let client = s.client, client_secret = s.client_secret ?? null;
  if (!s.own && (!client || s.redirect !== redirect || s.issuer !== meta.issuer)) {
    if (meta.byAddress) { client = clientAddress(redirect); client_secret = null; }
    else if (meta.registration_endpoint) {
      try { ({ client_id: client, client_secret } = await register(meta.registration_endpoint, redirect)); }
      catch (e: any) { const why = `${c.name} does not accept Studio OS as an app yet (${String(e?.message || "refused").slice(0, 120)})`; await change(id, { last_error: why }); throw refused(`${why}. If it gives you an API key, add that instead.`, 502); }
    } else throw refused(`${c.name} only accepts apps it has approved itself. If it gives you an API key, add that instead.`, 502);
  }
  const verifier = crypto.randomBytes(32).toString("base64url"), state = `${id}.${crypto.randomBytes(24).toString("base64url")}`, scopes = [...new Set([...meta.asks, ...(meta.offline ? ["offline_access"] : [])])];
  await change(id, { last_error: null }, { ...s, client, client_secret, redirect, issuer: meta.issuer, token_endpoint: meta.token_endpoint, resource: meta.resource, pending: { state, verifier, at: Date.now() } });
  const u = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: client!, redirect_uri: redirect, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state, resource: meta.resource })) u.searchParams.set(k, v);
  if (scopes.length) u.searchParams.set("scope", scopes.join(" "));
  return { url: u.toString() };
}
export async function finish(state: string, code: string, error: string): Promise<Connector> {
  const c = await must(state.split(".")[0]), s = secretOf(c), p = s.pending;
  if (!p || p.state.length !== state.length || !crypto.timingSafeEqual(Buffer.from(p.state), Buffer.from(state)) || Date.now() - p.at > 15 * 60_000) throw refused("This sign-in is too old. Start it again.");
  delete s.pending; await change(c.id, {}, s);
  if (error || !code) throw refused(error || "The sign-in was not finished.");
  const t = await tokenRequest(s.token_endpoint!, { grant_type: "authorization_code", code, redirect_uri: s.redirect!, client_id: s.client!, code_verifier: p.verifier, ...(s.resource ? { resource: s.resource } : {}) }, s.client_secret);
  await change(c.id, { signed_in: true, way: "oauth", account: labelFrom(t), connected_at: new Date().toISOString(), last_error: null }, { ...s, access: t.access_token, refresh: t.refresh_token, until: t.expires_in ? Date.now() + t.expires_in * 1000 : null });
  return learn(c.id).catch(async () => (await change(c.id, { last_error: "Signed in, but its tools could not be read yet. Press Refresh." }))!);
}
export async function useKey(id: string, key: string, header: string): Promise<Connector> {
  const c = await must(id), was = c.secret, s = secretOf(c); await change(id, { way: "key" }, { ...(s.own ? { own: true, client: s.client, client_secret: s.client_secret } : {}), key, header });
  try { return await learn(id); } catch (e: any) { await work(async (tx) => { const r = await tx.get(T, id); if (r) await tx.change(T, r, { secret: was, way: c.way, signed_in: c.signed_in }); }); throw refused(`${c.name} did not accept this key.`, 502); }
}
/** Keeps the ID and secret of the owner's own app at a service that only accepts registered apps. */
export async function useApp(id: string, client: string, client_secret: string): Promise<Connector> {
  const c = await must(id);
  return (await change(c.id, { signed_in: false, way: null, account: null, last_error: null }, { own: true, client, client_secret: client_secret || null }))!;
}
export async function signOut(id: string) {
  const c = await must(id), s = secretOf(c); // the app's ID and secret stay, so signing in again needs no typing
  return change(id, { signed_in: false, way: null, account: null, tools: [], ai_tools: [], last_error: null, connected_at: null }, s.own ? { own: true, client: s.client, client_secret: s.client_secret } : {});
}
export const forget = (id: string) => work(async (tx) => { const r = await tx.get(T, id); if (r) await tx.remove(T, [r]); });

/** Checks a tool is there and may be used, then uses it. `by` an AI, only what the owner ticked for AIs. */
export async function use(id: string, name: string, args: Record<string, unknown>, by: "owner" | "ai"): Promise<{ text: string; failed: boolean }> {
  const c = await must(id), t = c.tools.find((x) => x.name === name);
  if (!c.enabled || !c.signed_in) throw refused(`${c.name} is not connected.`, 409);
  if (!t) throw refused(`${c.name} has no tool called ${name}.`, 404);
  if (by === "ai" && !c.ai_tools.includes(name)) throw refused(`The owner has not allowed AIs to use ${name} in ${c.name}. It can be switched on in Settings, Connectors.`, 403);
  const r: any = await say(c, name, args);
  const text = (Array.isArray(r?.content) ? r.content : []).map((x: any) => (x.type === "text" ? x.text : x.type === "resource_link" ? x.uri : x.type === "resource" ? x.resource?.text || x.resource?.uri || "" : `[${x.type}]`)).join("\n") || (r?.structuredContent ? JSON.stringify(r.structuredContent, null, 1) : "");
  return { text: text.slice(0, 60_000), failed: r?.isError === true };
}
export const all = () => work((tx) => tx.rows(T, "WHERE t.id IS NOT NULL ORDER BY t.created_at")) as unknown as Promise<Connector[]>;
