import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callMcpMoneyView, MCP_MONEY_VIEW_TOOLS } from "../mcpMoneyViews.js";

function fake(data: unknown = null, error: unknown = null) {
  const calls: unknown[][] = [];
  const result = { data, error };
  const query = {
    then: (f: (r: typeof result) => unknown) => Promise.resolve(f(result)),
  };
  for (const method of ["select", "order", "gte", "lte", "eq", "is", "range", "limit", "insert", "update", "single", "maybeSingle"]) {
    Object.assign(query, { [method]: (...args: unknown[]) => { calls.push([method, ...args]); return query; } });
  }
  const sb = {
    from: (table: string) => { calls.push(["from", table]); return query; },
    rpc: (fn: string, opts: unknown) => { calls.push(["rpc", fn, opts]); return Promise.resolve(result); },
  } as unknown as SupabaseClient;
  return { sb, calls };
}

test("Money descriptor schemas are flat objects and only preset saving writes", () => {
  assert.equal(MCP_MONEY_VIEW_TOOLS.length, 6);
  for (const t of MCP_MONEY_VIEW_TOOLS) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, t.name !== "studio_money_save_view");
  }
});

test("records filter a bounded, allowlisted query and never select banking secrets or URL tokens", async () => {
  const { sb, calls } = fake([{ id: "a" }, { id: "b" }, { id: "c" }]);
  const result = await callMcpMoneyView(sb, "studio_money_view_records", {
    dataset: "receipts", status: "allocated", from: "2026-11-01", to: "2026-11-30", limit: 2, offset: 4, order: "amount_asc",
  });
  assert.deepEqual(result, { dataset: "receipts", rows: [{ id: "a" }, { id: "b" }], next_offset: 6 });
  assert.equal(calls[0][1], "studio_money_receipts");
  assert.doesNotMatch(String(calls[1][1]), /bank_ref|narration|secret|token/);
  assert.deepEqual(calls.slice(2).filter((c) => c[0] !== "order"), [
    ["is", "archived_at", null], ["gte", "txn_date", "2026-11-01"], ["lte", "txn_date", "2026-11-30"],
    ["eq", "status", "allocated"], ["range", 4, 6],
  ]);
  assert.deepEqual(calls[6], ["order", "amount_inr", { ascending: true, nullsFirst: false }]);
});

test("unknown filters, date inversions, and arbitrary tables reject before touching the database", async () => {
  const { sb, calls } = fake();
  for (const filter of [
    { dataset: "studio_bank_accounts" },
    { dataset: "expenses", status: "paid" },
    { dataset: "receipts", limit: 101 },
    { dataset: "invoices", sort_by: "secret" },
    { dataset: "allocations", from: "2026-12-02", to: "2026-12-01" },
  ]) await assert.rejects(callMcpMoneyView(sb, "studio_money_view_records", filter));
  assert.deepEqual(calls, []);
});

test("recorded balances preserve a missing checkpoint and mask account numbers", async () => {
  const { sb, calls } = fake([{ id: "acct", account_last4: "1234", studio_bank_checkpoints: [] }]);
  const result = await callMcpMoneyView(sb, "studio_money_account_balances", { as_of: "2026-11-30", is_company: false });
  assert.deepEqual(result.rows, [{ id: "acct", account_last4: "1234", checkpoint: null }]);
  assert.ok(calls.some((c) => c[0] === "eq" && c[1] === "is_company" && c[2] === false));
  assert.ok(calls.some((c) => c[0] === "lte" && c[1] === "studio_bank_checkpoints.as_of_date"));
});

test("report uses the official FY snapshot and only returns requested sections", async () => {
  const { sb, calls } = fake({ fy: "2026-27", outstanding: { total_inr: 900, invoices: [{ id: "private" }] }, received: { total_inr: 500 } });
  const r = await callMcpMoneyView(sb, "studio_money_report", { fy_start_year: 2026, sections: ["outstanding"] });
  assert.deepEqual(calls, [["rpc", "studio_money_summary", { p_fy_start: "2026-04-01" }]]);
  assert.deepEqual(r.outstanding, { total_inr: 900 });
  assert.equal(r.received, undefined);
});

test("named view creation uses a normalized name; a stale edit cannot overwrite", async () => {
  const valid = { name: "  Pending Expenses ", definition: { type: "records", filters: { dataset: "expenses", category: "travel" } } };
  const a = fake({ name: "Pending Expenses", revision: 1 });
  const created = await callMcpMoneyView(a.sb, "studio_money_save_view", valid);
  assert.equal(created.created, true);
  assert.equal((a.calls[1][1] as { name_key: string }).name_key, "pending expenses");
  const b = fake(null);
  await assert.rejects(callMcpMoneyView(b.sb, "studio_money_save_view", { ...valid, expected_revision: 2 }), /changed/);
  assert.ok(b.calls.some((c) => c[0] === "eq" && c[1] === "revision" && c[2] === 2));
  const dupe = fake(null, { code: "23505" });
  await assert.rejects(callMcpMoneyView(dupe.sb, "studio_money_save_view", valid), /already exists/);
});

test("saved definitions are revalidated and only run the corresponding existing Money tool", async () => {
  const allowed = fake({
    name: "Year receipts", revision: 2,
    definition: { type: "report", filters: { fy_start_year: 2025, sections: ["received"] } },
    received: { total_inr: 50 },
  });
  const result = await callMcpMoneyView(allowed.sb, "studio_money_run_saved_view", { name: "Year RECEIPTS" });
  assert.equal(result.view, "Year receipts");
  assert.equal(result.revision, 2);
  assert.ok(allowed.calls.some((c) => c[0] === "eq" && c[1] === "name_key" && c[2] === "year receipts"));
  assert.ok(allowed.calls.some((c) => c[0] === "rpc" && c[1] === "studio_money_summary"));
  const bad = fake({ definition: { type: "records", filters: { dataset: "studio_mcp_access_clients" } } });
  await assert.rejects(callMcpMoneyView(bad.sb, "studio_money_run_saved_view", { name: "Malformed" }), /Invalid/);
  assert.equal(bad.calls.filter((c) => c[0] === "from").length, 1);
});
