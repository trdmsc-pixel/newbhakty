/**
 * Money data layer (owner only; RLS enforces it too).
 * The bank is the source of truth: one receipt = one bank credit. Receipts ↔ invoices are joined by
 * allocations. Every write goes through the owner-checked SQL functions (studio_money_*), which keep
 * invoices, the studio_payments mirror and the audit log in step.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { privateMoney } from "../../privacy";

export type ReceiptStatus = "unallocated" | "partly_allocated" | "allocated" | "no_invoice_expected" | "ignored";
export type ReceiptCategory = "client_receipt" | "store_sales" | "director_funds" | "refund" | "interest" | "other";

export type Receipt = {
  id: string;
  account_id: string;
  txn_date: string;
  value_date: string | null;
  narration: string;
  bank_ref: string | null;
  amount_inr: number;
  fx_currency: string | null;
  fx_amount: number | null;
  fx_rate: number | null;
  fx_charges_inr: number | null;
  payer_label: string | null;
  client_id: string | null;
  suggested_client_id: string | null;
  project_id: string | null;
  category: ReceiptCategory;
  status: ReceiptStatus;
  allocated_inr: number;
  source: string;
  last_actor: string;
  notes: string | null;
  created_at: string;
};

export type Allocation = {
  id: string;
  receipt_id: string | null;
  invoice_id: string;
  amount_inr: number;
  amount_invoice_ccy: number;
  method: "auto_exact" | "suggested_accepted" | "manual" | "legacy_migrated";
  confidence: number | null;
  note: string | null;
  matched_by: string;
  matched_at: string;
};

export type MoneyInvoice = {
  id: string;
  number: string | null;
  status: string;
  kind: string;
  origin: "studio_os" | "external";
  client_id: string | null;
  project_id: string | null;
  issue_date: string | null;
  due_date: string | null;
  currency: string;
  fx_rate: number | null;
  total: number;
  amount_paid: number;
  amount_payable: number;
  tds_withheld: number | null;
  doc: any;
};

export type MoneyClient = { id: string; name: string; organisation: string | null; currency: string | null; is_demo: boolean; is_confidential: boolean };
export type PayerAlias = { id: string; client_id: string; pattern: string; is_ambiguous: boolean };
export type BankAccount = { id: string; name: string; bank: string; account_last4: string };
export type Checkpoint = { id: string; account_id: string; as_of_date: string; closing_balance: number; last_txn_date: string | null };

export type Suggestion = {
  kind: "single" | "pair" | "triple";
  invoices: { invoice_id: string; number: string; amount_invoice_ccy: number; currency: string }[];
  score: number;
  reason: string;
  confirms_legacy: boolean;
  tds_shortfall: number | null;
  exact: boolean;
};

const num = (v: any) => (v === null || v === undefined || v === "" ? 0 : Number(v));

/** ₹ with Indian digit grouping (₹22,49,635.69). Paise only when there are any. */
export function inrRaw(n: number, opts: { paise?: boolean } = {}) {
  const v = Number(n) || 0;
  const hasPaise = Math.abs(v - Math.round(v)) > 0.004;
  const d = opts.paise === false ? 0 : hasPaise || opts.paise ? 2 : 0;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
}
export const inr = (n: number, opts: { paise?: boolean } = {}) => privateMoney(inrRaw(n, opts));

export function ccyRaw(n: number, currency: string) {
  if (!currency || currency === "INR") return inrRaw(n);
  const v = Number(n) || 0;
  const d = Math.abs(v - Math.round(v)) > 0.004 ? 2 : 0;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
  } catch {
    return `${currency} ${v.toLocaleString("en-US")}`;
  }
}
export const ccy = (n: number, currency: string) => privateMoney(ccyRaw(n, currency));

/** Compact ₹ for chart axes: ₹1.2L, ₹3.4Cr. */
export function inrShort(n: number) {
  const v = Math.abs(n);
  if (v >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (v >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `₹${(n / 1e3).toFixed(0)}k`;
  return `₹${Math.round(n)}`;
}

export function fyRange(startYear: number) {
  return { label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`, start: `${startYear}-04-01`, end: `${startYear + 1}-03-31`, startYear };
}
export function currentFyStart(d = new Date()) {
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
}

export const fmtDate = (s: string | null | undefined) => {
  if (!s) return "—";
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 864e5);
export const todayStr = () => new Date().toISOString().slice(0, 10);

export const STATUS_LABEL: Record<ReceiptStatus, string> = {
  unallocated: "To match",
  partly_allocated: "Part matched",
  allocated: "Matched",
  no_invoice_expected: "No invoice",
  ignored: "Ignored",
};
export const STATUS_CHIP: Record<ReceiptStatus, { bg: string; text: string }> = {
  unallocated: { bg: "#FFF1E6", text: "#9A3412" },
  partly_allocated: { bg: "var(--sos-violet-soft)", text: "var(--sos-primary)" },
  allocated: { bg: "#E7F7EE", text: "#17663F" },
  no_invoice_expected: { bg: "#F1F2F4", text: "#4B5260" },
  ignored: { bg: "#F1F2F4", text: "#6B7280" },
};
export const CATEGORY_LABEL: Record<ReceiptCategory, string> = {
  client_receipt: "Client payment",
  store_sales: "Store sales",
  director_funds: "Director funds",
  refund: "Refund",
  interest: "Interest",
  other: "Other",
};
export const METHOD_LABEL: Record<Allocation["method"], string> = {
  auto_exact: "Auto-matched",
  suggested_accepted: "Suggestion accepted",
  manual: "Matched by hand",
  legacy_migrated: "Recorded, not bank-matched",
};

export const invoiceDue = (i: MoneyInvoice) => Math.max(0, num(i.total) - (i.tds_withheld !== null && i.tds_withheld !== undefined ? num(i.tds_withheld) : num(i.doc?.tdsAmount)));
export const invoiceRate = (i: MoneyInvoice) => (i.currency === "INR" ? 1 : num(i.fx_rate) || 1);
export const invoiceLabel = (i: MoneyInvoice) => i.number || "Draft";

export type MoneyData = {
  receipts: Receipt[];
  allocations: Allocation[];
  invoices: MoneyInvoice[];
  clients: MoneyClient[];
  aliases: PayerAlias[];
  accounts: BankAccount[];
  checkpoints: Checkpoint[];
};

const EMPTY: MoneyData = { receipts: [], allocations: [], invoices: [], clients: [], aliases: [], accounts: [], checkpoints: [] };

export function useMoneyData() {
  const [data, setData] = useState<MoneyData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!supabase) return;
    const [r, a, i, c, al, ac, cp] = await Promise.all([
      supabase.from("studio_money_receipts").select("*").is("archived_at", null).order("txn_date", { ascending: false }).limit(5000),
      supabase.from("studio_receipt_allocations").select("id, receipt_id, invoice_id, amount_inr, amount_invoice_ccy, method, confidence, note, matched_by, matched_at").is("archived_at", null),
      supabase
        .from("studio_invoices")
        .select("id, number, status, kind, origin, client_id, project_id, issue_date, due_date, currency, fx_rate, total, amount_paid, amount_payable, tds_withheld, doc")
        .neq("status", "draft")
        .order("issue_date", { ascending: false }),
      supabase.from("studio_clients").select("id, name, organisation, currency, is_demo, is_confidential").is("archived_at", null).order("name"),
      supabase.from("studio_client_payer_aliases").select("id, client_id, pattern, is_ambiguous").is("archived_at", null),
      supabase.from("studio_bank_accounts").select("id, name, bank, account_last4").is("archived_at", null),
      supabase.from("studio_bank_checkpoints").select("id, account_id, as_of_date, closing_balance, last_txn_date").is("archived_at", null).order("as_of_date", { ascending: false }),
    ]);
    const err = [r, a, i, c, al, ac, cp].find((x) => x.error)?.error;
    if (err) setError(err.message);
    setData({
      receipts: ((r.data || []) as any[]).map((x) => ({ ...x, amount_inr: num(x.amount_inr), allocated_inr: num(x.allocated_inr), fx_amount: x.fx_amount === null ? null : num(x.fx_amount), fx_rate: x.fx_rate === null ? null : num(x.fx_rate) })),
      allocations: ((a.data || []) as any[]).map((x) => ({ ...x, amount_inr: num(x.amount_inr), amount_invoice_ccy: num(x.amount_invoice_ccy) })),
      invoices: ((i.data || []) as any[]).map((x) => ({ ...x, total: num(x.total), amount_paid: num(x.amount_paid), amount_payable: num(x.amount_payable), fx_rate: x.fx_rate === null ? null : num(x.fx_rate), tds_withheld: x.tds_withheld === null ? null : num(x.tds_withheld) })),
      clients: ((c.data || []) as any[]).map((x) => ({ ...x, is_demo: !!x.is_demo, is_confidential: !!x.is_confidential })),
      aliases: (al.data || []) as any[],
      accounts: (ac.data || []) as any[],
      checkpoints: ((cp.data || []) as any[]).map((x) => ({ ...x, closing_balance: num(x.closing_balance) })),
    });
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, loading, error, reload: load };
}

export async function moneyRpc<T = any>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("Not connected");
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, ""));
  return data as T;
}

export const suggestMatches = (receiptId: string, limit = 6) => moneyRpc<Suggestion[]>("studio_suggest_matches", { p_receipt: receiptId, p_limit: limit });
export const suggestReceipts = (invoiceId: string, limit = 6) => moneyRpc<any[]>("studio_suggest_receipts", { p_invoice: invoiceId, p_limit: limit });

export function allocate(args: { receiptId: string; invoiceId: string; amountInvoiceCcy?: number | null; amountInr?: number | null; method?: Allocation["method"]; confidence?: number | null; tds?: number | null; note?: string | null; allowOver?: boolean }) {
  return moneyRpc("studio_money_allocate", {
    p_receipt: args.receiptId,
    p_invoice: args.invoiceId,
    p_amount_invoice_ccy: args.amountInvoiceCcy ?? null,
    p_amount_inr: args.amountInr ?? null,
    p_method: args.method || "manual",
    p_confidence: args.confidence ?? null,
    p_actor: "manual",
    p_tds_invoice_ccy: args.tds ?? null,
    p_allow_over: !!args.allowOver,
    p_note: args.note ?? null,
  });
}
export const unallocate = (allocationId: string, reason: string) => moneyRpc("studio_money_unallocate", { p_allocation: allocationId, p_reason: reason, p_actor: "manual" });
export const updateReceipt = (id: string, patch: Record<string, unknown>) => moneyRpc("studio_money_update_receipt", { p_id: id, p: patch, p_actor: "manual" });
export const addAlias = (clientId: string, pattern: string, ambiguous: boolean) => moneyRpc("studio_money_add_alias", { p_client: clientId, p_client_name: null, p_pattern: pattern, p_ambiguous: ambiguous, p_actor: "manual" });
export const clientFromPayer = (receiptId: string, name: string, pattern?: string) => moneyRpc("studio_money_client_from_payer", { p_receipt: receiptId, p_name: name, p_pattern: pattern || null, p_actor: "manual" });
export const setTds = (invoiceId: string, tds: number | null) => moneyRpc("studio_money_set_tds", { p_invoice: invoiceId, p_tds: tds, p_actor: "manual" });
export const upsertReceipts = (rows: Record<string, unknown>[], dryRun = false) => moneyRpc("studio_money_upsert_receipts", { p_rows: rows, p_actor: "manual", p_dry_run: dryRun });
export const registerExternalInvoice = (p: Record<string, unknown>) => moneyRpc("studio_money_register_external_invoice", { p, p_actor: "manual" });
export const setCheckpoint = (last4: string, asOf: string, balance: number, lastTxn: string | null) =>
  moneyRpc("studio_money_set_checkpoint", { p_last4: last4, p_as_of: asOf, p_balance: balance, p_last_txn: lastTxn, p_actor: "manual" });
export const moneySummary = (fyStartYear: number) => moneyRpc<any>("studio_money_summary", { p_fy_start: `${fyStartYear}-04-01` });

export async function removeAlias(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("studio_client_payer_aliases").update({ archived_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Who a receipt is from, for display (client, suggested client, then the raw payer). */
export function receiptParty(r: Receipt, clients: Map<string, MoneyClient>) {
  const c = r.client_id ? clients.get(r.client_id) : null;
  const s = !c && r.suggested_client_id ? clients.get(r.suggested_client_id) : null;
  return { client: c || null, suggested: s || null, payer: r.payer_label || r.narration.split("/").pop() || "Unknown payer" };
}
