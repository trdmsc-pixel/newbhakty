import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const CATEGORIES = ["ai_subscription", "software", "freelancer", "hardware", "office", "bank_charges", "travel", "other"] as const;
const EXPENSE_COLUMNS = "id,project_id,category,vendor,amount,currency,paid_on,is_company,notes,updated_at";
const INVOICE_COLUMNS = "id,number,kind,status,client_id,project_id,issue_date,due_date,currency,total,amount_payable,amount_paid,updated_at";
const DateText = z.iso.date();
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Amount = z.number().positive().max(1_000_000_000).refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 0.000001, "Use at most two decimal places.");
const Offset = z.number().int().min(0).max(100000).default(0);
const Limit = z.number().int().min(1).max(100).default(30);
const Stamp = z.iso.datetime({ offset: true });
const Id = z.uuid();
const label = (maxLength: number) => z.string().trim().min(1).max(maxLength);
const fields = {
  vendor: label(160),
  amount: Amount,
  currency: Currency,
  category: z.enum(CATEGORIES),
  paid_on: DateText,
  is_company: z.boolean(),
  notes: z.string().max(2000).nullable().optional(),
};
const expensesQuery = z.object({ from: DateText.optional(), to: DateText.optional(), offset: Offset, limit: Limit }).strict();
const invoicesQuery = z.object({
  status: z.enum(["draft", "issued", "partly_paid", "paid", "cancelled"]).optional(),
  id: Id.optional(), offset: Offset, limit: Limit,
}).strict();
const expenseSave = z.object({ request_id: Id, ...fields }).strict();
const expenseUpdate = z.object({ id: Id, expected_updated_at: Stamp, changes: z.object(fields).partial().strict() }).strict();
const invoiceUpdate = z.object({ id: Id, expected_updated_at: Stamp, notes: z.string().max(2000).nullable().optional(), terms: z.string().max(2000).nullable().optional() }).strict();

const spec = <T extends z.ZodType>(name: string, description: string, schema: T, readOnlyHint: boolean) => ({
  name, description, inputSchema: z.toJSONSchema(schema, { target: "draft-07", io: "input", unrepresentable: "any" }),
  annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
});

export const MCP_FINANCE_TOOLS = [
  spec("studio_list_expenses", "List active Studio OS expense records with optional date range and bounded pagination. Does not expose private receipt URLs or files.", expensesQuery, true),
  spec("studio_list_invoices", "List Studio OS invoice summaries, including drafts and paid or closed invoices; optionally filter by status or look up one invoice ID. Does not expose sharing tokens, contact or bank details.", invoicesQuery, true),
  spec("studio_add_expense", "Log an expense the owner explicitly supplied. Supply a generated UUID as request_id and reuse it on retries. Never invent amounts, vendor or dates.", expenseSave, false),
  spec("studio_update_expense", "Edit selected fields of an active expense only. Use its exact ID and updated_at value to avoid overwriting a newer edit. Does not archive or delete.", expenseUpdate, false),
  spec("studio_update_draft_invoice_notes", "Edit only printed notes or terms of a draft invoice. Use exact ID and updated_at. Does not issue, send, cancel or change monetary fields.", invoiceUpdate, false),
];

function parse<T>(s: z.ZodType<T>, input: unknown): T {
  const r = s.safeParse(input);
  if (!r.success) throw new Error("Invalid finance tool arguments. " + (r.error.issues[0]?.message || ""));
  return r.data;
}

function checked<T>(x: { data: T; error: unknown }): T {
  if (x.error) throw new Error("Studio Finance could not complete the request.");
  return x.data;
}

export async function callMcpFinance(sb: SupabaseClient, name: string, input: unknown) {
  switch (name) {
    case "studio_list_expenses": {
      const a = parse(expensesQuery, input);
      if (a.from && a.to && a.from > a.to) throw new Error("Start date must not be after end date.");
      let q = sb.from("studio_expenses").select(EXPENSE_COLUMNS).is("archived_at", null).order("paid_on", { ascending: false }).order("id").range(a.offset, a.offset + a.limit);
      if (a.from) q = q.gte("paid_on", a.from);
      if (a.to) q = q.lte("paid_on", a.to);
      const rows = checked(await q) || [];
      return { rows: rows.slice(0, a.limit), next_offset: rows.length > a.limit ? a.offset + a.limit : null };
    }
    case "studio_list_invoices": {
      const a = parse(invoicesQuery, input);
      let q = sb.from("studio_invoices").select(INVOICE_COLUMNS).order("issue_date", { ascending: false }).order("id").range(a.offset, a.offset + a.limit);
      if (a.status) q = q.eq("status", a.status);
      if (a.id) q = q.eq("id", a.id);
      const rows = checked(await q) || [];
      return { rows: rows.slice(0, a.limit), next_offset: rows.length > a.limit ? a.offset + a.limit : null };
    }
    case "studio_add_expense": {
      const { request_id, ...a } = parse(expenseSave, input);
      const result = await sb.from("studio_expenses").upsert({ id: request_id, ...a }, { onConflict: "id", ignoreDuplicates: true }).select(EXPENSE_COLUMNS).maybeSingle();
      const record = checked(result);
      return record ? { created: true, record } : { created: false, id: request_id, reason: "This request ID was already used." };
    }
    case "studio_update_expense": {
      const a = parse(expenseUpdate, input);
      if (!Object.keys(a.changes).length) throw new Error("Provide at least one field to update.");
      const x = checked(await sb.from("studio_expenses").update({ ...a.changes, updated_at: new Date().toISOString() })
        .eq("id", a.id).is("archived_at", null).eq("updated_at", a.expected_updated_at).select(EXPENSE_COLUMNS).maybeSingle());
      if (!x) throw new Error("Expense was not found or changed since you read it.");
      return { updated: true, record: x };
    }
    case "studio_update_draft_invoice_notes": {
      const a = parse(invoiceUpdate, input);
      if (a.notes === undefined && a.terms === undefined) throw new Error("Provide notes or terms to update.");
      const invoice = checked(await sb.from("studio_invoices").select("id,doc").eq("id", a.id).eq("status", "draft").eq("updated_at", a.expected_updated_at).maybeSingle());
      if (!invoice) throw new Error("Draft invoice was not found or changed since you read it.");
      const original = invoice.doc;
      if (original === null || typeof original !== "object" || Array.isArray(original)) throw new Error("Unexpected draft invoice format.");
      const result = checked(await sb.from("studio_invoices").update({
        doc: { ...original, ...(a.notes !== undefined ? { notes: a.notes } : {}), ...(a.terms !== undefined ? { terms: a.terms } : {}) },
        updated_at: new Date().toISOString(),
      }).eq("id", a.id).eq("status", "draft").eq("updated_at", a.expected_updated_at).select("id,number,status,updated_at").maybeSingle());
      if (!result) throw new Error("Draft invoice changed since you read it.");
      return { updated: true, invoice: result };
    }
    default:
      throw new Error("Unknown finance tool.");
  }
}
