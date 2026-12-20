import type { Express, Request, Response } from "express";
import { isWebsiteAdmin } from "./adminAccess.js";
import { getServiceSupabase } from "../studioOsRoutes.js";

const allowed = new Set(["website_view","website_engaged","website_form_start","website_lead"]);
export function registerWebsiteFunnel(app: Express) {
  app.get("/api/admin/website-funnel", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    if (!await isWebsiteAdmin(req)) return res.status(401).json({error:"Admin sign-in required."});
    const db = getServiceSupabase();
    if (!db) return res.status(503).json({error:"Analytics source not configured."});
    const days = Number(req.query.days || 30);
    if (![7,30,90].includes(days)) return res.status(400).json({error:"Use a 7, 30 or 90-day range."});
    const point = new Date(Date.now()-days*86_400_000).toISOString();
    const {data,error} = await db.from("analytics_events").select("action_name,timestamp,metadata").in("action_name",[...allowed])
      .gte("timestamp",point).order("timestamp",{ascending:false}).limit(1000);
    if (error) return res.status(503).json({error:"The analytics source could not be read."});
    const events = (data || []).flatMap((row) => typeof row.metadata?.session === "string" && /^[0-9a-f-]{36}$/i.test(row.metadata.session)
      ? [{ action_name: row.action_name, timestamp: row.timestamp, metadata: { session: row.metadata.session } }] : []);
    return res.json({events, capped: (data || []).length >= 1000});
  });
}
