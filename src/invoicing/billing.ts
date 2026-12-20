/**
 * The studio's billing rule: 50% advance before production starts, 50% balance on
 * final delivery. One place that reads a project's invoices and says where it stands
 * and what's missing — used by the project header, the Invoices audit and Money.
 */
import type { InvoiceRow } from "./api";
import { daysInvoiceOverdue } from "./financeStatus";

export type BillingStep =
  | "no_fee"
  | "advance_to_invoice"
  | "advance_due"
  | "in_production"
  | "balance_to_invoice"
  | "balance_due"
  | "paid";

export interface BillingState {
  step: BillingStep;
  label: string;
  hint: string;
  tone: "ok" | "info" | "warn" | "danger" | "muted";
  fee: number;
  invoiced: number;
  received: number;
  currency: string;
  invoices: InvoiceRow[];
  /** Suggested next action. */
  action?: { label: string; preset: "advance" | "balance" | "full" | "open" };
  overdue: boolean;
}

interface ProjectLike {
  id: string;
  fee_amount?: number | null;
  currency?: string | null;
  status?: string;
  client_id?: string | null;
  closed_at?: string | null;
}

const live = (r: InvoiceRow) => !!r.number && r.kind === "tax_invoice" && r.status !== "cancelled" && r.status !== "draft";

export function projectInvoices(projectId: string, all: InvoiceRow[], links: Record<string, string[]>) {
  return all.filter((r) => live(r) && (r.project_id === projectId || (links[r.id] || []).includes(projectId)));
}

/** Delivered = the project is delivered/paid/closed, or its Final delivery stage is approved. */
export function isDelivered(p: ProjectLike, gates: { project_id: string; code: string; status: string }[] = []) {
  if (p.closed_at || p.status === "delivered" || p.status === "paid") return true;
  return gates.some((g) => g.project_id === p.id && g.code === "G8" && g.status === "approved");
}

export function billingState(p: ProjectLike, invs: InvoiceRow[], delivered: boolean): BillingState {
  const currency = p.currency || invs[0]?.currency || "INR";
  const fee = Number(p.fee_amount || 0);
  // An invoice shared by several projects counts once per project — fine for a status read.
  const invoiced = invs.reduce((s, r) => s + Number(r.total || 0) - Number((r.doc as any)?.tdsAmount || 0), 0);
  const received = invs.reduce((s, r) => s + Number(r.amount_paid || 0), 0);
  const overdue = invs.some((r) => daysInvoiceOverdue(r) > 0);
  const base = { fee, invoiced, received, currency, invoices: invs, overdue };
  const target = fee > 0 ? fee : invoiced;
  const half = target / 2;
  const tol = Math.max(1, target * 0.01);

  if (fee <= 0 && invs.length === 0)
    return { ...base, step: "no_fee", label: "No fee set", hint: "Add the fee to plan the 50% advance and 50% balance.", tone: "muted" };
  if (target > 0 && received >= target - tol)
    return { ...base, step: "paid", label: "Paid in full", hint: "Advance and balance received.", tone: "ok" };
  if (invs.length === 0)
    return {
      ...base,
      step: "advance_to_invoice",
      label: "Advance not invoiced",
      hint: delivered ? "Delivered with nothing invoiced — invoice the full fee." : "Invoice the 50% advance before production starts.",
      tone: delivered ? "danger" : "warn",
      action: delivered ? { label: "Invoice full fee", preset: "full" } : { label: "Invoice 50% advance", preset: "advance" },
    };
  if (received < half - tol)
    return {
      ...base,
      step: "advance_due",
      label: received > 0 ? "Advance part-paid" : "Advance due",
      hint: `Waiting on the 50% advance${overdue ? " — overdue" : ""}.`,
      tone: overdue ? "danger" : "warn",
      action: { label: "Open invoice", preset: "open" },
    };
  if (!delivered)
    return { ...base, step: "in_production", label: "Advance received", hint: "Balance 50% is invoiced on final delivery.", tone: "info" };
  if (invoiced < target - tol)
    return {
      ...base,
      step: "balance_to_invoice",
      label: "Balance to invoice",
      hint: "Final delivery is done — invoice the remaining 50%.",
      tone: "warn",
      action: { label: "Invoice 50% balance", preset: "balance" },
    };
  return {
    ...base,
    step: "balance_due",
    label: "Balance due",
    hint: `Waiting on the 50% balance${overdue ? " — overdue" : ""}.`,
    tone: overdue ? "danger" : "warn",
    action: { label: "Open invoice", preset: "open" },
  };
}

export const BILLING_TONE: Record<BillingState["tone"], { bg: string; text: string }> = {
  ok: { bg: "var(--sos-ok-bg)", text: "var(--sos-ok-text)" },
  info: { bg: "var(--sos-violet-soft)", text: "var(--sos-primary)" },
  warn: { bg: "var(--sos-warn-bg)", text: "var(--sos-warn-text)" },
  danger: { bg: "var(--sos-danger-bg)", text: "var(--sos-danger-text)" },
  muted: { bg: "var(--sos-surface-2)", text: "var(--sos-text-3)" },
};

const BILLING_ATTENTION = new Set<BillingStep>(["advance_to_invoice", "advance_due", "balance_to_invoice", "balance_due"]);
export function billingChecks<T extends ProjectLike>(projects: readonly T[], invoices: InvoiceRow[], links: Record<string, string[]>, gates: Parameters<typeof isDelivered>[1], demoClients: ReadonlySet<string> = new Set()) {
  const realInvoices = invoices.filter((row) => !row.client_id || !demoClients.has(row.client_id));
  return projects.flatMap((p) => {
    if (["lead", "lost", "parked"].includes(p.status || "") || (p.client_id && demoClients.has(p.client_id))) return [];
    const linked = projectInvoices(p.id, realInvoices, links);
    if (!(Number(p.fee_amount) > 0) && !linked.length) return [];
    const b = billingState(p, linked, isDelivered(p, gates));
    return BILLING_ATTENTION.has(b.step) ? [{ p, b }] : [];
  }).sort((a, b) => Number(b.b.tone === "danger") - Number(a.b.tone === "danger"));
}
