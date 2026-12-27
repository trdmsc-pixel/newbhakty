/** The picture language of Today: one set of meanings, drawn with other objects in each workspace.
    Light Table: slides and film. Call Board: pinned slips. Signal Deck: lamps. Cutroom: clips. Studio: round marks. */
import React, { useEffect, useState } from "react";
import {
  AlarmClock, BellRing, CalendarClock, CheckCheck, CircleAlert, Clapperboard, ClipboardCheck, Film, Flag, Flame, FolderKanban, Hourglass, Inbox, ListChecks, Mail, MailOpen, MessageCircle, MessageSquare, Mic, Pin, Presentation, Projector, Radio, Receipt,
  ReceiptText, Reply, Scissors, Siren, SlidersHorizontal, SlidersVertical, SquareCheck, StickyNote, Ticket, ToggleRight, Tv, Users, Video, Wallet, Waypoints, type LucideIcon,
} from "lucide-react";

export type Kind = "meeting" | "urgent" | "reply" | "mail" | "edit" | "task" | "client" | "approved" | "inquiry" | "money" | "project" | "waiting" | "deadline";
export type Look = "studio" | "cutting" | "callboard" | "signal" | "cutroom";
const STUDIO: Record<Kind, LucideIcon> = { meeting: Video, urgent: CircleAlert, reply: Reply, mail: Mail, edit: Clapperboard, task: SquareCheck, client: MessageCircle, approved: CheckCheck, inquiry: Inbox, money: Wallet, project: FolderKanban, waiting: Hourglass, deadline: Flag };
const SETS: Record<Look, Partial<Record<Kind, LucideIcon>>> = {
  studio: {},
  cutting: { meeting: Projector, urgent: Flame, mail: MailOpen, edit: Film, client: MessageSquare, money: Receipt },
  callboard: { meeting: CalendarClock, urgent: Pin, reply: StickyNote, task: ClipboardCheck, inquiry: Ticket, money: ReceiptText, client: Users },
  signal: { meeting: Radio, urgent: Siren, reply: Mic, edit: SlidersVertical, task: ToggleRight, client: BellRing, project: SlidersHorizontal, deadline: AlarmClock },
  cutroom: { meeting: Presentation, urgent: Flag, edit: Scissors, task: ListChecks, project: Waypoints, client: Tv, deadline: AlarmClock },
};
const lookNow = (): Look => { const id = document.querySelector("[data-sos-theme]")?.getAttribute("data-sos-theme") || ""; return id in SETS && id !== "studio" ? (id as Look) : "studio"; };
/** The workspace that is on, also right after it was changed. */
export function useLook(): Look {
  const [look, set] = useState<Look>(lookNow);
  useEffect(() => {
    const el = document.querySelector("[data-sos-theme]"), f = () => set(lookNow());
    f(); if (!el) return;
    const o = new MutationObserver(f); o.observe(el, { attributes: true, attributeFilter: ["data-sos-theme"] });
    return () => o.disconnect();
  }, []);
  return look;
}
export const Mark: React.FC<{ kind: Kind; look: Look; tone?: "hot" | "ok" | "warn"; size?: "s" }> = ({ kind, look, tone, size }) => {
  const Icon = SETS[look][kind] || STUDIO[kind];
  return <span className="td-mark" data-tone={tone} data-size={size} aria-hidden><Icon /></span>;
};
