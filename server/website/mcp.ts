/**
 * The website admin's own MCP server, for Claude, ChatGPT or any other AI app.
 *   POST   /api/website-mcp/:link            the MCP endpoint (Streamable HTTP, no sessions). The link is the key:
 *                                            whoever has it controls the website, so only its hash is stored.
 *   GET    /api/admin/website-mcp            links, tools and the newest changes (owner)
 *   POST   /api/admin/website-mcp            { label } → a new link, shown once (owner)
 *   DELETE /api/admin/website-mcp/:id        turns a link off (owner)
 *   POST   /api/admin/website-mcp/undo/:id   undoes a change (owner)
 */
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { getEnv, getServiceSupabase } from "../studioOsRoutes.js";
import { isWebsiteAdmin } from "./adminAccess.js";
import { callWebsiteTool, history, undo, WEBSITE_INSTRUCTIONS, WEBSITE_TOOLS } from "./mcpTools.js";

const TOKENS = "studio_ingest_tokens", PREFIX = "Website · ";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const sha = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const origin = () => { try { return new URL(getEnv("STUDIO_MCP_ORIGIN") || "https://www.thechantingstudio.in").origin; } catch { return "https://www.thechantingstudio.in"; } };

const hits = new Map<string, { until: number; n: number }>();
function busy(key: string, max: number) {
  const now = Date.now(), h = hits.get(key);
  if (hits.size > 5000) hits.clear();
  if (!h || h.until < now) { hits.set(key, { until: now + 60_000, n: 1 }); return false; }
  return ++h.n > max;
}

export function registerWebsiteMcp(app: Express) {
  const owner = (handle: (req: Request, res: Response, db: NonNullable<ReturnType<typeof getServiceSupabase>>) => Promise<unknown>) => async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!(await isWebsiteAdmin(req))) return res.status(401).json({ error: "Admin sign-in required." });
      const db = getServiceSupabase();
      if (!db) return res.status(503).json({ error: "Storage is not configured." });
      return await handle(req, res, db);
    } catch (e: any) { return res.status(400).json({ error: e?.message || "That did not work." }); }
  };

  app.get("/api/admin/website-mcp", owner(async (_req, res, db) => {
    const { data, error } = await db.from(TOKENS).select("id,label,token_hint,last_used_at,created_at").like("label", PREFIX + "%").is("revoked_at", null).order("created_at", { ascending: false });
    if (error) return res.status(503).json({ error: "The links could not be read." });
    return res.json({ links: (data || []).map((r: any) => ({ ...r, label: r.label.slice(PREFIX.length) })), tools: WEBSITE_TOOLS.map((t) => ({ name: t.name, about: t.description, edits: (t.annotations as { readOnlyHint?: boolean }).readOnlyHint !== true })), changes: await history(db, 20) });
  }));
  app.post("/api/admin/website-mcp", owner(async (req, res, db) => {
    const label = String(req.body?.label || "").replace(/[\r\n]/g, " ").trim().slice(0, 40) || "AI";
    const token = "web_" + crypto.randomBytes(32).toString("base64url");
    // "ingest" links only open the Studio with a different prefix, so this one opens the website and nothing else.
    const { data, error } = await db.from(TOKENS).insert({ label: PREFIX + label, token_hash: sha(token), token_hint: `…${token.slice(-4)}`, scope: "ingest" }).select("id").single();
    if (error) return res.status(503).json({ error: "The link could not be made." });
    return res.json({ id: data.id, label, url: `${origin()}/api/website-mcp/${token}` });
  }));
  app.delete("/api/admin/website-mcp/:id", owner(async (req, res, db) => {
    const { data, error } = await db.from(TOKENS).update({ revoked_at: new Date().toISOString() }).eq("id", String(req.params.id)).like("label", PREFIX + "%").select("id").maybeSingle();
    return res.status(error ? 503 : data ? 200 : 404).json(error || !data ? { error: "The link was not found." } : { ok: true });
  }));
  app.post("/api/admin/website-mcp/undo/:id", owner(async (req, res, db) => res.json(await undo(db, String(req.params.id), "Admin"))));

  app.all("/api/website-mcp/:link", async (req: Request, res: Response) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    if (req.method !== "POST") return res.status(405).set("Allow", "POST").json({ error: "Use POST (MCP Streamable HTTP)." });
    const db = getServiceSupabase(), link = String(req.params.link || "");
    if (!db) return res.status(503).json({ error: "Not configured." });
    if (!/^web_[\w-]{43}$/.test(link) || busy("ip:" + req.ip, 600)) return res.status(link.startsWith("web_") ? 429 : 401).json({ error: "This link does not work." });
    const { data: row } = await db.from(TOKENS).select("id,label,revoked_at").eq("token_hash", sha(link)).maybeSingle();
    if (!row || row.revoked_at || !String(row.label).startsWith(PREFIX)) return res.status(401).json({ error: "This link was turned off." });
    const who = String(row.label).slice(PREFIX.length);

    const answer = async (m: any) => {
      const id = m?.id, ok = (result: unknown) => ({ jsonrpc: "2.0", id, result }), bad = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return bad(-32600, "Invalid request");
      if (id === undefined || id === null) return null;
      if (m.method === "initialize") return ok({ protocolVersion: PROTOCOLS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "chanting-studio-website", title: "Website admin · The Chanting Studio", version: "1.0.0" }, instructions: WEBSITE_INSTRUCTIONS });
      if (m.method === "ping") return ok({});
      if (m.method === "tools/list") return ok({ tools: WEBSITE_TOOLS });
      if (m.method === "resources/list") return ok({ resources: [] });
      if (m.method === "resources/templates/list") return ok({ resourceTemplates: [] });
      if (m.method === "prompts/list") return ok({ prompts: [] });
      if (m.method !== "tools/call") return bad(-32601, `Method not found: ${m.method}`);
      const name = String(m.params?.name || "");
      if (!WEBSITE_TOOLS.some((t) => t.name === name)) return bad(-32602, `Unknown tool ${name}`);
      try { return ok({ content: [{ type: "text", text: JSON.stringify(await callWebsiteTool(db, name, m.params?.arguments || {}, who), null, 1) }] }); }
      catch (e: any) { return ok({ content: [{ type: "text", text: `Error: ${e?.message || "failed"}` }], isError: true }); }
    };
    try {
      const list = Array.isArray(req.body) ? req.body.slice(0, 20) : null;
      const out = [];
      for (const m of list ?? [req.body]) { const r = await answer(m); if (r) out.push(r); }
      void db.from(TOKENS).update({ last_used_at: new Date().toISOString() }).eq("id", row.id).then(() => {}, () => {});
      return out.length ? res.json(list ? out : out[0]) : res.status(202).end();
    } catch { return res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } }); }
  });
}
