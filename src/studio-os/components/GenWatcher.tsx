/** Follows every running generation while Studio OS is open, whichever screen or prompt you are on, and says when one is ready. */
import { useEffect, useRef } from "react";
import { supabase } from "../../lib/supabase";
import { GEN_LIVE, isGenLive, watchGen } from "../prompts/genWatch";
import type { ToastAction } from "../StudioOSContext";

export function GenWatcher({ toast, openWorkspace }: { toast: (m: string, tone?: "success" | "info" | "warn", action?: ToastAction) => void; openWorkspace: () => void }) {
  const props = useRef({ toast, openWorkspace }); props.current = { toast, openWorkspace };
  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    const following = new Map<string, () => void>();
    const follow = (id: string, code: string) => {
      if (following.has(id)) return;
      const stop = watchGen(id, ({ generation: g }) => {
        if (isGenLive(g)) return;
        stop(); following.delete(id);
        if (!alive || !g || document.getElementById(`prompt-${id}`)) return; // its card is on screen and shows this itself
        const open = { label: "Open", onClick: () => { try { localStorage.setItem("sos-ws-pending-focus", code.toUpperCase()); } catch { /* */ } props.current.openWorkspace(); setTimeout(() => window.dispatchEvent(new Event("sos:pending-focus")), 60); } };
        if (g.status === "completed") props.current.toast(`${code} is ready`, "success", open);
        else if (g.status === "failed") props.current.toast(`${code} could not be generated`, "warn", open);
      });
      following.set(id, stop);
    };
    const find = async () => {
      if (document.hidden) return;
      const { data } = await supabase.from("studio_prompts").select("id,code,job_ids:generation->job_ids,started_at:generation->>started_at").in("generation->>status", GEN_LIVE).is("archived_at", null).limit(12);
      if (!alive) return;
      for (const p of (data || []) as any[]) if (p.job_ids?.length && Date.now() - Date.parse(p.started_at || "") < 864e5) follow(p.id, String(p.code || "Prompt"));
    };
    void find();
    const iv = setInterval(find, 12_000);
    const seen = () => void find();
    document.addEventListener("visibilitychange", seen); window.addEventListener("sos:gen-started", seen);
    return () => { alive = false; clearInterval(iv); document.removeEventListener("visibilitychange", seen); window.removeEventListener("sos:gen-started", seen); following.forEach((stop) => stop()); };
  }, []);
  return null;
}
