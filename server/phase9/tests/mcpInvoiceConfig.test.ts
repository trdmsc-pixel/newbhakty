import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callMcpInvoiceConfig, invoiceServiceRevision, invoiceSettingsProjection, MCP_INVOICE_CONFIG_TOOLS } from "../mcpInvoiceConfig.js";

const settings = {
  data: {
    legalName: "Synthetic Studio", invoiceTheme: "classic", defaultGstRate: 18, invoicePrefix: "IN-",
    bankAccountNumber: "000000001234", upiId: "example@bank", signatureUrl: "https://private.invalid/signature", oauth_secret: "synthetic-secret",
  },
  next_number: 41, updated_at: "2026-12-06T12:00:11.123456+00:00",
};
const service = {
  id: "00000000-0000-4000-8000-000000000001", name: "Synthetic edit", description: "One edit",
  sac_code: null, default_rate: 250, currency: "INR", gst_rate: 0, category: null, is_active: true,
};

test("invoice config projection omits banking, UPI, file URLs and unrecognized settings", () => {
  const result = invoiceSettingsProjection(settings);
  assert.deepEqual(result.payment, { bank_configured: true, bank_account_last4: "1234", upi_configured: true });
  assert.equal(result.branding.signature_configured, true);
  assert.equal(result.numbering.next_number, 41);
  assert.deepEqual(result.defaults, { legalName: "Synthetic Studio", invoiceTheme: "classic", defaultGstRate: 18 });
  assert.doesNotMatch(JSON.stringify(result), /000000001234|example@bank|private\.invalid|synthetic-secret/);
});

test("protected settings actions only return the review page, and unsafe direct writes do not touch the DB", async () => {
  const sb = { from() { throw new Error("Unexpected SQL read or write"); } } as unknown as SupabaseClient;
  for (const section of ["bank_and_upi", "numbering", "branding_files", "legacy_import"]) {
    const result = await callMcpInvoiceConfig(sb, "studio_open_protected_invoice_settings", { section });
    assert.equal((result as any).owner_action_required, true);
    assert.equal((result as any).updated, false);
    assert.equal((result as any).url, 'https://www.thechantingstudio.in/studio-os/invoices?tab=settings');
  }
  for (const changes of [{ bankAccountNumber: "1" }, { upiId: "synthetic@upi" }, { invoiceNextNumber: 1 }, { invoicePadding: 1 }, { logoUrl: "http://127.0.0.1/a" }, { defaultGstRate: -1 }]) {
    await assert.rejects(callMcpInvoiceConfig(sb, "studio_update_invoice_settings", { expected_updated_at: settings.updated_at, changes }), /invoice configuration/);
  }
});

test("settings patch preserves hidden keys and conditions the write on read timestamp and current sequence", async () => {
  let applied: any;
  const guards: [string, unknown][] = [];
  const read: any = { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: settings }; } };
  const write: any = { select() { return this; }, eq(k: string, v: unknown) { guards.push([k, v]); return this; }, maybeSingle() { return { data: { ...settings, ...applied } }; } };
  const sb = { from(t: string) { assert.equal(t, "studio_invoice_settings"); return { ...read, update(changes: any) { applied = changes; return write; } }; } } as unknown as SupabaseClient;
  const r = await callMcpInvoiceConfig(sb, "studio_update_invoice_settings", { expected_updated_at: settings.updated_at, changes: { paymentTermsDays: 0, defaultGstRate: 0, invoiceTheme: "emerald" } });
  assert.equal((r as any).updated, true);
  assert.deepEqual(guards, [["id", 1], ["updated_at", settings.updated_at], ["next_number", 41]]);
  assert.equal(applied.next_number, undefined);
  assert.equal(applied.data.bankAccountNumber, settings.data.bankAccountNumber);
  assert.equal(applied.data.defaultGstRate, 0);
  assert.doesNotMatch(JSON.stringify(r), /000000001234|example@bank|synthetic-secret/);
  await assert.rejects(callMcpInvoiceConfig(sb, "studio_update_invoice_settings", { expected_updated_at: "2026-12-05T12:00:11Z", changes: { invoiceTheme: "cobalt" } }), /changed/);
});

test("service archival is reversible and compare-and-set verifies every writable field at update time", async () => {
  let patch: any;
  const guards: unknown[][] = [];
  const read: any = { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: service }; } };
  const write: any = { select() { return this; }, eq(k: string, v: unknown) { guards.push(["eq", k, v]); return this; }, is(k: string, v: unknown) { guards.push(["is", k, v]); return this; }, maybeSingle() { return { data: { ...service, ...patch } }; } };
  const sb = { from(t: string) { assert.equal(t, "studio_services"); return { ...read, update(changes: any) { patch = changes; return write; } }; } } as unknown as SupabaseClient;
  const revision = invoiceServiceRevision(service);
  const archived = await callMcpInvoiceConfig(sb, "studio_set_service_active", { id: service.id, expected_revision: revision, is_active: false });
  assert.deepEqual(patch, { is_active: false });
  assert.equal((archived as any).service.is_active, false);
  assert.notEqual((archived as any).service.revision, revision);
  assert.equal(guards.length, 9);
  assert.ok(guards.some((g) => g[0] === "is" && g[1] === "category"));
  assert.ok(guards.some((g) => g[0] === "eq" && g[1] === "gst_rate" && g[2] === 0));
  await assert.rejects(callMcpInvoiceConfig(sb, "studio_update_service", { id: service.id, expected_revision: "0".repeat(64), changes: { name: "Changed" } }), /changed/);
  assert.equal(MCP_INVOICE_CONFIG_TOOLS.length, 7);
});

test("repeated service create keys skip mutations and don't leak the existing row", async () => {
  let duplicate = false;
  const sb = { from(t: string) {
    assert.equal(t, "studio_services");
    return { upsert(payload: Record<string, unknown>, conflict: Record<string, unknown>) {
      assert.equal(payload.id, service.id);
      assert.equal(payload.name, service.name);
      assert.deepEqual(conflict, { onConflict: "id", ignoreDuplicates: true });
      return { select() { return this; }, maybeSingle() { if (duplicate) return { data: null }; duplicate = true; return { data: service }; } };
    } };
  } } as unknown as SupabaseClient;
  const args = { request_id: service.id, name: service.name };
  assert.equal((await callMcpInvoiceConfig(sb, "studio_create_service", args) as any).created, true);
  assert.deepEqual(await callMcpInvoiceConfig(sb, "studio_create_service", args), { created: false, id: service.id, reason: "This request ID was already used." });
});
