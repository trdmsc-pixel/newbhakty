/** Pressing a client update (bell, Today, phone alert) opens the exact video, image, stage or message it is about. */
import { useCallback } from "react";
import { supabase } from "../../lib/supabase";
import { useStudioOS } from "../StudioOSContext";
import { useClientFeedback } from "./ClientFeedbackContext";
import { CLIENT_FOCUS_KEY, useClientPulse, type ClientUpdate } from "./ClientPulse";

const FEEDBACK_KINDS: Record<string, readonly string[]> = {
  portal_approval: ["approval"], portal_changes: ["approval"], portal_changes_over: ["approval"], portal_comment: ["asset_comment", "review_comment"],
  portal_message: ["message"], portal_upload: ["upload"], portal_change_request: ["change_request", "approval"],
};
export const idIn = (url?: string | null) => String(url || "").match(/[?&]update=([0-9a-f-]{36})/)?.[1] || "";
// Read as soon as the app loads: the address is tidied a moment later.
let started = typeof window === "undefined" ? "" : idIn(window.location.search);
export const takeStartedUpdate = () => { const id = started; started = ""; return id; };
async function byId(id: string): Promise<ClientUpdate | null> {
  if (!supabase) return null;
  const { data } = await supabase.from("studio_notifications").select("id, kind, title, body, url, created_at, read_at").eq("id", id).maybeSingle();
  return (data as ClientUpdate | null) || null;
}

export function useOpenUpdate() {
  const { projects, gates, openProject, setRoute } = useStudioOS();
  const { markRead, updates } = useClientPulse();
  const feedback = useClientFeedback();
  return useCallback(
    async (pressed: ClientUpdate) => {
      // A pressed phone alert may carry only its link; the link names the update.
      const named = pressed.id || idIn(pressed.url);
      const u = (named && updates.find((x) => x.id === named)) || (named && !pressed.created_at ? await byId(named) : null) || pressed;
      if (u.id) markRead(u.id);
      const item = u.created_at && FEEDBACK_KINDS[u.kind] ? await feedback.findAt(u.created_at, FEEDBACK_KINDS[u.kind]) : null;
      if (item) return feedback.open(item);
      let q: URLSearchParams | null = null;
      try {
        q = u.url ? new URL(u.url, window.location.origin).searchParams : null;
      } catch {
        q = null;
      }
      const pid = q?.get("project");
      if (pid && projects.some((p) => p.id === pid)) return openProject(pid, { tab: q?.get("tab") || undefined, focus: q?.get("focus") || undefined });
      const code = u.title.split(" — ")[0]?.trim();
      const proj = projects.find((p) => p.code === code);
      // Oldest updates have no record of their own, but their title names the stage.
      const stageName = u.title.split(" — ").slice(1).join(" — ").replace(/^changes on /, "").replace(/ \(round .*\)$| approved$/, "");
      const stage = proj && gates.find((g) => g.project_id === proj.id && g.name === stageName);
      if (stage) return openProject(proj.id, { tab: "milestones", focus: `gate:${stage.id}` });
      const tabByKind: Record<string, string> = {
        portal_approval: "milestones",
        portal_changes: "changes",
        portal_changes_over: "changes",
        portal_upload: "files",
        portal_message: "emails",
        portal_comment: "files",
        portal_change_request: "changes",
        portal_task: "tasks",
      };
      if (proj) return openProject(proj.id, { tab: tabByKind[u.kind] });
      const clientId = q?.get("client");
      if (clientId) {
        try {
          sessionStorage.setItem(CLIENT_FOCUS_KEY, clientId);
        } catch {
          /* ignore */
        }
        return setRoute("clients");
      }
      setRoute("today");
    },
    [projects, gates, openProject, setRoute, markRead, updates, feedback]
  );
}
