import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Side = "studio" | "client";
type Typing = { thread: string | null };
const STOP_AFTER_MS = 2600;
const SIGNAL_EVERY_MS = 1800;
const REMOTE_EXPIRY_MS = 3700;
const validId = (id: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export function usePortalChatSignal(db: SupabaseClient | null | undefined, clientId: string | undefined, side: Side, reload: () => void) {
  const [remoteTyping, setRemoteTyping] = useState<Typing | null>(null);
  const currentReload = useRef(reload);
  currentReload.current = reload;
  const draft = useRef<{ thread: string | null; sentAt: number } | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  const stopTyping = useCallback(() => {
    window.clearTimeout(stopTimer.current);
    const previous = draft.current;
    draft.current = null;
    if (previous && db && clientId) void db.rpc("portal_chat_typing", {p_client: clientId,p_thread: previous.thread,p_active:false}).then(() => {});
  }, [db, clientId]);
  const signalTyping = useCallback((thread: string | null, hasDraft: boolean) => {
    if (!db || !clientId || document.visibilityState !== "visible") return;
    if (!hasDraft) return stopTyping();
    const now = Date.now();
    if (draft.current && draft.current.thread !== thread) stopTyping();
    if (!draft.current || now - draft.current.sentAt >= SIGNAL_EVERY_MS) {
      draft.current = { thread, sentAt: now };
      void db.rpc("portal_chat_typing", {p_client: clientId,p_thread: thread,p_active:true}).then(() => {});
    }
    window.clearTimeout(stopTimer.current);
    stopTimer.current = window.setTimeout(stopTyping, STOP_AFTER_MS);
  }, [db, clientId, stopTyping]);

  useEffect(() => {
    setRemoteTyping(null);
    if (!db || !clientId || !validId(clientId)) return;
    let remoteTimer: number | undefined;
    let refreshTimer: number | undefined;
    let lastRemote: Typing | null = null;
    const channel = db.channel(`portal-chat:${clientId.toLowerCase()}`, { config: { private: true } })
      .on("broadcast", { event: "refresh" }, () => {
        if (document.visibilityState !== "visible") return;
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => currentReload.current(), 250);
      })
      .on("broadcast", { event: "typing" }, ({payload}) => {
        if (document.visibilityState !== "visible" || payload?.side !== (side === "studio" ? "client" : "studio") ||
          typeof payload.active !== "boolean" || (payload.thread !== null && (typeof payload.thread !== "string" || !validId(payload.thread)))) return;
        if (payload.active) {
          window.clearTimeout(remoteTimer);
          lastRemote = { thread: payload.thread };
          setRemoteTyping(lastRemote);
          remoteTimer = window.setTimeout(() => { lastRemote = null; setRemoteTyping(null); }, REMOTE_EXPIRY_MS);
        } else if (lastRemote?.thread === payload.thread) {
          window.clearTimeout(remoteTimer);
          lastRemote = null;
          setRemoteTyping(null);
        }
      })
      .subscribe();
    const onVisibility = () => {
      if (document.visibilityState === "visible") currentReload.current();
      else { lastRemote = null; window.clearTimeout(remoteTimer); setRemoteTyping(null); stopTyping(); }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") currentReload.current();
    }, 30_000);
    return () => {
      window.clearTimeout(remoteTimer);
      window.clearTimeout(refreshTimer);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisibility);
      stopTyping();
      void db.removeChannel(channel);
    };
  }, [db, clientId, side, stopTyping]);
  return { remoteTyping, signalTyping, stopTyping };
}

/** Marks a receipt only while the conversation and a portion of the message
 * are actually visible. Focus changes and repeated deliveries are idempotent. */
export function useVisibleChatReads(
  pane: RefObject<HTMLDivElement | null>, unreadKey: string, markRead: (ids: string[]) => Promise<boolean>, conversationKey: string,
) {
  const mark = useRef(markRead);
  mark.current = markRead;
  useEffect(() => {
    if (!pane.current || !unreadKey || typeof IntersectionObserver === "undefined") return;
    const unread = new Set(unreadKey.split(","));
    const queued = new Set<string>();
    const accepted = new Set<string>();
    let timer: number | undefined;
    let alive = true;
    const flush = async () => {
      if (!alive || document.visibilityState !== "visible") { queued.clear(); return; }
      const ids = [...queued].filter((id) => !accepted.has(id));
      queued.clear();
      if (!ids.length) return;
      ids.forEach((id) => accepted.add(id));
      try {
        if (!await mark.current(ids)) ids.forEach((id) => accepted.delete(id));
      } catch {
        ids.forEach((id) => accepted.delete(id));
      }
    };
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== "visible") return;
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.chatMessage;
        if (!id || !unread.has(id) || accepted.has(id)) continue;
        const top = Math.max(entry.intersectionRect.top, 0);
        const visibleHeight = Math.max(0, entry.intersectionRect.bottom - top);
        if (entry.isIntersecting && visibleHeight >= Math.min(80,entry.boundingClientRect.height * 0.15)) queued.add(id);
        else queued.delete(id);
      }
      window.clearTimeout(timer);
      if (queued.size) timer = window.setTimeout(() => void flush(), 250);
    }, { threshold: [0, 0.01, 0.025, 0.05, 0.1, 0.15] });
    const sync = () => {
      observer.disconnect();
      queued.clear();
      if (document.visibilityState === "visible") pane.current?.querySelectorAll<HTMLElement>("[data-chat-message]").forEach((element) => {
        if (element.dataset.chatMessage && unread.has(element.dataset.chatMessage)) observer.observe(element);
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      observer.disconnect();
    };
  }, [pane, unreadKey, conversationKey]);
}

export const chatDay = (date: string) => {
  const when = new Date(date);
  const today = new Date();
  if (today.toDateString() === when.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (today.toDateString() === when.toDateString()) return "Yesterday";
  return when.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
};

/** A quote is only a reference, never a second copy of the original message. */
export function chatQuotePreview(text: string | null | undefined): string {
  const line = (text || "").replace(/\s+/gu, " ").trim();
  const characters = Array.from(line);
  return characters.length > 100 ? `${characters.slice(0, 99).join("").trimEnd()}…` : line;
}
