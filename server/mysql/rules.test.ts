import assert from "node:assert/strict";
import { test } from "node:test";
import { granted, rowRule, type Who } from "./rules.js";
import { parseSelect } from "./rest.js";

const nobody: Who = { role: "authenticated", uid: "u", email: "z@x.test", isOwner: false, memberId: null, siteAdmin: false, contactId: null, contactRole: "viewer", clientIds: [] };
const visitor: Who = { ...nobody, role: "anon", uid: null, email: null };
const owner: Who = { ...nobody, isOwner: true };
const secret = ["studio_invoices", "studio_payments", "studio_scripts", "studio_prompts", "studio_clients", "studio_projects", "studio_settings", "studio_members", "studio_mcp_connections", "chat_messages", "a_table_nobody_thought_of"];

test("strangers and visitors get no studio rows", () => {
  for (const t of secret) for (const a of ["select", "insert", "update", "delete"] as const) for (const w of [nobody, visitor]) assert.equal(rowRule(w, t, a, "t").sql, "0", `${a} ${t}`);
});
test("the owner reads and writes the studio, but never the server's own tables", () => {
  assert.equal(rowRule(owner, "studio_invoices", "update", "t").sql, "1");
  assert.equal(granted(owner, "studio_mcp_connections", "select", false), false);
});
test("the website can be read by all and changed only by its admins", () => {
  assert.equal(rowRule(visitor, "site_settings", "select", "t").sql, "1");
  assert.equal(rowRule(nobody, "site_settings", "update", "t").sql, "0");
  assert.equal(rowRule(owner, "site_settings", "update", "t").sql, "1");
});
test("portal views are read only", () => {
  assert.equal(granted(nobody, "portal_projects", "select", true), true);
  for (const a of ["insert", "update", "delete"] as const) assert.equal(granted(nobody, "portal_projects", a, true), false);
});
test("nested selects are understood", () => {
  const [a, b] = parseSelect("id, receipt:studio_money_receipts!inner(id,meta->>x)") as any[];
  assert.equal(a.path.column, "id");
  assert.deepEqual([b.alias, b.table, b.inner, b.fields.length, b.fields[1].path.keys[0].text], ["receipt", "studio_money_receipts", true, 2, true]);
});
