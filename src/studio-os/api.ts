import { supabase } from "../lib/supabase";

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const envBase = (import.meta.env.VITE_STUDIO_OS_API_BASE || "").trim().replace(/\/+$/, "");
  if (envBase) return `${envBase}${path}`;
  const isNative =
    typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.());
  return isNative ? `https://www.thechantingstudio.in${path}` : path;
}

/** Fetch a Studio OS server route with the owner's Supabase session token. */
export async function studioApi<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : "";
  const res = await fetch(resolveApiUrl(path), {
    method: init.method || (init.body !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as any)?.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}
