/**
 * Sharing an invoice with the client.
 *   POST /api/studio-os/invoices/:id/share  { notify: boolean }
 *   - always: marks it shared (it appears in the client portal for every linked project)
 *   - notify: rings the portal bell for each linked project and emails the client
 *     (portal contacts + the invoice's billing email) with a link to view and pay.
 * Owner only.
 */
import type { Express, Request, Response } from "express";
import { extractBearerToken, getEnv, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";
import { accounts, buildMime, canSend, gmailFor } from "../phase6/mail.js";
import { baseUrlFromRequest } from "../phase3/gmail.js";

const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (n: number, c: string) => {
  try {
    return new Intl.NumberFormat(c === "INR" ? "en-IN" : "en-US", { style: "currency", currency: c }).format(n);
  } catch {
    return `${c} ${n.toFixed(2)}`;
  }
};

export function registerInvoiceRoutes(app: Express) {
  app.post("/api/studio-os/invoices/:id/share", async (req: Request, res: Response) => {
    const owner = await verifyOwnerJwt(extractBearerToken(req));
    if (!owner.ok) return res.status(401).json({ error: "Owner sign-in required." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Supabase not configured." });
    const notify = Boolean(req.body?.notify);

    const { data: inv } = await sb.from("studio_invoices").select("*").eq("id", String(req.params.id)).maybeSingle();
    if (!inv || !inv.number) return res.status(404).json({ error: "Issue the invoice before sharing it." });
    if (inv.status === "cancelled") return res.status(400).json({ error: "This invoice is cancelled." });

    const now = new Date().toISOString();
    await sb.from("studio_invoices").update({ shared_with_client: true, sent_at: inv.sent_at || now, updated_at: now }).eq("id", inv.id);
    if (inv.payment_id) await sb.from("studio_payments").update({ sent_at: inv.sent_at || now }).eq("id", inv.payment_id);
    if (!notify) return res.json({ ok: true, rung: 0, emailed: [] });

    const { data: links } = await sb.from("studio_invoice_projects").select("project_id").eq("invoice_id", inv.id);
    const projectIds = [...new Set([...(links || []).map((l: any) => l.project_id), inv.project_id].filter(Boolean))];
    const { data: projects } = projectIds.length ? await sb.from("studio_projects").select("id, title, client_id").in("id", projectIds) : { data: [] as any[] };
    const clientId = inv.client_id || projects?.[0]?.client_id;
    const amountDue = Number(inv.amount_payable) || Number(inv.total) || 0;
    const title = `Invoice ${inv.number} · ${money(amountDue, inv.currency)}`;
    const body = inv.due_date ? `Due ${new Date(inv.due_date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "Ready to view";

    // Portal bell (in-portal only; this route sends the email itself).
    let rung = 0;
    const targets = projects?.length ? projects.map((p: any) => ({ client_id: p.client_id, project_id: p.id })) : clientId ? [{ client_id: clientId, project_id: null }] : [];
    for (const t of targets) {
      const { error } = await sb.from("studio_portal_notifications").insert({ ...t, kind: "invoice", title, body, major: false, email_status: "none", ref_id: inv.id });
      if (!error) rung++;
    }

    // Email: portal contacts of the client + the email on the invoice.
    const { data: contacts } = clientId
      ? await sb.from("studio_client_contacts").select("name, email").eq("client_id", clientId).eq("is_portal_user", true).is("archived_at", null)
      : { data: [] as any[] };
    const billed = String(inv.doc?.customerSnapshot?.email || "").trim();
    const to = [...new Set([...(contacts || []).map((c: any) => String(c.email || "").trim()), billed].filter((e) => /@/.test(e)).map((e) => e.toLowerCase()))];
    if (!to.length) return res.json({ ok: true, rung, emailed: [], warning: "No email on file for this client — shared in the portal only." });

    const base = baseUrlFromRequest(req);
    const link = `${base}/i/${inv.public_token}`;
    const portal = `${base}/portal${projectIds.length === 1 ? `?project=${projectIds[0]}` : ""}`;
    const who = String(inv.doc?.customerSnapshot?.displayName || (contacts || [])[0]?.name || "there").split(" ")[0];
    const forWhat = (projects || []).map((p: any) => p.title).join(", ");
    const subject = `Invoice ${inv.number} from The Chanting Studio${forWhat ? ` — ${forWhat}` : ""}`;
    const text = `Hi ${who},\n\nPlease find invoice ${inv.number}${forWhat ? ` for ${forWhat}` : ""}.\nAmount payable: ${money(amountDue, inv.currency)}${inv.due_date ? `\n${body}` : ""}\n\nView, download and pay: ${link}\nYour portal: ${portal}\n\nThank you,\nThe Chanting Studio`;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#16181D;max-width:540px">
<p>Hi ${esc(who)},</p>
<p>Please find invoice <b>${esc(inv.number)}</b>${forWhat ? ` for ${esc(forWhat)}` : ""}.</p>
<table style="width:100%;border-collapse:collapse;margin:14px 0"><tr><td style="padding:14px 16px;background:#F4F2FF;border-radius:14px">
<p style="margin:0;color:#5B5F6B;font-size:13px">Amount payable</p>
<p style="margin:2px 0 0;font-size:24px;font-weight:700">${esc(money(amountDue, inv.currency))}</p>
${inv.due_date ? `<p style="margin:2px 0 0;color:#5B5F6B;font-size:13px">${esc(body)}</p>` : ""}
</td></tr></table>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#5B3FE4;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;display:inline-block">View &amp; download invoice</a></p>
<p style="color:#5B5F6B;font-size:13px">It's also in your <a href="${esc(portal)}" style="color:#5B3FE4">client portal</a>.</p>
<p>Thank you,<br>The Chanting Studio</p>
</div>`;

    try {
      const senders = (await accounts(sb)).filter(canSend);
      const sender = senders.find((a) => /^(accounts|studio)@/i.test(a.email)) || senders[0];
      if (sender) {
        const gmail = await gmailFor(sb, sender);
        await gmail.sendRaw(buildMime({ from: `The Chanting Studio <${sender.email}>`, to, cc: [], subject, text, html }));
      } else {
        const key = getEnv("RESEND_API_KEY");
        if (!key) return res.json({ ok: true, rung, emailed: [], warning: "No sending email is set up (connect Gmail in Studio OS or add RESEND_API_KEY) — shared and rung in the portal." });
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: getEnv("RESEND_FROM") || "The Chanting Studio <onboarding@resend.dev>", to, subject, text, html, reply_to: getEnv("STUDIO_BRIEF_TO") || undefined }),
        });
        if (!r.ok) throw new Error(`Email failed (${r.status}).`);
      }
    } catch (e: any) {
      return res.json({ ok: true, rung, emailed: [], warning: `Shared and rung in the portal, but the email failed: ${e?.message || "unknown error"}` });
    }
    await sb.from("studio_activity_log").insert({ actor: "member", actor_name: owner.email || "Owner", entity_type: "payment", entity_id: inv.id, action: "invoice_sent", summary: `Sent ${inv.number} to ${to.join(", ")}` }).then(() => {}, () => {});
    res.json({ ok: true, rung, emailed: to });
  });
}
