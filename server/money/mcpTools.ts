import { daysInvoiceOverdue, isOpenTaxInvoice, isRecordedAllocation, OPEN_INVOICE_STATUSES } from "../../src/invoicing/financeStatus.js";
/**
 * Money tools for the Studio OS Claude connector.
 *
 * The bank is the source of truth for money received: one receipt = one bank credit. Receipts are
 * matched to invoices through allocations (many-to-many, part payments). All writes go through the
 * owner-checked SQL functions (studio_money_*), which validate, stay idempotent and write the audit log
 * with actor "claude_connector".
 *
 * Hard rules, repeated in every tool description:
 *  - the connector never creates or changes expenses;
 *  - it never invents amounts, dates or bank references: only what the statement or the user gave.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

const ACTOR = "claude_connector";
const RULES = " Never invent amounts, dates or bank references: use only what the bank statement or the user gave. This connector never creates or changes expenses.";

const s = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const n = (description: string) => ({ type: "number", description });
const RECEIPT_REF = {
  receipt_id: s("Receipt id (from money_list_receipts / money_upsert_receipts)"),
  bank_ref: s("Bank reference (UTR / IMPS / NEFT ref) of the receipt, instead of receipt_id"),
  txn_date: s("For receipts without a bank ref: the credit date YYYY-MM-DD (with amount_inr)"),
  amount_inr: n("For receipts without a bank ref: the rupee amount credited (with txn_date)"),
};

export const MONEY_TOOLS = [
  {
    name: "money_list_accounts",
    description: "List the studio's bank accounts (last 4 digits only) with the latest balance checkpoint and when receipts were last logged.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "money_upsert_receipts",
    description:
      "Log bank CREDITS (money received) from a bank statement, one row per credit. Idempotent: a credit already stored (same bank ref, or same date + amount + narration) is skipped, so re-sending a statement is safe. Each new receipt gets the client detected from payer aliases, is auto-matched to an invoice only when exactly one exact candidate exists, and returns match suggestions. Run with dry_run=true first and show the user the result before writing. Debits are never sent here." +
      RULES,
    inputSchema: {
      type: "object",
      required: ["rows"],
      properties: {
        dry_run: { type: "boolean", description: "Preview only: nothing is stored. Do this first." },
        rows: {
          type: "array",
          maxItems: 500,
          items: {
            type: "object",
            required: ["txn_date", "amount_inr", "narration"],
            properties: {
              account_last4: s("Last 4 digits of the account credited (default 4232, RBL current). Never the full number."),
              txn_date: s("Transaction date YYYY-MM-DD, exactly as on the statement"),
              value_date: s("Value date YYYY-MM-DD if shown"),
              narration: s("Narration / description exactly as on the statement"),
              bank_ref: s("UTR / IMPS / NEFT / cheque reference if the statement shows one; omit if it doesn't"),
              amount_inr: n("Rupees credited, exactly as on the statement"),
              payer_label: s("Payer name as it appears in the narration"),
              fx_currency: s("For foreign remittances: the foreign currency (USD, EUR…) if the advice shows it"),
              fx_amount: n("For foreign remittances: the foreign amount, if shown"),
              fx_rate: n("For foreign remittances: the conversion rate, if shown"),
              fx_charges_inr: n("Bank charges deducted on the remittance, if shown"),
              category: s("client_receipt (default), store_sales, director_funds, refund, interest or other", { enum: ["client_receipt", "store_sales", "director_funds", "refund", "interest", "other"] }),
              client_name: s("Client, only if the user told you who paid"),
              project_code: s("Project code, only if the user told you"),
              notes: s("Note from the user"),
            },
          },
        },
      },
    },
  },
  {
    name: "money_set_checkpoint",
    description: "Record the closing balance shown on a bank statement for a date, so receipts can be checked against the bank. Use the statement's figure only." + RULES,
    inputSchema: {
      type: "object",
      required: ["as_of_date", "closing_balance"],
      properties: {
        account_last4: s("Last 4 digits (default 4232)"),
        as_of_date: s("Statement date YYYY-MM-DD"),
        closing_balance: n("Closing balance in rupees, from the statement"),
        last_txn_date: s("Date of the last transaction on the statement YYYY-MM-DD"),
      },
    },
  },
  {
    name: "money_list_receipts",
    description: "List bank receipts (money received) with their client and match status. Filter by status, client or dates.",
    inputSchema: {
      type: "object",
      properties: {
        status: s("unallocated, partly_allocated, allocated, no_invoice_expected or ignored; or 'open' for anything still to match"),
        client_name: s("Client name"),
        from: s("From date YYYY-MM-DD"),
        to: s("To date YYYY-MM-DD"),
        limit: n("Max rows (default 50)"),
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "money_list_open_invoices",
    description: "List invoices still waiting for money (issued or partly paid), with what is outstanding, how overdue they are and whether a recorded payment still needs a bank receipt. Demo clients are left out.",
    inputSchema: { type: "object", properties: { client_name: s("Client name"), include_recorded: { type: "boolean", description: "Also list paid invoices whose payment is only recorded, not yet matched to a bank receipt" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "money_suggest_matches",
    description: "Suggest which invoice(s) a receipt pays (give the receipt), or which receipts pay an invoice (give invoice_number). Returns scored candidates with reasons, including sums of 2–3 invoices and TDS shortfalls. Nothing is changed.",
    inputSchema: { type: "object", properties: { ...RECEIPT_REF, invoice_number: s("Invoice number, e.g. INV-49379"), limit: n("Max suggestions (default 5)") } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "money_allocate",
    description:
      "Match a receipt to an invoice (full or part payment). Only do this when the user confirmed the match or it is one of the suggestions the user accepted. If the client paid net of TDS, pass tds_deducted (in the invoice currency) so the invoice counts as paid. Replaces any matching recorded-but-unconfirmed payment instead of double counting." +
      RULES,
    inputSchema: {
      type: "object",
      required: ["invoice_number"],
      properties: {
        ...RECEIPT_REF,
        invoice_number: s("Invoice number, e.g. INV-49379"),
        amount_invoice_ccy: n("Part of the receipt to put on this invoice, in the invoice currency. Omit to use as much as fits."),
        amount_rupees: n("Rupee value of that part, if the user gave it"),
        tds_deducted: n("TDS the client deducted on this invoice, in the invoice currency, if the user said so"),
        note: s("Note"),
      },
    },
  },
  {
    name: "money_unallocate",
    description: "Undo a match between a receipt and an invoice. The match is archived with your reason (never deleted) and the invoice's paid amount is recalculated.",
    inputSchema: {
      type: "object",
      required: ["reason"],
      properties: { allocation_id: s("Allocation id"), ...RECEIPT_REF, invoice_number: s("Invoice number (with the receipt) instead of allocation_id"), reason: s("Why it is being undone") },
    },
  },
  {
    name: "money_update_receipt",
    description: "Change a receipt's client, project, category or notes, or mark it no_invoice_expected / ignored (or back to unallocated). Amounts, dates and references are never edited." + RULES,
    inputSchema: {
      type: "object",
      properties: {
        ...RECEIPT_REF,
        client_name: s("Client who paid"),
        project_code: s("Project code"),
        category: s("client_receipt, store_sales, director_funds, refund, interest or other"),
        status: s("no_invoice_expected, ignored or unallocated"),
        notes: s("Note"),
      },
    },
  },
  {
    name: "money_add_payer_alias",
    description: "Teach Money how a client appears in bank narrations (e.g. 'ARCULUS HOLDINGS' → CompoSecure). Unmatched receipts are re-checked straight away. Use shared_payer=true for payment services used by several clients (e.g. WISE PAYMENTS): those only suggest the client.",
    inputSchema: { type: "object", required: ["client_name", "pattern"], properties: { client_name: s("Client"), pattern: s("Text that appears in the narration"), shared_payer: { type: "boolean", description: "Payer used by several clients" } } },
  },
  {
    name: "money_register_external_invoice",
    description: "Track an invoice that was issued outside Studio OS (an old Word / PDF invoice) so receipts can be matched to it. It keeps its own number and never uses the Studio OS invoice sequence." + RULES,
    inputSchema: {
      type: "object",
      required: ["number_text", "client_name", "total"],
      properties: {
        number_text: s("The invoice number as printed"),
        client_name: s("Client"),
        total: n("Invoice total, as printed"),
        currency: s("INR (default), USD, EUR…"),
        issue_date: s("Issue date YYYY-MM-DD, as printed"),
        due_date: s("Due date YYYY-MM-DD, if printed"),
        fx_rate: n("Rupee rate used on the invoice, for foreign currency"),
        tds_withheld: n("TDS the client deducts, in the invoice currency, if known"),
        project_codes: { type: "array", items: { type: "string" }, description: "Project codes it covers" },
        notes: s("Note"),
      },
    },
  },
  {
    name: "money_summary",
    description: "Money for a financial year (April–March, e.g. FY 2026-27): received, matched and unmatched receipts, outstanding invoices by currency and age, top clients, expenses and the latest bank checkpoint. Demo clients never count.",
    inputSchema: { type: "object", properties: { fy_start_year: n("Year the financial year starts, e.g. 2026 for FY 2026-27 (default: current)") } },
    annotations: { readOnlyHint: true },
  },
];

export const isMoneyTool = (name: string) => name.startsWith("money_");

async function rpc<T = any>(sb: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const date = (v: unknown, field: string) => {
  if (v === undefined || v === null || v === "") return null;
  const t = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error(`${field} must be YYYY-MM-DD`);
  return t;
};

async function findReceipt(sb: SupabaseClient, a: any): Promise<string> {
  if (a.receipt_id) return String(a.receipt_id);
  if (a.bank_ref) {
    const ref = String(a.bank_ref).replace(/\s+/g, "");
    const { data } = await sb.from("studio_money_receipts").select("id").eq("bank_ref", ref).is("archived_at", null).limit(2);
    if (data?.length === 1) return data[0].id;
    throw new Error(data?.length ? `Several receipts have bank ref ${ref}: use receipt_id` : `No receipt with bank ref ${ref}`);
  }
  if (a.txn_date && a.amount_inr) {
    const { data } = await sb.from("studio_money_receipts").select("id").eq("txn_date", date(a.txn_date, "txn_date")).eq("amount_inr", Number(a.amount_inr)).is("archived_at", null).limit(2);
    if (data?.length === 1) return data[0].id;
    throw new Error(data?.length ? "Several receipts match that date and amount: use receipt_id" : "No receipt on that date for that amount");
  }
  throw new Error("Give receipt_id, bank_ref, or txn_date + amount_inr");
}

async function findInvoice(sb: SupabaseClient, number: unknown) {
  const num = String(number || "").trim();
  if (!num) throw new Error("invoice_number is required");
  const { data } = await sb.from("studio_invoices").select("id, number, status, currency").ilike("number", num).limit(1);
  if (!data?.length) throw new Error(`No invoice ${num}`);
  return data[0] as { id: string; number: string; status: string; currency: string };
}

async function findClientId(sb: SupabaseClient, name: unknown): Promise<string | null> {
  const q = String(name || "").trim();
  if (!q) return null;
  const { data } = await sb.from("studio_clients").select("id, name, organisation").is("archived_at", null);
  const all = (data || []) as any[];
  const lc = q.toLowerCase();
  const exact = all.find((c) => c.name?.toLowerCase() === lc || c.organisation?.toLowerCase() === lc);
  if (exact) return exact.id;
  const part = all.filter((c) => c.name?.toLowerCase().includes(lc) || c.organisation?.toLowerCase().includes(lc));
  if (part.length === 1) return part[0].id;
  throw new Error(part.length ? `"${q}" matches several clients: ${part.map((c) => c.name).join(", ")}` : `No client "${q}"`);
}

const RECEIPT_COLS = "id, txn_date, amount_inr, fx_currency, fx_amount, fx_rate, bank_ref, payer_label, narration, category, status, allocated_inr, notes, client_id, suggested_client_id, source";

export async function callMoneyTool(sb: SupabaseClient, name: string, a: any): Promise<unknown> {
  switch (name) {
    case "money_list_accounts": {
      const [{ data: acc }, { data: cps }, { data: last }] = await Promise.all([
        sb.from("studio_bank_accounts").select("id, name, bank, account_last4, currency, is_company").is("archived_at", null),
        sb.from("studio_bank_checkpoints").select("account_id, as_of_date, closing_balance, last_txn_date").is("archived_at", null).order("as_of_date", { ascending: false }),
        sb.from("studio_money_receipts").select("account_id, txn_date").is("archived_at", null).order("txn_date", { ascending: false }).limit(200),
      ]);
      return (acc || []).map((x: any) => {
        const cp = (cps || []).find((c: any) => c.account_id === x.id);
        const lr = (last || []).find((r: any) => r.account_id === x.id);
        return { name: x.name, bank: x.bank, account_last4: x.account_last4, currency: x.currency, company: x.is_company, latest_checkpoint: cp ? { as_of_date: cp.as_of_date, closing_balance: cp.closing_balance, last_txn_date: cp.last_txn_date } : null, last_receipt_logged: lr?.txn_date || null };
      });
    }

    case "money_upsert_receipts": {
      if (!Array.isArray(a.rows) || !a.rows.length) throw new Error("rows must be a non-empty array");
      for (const r of a.rows) {
        date(r.txn_date, "txn_date");
        date(r.value_date, "value_date");
        if (!(Number(r.amount_inr) > 0)) throw new Error("Every row needs a positive amount_inr");
        if (r.account_last4 && !/^\d{4}$/.test(String(r.account_last4))) throw new Error("account_last4 must be exactly 4 digits (never the full account number)");
      }
      return rpc(sb, "studio_money_upsert_receipts", { p_rows: a.rows, p_actor: ACTOR, p_dry_run: !!a.dry_run });
    }

    case "money_set_checkpoint":
      return rpc(sb, "studio_money_set_checkpoint", {
        p_last4: a.account_last4 ? String(a.account_last4) : null,
        p_as_of: date(a.as_of_date, "as_of_date"),
        p_balance: Number(a.closing_balance),
        p_last_txn: date(a.last_txn_date, "last_txn_date"),
        p_actor: ACTOR,
      });

    case "money_list_receipts": {
      let q = sb.from("studio_money_receipts").select(RECEIPT_COLS).is("archived_at", null).order("txn_date", { ascending: false }).limit(Math.min(Number(a.limit) || 50, 500));
      if (a.status === "open") q = q.in("status", ["unallocated", "partly_allocated"]);
      else if (a.status) q = q.eq("status", a.status);
      if (a.from) q = q.gte("txn_date", date(a.from, "from"));
      if (a.to) q = q.lte("txn_date", date(a.to, "to"));
      if (a.client_name) q = q.eq("client_id", await findClientId(sb, a.client_name));
      const [{ data, error }, { data: clients }, { data: allocs }] = await Promise.all([
        q,
        sb.from("studio_clients").select("id, name"),
        sb.from("studio_receipt_allocations").select("id, receipt_id, amount_invoice_ccy, amount_inr, studio_invoices(number, currency)").is("archived_at", null).not("receipt_id", "is", null),
      ]);
      if (error) throw new Error(error.message);
      const cn = new Map((clients || []).map((c: any) => [c.id, c.name]));
      return (data || []).map((r: any) => ({
        receipt_id: r.id,
        date: r.txn_date,
        amount_inr: r.amount_inr,
        fx: r.fx_currency ? `${r.fx_currency} ${r.fx_amount} @ ${r.fx_rate}` : null,
        bank_ref: r.bank_ref,
        payer: r.payer_label,
        client: cn.get(r.client_id) || null,
        suggested_client: !r.client_id && r.suggested_client_id ? cn.get(r.suggested_client_id) : null,
        category: r.category,
        status: r.status,
        unmatched_inr: Math.round((r.amount_inr - r.allocated_inr) * 100) / 100,
        matched_to: (allocs || []).filter((x: any) => x.receipt_id === r.id).map((x: any) => ({ allocation_id: x.id, invoice: x.studio_invoices?.number, amount: `${x.studio_invoices?.currency} ${x.amount_invoice_ccy}` })),
        notes: r.notes,
      }));
    }

    case "money_list_open_invoices": {
      const statuses = a.include_recorded ? [...OPEN_INVOICE_STATUSES, "paid"] : [...OPEN_INVOICE_STATUSES];
      let q = sb.from("studio_invoices").select("id, number, status, origin, client_id, currency, total, amount_paid, amount_payable, tds_withheld, issue_date, due_date, kind").in("status", statuses).eq("kind", "tax_invoice").order("issue_date");
      if (a.client_name) q = q.eq("client_id", await findClientId(sb, a.client_name));
      const [{ data, error }, { data: clients }, { data: allocs }] = await Promise.all([
        q,
        sb.from("studio_clients").select("id, name, is_demo"),
        sb.from("studio_receipt_allocations").select("invoice_id, method, amount_invoice_ccy").is("archived_at", null),
      ]);
      if (error) throw new Error(error.message);
      const cl = new Map((clients || []).map((c: any) => [c.id, c]));
      return (data || [])
        .filter((i: any) => !cl.get(i.client_id)?.is_demo)
        .map((i: any) => {
          const mine = (allocs || []).filter((x: any) => x.invoice_id === i.id);
          const recorded = mine.filter((x: any) => isRecordedAllocation(x.method)).reduce((t: number, x: any) => t + Number(x.amount_invoice_ccy), 0);
          const days = daysInvoiceOverdue(i);
          return {
            number: i.number,
            client: cl.get(i.client_id)?.name || null,
            status: i.status,
            external: i.origin === "external",
            currency: i.currency,
            total: i.total,
            tds_withheld: i.tds_withheld,
            paid: i.amount_paid,
            outstanding: i.amount_payable,
            recorded_not_bank_matched: recorded || 0,
            issue_date: i.issue_date,
            due_date: i.due_date,
            days_overdue: days,
            open: isOpenTaxInvoice(i),
          };
        })
        .filter((i: any) => a.include_recorded || i.open || i.recorded_not_bank_matched > 0)
        .map(({ open: _open, ...invoice }) => invoice);
    }

    case "money_suggest_matches": {
      const limit = Math.min(Number(a.limit) || 5, 20);
      if (a.invoice_number && !a.receipt_id && !a.bank_ref && !a.txn_date) {
        const inv = await findInvoice(sb, a.invoice_number);
        return { invoice: inv.number, suggestions: await rpc(sb, "studio_suggest_receipts", { p_invoice: inv.id, p_limit: limit }) };
      }
      const rid = await findReceipt(sb, a);
      return { receipt_id: rid, suggestions: await rpc(sb, "studio_suggest_matches", { p_receipt: rid, p_limit: limit }) };
    }

    case "money_allocate": {
      const rid = await findReceipt(sb, a);
      const inv = await findInvoice(sb, a.invoice_number);
      return rpc(sb, "studio_money_allocate", {
        p_receipt: rid,
        p_invoice: inv.id,
        p_amount_invoice_ccy: a.amount_invoice_ccy != null ? Number(a.amount_invoice_ccy) : null,
        p_amount_inr: a.amount_rupees != null ? Number(a.amount_rupees) : null,
        p_method: "suggested_accepted",
        p_confidence: null,
        p_actor: ACTOR,
        p_tds_invoice_ccy: a.tds_deducted != null ? Number(a.tds_deducted) : null,
        p_allow_over: false,
        p_note: a.note ? String(a.note).slice(0, 300) : null,
      });
    }

    case "money_unallocate": {
      if (!String(a.reason || "").trim()) throw new Error("reason is required");
      let id = a.allocation_id ? String(a.allocation_id) : "";
      if (!id) {
        const rid = await findReceipt(sb, a);
        const inv = await findInvoice(sb, a.invoice_number);
        const { data } = await sb.from("studio_receipt_allocations").select("id").eq("receipt_id", rid).eq("invoice_id", inv.id).is("archived_at", null);
        if (!data?.length) throw new Error(`That receipt isn't matched to ${inv.number}`);
        if (data.length > 1) throw new Error("Several matches: use allocation_id");
        id = data[0].id;
      }
      return rpc(sb, "studio_money_unallocate", { p_allocation: id, p_reason: String(a.reason).slice(0, 300), p_actor: ACTOR });
    }

    case "money_update_receipt": {
      const rid = await findReceipt(sb, a);
      const patch: Record<string, unknown> = {};
      if (a.client_name !== undefined) patch.client_name = a.client_name;
      if (a.project_code !== undefined) patch.project_code = a.project_code;
      if (a.category !== undefined) patch.category = a.category;
      if (a.status !== undefined) patch.status = a.status;
      if (a.notes !== undefined) patch.notes = a.notes;
      if (!Object.keys(patch).length) throw new Error("Nothing to change");
      return rpc(sb, "studio_money_update_receipt", { p_id: rid, p: patch, p_actor: ACTOR });
    }

    case "money_add_payer_alias":
      return rpc(sb, "studio_money_add_alias", { p_client: null, p_client_name: String(a.client_name || ""), p_pattern: String(a.pattern || ""), p_ambiguous: !!a.shared_payer, p_actor: ACTOR });

    case "money_register_external_invoice":
      return rpc(sb, "studio_money_register_external_invoice", {
        p: {
          number_text: a.number_text,
          client_name: a.client_name,
          total: a.total,
          currency: a.currency,
          issue_date: date(a.issue_date, "issue_date"),
          due_date: date(a.due_date, "due_date"),
          fx_rate: a.fx_rate,
          tds_withheld: a.tds_withheld,
          project_codes: Array.isArray(a.project_codes) ? a.project_codes : undefined,
          notes: a.notes,
        },
        p_actor: ACTOR,
      });

    case "money_summary": {
      const y = Number(a.fy_start_year);
      return rpc(sb, "studio_money_summary", { p_fy_start: y >= 2000 && y < 2100 ? `${y}-04-01` : null });
    }
  }
  throw new Error(`Unknown tool ${name}`);
}

export const MONEY_INSTRUCTIONS =
  " Money: the bank is the source of truth. Log bank credits with money_upsert_receipts (dry_run first, show the user), then confirm matches with the user before money_allocate. Never invent amounts, dates or references, never send debits, and never create or change expenses.";
