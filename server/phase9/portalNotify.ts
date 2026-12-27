/**
 * Emails "major" client notifications (ready for review, new version, final files,
 * delivered) created by DB triggers in studio_portal_notifications (email_status = 'pending').
 *
 *   POST /api/studio-os/portal-notify/flush   (owner or cron) — sends the waiting emails; our own server calls it every minute
 *
 * Sends from the studio's connected Gmail (prefers studio@…), falling back to Resend
 * (RESEND_API_KEY) when no Gmail account can send or its sign-in has ended. Each notification is emailed once.
 */
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEnv, getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { ownDatabase } from "../database.js";
import { sendStudioMail } from "../studioMail.js";
import { baseUrlFromRequest } from "../phase3/gmail.js";
import { canEmailPortalNotification } from "./portalEmailPolicy.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Wait this long before emailing, so an accidental change that's undone never reaches the client. */
const GRACE_MS = 60_000;

/** Re-check that a review is still pending or a file is still shared. */
export async function stillValid(sb: SupabaseClient, n: any): Promise<boolean> {
  if (n.kind === "review_ready" && n.ref_id) {
    // A single image or video sent for review: it counts by itself, whatever its stage says.
    const { data } = await sb.from("studio_assets").select("status, portal_visible").eq("id", n.ref_id).maybeSingle();
    if (data) return data.status === "in_review" && Boolean(data.portal_visible);
  }
  if (n.kind === "review_ready" && n.gate_id) {
    const { data } = await sb.from("studio_gates").select("status, portal_visible").eq("id", n.gate_id).maybeSingle();
    return Boolean(data && data.status === "waiting_on_client" && data.portal_visible);
  }
  if ((n.kind === "new_version" || n.kind === "final_delivery") && n.ref_id) {
    const { data } = await sb.from("studio_deliverables").select("shared_with_client, archived_at").eq("id", n.ref_id).maybeSingle();
    return Boolean(data && data.shared_with_client && !data.archived_at);
  }
  return true;
}

/** One line per stage ("ready for review" already covers its new version), but every image sent for review keeps its own line. */
export function emailLines<T extends { kind: string; gate_id?: string | null; ref_id?: string | null }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((n) => {
    if (n.kind === "message" || !n.gate_id) return true;
    const k = n.kind === "review_ready" && n.ref_id ? `item ${n.ref_id}` : n.gate_id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function flushPortalEmails(sb: SupabaseClient, baseUrl: string, opts: { digest?: boolean } = {}) {
  const cutoff = new Date(Date.now() - GRACE_MS).toISOString();
  const { data: pending } = await sb
    .from("studio_portal_notifications")
    .select("id, client_id, project_id, kind, title, body, gate_id, ref_id, created_at")
    .eq("email_status", "pending")
    .lte("created_at", cutoff)
    .order("created_at")
    .limit(60);
  if (!pending?.length) return { sent: 0, failed: 0, skipped: 0 };

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  const mark = (ids: string[], email_status: string) => sb.from("studio_portal_notifications").update({ email_status }).in("id", ids);

  // Each client's email preference: instant / daily digest (sent by the morning run) / portal only.
  const { data: prefs } = await sb.from("studio_clients").select("id, email_pref, email_kinds").in("id", [...new Set(pending.map((n) => n.client_id))]);
  const pref = new Map((prefs || []).map((c: any) => [c.id, c.email_pref || "instant"]));
  // Optional per-client choice of which kinds are emailed (null = all four).
  const kinds = new Map((prefs || []).map((c: any) => [c.id, Array.isArray(c.email_kinds) ? new Set<string>(c.email_kinds) : null]));

  // One email per client, combining everything sent to them in this window.
  const byClient = new Map<string, any[]>();
  for (const n of pending) {
    const p = pref.get(n.client_id) || "instant";
    if (!canEmailPortalNotification(n) || p === "portal") {
      await mark([n.id], "skipped");
      skipped++;
      continue;
    }
    const allowed = kinds.get(n.client_id);
    if (allowed && !allowed.has(n.kind)) {
      await mark([n.id], "skipped");
      skipped++;
      continue;
    }
    if (p === "digest" && !opts.digest) continue; // stays pending until the daily digest run
    if (p !== "digest" && opts.digest && ownDatabase()) continue; // the server's own minute run sends these, so none goes out twice
    if (!(await stillValid(sb, n))) {
      await mark([n.id], "skipped");
      skipped++;
      continue;
    }
    (byClient.get(n.client_id) || byClient.set(n.client_id, []).get(n.client_id)!).push(n);
  }

  for (const [clientId, list] of byClient) {
    const items = emailLines(list);
    const ids = list.map((n) => n.id);
    const [{ data: contacts }, { data: projects }] = await Promise.all([
      sb.from("studio_client_contacts").select("name, email").eq("client_id", clientId).eq("is_portal_user", true).is("archived_at", null),
      sb.from("studio_projects").select("id, title").in("id", [...new Set(list.map((n) => n.project_id).filter(Boolean))]),
    ]);
    const to = (contacts || []).map((c: any) => String(c.email || "").trim()).filter((e: string) => /@/.test(e));
    if (!to.length) {
      await mark(ids, "skipped");
      skipped += ids.length;
      continue;
    }
    const titleOf = (pid: string | null) => (projects || []).find((p: any) => p.id === pid)?.title || "";
    const firstProject = list.find((n) => n.project_id)?.project_id || null;
    const link = `${baseUrl}/portal${firstProject && new Set(list.map((n) => n.project_id)).size === 1 ? `?project=${firstProject}` : ""}`;
    const first = String((contacts || [])[0]?.name || "").split(" ")[0] || "there";
    const subject = items.length === 1 ? `${items[0].title}${titleOf(items[0].project_id) && !items[0].title.includes(titleOf(items[0].project_id)) ? ` — ${titleOf(items[0].project_id)}` : ""}` : `${items.length} updates from The Chanting Studio`;
    const text = `Hi ${first},\n\n${items.map((n) => `• ${n.title}${titleOf(n.project_id) ? ` (${titleOf(n.project_id)})` : ""}${n.kind === "message" && n.body ? `\n  "${n.body}"` : ""}`).join("\n")}\n\nOpen your portal: ${link}\n\n— The Chanting Studio`;
    const rows = items
      .map(
        (n) => `<tr><td style="padding:10px 0;border-bottom:1px solid #EEF0F4">
<p style="margin:0;font-weight:600">${esc(n.title)}</p>
${titleOf(n.project_id) ? `<p style="margin:2px 0 0;color:#5B5F6B;font-size:13px">${esc(titleOf(n.project_id))}</p>` : ""}
${n.kind === "message" && n.body ? `<p style="margin:8px 0 0;padding:10px 12px;background:#F4F2FF;border-radius:12px">${esc(n.body)}</p>` : ""}
</td></tr>`
      )
      .join("");
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#16181D;max-width:540px">
<p>Hi ${esc(first)},</p>
<table style="width:100%;border-collapse:collapse">${rows}</table>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#5B3FE4;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;display:inline-block">Open in your portal</a></p>
<p style="color:#8A8F9C;font-size:12px">You're receiving this because you have access to The Chanting Studio client portal.</p>
</div>`;
    try {
      await sendStudioMail(sb, { to, subject, text, html, prefer: /^studio@/i });
      await mark(ids, "sent");
      sent += ids.length;
    } catch (err: any) {
      console.warn("[portal-notify] email failed:", err?.message);
      await mark(ids, "failed");
      failed += ids.length;
    }
  }
  return { sent, failed, skipped };
}

export function registerPortalNotifyRoutes(app: Express) {
  app.all("/api/studio-os/portal-notify/flush", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    // On our own database the server sends every minute by itself; an open page asking too would send the same email twice.
    if (ownDatabase() && req.query.by !== "server") return res.json({ queued: true });
    try {
      return res.json(await flushPortalEmails(sb, baseUrlFromRequest(req)));
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Flush failed." });
    }
  });
}
