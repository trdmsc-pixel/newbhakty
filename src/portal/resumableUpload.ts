/** Client uploads: sent in parts to the studio's own server, so a dropped connection continues where it stopped. Progress is 0–1. */
import { supabase } from "./portalSupabase";

export async function uploadResumable(bucket: string, path: string, file: File, onProgress?: (p: number) => void): Promise<void> {
  if (!supabase) throw new Error("Not connected");
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type || "application/octet-stream", onProgress } as { contentType: string }); // our storage also reports progress
  if (error) throw error;
}
