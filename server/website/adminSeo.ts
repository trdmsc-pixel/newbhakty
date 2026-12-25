import type { Express, Request } from "express";
import { z } from "zod";
import { LOG } from "./mcpTools.js";
import { extractBearerToken, getEnv, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";

const record = z.object({
  id: z.string().uuid(),
  area: z.enum(["Keywords", "AI Search", "Competitors", "Backlinks", "Performance"]),
  subject: z.string().trim().min(1).max(500),
  detail: z.string().trim().max(3000),
});
async function permitted(req: Request) {
  const token = extractBearerToken(req);
  if (token && (await verifyOwnerJwt(token)).ok) return true;
  const password = getEnv("ADMIN_PASSWORD");
  return Boolean(password && req.headers["x-admin-key"] === password);
}
export function registerAdminSeo(app: Express) {
  const route = "/api/admin/seo/records";
  app.use(route, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!(await permitted(req))) return res.status(403).json({ error: "Sign in with an owner account or the server admin password to access shared research." });
    if (!getServiceSupabase()) return res.status(503).json({ error: "Admin storage is unavailable." });
    next();
  });
  const table = () => getServiceSupabase()!.from("website_admin_seo_records");
  app.get(route, async (_req, res) => {
    const { data, error } = await table().select("id,area,subject,detail,created_at").not("subject", "like", LOG + "%").order("created_at", { ascending: false }).limit(1000);
    res.status(error ? 503 : 200).json(error ? { error: "Could not load SEO records." } : data);
  });
  app.post(route, async (req, res) => {
    const item = record.safeParse(req.body);
    if (!item.success) return res.status(400).json({ error: "Check the entry and try again." });
    const { error } = await table().insert(item.data);
    res.status(error && error.code !== "23505" ? 503 : 200).json(error && error.code !== "23505" ? { error: "Could not save this record." } : { ok: true });
  });
  app.delete(route + "/:id", async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) return res.sendStatus(400);
    const { error } = await table().delete().eq("id", req.params.id);
    res.status(error ? 503 : 200).json(error ? { error: "Could not remove this record." } : { ok: true });
  });
}
