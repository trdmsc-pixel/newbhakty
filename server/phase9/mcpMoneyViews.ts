import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const page = {
  offset: z.number().int().min(0).max(100_000).default(0),
  limit: z.number().int().min(1).max(100).default(30),
};
const dates = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const id = z.uuid();
const currency = z.string().regex(/^[A-Z]{3}$/);
const order = z.enum(["date_desc", "date_asc", "amount_desc", "amount_asc"]).default("date_desc");
const receiptStatuses = ["unallocated", "partly_allocated", "allocated", "no_invoice_expected", "ignored"] as const;
const receiptCategories = ["client_receipt", "store_sales", "director_funds", "refund", "interest", "other"] as const;
const expenseCategories = ["ai_subscription", "software", "freelancer", "hardware", "office", "bank_charges", "travel", "other"] as const;
const invoiceStatuses = ["draft", "issued", "partly_paid", "paid", "cancelled"] as const;
const allocationMethods = ["auto_exact", "suggested_accepted", "manual", "legacy_migrated"] as const;

const moneyView = z.discriminatedUnion("dataset", [
  z.object({ dataset: z.literal("receipts"), ...page, ...dates, order, account_id: id.optional(), client_id: id.optional(), project_id: id.optional(), status: z.enum(receiptStatuses).optional(), category: z.enum(receiptCategories).optional() }).strict(),
  z.object({ dataset: z.literal("expenses"), ...page, ...dates, order, project_id: id.optional(), category: z.enum(expenseCategories).optional(), currency: currency.optional(), is_company: z.boolean().optional() }).strict(),
  z.object({ dataset: z.literal("invoices"), ...page, ...dates, order, client_id: id.optional(), project_id: id.optional(), status: z.enum(invoiceStatuses).optional(), currency: currency.optional(), kind: z.enum(["proforma", "tax_invoice", "credit_note"]).optional() }).strict(),
  z.object({ dataset: z.literal("payments"), ...page, ...dates, order, invoice_id: id.optional(), currency: currency.optional() }).strict(),
  z.object({ dataset: z.literal("allocations"), ...page, ...dates, order, invoice_id: id.optional(), receipt_id: id.optional(), method: z.enum(allocationMethods).optional() }).strict(),
]);
const sections = ["received", "by_category", "by_month", "top_clients", "outstanding", "recorded_not_matched", "expenses", "bank", "demo_excluded", "net_inr"] as const;
const reportView = z.object({
  fy_start_year: z.number().int().min(2000).max(2099).optional(),
  sections: z.array(z.enum(sections)).min(1).max(sections.length).optional(),
  include_outstanding_rows: z.boolean().default(false),
}).strict();
const balancesView = z.object({ ...page, as_of: z.iso.date().optional(), account_id: id.optional(), is_company: z.boolean().optional() }).strict();
const savedName = z.string().trim().min(1).max(80).refine((n) => /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _()&.-]*$/u.test(n));
const savedView = z.discriminatedUnion("type", [
  z.object({ type: z.literal("records"), filters: moneyView }).strict(),
  z.object({ type: z.literal("report"), filters: reportView }).strict(),
  z.object({ type: z.literal("balances"), filters: balancesView }).strict(),
]);
const saveView = z.object({
  name: savedName,
  definition: savedView,
  expected_revision: z.number().int().positive().max(2_000_000_000).optional(),
}).strict();
const runView = z.object({ name: savedName }).strict();
const savedTable = "studio_mcp_money_views";
const savedColumns = "name,definition,revision,created_at,updated_at";
// Flat object schemas are accepted consistently by remote MCP hosts; server-side
// discriminated unions above still reject fields not valid for the selected view.
const viewFilterFields = {
  ...page, ...dates, order,
  account_id: id.optional(), project_id: id.optional(), client_id: id.optional(), invoice_id: id.optional(), receipt_id: id.optional(),
  currency: currency.optional(), is_company: z.boolean().optional(),
  status: z.enum([...receiptStatuses, ...invoiceStatuses]).optional().describe("Receipt or invoice status, depending on dataset."),
  category: z.enum([...new Set([...receiptCategories, ...expenseCategories])]).optional().describe("Receipt or expense category, depending on dataset."),
  kind: z.enum(["proforma", "tax_invoice", "credit_note"]).optional(), method: z.enum(allocationMethods).optional(),
};
const datasetField = z.enum(["receipts", "expenses", "invoices", "payments", "allocations"]);
const queryTool = z.object({ dataset: datasetField, ...viewFilterFields }).strict();
const presetTool = z.object({
  name: savedName,
  expected_revision: z.number().int().positive().max(2_000_000_000).optional(),
  definition: z.object({
    type: z.enum(["records", "report", "balances"]),
    filters: z.object({
      dataset: datasetField.optional(), ...viewFilterFields,
      as_of: z.iso.date().optional(), fy_start_year: z.number().int().min(2000).max(2099).optional(),
      sections: z.array(z.enum(sections)).min(1).max(sections.length).optional(),
      include_outstanding_rows: z.boolean().optional(),
    }).strict().describe("Only specify filters from the corresponding list, report, or balances tool."),
  }).strict(),
}).strict();

const makeTool = (name: string, description: string, schema: z.ZodType, read = true) => {
  const inputSchema = z.toJSONSchema(schema, { target: "draft-07", io: "input" });
  return { name, description, inputSchema: { ...inputSchema, type: "object" as const }, annotations: { readOnlyHint: read, destructiveHint: false, openWorldHint: false } };
};

export const MCP_MONEY_VIEW_TOOLS = [
  makeTool("studio_money_report", "Read the same April–March Studio OS financial-year summary as the Money page, including monthly/category receipts, expenses, net INR, bank checkpoint, and outstanding or overdue invoices. Select sections. The INR net is the app's reported client receipts less INR expenses, not a complete balance sheet. Use the filtered list tool for detailed rows.", reportView),
  makeTool("studio_money_view_records", "View and customize an ad-hoc Money list. Dates, sorting and pagination apply to all datasets. Receipts: account_id, client_id, project_id, status, category. Expenses: project_id, category, currency, is_company. Invoices: client_id, project_id, status, currency, kind. Payments: invoice_id, currency. Allocations: invoice_id, receipt_id, method. These views can overlap; do not add their totals together. No currency conversion.", queryTool),
  makeTool("studio_money_account_balances", "View the last recorded closing-balance checkpoint for each bank account, optionally at or before a date or for one account. This is not a live bank balance; missing checkpoints are returned as null, not zero. Bank identifiers are masked to last four digits.", balancesView),
  makeTool("studio_money_saved_views", "List the workspace's named MCP Money view presets, their typed filters and revisions. A preset does not store the report data or change Studio OS's defaults.", z.object(page).strict()),
  makeTool("studio_money_run_saved_view", "Run a named MCP Money view preset with its stored filters against current authorized Studio OS data.", runView),
  makeTool("studio_money_save_view", "Create a workspace-wide named MCP Money view preset. To edit an existing preset, first list it and supply its exact current revision as expected_revision. This only changes saved filters, never money records or website-wide settings.", presetTool, false),
];

const datasets = {
  receipts: {
    table: "studio_money_receipts", columns: "id,account_id,txn_date,value_date,amount_inr,fx_currency,fx_amount,fx_rate,fx_charges_inr,payer_label,client_id,project_id,category,status,allocated_inr,source,updated_at",
    date: "txn_date", amount: "amount_inr", archived: true, timestamp: false,
  },
  expenses: {
    table: "studio_expenses", columns: "id,project_id,category,vendor,amount,currency,paid_on,is_company,notes,updated_at",
    date: "paid_on", amount: "amount", archived: true, timestamp: false,
  },
  invoices: {
    table: "studio_invoices", columns: "id,number,kind,origin,status,client_id,project_id,issue_date,due_date,currency,fx_rate,total,amount_paid,amount_payable,tds_withheld,updated_at",
    date: "issue_date", amount: "total", archived: false, timestamp: false,
  },
  payments: {
    table: "studio_invoice_payments", columns: "id,invoice_id,amount,currency,amount_in_base,paid_on,method,created_at",
    date: "paid_on", amount: "amount", archived: false, timestamp: false,
  },
  allocations: {
    table: "studio_receipt_allocations", columns: "id,receipt_id,invoice_id,amount_inr,amount_invoice_ccy,method,confidence,matched_at,updated_at",
    date: "matched_at", amount: "amount_inr", archived: true, timestamp: true,
  },
} as const;

function checked<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error("Studio OS could not read the requested Money records.");
  return result.data;
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new Error("Invalid Money view filters. Check the required fields and supported filters for this view.");
  return r.data;
}

const nameKey = (name: string) => name.normalize("NFKC").replace(/ +/g, " ").toLowerCase();

export async function callMcpMoneyView(sb: SupabaseClient, name: string, input: unknown): Promise<Record<string, unknown>> {
  if (name === "studio_money_saved_views") {
    const a = parse(z.object(page).strict(), input);
    const rows = checked(await sb.from(savedTable).select(savedColumns).order("name_key").range(a.offset, a.offset + a.limit)) ?? [];
    return { rows: rows.slice(0, a.limit), next_offset: rows.length > a.limit ? a.offset + a.limit : null };
  }
  if (name === "studio_money_save_view") {
    const a = parse(saveView, input);
    if (a.definition.type === "records" && a.definition.filters.from && a.definition.filters.to && a.definition.filters.from > a.definition.filters.to) {
      throw new Error("Start date must not be after end date.");
    }
    const name_key = nameKey(a.name);
    if (a.expected_revision === undefined) {
      const { data, error } = await sb.from(savedTable).insert({ name: a.name, name_key, definition: a.definition }).select(savedColumns).single();
      if (error?.code === "23505") throw new Error("That view name already exists. List the view and use its current revision to make an intentional edit.");
      return { created: true, view: checked({ data, error }) };
    }
    const revision = a.expected_revision + 1;
    const row = checked(await sb.from(savedTable).update({ name: a.name, definition: a.definition, revision, updated_at: new Date().toISOString() })
      .eq("name_key", name_key).eq("revision", a.expected_revision).select(savedColumns).maybeSingle());
    if (!row) throw new Error("Money view not found or changed since you read it. List views and try again.");
    return { updated: true, view: row };
  }
  if (name === "studio_money_run_saved_view") {
    const a = parse(runView, input);
    const row = checked(await sb.from(savedTable).select(savedColumns).eq("name_key", nameKey(a.name)).maybeSingle());
    if (!row) throw new Error("There is no Money view with that name.");
    const saved = parse(savedView, row.definition);
    const target = { records: "studio_money_view_records", report: "studio_money_report", balances: "studio_money_account_balances" }[saved.type];
    const result: unknown = await callMcpMoneyView(sb, target, saved.filters);
    return { view: row.name, revision: row.revision, result };
  }
  if (name === "studio_money_report") {
    const a = parse(reportView, input);
    const report = checked(await sb.rpc("studio_money_summary", {
      p_fy_start: a.fy_start_year ? `${a.fy_start_year}-04-01` : null,
    })) as Record<string, unknown> | null;
    if (!report || typeof report !== "object" || Array.isArray(report)) throw new Error("No Money summary was returned.");
    const out: Record<string, unknown> = { fy: report.fy, fy_start: report.fy_start, fy_end: report.fy_end, as_of: report.as_of };
    for (const section of a.sections ?? sections) {
      if (section !== "outstanding") { out[section] = report[section]; continue; }
      const { invoices, ...totals } = (report.outstanding ?? {}) as { invoices?: unknown[] } & Record<string, unknown>;
      out.outstanding = a.include_outstanding_rows
        ? { ...totals, invoices: invoices?.slice(0, 50) ?? [], invoice_rows_truncated: (invoices?.length ?? 0) > 50 }
        : totals;
    }
    return out;
  }
  if (name === "studio_money_view_records") {
    const a = parse(moneyView, input);
    if (a.from && a.to && a.from > a.to) throw new Error("Start date must not be after end date.");
    const d: { table: string; columns: string; date: string; amount: string; archived: boolean; timestamp: boolean } = datasets[a.dataset];
    let q = sb.from(d.table).select(d.columns);
    if (d.archived) q = q.is("archived_at", null);
    if (a.from) q = q.gte(d.date, d.timestamp ? `${a.from}T00:00:00+05:30` : a.from);
    if (a.to) q = q.lte(d.date, d.timestamp ? `${a.to}T23:59:59.999999+05:30` : a.to);
    const { dataset: _, from, to, order: sort, limit, offset, ...filters } = a;
    for (const [key, value] of Object.entries(filters)) if (value !== undefined) q = q.eq(key, value);
    const rows = checked(await q.order(sort.startsWith("amount") ? d.amount : d.date, {
      ascending: sort.endsWith("_asc"), nullsFirst: false,
    }).order("id").range(offset, offset + limit)) ?? [];
    return {
      dataset: a.dataset, rows: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null,
      ...(sort.startsWith("amount") && (a.dataset === "expenses" || a.dataset === "invoices" || a.dataset === "payments") && !a.currency ? { notice: "Amount is sorted in each record's original currency, without conversion." } : {}),
    };
  }
  if (name === "studio_money_account_balances") {
    const a = parse(balancesView, input);
    const columns = "id,name,bank,account_last4,currency,is_company,studio_bank_checkpoints(as_of_date,closing_balance,last_txn_date,source)";
    let q = sb.from("studio_bank_accounts").select(columns).is("archived_at", null)
      .is("studio_bank_checkpoints.archived_at", null);
    if (a.as_of) q = q.lte("studio_bank_checkpoints.as_of_date", a.as_of);
    if (a.account_id) q = q.eq("id", a.account_id);
    if (a.is_company !== undefined) q = q.eq("is_company", a.is_company);
    const data = checked(await q.order("name").order("id")
      .order("as_of_date", { referencedTable: "studio_bank_checkpoints", ascending: false })
      .limit(1, { referencedTable: "studio_bank_checkpoints" })
      .range(a.offset, a.offset + a.limit)) ?? [];
    const rows = data.slice(0, a.limit).map(({ studio_bank_checkpoints, ...row }) => ({
      ...row, checkpoint: Array.isArray(studio_bank_checkpoints) ? studio_bank_checkpoints[0] ?? null : null,
    }));
    return { balance_basis: "Recorded closing balance, not live bank data.", as_of_filter: a.as_of ?? null, rows, next_offset: data.length > a.limit ? a.offset + a.limit : null };
  }
  throw new Error("Unknown Money view tool.");
}
