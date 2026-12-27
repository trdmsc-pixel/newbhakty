/** What compose, reply and forward share: files, address lists, and a few seconds to take a sent email back. */
import { studioApi } from "../api";
import type { ToastAction } from "../StudioOSContext";

export interface CarryFile { message_id: string; attachment_id: string; filename: string; mimeType: string; size: number }
export interface ComposeStart {
  to?: string; cc?: string; bcc?: string; subject?: string; body?: string; account?: string; projectId?: string;
  title?: string; draftId?: string; threadId?: string; inReplyTo?: string; references?: string; carry?: CarryFile[]; signature?: string; files?: File[];
  /** This draft is waiting to go out at this time. */
  later?: { id: string; due_at: string } | null;
}
export const MAX_FILES = 24_000_000;
export const UNDO_MS = 7000;

export const splitEmails = (s: string) => [...new Set(s.split(/[,;\n]+|\s+(?=\S+@)/).map((x) => (x.match(/<([^>]+)>/)?.[1] || x).trim().replace(/^"|"$/g, "")).filter((x) => x.includes("@")))];
export const fileSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

const base64 = (f: File) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(new Error(`Could not read ${f.name}`)); r.readAsDataURL(f); });

export async function postMail(body: Record<string, unknown>, files: File[], carry: CarryFile[]): Promise<{ later?: { id: string; due_at: string } | null }> {
  if (files.reduce((n, f) => n + f.size, 0) + carry.reduce((n, c) => n + c.size, 0) > MAX_FILES) throw new Error("Attachments are over 24 MB. Share a Drive link instead.");
  return studioApi("/api/studio-os/mail/send", {
    body: { ...body, files: await Promise.all(files.map(async (f) => ({ filename: f.name, mimeType: f.type || "application/octet-stream", data: await base64(f) }))), carry: carry.map(({ size: _size, ...c }) => c) },
  });
}

type Toast = (message: string, tone?: "success" | "info" | "warn", action?: ToastAction) => void;
let leaving = 0;
if (typeof window !== "undefined") window.addEventListener("beforeunload", (e) => { if (leaving) e.preventDefault(); });
/** Holds the email for a few seconds so it can still be taken back; `undo` puts the person where they were. */
export function sendSoon(send: () => Promise<unknown>, toast: Toast, on: { undo: () => void; sent?: () => void; failed?: () => void }) {
  leaving++;
  const timer = window.setTimeout(() => {
    send().then(() => { toast("Email sent", "success"); on.sent?.(); }, (e: any) => { toast(e?.message || "The email was not sent", "warn"); (on.failed || on.undo)(); }).finally(() => { leaving--; });
  }, UNDO_MS);
  toast("Sending in a few seconds", "info", { label: "Undo", onClick: () => { window.clearTimeout(timer); leaving--; on.undo(); } });
}
