/** Follows every running generation while Studio OS is open, whichever screen or prompt you are on: feeds the rings in the header and dock, and says when one is ready. */
import { useEffect, useRef } from "react";
import { supabase } from "../../lib/supabase";
import { GEN_LIVE, checkGen, isGenLive, watchGen } from "../prompts/genWatch";
import { sharedTypical } from "../prompts/genEstimate";
import { followable, genRuns, runThumb, type GenRun } from "../prompts/genRuns";
import type { ToastAction } from "../StudioOSContext";

/** Open a prompt in the Workspace from any screen. */
export function openPrompt(code: string, openWorkspace: () => void) {
  try { localStorage.setItem("sos-ws-pending-focus", code.toUpperCase()); } catch { /* */ }
  openWorkspace();
  setTimeout(() => window.dispatchEvent(new Event("sos:pending-focus")), 60);
}
const onScreen = (id: string) => !document.hidden && !!document.getElementById(`prompt-${id}`);

export function GenWatcher({ toast, openWorkspace }: { toast: (m: string, tone?: "success" | "info" | "warn", action?: ToastAction) => void; openWorkspace: () => void }) {
  const props = useRef({ toast, openWorkspace }); props.current = { toast, openWorkspace };
  useEffect(() => {
    if (!supabase) return;
    const db = supabase;
    let alive = true;
    const following = new Map<string, () => void>();
    let past: Promise<{ kind: string; generation: any }[]> | null = null;
    const history = () => (past ??= Promise.resolve(db.from("studio_prompts")
      .select("kind,status:generation->>status,server:generation->>server,model_id:generation->>model_id,quality:generation->>quality,started_at:generation->>started_at,updated_at:generation->>updated_at")
      .eq("generation->>status", "completed").order("updated_at", { ascending: false }).limit(80))
      .then(({ data }) => ((data || []) as any[]).map(({ kind, ...generation }) => ({ kind, generation })), () => []));
    const follow = async (p: any) => {
      if (following.has(p.id)) return;
      following.set(p.id, () => { /* not watching yet */ });
      const kind: GenRun["kind"] = p.kind === "image" ? "image" : "video";
      const run: GenRun = { id: p.id, code: String(p.code || "Prompt"), title: p.title || "", projectId: p.project_id, kind, gen: p.generation, typical: sharedTypical(p.generation, kind, await history()) };
      if (!alive) return;
      genRuns.put(run);
      const stop = watchGen(p.id, ({ generation: g, results }) => {
        if (!alive || !g) return;
        if (isGenLive(g)) { genRuns.put({ ...run, gen: g }); return; }
        stop(); following.delete(p.id);
        if (g.status !== "completed" && g.status !== "failed") { genRuns.drop(p.id); return; }
        genRuns.put({ ...run, gen: g, thumb: runThumb(results, kind), endedAt: Date.now() });
        if (onScreen(p.id)) { setTimeout(() => genRuns.get().some((r) => r.id === p.id && r.endedAt) && genRuns.drop(p.id), 5000); return; } // its card shows this itself
        const open = { label: "Open", onClick: () => { genRuns.drop(p.id); openPrompt(run.code, props.current.openWorkspace); } };
        props.current.toast(g.status === "completed" ? `${run.code} is ready` : `${run.code} could not be generated`, g.status === "completed" ? "success" : "warn", open);
      });
      following.set(p.id, stop);
    };
    const find = async () => {
      if (document.hidden) return;
      const { data } = await db.from("studio_prompts").select("id,code,title,kind,project_id,generation").in("generation->>status", GEN_LIVE).is("archived_at", null).order("updated_at", { ascending: false }).limit(24);
      if (!alive) return;
      // A send that was cut off never gets an answer: one free look lets the server close it.
      for (const p of (data || []) as any[]) if (!p.generation?.job_ids?.length && !followable(p.generation)) void checkGen(p.id).catch(() => { /* next time */ });
      const mine = ((data || []) as any[]).filter((p) => followable(p.generation)).slice(0, 12);
      mine.sort((a, b) => Date.parse(a.generation.started_at) - Date.parse(b.generation.started_at));
      for (const p of mine) void follow(p);
      // An ended run nobody opened stays for half an hour, then goes by itself.
      for (const r of genRuns.get()) if (r.endedAt ? Date.now() - r.endedAt > 18e5 : !followable(r.gen)) { following.get(r.id)?.(); following.delete(r.id); genRuns.drop(r.id); }
    };
    void find();
    const iv = setInterval(find, 12_000);
    const seen = () => void find();
    // Back in the app: the rings show it now, so the phone notification goes. Pressing that notification opens its prompt.
    const tidy = () => { if (!document.hidden) navigator.serviceWorker?.getRegistration().then((r) => r?.getNotifications({ tag: "renders" })).then((l) => l?.forEach((n) => n.close())).catch(() => { /* not supported */ }); };
    const told = (e: MessageEvent) => { if (e.data?.type === "sos-open-prompt" && e.data.code) openPrompt(String(e.data.code), props.current.openWorkspace); };
    tidy(); document.addEventListener("visibilitychange", tidy); navigator.serviceWorker?.addEventListener("message", told);
    document.addEventListener("visibilitychange", seen); window.addEventListener("sos:gen-started", seen);
    return () => { alive = false; clearInterval(iv); document.removeEventListener("visibilitychange", tidy); navigator.serviceWorker?.removeEventListener("message", told); document.removeEventListener("visibilitychange", seen); window.removeEventListener("sos:gen-started", seen); following.forEach((stop) => stop()); genRuns.reset(); };
  }, []);
  return null;
}
