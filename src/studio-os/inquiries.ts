import { useEffect, useMemo, useState } from "react";
import { useStudioOS } from "./StudioOSContext";

export const INQUIRY_SEEN_KEY = "sos_inquiries_seen";

export type InquiryTab = "open" | "converted" | "archived";

export function useInquiries() {
  const { projects, clients, tasks } = useStudioOS();
  return useMemo(() => {
    const fromInquiry = new Set(tasks.filter((t) => /reply to inquiry/i.test(t.title)).map((t) => t.project_id));
    const rows = projects
      .filter((p) => p.status === "lead" || fromInquiry.has(p.id))
      .map((p) => {
        const client = clients.find((c) => c.id === p.client_id);
        const pTasks = tasks.filter((t) => t.project_id === p.id);
        const reply = pTasks.find((t) => /reply to inquiry/i.test(t.title)) || pTasks[0];
        const contact = client?.contacts[0];
        const brief = (reply?.description || "").split(/\n\n(?:Budget|Email):/)[0].trim();
        const budget = /Budget: ([^\n]+)/.exec(reply?.description || "")?.[1];
        const when = (reply as any)?.created_at || p.last_client_touch_at || p.updated_at;
        const state: InquiryTab = p.status === "lead" ? "open" : p.status === "lost" || p.status === "parked" ? "archived" : "converted";
        return { project: p, client, contact, reply, brief, budget, when, state, replied: reply?.status === "done" };
      })
      .sort((a, b) => String(b.when).localeCompare(String(a.when)));
    return rows;
  }, [projects, clients, tasks]);
}


const readSeen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(INQUIRY_SEEN_KEY) || "[]");
  } catch {
    return [];
  }
};

/** Open inquiries the owner has not looked at yet (cleared by opening the Inquiries screen). */
export function useUnseenInquiries() {
  const rows = useInquiries();
  const [seen, setSeen] = useState<string[]>(readSeen);
  useEffect(() => {
    const on = () => setSeen(readSeen());
    window.addEventListener("sos-inquiries-seen", on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener("sos-inquiries-seen", on);
      window.removeEventListener("storage", on);
    };
  }, []);
  return rows.filter((r) => r.state === "open" && !seen.includes(r.project.id));
}

export const useNewInquiryCount = () => useUnseenInquiries().length;
