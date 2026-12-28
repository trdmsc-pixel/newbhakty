/** What the called AI is doing right now for the open Copilot message, one line per tool it uses. The owner sees it live. */
import { ownDatabase, privateWork } from "../../database.js";

const T = "studio_copilot_turns";
export interface Step { id: string; text: string; kind: string; state: "doing" | "done" | "failed" }
const LOOK: Record<string, string> = { mail: "Searching your mail", mail_thread: "Reading an email", calendar: "Checking your calendar", drive: "Looking in Drive", edits: "Checking Edit Suite", chats: "Reading earlier chats", records: "Reading records", studio: "Looking over the studio", actions: "Checking what it can change" };
const SILENT = new Set(["get_fix_request", "reply_in_copilot", "propose_prompt_fix", "propose_mail_reply", "ask_owner", "wait_for_decision"]);
const change = (aiKey: string, edit: (steps: Step[]) => Step[]) => privateWork(T, async (tx) => {
  const t = await tx.row(T, "WHERE t.ai_key=? AND t.status='reading' ORDER BY t.called_at DESC LIMIT 1 FOR UPDATE", aiKey);
  if (t) await tx.change(T, t, { steps: edit((t.steps || []) as Step[]).slice(-40), last_seen_at: new Date().toISOString() });
}).catch(() => {});

/** Marks a tool as running; the returned function marks it finished. Never slows down or breaks the tool itself. */
export function showStep(aiKey: string, tool: string, args: any, summary: string, kind: string): (ok: boolean) => void {
  if (!ownDatabase() || SILENT.has(tool)) return () => {};
  const id = Math.random().toString(36).slice(2, 10);
  const words = tool === "studio_look" ? LOOK[args?.what] || "Looking around" : tool === "studio_do" ? `Making a change: ${String(args?.action || "").replace(/_/g, " ").slice(0, 40)}` : tool === "use_connector" ? `Using ${String(args?.connector || args?.name || "a connector").slice(0, 40)}` : summary;
  const text = words.slice(0, 120), started = change(aiKey, (s) => [...s, { id, text, kind, state: "doing" }]);
  return (ok) => { void started.then(() => change(aiKey, (s) => s.map((x) => (x.id === id ? { ...x, state: ok ? "done" : "failed" } : x)))); };
}
