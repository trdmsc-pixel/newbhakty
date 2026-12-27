/** Emails being written by a called AI. One copy for the whole app; asks again every few seconds only while one is open and Studio OS is in front. */
import { useCallback, useEffect, useState } from "react";
import { studioApi } from "../api";
import { AI_BASE, type AiOption } from "./useAiFix";

export interface MailAiRound { round: number; from: "owner" | "ai"; type: "comment" | "draft" | "question"; text: string; subject?: string; body?: string; for_owner?: string[]; at: string }
export interface MailAiRequest {
  id: string; ai_key: string; provider: string; ai_name: string; account: string; thread_id: string | null; status: "queued" | "called" | "reading" | "question" | "proposed" | "redirected" | "failed" | "sent" | "refused" | "cancelled";
  round: number; rounds: MailAiRound[]; called_at: string | null; arrived_at: string | null; writing_at: string | null; error: string | null; created_at: string; updated_at: string; closed_at: string | null;
}
const OPEN = ["queued", "called", "reading", "question", "proposed", "redirected", "failed"], BUSY = ["queued", "called", "reading", "redirected"], BASE = "/api/studio-os/mail-ai";
export const isOpenMail = (r?: MailAiRequest | null) => !!r && OPEN.includes(r.status);
export const isBusyMail = (r?: MailAiRequest | null) => !!r && BUSY.includes(r.status);
let requests: MailAiRequest[] = [], ais: AiOption[] | null = null, turn = 0, timer = 0;
const watching = new Set<() => void>();
const tell = () => watching.forEach((f) => f());
const load = async () => {
  const mine = ++turn;
  try { const r = await studioApi<{ requests: MailAiRequest[] }>(BASE); if (mine === turn) { requests = r.requests; tell(); } } catch { /* the next look tries again */ }
};
const loop = () => {
  window.clearTimeout(timer);
  if (!watching.size) return;
  timer = window.setTimeout(async () => { if (document.visibilityState === "visible" && requests.some(isOpenMail)) await load(); loop(); }, requests.some(isBusyMail) ? 3000 : 12_000);
};
export const loadAis = async () => { try { ais = (await studioApi<{ ais: AiOption[] }>(AI_BASE + "/ais")).ais; } catch { ais = ais || []; } tell(); };
export async function mailAi(path: string, body: unknown): Promise<MailAiRequest> {
  const { request } = await studioApi<{ request: MailAiRequest }>(BASE + path, { body });
  turn++; requests = requests.some((r) => r.id === request.id) ? requests.map((r) => (r.id === request.id ? request : r)) : [request, ...requests];
  tell(); loop();
  return request;
}
/** The owner's own Send went out: the draft was used, or the call is not needed any more. */
export const mailWasSent = (r?: MailAiRequest | null) => { if (r && isOpenMail(r)) void mailAi(`/${r.id}/${r.status === "proposed" ? "sent" : "cancel"}`, {}).catch(() => {}); };
export function useMailAi() {
  const [, draw] = useState(0);
  useEffect(() => {
    const f = () => draw((n) => n + 1), back = () => { if (document.visibilityState === "visible") void load(); };
    watching.add(f); void load().then(loop); document.addEventListener("visibilitychange", back);
    return () => { watching.delete(f); document.removeEventListener("visibilitychange", back); };
  }, []);
  const forThread = useCallback((account: string, thread: string | null) => requests.find((r) => isOpenMail(r) && r.thread_id === thread && (!thread || r.account.toLowerCase() === account.toLowerCase())), []);
  return { requests, ais, forThread };
}
