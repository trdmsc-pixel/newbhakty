/**
 * Workspace refresh / re-sign-in recovery.
 *
 * - Selection: the project, episode, filters and exact prompt (by id) you were on, per signed-in account.
 * - Drafts: unsaved edits to one prompt (composer values only — prompt text, title, references and generation
 *   settings), keyed by account + project + prompt. A draft is never saved automatically and never applied to a
 *   different account or prompt. It is cleared after a successful Save or an explicit discard.
 *
 * Nothing here stores credentials or tokens: only ids, filter values and the composer's own fields.
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

const SEL_KEY = (uid: string) => `sos-ws-sel:v1:${uid}`;
const DRAFT_PREFIX = "sos-ws-draft:v1:";
const DRAFT_KEY = (uid: string, promptId: string) => `${DRAFT_PREFIX}${uid}:${promptId}`;
const DRAFT_TTL = 30 * 24 * 3600 * 1000;

/* ---------- signed-in account id ---------- */
/** The signed-in account, read synchronously from Supabase's saved session so a reload can restore before first paint. */
function storedUid(): string | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      if (!/^sb-.*-auth-token$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k) || "null");
      const id = v?.user?.id || v?.currentSession?.user?.id;
      if (typeof id === "string") return id;
    }
  } catch { /* private mode */ }
  return null;
}
let cachedUid: string | null = typeof window !== "undefined" ? storedUid() : null;
export function useAuthUid(): string | null {
  const [uid, setUid] = useState<string | null>(cachedUid);
  useEffect(() => {
    const sb: any = supabase;
    if (!sb?.auth) return;
    let live = true;
    sb.auth.getSession().then(({ data }: any) => { cachedUid = data?.session?.user?.id || null; if (live) setUid(cachedUid); }).catch(() => {});
    const sub = sb.auth.onAuthStateChange((_e: string, s: any) => { cachedUid = s?.user?.id || null; if (live) setUid(cachedUid); });
    return () => { live = false; sub?.data?.subscription?.unsubscribe(); };
  }, []);
  return uid;
}

const read = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full / blocked */ } };
const remove = (k: string) => { try { localStorage.removeItem(k); } catch { /* */ } };

/* ---------- selection ---------- */
export interface ProjectSel { promptId: string | null; code?: string | null; episode?: number | "all" | null; kind?: string; cat?: string; tag?: string; tab?: string }
export interface WorkspaceSel { projectId: string | null; byProject: Record<string, ProjectSel> }

export function readSelection(uid: string): WorkspaceSel {
  const s = read<WorkspaceSel>(SEL_KEY(uid));
  return s && typeof s === "object" && s.byProject ? s : { projectId: null, byProject: {} };
}
export function saveSelection(uid: string, projectId: string, sel: ProjectSel) {
  const cur = readSelection(uid);
  write(SEL_KEY(uid), { projectId, byProject: { ...cur.byProject, [projectId]: sel } });
}

/* ---------- drafts ---------- */
export interface PromptDraft<V = unknown> {
  uid: string; projectId: string; promptId: string;
  v: V;          // composer values
  base: string;  // snapshot of the saved prompt when editing started — a different saved snapshot means a conflict
  at: string;
}

export function readDraft<V>(uid: string, projectId: string, promptId: string): PromptDraft<V> | null {
  const d = read<PromptDraft<V>>(DRAFT_KEY(uid, promptId));
  // never hand a draft to another account, project or prompt
  if (!d || d.uid !== uid || d.promptId !== promptId || d.projectId !== projectId) return null;
  if (Date.now() - new Date(d.at).getTime() > DRAFT_TTL) { remove(DRAFT_KEY(uid, promptId)); return null; }
  return d;
}
export function hasDraft(uid: string, promptId: string): boolean {
  const d = read<PromptDraft>(DRAFT_KEY(uid, promptId));
  return !!d && d.uid === uid && d.promptId === promptId;
}
export function writeDraft<V>(uid: string, projectId: string, promptId: string, v: V, base: string) {
  write(DRAFT_KEY(uid, promptId), { uid, projectId, promptId, v, base, at: new Date().toISOString() } satisfies PromptDraft<V>);
}
export function clearDraft(uid: string, promptId: string) { remove(DRAFT_KEY(uid, promptId)); }

/** Drop expired drafts (any account) so old text doesn't linger on a shared machine. */
export function purgeOldDrafts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(DRAFT_PREFIX)) continue;
      const d = read<PromptDraft>(k);
      if (!d?.at || Date.now() - new Date(d.at).getTime() > DRAFT_TTL) localStorage.removeItem(k);
    }
  } catch { /* */ }
}
export const readStoredUidSync = () => cachedUid;
