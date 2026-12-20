import assert from "node:assert/strict";
import test from "node:test";
import { billingChecks, projectInvoices } from "../src/invoicing/billing";
import type { InvoiceRow } from "../src/invoicing/api";
import { daysInvoiceOverdue, financeBadges, isOpenTaxInvoice, isRecordedAllocation } from "../src/invoicing/financeStatus";

const asOf = "2026-12-20";
const make = (id: string, extra: Partial<InvoiceRow> = {}) => ({
  id, number: "INV-" + id, project_id: "production", client_id: "real",
  kind: "tax_invoice", status: "partly_paid", total: 200, amount_paid: 100,
  amount_payable: 100, due_date: "2026-12-19", currency: "INR", doc: {},
  ...extra,
} as InvoiceRow);

test("part payments remain overdue until the open balance is paid; due today is not overdue", () => {
  assert.equal(daysInvoiceOverdue(make("part"), asOf), 1);
  assert.equal(daysInvoiceOverdue(make("today", { due_date: asOf }), asOf), 0);
  for (const r of [
    make("small", { amount_payable: 0.5 }),
    make("paid", { status: "paid" }),
    make("cancelled", { status: "cancelled" }),
    make("proforma", { kind: "proforma" }),
    make("draft", { status: "draft" }),
  ]) {
    assert.equal(isOpenTaxInvoice(r), false);
    assert.equal(daysInvoiceOverdue(r, asOf), 0);
  }
});
test("the to-confirm badge counts payment allocations, not distinct invoices, excluding demo clients", () => {
  const rows = [make("a"), make("b", { client_id: "demo" }), make("paid", { status: "paid", amount_payable: 0 })];
  const badges = financeBadges(rows, { a: { recorded: 30, recordedCount: 2 }, b: { recorded: 10, recordedCount: 4 }, paid: { recorded: 50, recordedCount: 1 } }, new Set(["demo"]), asOf);
  assert.equal(badges.open.length, 1);
  assert.equal(badges.overdue.length, 1);
  assert.equal(badges.toConfirm, 3);
  assert.ok(isRecordedAllocation("legacy_migrated"));
  assert.ok(!isRecordedAllocation("manual"));
});
test("billing checks retain linked live tax invoices and exclude inactive, demo and proforma rows", () => {
  const rows = [make("a", { project_id: null, amount_paid: 0 }), make("x", { kind: "proforma" })];
  assert.deepEqual(projectInvoices("production", rows, { a: ["production"] }).map(r => r.id), ["a"]);
  const checks = billingChecks([
    { id: "production", status: "active", fee_amount: 500, client_id: "real" },
    { id: "closed", status: "paid", fee_amount: 0 },
    { id: "lead", status: "lead", fee_amount: 200 },
    { id: "test", status: "active", fee_amount: 200, client_id: "demo" },
  ], rows, { a: ["production"] }, [], new Set(["demo"]));
  assert.deepEqual(checks.map(x => [x.p.id, x.b.step]), [["production", "advance_due"]]);
});
