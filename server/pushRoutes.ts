/**
 *   ALL  /api/cron/push                  — each minute, only when something renders or waits (the database decides)
 *   POST /api/studio-os/push-presence    — { endpoint, open } Studio OS was opened or left on that device
 *   POST /api/studio-os/push-mute        — { endpoint } the running notification was swiped away there
 *   POST /api/studio-os/push-renew       — { old, subscription } the browser replaced its push address
 *
 * The last three carry no sign-in, because a service worker and a closing page have none. The endpoint itself is
 * a long secret that only that browser and this server hold, and it can only change that one device's own row.
 */
import type { Express, Request, Response } from "express";
import { getServiceSupabase, verifyCronOrOwnerAuth } from "./studioOsRoutes.js";
import { drainOutbox, isPushEndpoint } from "./pushOutbox.js";
import { runRenderPush } from "./phase9/renderPush.js";

const TABLE = "studio_push_subscriptions";
const secret = (v: unknown) => { const s = String(v || ""); return s.length > 60 && s.length < 1500 && isPushEndpoint(s) ? s : null; };

export function registerPushRoutes(app: Express) {
  app.all("/api/cron/push", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const [alerts, renders] = await Promise.allSettled([drainOutbox(sb), runRenderPush(sb)]);
    for (const r of [alerts, renders]) if (r.status === "rejected") console.error(`[push] ${r.reason?.message}`);
    const out = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" ? r.value : "failed");
    res.status(alerts.status === "rejected" || renders.status === "rejected" ? 500 : 200).json({ alerts: out(alerts), renders: out(renders) });
  });

  app.post("/api/studio-os/push-presence", async (req: Request, res: Response) => {
    const endpoint = secret(req.body?.endpoint), sb = getServiceSupabase(), now = new Date().toISOString();
    // Opened: whatever was shown is gone, so the running notification may come back after the next close.
    if (sb && endpoint) await sb.from(TABLE).update(req.body?.open === true ? { open_at: now, used_at: now, render_key: null, render_muted_at: null } : { open_at: null, used_at: now }).eq("endpoint", endpoint);
    res.status(204).end();
  });

  app.post("/api/studio-os/push-mute", async (req: Request, res: Response) => {
    const endpoint = secret(req.body?.endpoint), sb = getServiceSupabase();
    if (sb && endpoint) await sb.from(TABLE).update({ render_muted_at: new Date().toISOString() }).eq("endpoint", endpoint);
    res.status(204).end();
  });

  app.post("/api/studio-os/push-renew", async (req: Request, res: Response) => {
    const old = secret(req.body?.old), s = req.body?.subscription, fresh = secret(s?.endpoint), sb = getServiceSupabase();
    const p256dh = String(s?.keys?.p256dh || ""), auth = String(s?.keys?.auth || "");
    if (sb && old && fresh && /^[\w-]{80,100}={0,2}$/.test(p256dh) && /^[\w-]{20,30}={0,2}$/.test(auth))
      await sb.from(TABLE).update({ endpoint: fresh, keys: { p256dh, auth }, updated_at: new Date().toISOString() }).eq("endpoint", old);
    res.status(204).end();
  });
}
