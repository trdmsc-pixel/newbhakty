import { supabase } from "./supabase";

/** Headers that prove an admin session to the server (owner JWT and/or the admin key from sign-in). */
export async function adminAuthHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = {};
  try {
    const key = sessionStorage.getItem("bhakty_admin_password");
    if (key) h["x-admin-key"] = key;
  } catch {
    /* ignore */
  }
  try {
    const { data } = (await supabase?.auth.getSession()) || { data: { session: null } };
    const token = (data as any)?.session?.access_token;
    if (token) h.Authorization = `Bearer ${token}`;
  } catch {
    /* ignore */
  }
  return h;
}
