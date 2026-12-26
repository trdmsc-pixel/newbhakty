/**
 * Nightly copy of the whole database, kept on the studio's own server (30 days), so it survives
 * even if the database account is lost. Also warns once a week when the database plan is 70% full.
 */
import { promisify } from "util";
import { gzip } from "zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clearStaleUploads, listFiles, prepareAll, remove, save } from "../files/store.js";

const BUCKET = "studio-os-backups";
const KEEP_DAYS = 30;
export const LIMITS = { db: 500 * 1024 * 1024, files: 1024 * 1024 * 1024 }; // the database's free plan
const WARN_AT = 0.7;

export async function runBackup(sb: SupabaseClient) {
  const { data: usage, error: usageErr } = await sb.rpc("studio_os_storage_usage");
  if (usageErr || !usage?.tables?.length) throw new Error(`Backup stopped: the list of tables could not be read. ${usageErr?.message || ""}`.trim());
  const snapshot: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  const failed: string[] = [];
  for (const { name: table, key } of usage.tables as { name: string; key: string | null }[]) {
    const rows: unknown[] = [];
    let ok = true;
    for (let from = 0; ; from += 500) {
      let q = sb.from(table).select("*");
      if (key) q = q.order(key); // a fixed order, so no row is skipped between pages
      const { data, error } = await q.range(from, from + 499);
      if (error) { ok = false; break; }
      rows.push(...(data || []));
      if (!data || data.length < 500) break;
    }
    if (!ok) { failed.push(table); continue; }
    snapshot[table] = rows;
    counts[table] = rows.length;
  }
  if (!Object.keys(counts).length) throw new Error("Backup stopped: no table could be read.");

  const path = `studio-os-${new Date().toISOString().slice(0, 10)}.json.gz`;
  const body = await promisify(gzip)(JSON.stringify({ version: 2, created_at: new Date().toISOString(), counts, failed, tables: snapshot }));
  await save(BUCKET, path, body, true);

  // Retention
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  const stale = (await listFiles(BUCKET)).map((f) => f.path)
    .filter((n) => /^studio-os-\d{4}-\d{2}-\d{2}\.json(\.gz)?$/.test(n) && new Date(n.slice(10, 20)).getTime() < cutoff);
  if (stale.length) await remove(BUCKET, stale);
  await clearStaleUploads();
  await prepareAll(20_000).catch(() => null);

  await sb.from("studio_gmail_processed").delete().lt("processed_at", new Date(Date.now() - 45 * 86400000).toISOString());

  const db = Number(usage.db_bytes) / LIMITS.db, files = Number(usage.file_bytes) / LIMITS.files, high = Math.max(db, files);
  if (high >= WARN_AT) {
    const { data: recent } = await sb.from("studio_notifications").select("id").eq("kind", "storage_warning").gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString()).limit(1);
    if (recent && !recent.length) await sb.from("studio_notifications").insert({
      kind: "storage_warning", title: `Supabase is ${Math.round(high * 100)}% full`,
      body: db >= files ? "The database is close to its plan's limit." : "Old files are taking most of the space. New files already go to Hostinger.", url: "/studio-os/settings",
    });
  }
  return { path, bytes: body.length, tables: Object.keys(counts).length, failed, pruned: stale.length };
}
