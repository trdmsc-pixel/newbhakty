/** Invoice attention policy, aligned with studio_money_summary's live tax-invoice balance. */
export const OPEN_INVOICE_STATUSES = ["issued", "partly_paid"] as const;
export const LEGACY_RECORDED_METHOD = "legacy_migrated";
export const MIN_OPEN_BALANCE = 0.5;
export type InvoiceAttentionRow = { status: string; kind: string; amount_payable: number | string; due_date?: string | null };
export const invoiceDay = (now: Date = new Date()) => now.toISOString().slice(0, 10);
export const isOpenTaxInvoice = (r: InvoiceAttentionRow) =>
  r.kind === "tax_invoice" && OPEN_INVOICE_STATUSES.some((status) => status === r.status) && Number(r.amount_payable) > MIN_OPEN_BALANCE;
export const daysInvoiceOverdue = (r: InvoiceAttentionRow, asOf = invoiceDay()) =>
  isOpenTaxInvoice(r) && r.due_date && r.due_date < asOf
    ? Math.max(0, Math.round((Date.parse(asOf) - Date.parse(r.due_date)) / 864e5)) || 0 : 0;
export const isRecordedAllocation = (method: string) => method === LEGACY_RECORDED_METHOD;
export function financeBadges<T extends InvoiceAttentionRow & { id: string; client_id?: string | null }>(
  invoices: readonly T[],
  allocations: Readonly<Record<string, { recorded: number; recordedCount?: number }>>,
  demoClients: ReadonlySet<string> = new Set(),
  asOf = invoiceDay(),
) {
  const live = invoices.filter((i) => !i.client_id || !demoClients.has(i.client_id));
  const open = live.filter(isOpenTaxInvoice);
  const overdue = open.filter((r) => daysInvoiceOverdue(r, asOf) > 0);
  const toConfirm = live.reduce((sum, r) => sum + (allocations[r.id]?.recordedCount ?? (allocations[r.id]?.recorded > 0 ? 1 : 0)), 0);
  return { open, overdue, toConfirm };
}
