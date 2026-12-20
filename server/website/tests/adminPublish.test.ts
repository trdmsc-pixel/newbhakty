import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  createSettingsPublishStore,
  parseSettingDiff,
  registerAdminPublish,
  type WebsiteSettingChange,
  type WebsitePublishStore,
} from "../adminPublish.js";

const key = "hp_hero_line1";
const nextKey = "hp_hero_line2";
const change: WebsiteSettingChange = { key, before: null, value: "New line" };

test("publish validates declared settings, exact old values, duplicate keys and size", () => {
  assert.deepEqual(parseSettingDiff({ changes: [change] }), [change]);
  assert.deepEqual(parseSettingDiff({ changes: [{ ...change, before: "", value: null }] }), [
    { key, before: "", value: null },
  ]);
  for (const changes of [
    [],
    [change, change],
    [{ ...change, key: "constructor" }],
    [{ ...change, key: "SUPABASE_SERVICE_ROLE_KEY" }],
    [{ ...change, before: undefined }],
    [{ ...change, before: 1 }],
    [{ ...change, value: "unsafe\0byte" }],
    [{ ...change, value: "€".repeat(22_000) }],
    [{ ...change, value: null }],
    [{ ...change, before: change.value }],
    [{ ...change, extra: true }],
  ]) assert.equal(parseSettingDiff({ changes }), null);
  assert.equal(parseSettingDiff({ changes: [change], force: true }), null);
});

test("an unavailable transaction can fall back to one exact write, never a partial bulk write", async () => {
  const calls: unknown[] = [];
  const query = {
    update: (row: unknown) => (calls.push(["update", row]), query),
    eq: (column: string, value: unknown) => (calls.push(["eq", column, value]), query),
    select: (columns: string) => (calls.push(["select", columns]), query),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  let errorCode = "PGRST202";
  const db = {
    from: (name: string) => (calls.push(["from", name]), query),
    rpc: async (name: string, payload: unknown) => {
      calls.push(["rpc", name, payload]);
      return { data: null, error: { code: errorCode } };
    },
  };
  const store = createSettingsPublishStore(db as never);
  assert.deepEqual(await store.apply([change, { ...change, key: nextKey }]), { kind: "unavailable", reason: "bulk" });
  assert.equal(calls.length, 1);
  calls.length = 0;
  const current = `Before, with punctuation and "quotes"`;
  assert.deepEqual(await store.apply([{ ...change, before: current }]), { kind: "conflict", conflicts: [key] });
  assert.deepEqual(calls.slice(3), [["eq", "key", key], ["eq", "value", current], ["select", "key"]]);
  calls.length = 0;
  errorCode = "42501";
  assert.deepEqual(await store.apply([change]), { kind: "unavailable", reason: "storage" });
  assert.equal(calls.length, 1); // no retry on a DB/auth/network error
});

test("real Express route gates reads and writes, returns only conflict keys, then accepts an exact rollback", async () => {
  const values = new Map<string, string>();
  let applied = 0;
  const backend: WebsitePublishStore = {
    async read() { return Object.fromEntries(values); },
    async apply(changes) {
      const conflicts = changes.filter((c) => (values.get(c.key) ?? null) !== c.before).map((c) => c.key);
      if (conflicts.length) return { kind: "conflict", conflicts };
      applied += 1;
      for (const c of changes) {
        if (c.value === null) values.delete(c.key);
        else values.set(c.key, c.value);
      }
      return { kind: "applied" };
    },
  };
  const app = express();
  app.use(express.json());
  registerAdminPublish(app, { authorized: async (req) => req.get("x-test-owner") === "fixture", store: () => backend });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const address = server.address() as { port: number };
    const path = `http://127.0.0.1:${address.port}/api/admin/publish`;
    const headers = { "x-test-owner": "fixture", "content-type": "application/json" };
    const post = (patch: WebsiteSettingChange[]) => fetch(path, {
      method: "POST", headers, body: JSON.stringify({ changes: patch }),
    });
    assert.equal((await fetch(path)).status, 403);
    assert.equal((await fetch(path, { method: "POST" })).status, 403);
    assert.equal(applied, 0);
    assert.equal((await fetch(path, { method: "POST", headers: { "x-test-owner": "fixture" }, body: "{}" })).status, 415);
    const snapshot = await fetch(path, { headers });
    assert.equal(snapshot.headers.get("cache-control"), "no-store");
    assert.deepEqual(await snapshot.json(), { settings: {} });
    const changes = [change, { ...change, key: nextKey, value: "Another line" }];
    const published = await post(changes);
    assert.equal(published.status, 200);
    assert.deepEqual(await published.json(), { ok: true, changes });
    assert.equal(applied, 1);
    const stale = await post([{ ...change, before: "Stale", value: "Do not write" }]);
    assert.equal(stale.status, 409);
    assert.deepEqual((await stale.json()).conflicts, [key]);
    assert.equal(values.get(key), "New line");
    const reverted = await post(changes.map((c) => ({ key: c.key, before: c.value, value: c.before })));
    assert.equal(reverted.status, 200);
    assert.equal(values.size, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
