import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { CURRENCIES, STATE_CODES } from "../../src/invoicing/engine.js";

const INVOICE_SETTINGS_PAGE = "https://www.thechantingstudio.in/studio-os/invoices?tab=settings";
const SERVICE_COLS = "id,name,description,sac_code,default_rate,currency,gst_rate,category,is_active";
const SERVICE_FIELDS = ["name", "description", "sac_code", "default_rate", "currency", "gst_rate", "category", "is_active"] as const;
const EMPTY = z.object({}).strict();
const currency = z.enum(CURRENCIES);
const percentage = z.number().finite().min(0).max(100);
const label = (max: number) => z.string().trim().min(1).max(max);
const text = (max: number) => z.string().trim().max(max).nullable();
const template = z.string().max(12000).nullable();
const sac = z.string().regex(/^$|^[0-9]{4,8}$/).nullable();
const stateCode = z.enum(Object.values(STATE_CODES) as [string, ...string[]]).nullable();
const invoiceSettings = z.object({
  legalName: label(240), tradeName: text(240),
  gstin: z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/).nullable(),
  pan: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/).nullable(),
  cin: text(48), addressLine1: text(240), addressLine2: text(240),
  city: text(100), state: text(100), stateCode, country: label(100),
  postalCode: text(20), phone: text(40),
  email: z.union([z.literal(""), z.email().max(254)]).nullable(), website: text(300),
  defaultCurrency: currency,
  paymentTermsDays: z.number().int().min(0).max(365),
  defaultTaxMode: z.enum(["AUTO", "NONE", "CGST_SGST", "IGST", "EXPORT_LUT"]),
  defaultGstRate: percentage, defaultSac: sac,
  notesTemplate: template, termsTemplate: template, exportDeclaration: template,
  invoiceTheme: z.enum(["classic", "noir", "mono", "ivory", "emerald", "cobalt"]),
}).partial().strict();
const serviceChanges = z.object({
  name: label(200), description: text(4000), sac_code: sac,
  default_rate: z.number().finite().min(0).max(1_000_000_000).nullable(),
  currency, gst_rate: percentage.nullable(), category: text(100),
}).partial().strict();
const serviceCreate = serviceChanges.extend({ request_id: z.uuid(), name: label(200) });
const serviceRevision = z.string().regex(/^[a-f0-9]{64}$/);
const serviceUpdate = z.object({ id: z.uuid(), expected_revision: serviceRevision, changes: serviceChanges }).strict();
const serviceActive = z.object({ id: z.uuid(), expected_revision: serviceRevision, is_active: z.boolean() }).strict();
const serviceList = z.object({ id: z.uuid().optional(), active: z.boolean().optional(), offset: z.number().int().min(0).max(100_000).default(0), limit: z.number().int().min(1).max(100).default(40) }).strict();
const settingsUpdate = z.object({ expected_updated_at: z.iso.datetime({ offset: true }), changes: invoiceSettings }).strict();
const protecting = z.object({ section: z.enum(["bank_and_upi", "numbering", "branding_files", "legacy_import"]) }).strict();

const spec = <T extends z.ZodType>(name: string, description: string, schema: T, readOnlyHint: boolean, destructiveHint = false) => ({
  name, description, inputSchema: z.toJSONSchema(schema, { target: "draft-07", io: "input", unrepresentable: "any" }),
  annotations: { readOnlyHint, destructiveHint, openWorldHint: false },
});
export const MCP_INVOICE_CONFIG_TOOLS = [
  spec("studio_get_invoice_settings", "Read invoice company and tax defaults, templates, design, and numbering. Includes only whether payment destinations and branding files are configured (bank last four only), never full bank or UPI identifiers or asset URLs.", EMPTY, true),
  spec("studio_update_invoice_settings", "Change selected company/printed contact, tax, template, currency, terms or theme defaults for future invoices. Use exact updated_at to avoid overwriting a newer edit. For bank/UPI, numbering, branding files or import use studio_open_protected_invoice_settings.", settingsUpdate, false),
  spec("studio_open_protected_invoice_settings", "Get the owner review location to change live payment destinations or numbering, upload company branding/signature files, or import old invoices. Does not apply changes itself. Do not send bank account numbers or payment identifiers in chat.", protecting, true),
  spec("studio_list_services", "List people-readable service presets for invoice line items. Use exact service id and revision for edits; active=false lists archived presets.", serviceList, true),
  spec("studio_create_service", "Add a service preset with supplied name, optional description, category, SAC, default rate, currency and GST. Supply a generated UUID as request_id; re-use it if retrying.", serviceCreate, false),
  spec("studio_update_service", "Adjust selected fields on a service preset. Use the exact service id and the revision returned by studio_list_services to avoid overwriting newer edits.", serviceUpdate, false),
  spec("studio_set_service_active", "Archive or restore a service preset. This never deletes an invoice or the preset. Use the exact service id and revision.", serviceActive, false, true),
];

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String).join(".");
    throw new Error(path ? "Invalid invoice configuration field: " + path + "." : "Unsupported invoice configuration input.");
  }
  return parsed.data;
}

function checked<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error("Studio OS couldn't access this invoice configuration record.");
  return result.data;
}

type ConfigData = Record<string, unknown>;
type SettingsRow = { data: ConfigData; updated_at: string; next_number: number; numbering_fy?: string | null };
type ServiceRow = { id: string } & Record<typeof SERVICE_FIELDS[number], string | boolean | number | null>;
const settingsColumns = "data,updated_at,next_number,numbering_fy";

const get = <K extends keyof ConfigData>(d: ConfigData, key: K) => Object.hasOwn(d, key) ? d[key] : undefined;
const configured = (d: ConfigData, k: string) => typeof get(d, k) === "string" && !!String(get(d, k)).trim();
const scalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
const project = (source: ConfigData, keys: string[]) => Object.fromEntries(keys.flatMap((key) => {
  const value = get(source, key);
  return scalar(value) ? [[key, value]] : [];
}));

export function invoiceSettingsProjection(row: SettingsRow) {
  const data = row.data ?? {};
  const bankValue = get(data, "bankAccountNumber");
  const bankTail = (typeof bankValue === "string" || typeof bankValue === "number" ? String(bankValue) : "").replace(/[^0-9]/g, "");
  const safe = project(data, Object.keys(invoiceSettings.shape));
  const numbering = project(data, ["invoicePrefix", "invoiceSuffixBeforeNumber", "invoiceSuffix", "invoicePadding", "numberingResetsFY"]);
  return {
    updated_at: row.updated_at, defaults: safe,
    numbering: { ...numbering, next_number: row.next_number, numbering_fy: row.numbering_fy ?? null },
    payment: { bank_configured: bankTail.length > 0, bank_account_last4: bankTail.length >= 4 ? bankTail.slice(-4) : null, upi_configured: configured(data, "upiId") },
    branding: { logo_configured: configured(data, "logoUrl"), dark_logo_configured: configured(data, "logoUrlOnDark"), signature_configured: configured(data, "signatureUrl") },
  };
}

export function invoiceServiceRevision(row: ServiceRow) {
  // Snapshot-level CAS keyed to all writable fields; this table has no updated_at.
  return createHash("sha256").update(JSON.stringify([row.id, ...SERVICE_FIELDS.map((key) => row[key] ?? null)])).digest("hex");
}
const serviceResult = (row: ServiceRow) => ({ ...row, revision: invoiceServiceRevision(row) });

async function getSettings(sb: SupabaseClient) {
  const row = checked(await sb.from("studio_invoice_settings").select(settingsColumns).eq("id", 1).maybeSingle()) as SettingsRow | null;
  if (!row || !row.data || typeof row.data !== "object" || Array.isArray(row.data)) throw new Error("Invoice settings are unavailable.");
  return row;
}

export async function callMcpInvoiceConfig(sb: SupabaseClient, name: string, input: unknown) {
  switch (name) {
    case "studio_get_invoice_settings": {
      parse(EMPTY, input);
      return invoiceSettingsProjection(await getSettings(sb));
    }
    case "studio_update_invoice_settings": {
      const { expected_updated_at, changes } = parse(settingsUpdate, input);
      if (!Object.keys(changes).length) throw new Error("Provide at least one supported setting to change.");
      const previous = await getSettings(sb);
      if (previous.updated_at !== expected_updated_at) throw new Error("Invoice settings changed. Read them again before writing.");
      const updated = checked(await sb.from("studio_invoice_settings").update({
        data: { ...previous.data, ...changes }, updated_at: new Date().toISOString(),
      }).eq("id", 1).eq("updated_at", expected_updated_at).eq("next_number", previous.next_number).select(settingsColumns).maybeSingle()) as SettingsRow | null;
      if (!updated) throw new Error("Invoice settings changed. Read them again before writing.");
      return { updated: true, settings: invoiceSettingsProjection(updated) };
    }
    case "studio_open_protected_invoice_settings": {
      const { section } = parse(protecting, input);
      const labels = { bank_and_upi: "Bank & UPI", numbering: "Numbering", branding_files: "Company (printed on every invoice)", legacy_import: "Import from the old invoice app" };
      return { owner_action_required: true, updated: false, url: INVOICE_SETTINGS_PAGE, navigation: ["Invoices", "Settings", labels[section]], reason: "This change requires review and completion directly by the Studio OS owner." };
    }
    case "studio_list_services": {
      const a = parse(serviceList, input);
      let q = sb.from("studio_services").select(SERVICE_COLS).order("name").order("id").range(a.offset, a.offset + a.limit);
      if (a.id) q = q.eq("id", a.id);
      if (a.active !== undefined) q = q.eq("is_active", a.active);
      const rows = (checked(await q) || []) as ServiceRow[];
      return { rows: rows.slice(0, a.limit).map(serviceResult), next_offset: rows.length > a.limit ? a.offset + a.limit : null };
    }
    case "studio_create_service": {
      const { request_id, ...options } = parse(serviceCreate, input);
      const row = checked(await sb.from("studio_services").upsert({ id: request_id, ...options }, { onConflict: "id", ignoreDuplicates: true }).select(SERVICE_COLS).maybeSingle()) as ServiceRow | null;
      return row ? { created: true, service: serviceResult(row) } : { created: false, id: request_id, reason: "This request ID was already used." };
    }
    case "studio_update_service":
    case "studio_set_service_active": {
      const a = name === "studio_update_service" ? parse(serviceUpdate, input) : parse(serviceActive, input);
      const patch = "changes" in a ? a.changes : { is_active: a.is_active };
      if (!Object.keys(patch).length) throw new Error("Provide at least one service field to change.");
      const previous = checked(await sb.from("studio_services").select(SERVICE_COLS).eq("id", a.id).maybeSingle()) as ServiceRow | null;
      if (!previous || invoiceServiceRevision(previous) !== a.expected_revision) throw new Error("Service changed or was not found. List it again before writing.");
      let update = sb.from("studio_services").update(patch).eq("id", a.id);
      for (const key of SERVICE_FIELDS) update = previous[key] === null ? update.is(key, null) : update.eq(key, previous[key]);
      const result = checked(await update.select(SERVICE_COLS).maybeSingle()) as ServiceRow | null;
      if (!result) throw new Error("Service changed or was not found. List it again before writing.");
      return { updated: true, service: serviceResult(result) };
    }
    default:
      throw new Error("Unknown invoice configuration tool.");
  }
}
