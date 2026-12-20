import { isRecordedAllocation } from "./financeStatus";
/** Supabase data layer for Studio OS invoicing (owner session; RLS is owner-only). */
import { supabase } from "../lib/supabase";
import type { InvoiceData, SettingsData } from "./types";
import type { PrintedTemplateOverrides } from "./printedTemplates";

export type InvoiceStatus = "draft" | "issued" | "partly_paid" | "paid" | "cancelled";
export type InvoiceKind = "tax_invoice" | "proforma" | "credit_note";

export interface InvoiceRow {
  id: string;
  number: string | null;
  sequence: number | null;
  financial_year: string | null;
  kind: InvoiceKind;
  status: InvoiceStatus;
  client_id: string | null;
  project_id: string | null;
  payment_id: string | null;
  issue_date: string;
  due_date: string | null;
  currency: string;
  fx_rate: number;
  total: number;
  amount_payable: number;
  total_in_base: number;
  amount_paid: number;
  doc: InvoiceData & { meta?: EditorMeta };
  public_token: string | null;
  shared_with_client: boolean;
  sent_at: string | null;
  viewed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  /** "external": raised outside Studio OS, registered in Money so receipts can be matched to it. */
  origin?: "studio_os" | "external";
  /** TDS the client actually deducted; overrides the TDS printed on the invoice. */
  tds_withheld?: number | null;
  created_at: string;
  updated_at: string;
}

/** Editor-only inputs kept beside the printed document. */
export interface EditorMeta {
  gstRate: number;
  tdsPct: number;
  roundOff: boolean;
  taxModeAuto: boolean;
  printedTemplateOverrides?: PrintedTemplateOverrides;
}

export interface ServiceRow {
  id: string;
  name: string;
  description: string | null;
  sac_code: string | null;
  default_rate: number | null;
  currency: string | null;
  gst_rate: number | null;
  category: string | null;
  is_active: boolean;
}

export interface InvoicePaymentRow {
  id: string;
  invoice_id: string;
  amount: number;
  currency: string;
  amount_in_base: number;
  paid_on: string;
  method: string | null;
  reference: string | null;
  note: string | null;
}

const sb = () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
};
const ok = <T>(r: { data: T | null; error: any }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export async function loadSettings(): Promise<{ data: Partial<SettingsData>; next_number: number }> {
  const row = ok(await sb().from("studio_invoice_settings").select("data, next_number").eq("id", 1).maybeSingle()) as any;
  return { data: row?.data || {}, next_number: row?.next_number || 1 };
}

export async function saveSettings(data: Partial<SettingsData>, nextNumber?: number) {
  const patch: any = { data, updated_at: new Date().toISOString() };
  if (nextNumber && nextNumber > 0) patch.next_number = Math.floor(nextNumber);
  ok(await sb().from("studio_invoice_settings").update(patch).eq("id", 1).select("id"));
}

export async function listInvoices(): Promise<InvoiceRow[]> {
  return ok(await sb().from("studio_invoices").select("*").order("created_at", { ascending: false }).limit(1000)) as any;
}

export async function saveInvoice(row: Partial<InvoiceRow>): Promise<InvoiceRow> {
  const payload = { ...row, updated_at: new Date().toISOString() };
  if (row.id) return ok(await sb().from("studio_invoices").update(payload).eq("id", row.id).select("*").single()) as any;
  return ok(await sb().from("studio_invoices").insert(payload).select("*").single()) as any;
}

/** Records a reviewed document under its historical number; never issues or shares it. */
export async function importInvoiceDocument(row: Partial<InvoiceRow> & { sha256?: string }, projectIds: string[]) {
  return ok(await sb().rpc("studio_import_invoice_document", { p: row, p_projects: projectIds })) as InvoiceRow;
}

export async function issueInvoice(id: string): Promise<InvoiceRow> {
  return ok(await sb().rpc("studio_issue_invoice", { p_id: id })) as any;
}

export async function deleteDraft(id: string) {
  // Only drafts can be deleted — issued invoices are cancelled, so the number sequence has no gaps.
  ok(await sb().from("studio_invoices").delete().eq("id", id).is("number", null).select("id"));
}

export async function listPayments(invoiceId: string): Promise<InvoicePaymentRow[]> {
  return ok(await sb().from("studio_invoice_payments").select("*").eq("invoice_id", invoiceId).order("paid_on")) as any;
}

export async function addPayment(p: Omit<InvoicePaymentRow, "id">) {
  ok(await sb().from("studio_invoice_payments").insert(p).select("id"));
}

export async function removePayment(id: string) {
  ok(await sb().from("studio_invoice_payments").delete().eq("id", id).select("id"));
}

// ─────────────────────────────────────────────── payments = Money allocations
// An invoice's paid amount and status are derived in the database from its live allocations
// (bank receipts matched in Money, plus "recorded, not bank-matched" rows). Never write them here.
export type InvoiceAllocation = {
  id: string;
  receipt_id: string | null;
  amount_invoice_ccy: number;
  amount_inr: number;
  method: string;
  matched_at: string;
  note: string | null;
  legacy_payment_id: string | null;
  receipt: { txn_date: string; bank_ref: string | null; payer_label: string | null; fx_currency: string | null } | null;
  payment: { paid_on: string; method: string | null; reference: string | null } | null;
};

export async function getInvoice(id: string): Promise<InvoiceRow> {
  return ok(await sb().from("studio_invoices").select("*").eq("id", id).single()) as any;
}

export async function listInvoiceAllocations(invoiceId: string): Promise<InvoiceAllocation[]> {
  const rows = ok(
    await sb()
      .from("studio_receipt_allocations")
      .select("id, receipt_id, amount_invoice_ccy, amount_inr, method, matched_at, note, legacy_payment_id, receipt:studio_money_receipts(txn_date, bank_ref, payer_label, fx_currency), payment:studio_invoice_payments(paid_on, method, reference)")
      .eq("invoice_id", invoiceId)
      .is("archived_at", null)
      .order("matched_at"),
  ) as any[];
  return (rows || []).map((r) => ({ ...r, amount_invoice_ccy: Number(r.amount_invoice_ccy), amount_inr: Number(r.amount_inr) }));
}

/** Per invoice: how much is matched to bank receipts vs only recorded on the invoice. */
export async function listAllocationSummary(): Promise<Record<string, { bank: number; recorded: number; recordedCount: number }>> {
  const rows = ok(await sb().from("studio_receipt_allocations").select("invoice_id, method, amount_invoice_ccy").is("archived_at", null)) as any[];
  const out: Record<string, { bank: number; recorded: number; recordedCount: number }> = {};
  for (const r of rows || []) {
    const o = (out[r.invoice_id] ||= { bank: 0, recorded: 0, recordedCount: 0 });
    if (isRecordedAllocation(r.method)) { o.recorded += Number(r.amount_invoice_ccy); o.recordedCount++; }
    else o.bank += Number(r.amount_invoice_ccy);
  }
  return out;
}

async function moneyCall(fn: string, args: Record<string, unknown>) {
  const { data, error } = await sb().rpc(fn, args);
  if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, ""));
  return data;
}

/** Records money received against an invoice. It counts at once but shows as "recorded, not
 *  bank-matched" until it is matched to a bank receipt in Money → Reconcile. Returns the fresh invoice. */
export async function recordInvoicePayment(inv: InvoiceRow, p: { amount: number; paid_on: string; method?: string; reference?: string; note?: string | null }): Promise<InvoiceRow> {
  if (!(p.amount > 0)) throw new Error("Enter an amount above zero.");
  await addPayment({
    invoice_id: inv.id,
    amount: Math.round(p.amount * 100) / 100,
    currency: inv.currency,
    amount_in_base: Math.round(p.amount * (Number(inv.fx_rate) || 1) * 100) / 100,
    paid_on: p.paid_on,
    method: p.method || "bank",
    reference: p.reference || "",
    note: p.note ?? null,
  } as any);
  return getInvoice(inv.id);
}

/** Undoes one payment on an invoice (kept on record with the reason, never deleted). */
export async function removeInvoiceAllocation(allocationId: string, reason: string) {
  await moneyCall("studio_money_unallocate", { p_allocation: allocationId, p_reason: reason, p_actor: "manual" });
}

/** Takes every payment off an invoice (bank matches and recorded ones), with a reason. */
export async function clearInvoicePayments(invoiceId: string, reason: string): Promise<InvoiceRow> {
  // Undoing a bank match can bring back the recorded payment it had confirmed, so repeat.
  for (let pass = 0; pass < 4; pass++) {
    const list = await listInvoiceAllocations(invoiceId);
    if (!list.length) break;
    for (const a of list) await removeInvoiceAllocation(a.id, reason);
  }
  return getInvoice(invoiceId);
}

/** TDS the client deducted (null clears it, falling back to the TDS printed on the invoice). */
export async function setInvoiceTds(invoiceId: string, tds: number | null): Promise<InvoiceRow> {
  await moneyCall("studio_money_set_tds", { p_invoice: invoiceId, p_tds: tds, p_actor: "manual" });
  return getInvoice(invoiceId);
}

export async function listServices(): Promise<ServiceRow[]> {
  return ok(await sb().from("studio_services").select("*").order("name")) as any;
}

export async function saveService(s: Partial<ServiceRow>) {
  if (s.id) ok(await sb().from("studio_services").update(s).eq("id", s.id).select("id"));
  else ok(await sb().from("studio_services").insert(s).select("id"));
}

export async function deleteService(id: string) {
  ok(await sb().from("studio_services").update({ is_active: false }).eq("id", id).select("id"));
}

export const shareUrl = (token: string) => `${window.location.origin}/i/${token}`;

/**
 * Mirrors an issued invoice into Studio OS payments (Money, Overview). The row sits on the
 * invoice's primary project. The client portal only shows it once the invoice is shared.
 */
export async function syncToPayments(inv: InvoiceRow): Promise<string | null> {
  if (!inv.project_id || !inv.number || inv.origin === "external") return inv.payment_id;
  const status = inv.status === "paid" ? "paid" : inv.status === "partly_paid" ? "partly_paid" : "sent";
  const row: any = {
    project_id: inv.project_id,
    invoice_no: inv.number,
    amount: inv.total,
    currency: inv.currency,
    tds_amount: inv.doc?.tdsAmount || 0,
    due_at: inv.due_date,
    sent_at: inv.sent_at || `${inv.issue_date}T00:00:00Z`,
    received_at: inv.status === "paid" ? inv.updated_at || new Date().toISOString() : null,
    received_amount: inv.amount_paid,
    status,
    file_url: inv.public_token ? shareUrl(inv.public_token) : null,
    notes: inv.status === "cancelled" ? `Cancelled: ${inv.cancel_reason || ""}` : `Studio OS invoice ${inv.number}`,
    archived_at: inv.status === "cancelled" ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  if (inv.payment_id) {
    ok(await sb().from("studio_payments").update(row).eq("id", inv.payment_id).select("id"));
    return inv.payment_id;
  }
  const created = ok(await sb().from("studio_payments").insert(row).select("id").single()) as any;
  await sb().from("studio_invoices").update({ payment_id: created.id }).eq("id", inv.id);
  return created.id;
}

// ─────────────────────────────────────────────── project links (an invoice can cover several projects)
export async function listLinks(): Promise<Record<string, string[]>> {
  const rows = ok(await sb().from("studio_invoice_projects").select("invoice_id, project_id").order("created_at")) as any[];
  const map: Record<string, string[]> = {};
  (rows || []).forEach((r) => (map[r.invoice_id] = [...(map[r.invoice_id] || []), r.project_id]));
  return map;
}

/** Sets an invoice's projects (first = primary, which carries it in Money) and refreshes Money. */
export async function setInvoiceProjects(inv: InvoiceRow, projectIds: string[]): Promise<InvoiceRow> {
  const ids = [...new Set(projectIds.filter(Boolean))];
  ok(await sb().from("studio_invoice_projects").delete().eq("invoice_id", inv.id).select("invoice_id"));
  if (ids.length) ok(await sb().from("studio_invoice_projects").insert(ids.map((project_id) => ({ invoice_id: inv.id, project_id }))).select("invoice_id"));
  let row = inv;
  if ((inv.project_id || null) !== (ids[0] || null)) row = await saveInvoice({ id: inv.id, project_id: ids[0] || null });
  if (!ids.length && row.payment_id) {
    await sb().from("studio_payments").update({ archived_at: new Date().toISOString() }).eq("id", row.payment_id);
    row = await saveInvoice({ id: row.id, payment_id: null });
  } else if (ids.length) await syncToPayments(row).catch(() => {});
  return row;
}

/** Scans every issued invoice into Money (creates / refreshes its payment row). */
export async function syncAllToMoney(): Promise<{ synced: number; unlinked: number }> {
  const rows = await listInvoices();
  let synced = 0, unlinked = 0;
  for (const r of rows) {
    if (!r.number || r.origin === "external") continue;
    if (!r.project_id) {
      unlinked++;
      continue;
    }
    if (r.status === "cancelled" && !r.payment_id) continue;
    await syncToPayments(r).catch(() => {});
    synced++;
  }
  return { synced, unlinked };
}

/** Share with the client: silently (portal only) or with a portal ring + email. */
export async function shareInvoice(id: string, notify: boolean): Promise<{ rung: number; emailed: string[]; warning?: string }> {
  const { data } = await sb().auth.getSession();
  const res = await fetch(`/api/studio-os/invoices/${id}/share`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
    body: JSON.stringify({ notify }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Share failed (${res.status}).`);
  return body;
}

/** Public share page (no sign-in): the invoice for a token. */
export async function loadPublicInvoice(token: string) {
  return ok(await sb().rpc("studio_invoice_public", { p_token: token })) as any;
}

// ─────────────────────────────────────────────── client billing (stored on Studio OS clients)
export type ClientBilling = Partial<Record<"gstin" | "pan" | "billingAddress" | "shippingAddress" | "placeOfSupply" | "country" | "stateCode" | "companyName", string>>;

export async function loadClientBilling(): Promise<Record<string, ClientBilling>> {
  const rows = ok(await sb().from("studio_clients").select("id, billing").not("billing", "is", null)) as any[];
  return Object.fromEntries((rows || []).map((r) => [r.id, r.billing || {}]));
}

export async function saveClientBilling(clientId: string, billing: ClientBilling) {
  ok(await sb().from("studio_clients").update({ billing }).eq("id", clientId).select("id"));
}

// ─────────────────────────────────────────────── import from the old invoice-gen app
const STATUS_MAP: Record<string, InvoiceStatus> = { DRAFT: "draft", GENERATED: "issued", SENT: "issued", OVERDUE: "issued", PARTIAL: "partly_paid", PAID: "paid", CANCELLED: "cancelled" };
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
const norm = (s?: string | null) => (s || "").trim().toLowerCase();

export interface ImportReport {
  clientsMatched: number;
  clientsCreated: number;
  services: number;
  invoices: number;
  skipped: number;
  payments: number;
  nextNumber: number;
}

/**
 * Imports an invoice-gen export. Customers merge into existing Studio OS clients
 * (matched by contact email, then by company / name); unmatched ones become new
 * Studio OS clients. Invoices keep their original numbers and printed content.
 * Safe to run twice: already-imported invoices are skipped.
 */
export async function importInvoiceGen(file: any, onProgress?: (m: string) => void): Promise<ImportReport> {
  if (file?.format !== "invoice-gen-export") throw new Error("This isn't an invoice-gen export file.");
  const db = sb();
  const report: ImportReport = { clientsMatched: 0, clientsCreated: 0, services: 0, invoices: 0, skipped: 0, payments: 0, nextNumber: 0 };

  // Settings: bring over what's filled in there (logo, signature, bank, templates, numbering).
  onProgress?.("Settings…");
  const current = await loadSettings();
  const old = file.settings || {};
  const keep = ["legalName", "tradeName", "gstin", "pan", "cin", "addressLine1", "addressLine2", "city", "state", "stateCode", "country", "postalCode", "phone", "email", "website", "logoUrl", "signatureUrl", "defaultCurrency", "paymentTermsDays", "defaultGstRate", "bankName", "bankAccountName", "bankAccountNumber", "bankIfsc", "bankBranch", "bankSwift", "upiId", "notesTemplate", "termsTemplate", "exportDeclaration", "invoicePrefix", "invoiceSuffix", "invoicePadding", "numberingResetsFY"];
  const merged: any = { ...current.data };
  keep.forEach((k) => {
    if (old[k] !== undefined && old[k] !== null && old[k] !== "") merged[k] = old[k];
  });

  // Clients.
  onProgress?.("Clients…");
  const clients = ok(await db.from("studio_clients").select("id, name, organisation, billing")) as any[];
  const contacts = ok(await db.from("studio_client_contacts").select("client_id, email")) as any[];
  const clientMap: Record<string, string> = {};
  for (const c of file.customers || []) {
    const email = norm(c.email);
    let id = email ? contacts.find((x) => norm(x.email) === email)?.client_id : undefined;
    if (!id) {
      const names = [norm(c.companyName), norm(c.displayName)].filter(Boolean);
      id = clients.find((x) => names.includes(norm(x.organisation)) || names.includes(norm(x.name)))?.id;
    }
    const billing: ClientBilling = { gstin: c.gstin || "", pan: c.pan || "", billingAddress: c.billingAddress || "", shippingAddress: c.shippingAddress || "", placeOfSupply: c.placeOfSupply || "", country: c.country || "India", stateCode: c.stateCode || "", companyName: c.companyName || "" };
    if (id) {
      report.clientsMatched++;
      const existing = clients.find((x) => x.id === id);
      if (!existing?.billing) await db.from("studio_clients").update({ billing }).eq("id", id);
    } else {
      const name = c.companyName || c.displayName || "Client";
      const created = ok(await db.from("studio_clients").insert({ name, organisation: name, notes: "Imported from invoice-gen", billing }).select("id").single()) as any;
      id = created.id;
      await db.from("studio_client_contacts").insert({ client_id: id, name: c.displayName || name, email: c.email || null, phone: c.phone || null });
      clients.push({ id, name, organisation: name, billing });
      if (email) contacts.push({ client_id: id, email });
      report.clientsCreated++;
    }
    clientMap[c.id] = id!;
  }

  // Services.
  onProgress?.("Services…");
  const services = ok(await db.from("studio_services").select("name")) as any[];
  for (const s of file.services || []) {
    if (services.some((x) => norm(x.name) === norm(s.name))) continue;
    await db.from("studio_services").insert({ name: s.name, description: s.description || null, sac_code: s.sacCode || null, default_rate: s.defaultRate ?? null, currency: s.currency || "INR", gst_rate: s.gstRate ?? 18, category: s.category || null, is_active: s.isActive !== false });
    report.services++;
  }

  // Invoices + payments.
  const existing = ok(await db.from("studio_invoices").select("number, source_id")) as any[];
  const have = new Set(existing.map((x) => x.number).filter(Boolean));
  const haveSrc = new Set(existing.map((x) => x.source_id).filter(Boolean));
  let maxSeq = 0;
  const list = file.invoices || [];
  for (let i = 0; i < list.length; i++) {
    const inv = list[i];
    onProgress?.(`Invoices ${i + 1} / ${list.length}…`);
    const status = STATUS_MAP[String(inv.status || "DRAFT").toUpperCase()] || "issued";
    const number = status === "draft" || !inv.number || inv.number === "DRAFT" ? null : inv.number;
    if (number) maxSeq = Math.max(maxSeq, Number(inv.sequence) || 0);
    if ((number && have.has(number)) || haveSrc.has(inv.id)) {
      report.skipped++;
      continue;
    }
    const total = Number(inv.total) || 0;
    const tds = Number(inv.tdsAmount) || 0;
    const paid = Number(inv.amountPaid) || 0;
    const taxable = Math.max(0, (Number(inv.subtotal) || 0) - (Number(inv.discountAmount) || 0));
    const gstRate = taxable ? Math.round((((Number(inv.cgst) || 0) + (Number(inv.sgst) || 0) + (Number(inv.igst) || 0)) / taxable) * 10000) / 100 : 18;
    const doc = { ...inv, meta: { gstRate: gstRate || 18, tdsPct: taxable ? Math.round((tds / taxable) * 10000) / 100 : 0, roundOff: Number(inv.roundOff) !== 0, taxModeAuto: false } };
    const created = ok(
      await db
        .from("studio_invoices")
        .insert({
          number,
          sequence: number ? inv.sequence || null : null,
          financial_year: inv.financialYear || null,
          status,
          client_id: clientMap[inv.customerId] || null,
          issue_date: String(inv.issueDate || "").slice(0, 10) || new Date().toISOString().slice(0, 10),
          due_date: String(inv.dueDate || "").slice(0, 10) || null,
          currency: inv.currency || "INR",
          fx_rate: Number(inv.fxRate) || 1,
          total,
          amount_payable: Math.max(0, total - tds - paid),
          total_in_base: Number(inv.totalInBase) || total * (Number(inv.fxRate) || 1),
          amount_paid: paid,
          doc,
          public_token: number ? token() : null,
          sent_at: inv.sentAt || null,
          cancelled_at: status === "cancelled" ? inv.updatedAt || new Date().toISOString() : null,
          cancel_reason: status === "cancelled" ? "Cancelled in the previous invoicing system" : null,
          source: "invoice-gen",
          source_id: inv.id,
          created_at: inv.createdAt || new Date().toISOString(),
        })
        .select("id")
        .single()
    ) as any;
    report.invoices++;
    for (const p of inv.payments || []) {
      await db.from("studio_invoice_payments").insert({ invoice_id: created.id, amount: Number(p.amount) || 0, currency: p.currency || inv.currency || "INR", amount_in_base: Number(p.amountInBase) || 0, paid_on: String(p.paidOn || "").slice(0, 10) || new Date().toISOString().slice(0, 10), method: p.method || null, reference: p.reference || null, note: p.note || null });
      report.payments++;
    }
  }

  // Continue numbering after the last imported invoice (never go backwards).
  report.nextNumber = Math.max(current.next_number, Number(old.invoiceNextNumber) || 0, maxSeq + 1);
  await saveSettings(merged, report.nextNumber);
  return report;
}

/** Deletes an invoice (any status). Its Money row is archived; links and payments go with it. */
export async function deleteInvoice(inv: Pick<InvoiceRow, "id" | "payment_id">) {
  if (inv.payment_id) await sb().from("studio_payments").update({ archived_at: new Date().toISOString() }).eq("id", inv.payment_id);
  const deleted = ok(await sb().from("studio_invoices").delete().eq("id", inv.id).select("id"));
  if (!deleted?.length) throw new Error("The invoice was not deleted. Refresh before trying again.");
}
