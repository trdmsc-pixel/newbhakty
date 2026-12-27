/** One round with Google Calendar: read what changed there, bring it here, then write what changed here. The studio has its own calendar in Google; the owner's other calendars are only read. */
import { nextTaskKey } from "../mysql/functions/tools.js";
import type { Row, Tx } from "../mysql/store.js";
import { DEFAULTS, account, asker, work, type Account, type Ask, type Cal, type Ev, type Settings } from "./google.js";
import { addDays, dayIn, eventId, hashOf, lineOf, movedHere, taskNews, wanted, type Link, type World } from "./plan.js";

export const settingsOf = (a: Pick<Account, "settings">): Settings => ({ ...DEFAULTS, ...(a.settings || {}) });
const L = "studio_calendar_links", MOST = 80;
async function every(ask: Ask, path: string, query: Record<string, string>, most = 2500): Promise<any[]> {
  const out: any[] = [];
  for (let pageToken: string | undefined; out.length < most; ) { const j = await ask(path, { query: { ...query, pageToken } }); out.push(...(j.items || [])); if (!(pageToken = j.nextPageToken)) break; }
  return out;
}
const asEvent = (e: any, cal: string): Ev => {
  const day = Boolean(e.start?.date), video = e.hangoutLink || (e.conferenceData?.entryPoints || []).find((p: any) => p.entryPointType === "video")?.uri || /https:\/\/(?:[\w-]+\.)?(?:zoom\.us|teams\.microsoft\.com|meet\.google\.com|teams\.live\.com)\/[^\s"<>)]+/.exec(`${e.location || ""} ${e.description || ""}`)?.[0] || "";
  return { id: e.id, cal, uid: e.iCalUID || "", title: String(e.summary || "Busy").slice(0, 200), from: day ? e.start.date : new Date(e.start.dateTime).toISOString(), to: day ? e.end?.date || addDays(e.start.date, 1) : new Date(e.end?.dateTime || e.start.dateTime).toISOString(), all_day: day, place: String(e.location || "").slice(0, 200), link: video, url: String(e.htmlLink || ""), busy: e.transparency !== "transparent", answer: (e.attendees || []).find((x: any) => x.self)?.responseStatus || "" };
};
const LIVE_TASK = "WHERE t.archived_at IS NULL AND (t.do_date IS NOT NULL OR t.due_date IS NOT NULL OR t.id IN (SELECT ref_id FROM studio_calendar_links WHERE kind='task')) AND (t.status<>'done' OR t.id IN (SELECT ref_id FROM studio_calendar_links WHERE kind='task'))";
const world = async (tx: Tx) => ({
  tasks: await tx.rows("studio_tasks", LIVE_TASK), projects: await tx.rows("studio_projects", "WHERE t.archived_at IS NULL"), clients: await tx.rows("studio_clients", "WHERE t.id IS NOT NULL"),
  gates: await tx.rows("studio_gates", "WHERE t.due_date IS NOT NULL AND t.archived_at IS NULL AND t.status<>'approved'"), meetings: await tx.rows("studio_mail_smart", "WHERE t.state='booked' AND t.starts_at IS NOT NULL"), links: (await tx.rows(L, "WHERE t.id IS NOT NULL")) as unknown as Link[],
});

export async function syncCalendar(): Promise<{ in: number; out: number; more?: boolean } | null> {
  const a = await work(async (tx) => {
    const r = (await tx.row("studio_calendar", "WHERE t.active=1 LIMIT 1 FOR UPDATE")) as Account | null;
    if (!r || r.needs_reconnect || (r.claimed_at && Date.now() - Date.parse(r.claimed_at) < 3 * 60_000)) return null;
    return (await tx.change("studio_calendar", r as any, { claimed_at: tx.now })) as unknown as Account;
  });
  if (!a) return null;
  const began = new Date().toISOString();
  try {
    const done = await round(a);
    await work((tx) => tx.update("studio_calendar", "t.id=?", [a.id], { claimed_at: null, synced_at: done.more ? null : began, last_error: null, updated_at: tx.now }));
    return done;
  } catch (e: any) {
    // Looked at: not again before the next regular round, and the owner sees why.
    await work((tx) => tx.update("studio_calendar", "t.id=?", [a.id], { claimed_at: null, synced_at: began, last_error: String(e?.message || "Google Calendar could not be reached.").slice(0, 240) }));
    throw e;
  }
}

async function round(a: Account): Promise<{ in: number; out: number; more?: boolean }> {
  const ask = await asker(a), s = settingsOf(a), now = Date.now(), iso = (d: number) => new Date(now + d * 864e5).toISOString();
  // 1. The owner's calendars, and the studio's own one.
  const list = await every(ask, "/users/me/calendarList", { maxResults: "250", showHidden: "true" }), main = list.find((c) => c.primary), zone = main?.timeZone || a.zone || "Asia/Kolkata";
  let own = a.calendar_id && list.some((c) => c.id === a.calendar_id) ? a.calendar_id : null, fresh = false;
  if (!own) { own = String((await ask("/calendars", { method: "POST", body: { summary: "Studio OS", description: "Tasks, dates and meetings from Studio OS. An event you add here becomes a task.", timeZone: zone } })).id); fresh = true; }
  const calendars: Cal[] = list.filter((c) => c.id !== own && !c.deleted).map((c) => ({ id: c.id, name: String(c.summaryOverride || c.summary || c.id).slice(0, 80), color: String(c.backgroundColor || ""), primary: Boolean(c.primary), on: a.calendars.find((o) => o.id === c.id)?.on ?? Boolean(c.primary) })).sort((x, y) => Number(y.primary) - Number(x.primary) || x.name.localeCompare(y.name)).slice(0, 40);
  await work((tx) => tx.update("studio_calendar", "t.id=?", [a.id], { calendar_id: own, zone, calendars }));
  if (fresh) await work(async (tx) => tx.remove(L, await tx.rows(L, "WHERE t.id IS NOT NULL"))); // the old calendar is gone, so its events are too

  // 2. What the owner has on, in the calendars they chose. One that cannot be read does not stop the others.
  const seen: Ev[] = [];
  for (const c of calendars.filter((c) => c.on)) try {
    const got = await every(ask, `/calendars/${encodeURIComponent(c.id)}/events`, { singleEvents: "true", orderBy: "startTime", timeMin: iso(-1), timeMax: iso(45), maxResults: "250" }, 500);
    seen.push(...got.filter((e) => e.status !== "cancelled" && e.eventType !== "workingLocation" && (e.start?.dateTime || e.start?.date)).map((e) => asEvent(e, c.id)).filter((e) => e.answer !== "declined"));
  } catch (e: any) { if (c.primary) throw e; }
  seen.sort((x, y) => x.from.localeCompare(y.from));

  // 3. Our own calendar: what was moved, renamed, ticked, taken off or added there.
  const ours = fresh ? [] : await every(ask, `/calendars/${encodeURIComponent(own!)}/events`, { singleEvents: "true", showDeleted: "true", timeMin: iso(-40), timeMax: iso(400), maxResults: "250" });
  const byId = new Map(ours.map((e) => [e.id, e]));
  const took = await work(async (tx) => {
    let n = 0;
    const w = await world(tx), linked = new Map(w.links.map((l) => [l.event_id, l])), client = new Map(w.clients.map((c) => [c.id, c])), project = new Map(w.projects.map((p) => [p.id, p]));
    for (const l of w.links) {
      const e = byId.get(l.event_id);
      if (!e || l.state !== "on") continue;
      if (e.status === "cancelled") { await tx.change(L, l as any, { state: "off", updated_at: tx.now }); n++; continue; }
      if (l.kind === "task") {
        const t = w.tasks.find((x) => x.id === l.ref_id), p = project.get(t?.project_id), hidden = s.hide && Boolean(p?.is_confidential || client.get(p?.client_id)?.is_confidential), news = t && taskNews(t, e, l.sent, zone, hidden);
        if (!t || !news) continue;
        // Changed in both places: the later one counts.
        if (movedHere(t, l.sent!, zone, hidden) && Date.parse(t.updated_at) > Date.parse(e.updated || 0)) { await tx.change(L, l as any, { hash: null }); continue; }
        if (Object.keys(news.patch).length) await tx.change("studio_tasks", t, { ...news.patch, ...(news.patch.status ? { completed_at: news.patch.status === "done" ? tx.now : null, ...(news.patch.status === "done" ? { is_in_now: false } : {}) } : {}), updated_at: tx.now });
        await tx.change(L, l as any, { sent: lineOf(e), hash: null, ...(news.slot !== undefined ? { slot_from: news.slot?.from ?? null, slot_to: news.slot?.to ?? null } : {}), updated_at: tx.now });
        n++;
      } else if (l.kind === "meeting" && l.sent && lineOf(e) !== l.sent && e.start?.dateTime) {
        const m = w.meetings.find((x) => x.id === l.ref_id);
        if (m) { await tx.change("studio_mail_smart", m, { starts_at: new Date(e.start.dateTime).toISOString(), ends_at: new Date(e.end.dateTime).toISOString(), all_day: false, updated_at: tx.now }); await tx.change(L, l as any, { sent: lineOf(e), hash: null }); n++; }
      }
    }
    // Something new in the studio's calendar is a task. A repeating one stays an event.
    if (s.tasks) for (const e of ours) {
      if (linked.has(e.id) || e.status === "cancelled" || e.extendedProperties?.private?.sos || e.recurringEventId || !e.summary || !(e.start?.date || e.start?.dateTime) || Date.parse(e.start.dateTime || e.start.date) < now - 2 * 864e5) continue;
      n += Number(await fromGoogle(tx, e, w.projects, zone));
    }
    return n;
  });

  // 4. What should stand there now.
  const w: World = { ...(await work(world)), seen, zone, settings: s, origin: (process.env.STUDIO_MCP_ORIGIN || "https://www.thechantingstudio.in").replace(/\/$/, ""), now };
  const want = wanted(w), key = (k: string, r: string) => `${k}:${r}`, have = new Map(w.links.map((l) => [key(l.kind, l.ref_id), l])), keep = new Set(want.map((x) => key(x.kind, x.ref)));
  const path = `/calendars/${encodeURIComponent(own!)}/events`, jobs: (() => Promise<void>)[] = [];
  for (const x of want) {
    const l = have.get(key(x.kind, x.ref)), hash = hashOf(x.body), e = l && byId.get(l.event_id);
    if (l?.state === "off" || (l?.hash === hash && !(e && x.kind !== "task" && x.kind !== "meeting" && lineOf(e) !== l.sent))) continue; // a date moved in Google goes back: those are set in the project
    jobs.push(async () => {
      const id = l?.event_id || eventId(x.kind, x.ref), put = () => ask(`${path}/${id}`, { method: "PUT", query: { sendUpdates: "none" }, body: { ...x.body, status: "confirmed" } });
      const r = l ? await put().catch((err) => { if (err.status === 404) return ask(path, { method: "POST", query: { sendUpdates: "none" }, body: { ...x.body, id } }); throw err; })
        : await ask(path, { method: "POST", query: { sendUpdates: "none" }, body: { ...x.body, id } }).catch((err) => { if (err.status === 409) return put(); throw err; });
      await work(async (tx) => { const at = await tx.row(L, "WHERE t.kind=? AND t.ref_id=? LIMIT 1", x.kind, x.ref), v = { event_id: id, hash, sent: lineOf(r), updated_at: tx.now }; if (at) await tx.change(L, at, v); else await tx.insert(L, { id: crypto.randomUUID(), kind: x.kind, ref_id: x.ref, ...v }); });
    });
  }
  for (const l of w.links) if (!keep.has(key(l.kind, l.ref_id)) && (s.tasks || l.kind !== "task" || l.event_id.startsWith("sos"))) jobs.push(async () => {
    if (l.state === "on" && (l.kind !== "task" || !w.tasks.find((t) => t.id === l.ref_id && t.status === "done"))) await ask(`${path}/${l.event_id}`, { method: "DELETE", query: { sendUpdates: "none" } }).catch((err) => { if (![404, 410].includes(err.status)) throw err; });
    await work(async (tx) => { const at = await tx.get(L, l.id); if (at) await tx.remove(L, [at]); });
  });
  const some = jobs.slice(0, MOST);
  for (let i = 0; i < some.length; i += 4) await Promise.all(some.slice(i, i + 4).map((f) => f()));
  await work((tx) => tx.update("studio_calendar", "t.id=?", [a.id], { events: seen.slice(0, 500) }));
  return { in: took, out: some.length, ...(jobs.length > MOST ? { more: true } : {}) };
}

/** "SM11 call the composer" goes to project SM11. Without a project it is a task of its own. */
async function fromGoogle(tx: Tx, e: any, projects: Row[], zone: string): Promise<boolean> {
  const ref = `gcal:${e.id}`;
  if (await tx.has("SELECT 1 FROM studio_tasks WHERE source_ref=?", ref)) return false;
  const said = String(e.summary).trim(), p = projects.find((x) => new RegExp(`(^|[^\\p{L}\\p{N}])${String(x.code).replace(/[^\w-]/g, "")}($|[^\\p{L}\\p{N}])`, "iu").test(said)), title = (p && said.toUpperCase().startsWith(String(p.code).toUpperCase()) ? said.slice(String(p.code).length).replace(/^[\s:,-]+/, "") : said).slice(0, 200) || said;
  const day = e.start.date || dayIn(e.start.dateTime, zone), n = p ? "" : String((await tx.ask("SELECT `key` k FROM studio_tasks WHERE `key` LIKE 'CAL-%'")).reduce((m, r) => Math.max(m, Number(String(r.k).slice(4)) || 0), 0) + 1);
  const owner = await tx.one("SELECT id FROM studio_members WHERE role='owner' LIMIT 1").catch(() => null), hours = e.start.dateTime ? Math.max(0.25, Math.round(((Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)) / 36e5) * 4) / 4) : 1;
  const t = await tx.insert("studio_tasks", { key: p ? await nextTaskKey(tx, p.id) : `CAL-${n}`, project_id: p?.id ?? null, title, description: e.description ? String(e.description).replace(/<[^>]+>/g, " ").slice(0, 2000) : null, type: "task", status: "todo", priority: "normal", do_date: day, estimate_hours: Math.min(24, hours), source: "manual", source_ref: ref, ...(owner ? { assignee_member_id: owner.id } : {}) });
  await tx.insert(L, { id: crypto.randomUUID(), kind: "task", ref_id: t.id, event_id: e.id, sent: lineOf(e), ...(e.start.dateTime ? { slot_from: new Date(e.start.dateTime).toISOString(), slot_to: new Date(e.end.dateTime).toISOString() } : {}) });
  return true;
}
export { account };
