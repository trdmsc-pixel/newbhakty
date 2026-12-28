/** Data behind "Fix a prompt with AI": requests and rounds of the open project (live), and the AIs that can be called. */
import type { FixExtras } from "../prompts/fixExtras";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { readSnapshot, writeSnapshot } from "../prompts/tabSnapshot";

export type FixStatus = "queued" | "called" | "reading" | "question" | "proposed" | "redirected" | "applied" | "refused" | "cancelled" | "failed";
export interface FixRequest {
  id: string; project_id: string; prompt_id: string; ai_key: string; provider: string; ai_name: string; status: FixStatus; issues: string[]; base_hash: string; round: number;
  call_attempts: number; called_at: string | null; arrived_at: string | null; checking_at: string | null; writing_at: string | null; last_seen_at: string | null; closed_at: string | null;
  applied_revision: number | null; previous_version: number | null; error: string | null; created_at: string; updated_at: string;
}
export type { RefChange } from "../prompts/fixExtras";
export interface Finding { area: "your_note" | "script" | "continuity" | "quality"; text: string; beat?: string; page?: number; quote?: string }
export interface Proposal extends FixExtras { applied?: unknown; findings: Finding[]; for_owner: string[]; new_prompt: string; new_negative?: string; base_prompt: string; base_negative: string | null; base_hash: string }
export interface FixMessage { id: string; request_id: string; round: number; author: "owner" | "ai"; type: "comment" | "proposal" | "question" | "decision" | "system"; body: string; proposal: Proposal | null; created_at: string }
export interface AiOption {
  key: string; provider: string; name: string; product: string; state: "ready" | "away" | "setup" | "blocked"; reason: string | null; enabled: boolean; method: "routine" | "event" | "mac" | null;
  has_setup: boolean; last_check_at: string | null; last_success_at: string | null; last_error: string | null; last_error_at: string | null;
}
export interface Draft { comment: string }
export const OPEN: FixStatus[] = ["queued", "called", "reading", "question", "proposed", "redirected", "failed"];
export const isOpen = (r?: FixRequest | null) => !!r && OPEN.includes(r.status);
export const needsMe = (r: FixRequest) => r.status === "proposed" || r.status === "question" || r.status === "failed";
export const AI_BASE = "/api/studio-os/ai-fix";
interface Snap { pid: string; requests: FixRequest[]; messages: FixMessage[] }
const NONE_R: FixRequest[] = [], NONE_M: FixMessage[] = [];
const EMPTY: Draft = { comment: "" };

export function useAiFix(projectId: string | null, isOwner: boolean) {
  // The state belongs to one project. Until the server answers, show what this tab last knew about that project.
  const [live, setLive] = useState<Snap | null>(null);
  const known = useMemo(() => readSnapshot<Snap>("fix", projectId), [projectId]);
  const snap = live?.pid === projectId ? live : known;
  const requests = snap?.requests || NONE_R, messages = snap?.messages || NONE_M;
  const [failed, setFailed] = useState<string | null>(null); // the project whose first read failed
  const ready = !!snap || failed === projectId;
  const [ais, setAis] = useState<AiOption[] | null>(() => readSnapshot<AiOption[]>("fix-ais", "all"));
  const [aisError, setAisError] = useState(false);
  const [task, setTask] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [aiKey, setAiKeyRaw] = useState<string>(() => { try { return localStorage.getItem("sos-fix-ai") || ""; } catch { return ""; } });
  const pid = useRef(projectId); pid.current = projectId;

  const turn = useRef(0); // only the newest answer counts: a slow, older one must not undo what you just did
  const put = useCallback((next: Snap) => { setLive(next); writeSnapshot("fix", next.pid, next); }, []);

  const reload = useCallback(async () => {
    if (!projectId || !supabase) return;
    const mine = ++turn.current;
    const late = () => mine !== turn.current || pid.current !== projectId;
    const readMessages = () => supabase.from("studio_ai_fix_messages").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(300);
    const [r, first] = await Promise.all([
      supabase.from("studio_ai_fix_requests").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(60),
      readMessages(),
    ]);
    if (late()) return;
    if (r.error) { setFailed(projectId); return; }
    const rows = (r.data || []) as FixRequest[];
    // Both were read at the same time, so a brand-new suggestion can be missing from the messages. Read them once more then.
    const missing = rows.some((x) => (x.status === "proposed" || x.status === "question") && !(first.data || []).some((m: any) => m.request_id === x.id && m.round === x.round && m.author === "ai"));
    const m = first.error || missing ? await readMessages() : first;
    if (late()) return;
    put({ pid: projectId, requests: rows, messages: m.error ? readSnapshot<Snap>("fix", projectId)?.messages || [] : ([...(m.data || [])].reverse() as FixMessage[]) });
  }, [projectId, put]);
  const reloadAis = useCallback(async () => {
    if (!isOwner) return;
    try { const r = await studioApi<{ ais: AiOption[]; task: string }>(AI_BASE + "/ais"); setAis(r.ais); writeSnapshot("fix-ais", "all", r.ais); setTask(r.task); setAisError(false); } catch { setAisError(true); }
  }, [isOwner]);

  useEffect(() => {
    if (!projectId || !supabase) return;
    void reload();
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(t); t = setTimeout(() => void reload(), 120); };
    const ch = supabase.channel(`sos-ai-fix-${projectId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "studio_ai_fix_requests", filter: `project_id=eq.${projectId}` }, soon)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "studio_ai_fix_messages", filter: `project_id=eq.${projectId}` }, soon)
      .subscribe();
    return () => { clearTimeout(t); supabase.removeChannel(ch); };
  }, [projectId, reload]);
  // A quiet safety net if live updates drop, only while something is open and you are looking.
  const anyOpen = requests.some(isOpen);
  useEffect(() => {
    if (!anyOpen) return;
    const iv = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 8000);
    return () => clearInterval(iv);
  }, [anyOpen, reload]);
  useEffect(() => {
    void reloadAis();
    const f = () => void reloadAis();
    window.addEventListener("focus", f); window.addEventListener("sos:ai-wake", f);
    return () => { window.removeEventListener("focus", f); window.removeEventListener("sos:ai-wake", f); };
  }, [reloadAis]);

  const merge = (r?: FixRequest | null) => {
    if (!r || r.project_id !== pid.current) return;
    turn.current++; // any read already on its way is older than this answer
    setLive((cur) => {
      const base = cur?.pid === r.project_id ? cur : readSnapshot<Snap>("fix", r.project_id) || { pid: r.project_id, requests: [], messages: [] };
      const next = { ...base, requests: base.requests.some((x) => x.id === r.id) ? base.requests.map((x) => (x.id === r.id ? r : x)) : [r, ...base.requests] };
      writeSnapshot("fix", next.pid, next);
      return next;
    });
  };
  const send = useCallback(async (path: string, body: unknown): Promise<any> => {
    try { const out = await studioApi<any>(AI_BASE + path, { body }); merge(out.request); return out; }
    finally { void reload(); }
  }, [reload]);
  const setAiKey = (k: string) => { setAiKeyRaw(k); try { localStorage.setItem("sos-fix-ai", k); } catch { /* */ } };
  return {
    requests, messages, ready, ais, aisError, task, reload, reloadAis, send, aiKey, setAiKey,
    draft: (id: string) => drafts[id] || EMPTY,
    setDraft: (id: string, d: Partial<Draft>) => setDrafts((x) => ({ ...x, [id]: { ...(x[id] || EMPTY), ...d } })),
  };
}
export type AiFix = ReturnType<typeof useAiFix>;
