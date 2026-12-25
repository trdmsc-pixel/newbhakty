/**
 * POST /api/lead — the homepage v2 lead form.
 *
 * One request does everything, server-side (no keys in the browser):
 *   1. validate + honeypot + rate limit (per IP in memory, per email in the DB)
 *   2. store the lead in public.bookings (with ad attribution) → admin Inquiries tab
 *   3. create the Studio OS client + lead project + reply task (existing handler)
 *   4. notify the studio: email (Resend) + web push
 *   5. auto-reply to the lead (Resend), wording from the admin
 *   6. Meta Conversions API "Lead" with the same event_id as the browser Pixel
 *
 * Steps 3–6 never block the response for long and never fail the request:
 * once the lead is stored, the visitor sees success.
 */
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getEnv, getServiceSupabase } from "../studioOsRoutes.js";
import { drainOutbox } from "../pushOutbox.js";
import { isWebsiteAdmin } from "./adminAccess.js";
import { countryCode } from "./country.js";
import { handleWebsiteLead, signWebsitePayload } from "../phase3/routes.js";

const leadSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(40).optional().default(""),
  company: z.string().trim().max(160).optional().default(""),
  brief: z.string().trim().min(1).max(5000),
  reference_url: z.string().trim().max(500).optional().default(""),
  heard_from: z.string().trim().max(80).optional().default(""),
  project_type: z.string().trim().max(120).optional().default(""),
  budget: z.string().trim().max(120).optional().default(""),
  currency: z.string().trim().max(8).optional().default(""),
  timeline: z.string().trim().max(80).optional().default(""),
  event_id: z.string().trim().max(80).optional().default(""),
  page_url: z.string().trim().max(600).optional().default(""),
  attribution: z.record(z.string(), z.any()).optional().default({}),
  website: z.string().optional().default(""), // honeypot
});

type Lead = z.infer<typeof leadSchema>;

const buckets = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) buckets.clear();
  return hits.length > max;
}
const ipOf = (req: Request) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
const sha = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function settings(keys: string[]): Promise<Record<string, string>> {
  const sb = getServiceSupabase();
  if (!sb) return {};
  const { data } = await sb.from("site_settings").select("key, value").in("key", keys);
  return Object.fromEntries((data || []).map((r: any) => [r.key, String(r.value ?? "")]));
}

async function sendEmail(to: string, subject: string, html: string, text: string, replyTo?: string) {
  const key = getEnv("RESEND_API_KEY");
  if (!key || !to) return { skipped: true };
  const from = getEnv("RESEND_FROM") || "The Chanting Studio <onboarding@resend.dev>";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { sent: true };
}

function summary(lead: Lead) {
  const a = lead.attribution || {};
  const last = (a.last || {}) as Record<string, string>;
  const first = (a.first || {}) as Record<string, string>;
  const src = [last.utm_source || first.utm_source, last.utm_campaign || first.utm_campaign].filter(Boolean).join(" / ");
  return [
    ["Project", lead.project_type],
    ["Budget", lead.budget],
    ["Timeline", lead.timeline],
    ["Phone", lead.phone],
    ["Company", lead.company],
    ["Reference", lead.reference_url],
    ["Heard from", lead.heard_from],
    ["Campaign", src],
    ["Traffic source", String(last.channel || "Unknown").slice(0, 50)],
    ["Entry page", String(last.entry_path || "/").slice(0, 200)],
    ["Lane", String(a.lane || "")],
    ["Headline", String(a.hero_variant || "")],
    ["First landing page", String(first.entry_path || first.landing_url || a.landing_url || "").split(/[?#]/)[0]],
  ].filter(([, v]) => v) as [string, string][];
}

async function sendCapiLead(req: Request, lead: Lead) {
  const token = getEnv("META_CAPI_TOKEN");
  if (!token || !lead.event_id) return { skipped: true };
  const a = lead.attribution || {};
  if (a.consent === "denied") return { skipped: "consent denied" };
  const pixel = getEnv("META_PIXEL_ID") || "1503541224635678";
  const phone = lead.phone.replace(/\D/g, "");
  const first = lead.name.split(/\s+/)[0]?.toLowerCase() || "";
  const user_data: Record<string, unknown> = {
    em: [sha(lead.email.toLowerCase())],
    ...(phone ? { ph: [sha(phone)] } : {}),
    ...(first ? { fn: [sha(first)] } : {}),
    client_ip_address: ipOf(req) || undefined,
    client_user_agent: String(req.headers["user-agent"] || "").slice(0, 400) || undefined,
    ...(a.fbc ? { fbc: String(a.fbc) } : {}),
    ...(a.fbp ? { fbp: String(a.fbp) } : {}),
  };
  const body: Record<string, unknown> = {
    data: [
      {
        event_name: "Lead",
        event_time: Math.floor(Date.now() / 1000),
        event_id: lead.event_id,
        action_source: "website",
        event_source_url: lead.page_url || "https://www.thechantingstudio.in/",
        user_data,
        custom_data: { content_name: "Project brief", content_category: lead.project_type, currency: lead.currency || undefined },
      },
    ],
  };
  const test = getEnv("META_TEST_EVENT_CODE");
  if (test) body.test_event_code = test;
  const r = await fetch(`https://graph.facebook.com/v21.0/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`CAPI ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { sent: true };
}

export function registerLeadRoutes(app: Express) {
  app.post("/api/admin/lead/test", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    if (!await isWebsiteAdmin(req)) return res.status(401).json({ error: "Admin sign-in required." });
    const parsed = leadSchema.safeParse(req.body || {});
    if (!parsed.success || parsed.data.website.trim()) return res.status(400).json({ error: "Please check the form and try again." });
    return res.json({ ok: true, dryRun: true });
  });
  app.post("/api/lead", async (req: Request, res: Response) => {
    const ip = ipOf(req);
    if (limited(`lead:${ip}`, 5, 10 * 60_000)) return res.status(429).json({ error: "Too many briefs from this connection — please try again later." });
    let lead: Lead;
    try {
      lead = leadSchema.parse(req.body || {});
    } catch {
      return res.status(400).json({ error: "Please check the form and try again." });
    }
    if (lead.website.trim()) return res.json({ ok: true }); // honeypot: pretend success

    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Lead storage not configured." });

    // Per-email limit that holds across serverless instances.
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const { count } = await sb.from("bookings").select("id", { count: "exact", head: true }).eq("email", lead.email).gte("created_at", since);
    if ((count || 0) >= 3) return res.status(429).json({ error: "We already have your brief — we'll be in touch." });

    const attribution = { ...lead.attribution, ip_country: String(req.headers["x-vercel-ip-country"] || "") || countryCode((lead.attribution?.last as any)?.tz) || undefined, page_url: lead.page_url };
    const fullBrief = [lead.brief, lead.reference_url ? `\nReference: ${lead.reference_url}` : ""].join("");
    const { error } = await sb.from("bookings").insert([
      {
        name: lead.name,
        email: lead.email,
        company: lead.company || "Independent",
        brief: fullBrief,
        budget: lead.budget,
        selected_tier: lead.project_type,
        selectedTier: lead.project_type,
        status: "Pending",
        phone: lead.phone || null,
        timeline: lead.timeline || null,
        heard_from: lead.heard_from || null,
        reference_url: lead.reference_url || null,
        source: "website-v2",
        event_id: lead.event_id || null,
        attribution,
      },
    ]);
    if (error) {
      console.error("[lead] bookings insert failed:", error.message);
      return res.status(500).json({ error: "Could not save the brief." });
    }

    // Everything below is best-effort.
    const lines = summary(lead);

    // Admin → Inquiries reads form_submissions: every detail goes there too.
    const details = lines.filter(([k]) => !["Project", "Budget", "Timeline", "Phone", "Company"].includes(k)).map(([k, v]) => `${k}: ${v}`);
    const { error: fsErr } = await sb.from("form_submissions").insert([
      {
        full_name: lead.name,
        email: lead.email,
        phone: lead.phone || null,
        company: lead.company || null,
        grade_selected: lead.project_type || null,
        duration: lead.timeline || null,
        budget: lead.budget || null,
        project_brief: [lead.brief, details.length ? `\n— ${details.join("\n— ")}` : ""].join(""),
        source: String(lead.attribution.last?.channel || "website").slice(0, 50),
      },
    ]);
    if (fsErr) console.warn("[lead] form_submissions insert failed:", fsErr.message);
    const results = await Promise.allSettled([
      // Studio OS: client + lead project + "Reply to inquiry within 24h" task.
      (async () => {
        if (!getEnv("INGEST_HMAC_SECRET")) return { skipped: true };
        const payload = JSON.stringify({
          name: lead.name,
          email: lead.email,
          company: lead.company,
          brief: [lead.brief, ...lines.filter(([k]) => !["Project", "Timeline", "Budget", "Phone", "Company"].includes(k)).map(([k, v]) => `${k}: ${v}`)].join("\n").slice(0, 5000),
          budget: lead.budget,
          selected_tier: lead.project_type,
          phone: lead.phone,
          timeline: lead.timeline,
        });
        const ts = String(Date.now());
        return handleWebsiteLead(payload, ts, `sha256=${signWebsitePayload(payload, ts)}`);
      })(),
      // Push to the studio's devices.
      (async () => {
        const { error } = await sb.from("studio_notifications").insert({ kind: "website_lead", title: `New lead: ${lead.name}`, body: [lead.project_type, lead.budget].filter(Boolean).join(" · ") || "Website brief", url: "/studio-os" });
        if (error) throw new Error(error.message);
        return drainOutbox(sb);
      })(),
      // Emails.
      (async () => {
        const s = await settings(["contact_email", "hp_reply_promise", "hp_autoreply_enabled", "hp_autoreply_subject", "hp_autoreply_body"]);
        const studioTo = getEnv("STUDIO_BRIEF_TO") || s.contact_email || "studio@thechantingstudio.in";
        const rows = lines.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#71717a">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("");
        const out: Record<string, unknown> = {};
        out.studio = await sendEmail(
          studioTo,
          `New brief: ${lead.name}${lead.company ? ` (${lead.company})` : ""} — ${lead.project_type || "website"}`,
          `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5"><p><b>${esc(lead.name)}</b> &lt;${esc(lead.email)}&gt;</p><table>${rows}</table><p style="white-space:pre-wrap;border-left:3px solid #e4e4e7;padding-left:12px">${esc(lead.brief)}</p></div>`,
          `${lead.name} <${lead.email}>\n${lines.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${lead.brief}`,
          lead.email
        ).catch((e) => ({ error: String(e?.message || e) }));
        if (s.hp_autoreply_enabled !== "false") {
          const promise = (s.hp_reply_promise || "").trim();
          const body = (s.hp_autoreply_body ||
            "Hi {first_name},\n\nThank you — your brief for “{project_type}” is with us. A director reads every brief personally.{reply_promise}\n\nIf it helps to add references, just reply to this email or message us on WhatsApp.\n\n— The Chanting Studio\nthechantingstudio.in")
            .replace(/\{first_name\}/g, lead.name.split(/\s+/)[0] || "there")
            .replace(/\{project_type\}/g, lead.project_type || "your project")
            .replace(/\{reply_promise\}/g, promise ? ` ${promise}` : "");
          out.reply = await sendEmail(
            lead.email,
            s.hp_autoreply_subject || "Your brief reached The Chanting Studio",
            `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;white-space:pre-wrap">${esc(body)}</div>`,
            body,
            studioTo
          ).catch((e) => ({ error: String(e?.message || e) }));
        }
        return out;
      })(),
      sendCapiLead(req, lead),
    ]);
    results.forEach((r, i) => r.status === "rejected" && console.warn(`[lead] step ${i + 3} failed:`, String((r as PromiseRejectedResult).reason?.message || r.reason)));

    res.json({ ok: true });
  });
}
