import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HOME_SCHEMA } from "../../src/home/schema.js";
import { getServiceSupabase } from "../studioOsRoutes.js";
import { isWebsiteAdmin } from "./adminAccess.js";

const PATH = "/api/admin/publish";
const RPC = "website_apply_setting_diff";
const KEYS = new Set(HOME_SCHEMA.flatMap((section) => section.fields.map((field) => field.key)));
const MAX_DIFF_BYTES = 512 * 1024;
const MAX_FIELD_BYTES = 64 * 1024;
const fieldValue = z.string().refine((value) => Buffer.byteLength(value) <= MAX_FIELD_BYTES && !value.includes("\0")).nullable();
const bodySchema = z.strictObject({
  changes: z.array(z.strictObject({
    key: z.string().min(1).max(128).refine((key) => KEYS.has(key)),
    before: fieldValue,
    value: fieldValue,
  })).min(1).max(400),
});

export type WebsiteSettingChange = z.infer<typeof bodySchema>["changes"][number];
export type PublishOutcome =
  | { kind: "applied" }
  | { kind: "conflict"; conflicts: string[] }
  | { kind: "unavailable"; reason: "bulk" | "storage" };

export interface WebsitePublishStore {
  read(): Promise<Record<string, string> | null>;
  apply(changes: WebsiteSettingChange[]): Promise<PublishOutcome>;
}

export function parseSettingDiff(body: unknown): WebsiteSettingChange[] | null {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return null;
  const { changes } = parsed.data;
  if (Buffer.byteLength(JSON.stringify(changes)) > MAX_DIFF_BYTES) return null;
  const seen = new Set<string>();
  for (const change of changes) {
    if (seen.has(change.key)) return null;
    seen.add(change.key);
    if (change.before === change.value) return null;
  }
  return changes;
}

export function createSettingsPublishStore(db: Pick<SupabaseClient, "from" | "rpc">): WebsitePublishStore {
  return {
    async read() {
      // Bound the PostgREST GET URL while selecting only website settings this endpoint is allowed to edit.
      const keys = Array.from(KEYS);
      const pages = [];
      for (let n = 0; n < keys.length; n += 50) {
        pages.push(db.from("site_settings").select("key,value").in("key", keys.slice(n, n + 50)));
      }
      const replies = await Promise.all(pages);
      if (replies.some((reply) => reply.error || !Array.isArray(reply.data))) return null;
      return Object.fromEntries(replies.flatMap(({ data }) => (data ?? [])
        .filter((row) => KEYS.has(row.key) && typeof row.value === "string")
        .map((row) => [row.key, row.value])));
    },
    async apply(changes) {
      const result = await db.rpc(RPC, { p_changes: changes });
      if (!result.error) {
        const parsed = z.discriminatedUnion("status", [
          z.strictObject({ status: z.literal("applied") }),
          z.strictObject({ status: z.literal("conflict"), conflicts: z.array(z.string()).min(1).max(changes.length) }),
        ]).safeParse(result.data);
        if (!parsed.success) return { kind: "unavailable", reason: "storage" };
        if (parsed.data.status === "applied") return { kind: "applied" };
        // Never expose unexpected database values or error details to the browser.
        const requested = new Set(changes.map((change) => change.key));
        const conflicts = parsed.data.conflicts.filter((key) => requested.has(key));
        return conflicts.length ? { kind: "conflict", conflicts } : { kind: "unavailable", reason: "storage" };
      }
      // PGRST202 is a schema-cache miss. Do not retry on an ambiguous transport or database error.
      if (result.error.code !== "PGRST202") return { kind: "unavailable", reason: "storage" };
      if (changes.length !== 1) return { kind: "unavailable", reason: "bulk" };
      return applySingleSetting(db, changes[0]);
    },
  };
}

async function applySingleSetting(db: Pick<SupabaseClient, "from">, change: WebsiteSettingChange): Promise<PublishOutcome> {
  const { key, before, value } = change;
  const table = db.from("site_settings");
  const now = new Date().toISOString();
  if (before === null && value !== null) {
    // An insert is a compare-and-swap against absence because key is the primary key.
    const reply = await table.insert({ key, value, updated_at: now }).select("key").maybeSingle();
    if (reply.error?.code === "23505") return { kind: "conflict", conflicts: [key] };
    if (!reply.error && reply.data?.key === key) return { kind: "applied" };
    return { kind: "unavailable", reason: "storage" };
  }
  if (before === null) return { kind: "unavailable", reason: "storage" };
  // The known old value is part of the write predicate, not a prior non-locking SELECT.
  // Keep this optional URL-based fallback bounded; the RPC handles large or multi-field edits.
  if (Buffer.byteLength(encodeURIComponent(before)) > 3000) return { kind: "unavailable", reason: "bulk" };
  const mutation = value === null ? table.delete() : table.update({ value, updated_at: now });
  const reply = await mutation.eq("key", key).eq("value", before).select("key").maybeSingle();
  if (reply.error) return { kind: "unavailable", reason: "storage" };
  return reply.data?.key === key ? { kind: "applied" } : { kind: "conflict", conflicts: [key] };
}

export function registerAdminPublish(
  app: Express,
  deps: {
    authorized?: (req: Request) => Promise<boolean>;
    store?: () => WebsitePublishStore | null;
  } = {},
) {
  const authorized = deps.authorized ?? isWebsiteAdmin;
  const store = deps.store ?? (() => {
    const db = getServiceSupabase();
    return db ? createSettingsPublishStore(db) : null;
  });
  const safe = (handle: (req: Request, res: Response, backend: WebsitePublishStore) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      res.set("Cache-Control", "no-store");
      try {
        if (!await authorized(req)) return res.status(403).json({ error: "Website administrator access is required." });
        const backend = store();
        if (!backend) return res.status(503).json({ error: "Website settings storage is unavailable." });
        return await handle(req, res, backend);
      } catch {
        return res.status(503).json({ error: "Could not confirm the website settings operation. Refresh published settings before retrying." });
      }
    };

  app.get(PATH, safe(async (_req, res, backend) => {
    const settings = await backend.read();
    return settings === null
      ? res.status(503).json({ error: "Could not load published website settings." })
      : res.json({ settings });
  }));

  app.post(PATH, safe(async (req, res, backend) => {
    if (!req.is("application/json")) return res.status(415).json({ error: "Send the reviewed settings diff as JSON." });
    const changes = parseSettingDiff(req.body);
    if (!changes) return res.status(400).json({ error: "The settings diff is invalid, empty, or too large." });
    const result = await backend.apply(changes);
    if (result.kind === "conflict") {
      return res.status(409).json({ error: "Published website settings changed after this draft was reviewed.", conflicts: result.conflicts });
    }
    if (result.kind === "unavailable") {
      return res.status(503).json({ error: result.reason === "bulk"
        ? "Atomic publishing for this diff is not installed on the database. Nothing was published."
        : "Could not confirm the website settings operation. Refresh published settings before retrying." });
    }
    return res.json({ ok: true, changes });
  }));
}
