/** Keeps this device's notifications working while Studio OS is used, and opens what a pressed notification is about. */
import { useEffect, useRef } from "react";
import { useStudioOS } from "../StudioOSContext";
import { keepPush, tellPresence } from "../push";
import { useClientFeedback } from "./ClientFeedbackContext";
import { openMailUrl } from "../today/agenda";
import { takeStartedUpdate, useOpenUpdate } from "./useOpenUpdate";

export function PushKeeper() {
  const { members, setRoute } = useStudioOS();
  const openUpdate = useOpenUpdate();
  const live = useRef({ openUpdate, setRoute, member: members[0]?.id }); live.current = { openUpdate, setRoute, member: members[0]?.id };
  const ready = members.length > 0;
  useEffect(() => {
    if (!ready) return;
    let endpoint: string | null = null, checked = 0, alive = true;
    const check = async () => {
      if (Date.now() - checked < 10 * 60_000) return;
      checked = Date.now();
      try { endpoint = await keepPush(live.current.member); }
      catch {
        // iPhone and iPad may only renew a lost subscription right after a press.
        document.addEventListener("click", () => { if (alive) void keepPush(live.current.member).then((e) => { endpoint = e; beat(); }, () => { /* Settings shows it as off */ }); }, { once: true });
      }
    };
    const beat = () => { if (alive && endpoint && !document.hidden) tellPresence(endpoint, true); };
    const change = () => { if (document.hidden) { if (endpoint) tellPresence(endpoint, false); } else void check().then(beat); };
    const leave = () => { if (endpoint) tellPresence(endpoint, false); };
    const told = (e: MessageEvent) => {
      if (e.data?.type !== "sos-open-update") return;
      const url = String(e.data.url || "");
      if (openMailUrl(url)) return;
      if (e.data.kind === "website_lead") return live.current.setRoute("inbox");
      if (/^money_/.test(e.data.kind || "")) return live.current.setRoute("money");
      live.current.openUpdate({ id: "", kind: String(e.data.kind || ""), title: String(e.data.title || ""), body: null, url, created_at: "", read_at: "seen" });
    };
    void check().then(beat);
    const iv = setInterval(beat, 45_000);
    document.addEventListener("visibilitychange", change); window.addEventListener("pagehide", leave); navigator.serviceWorker?.addEventListener("message", told);
    return () => { alive = false; clearInterval(iv); leave(); document.removeEventListener("visibilitychange", change); window.removeEventListener("pagehide", leave); navigator.serviceWorker?.removeEventListener("message", told); };
  }, [ready]);
  // Studio OS was closed when the alert was pressed: its link named the update.
  const { live: signedIn } = useClientFeedback();
  useEffect(() => {
    const id = signedIn ? takeStartedUpdate() : "";
    if (id) void live.current.openUpdate({ id, kind: "", title: "", body: null, url: null, created_at: "", read_at: "seen" });
  }, [signedIn]);
  return null;
}
