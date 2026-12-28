/** Connectors: owner only, except the public card that tells services who Studio OS is, and the address they send the owner back to. */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ownDatabase } from "../database.js";
import { baseUrlFromRequest } from "../phase3/gmail.js";
import { clientDocument } from "../phase9/mcpAuth.js";
import { extractBearerToken, verifyOwnerJwt } from "../studioOsRoutes.js";
import { ask } from "./ask.js";
import { add, all, change, finish, forget, get, learn, shown, signOut, start, use, useApp, useKey } from "./store.js";

const ID = z.object({ id: z.uuid() });
const back = (req: Request) => `${baseUrlFromRequest(req)}/api/studio-os/connectors/callback`;
const page = (ok: boolean, text: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Studio OS</title><body style="font:16px system-ui;background:#141415;color:#ececec;display:grid;place-items:center;min-height:100vh;margin:0"><p style="padding:24px;text-align:center">${text.replace(/[<>&"]/g, "")}</p><script>try{window.opener&&window.opener.postMessage(${JSON.stringify({ type: "studio-connector", ok })},location.origin)}catch(e){}${ok ? "setTimeout(function(){window.opener?window.close():location.replace('/studio-os/settings?connector=1')},700)" : ""}</script></body>`;

export function registerConnectorRoutes(app: Express) {
  const safe = (f: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (!(await verifyOwnerJwt(extractBearerToken(req))).ok) return void res.status(401).json({ error: "Unauthorized." });
    if (!ownDatabase()) return void res.status(503).json({ error: "Not available." });
    try { await f(req, res); } catch (e: any) { if (!e?.status) console.error("[connectors]", e?.code || e?.name); res.status(e?.status >= 400 && e.status < 600 && e.status !== 401 ? e.status : 502).json({ error: String(e?.message || "That did not work.").slice(0, 300) }); }
  };
  const P = "/api/studio-os/connectors";
  app.get(`${P}/client.json`, (req, res) => { res.setHeader("Cache-Control", "public, max-age=3600"); res.json(clientDocument(new URL(baseUrlFromRequest(req)).origin)); });
  app.get(P, safe(async (req, res) => res.json({ return_address: back(req), connectors: (await all()).map(shown) })));
  app.post(P, safe(async (req, res) => {
    const b = z.object({ slug: z.string().max(40).nullish(), name: z.string().trim().min(1).max(60), url: z.string().max(500) }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "Give it a name and its https address." });
    res.json({ connector: shown(await add(b.data)) });
  }));
  app.post(`${P}/start`, safe(async (req, res) => { const r = await start(ID.parse(req.body).id, back(req)); res.json({ ...r, connector: shown((await get(req.body.id))!) }); }));
  app.get(`${P}/callback`, async (req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8"); res.setHeader("Cache-Control", "no-store");
    try { const c = await finish(String(req.query.state || ""), String(req.query.code || ""), String(req.query.error_description || req.query.error || "")); res.send(page(true, `${c.name} is connected. You can close this window`)); }
    catch (e: any) { res.status(400).send(page(false, e?.status ? e.message : "The sign-in did not finish. Close this window and try again")); }
  });
  app.post(`${P}/key`, safe(async (req, res) => {
    const b = z.object({ id: z.uuid(), key: z.string().trim().min(8).max(4000).refine((k) => !/\s/.test(k.replace(/^(bearer|token|basic) /i, ""))), header: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,60}$/).default("authorization") }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "That does not look like an API key." });
    res.json({ connector: shown(await useKey(b.data.id, b.data.key, b.data.header)) });
  }));
  app.post(`${P}/app`, safe(async (req, res) => {
    const part = z.string().trim().max(500).regex(/^\S*$/), b = z.object({ id: z.uuid(), client: part.min(4), secret: part.default("") }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "Copy the app ID and secret again. They hold no spaces." });
    res.json({ connector: shown(await useApp(b.data.id, b.data.client, b.data.secret)) });
  }));
  app.post(`${P}/refresh`, safe(async (req, res) => res.json({ connector: shown(await learn(ID.parse(req.body).id)) })));
  app.post(`${P}/change`, safe(async (req, res) => {
    const b = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(60).optional(), enabled: z.boolean().optional(), ai_tools: z.array(z.string().max(120)).max(200).optional() }).safeParse(req.body), c = b.success ? await get(b.data.id) : null;
    if (!b.success || !c) return res.status(400).json({ error: "That did not save." });
    const { id, ai_tools, ...rest } = b.data;
    res.json({ connector: shown((await change(id, { ...rest, ...(ai_tools ? { ai_tools: ai_tools.filter((n) => c.tools.some((t) => t.name === n)) } : {}) }))!) });
  }));
  app.post(`${P}/disconnect`, safe(async (req, res) => { const c = await signOut(ID.parse(req.body).id); res.json({ connector: c && shown(c) }); }));
  app.post(`${P}/remove`, safe(async (req, res) => { await forget(ID.parse(req.body).id); res.json({ ok: true }); }));
  app.post(`${P}/use`, safe(async (req, res) => {
    const b = z.object({ id: z.uuid(), tool: z.string().max(120), args: z.record(z.string(), z.unknown()).default({}) }).parse(req.body);
    res.json(await use(b.id, b.tool, b.args, "owner"));
  }));
  app.post(`${P}/ask`, safe(async (req, res) => { const b = z.object({ id: z.uuid(), question: z.string().trim().min(2).max(1000) }).parse(req.body); res.json(await ask(b.id, b.question)); }));
}
