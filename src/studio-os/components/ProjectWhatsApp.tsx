/** Project overview card: WhatsApp chats linked to this project, with the latest AI update from each. */
import React, { useEffect, useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { MessageCircle } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useStudioOS } from "../StudioOSContext";
import { WA_DARK, WA_GREEN } from "./WhatsAppConnect";

interface Row { id: string; name: string | null; phone: string | null; last_message_at: string | null; last_preview: string | null; last_direction: string | null; summary: any; summarized_at: string | null }
const ago = (iso?: string | null) => { try { return iso ? formatDistanceToNowStrict(new Date(iso), { addSuffix: true }) : ""; } catch { return ""; } };

export const ProjectWhatsApp: React.FC<{ projectId: string; clientId?: string | null }> = ({ projectId, clientId }) => {
  const { setRoute } = useStudioOS();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const sel = "id,name,phone,last_message_at,last_preview,last_direction,summary,summarized_at";
      const { data } = await supabase.from("studio_wa_chats").select(sel).eq("project_id", projectId).eq("hidden", false).order("last_message_at", { ascending: false }).limit(6);
      let list = (data || []) as Row[];
      // No chat linked to the project yet → show the client's chats.
      if (!list.length && clientId) list = (((await supabase.from("studio_wa_chats").select(sel).eq("client_id", clientId).is("project_id", null).eq("hidden", false).order("last_message_at", { ascending: false }).limit(4)).data) || []) as Row[];
      if (live) setRows(list);
    })();
    return () => { live = false; };
  }, [projectId, clientId]);
  if (!rows?.length) return null;
  return (
    <div className="sos-card p-5 md:p-6 space-y-3">
      <div className="flex items-center gap-2">
        <span className="w-8 h-8 rounded-xl grid place-items-center" style={{ background: WA_GREEN, color: "#fff" }}><MessageCircle className="w-4 h-4" /></span>
        <h2 className="sos-display text-[20px] font-semibold flex-1" style={{ color: "var(--sos-text-1)" }}>From WhatsApp</h2>
        <button type="button" onClick={() => setRoute("whatsapp")} className="text-[12.5px] font-semibold" style={{ color: WA_DARK }}>Open chats</button>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="rounded-2xl p-3.5" style={{ background: "var(--sos-surface-2)" }}>
          <div className="flex items-baseline gap-2">
            <p className="text-[13.5px] font-semibold flex-1 truncate" style={{ color: "var(--sos-text-1)" }}>{r.name || (r.phone ? `+${r.phone}` : "Chat")}</p>
            <span className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>{ago(r.last_message_at)}</span>
          </div>
          {r.summary?.headline ? (
            <>
              <p className="text-[13px] mt-1" style={{ color: "var(--sos-text-1)" }}>{r.summary.headline}</p>
              {r.summary.status_of_work && <p className="text-[12.5px] mt-0.5" style={{ color: "var(--sos-text-2)" }}>{r.summary.status_of_work}</p>}
              {r.summary.next_steps?.length > 0 && <p className="text-[12px] mt-1" style={{ color: "var(--sos-text-2)" }}><b>Next:</b> {r.summary.next_steps.slice(0, 3).join(" · ")}</p>}
              <p className="text-[10.5px] mt-1" style={{ color: "var(--sos-text-3)" }}>AI update {ago(r.summarized_at)}{r.summary.waiting_on === "studio" ? " · reply owed" : r.summary.waiting_on === "client" ? " · waiting on client" : ""}</p>
            </>
          ) : (
            <p className="text-[12.5px] mt-1 truncate" style={{ color: "var(--sos-text-2)" }}>{r.last_direction === "outbound" ? "You: " : ""}{r.last_preview}</p>
          )}
        </div>
      ))}
    </div>
  );
};
