/**
 * The studio's own file storage, with the same calls as Supabase Storage
 * (`client.storage.from("bucket").upload(…)`), so every screen keeps working unchanged.
 * Supabase keeps only the database and sign-in: no file is ever sent there.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicFileUrl } from "./fileUrls";

const CHUNK = 5 * 1024 * 1024;
const WAITS = [800, 2000, 5000, 10000, 20000];
type Res<T> = Promise<{ data: T; error: null } | { data: null; error: Error }>;
type SignOpts = { download?: string | boolean; transform?: { width?: number } };

const apiBase = () => ((import.meta.env.VITE_STUDIO_OS_API_BASE || "") as string).trim().replace(/\/+$/, "") || window.location.origin;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wrap = async <T,>(run: () => Promise<T>): Res<T> => {
  try { return { data: await run(), error: null }; } catch (e) { return { data: null, error: e instanceof Error ? e : new Error(String(e)) }; }
};

export function createFileStorage(client: SupabaseClient) {
  const token = async () => {
    const t = (await client.auth.getSession()).data.session?.access_token;
    if (!t) throw new Error("Please sign in again.");
    return t;
  };
  const call = async (path: string, body: unknown) => {
    const r = await fetch(`${apiBase()}/api/files/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(j?.error || "The file storage did not answer. Please try again.");
    return j;
  };

  /** Sends a file in parts; a dropped connection continues from the last part. */
  const send = async (bucket: string, path: string, file: Blob, contentType: string, onProgress?: (p: number) => void) => {
    const id = crypto.randomUUID();
    let at = 0, tries = 0;
    for (;;) {
      let r: Response | null = null;
      try {
        const q = new URLSearchParams({ bucket, path, id, offset: String(at), total: String(file.size), type: contentType });
        r = await fetch(`${apiBase()}/api/files/upload?${q}`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream", Authorization: `Bearer ${await token()}` }, body: file.slice(at, at + CHUNK),
        });
      } catch (e) {
        if (e instanceof Error && /sign in/i.test(e.message)) throw e; // a network drop is retried below
      }
      const j = r ? await r.json().catch(() => null) : null;
      if (r?.ok && j) {
        tries = 0; at = j.received;
        onProgress?.(file.size ? at / file.size : 1);
        if (j.done) return;
        continue;
      }
      if (r?.status === 409 && typeof j?.received === "number") { at = j.received; if (++tries > WAITS.length) throw new Error("Upload interrupted. Please try again."); continue; }
      if (r && r.status < 500 && r.status !== 408 && r.status !== 429) throw new Error(j?.error || (r.status === 413 ? "This file is too large." : "The upload was refused."));
      if (tries >= WAITS.length) throw new Error(j?.error || "Upload interrupted. Please try again.");
      await wait(WAITS[tries++]);
    }
  };

  const signed = async (bucket: string, path: string, expiresIn: number, o: SignOpts = {}) =>
    apiBase() + (await call("sign", { bucket, path, expires: expiresIn, download: o.download, width: o.transform?.width })).url as string;

  return {
    from: (bucket: string) => ({
      upload: (path: string, file: Blob, o: { contentType?: string; upsert?: boolean; onProgress?: (p: number) => void } = {}) =>
        wrap(async () => { await send(bucket, path, file, o.contentType || file.type || "application/octet-stream", o.onProgress); return { path }; }),
      createSignedUrl: (path: string, expiresIn: number, o?: SignOpts) => wrap(async () => ({ signedUrl: await signed(bucket, path, expiresIn, o) })),
      /** Links to many small copies in one call (null: not allowed). */
      createPreviewUrls: (items: { path: string; width: number }[]) => wrap(async () =>
        ((await call("sign-previews", { bucket, items })).urls as (string | null)[]).map((u) => u && apiBase() + u)),
      download: (path: string) => wrap(async () => {
        const r = await fetch(await signed(bucket, path, 120));
        if (!r.ok) throw new Error(r.status === 404 ? "This file is no longer in storage." : "The file could not be opened.");
        return r.blob();
      }),
      remove: (paths: string[]) => wrap(async () => (await call("remove", { bucket, paths })).removed as { name: string }[]),
      getPublicUrl: (path: string) => ({ data: { publicUrl: publicFileUrl(bucket, path) } }),
    }),
  };
}

/** Points a signed-in client's `storage` at the studio's own server. */
export function withStudioFiles<C extends SupabaseClient>(client: C): C {
  Object.defineProperty(client, "storage", { value: createFileStorage(client), configurable: true });
  return client;
}
