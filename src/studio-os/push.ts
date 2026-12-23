/** This device's push notifications: on, off, and kept working. */
import { supabase } from "../lib/supabase";
import { syncRemovePushSubscription, syncSavePushSubscription } from "./supabaseSync";

const WANTED = "sos-push"; // "on" | "off": what the person chose here
const LAST = "sos-push-endpoint"; // the address stored last, to remove it when the browser replaces it
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export const pushSupported = () => "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const bytes = (b64: string) => Uint8Array.from(atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function serverKey(): Promise<string> {
  const res = await fetch("/api/studio-os/push-public-key").catch(() => null);
  const key = res?.ok ? (await res.json().catch(() => null))?.publicKey : "";
  return key || import.meta.env.VITE_VAPID_PUBLIC_KEY || "";
}

/** Make sure a working subscription exists here and that the server has it. */
async function ensure(memberId?: string): Promise<string> {
  const reg = await navigator.serviceWorker.ready;
  const key = await serverKey();
  let sub = await reg.pushManager.getSubscription();
  if (!key && !sub) throw new Error("Notifications are not set up on the server.");
  if (sub && key) {
    // Made for another server key: such a subscription is refused on every send.
    const mine = sub.options?.applicationServerKey, want = bytes(key);
    if (mine && (mine.byteLength !== want.length || new Uint8Array(mine).some((b, i) => b !== want[i]))) { await sub.unsubscribe(); sub = null; }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) as unknown as BufferSource });
  const json = sub.toJSON();
  const error = await syncSavePushSubscription(sub.endpoint, { p256dh: json.keys?.p256dh || "", auth: json.keys?.auth || "" }, memberId);
  if (error) throw new Error("This device could not be saved. Check the connection and try again.");
  const last = read(LAST);
  if (last && last !== sub.endpoint) await syncRemovePushSubscription(last);
  write(LAST, sub.endpoint); write(WANTED, "on");
  return sub.endpoint;
}

export async function turnOnPush(memberId?: string): Promise<string> {
  if (!pushSupported()) throw new Error(isIos() ? "Open Studio OS from the Home Screen first: press Share, then Add to Home Screen." : "This browser does not support notifications.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them for Studio OS in this device's settings.");
  return ensure(memberId);
}

export async function turnOffPush(): Promise<void> {
  write(WANTED, "off");
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  const endpoint = sub?.endpoint || read(LAST);
  if (endpoint) { const error = await syncRemovePushSubscription(endpoint); if (error) throw new Error("This device could not be removed. Try again."); }
  await sub?.unsubscribe();
  try { localStorage.removeItem(LAST); } catch { /* */ }
}

/**
 * Phones drop or replace subscriptions without telling anyone. So check on every opening, and renew silently.
 * Returns the address in use, or null when notifications are off here.
 */
export async function keepPush(memberId?: string): Promise<string | null> {
  if (!supabase || !pushSupported() || Notification.permission !== "granted" || read(WANTED) === "off") return null;
  // Not known to be wanted and nothing there: it may have been turned off here before this was remembered.
  if (read(WANTED) !== "on" && !(await (await navigator.serviceWorker.ready).pushManager.getSubscription())) return null;
  return ensure(memberId);
}

/** Tell the server whether Studio OS is open on this device: no render notification there while it is. */
export function tellPresence(endpoint: string, open: boolean) {
  const body = JSON.stringify({ endpoint, open });
  if (!open && navigator.sendBeacon?.("/api/studio-os/push-presence", new Blob([body], { type: "application/json" }))) return;
  void fetch("/api/studio-os/push-presence", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => { /* next beat */ });
}
