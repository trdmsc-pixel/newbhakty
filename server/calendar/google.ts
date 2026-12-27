/** Google Calendar's own side: signing in, asking, and nothing else. No guest is ever invited and no invitation is ever sent from here. */
import type { Request, Response } from "express";
import { privateWork } from "../database.js";
import { CALENDAR } from "../mysql/ddl.js";
import { readKey, saveKey } from "../mysql/functions/keys.js";
import type { Tx } from "../mysql/store.js";

export const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.app.created"];
const env = (k: string) => (process.env[k] || "").trim();
/** The same Google app as Drive, so its return address is already known to Google. */
export const clientId = () => env("GOOGLE_DRIVE_CLIENT_ID") || env("GOOGLE_CLIENT_ID");
const clientSecret = () => env("GOOGLE_DRIVE_CLIENT_SECRET") || env("GOOGLE_CLIENT_SECRET");
export const API_OFF = "The Google Calendar API is still off for this app. Turn it on in the project below, wait about five minutes, then press Sync now.";
/** Google Cloud has one switch per project, and a client id begins with its project's number: this opens the right one. */
export const turnOn = (id = clientId()) => { const project = /^(\d{6,})-/.exec(id)?.[1]; return project ? { project, url: `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=${project}` } : null; };
export const configured = () => Boolean(clientId() && clientSecret());
export const work = <T>(f: (tx: Tx) => Promise<T>) => privateWork([...Object.keys(CALENDAR), "studio_mail_smart"], f);

export interface Settings { tasks: boolean; dates: boolean; meetings: boolean; hide: boolean }
export const DEFAULTS: Settings = { tasks: true, dates: true, meetings: true, hide: true };
export interface Cal { id: string; name: string; color: string; primary: boolean; on: boolean }
export interface Ev { id: string; cal: string; uid: string; title: string; from: string; to: string; all_day: boolean; place: string; link: string; url: string; busy: boolean; answer: string }
export interface Account { id: string; email: string; secret_id: string | null; calendar_id: string | null; zone: string | null; settings: Partial<Settings>; calendars: Cal[]; events: Ev[]; active: boolean; needs_reconnect: boolean; last_error: string | null; synced_at: string | null; claimed_at: string | null }
export const account = (tx: Tx) => tx.row("studio_calendar", "WHERE t.active=1 LIMIT 1") as Promise<Account | null>;

const post = async (body: Record<string, string>) => {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...body }), signal: AbortSignal.timeout(12_000) });
  return { ok: r.ok, j: (await r.json().catch(() => ({}))) as any };
};
let kept: { id: string; at: number; token: string } | null = null;
export const forgetToken = () => { kept = null; };
async function token(a: Account): Promise<string> {
  if (kept?.id === a.id && Date.now() - kept.at < 50 * 60_000) return kept.token;
  const refresh = await work((tx) => readKey(tx, a.secret_id));
  const { ok, j } = refresh ? await post({ refresh_token: refresh, grant_type: "refresh_token" }) : { ok: false, j: { error: "invalid_grant" } };
  if (!ok || !j.access_token) {
    // Only Google's own "this sign-in is over" asks for a new one; a hiccup is tried again on the next round.
    if (j.error === "invalid_grant") { await work((tx) => tx.update("studio_calendar", "t.id=?", [a.id], { needs_reconnect: true, last_error: "Google signed the calendar out. Connect it again." })); throw Object.assign(new Error("Google signed the calendar out. Connect it again."), { status: 409 }); }
    throw Object.assign(new Error("Google did not answer. It is tried again in a few minutes."), { status: 502 });
  }
  kept = { id: a.id, at: Date.now(), token: j.access_token };
  return j.access_token;
}
export type Ask = (path: string, init?: { method?: string; body?: unknown; query?: Record<string, string | undefined> }) => Promise<any>;
export async function asker(a: Account): Promise<Ask> {
  const t = await token(a);
  return async (path, init = {}) => {
    const qs = new URLSearchParams(Object.entries(init.query || {}).filter((e): e is [string, string] => e[1] !== undefined));
    for (let turn = 0; ; turn++) {
      const r = await fetch(`https://www.googleapis.com/calendar/v3${path}${qs.size ? `?${qs}` : ""}`, { method: init.method || "GET", headers: { Authorization: `Bearer ${t}`, ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined, signal: AbortSignal.timeout(20_000) });
      if (r.status === 204) return null;
      const j: any = await r.json().catch(() => ({}));
      if (r.ok) return j;
      const why = String(j?.error?.message || `Google Calendar answered ${r.status}`), slow = r.status === 429 || (r.status === 403 && /rate ?limit/i.test(why)) || r.status >= 500;
      if (slow && turn < 2) { await new Promise((f) => setTimeout(f, 700 * 2 ** turn)); continue; }
      if (r.status === 401) kept = null;
      if (r.status === 403) console.warn(`[calendar] Google says: ${why.slice(0, 160)}`); // names the project, nothing private
      throw Object.assign(new Error(/has not been used in project|is disabled/i.test(why) ? API_OFF : why), { status: r.status });
    }
  };
}

/** Google sends the owner back here after they said yes. */
export async function calendarReturn(req: Request, res: Response, redirect: string) {
  const back = (how: string, detail = "") => res.redirect(302, `/studio-os/settings?calendar=${how}${detail ? `&detail=${encodeURIComponent(detail.replace(/[^\w .,:/@-]/g, "").slice(0, 160))}` : ""}`);
  if (req.query.error) return back("denied");
  try {
    const { ok, j } = await post({ code: String(req.query.code || ""), redirect_uri: redirect, grant_type: "authorization_code" });
    if (!ok || !j.refresh_token) return back("failed", "Google did not finish the sign-in. Try once more");
    if (!/calendar\.events/.test(j.scope || "") || !/calendar\.app\.created/.test(j.scope || "")) return back("failed", "Calendar access was not ticked on Google's page. Connect again and tick every Calendar box");
    const who = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(12_000) }).then((r) => r.json()).catch(() => null) as any;
    const email = String(who?.email || "").toLowerCase();
    if (!email) return back("failed", "Google did not say which account this is. Try once more");
    await work(async (tx) => {
      const all = (await tx.rows("studio_calendar", "WHERE t.id IS NOT NULL")) as any[], same = all.find((a) => a.email === email);
      for (const a of all) if (a !== same && a.active) await tx.change("studio_calendar", a, { active: false, updated_at: tx.now });
      const secret = await saveKey(tx, `studio_calendar_${email}`, j.refresh_token), fresh = { secret_id: secret, active: true, needs_reconnect: false, last_error: null, synced_at: null, claimed_at: null };
      if (same) await tx.change("studio_calendar", same, { ...fresh, updated_at: tx.now }); else await tx.insert("studio_calendar", { id: crypto.randomUUID(), email, settings: DEFAULTS, ...fresh });
    });
    forgetToken();
    return back("connected");
  } catch (e: any) { console.error("[calendar]", e?.code || e?.name); return back("failed", "The calendar could not be saved. Try once more"); }
}
