/** One way to send the studio's own emails: from the connected Gmail, or from the backup sender (Resend) when Gmail is not connected or its sign-in has ended. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { GmailAuthError } from "./phase3/gmail.js";
import { accounts, buildMime, canSend, gmailFor } from "./phase6/mail.js";
import { getEnv } from "./studioOsRoutes.js";

export type StudioMail = { to: string[]; subject: string; text: string; html: string; /** Which connected address to use first. */ prefer: RegExp };
export type Way = "gmail" | "backup";

/** Gmail first. Only a sign-in problem moves on to the backup: after any other fault the email may already have left, and must not go twice. */
export async function firstWorking(gmail: (() => Promise<void>) | null, backup: (() => Promise<void>) | null): Promise<Way> {
  if (gmail) {
    try { await gmail(); return "gmail"; } catch (e: any) {
      if (!(e instanceof GmailAuthError) || !backup) throw e;
      console.warn("[studio mail] Gmail needs to be connected again; using the backup sender.");
    }
  }
  if (!backup) throw new Error("No sending email is set up (connect Gmail in Studio OS or add RESEND_API_KEY).");
  await backup();
  return "backup";
}

export async function sendStudioMail(sb: SupabaseClient, m: StudioMail): Promise<Way> {
  const senders = (await accounts(sb)).filter(canSend), sender = senders.find((a) => m.prefer.test(a.email)) || senders[0], key = getEnv("RESEND_API_KEY");
  return firstWorking(
    sender ? async () => { await (await gmailFor(sb, sender)).sendRaw(buildMime({ from: `The Chanting Studio <${sender.email}>`, to: m.to, cc: [], subject: m.subject, text: m.text, html: m.html })); } : null,
    key ? async () => {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: getEnv("RESEND_FROM") || "The Chanting Studio <onboarding@resend.dev>", to: m.to, subject: m.subject, text: m.text, html: m.html, reply_to: sender?.email || getEnv("STUDIO_BRIEF_TO") || undefined }),
      });
      if (!r.ok) throw new Error(`Email failed (${r.status}).`);
    } : null,
  );
}
