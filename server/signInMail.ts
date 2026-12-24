/** Sends a sign-in link or an invitation from the studio's own address. */
import { accounts, buildMime, canSend, gmailFor } from "./phase6/mail.js";
import type { LoginMail } from "./mysql/auth.js";
import { getEnv, getServiceSupabase } from "./studioOsRoutes.js";

export async function sendSignInMail(m: LoginMail): Promise<void> {
  const invite = m.kind === "invite", subject = invite ? "You're invited to The Chanting Studio" : "Your sign-in link for The Chanting Studio";
  const line = invite ? "You've been invited to The Chanting Studio. Open this link to get started:" : "Open this link to sign in:", button = invite ? "Accept invitation" : "Sign in";
  const text = `${line}\n\n${m.link}\n\nThe link works once and for one hour. If you didn't ask for it, you can ignore this email.\n\nThe Chanting Studio`;
  const html = `<div style="max-width:520px;color:#1B1D28"><p>${line}</p><p style="margin:22px 0"><a href="${m.link.replace(/&/g, "&amp;")}" style="background:#5B3FE4;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;display:inline-block">${button}</a></p><p style="color:#5B5F6B;font-size:13px">The link works once and for one hour. If you didn't ask for it, you can ignore this email.</p><p>The Chanting Studio</p></div>`;
  const sb = getServiceSupabase(), senders = sb ? (await accounts(sb)).filter(canSend) : [], sender = senders.find((a) => /^(accounts|studio)@/i.test(a.email)) || senders[0];
  if (sb && sender) {
    try { await (await gmailFor(sb, sender)).sendRaw(buildMime({ from: `The Chanting Studio <${sender.email}>`, to: [m.to], cc: [], subject, text, html })); return; } catch (e: any) { console.warn(`[sign-in mail] Gmail could not send: ${e?.message}`); }
  }
  const key = getEnv("RESEND_API_KEY");
  if (!key) throw new Error("No sending email is set up.");
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: getEnv("RESEND_FROM") || "The Chanting Studio <onboarding@resend.dev>", to: [m.to], subject, text, html }) });
  if (!r.ok) throw new Error(`Email failed (${r.status}).`);
}
