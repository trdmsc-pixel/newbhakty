/** Owner-only routes for "Call an AI": ask, decide, and set up how each AI is woken. Secrets go in, never out. */
import { isDeepStrictEqual } from "node:util";
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractBearerToken, getServiceSupabase, logErrorSafe, verifyOwnerJwt } from "./deps.js";
import { aiAllowed } from "../../../src/studio-os/aiControl.js";
import { AI_LABELS } from "../../../src/studio-os/prompts/revisionLabel.js";
import { loadAiControl } from "../mcpControl.js";
import { CLAUDE_FIRE_TOKEN, CLAUDE_FIRE_URL, wakeClaude, type WakeResult } from "./wakeClaude.js";
import { liveSubscriptions, wakeByEvent } from "./wakeEvents.js";
import { holding, MAC } from "./geminiLink.js";
import { registerGeminiMacRoutes } from "./geminiMac.js";
import { createMail, decideMail, isOpenMail, mailRequest, markCalled, markFailed, recentMail, type MailRequest } from "./mail.js";
import * as chat from "./chat.js";
import { TASK_TEXT, aiKeyOf, textHash } from "./tools.js";

const REQ = "studio_ai_fix_requests", WAKE = "studio_ai_wake_targets";
const now = () => new Date().toISOString();
const STILL_HERE = 45_000;
const GONE = "Studio OS storage is unavailable. Try again.";
const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, n) : "");

export interface AiOption {
  key: string; provider: string; name: string; product: string; client_id: string | null;
  state: "ready" | "away" | "setup" | "blocked"; reason: string | null; enabled: boolean; method: "routine" | "event" | "mac" | null;
  has_setup: boolean; last_check_at: string | null; last_success_at: string | null; last_error: string | null; last_error_at: string | null;
}
/** The AIs connected TO Studio OS (never the generation servers), each with its real state. */
export async function listAis(sb: SupabaseClient): Promise<AiOption[]> {
  const [clients, links, targets, subs, ctrl] = await Promise.all([
    sb.from("studio_mcp_access_clients").select("id,name,provider,scopes,connected_at").is("revoked_at", null).not("approved_by", "is", null).not("grant_id", "is", null).not("connected_at", "is", null).order("connected_at", { ascending: false }),
    sb.from("studio_ingest_tokens").select("id").eq("scope", "claude").is("revoked_at", null).limit(1),
    sb.from(WAKE).select("ai_key,display_name,enabled,fire_url,fire_token,last_check_at,last_success_at,last_error,last_error_at"),
    liveSubscriptions(sb), loadAiControl(sb),
  ]);
  if (clients.error || targets.error) throw new Error(GONE);
  const found = new Map<string, { provider: string; name: string; client: string | null; write: boolean }>();
  for (const c of (clients.data || []) as any[]) {
    const key = aiKeyOf(c.provider, c.id), write = c.scopes.includes("workspace.write") && c.scopes.includes("workspace.read"), had = found.get(key);
    if (!had) found.set(key, { provider: c.provider, name: c.name, client: c.id, write });
    else if (write && !had.write) Object.assign(had, { client: c.id, write });
  }
  if (links.data?.length) { const c = found.get("claude"); if (!c) found.set("claude", { provider: "claude", name: "Claude", client: null, write: true }); else if (!c.write) Object.assign(c, { client: null, write: true }); }
  // An AI that nobody can call is not offered here. It stays connected and keeps its tools.
  return [...found].filter(([key]) => !key.startsWith("other:") || subs.some((x) => x.ai_key === key)).map(([key, c]) => {
    const t: any = (targets.data || []).find((x: any) => x.ai_key === key) || {};
    const label = AI_LABELS[c.provider] || c.name;
    const product = ({ chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" } as Record<string, string>)[c.provider] || c.name;
    const routine = key === "claude" && !!t.fire_url && !!t.fire_token, event = subs.some((x) => x.ai_key === key);
    const mac = key === "gemini" && t.fire_url === MAC;
    const allowed = aiAllowed(ctrl, product, "propose_prompt_fix").ok;
    const enabled = t.enabled !== false;
    const reason = !enabled ? "Calling is turned off in Settings." : !allowed ? "Switched off in Settings → AI control → Call AI." : !c.write ? "Needs the Read and Update workspace permissions. Connect it again to allow them." : null;
    return {
      key, provider: c.provider, name: (key === "gemini" && t.display_name === "Muse" ? null : t.display_name) || label, product, client_id: c.client, enabled,
      state: reason ? "blocked" as const : routine || event || (mac && holding(t)) ? "ready" as const : mac ? "away" as const : "setup" as const, reason,
      method: routine ? "routine" as const : mac ? "mac" as const : event ? "event" as const : null, has_setup: routine || event || mac,
      last_check_at: t.last_check_at || null, last_success_at: t.last_success_at || null, last_error: t.last_error || null, last_error_at: t.last_error_at || null,
    };
  });
}
async function wake(sb: SupabaseClient, ai: AiOption, data: { request_id: string | null; prompt_code: string | null; test?: boolean }, words?: string): Promise<WakeResult> {
  let out: WakeResult;
  if (ai.method === "routine") {
    const { data: t } = await sb.from(WAKE).select("fire_url,fire_token").eq("ai_key", ai.key).maybeSingle();
    out = await wakeClaude((t as any)?.fire_url || "", (t as any)?.fire_token || "", data.test
      ? "Test call from Studio OS. Call get_fix_request once. If there is no open request, stop without writing anything."
      : words || `Studio OS has called you. Call get_fix_request with request_id ${data.request_id} (prompt ${data.prompt_code}).`);
  } else out = await wakeByEvent(sb, ai.key, data);
  await sb.from(WAKE).upsert(out.ok ? { ai_key: ai.key, last_success_at: now(), last_error: null, last_error_at: null, updated_at: now() } : { ai_key: ai.key, last_error: (out as any).error, last_error_at: now(), updated_at: now() }, { onConflict: "ai_key" });
  return out;
}
/** Call (or call again) for one request. Always leaves an honest state behind. */
async function callFor(sb: SupabaseClient, id: string) {
  const { data: r } = await sb.from(REQ).select("*,studio_prompts(code)").eq("id", id).maybeSingle();
  if (!r) return;
  const row = r as any, ai = (await listAis(sb)).find((x) => x.key === row.ai_key);
  const { data: claimed } = await sb.from(REQ).update({ status: "called", called_at: now(), arrived_at: null, checking_at: null, writing_at: null, call_attempts: row.call_attempts + 1, error: null, updated_at: now() })
    .eq("id", id).eq("status", row.status).eq("call_attempts", row.call_attempts).eq("round", row.round).select("id");
  if (!claimed?.length) return; // someone else just called, or it moved on
  const fail = (error: string) => sb.from(REQ).update({ status: "failed", error, updated_at: now() }).eq("id", id).eq("status", "called").eq("round", row.round);
  if (!ai) { await fail(`${row.ai_name} is not connected any more. Choose another AI.`); return; }
  if (ai.state === "blocked") { await fail(ai.reason || "This AI cannot be called now."); return; }
  if (ai.method === "mac") return; // the caller on the Mac takes it, now or when the Mac is back
  if (ai.state !== "ready") { await fail(`${row.ai_name} cannot be woken yet. Finish its set-up in Settings, or copy the request.`); return; }
  const out = await wake(sb, ai, { request_id: id, prompt_code: row.studio_prompts?.code || null });
  if (out.ok === false) await fail(out.error);
}

/** The same for an email request. */
async function callForMail(sb: SupabaseClient, r: MailRequest) {
  const ai = (await listAis(sb)).find((x) => x.key === r.ai_key), called = await markCalled(r);
  if (!called) return;
  if (!ai) return markFailed(called, `${r.ai_name} is not connected any more. Choose another AI.`);
  if (ai.state === "blocked") return markFailed(called, ai.reason || "This AI cannot be called now.");
  if (ai.method === "mac") return; // the caller on the Mac takes it, now or when the Mac is back
  if (ai.state !== "ready") return markFailed(called, `${r.ai_name} cannot be woken yet. Finish its set-up in Settings.`);
  const out = await wake(sb, ai, { request_id: r.id, prompt_code: null }, `Studio OS has called you to write one email. Call get_fix_request with request_id ${r.id} and follow the task it returns.`);
  if (out.ok === false) await markFailed(called, out.error);
}

/** The same for a message in Studio Copilot. */
async function callForChat(sb: SupabaseClient, t: chat.Turn) {
  if (t.held) return; // still on the line: it takes the message by itself
  const ai = (await listAis(sb)).find((x) => x.key === t.ai_key);
  if (!ai) return chat.failTurn(t, `${t.ai_name} is not connected any more. Choose another AI.`);
  if (ai.state === "blocked") return chat.failTurn(t, ai.reason || "This AI cannot be called now.");
  if (ai.method === "mac") return;
  if (ai.state !== "ready") return chat.failTurn(t, `${t.ai_name} cannot be called yet. Finish its set-up in Settings.`);
  const out = await wake(sb, ai, { request_id: t.id, prompt_code: null }, `The owner wrote to you in Studio Copilot and is waiting. Call get_fix_request with request_id ${t.id} now and follow the task it returns.`);
  if (out.ok === false) await chat.failTurn(t, out.error);
}

export function registerAiFixRoutes(app: Express) {
  const run = (fn: (sb: SupabaseClient, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const who = await verifyOwnerJwt(extractBearerToken(req));
    if (!who.ok) return res.status(401).json({ error: "Only the owner can do this. Sign in again." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: GONE });
    try { await fn(sb, req, res); } catch (e) { logErrorSafe("ai-fix", e); if (!res.headersSent) res.status(500).json({ error: GONE }); }
  };
  const one = async (sb: SupabaseClient, id: string) => (await sb.from(REQ).select("*").eq("id", id).maybeSingle()).data as any;
  const BASE = "/api/studio-os/ai-fix";

  app.get(BASE + "/ais", run(async (sb, _req, res) => res.json({ ais: await listAis(sb), task: TASK_TEXT })));

  app.post(BASE + "/call", run(async (sb, req, res) => {
    const issues = (Array.isArray(req.body?.issues) ? req.body.issues : []).map((x: unknown) => str(x, 60)).filter(Boolean).slice(0, 8);
    const comment = str(req.body?.comment, 6000), copy = req.body?.copy === true;
    if (!comment && !issues.length) return res.status(400).json({ error: "Write what you want fixed." });
    const ai = (await listAis(sb)).find((x) => x.key === req.body?.ai_key);
    if (!ai) return res.status(400).json({ error: "Choose a connected AI." });
    if (ai.state === "blocked") return res.status(400).json({ error: ai.reason });
    if (ai.state === "setup" && !copy) return res.status(400).json({ error: `${ai.name} needs set-up before it can be called.` });
    const { data: id, error } = await sb.rpc("studio_ai_fix_create", { p_prompt: str(req.body?.prompt_id, 40), p_key: ai.key, p_client: ai.client_id, p_provider: ai.provider, p_name: ai.name, p_issues: issues, p_body: comment });
    if (error) return res.status(error.code === "23505" ? 409 : 400).json({ error: error.code === "23505" ? "This prompt already has an open request." : "That prompt is not available. Refresh and try again." });
    if (copy) return res.json({ request: await one(sb, id), text: `${TASK_TEXT}\n\nRequest id: ${id}` });
    await callFor(sb, id);
    return res.json({ request: await one(sb, id) });
  }));

  app.post(BASE + "/:id/:action", run(async (sb, req, res) => {
    const { id, action } = req.params as Record<string, string>;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Unknown request." });
    const r = await one(sb, id);
    if (!r) return res.status(404).json({ error: "Unknown request." });
    const round = Number(req.body?.round), body = str(req.body?.comment, 6000);
    if (action === "accept") {
      const { data, error } = await sb.rpc("studio_ai_fix_accept", { p_request: id, p_round: round, p_hash: str(req.body?.hash, 64), p_force: req.body?.force === true });
      if (error) { logErrorSafe("ai-fix accept", error); return res.status(500).json({ error: "The fix was not applied. Try again." }); }
      const out = data as any;
      if (out.reason === "changed") return res.status(409).json({ error: "This prompt changed since the suggestion.", changed: true, hash: out.hash });
      if (!out.ok) return res.status(409).json({ error: "This suggestion is not open any more. The panel shows the latest state." });
      return res.json({ request: await one(sb, id), revision: out.revision });
    }
    if (["redirect", "answer", "refuse", "cancel"].includes(action)) {
      if ((action === "redirect" || action === "answer") && !body) return res.status(400).json({ error: "Write a comment first." });
      const here = r.ai_key !== "gemini" && r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() < STILL_HERE;
      const { data: ok, error } = await sb.rpc("studio_ai_fix_decide", { p_request: id, p_action: action, p_round: round || r.round, p_body: body });
      if (error) { logErrorSafe("ai-fix decide", error); return res.status(500).json({ error: "That was not saved. Try again." }); }
      if (!ok) return res.status(409).json({ error: "The request moved on meanwhile. The panel shows the latest state." });
      // Still connected: it gets the comment from wait_for_decision. Otherwise call it again.
      if ((action === "redirect" || action === "answer") && !here) await callFor(sb, id);
      return res.json({ request: await one(sb, id) });
    }
    if (action === "undo_more") { // the model, settings and references as they were, unless someone changed them since
      const { data: ms } = await sb.from("studio_ai_fix_messages").select("proposal").eq("request_id", id).eq("type", "proposal").order("created_at", { ascending: false }).limit(1);
      const was = (ms as any)?.[0]?.proposal?.applied, { data: p } = await sb.from("studio_prompts").select("settings,tool,references").eq("id", r.prompt_id).maybeSingle();
      if (!was || !p) return res.status(409).json({ error: "There is nothing to undo." });
      if (!isDeepStrictEqual({ settings: (p as any).settings, tool: (p as any).tool, references: (p as any).references }, was.after)) return res.status(409).json({ error: "The settings or references were changed since, so they stay as they are." });
      const { error } = await sb.from("studio_prompts").update(was.before).eq("id", r.prompt_id);
      return error ? res.status(500).json({ error: "Could not undo. Try again." }) : res.json({ ok: true });
    }
    if (action === "compare") { // the prompt as it is now, with the fingerprint Accept needs
      const { data: p } = await sb.from("studio_prompts").select("prompt,negative").eq("id", r.prompt_id).is("archived_at", null).maybeSingle();
      if (!p) return res.status(404).json({ error: "The prompt is not available any more." });
      return res.json({ prompt: (p as any).prompt, negative: (p as any).negative, hash: textHash((p as any).prompt, (p as any).negative) });
    }
    if (action === "again") {
      if (!["queued", "called", "failed", "redirected", "reading"].includes(r.status)) return res.status(409).json({ error: "This request does not need another call." });
      if (r.status === "reading" && r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() < 5 * 60_000) return res.status(409).json({ error: `${r.ai_name} already arrived and is working on it.` });
      await callFor(sb, id);
      return res.json({ request: await one(sb, id) });
    }
    return res.status(404).json({ error: "Unknown action." });
  }));

  // ---- Emails written by an AI. No route here sends anything; Mail's own Send does. ----
  const MAIL = "/api/studio-os/mail-ai";
  app.get(MAIL, run(async (_sb, _req, res) => res.json({ requests: await recentMail() })));
  app.post(MAIL + "/call", run(async (sb, req, res) => {
    const b = req.body || {}, note = str(b.note, 6000), account = str(b.account, 200).toLowerCase(), thread = str(b.thread_id, 64), project = str(b.project_id, 40);
    if (!account) return res.status(400).json({ error: "Choose the account to write from." });
    if (thread && !/^[\w-]+$/.test(thread)) return res.status(400).json({ error: "Open the email again and retry." });
    if (!thread && !note) return res.status(400).json({ error: "Write what the email should say." });
    const ai = (await listAis(sb)).find((x) => x.key === b.ai_key);
    if (!ai) return res.status(400).json({ error: "Choose a connected AI." });
    if (ai.state === "blocked") return res.status(400).json({ error: ai.reason });
    if (ai.state === "setup") return res.status(400).json({ error: `${ai.name} needs set-up before it can be called.` });
    const r = await createMail({ ai, account, thread_id: thread || null, project_id: /^[0-9a-f-]{36}$/i.test(project) ? project : null, subject: str(b.subject, 300), note });
    if (r === "open") return res.status(409).json({ error: "An AI is already writing for this conversation." });
    await callForMail(sb, r);
    return res.json({ request: await mailRequest(r.id) });
  }));
  app.post(MAIL + "/:id/:action", run(async (sb, req, res) => {
    const { id, action } = req.params as Record<string, string>, r = await mailRequest(id);
    if (!r) return res.status(404).json({ error: "Unknown request." });
    if (action === "again") {
      if (!["queued", "called", "failed", "redirected", "reading"].includes(r.status)) return res.status(409).json({ error: "This request does not need another call." });
      if (r.status === "reading" && r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() < 5 * 60_000) return res.status(409).json({ error: `${r.ai_name} already arrived and is working on it.` });
      await callForMail(sb, r);
      return res.json({ request: await mailRequest(id) });
    }
    if (!["redirect", "answer", "refuse", "cancel", "sent"].includes(action)) return res.status(404).json({ error: "Unknown action." });
    const text = str(req.body?.comment, 6000);
    if ((action === "redirect" || action === "answer") && !text) return res.status(400).json({ error: "Write a comment first." });
    if (!isOpenMail(r)) return res.json({ request: r });
    const here = r.ai_key !== "gemini" && !!r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() < STILL_HERE;
    const next = await decideMail(id, action as any, Number(req.body?.round) || r.round, text, str(req.body?.edited, 30_000));
    if (!next) return res.status(409).json({ error: "The request moved on meanwhile. Mail shows the latest state." });
    if ((action === "redirect" || action === "answer") && !here) await callForMail(sb, next);
    return res.json({ request: await mailRequest(id) });
  }));

  // ---- Studio Copilot: one message, one called AI ----
  const CHAT = "/api/studio-os/copilot-chat", uuid = (v: unknown) => (/^[0-9a-f-]{36}$/i.test(String(v)) ? String(v) : null);
  app.get(CHAT, run(async (sb, _req, res) => { const [chats, ais] = await Promise.all([chat.chats(), listAis(sb)]); res.json({ chats, ais }); }));
  app.get(CHAT + "/:id", run(async (sb, req, res) => (uuid(req.params.id) ? res.json({ turns: await chat.openChat(req.params.id as string, (t) => callForChat(sb, t), req.query.quiet === "1") }) : res.status(400).json({ error: "Unknown chat." }))));
  app.post(CHAT + "/send", run(async (sb, req, res) => {
    const b = req.body || {}, text = str(b.text, 8000);
    const files = (Array.isArray(b.files) ? b.files : []).slice(0, 6).flatMap((f: any) => (/^[0-9a-f-]{36}\/[^/]{1,200}$/i.test(String(f?.path)) ? [{ name: str(f.name, 200) || "file", mime: str(f.mime, 100), size: Number(f.size) || 0, path: String(f.path) }] : []));
    if (!text && !files.length) return res.status(400).json({ error: "Write a message first." });
    const ai = (await listAis(sb)).find((x) => x.key === b.ai_key);
    if (!ai) return res.status(400).json({ error: "Choose a connected AI." });
    if (ai.state === "blocked") return res.status(400).json({ error: ai.reason });
    if (ai.state === "setup") return res.status(400).json({ error: `${ai.name} needs set-up before it can be called.` });
    const t = await chat.ask({ chat: uuid(b.chat_id), ai, text, files, view: { route: str(b.view?.route, 40), project: str(b.view?.project, 12) } });
    if (t === "busy") return res.status(409).json({ error: "This chat still waits for an answer. Stop it first, or start a new chat." });
    if (t === "gone") return res.status(404).json({ error: "This chat was removed. Start a new one." });
    await callForChat(sb, t);
    return res.json({ turn: await chat.turn(t.id) });
  }));
  app.post(CHAT + "/record", run(async (_sb, req, res) => {
    const b = req.body || {}, asked = str(b.ask, 8000);
    if (!asked) return res.status(400).json({ error: "Write a command first." });
    const actions = (Array.isArray(b.actions) ? b.actions : []).slice(0, 20).map((a: any) => ({ id: str(a?.id, 60), tool: str(a?.tool, 60), args: a?.args ?? {}, title: str(a?.title, 200), lines: (Array.isArray(a?.lines) ? a.lines : []).slice(0, 12).map((l: any) => str(l, 2000)) }));
    return res.json({ turn: await chat.record({ chat: uuid(b.chat_id), ask: asked, answer: str(b.answer, 14_000), actions }) });
  }));
  app.post(CHAT + "/import", run(async (_sb, req, res) => {
    const list = (Array.isArray(req.body?.chats) ? req.body.chats : []).slice(0, 25).map((c: any) => ({ title: str(c?.title, 70), at: Number(c?.at) || Date.now(), pairs: (Array.isArray(c?.pairs) ? c.pairs : []).slice(0, 60).map((p: any) => ({ ask: str(p?.ask, 8000), answer: str(p?.answer, 14_000) })) })).filter((c: any) => c.pairs.length);
    await chat.bringOver(list); return res.json({ ok: true });
  }));
  app.post(CHAT + "/:id/:action", run(async (sb, req, res) => {
    const id = uuid(req.params.id), action = req.params.action;
    if (!id) return res.status(400).json({ error: "Unknown message." });
    if (action === "rename" || action === "remove") return res.json({ ok: await chat.changeChat(id, action === "rename" ? { title: str(req.body?.title, 70) || "Chat" } : { archived_at: now() }) });
    if (action === "stop") return res.json({ turn: await chat.stopTurn(id) });
    if (action === "plan") return res.json({ turn: await chat.keepPlan(id, req.body?.plan ?? null) });
    if (action === "undone") return res.json({ turn: await chat.forgetDone(id) });
    if (action === "again") { const t = await chat.callAgain(id); if (!t) return res.status(409).json({ error: "It is already working on this." }); await callForChat(sb, t); return res.json({ turn: await chat.turn(id) }); }
    return res.status(404).json({ error: "Unknown action." });
  }));

  // ---- Settings: how each AI is woken ----
  app.put(BASE + "/wake", run(async (sb, req, res) => {
    const ai = (await listAis(sb)).find((x) => x.key === req.body?.ai_key);
    if (!ai) return res.status(404).json({ error: "This AI is not connected." });
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === "string") patch.display_name = str(req.body.name, 40) || null;
    if (typeof req.body?.enabled === "boolean") patch.enabled = req.body.enabled;
    if (req.body?.fire_url !== undefined || req.body?.fire_token !== undefined) {
      const url = str(req.body.fire_url, 300), token = str(req.body.fire_token, 500);
      if (ai.key !== "claude") return res.status(400).json({ error: "Only Claude uses a Fire URL." });
      if (!CLAUDE_FIRE_URL.test(url)) return res.status(400).json({ error: "That is not Claude's Fire URL. It starts with https://api.anthropic.com/v1/claude_code/routines/trig_ and ends with /fire." });
      if (!CLAUDE_FIRE_TOKEN.test(token)) return res.status(400).json({ error: "That is not a Claude token. It starts with sk-ant-." });
      Object.assign(patch, { fire_url: url, fire_token: token, last_error: null, last_error_at: null });
    }
    if (req.body?.remove === true) Object.assign(patch, { fire_url: null, fire_token: null, bell_hash: null });
    if (!Object.keys(patch).length) return res.status(400).json({ error: "Nothing to save." });
    const { error } = await sb.from(WAKE).upsert({ ai_key: ai.key, ...patch, updated_at: now() }, { onConflict: "ai_key" });
    if (error) return res.status(503).json({ error: GONE });
    return res.json({ ais: await listAis(sb) });
  }));
  app.post(BASE + "/wake-test", run(async (sb, req, res) => {
    const ai = (await listAis(sb)).find((x) => x.key === req.body?.ai_key);
    if (!ai) return res.status(404).json({ error: "This AI is not connected." });
    if (ai.state === "blocked") return res.status(400).json({ error: ai.reason });
    if (ai.state === "away") return res.status(400).json({ error: "Your Mac is not on the line. Wake it, wait a minute, then try again." });
    if (ai.method === "mac") { // its caller takes the test like any other call
      const { error } = await sb.from(WAKE).update({ fire_token: `test:${crypto.randomUUID()}` }).eq("ai_key", ai.key);
      return error ? res.status(503).json({ error: GONE }) : res.json({ ok: true, woken: true, message: "Your Mac has the call. Waiting for Gemini to arrive…" });
    }
    if (ai.state !== "ready") return res.status(400).json({ error: "Finish the set-up first." });
    const out = await wake(sb, ai, { request_id: null, prompt_code: null, test: true });
    return out.ok === false ? res.status(502).json({ error: out.error }) : res.json({ ok: true, woken: true, message: `${ai.product} took the call. Waiting for it to arrive…` });
  }));

  registerGeminiMacRoutes(app, callFor);
  // Old private addresses answer "nothing waits", so a schedule that still looks there does no work.
  app.get("/api/ai-bell/:token", (_req, res) => { res.set("Cache-Control", "no-store").type("text/plain").send("0"); });
}
