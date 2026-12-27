/** Google Calendar in Studio OS. Owner only. Nothing here invites or writes to anybody else. */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ownDatabase } from "../database.js";
import { signState } from "../phase3/gmail.js";
import { redirectUri } from "../phase9/drive.js";
import { extractBearerToken, verifyCronOrOwnerAuth, verifyOwnerJwt } from "../studioOsRoutes.js";
import { DEFAULTS, SCOPES, account, asker, clientId, configured, forgetToken, work, type Account, turnOn } from "./google.js";
import { dayIn, eventId, fitDay, moment, taskDay } from "./plan.js";
import { settingsOf, syncCalendar } from "./sync.js";

const when = z.iso.datetime({ offset: true });
const EVENT = z.object({ title: z.string().trim().min(1).max(200), from: when, minutes: z.number().int().min(5).max(24 * 60), place: z.string().trim().max(200).optional(), meet: z.boolean().optional() });
const SLOTS = z.object({ slots: z.array(z.object({ id: z.uuid(), from: when, to: when }).or(z.object({ id: z.uuid(), from: z.null(), to: z.null() }))).min(1).max(30) });
const SET = z.object({ settings: z.object({ tasks: z.boolean(), dates: z.boolean(), meetings: z.boolean(), hide: z.boolean() }).partial().optional(), calendars: z.record(z.string(), z.boolean()).optional() });

/** After a change made here: look at Google right away, without keeping the owner waiting. */
const soon = () => void syncCalendar().catch((e: any) => console.error("[calendar]", e?.code || e?.status || e?.name));

export function registerCalendarRoutes(app: Express) {
  const safe = (f: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (!(await verifyOwnerJwt(extractBearerToken(req))).ok) return void res.status(401).json({ error: "Unauthorized." });
    if (!ownDatabase()) return void res.status(503).json({ error: "Not available." });
    try { await f(req, res); } catch (e: any) { if (!e?.status) console.error("[calendar]", e?.code || e?.name); res.status(e?.status >= 400 && e.status < 600 && e.status !== 401 ? e.status : 502).json({ error: e?.status ? e.message : "The calendar did not answer. Try again in a minute." }); }
  };
  const mine = async () => { const a = await work(account); if (!a || a.needs_reconnect) throw Object.assign(new Error("Connect Google Calendar first, in Settings, Connectors."), { status: 409 }); return a; };
  const view = async (a: Account | null) => !a ? { connected: false, configured: configured(), settings: DEFAULTS, calendars: [], events: [], slots: [], counts: {} } : {
    connected: true, configured: configured(), email: a.email, needs_reconnect: a.needs_reconnect, error: a.last_error, turn_on: /Calendar API is .*off/.test(a.last_error || "") ? turnOn() : null, synced_at: a.synced_at, zone: a.zone, settings: settingsOf(a), calendars: a.calendars, events: a.events,
    ...(await work(async (tx) => { const l = await tx.rows("studio_calendar_links", "WHERE t.state='on'"); return { slots: l.filter((x) => x.kind === "task" && x.slot_from).map((x) => ({ id: x.ref_id, from: x.slot_from, to: x.slot_to })), counts: l.reduce((c: Record<string, number>, x) => ({ ...c, [x.kind]: (c[x.kind] || 0) + 1 }), {}) }; })),
  };

  app.get("/api/studio-os/calendar", safe(async (_req, res) => {
    const a = await work(account);
    if (a && !a.needs_reconnect && (!a.synced_at || Date.now() - Date.parse(a.synced_at) > 90_000)) soon();
    res.json(await view(a));
  }));
  app.get("/api/studio-os/calendar/auth-url", safe(async (req, res) => {
    if (!configured()) return res.status(400).json({ error: "The Google sign-in keys are missing on the server." });
    const p = new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri(req), response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", include_granted_scopes: "false", state: signState({ kind: "calendar" }) });
    const a = await work(account); if (a) p.set("login_hint", a.email);
    res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${p}` });
  }));
  app.post("/api/studio-os/calendar/sync", safe(async (_req, res) => { await mine(); const did = await syncCalendar(); res.json({ did, ...(await view(await work(account))) }); }));
  app.post("/api/studio-os/calendar/settings", safe(async (req, res) => {
    const b = SET.safeParse(req.body); if (!b.success) return res.status(400).json({ error: "That setting is not known." });
    await work(async (tx) => { const a = await account(tx); if (a) await tx.change("studio_calendar", a as any, { settings: { ...settingsOf(a), ...(b.data.settings || {}) }, calendars: a.calendars.map((c) => ({ ...c, on: b.data.calendars?.[c.id] ?? c.on })), updated_at: tx.now }); });
    soon(); res.json(await view(await work(account)));
  }));
  /** Forgets the sign-in here. What is in Google stays there, and Drive and Mail are not touched. */
  app.post("/api/studio-os/calendar/disconnect", safe(async (_req, res) => {
    await work(async (tx) => { const a = await account(tx); if (!a) return; const k = await tx.get("studio_keys", a.secret_id); await tx.change("studio_calendar", a as any, { active: false, secret_id: null, events: [], synced_at: null, updated_at: tx.now }); if (k) await tx.remove("studio_keys", [k]); });
    forgetToken(); res.json(await view(null));
  }));
  /** A new event in the owner's own calendar, with a Meet link if they want one. Without guests. */
  app.post("/api/studio-os/calendar/event", safe(async (req, res) => {
    const b = EVENT.safeParse(req.body); if (!b.success) return res.status(400).json({ error: "Give it a title, a day and a time." });
    const a = await mine(), ask = await asker(a), zone = a.zone || "Asia/Kolkata", d = b.data;
    const e = await ask("/calendars/primary/events", { method: "POST", query: { sendUpdates: "none", ...(d.meet ? { conferenceDataVersion: "1" } : {}) }, body: { summary: d.title, ...(d.place ? { location: d.place } : {}), start: { dateTime: new Date(d.from).toISOString(), timeZone: zone }, end: { dateTime: new Date(Date.parse(d.from) + d.minutes * 60e3).toISOString(), timeZone: zone }, ...(d.meet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}) } });
    await syncCalendar().catch(() => null);
    res.json({ link: e.hangoutLink || "", url: e.htmlLink || "", ...(await view(await work(account))) });
  }));
  /** Today's open tasks laid into the free hours. Only a suggestion until the owner says yes. */
  app.post("/api/studio-os/calendar/plan", safe(async (_req, res) => {
    const a = await mine(), zone = a.zone || "Asia/Kolkata", today = dayIn(new Date(), zone);
    const { tasks, set, links } = await work(async (tx) => ({ tasks: await tx.rows("studio_tasks", "WHERE t.archived_at IS NULL AND t.status IN ('todo','in_progress','revising') AND (t.is_in_now=1 OR t.do_date IS NOT NULL OR t.due_date IS NOT NULL)"), set: (await tx.rows("studio_settings", "LIMIT 1"))[0] as any, links: await tx.rows("studio_calendar_links", "WHERE t.kind='task' AND t.slot_from IS NOT NULL AND t.state='on'") }));
    const has = new Set(links.filter((l) => dayIn(l.slot_from, zone) === today).map((l) => l.ref_id)), rank: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
    const due = tasks.filter((t) => !has.has(t.id) && (t.is_in_now || (taskDay(t, zone) || "9") <= today)).sort((x, y) => Number(y.is_in_now) - Number(x.is_in_now) || (rank[x.priority] ?? 2) - (rank[y.priority] ?? 2) || String(x.due_date || "9").localeCompare(String(y.due_date || "9"))).slice(0, 12);
    const clock = (v: any, or: string) => (/^\d\d:\d\d/.test(String(v || "")) ? String(v).slice(0, 5) : or), opens = moment(today, clock(set?.studio_opens_at, "10:30"), zone).getTime(), closes = moment(today, clock(set?.studio_closes_at, "21:30"), zone).getTime();
    const busy = [...a.events.filter((e) => !e.all_day && e.busy).map((e) => ({ from: Date.parse(e.from), to: Date.parse(e.to) })), ...links.map((l) => ({ from: Date.parse(l.slot_from), to: Date.parse(l.slot_to) }))];
    res.json({ ...fitDay(due.map((t) => ({ id: t.id, key: t.key, title: t.title, hours: Number(t.estimate_hours) || 1 })), busy, Math.max(opens, Date.now()), closes), closed: Date.now() >= closes });
  }));
  /** Gives tasks their time of day, or takes it away. The task moves to that day too. */
  app.post("/api/studio-os/calendar/slots", safe(async (req, res) => {
    const b = SLOTS.safeParse(req.body); if (!b.success || b.data.slots.some((s) => s.from && Date.parse(s.to!) <= Date.parse(s.from))) return res.status(400).json({ error: "That time does not work." });
    const a = await mine(), zone = a.zone || "Asia/Kolkata";
    await work(async (tx) => {
      for (const s of b.data.slots) {
        const t = await tx.get("studio_tasks", s.id); if (!t || t.archived_at) continue;
        const l = await tx.row("studio_calendar_links", "WHERE t.kind='task' AND t.ref_id=? LIMIT 1", s.id), v = { slot_from: s.from, slot_to: s.to, state: "on", hash: null, updated_at: tx.now };
        if (s.from && taskDay(t, zone) !== dayIn(s.from, zone)) await tx.change("studio_tasks", t, { do_date: dayIn(s.from, zone), updated_at: tx.now });
        if (l) await tx.change("studio_calendar_links", l, v); else if (s.from) await tx.insert("studio_calendar_links", { id: crypto.randomUUID(), kind: "task", ref_id: s.id, event_id: eventId("task", s.id), ...v });
      }
    });
    soon(); res.json(await view(await work(account)));
  }));
  app.all("/api/cron/calendar", async (req, res) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized" });
    if (!ownDatabase()) return res.status(503).json({ error: "Not available." });
    try { res.json({ ok: true, did: await syncCalendar() }); } catch (e: any) { console.error("[calendar]", e?.status || e?.code || e?.name); res.status(502).json({ error: "Calendar sync failed." }); }
  });
}
