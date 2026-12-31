import { moneySummary } from "../components/money/data";
import { StudioActionOverflow, confirmStudioDestruction, logStudioDestruction } from "../components/StudioActionOverflow";
import { daysInvoiceOverdue, financeBadges, isRecordedAllocation } from "../../invoicing/financeStatus";
import {TransferQueue} from "../components/TransferQueue";
/**
 * Invoices — the studio's invoicing system inside Studio OS (ported from invoice-gen).
 * Same printed invoice; drafts → issue (atomic, gapless number) → share to the client
 * portal / link → record payments. Issued invoices are cancelled, never deleted.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { addDays, format, parseISO } from "date-fns";
import { Ban, Check, ChevronDown, Copy, Pencil, Palette, Download, ExternalLink, FileText, Link2, Loader2, Mail, Plus, Receipt, Save, Search, Settings2, Sparkles, Trash2, Upload, Wallet, X } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { isInvoiceId } from "../mcpInvoiceIntent";
import { ActivePill, EASE, ScreenTransition } from "../motion";
import { INVOICE_THEMES, themeById } from "../../invoicing/InvoicePdf";
import { InvoicePdfPreview } from "../../invoicing/InvoicePdfPreview";
import { resolvePrintedTemplates, type PrintedTemplateKey, type PrintedTemplateOverrides } from "../../invoicing/printedTemplates";
import type { StudioClient, StudioProject } from "../types";
import { CURRENCIES, TAX_MODES, buildDoc, computeTotals, fetchFxRate, financialYear, lineAmount, money, previewNumber, resolveTaxMode, type TaxMode } from "../../invoicing/engine";
import {
  clearInvoicePayments,
  getInvoice,
  listInvoiceAllocations,
  listAllocationSummary,
  recordInvoicePayment,
  removeInvoiceAllocation,
  setInvoiceTds,
  type InvoiceAllocation,
  listLinks,
  setInvoiceProjects,
  shareInvoice,
  importInvoiceGen,
  importInvoiceDocument,
  loadClientBilling,
  saveClientBilling,
  type ClientBilling,
  type ImportReport,
  deleteInvoice,
  deleteService,
  issueInvoice,
  listInvoices,
  listServices,
  loadSettings,
  saveInvoice,
  saveService,
  saveSettings,
  shareUrl,
  syncToPayments,
  type EditorMeta,
  type InvoiceRow,
  type ServiceRow,
} from "../../invoicing/api";
import type { InvoiceData, InvoiceLineData, SettingsData } from "../../invoicing/types";
import { analyzeInvoice, type ParsedInvoice } from "../../invoicing/importInvoice";
import { detectProjects, type ProjectMatch } from "../../invoicing/detect";
import { ThemedSelect } from "../../components/ThemedSelect";
import { askChoice, askConfirm, askPrompt } from "../../components/ConfirmDialog";
import { MoneyEye, PrivateAmount, privateMoney, useMoneyHidden } from "../privacy";
import { BILLING_TONE, billingChecks, projectInvoices } from "../../invoicing/billing";

export const INVOICE_INTENT_KEY = "sos_invoice_intent";
const loadPdf = () => import("../../invoicing/renderPdf");

// ─────────────────────────────────────────────── small UI kit (Studio OS look)
const inputCls = "w-full h-11 px-3.5 rounded-[14px] border text-[14px] outline-none";
const areaCls = "w-full px-3.5 py-2.5 rounded-[14px] border text-[14px] outline-none";
const inputStyle: React.CSSProperties = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
const Field: React.FC<{ label: string; hint?: string; className?: string; children: React.ReactNode }> = ({ label, hint, className, children }) => (
  <label className={`block ${className || ""}`}>
    <span className="block text-[12px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>{label}</span>
    {children}
    {hint && <span className="block text-[11px] mt-1" style={{ color: "var(--sos-text-3)" }}>{hint}</span>}
  </label>
);
/** Pill button: jelly press (spring), cursor glow + shimmer sweep, glow on primary. */
const JELLY = { type: "spring" as const, stiffness: 520, damping: 14, mass: 0.6 };
const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "soft" | "ghost" | "danger"; icon?: React.ReactNode }> = ({ tone = "soft", icon, children, className, ...rest }) => {
  const reduce = useReducedMotion();
  return (
  <motion.button
    type="button"
    whileHover={reduce || rest.disabled ? undefined : { scale: 1.035, y: -1 }}
    whileTap={reduce || rest.disabled ? undefined : { scale: 0.92 }}
    transition={JELLY}
    {...(rest as any)}
    className={`sos-pill-btn sos-shimmer ${tone === "primary" ? "sos-glow-primary" : ""} h-10 px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed ${className || ""}`}
    style={
      tone === "primary"
        ? { background: "var(--sos-primary-fill)", color: "#fff" }
        : tone === "danger"
          ? { background: "transparent", color: "#B42318" }
          : tone === "ghost"
            ? { background: "transparent", color: "var(--sos-text-2)" }
            : { background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }
    }
  >
    <span className="relative z-[3] inline-flex items-center gap-1.5">
      {icon}
      {children}
    </span>
  </motion.button>
  );
};
const Section: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode }> = ({ title, children, right }) => (
  <motion.div className="sos-card p-5 space-y-4" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: EASE }}>
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{title}</h3>
      {right}
    </div>
    {children}
  </motion.div>
);

/** Modal with backdrop fade and a slide/scale-in panel (wrap usage in AnimatePresence). */
const Modal: React.FC<{ onClose: () => void; className?: string; children: React.ReactNode }> = ({ onClose, className, children }) => (
  <motion.div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose}>
    <motion.div
      className={`sos-card w-full ${className || ""}`}
      style={{ background: "var(--sos-surface)" }}
      initial={{ opacity: 0, y: 18, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ duration: 0.26, ease: EASE }}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </motion.div>
  </motion.div>
);

/** Pill group with a sliding active indicator. */
const Pills = <T extends string>({ id, value, options, onChange }: { id: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) => (
  <div className="inline-flex flex-wrap p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)" }}>
    {options.map((o) => (
      <button key={o.id} type="button" onClick={() => onChange(o.id)} className="relative h-9 px-4 rounded-full text-[13px] font-semibold transition-colors" style={{ color: value === o.id ? "#fff" : "var(--sos-text-2)" }}>
        {value === o.id && <ActivePill layoutId={id} style={{ background: "var(--sos-primary-fill)", boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 70%, transparent)" }} />}
        <span className="relative z-[1]">{o.label}</span>
      </button>
    ))}
  </div>
);

const STATUS: Record<string, { label: string; bg: string; text: string }> = {
  draft: { label: "Draft", bg: "#F1F2F4", text: "#4B5260" },
  issued: { label: "Issued", bg: "#E8F0FF", text: "#1D4FD8" },
  shared: { label: "Shared", bg: "#E8F0FF", text: "#1D4FD8" },
  overdue: { label: "Overdue", bg: "#FFF1E6", text: "#9A3412" },
  partly_paid: { label: "Part-paid", bg: "var(--sos-violet-soft)", text: "var(--sos-primary)" },
  paid: { label: "Paid", bg: "#E7F7EE", text: "#17663F" },
  cancelled: { label: "Cancelled", bg: "#FDECEC", text: "#B42318" },
};
const todayStr = () => format(new Date(), "yyyy-MM-dd");
const statusOf = (r: InvoiceRow) => {
  if (r.status === "issued") {
    if (daysInvoiceOverdue(r)) return "overdue";
    if (r.status === "issued" && r.shared_with_client) return "shared";
  }
  return r.status;
};
const paidPct = (r: InvoiceRow) => {
  const due = Math.max(0, Number(r.total || 0) - Number((r.doc as any)?.tdsAmount || 0));
  return due > 0 ? Math.min(99, Math.max(1, Math.round((Number(r.amount_paid || 0) / due) * 100))) : 0;
};
const Chip: React.FC<{ s: string; row?: InvoiceRow }> = ({ s, row }) => {
  const c = STATUS[s] || STATUS.draft;
  const late = s === "partly_paid" && row && daysInvoiceOverdue(row) > 0;
  const label = s === "partly_paid" && row ? c.label + " · " + paidPct(row) + "%" + (late ? " · overdue" : "") : c.label;
  return <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: c.bg, color: c.text, boxShadow: late ? "inset 0 0 0 1px #F59E0B" : undefined }} title={late ? "Part-paid — balance overdue" : undefined}>{label}</span>;
};
async function confirmInvoiceRemoval(row: InvoiceRow) {
  return confirmStudioDestruction(
    "Delete " + (row.number || "this draft") + "?",
    row.number
      ? "This removes the invoice, links and payment allocations from Invoices, Money and the client portal. Cancel instead to keep the issued number and history."
      : "This removes the draft and its project links.",
    row.number || "DELETE DRAFT",
  );
}

/** What the client still has to pay in total: total less the TDS they deduct. */
const invoiceDueAll = (r: InvoiceRow) => Math.max(0, Number(r.total || 0) - Number(r.tds_withheld ?? (r.doc as any)?.tdsAmount ?? 0));

/** Change an invoice's status by hand (from the list or the invoice). Returns the saved row, or null if cancelled.
 *  Paid amounts and status are derived from payments in the database, so "paid" / "part-paid" record a payment
 *  (shown as "recorded, not bank-matched" until it is matched to a bank receipt in Money). */
async function changeInvoiceStatus(r: InvoiceRow): Promise<InvoiceRow | null> {
  const due = invoiceDueAll(r);
  const fmt = (n: number) => money(n, r.currency);
  const now = statusOf(r);
  const isDraft = !r.number;
  const paidNow = Number(r.amount_paid || 0);
  const choices = isDraft
    ? [
        { id: "issued", label: "Issue — unpaid", hint: "Gives it the next invoice number", tone: "primary" as const },
        { id: "partly_paid", label: "Issue & record part payment", hint: "Enter how much was received" },
        { id: "paid", label: "Issue & record full payment", hint: `Received ${fmt(due)}` },
      ]
    : r.status === "cancelled"
    ? [{ id: "issued", label: "Restore — unpaid", hint: "Brings the invoice back as issued", tone: "primary" as const }]
    : [
        ...(paidNow > 0 ? [{ id: "issued", label: "Unpaid (issued)", hint: "Takes the payments off, kept on record" }] : []),
        ...(r.status !== "paid" ? [{ id: "partly_paid", label: "Record a part payment", hint: "Enter how much more was received" }] : []),
        ...(r.status !== "paid" ? [{ id: "paid", label: "Paid in full", hint: `Records the balance ${fmt(Math.max(0, due - paidNow))}`, tone: "primary" as const }] : []),
        { id: "tds", label: "TDS deducted by client", hint: r.tds_withheld != null ? `Now ${fmt(Number(r.tds_withheld))}` : "Set what the client withheld" },
        { id: "cancelled", label: "Cancelled", hint: "Keeps the number on record", tone: "danger" as const },
      ];
  const pick = await askChoice({ title: `Change status · ${r.number || "Draft"}`, message: `Now: ${(STATUS[now] || STATUS.draft).label}${paidNow ? ` · ${fmt(paidNow)} received` : ""}`, choices });
  if (!pick) return null;
  let cur = r;
  if (isDraft) {
    if (!(await askConfirm("Issue this invoice?\nIt gets the next invoice number and is then locked."))) return null;
    cur = await issueInvoice(r.id);
  }
  const today = todayStr();
  if (pick === "paid") {
    const rest = Math.round((invoiceDueAll(cur) - Number(cur.amount_paid || 0)) * 100) / 100;
    if (rest > 0) cur = await recordInvoicePayment(cur, { amount: rest, paid_on: today, method: "bank", note: "Marked paid from the invoice" });
  } else if (pick === "partly_paid") {
    const left = Math.max(0, invoiceDueAll(cur) - Number(cur.amount_paid || 0));
    const v = await askPrompt(`How much more was received?\nStill due ${fmt(left)}`, String(Math.round(left / 2)));
    if (v == null) return isDraft ? cur : null;
    const n = Math.round(Number(String(v).replace(/[^\d.]/g, "")) * 100) / 100;
    if (!(n > 0)) throw new Error("Enter an amount above zero.");
    cur = await recordInvoicePayment(cur, { amount: Math.min(n, left || n), paid_on: today, method: "bank", note: "Recorded from the invoice" });
  } else if (pick === "tds") {
    const v = await askPrompt(`How much TDS did the client deduct?\nLeave empty to use the TDS on the invoice${(cur.doc as any)?.tdsAmount ? ` (${fmt(Number((cur.doc as any).tdsAmount))})` : ""}.`, cur.tds_withheld != null ? String(cur.tds_withheld) : "");
    if (v == null) return null;
    const t = String(v).trim() === "" ? null : Math.round(Number(String(v).replace(/[^\d.]/g, "")) * 100) / 100;
    if (t != null && !(t >= 0)) throw new Error("Enter a valid TDS amount.");
    cur = await setInvoiceTds(cur.id, t);
  } else if (pick === "issued") {
    if (r.status === "cancelled") cur = await saveInvoice({ id: cur.id, status: "issued", cancelled_at: null as any, cancel_reason: null as any });
    else if (!isDraft && paidNow > 0) {
      if (!(await askConfirm(`Take all payments off ${cur.number}?\nBank receipts matched to it go back to “to match” in Money. Nothing is deleted.`))) return null;
      cur = await clearInvoicePayments(cur.id, "Marked unpaid from the invoice");
    }
  } else if (pick === "cancelled") {
    const reason = await askPrompt("Reason for cancelling this invoice? (kept on record)");
    if (!reason) return null;
    cur = await saveInvoice({ id: cur.id, status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: reason, shared_with_client: false });
  }
  await syncToPayments(cur).catch(() => {});
  return cur;
}

/** The status chip, clickable to change status. */
const StatusButton: React.FC<{ row: InvoiceRow; onChanged: (r: InvoiceRow) => void; onError: (m: string) => void }> = ({ row, onChanged, onError }) => (
  <button
    type="button"
    title="Change status"
    className="inline-flex items-center gap-0.5 rounded-full transition-transform hover:scale-[1.04] active:scale-95"
    onClick={async (e) => {
      e.stopPropagation();
      try {
        const saved = await changeInvoiceStatus(row);
        if (saved) onChanged(saved);
      } catch (x: any) {
        onError(x?.message || "Couldn't change the status.");
      }
    }}
  >
    <Chip s={statusOf(row)} row={row} />
    <ChevronDown className="w-3 h-3" style={{ color: "var(--sos-text-3)" }} />
  </button>
);

const fmtDate = (d?: string | null) => {
  try {
    return d ? format(parseISO(d), "d MMM yyyy") : "—";
  } catch {
    return d || "—";
  }
};

// ─────────────────────────────────────────────── editor state
interface Draft {
  id?: string;
  number: string | null;
  status: InvoiceRow["status"];
  clientId: string;
  projectIds: string[];
  issueDate: string;
  dueDate: string;
  currency: string;
  fxRate: number;
  fxSource: string;
  placeOfSupply: string;
  customer: Record<string, string>;
  showShipping: boolean;
  lines: InvoiceLineData[];
  discountType: "PERCENT" | "FLAT" | "";
  discountValue: number;
  taxMode: TaxMode;
  taxModeAuto: boolean;
  gstRate: number;
  otherCharges: number;
  tdsPct: number;
  roundOff: boolean;
  notes: string;
  terms: string;
  declaration: string;
  copyLabel: string;
  theme: string;
  amountPaid: number;
  internalNotes: string;
  printedTemplateOverrides?: PrintedTemplateOverrides;
  originatingImport?: { filename: string; sha256?: string; printedTotal: number | null; warnings: string[] };
}

const blankLine = (s: Partial<SettingsData>): InvoiceLineData => ({
  id: crypto.randomUUID(),
  invoiceId: "",
  position: 1,
  serviceId: null,
  name: "",
  description: "",
  sacCode: (s as any).defaultSac || "",
  quantity: 1,
  rate: 0,
  discountPct: 0,
  gstRate: Number(s.defaultGstRate ?? 18),
  amount: 0,
});

function issuerSnapshot(s: Partial<SettingsData>) {
  const k = ["legalName", "tradeName", "gstin", "pan", "cin", "addressLine1", "addressLine2", "city", "state", "stateCode", "country", "postalCode", "phone", "email", "website", "logoUrl", "logoUrlOnDark", "signatureUrl"] as const;
  return Object.fromEntries(k.map((x) => [x, (s as any)[x] ?? null]));
}
function bankSnapshot(s: Partial<SettingsData>) {
  const k = ["bankName", "bankAccountName", "bankAccountNumber", "bankIfsc", "bankBranch", "bankSwift", "upiId"] as const;
  return Object.fromEntries(k.map((x) => [x, (s as any)[x] ?? null]));
}

/** Last billing details used for this client (so they never need typing twice). */
function rememberedCustomer(rows: InvoiceRow[], clientId: string) {
  const prev = rows.find((r) => r.client_id === clientId && r.doc?.customerSnapshot);
  return (prev?.doc?.customerSnapshot || null) as Record<string, string> | null;
}

/** Client details come from the Studio OS client (contact + billing saved on the client). */
function customerFromClient(c: StudioClient | undefined, b: ClientBilling = {}): Record<string, string> {
  if (!c) return { displayName: "", companyName: "", email: "", phone: "", gstin: "", pan: "", billingAddress: "", shippingAddress: "", country: "India", placeOfSupply: "" };
  const ct = c.contacts[0];
  return {
    displayName: ct?.name || c.name,
    companyName: b.companyName || (c.organisation && c.organisation !== ct?.name ? c.organisation : ""),
    email: ct?.email || "",
    phone: ct?.phone || "",
    gstin: b.gstin || "",
    pan: b.pan || "",
    billingAddress: b.billingAddress || "",
    shippingAddress: b.shippingAddress || "",
    country: b.country || "India",
    placeOfSupply: b.placeOfSupply || "",
  };
}

function draftFromRow(r: InvoiceRow, links: Record<string, string[]> = {}): Draft {
  const d = r.doc;
  const m: Partial<EditorMeta> = d.meta || {};
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    clientId: r.client_id || "",
    projectIds: links[r.id]?.length ? links[r.id] : r.project_id ? [r.project_id] : [],
    issueDate: r.issue_date,
    dueDate: r.due_date || (r.origin === "external" ? "" : r.issue_date),
    currency: r.currency,
    fxRate: Number(r.fx_rate) || 1,
    fxSource: d.fxRateSource || "manual",
    placeOfSupply: d.placeOfSupply || "",
    customer: (d.customerSnapshot || {}) as Record<string, string>,
    showShipping: !!d.showShipping,
    lines: d.lines || [],
    discountType: (d.discountType as any) || "",
    discountValue: Number(d.discountValue) || 0,
    taxMode: (d.taxMode as TaxMode) || "NONE",
    taxModeAuto: m.taxModeAuto ?? false,
    gstRate: m.gstRate ?? 18,
    otherCharges: Number(d.otherCharges) || 0,
    tdsPct: m.tdsPct ?? 0,
    roundOff: m.roundOff ?? false,
    notes: d.notes || "",
    terms: d.terms || "",
    declaration: d.declaration || "",
    copyLabel: d.copyLabel || "ORIGINAL FOR RECIPIENT",
    theme: (d as any).theme || (r.number ? "classic" : ""),
    amountPaid: Number(r.amount_paid) || 0,
    internalNotes: d.internalNotes || "",
    printedTemplateOverrides: m.printedTemplateOverrides,
  };
}

function toDoc(d: Draft, s: Partial<SettingsData>, frozen?: InvoiceRow | null) {
  const t = computeTotals({
    lines: d.lines,
    discountType: d.discountType || null,
    discountValue: d.discountValue,
    taxMode: d.taxMode,
    gstRate: d.gstRate,
    otherCharges: d.otherCharges,
    tdsPct: d.tdsPct,
    roundOff: d.roundOff,
    amountPaid: d.amountPaid,
  });
  const printed = resolvePrintedTemplates(d, s, !frozen?.number && d.status === "draft");
  const doc = buildDoc(
    {
      id: d.id,
      number: d.number || "DRAFT",
      status: (d.status === "draft" ? "DRAFT" : "GENERATED") as any,
      copyLabel: d.copyLabel,
      issueDate: d.issueDate,
      dueDate: d.dueDate,
      customerId: d.clientId,
      customerSnapshot: { ...d.customer, placeOfSupply: d.placeOfSupply },
      // Issued invoices keep the issuer / bank details they were issued with.
      issuerSnapshot: frozen?.number ? frozen.doc.issuerSnapshot : issuerSnapshot(s),
      bankSnapshot: frozen?.number ? frozen.doc.bankSnapshot : bankSnapshot(s),
      showShipping: d.showShipping,
      placeOfSupply: d.placeOfSupply,
      currency: d.currency,
      fxRate: d.fxRate,
      fxRateSource: d.fxSource,
      discountType: d.discountType || null,
      discountValue: d.discountValue || null,
      taxMode: d.taxMode,
      notes: printed.notes || null,
      terms: printed.terms || null,
      declaration: printed.declaration || null,
      lines: d.lines,
    },
    t
  );
  if ((d.originatingImport || frozen?.origin === "external") && !d.dueDate) doc.dueDate = "";
  (doc as any).internalNotes = d.internalNotes || null;
  (doc as any).theme = d.theme || (s as any).invoiceTheme || "classic";
  (doc as any).meta = { gstRate: d.gstRate, tdsPct: d.tdsPct, roundOff: d.roundOff, taxModeAuto: d.taxModeAuto, printedTemplateOverrides: d.printedTemplateOverrides } satisfies EditorMeta;
  return { doc, t };
}

/** Strong matches only. When the invoice quotes one project's exact fee, that beats a loose word match. */
function preTick(ms: ProjectMatch[]) {
  const fee = ms.filter((m) => /fee/.test(m.reason));
  return (fee.length ? [...fee, ...ms.filter((m) => !fee.includes(m) && m.score >= 0.75)] : ms.filter((m) => m.score >= 0.55)).map((m) => m.projectId);
}

// ─────────────────────────────────────────────── screen
type Tab = "invoices" | "services" | "settings";
type Filter = "all" | "draft" | "unpaid" | "paid" | "cancelled";

export const InvoicesScreen: React.FC = () => {
  useMoneyHidden();
  const { clients, projects, gates, pushToast, reloadFromCloud, viewer } = useStudioOS();
  const [tab, setTab] = useState<Tab>("invoices");
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [settings, setSettings] = useState<Partial<SettingsData>>({});
  const [nextNumber, setNextNumber] = useState(1);
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ draft: Draft; row: InvoiceRow | null; edit?: boolean } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [editKey, setEditKey] = useState(0);
  // Settings tab registers its save here so the header can save too (no scrolling to the bottom).
  const settingsSave = useRef<null | (() => Promise<void>)>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [billing, setBilling] = useState<Record<string, ClientBilling>>({});
  const [links, setLinks] = useState<Record<string, string[]>>({});
  const [financeRollup, setFinanceRollup] = useState<{ outstanding: number; overdue: number; toConfirm: number } | null>(null);
  const [allocSum, setAllocSum] = useState<Record<string, { bank: number; recorded: number; recordedCount: number }> | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const now = new Date();
      const fyStart = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
      const [inv, st, sv, bl, lk, al, rollup] = await Promise.all([
        listInvoices(), loadSettings(), listServices(), loadClientBilling().catch(() => ({})), listLinks().catch(() => ({})),
        listAllocationSummary().catch(() => null), moneySummary(fyStart).catch(() => null),
      ]);
      setFinanceRollup(rollup?.outstanding && rollup?.recorded_not_matched ? {
        outstanding: Number(rollup.outstanding.total_inr),
        overdue: Number(rollup.outstanding.overdue_count),
        toConfirm: Number(rollup.recorded_not_matched.count),
      } : null);
      setAllocSum(al);
      setBilling(bl);
      setLinks(lk);
      setRows(inv);
      setSettings(st.data);
      setNextNumber(st.next_number);
      setServices(sv);
      setError("");
    } catch (e: any) {
      setError(e?.message || "Could not load invoices.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const newDraft = useCallback(
    (opts: { projectId?: string; clientId?: string; preset?: "full" | "advance" | "balance" } = {}): Draft => {
      const project = projects.find((p) => p.id === opts.projectId);
      const clientId = opts.clientId || project?.client_id || "";
      const client = clients.find((c) => c.id === clientId);
      const remembered = clientId && !billing[clientId] ? rememberedCustomer(rows, clientId) : null;
      const customer = remembered || customerFromClient(client, billing[clientId]);
      const currency = project?.currency || (settings.defaultCurrency as string) || "INR";
      const issue = todayStr();
      const due = format(addDays(new Date(), Number(settings.paymentTermsDays ?? 7)), "yyyy-MM-dd");
      const pos = customer.placeOfSupply || "";
      const taxMode = resolveTaxMode({ country: customer.country, currency, placeOfSupply: pos, clientGstin: customer.gstin, issuerStateCode: settings.stateCode as string });
      const line = blankLine(settings);
      if (project) {
        const fee = Number(project.fee_amount) || 0;
        const part = opts.preset === "advance" ? 0.5 : opts.preset === "balance" ? 0.5 : 1;
        line.name = project.title + (opts.preset === "advance" ? " — 50% advance" : opts.preset === "balance" ? " — balance 50%" : "");
        line.description = opts.preset === "advance" ? "Advance to initiate production, as per agreed scope." : "";
        line.rate = Math.round(fee * part * 100) / 100;
      }
      return {
        number: null,
        status: "draft",
        clientId,
        projectIds: project ? [project.id] : [],
        issueDate: issue,
        dueDate: due,
        currency,
        fxRate: 1,
        fxSource: "identity",
        placeOfSupply: pos,
        customer,
        showShipping: false,
        lines: [line],
        discountType: "",
        discountValue: 0,
        taxMode,
        taxModeAuto: true,
        gstRate: Number(settings.defaultGstRate ?? 18),
        otherCharges: 0,
        tdsPct: 0,
        roundOff: currency === "INR",
        notes: (settings.notesTemplate as string) || "",
        terms: (settings.termsTemplate as string) || "",
        declaration: (settings.exportDeclaration as string) || "",
        copyLabel: "ORIGINAL FOR RECIPIENT",
        theme: (settings as any).invoiceTheme || "classic",
        amountPaid: 0,
        internalNotes: "",
      };
    },
    [clients, projects, rows, settings, billing]
  );

  const reviewImport = (parsed: ParsedInvoice, filename: string, sha256?: string) => {
    const base = newDraft({ clientId: parsed.clientId });
    const lines = parsed.lines.map((line, i) => ({ ...blankLine(settings), ...line, position: i + 1 }));
    const draft: Draft = {
      ...base, number: parsed.number || null, projectIds: parsed.projectIds,
      issueDate: parsed.issueDate, dueDate: parsed.dueDate, currency: parsed.currency,
      fxRate: parsed.fxRate || 0, fxSource: parsed.currency === "INR" ? "identity" : "manual",
      customer: { ...base.customer, ...(!parsed.clientId ? { country: "" } : {}), ...parsed.customer },
      lines: lines.length ? lines : [blankLine(settings)],
      taxMode: parsed.taxMode, taxModeAuto: false, gstRate: parsed.gstRate,
      discountType: parsed.discountType, discountValue: parsed.discountValue, otherCharges: parsed.otherCharges,
      roundOff: parsed.roundOff, tdsPct: parsed.tdsPct, notes: parsed.notes, terms: parsed.terms, declaration: parsed.declaration,
      placeOfSupply: parsed.placeOfSupply || base.placeOfSupply,
      printedTemplateOverrides: { notes: true, terms: true, declaration: true },
      originatingImport: { filename, sha256, printedTotal: parsed.printedTotal, warnings: parsed.warnings },
    };
    setImportOpen(false);
    setEditKey((k) => k + 1);
    setEditing({ draft, row: null });
  };

  // "Generate Invoice" buttons elsewhere leave an intent (optionally a project) for this screen.
  useEffect(() => {
    if (loading) return;
    try {
      const raw = sessionStorage.getItem(INVOICE_INTENT_KEY);
      if (!raw) return;
      sessionStorage.removeItem(INVOICE_INTENT_KEY);
      const intent = JSON.parse(raw);
      if (intent.invoiceId) {
        const r = rows.find((x) => x.id === intent.invoiceId);
        if (r) setEditing({ draft: draftFromRow(r, links), row: r });
      } else if (intent.preset === "open" && intent.projectId) {
        const mine = projectInvoices(intent.projectId, rows, links);
        const r = mine.find((x) => x.status !== "paid") || mine[0];
        if (r) setEditing({ draft: draftFromRow(r, links), row: r });
      } else setEditing({ draft: newDraft({ projectId: intent.projectId, preset: intent.preset }), row: null });
    } catch {
      /* ignore */
    }
  }, [loading, rows, newDraft]);

  // MCP blueprints open the existing owner-only editor, never a public invoice URL.
  useEffect(() => {
    if (loading) return;
    const p = new URLSearchParams(window.location.search);
    if (p.get("tab") === "settings") setTab("settings");
    const invoice = p.get("invoice");
    if (!isInvoiceId(invoice)) return;
    let active = true;
    void getInvoice(invoice).then((row) => {
      if (active && row) setEditing({ draft: draftFromRow(row, links), row });
    }).catch(() => { if (active) pushToast("Couldn't open the requested invoice.", "warn"); });
    return () => { active = false; };
  // Run only when initial invoice data is loaded; do not reopen after closing or refreshing the editor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // 50% advance → 50% on delivery: which projects are missing a step.
  const [auditOpen, setAuditOpen] = useState(false);
  const demoClients = useMemo(() => new Set(clients.filter((c) => c.is_demo).map((c) => c.id)), [clients]);
  const audit = useMemo(() => loading ? [] : billingChecks(projects, rows, links, gates, demoClients), [loading, projects, rows, links, gates, demoClients]);
  const fy = financialYear();
  const stats = useMemo(() => {
    const { open, overdue, toConfirm } = financeBadges<InvoiceRow>(rows, allocSum || {}, demoClients);
    const converted = (r: InvoiceRow, amount: number) => amount * (r.currency === "INR" ? 1 : Number(r.fx_rate) || 1);
    const real = rows.filter((r) => !r.client_id || !demoClients.has(r.client_id));
    return {
      outstanding: open.reduce((amount, r) => amount + converted(r, Number(r.amount_payable)), 0),
      overdue: overdue.length,
      toConfirm,
      paidFy: real.filter((r) => r.kind === "tax_invoice" && r.financial_year === fy && r.status !== "cancelled" && r.status !== "draft").reduce((amount, r) => amount + converted(r, Number(r.amount_paid)), 0),
      drafts: real.filter((r) => r.status === "draft").length,
    };
  }, [rows, fy, allocSum, demoClients]);

  const clientName = (id: string | null) => {
    const c = clients.find((x) => x.id === id);
    return c ? c.organisation || c.name : "";
  };
  const list = rows.filter((r) => {
    const s = statusOf(r);
    if (filter === "draft" && s !== "draft") return false;
    if (filter === "unpaid" && !["issued", "shared", "overdue", "partly_paid"].includes(s)) return false;
    if (filter === "paid" && s !== "paid") return false;
    if (filter === "cancelled" && s !== "cancelled") return false;
    const n = q.trim().toLowerCase();
    if (!n) return true;
    const c = r.doc?.customerSnapshot as Record<string, string> | undefined;
    return [r.number, clientName(r.client_id), c?.displayName, c?.companyName, ...(r.doc?.lines || []).map((l) => l.name)].some((v) => (v || "").toLowerCase().includes(n));
  });

  if (editing) {
    return (
      <ScreenTransition id={`editor-${editing.row?.id || editKey}`}>
      <InvoiceEditor
        key={editing.row?.id || `new-${editKey}`}
        initial={editing.draft}
        row={editing.row}
        startEditing={!!editing.edit}
        settings={settings}
        services={services}
        clients={clients}
        projects={projects}
        allRows={rows}
        billing={billing}
        onClose={() => {
          setEditing(null);
          void refresh();
        }}
        onSaved={(row) => {
          setRows((prev) => [row, ...prev.filter((x) => x.id !== row.id)]);
          void listLinks().then((lk) => {
            setLinks(lk);
            setEditing({ draft: draftFromRow(row, lk), row });
          });
          void reloadFromCloud();
        }}
        onDuplicate={(draft) => {
          setEditKey((k) => k + 1);
          setEditing({ draft, row: null });
        }}
        pushToast={pushToast}
      />
      </ScreenTransition>
    );
  }

  return (
    <ScreenTransition id="list">
    <div className="space-y-6 w-full">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="sos-display text-[32px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Invoices</h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            GST invoices in the studio's format. Next number: <b>{loading ? "—" : previewNumber(settings, nextNumber)}</b>
          </p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <Pills id="inv-tabs" value={tab} onChange={setTab} options={[{ id: "invoices", label: "Invoices" }, { id: "services", label: "Services" }, { id: "settings", label: "Settings" }]} />
          {tab === "settings" && (
            <Btn
              tone="primary"
              icon={savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              disabled={savingSettings}
              onClick={async () => {
                if (!settingsSave.current) return;
                setSavingSettings(true);
                try {
                  await settingsSave.current();
                } finally {
                  setSavingSettings(false);
                }
              }}
            >
              Save settings
            </Btn>
          )}
          {tab === "invoices" && viewer.isOwner && (
            <Btn icon={<Upload className="w-4 h-4" />} disabled={loading || !!error} onClick={() => setImportOpen(true)}>Import invoice</Btn>
          )}
          <Btn tone={tab === "invoices" ? "primary" : "soft"} disabled={loading || !!error} icon={<Plus className="w-4 h-4" />} onClick={() => setEditing({ draft: newDraft(), row: null })}>
            New invoice
          </Btn>
        </div>
      </div>

      <AnimatePresence>
        {importOpen && <InvoiceImportDialog
          close={() => setImportOpen(false)}
          analyze={(text) => analyzeInvoice(text, clients, projects, billing)}
          onReview={reviewImport}
        />}
      </AnimatePresence>
      {tab==="invoices" && <TransferQueue invoices={rows} refresh={refresh}/>}
      {error && (
        <div className="sos-card p-4 text-[14px]" style={{ color: "#B42318" }}>
          {error} {/relation|does not exist/i.test(error) ? "— the invoicing tables need the latest database migration." : ""}
        </div>
      )}
      {loading && (
        <div className="sos-card p-10 flex justify-center" style={{ color: "var(--sos-text-3)" }}>
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      )}

      {!loading && (
      <ScreenTransition id={tab}>
      {tab === "invoices" && (
        <div className="space-y-6">
          <div className="sos-figures grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { label: "Outstanding", money: true, value: privateMoney(money(financeRollup?.outstanding ?? stats.outstanding, "INR")), sub: "open tax invoices · excludes demo" },
              { label: "Overdue", value: String(financeRollup?.overdue ?? stats.overdue), sub: "balance past due, incl. part-paid" },
              { label: `Received FY ${fy}`, money: true, value: privateMoney(money(stats.paidFy, "INR")), sub: "recorded against invoices, not bank receipts" },
              { label: "To confirm", value: financeRollup || allocSum ? String(financeRollup?.toConfirm ?? stats.toConfirm) : "—", sub: "recorded payments not matched to bank" },
              { label: "Drafts", value: String(stats.drafts), sub: "not issued yet" },
            ].map((s) => (
              <div key={s.label} className="sos-card p-4">
                <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>{s.label}</p>
                <p className="text-[22px] font-semibold sos-tabular flex items-center gap-1.5" style={{ color: "var(--sos-text-1)" }}>{s.value}{(s as any).money && <MoneyEye />}</p>
                <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>{s.sub}</p>
              </div>
            ))}
          </div>

          {audit.length > 0 && (
            <div className="sos-card p-4 md:p-5">
              <button type="button" onClick={() => setAuditOpen((v) => !v)} className="w-full flex items-center justify-between gap-3 text-left">
                <span>
                  <span className="block text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Billing check · {audit.length} project{audit.length > 1 ? "s" : ""} need{audit.length > 1 ? "" : "s"} attention</span>
                  <span className="block text-[12px]" style={{ color: "var(--sos-text-3)" }}>Rule: 50% advance before production, 50% balance on final delivery. {audit.filter((x) => x.b.tone === "danger").length ? `${audit.filter((x) => x.b.tone === "danger").length} urgent.` : ""}</span>
                </span>
                <ChevronDown className={`w-4 h-4 transition-transform ${auditOpen ? "rotate-180" : ""}`} style={{ color: "var(--sos-text-3)" }} />
              </button>
              {auditOpen && (
                <div className="mt-3 divide-y" style={{ borderColor: "var(--sos-border)" }}>
                  {audit.map(({ p, b }) => (
                    <div key={p.id} className="flex flex-wrap items-center gap-3 py-2.5" style={{ borderColor: "var(--sos-border)" }}>
                      <span className="w-[70px] text-[13px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{p.code}</span>
                      <span className="flex-1 min-w-[160px]">
                        <span className="block text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{p.title}</span>
                        <span className="block text-[12px]" style={{ color: "var(--sos-text-3)" }}>{b.hint}</span>
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold" style={{ background: BILLING_TONE[b.tone].bg, color: BILLING_TONE[b.tone].text }}>{b.label}</span>
                      {b.action && (
                        <Btn
                          tone={b.action.preset === "open" ? "ghost" : "primary"}
                          onClick={() => {
                            if (b.action!.preset === "open") {
                              const r = b.invoices.find((x) => x.status !== "paid") || b.invoices[0];
                              if (r) setEditing({ draft: draftFromRow(r, links), row: r });
                            } else setEditing({ draft: newDraft({ projectId: p.id, preset: b.action!.preset as any }), row: null });
                          }}
                        >
                          {b.action.label}
                        </Btn>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pills id="inv-filter" value={filter} onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "draft", label: "Drafts" }, { id: "unpaid", label: "Unpaid" }, { id: "paid", label: "Paid" }, { id: "cancelled", label: "Cancelled" }]} />
            <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 lg:w-auto">
              <Btn className="shrink-0" icon={<Sparkles className="w-4 h-4" />} onClick={() => setAutoOpen(true)}>Auto-link projects</Btn>
              <label className="relative min-w-0 max-w-full flex-[1_1_15rem] lg:w-[260px] lg:flex-none">
                <Search aria-hidden="true" className="pointer-events-none w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
                <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invoices by number, client or item" placeholder="Number, client, item" className="h-10 w-full min-w-0 pl-9 pr-3 rounded-full border text-[14px]" style={inputStyle} />
              </label>
            </div>
          </div>
          <AnimatePresence>
          {autoOpen && (
            <AutoLinkModal
              rows={rows}
              links={links}
              projects={projects}
              onClose={() => setAutoOpen(false)}
              onDone={async (n) => {
                setAutoOpen(false);
                await refresh();
                await reloadFromCloud();
                pushToast(`Linked ${n} invoice${n === 1 ? "" : "s"} to projects. Money is updated.`, "success");
              }}
            />
          )}
          </AnimatePresence>

          <div className="sos-card overflow-hidden">
            {list.length === 0 ? (
              <div className="p-10 text-center">
                <FileText className="w-6 h-6 mx-auto mb-2" style={{ color: "var(--sos-text-3)" }} />
                <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No invoices here yet.</p>
                <p className="text-[13px] mb-3" style={{ color: "var(--sos-text-3)" }}>{q.trim() || filter !== "all" ? "No invoice matches these filters." : "Create a draft, or open a project to use its billing details."}</p>
                {q.trim() || filter !== "all" ? <Btn onClick={() => { setQ(""); setFilter("all"); }}>Clear filters</Btn> : <Btn disabled={!!error} onClick={() => setEditing({ draft: newDraft(), row: null })}>Create a draft</Btn>}
              </div>
            ) : (
              <div className="divide-y sos-rows" style={{ borderColor: "var(--sos-border)" }}>
                {list.map((r, ri) => {
                  const c = (r.doc?.customerSnapshot || {}) as Record<string, string>;
                  const linked = (links[r.id] || (r.project_id ? [r.project_id] : [])).map((id) => projects.find((p) => p.id === id)).filter(Boolean) as StudioProject[];
                  const proj = linked[0];
                  return (
                    <div
                      key={r.id}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && setEditing({ draft: draftFromRow(r, links), row: r })}
                      onClick={() => setEditing({ draft: draftFromRow(r, links), row: r })}
                      style={{ ["--i" as any]: Math.min(ri, 14) }}
                      className="sos-row group w-full text-left px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-1 cursor-pointer"
                    >
                      <span className="w-[120px]">
                        <span className="block font-semibold sos-tabular text-[14px]" style={{ color: "var(--sos-text-1)" }}>{r.number || "Draft"}</span>
                        <span className="flex flex-wrap gap-1 mt-0.5">
                          {r.origin === "external" && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold" style={{ background: "#E8F0FF", color: "#1D4FD8" }} title="Raised outside Studio OS; registered in Money">External</span>}
                          {(allocSum?.[r.id]?.bank || 0) > 0 && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold" style={{ background: "#E7F7EE", color: "#17663F" }} title="Money matched from a bank receipt">Bank ✓</span>}
                          {(allocSum?.[r.id]?.recorded || 0) > 0 && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold" style={{ background: "#FFF1E6", color: "#9A3412" }} title="Recorded on the invoice, not matched to a bank receipt yet">To confirm</span>}
                          {r.tds_withheld != null && Number(r.tds_withheld) > 0 && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} title="Client deducted TDS">TDS</span>}
                        </span>
                      </span>
                      <span className="flex-1 min-w-[180px]">
                        <span className="block text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{c.companyName || c.displayName || clientName(r.client_id) || "—"}</span>
                        <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{proj ? `${linked.map((p) => p.code).join(" + ")} · ${linked.length > 1 ? `${linked.length} projects` : proj.title}` : `Not linked · ${r.doc?.lines?.[0]?.name || ""}`}</span>
                      </span>
                      <span className="text-[13px] w-[110px]" style={{ color: "var(--sos-text-2)" }}>{fmtDate(r.issue_date)}</span>
                      <span className="text-[14px] font-semibold sos-tabular w-[150px] text-right" style={{ color: "var(--sos-text-1)" }}><PrivateAmount text={money(r.total, r.currency)} /></span>
                      <span className="w-[150px] text-right"><StatusButton row={r} onChanged={async (x) => { pushToast(`${x.number || "Invoice"} → ${(STATUS[statusOf(x)] || STATUS.draft).label}`, "success"); await refresh(); await reloadFromCloud(); }} onError={(m) => pushToast(m, "warn")} /></span>
                      <span className="flex items-center gap-1 opacity-60 group-hover:opacity-100 transition-opacity">
                        <button type="button" aria-label={`Edit ${r.number || "draft"}`} title="Edit" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }}
                          onClick={(e) => { e.stopPropagation(); setEditing({ draft: draftFromRow(r, links), row: r, edit: true }); }}>
                          <Pencil className="w-4 h-4" />
                        </button>
                        <StudioActionOverflow label={"More actions for " + (r.number || "draft")} actions={[
                          { label: "Delete permanently", tone: "danger", hint: r.number ? "Cancel instead to retain numbering and history." : "Remove this draft and its links.", run: async () => {
                            if (!await confirmInvoiceRemoval(r)) return;
                            try {
                              await deleteInvoice(r);
                              const logged = await logStudioDestruction(viewer.name, "payment", r.id, "invoice_deleted");
                              await refresh(); await reloadFromCloud();
                              pushToast(logged ? (r.number || "Draft") + " deleted." : "Invoice deleted, but the audit entry could not be saved.", logged ? "success" : "warn");
                            } catch (x: any) { pushToast(x?.message || "Delete failed.", "warn"); }
                          } },
                        ]} />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "services" && <ServicesPanel services={services} settings={settings} onChanged={refresh} pushToast={pushToast} />}
      {tab === "settings" && (
        <SettingsPanel
          settings={settings}
          nextNumber={nextNumber}
          issuedCount={rows.filter((r) => r.number).length}
          saveRef={settingsSave}
          onSaved={async (s, n) => {
            await saveSettings(s, n);
            await refresh();
            pushToast("Invoice settings saved.", "success");
          }}
        />
      )}
      </ScreenTransition>
      )}
    </div>
    </ScreenTransition>
  );
};

const InvoiceImportDialog: React.FC<{
  close: () => void;
  analyze: (text: string) => ParsedInvoice;
  onReview: (parsed: ParsedInvoice, name: string, hash?: string) => void;
}> = ({ close, analyze, onReview }) => {
  const [file, setFile] = useState<File | undefined>();
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const read = async (manual = false) => {
    setError("");
    setBusy("Reading invoice…");
    try {
      const digest = file && await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hash = digest ? Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") : undefined;
      let text = pasted.trim();
      if (!manual && !text && file) {
        const { readInvoiceFile } = await import("../../invoicing/readInvoiceFile");
        text = await readInvoiceFile(file, setBusy);
      }
      if (!manual && !text.trim()) throw new Error("No text was read. Paste the invoice text or open a blank import to enter it manually.");
      onReview(analyze(text), file?.name || (manual ? "Manual entry" : "Pasted invoice text"), hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the invoice. Paste its text to continue.");
    } finally { setBusy(""); }
  };
  return <Modal onClose={() => !busy && close()} className="max-w-xl max-h-[90vh] overflow-y-auto p-5 md:p-6 space-y-4">
    <div role="dialog" aria-modal="true" aria-labelledby="invoice-import-title" className="space-y-4">
      <div className="flex justify-between items-start gap-3">
        <div><h2 id="invoice-import-title" className="sos-display text-xl font-semibold">Import an existing invoice</h2>
          <p className="text-sm" style={{color:"var(--sos-text-2)"}}>Review the detected fields before keeping the original invoice number. Nothing is sent to the client.</p></div>
        <Btn tone="ghost" onClick={close} disabled={!!busy} aria-label="Close import" icon={<X className="w-4 h-4" />} />
      </div>
      <Field label="Invoice file" hint="One PDF or JPG, PNG, or WebP up to 20 MB. Text and scans are read locally in your browser.">
        <input type="file" aria-label="Invoice file" accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={!!busy} className="w-full text-sm" onChange={e=>{
          const next=e.target.files?.[0];
          if (next && next.size>20*1024*1024) {setError("Choose a file under 20 MB.");setFile(undefined);return;}
          setFile(next);setError("");
        }} />
      </Field>
      <Field label="Or paste invoice text" hint="Useful if the document layout or scan is hard to read.">
        <textarea aria-label="Invoice text" className={areaCls} style={inputStyle} value={pasted} maxLength={60000} rows={4} disabled={!!busy} onChange={e=>setPasted(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {busy && <p role="status" className="text-sm">{busy}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Btn onClick={() => void read(true)} disabled={!!busy}>Enter manually</Btn>
        <Btn tone="primary" onClick={() => void read()} disabled={!!busy||(!file&&!pasted.trim())}>Detect &amp; review</Btn>
      </div>
    </div>
  </Modal>;
};

// ─────────────────────────────────────────────── editor
const InvoiceEditor: React.FC<{
  initial: Draft;
  row: InvoiceRow | null;
  startEditing?: boolean;
  settings: Partial<SettingsData>;
  services: ServiceRow[];
  clients: StudioClient[];
  projects: StudioProject[];
  allRows: InvoiceRow[];
  billing: Record<string, ClientBilling>;
  onClose: () => void;
  onSaved: (row: InvoiceRow) => void;
  onDuplicate: (d: Draft) => void;
  pushToast: (m: string, t?: "success" | "info" | "warn") => void;
}> = ({ initial, row, startEditing, settings, services, clients, projects, allRows, billing, onClose, onSaved, onDuplicate, pushToast }) => {
  const { viewer } = useStudioOS();
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState("");
  const [dirty, setDirty] = useState(!!initial.originatingImport);
  const [previewUrl, setPreviewUrl] = useState("");
  const [allocs, setAllocs] = useState<InvoiceAllocation[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const issued = !!row?.number;
  const [unlocked, setUnlocked] = useState(!!startEditing && issued);
  const locked = issued && !unlocked; // issued invoices open read-only; Edit unlocks them
  const cancelled = row?.status === "cancelled";

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((p) => ({ ...p, [k]: v }));
    setDirty(true);
  };
  const setPrintedTemplate = (key: PrintedTemplateKey, value: string) => {
    setD((p) => ({ ...p, [key]: value, printedTemplateOverrides: { ...p.printedTemplateOverrides, [key]: true } }));
    setDirty(true);
  };
  const setCustomer = (k: string, v: string) => {
    setD((p) => ({ ...p, customer: { ...p.customer, [k]: v } }));
    setDirty(true);
  };
  const setLine = (i: number, patch: Partial<InvoiceLineData>) => {
    setD((p) => ({ ...p, lines: p.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
    setDirty(true);
  };

  // Auto tax mode follows the client's country, currency, GSTIN and place of supply.
  useEffect(() => {
    if (!d.taxModeAuto || locked) return;
    const m = resolveTaxMode({ country: d.customer.country, currency: d.currency, placeOfSupply: d.placeOfSupply, clientGstin: d.customer.gstin, issuerStateCode: settings.stateCode as string });
    if (m !== d.taxMode) setD((p) => ({ ...p, taxMode: m }));
  }, [d.taxModeAuto, d.customer.country, d.customer.gstin, d.currency, d.placeOfSupply, locked, settings.stateCode, d.taxMode]);

  // Live FX for foreign-currency invoices (for INR reporting; the PDF prints the billed currency).
  useEffect(() => {
    if (locked || d.originatingImport || row?.origin === "external") return;
    let on = true;
    fetchFxRate(d.currency).then((r) => on && setD((p) => (p.currency === d.currency ? { ...p, fxRate: r.rate, fxSource: r.source } : p)));
    return () => {
      on = false;
    };
  }, [d.currency, locked, !!d.originatingImport, row?.origin]);

  useEffect(() => {
    if (row?.id && row.number) listInvoiceAllocations(row.id).then(setAllocs).catch(() => {});
  }, [row?.id, row?.number]);

  const { doc, t } = useMemo(() => toDoc(d, settings, row), [d, settings, row]);
  // A recorded deduction supersedes the invoiced estimate for display only.
  // Zero is an explicit override; null falls back to the printed invoice figure.
  const displayedTds = Number(row?.tds_withheld ?? (locked ? row?.doc?.tdsAmount : undefined) ?? t.tdsAmount);
  const displayedPayable = Math.max(0, Math.round((t.total - displayedTds - t.amountPaid) * 100) / 100);
  const previewDoc = useMemo(
    () => displayedTds === Number(doc.tdsAmount) ? doc : { ...doc, tdsAmount: displayedTds },
    [doc, displayedTds],
  );

  // Live preview of the real PDF (debounced).
  const previewTimer = useRef<number | null>(null);
  useEffect(() => {
    let active = true;
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(async () => {
      try {
        const { renderInvoicePdf } = await loadPdf();
        const blob = await renderInvoicePdf(previewDoc, settings);
        if (!active) return;
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      } catch (e) {
        console.warn("Preview failed", e);
      }
    }, 650);
    return () => {
      active = false;
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
    };
  }, [previewDoc, settings]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const rowPayload = (): Partial<InvoiceRow> => ({
    id: row?.id,
    client_id: d.clientId || null,
    project_id: d.projectIds[0] || null,
    issue_date: d.issueDate,
    due_date: d.dueDate || null,
    currency: d.currency,
    fx_rate: d.fxRate,
    total: t.total,
    amount_payable: t.amountPayable,
    total_in_base: Math.round(t.total * d.fxRate * 100) / 100,
    amount_paid: t.amountPaid,
    doc: doc as any,
  });

  const validate = () => {
    if (!d.customer.displayName && !d.customer.companyName) return "Add the client's name.";
    if (!d.lines.length || d.lines.every((l) => !l.name.trim())) return "Add at least one line item.";
    if (d.lines.some((l) => l.name.trim() && !(Number(l.rate) > 0))) return "Every line needs a rate.";
    if (d.dueDate && d.dueDate < d.issueDate) return "Due date is before the invoice date.";
    if (d.taxMode !== "EXPORT_LUT" && d.taxMode !== "NONE" && d.customer.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/i.test(d.customer.gstin)) return "The client GSTIN doesn't look valid (15 characters, e.g. 07ABCDE1234F1Z5).";
    return "";
  };

  const saveImported = async () => {
    const imp = d.originatingImport;
    if (!imp || busy) return;
    const number = (d.number || "").trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N}./_() -]{0,79}$/u.test(number) || !/\d/.test(number)) return pushToast("Enter the original invoice number, including its digits.", "warn");
    if (allRows.some(r => r.number?.trim().toLowerCase() === number.toLowerCase())) return pushToast(`Invoice ${number} already exists. Open that record instead.`, "warn");
    if (!d.clientId) return pushToast("Select the billing client.", "warn");
    if (!d.issueDate || !CURRENCIES.some(c=>c===d.currency) || !Number.isFinite(d.fxRate) || !(d.fxRate > 0)) return pushToast("Confirm invoice date, currency and exchange rate.", "warn");
    if (!d.lines.length || d.lines.some(l=>!l.name.trim() || !(l.quantity>0) || !(l.rate>0)) || !(t.total>0)) return pushToast("Review all line items and the invoice total.", "warn");
    const err = validate();
    if (err) return pushToast(err,"warn");
    if (!imp.printedTotal || Math.abs(t.total-imp.printedTotal)>0.009) return pushToast("Enter the original printed total and reconcile it with the calculated total before importing.","warn");
    setBusy("Importing…");
    try {
      const saved = await importInvoiceDocument({...rowPayload(),number,sha256:imp.sha256},d.projectIds);
      setDirty(false);
      setD(draftFromRow(saved, { [saved.id]: d.projectIds }));
      onSaved(saved);
      pushToast(`Imported ${saved.number}. No payment recorded or client notified.`, "success");
    } catch(e) {
      pushToast(e instanceof Error ? e.message : "Import failed. No invoice was saved.", "warn");
    } finally {setBusy("");}
  };

  const saveDraft = async () => {
    const err = validate();
    if (err && d.lines.some((l) => l.name)) {
      /* drafts may be incomplete; only warn */
    }
    setBusy("Saving…");
    try {
      const saved = await saveInvoice({ ...rowPayload(), status: "draft" });
      await setInvoiceProjects(saved, d.projectIds).catch((x) => pushToast(`Saved, but linking projects failed: ${x?.message || "error"}`, "warn"));
      setDirty(false);
      onSaved(saved);
      pushToast("Draft saved.", "success");
    } catch (e: any) {
      pushToast(e?.message || "Save failed.", "warn");
    } finally {
      setBusy("");
    }
  };

  /** Save edits to an issued invoice (keeps its number). */
  const saveChanges = async () => {
    const err = validate();
    if (err) return pushToast(err, "warn");
    if (!row) return;
    setBusy("Saving…");
    try {
      const { status, ...payload } = rowPayload() as any;
      const paidDue = Math.max(0, t.total - t.tdsAmount);
      const newStatus = row.status === "cancelled" ? "cancelled" : t.amountPaid >= paidDue - 0.5 && t.amountPaid > 0 ? "paid" : t.amountPaid > 0 ? "partly_paid" : "issued";
      let saved = await saveInvoice({ ...payload, status: newStatus });
      saved = await setInvoiceProjects(saved, d.projectIds).catch(() => saved);
      await syncToPayments(saved).catch(() => {});
      setDirty(false);
      setUnlocked(false);
      onSaved(saved);
      pushToast(`${saved.number} updated.`, "success");
    } catch (e: any) {
      pushToast(e?.message || "Save failed.", "warn");
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    if (!row?.id) return;
    if (!await confirmInvoiceRemoval(row)) return;
    setBusy("Deleting…");
    try {
      await deleteInvoice(row);
      const logged = await logStudioDestruction(viewer.name, "payment", row.id, "invoice_deleted");
      pushToast(logged ? (row.number || "Draft") + " deleted." : "Invoice deleted, but the audit entry could not be saved.", logged ? "success" : "warn");
      onClose();
    } catch (e: any) {
      pushToast(e?.message || "Delete failed.", "warn");
      setBusy("");
    }
  };

  const issue = async () => {
    const err = validate();
    if (err) return pushToast(err, "warn");
    if (!await askConfirm("Issue this invoice?\n\nIt gets the next invoice number and is then locked. A mistake after issuing is fixed by cancelling it and issuing a corrected copy.")) return;
    setBusy("Issuing…");
    try {
      const saved = await saveInvoice({ ...rowPayload(), status: "draft" });
      let done = await issueInvoice(saved.id);
      try {
        done = await setInvoiceProjects(done, d.projectIds);
      } catch (x: any) {
        pushToast(`Issued, but linking projects failed: ${x?.message || "error"}`, "warn");
      }
      if (d.clientId) {
        const c = d.customer;
        await saveClientBilling(d.clientId, { gstin: c.gstin, pan: c.pan, billingAddress: c.billingAddress, shippingAddress: c.shippingAddress, placeOfSupply: d.placeOfSupply, country: c.country, companyName: c.companyName }).catch(() => {});
      }
      setDirty(false);
      onSaved(done);
      pushToast(`Issued ${done.number}.`, "success");
    } catch (e: any) {
      pushToast(e?.message || "Issue failed.", "warn");
    } finally {
      setBusy("");
    }
  };

  const update = async (patch: Partial<InvoiceRow>, msg: string) => {
    if (!row) return;
    setBusy("Saving…");
    try {
      const saved = await saveInvoice({ id: row.id, ...patch });
      await syncToPayments(saved).catch(() => {});
      onSaved(saved);
      pushToast(msg, "success");
    } catch (e: any) {
      pushToast(e?.message || "Failed.", "warn");
    } finally {
      setBusy("");
    }
  };

  const share = async (notify: boolean) => {
    if (!row) return;
    if (notify && !await askConfirm("Share and notify?\n\nThe client gets an email with the invoice link, and their portal rings.")) return;
    setBusy(notify ? "Sending…" : "Sharing…");
    try {
      // Not linked yet? Link the projects detected from the invoice so it shows in those project panels.
      let ids = d.projectIds;
      let base = row;
      if (!ids.length) {
        const pick = preTick(detectProjects(doc, d.clientId || null, projects as any));
        if (pick.length) {
          base = await setInvoiceProjects(row, pick);
          ids = pick;
          setD((p) => ({ ...p, projectIds: pick }));
        }
      }
      const res = await shareInvoice(base.id, notify);
      const fresh = await saveInvoice({ id: row.id });
      await syncToPayments(fresh).catch(() => {});
      onSaved(fresh);
      if (res.warning) pushToast(res.warning, "warn");
      else if (notify) pushToast(`Emailed ${res.emailed.join(", ")}${res.rung ? " and rang their portal" : ""}.`, "success");
      else pushToast(ids.length ? `Shared silently — it's in their portal${ids !== d.projectIds ? ` (linked to ${ids.map((id) => projects.find((p) => p.id === id)?.code).join(", ")})` : ""}, no email or ring.` : "Shared — it's under All invoices in their portal. Link a project to show it in a project panel too.", "success");
    } catch (e: any) {
      pushToast(e?.message || "Share failed.", "warn");
    } finally {
      setBusy("");
    }
  };
  const unshare = () => update({ shared_with_client: false }, "Hidden from the client portal.");
  const cancel = async () => {
    const reason = await askPrompt("Reason for cancelling this invoice? (kept on record)");
    if (!reason) return;
    await update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: reason, shared_with_client: false }, "Invoice cancelled. Its number stays on record.");
  };
  const duplicate = () => {
    const copy: Draft = { ...d, id: undefined, number: null, status: "draft", originatingImport: undefined, issueDate: todayStr(), dueDate: format(addDays(new Date(), Number(settings.paymentTermsDays ?? 7)), "yyyy-MM-dd"), amountPaid: 0, lines: d.lines.map((l) => ({ ...l, id: crypto.randomUUID() })) };
    onDuplicate(copy);
    pushToast("Copied into a new draft. Save or issue it.", "info");
  };

  const recordPayment = async (p: { amount: number; paid_on: string; method: string; reference: string }) => {
    if (!row) return;
    setBusy("Recording…");
    try {
      await recordInvoicePayment(row, p);
      await afterPayments();
      pushToast("Payment recorded. Match it to the bank receipt in Money when it arrives.", "success");
    } catch (e: any) {
      pushToast(e?.message || "Failed.", "warn");
    } finally {
      setBusy("");
    }
  };
  /** Re-reads the invoice and its payments; paid amount and status are worked out by the database. */
  const afterPayments = async () => {
    if (!row) return;
    const [list, fresh] = await Promise.all([listInvoiceAllocations(row.id), getInvoice(row.id)]);
    setAllocs(list);
    await syncToPayments(fresh).catch(() => {});
    setD((p) => ({ ...p, amountPaid: Number(fresh.amount_paid || 0) }));
    onSaved(fresh);
  };

  const download = async () => {
    setBusy("Preparing PDF…");
    try {
      const { downloadInvoicePdf } = await loadPdf();
      await downloadInvoicePdf(previewDoc, settings);
    } finally {
      setBusy("");
    }
  };

  const link = row?.public_token ? shareUrl(row.public_token) : "";
  const customerEmail = d.customer.email;
  const invoiceShareText = encodeURIComponent(`Hi ${d.customer.displayName || ""}, here is invoice ${row?.number || ""} from ${settings.tradeName || "The Chanting Studio"} for ${money(t.total, d.currency)}: ${link}`);

  const pickClient = (id: string) => {
    const c = clients.find((x) => x.id === id);
    const remembered = billing[id] ? null : rememberedCustomer(allRows, id);
    if (d.originatingImport) {
      setD((p) => ({ ...p, clientId: id, customer: { ...(remembered || customerFromClient(c, billing[id])), ...Object.fromEntries(Object.entries(p.customer).filter(([,v])=>typeof v === "string" && v.trim())) }, projectIds: p.projectIds.filter(pid=>projects.find(x=>x.id===pid)?.client_id===id) }));
      setDirty(true);
      return;
    }
    setD((p) => ({ ...p, clientId: id, customer: remembered || customerFromClient(c, billing[id]), placeOfSupply: (remembered?.placeOfSupply as string) || p.placeOfSupply, projectIds: p.projectIds.filter((pid) => projects.find((x) => x.id === pid)?.client_id === id) }));
    setDirty(true);
  };

  return (
    <div className="space-y-5 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Btn tone="ghost" icon={<X className="w-4 h-4" />} onClick={async () => (!dirty || await askConfirm("Discard unsaved changes?")) && onClose()}>
            Close
          </Btn>
          <div>
            <h1 className="sos-display text-[26px] font-semibold flex items-center gap-3" style={{ color: "var(--sos-text-1)" }}>
              {row?.number || (d.originatingImport ? "Review invoice import" : "New invoice")} {row && (row.number ? <StatusButton row={row} onChanged={(x) => { onSaved(x); setD((p) => ({ ...p, amountPaid: Number(x.amount_paid) || 0 })); pushToast(`Status → ${(STATUS[statusOf(x)] || STATUS.draft).label}`, "success"); }} onError={(m) => pushToast(m, "warn")} /> : <Chip s={statusOf(row)} row={row} />)}
            </h1>
            <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
              {issued ? `Issued ${fmtDate(row?.issue_date)}${unlocked ? " · editing — the number stays the same" : ""}${row?.viewed_at ? ` · client opened ${fmtDate(row.viewed_at.slice(0, 10))}` : ""}` : d.originatingImport ? "Review against the original before saving. No new number or notification." : "Draft — not numbered until you issue it."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {busy && (
            <span className="inline-flex items-center gap-1.5 text-[13px]" style={{ color: "var(--sos-text-3)" }}>
              <Loader2 className="w-4 h-4 animate-spin" /> {busy}
            </span>
          )}
          <Btn icon={<Download className="w-4 h-4" />} onClick={download} disabled={!!busy}>PDF</Btn>
          {d.originatingImport && <Btn tone="primary" icon={<Save className="w-4 h-4" />} onClick={saveImported} disabled={!!busy}>Save imported invoice</Btn>}
          {!issued && !d.originatingImport && (
            <>
              <Btn icon={<Save className="w-4 h-4" />} onClick={saveDraft} disabled={!!busy}>Save draft</Btn>
              <Btn tone="primary" icon={<Check className="w-4 h-4" />} onClick={issue} disabled={!!busy}>Issue invoice</Btn>
            </>
          )}
          {issued && !cancelled && (
            <>
              {row?.shared_with_client ? (
                <>
                  <Btn onClick={unshare} disabled={!!busy}>Hide from portal</Btn>
                  <Btn icon={<Mail className="w-4 h-4" />} onClick={() => share(true)} disabled={!!busy} title="Email and ring again">Send reminder</Btn>
                </>
              ) : (
                <>
                  <Btn icon={<Link2 className="w-4 h-4" />} onClick={() => share(false)} disabled={!!busy} title="Shows in their portal. No email, no notification.">Share silently</Btn>
                  <Btn tone="primary" icon={<Mail className="w-4 h-4" />} onClick={() => share(true)} disabled={!!busy} title="Shows in their portal, rings their portal bell and emails them the invoice.">Share &amp; notify</Btn>
                </>
              )}
            </>
          )}
          {issued && !unlocked && <Btn icon={<Pencil className="w-4 h-4" />} onClick={() => setUnlocked(true)}>Edit</Btn>}
          {issued && unlocked && (
            <>
              <Btn tone="ghost" onClick={() => { setD(initial); setUnlocked(false); setDirty(false); }}>Discard</Btn>
              <Btn tone="primary" icon={<Save className="w-4 h-4" />} onClick={saveChanges} disabled={!!busy}>Save changes</Btn>
            </>
          )}
          {issued && <Btn icon={<Copy className="w-4 h-4" />} onClick={duplicate}>Duplicate</Btn>}
          {row?.id && !busy && (
            <StudioActionOverflow label={"More actions for " + (row.number || "draft")} actions={[
              ...(issued && !cancelled ? [{ label: "Cancel invoice", hint: "Keep its issued number and history.", run: cancel }] : []),
              { label: "Delete permanently", tone: "danger", hint: "Removes the invoice and its links. No undo.", run: remove },
            ]} />
          )}
        </div>
      </div>

      {d.originatingImport && <Section title="Original invoice details">
        <p className="text-sm break-words" style={{color:"var(--sos-text-2)"}}>{d.originatingImport.filename}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Original invoice number" hint="Preserved exactly as entered when saved.">
            <input aria-label="Original invoice number" className={inputCls} style={inputStyle} value={d.number || ""} maxLength={80} onChange={e=>set("number",e.target.value)} />
          </Field>
          <Field label="Printed invoice total" hint={`Calculated total: ${d.currency ? money(t.total,d.currency) : t.total.toFixed(2)}`}>
            <input aria-label="Printed invoice total" type="number" min="0" step="0.01" className={inputCls} style={inputStyle}
              value={d.originatingImport.printedTotal ?? ""} onChange={e=>set("originatingImport",{...d.originatingImport!,printedTotal:e.target.value?Number(e.target.value):null})} />
          </Field>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-sm" style={{color:"var(--sos-text-2)"}}>
          {d.originatingImport.warnings.map(w=><li key={w}>{w}</li>)}
        </ul>
      </Section>}
      {issued && link && !cancelled && (
        <div className="sos-card p-4 flex flex-wrap items-center gap-2">
          <Link2 className="w-4 h-4" style={{ color: "var(--sos-text-3)" }} />
          <span className="text-[13px] font-mono truncate flex-1 min-w-[200px]" style={{ color: "var(--sos-text-2)" }}>{link}</span>
          <Btn icon={<Copy className="w-4 h-4" />} onClick={() => { navigator.clipboard?.writeText(link); pushToast("Link copied.", "success"); }}>Copy link</Btn>
          {customerEmail && (
            <a className="h-10 px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} href={`mailto:${customerEmail}?subject=${encodeURIComponent(`Invoice ${row?.number} — ${settings.tradeName || "The Chanting Studio"}`)}&body=${invoiceShareText}`}>
              <Mail className="w-4 h-4" /> Email
            </a>
          )}
          <a className="h-10 px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} href={link} target="_blank" rel="noreferrer">
            <ExternalLink className="w-4 h-4" /> Open
          </a>
        </div>
      )}
      {!cancelled && (
        <ProjectsCard
          value={d.projectIds}
          projects={projects}
          clientId={d.clientId}
          suggestions={detectProjects(doc, d.clientId || null, projects as any).filter((m) => !d.projectIds.includes(m.projectId))}
          onChange={async (ids) => {
            setD((p) => ({ ...p, projectIds: ids }));
            if (row?.id) {
              setBusy("Linking…");
              try {
                const saved = await setInvoiceProjects(row, ids);
                onSaved(saved);
                pushToast(ids.length ? "Projects updated — Money and the portal follow." : "Unlinked from projects.", "success");
              } catch (e: any) {
                pushToast(e?.message || "Failed.", "warn");
              } finally {
                setBusy("");
              }
            } else setDirty(true);
          }}
        />
      )}
      {cancelled && (
        <div className="sos-card p-4 text-[14px]" style={{ color: "#B42318" }}>
          Cancelled {fmtDate(row?.cancelled_at?.slice(0, 10))}: {row?.cancel_reason}. Use Duplicate to re-issue corrected.
        </div>
      )}

      {issued && row && !cancelled && (() => {
        const dueAll = invoiceDueAll(row);
        const got = Number(row.amount_paid || 0);
        const pct = dueAll > 0 ? Math.min(100, Math.round((got / dueAll) * 100)) : 0;
        const recorded = allocs.filter((a) => isRecordedAllocation(a.method));
        const tdsShown = Number(row.tds_withheld ?? row.doc?.tdsAmount ?? 0);
        return (
          <div className="sos-card p-4 md:p-5 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center gap-4">
              <div className="lg:w-[300px] shrink-0">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--sos-text-3)" }}>Payments</span>
                  <span className="text-[12px] font-semibold sos-tabular" style={{ color: pct >= 100 ? "var(--sos-green)" : "var(--sos-primary)" }}>{pct}%</span>
                </div>
                <p className="text-[18px] font-semibold sos-tabular mt-0.5" style={{ color: "var(--sos-text-1)" }}>
                  {money(got, d.currency)} <span className="text-[13px] font-medium" style={{ color: "var(--sos-text-3)" }}>of {money(dueAll, d.currency)}</span>
                </p>
                <div className="h-2 rounded-full overflow-hidden mt-2" style={{ background: "var(--sos-surface-2)" }}>
                  <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: pct >= 100 ? "linear-gradient(90deg,#22C55E,#16A34A)" : "var(--sos-grad-x)" }} />
                </div>
                <p className="text-[12px] mt-1.5 sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                  {pct < 100 ? `${money(Math.max(0, dueAll - got), d.currency)} outstanding` : "Fully received"}
                  {tdsShown > 0 ? ` · TDS ${money(tdsShown, d.currency)}${row.tds_withheld != null ? " deducted" : " on invoice"}` : ""}
                </p>
              </div>
              <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                {allocs.length === 0 ? (
                  <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>Nothing received yet. When the money lands, match the bank receipt to this invoice.</p>
                ) : (
                  allocs.map((a) => {
                    const bank = !isRecordedAllocation(a.method);
                    const when = bank ? a.receipt?.txn_date : a.payment?.paid_on || a.matched_at.slice(0, 10);
                    const ref = bank ? a.receipt?.bank_ref : a.payment?.reference;
                    return (
                      <span key={a.id} className="inline-flex items-center gap-2 h-10 pl-3.5 pr-1.5 rounded-full border text-[13px]" style={{ borderColor: bank ? "#BBE5CC" : "var(--sos-border)", background: bank ? "#F0FAF4" : "var(--sos-surface-2)" }} title={bank ? "Matched to a bank receipt" : "Recorded on the invoice, not matched to a bank receipt yet"}>
                        {bank ? <Check className="w-3.5 h-3.5" style={{ color: "var(--sos-green)" }} /> : <Wallet className="w-3.5 h-3.5" style={{ color: "var(--sos-text-3)" }} />}
                        <span className="font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{money(a.amount_invoice_ccy, d.currency)}</span>
                        <span className="whitespace-nowrap" style={{ color: "var(--sos-text-3)" }}>
                          {fmtDate(when)}{ref ? ` · ${ref}` : ""}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap" style={bank ? { background: "#E7F7EE", color: "#17663F" } : { background: "#FFF1E6", color: "#9A3412" }}>
                          {bank ? "Bank received" : "Recorded · not bank-matched"}
                        </span>
                        <button
                          type="button"
                          aria-label={bank ? "Unmatch this bank receipt" : "Remove this payment"}
                          title={bank ? "Unmatch this bank receipt" : "Remove this payment"}
                          className="w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--sos-danger-bg)]"
                          style={{ color: "var(--sos-danger-text)" }}
                          onClick={async () => {
                            const reason = await askPrompt(bank ? `Unmatch ${money(a.amount_invoice_ccy, d.currency)} from this invoice?\nThe bank receipt goes back to “to match”. Why?` : `Remove this payment of ${money(a.amount_invoice_ccy, d.currency)}?\nIt stays on record. Why?`, bank ? "Matched to the wrong invoice" : "Entered by mistake");
                            if (!reason) return;
                            try {
                              await removeInvoiceAllocation(a.id, reason);
                              await afterPayments();
                              pushToast(bank ? "Unmatched." : "Payment removed.", "success");
                            } catch (e: any) {
                              pushToast(e?.message || "Couldn't remove the payment.", "warn");
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    );
                  })
                )}
              </div>
              <div className="shrink-0 flex flex-wrap gap-2">
                {pct < 100 && (
                  <Btn icon={<Search className="w-4 h-4" />} onClick={() => (window.location.href = `/studio-os/money?tab=reconcile&invoice=${row.id}`)} disabled={!!busy}>
                    Find payment
                  </Btn>
                )}
                <Btn tone="primary" icon={<Wallet className="w-4 h-4" />} onClick={() => setPayOpen(true)} disabled={!!busy || pct >= 100}>
                  {pct >= 100 ? "Fully paid" : "Record payment"}
                </Btn>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-[12px]" style={{ color: "var(--sos-text-3)" }}>
              {recorded.length > 0 && <span>{recorded.length} recorded payment{recorded.length === 1 ? "" : "s"} still to confirm against the bank.</span>}
              <button
                type="button"
                className="font-semibold underline-offset-2 hover:underline"
                style={{ color: "var(--sos-primary)" }}
                onClick={async () => {
                  const v = await askPrompt(`How much TDS did the client deduct from ${row.number}?\nLeave empty to use the TDS printed on the invoice${row.doc?.tdsAmount ? ` (${money(Number(row.doc.tdsAmount), d.currency)})` : ""}.`, row.tds_withheld != null ? String(row.tds_withheld) : "");
                  if (v == null) return;
                  const t = String(v).trim() === "" ? null : Math.round(Number(String(v).replace(/[^\d.]/g, "")) * 100) / 100;
                  if (t != null && !(t >= 0)) return pushToast("Enter a valid TDS amount.", "warn");
                  try {
                    await setInvoiceTds(row.id, t);
                    await afterPayments();
                    pushToast(t == null ? "TDS set back to the invoice amount." : "TDS deduction saved.", "success");
                  } catch (e: any) {
                    pushToast(e?.message || "Couldn't save TDS.", "warn");
                  }
                }}
              >
                {row.tds_withheld != null ? `TDS deducted: ${money(Number(row.tds_withheld), d.currency)} · change` : "Client deducted TDS?"}
              </button>
            </div>
          </div>
        );
      })()}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <fieldset disabled={locked} className="space-y-5 min-w-0">
          <Section title="Client">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Studio OS client">
                <ThemedSelect className={inputCls} style={inputStyle} value={d.clientId} onChange={(e) => pickClient(e.target.value)}>
                  <option value="">— Choose client —</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.organisation || c.name}</option>)}
                </ThemedSelect>
              </Field>
              <Field label="Contact name"><input className={inputCls} style={inputStyle} value={d.customer.displayName || ""} onChange={(e) => setCustomer("displayName", e.target.value)} /></Field>
              <Field label="Company"><input className={inputCls} style={inputStyle} value={d.customer.companyName || ""} onChange={(e) => setCustomer("companyName", e.target.value)} /></Field>
              <Field label="Email"><input className={inputCls} style={inputStyle} value={d.customer.email || ""} onChange={(e) => setCustomer("email", e.target.value)} /></Field>
              <Field label="Phone"><input className={inputCls} style={inputStyle} value={d.customer.phone || ""} onChange={(e) => setCustomer("phone", e.target.value)} /></Field>
              <Field label="Client GSTIN" hint="Its first two digits set the state for GST."><input className={inputCls} style={inputStyle} value={d.customer.gstin || ""} onChange={(e) => setCustomer("gstin", e.target.value.toUpperCase())} /></Field>
              <Field label="Country">
                <input className={inputCls} style={inputStyle} value={d.customer.country || ""} onChange={(e) => setCustomer("country", e.target.value)} list="inv-countries" />
                <datalist id="inv-countries">{["India", "United States", "United Kingdom", "United Arab Emirates", "Singapore", "Australia", "Canada", "Germany", "France"].map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field label="Billing address" className="sm:col-span-2"><textarea rows={3} className={areaCls} style={inputStyle} value={d.customer.billingAddress || ""} onChange={(e) => setCustomer("billingAddress", e.target.value)} /></Field>
              <Field label="Place of supply" hint="State (India) or city / country for exports."><input className={inputCls} style={inputStyle} value={d.placeOfSupply} onChange={(e) => set("placeOfSupply", e.target.value)} /></Field>
              <label className="flex items-center gap-2 text-[14px] pt-6" style={{ color: "var(--sos-text-1)" }}>
                <input type="checkbox" checked={d.showShipping} onChange={(e) => set("showShipping", e.target.checked)} /> Print a shipping address
              </label>
              {d.showShipping && <Field label="Shipping address" className="sm:col-span-2"><textarea rows={2} className={areaCls} style={inputStyle} value={d.customer.shippingAddress || ""} onChange={(e) => setCustomer("shippingAddress", e.target.value)} /></Field>}
            </div>
          </Section>

          <Section title="Invoice details">
            <div className="grid sm:grid-cols-3 gap-3">
              <Field label="Invoice date"><input type="date" className={inputCls} style={inputStyle} value={d.issueDate} onChange={(e) => set("issueDate", e.target.value)} /></Field>
              <Field label="Due date">
                <input type="date" className={inputCls} style={inputStyle} value={d.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
              </Field>
              <Field label="Copy">
                <ThemedSelect className={inputCls} style={inputStyle} value={d.copyLabel} onChange={(e) => set("copyLabel", e.target.value)}>
                  {["ORIGINAL FOR RECIPIENT", "DUPLICATE FOR TRANSPORTER", "TRIPLICATE FOR SUPPLIER"].map((x) => <option key={x}>{x}</option>)}
                </ThemedSelect>
              </Field>
              <Field label="Design">
                <ThemedSelect className={inputCls} style={inputStyle} value={d.theme || "classic"} onChange={(e) => set("theme", e.target.value)}>
                  {INVOICE_THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </ThemedSelect>
              </Field>
              <Field label="Currency">
                <ThemedSelect className={inputCls} style={inputStyle} value={d.currency} onChange={(e) => {
                    const currency=e.target.value;
                    if(d.originatingImport || row?.origin === "external") {setD(p=>({...p,currency,fxRate:currency==="INR"?1:0,fxSource:currency==="INR"?"identity":"manual"}));setDirty(true);}
                    else set("currency", currency);
                  }}>
                  {d.originatingImport && <option value="">Select currency</option>}
                  {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                </ThemedSelect>
              </Field>
              {d.currency !== "INR" && (
                <Field label={`1 ${d.currency} in INR`} hint={d.fxSource} className="sm:col-span-2">
                  <input type="number" step="0.0001" className={inputCls} style={inputStyle} value={d.fxRate} onChange={(e) => { set("fxRate", Number(e.target.value)); set("fxSource", "manual"); }} />
                </Field>
              )}
            </div>
          </Section>

          <Section
            title="Items"
            right={
              services.filter((s) => s.is_active).length > 0 && (
                <ThemedSelect
                  className="h-9 px-3 rounded-full border text-[13px]"
                  style={inputStyle}
                  value=""
                  onChange={(e) => {
                    const s = services.find((x) => x.id === e.target.value);
                    if (!s) return;
                    const l = { ...blankLine(settings), serviceId: s.id, name: s.name, description: s.description || "", sacCode: s.sac_code || ((settings as any).defaultSac || ""), rate: Number(s.default_rate) || 0, gstRate: Number(s.gst_rate ?? settings.defaultGstRate ?? 18) };
                    setD((p) => ({ ...p, lines: p.lines.length === 1 && !p.lines[0].name ? [l] : [...p.lines, l] }));
                    setDirty(true);
                  }}
                >
                  <option value="">+ From services</option>
                  {services.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </ThemedSelect>
              )
            }
          >
            {d.projectIds[0] && !issued && (() => {
              const p = projects.find((x) => x.id === d.projectIds[0]);
              if (!p?.fee_amount) return null;
              return (
                <div className="flex flex-wrap gap-2 text-[12px]">
                  <span style={{ color: "var(--sos-text-3)" }}>Quick fill from {p.code} fee {money(p.fee_amount, p.currency)}:</span>
                  {(["full", "advance", "balance"] as const).map((k) => (
                    <button key={k} type="button" className="px-2.5 py-1 rounded-full font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
                      onClick={() => {
                        const part = k === "full" ? 1 : 0.5;
                        const l = { ...blankLine(settings), name: p.title + (k === "advance" ? " — 50% advance" : k === "balance" ? " — balance 50%" : ""), rate: Math.round((p.fee_amount || 0) * part * 100) / 100 };
                        setD((x) => ({ ...x, lines: [l] }));
                        setDirty(true);
                      }}>
                      {k === "full" ? "Full fee" : k === "advance" ? "50% advance" : "Balance 50%"}
                    </button>
                  ))}
                </div>
              );
            })()}
            <div className="space-y-3">
              {d.lines.map((l, i) => (
                <div key={l.id} className="rounded-[16px] p-3 space-y-2" style={{ background: "var(--sos-surface-2)" }}>
                  <div className="flex gap-2">
                    <input className={inputCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} placeholder="Item — e.g. AI Brand Film (60 s)" value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} />
                    {d.lines.length > 1 && (
                      <button type="button" aria-label="Remove line" className="w-11 shrink-0 rounded-[14px]" style={{ color: "var(--sos-text-3)" }} onClick={() => { setD((p) => ({ ...p, lines: p.lines.filter((_, j) => j !== i) })); setDirty(true); }}>
                        <Trash2 className="w-4 h-4 mx-auto" />
                      </button>
                    )}
                  </div>
                  <textarea rows={2} className={areaCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} placeholder="Scope / description printed under the item" value={l.description || ""} onChange={(e) => setLine(i, { description: e.target.value })} />
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <Field label="SAC"><input className={inputCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} value={l.sacCode || ""} onChange={(e) => setLine(i, { sacCode: e.target.value })} /></Field>
                    <Field label="Qty"><input type="number" min="0" step="0.5" className={inputCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} value={l.quantity} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} /></Field>
                    <Field label={`Rate (${d.currency})`}><input type="number" min="0" className={inputCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} value={l.rate} onChange={(e) => setLine(i, { rate: Number(e.target.value) })} /></Field>
                    <Field label="Disc %"><input type="number" min="0" max="100" className={inputCls} style={{ ...inputStyle, background: "var(--sos-surface)" }} value={l.discountPct} onChange={(e) => setLine(i, { discountPct: Number(e.target.value) })} /></Field>
                    <Field label="Amount"><div className="h-11 px-3 flex items-center justify-end font-semibold sos-tabular text-[14px]" style={{ color: "var(--sos-text-1)" }}>{money(lineAmount(l), d.currency)}</div></Field>
                  </div>
                </div>
              ))}
              <Btn icon={<Plus className="w-4 h-4" />} onClick={() => { setD((p) => ({ ...p, lines: [...p.lines, blankLine(settings)] })); setDirty(true); }}>Add line</Btn>
            </div>
          </Section>

          <Section title="Tax & totals">
            <div className="grid sm:grid-cols-3 gap-3">
              <Field label="GST" hint={d.taxModeAuto ? "Auto from client country / state" : "Set manually"}>
                <ThemedSelect className={inputCls} style={inputStyle} value={d.taxModeAuto ? "AUTO" : d.taxMode} onChange={(e) => (e.target.value === "AUTO" ? set("taxModeAuto", true) : setD((p) => ({ ...p, taxModeAuto: false, taxMode: e.target.value as TaxMode })))}>
                  <option value="AUTO">Auto ({TAX_MODES.find((m) => m.id === d.taxMode)?.label})</option>
                  {TAX_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </ThemedSelect>
              </Field>
              <Field label="GST rate %"><input type="number" min="0" className={inputCls} style={inputStyle} value={d.gstRate} onChange={(e) => set("gstRate", Number(e.target.value))} /></Field>
              <Field label="TDS by client %" hint="194J: 10% (2% technical). On taxable value."><input type="number" min="0" max="30" className={inputCls} style={inputStyle} value={d.tdsPct} onChange={(e) => set("tdsPct", Number(e.target.value))} /></Field>
              <Field label="Invoice discount">
                <div className="flex gap-2">
                  <ThemedSelect className={inputCls} style={{ ...inputStyle, width: 110 }} value={d.discountType} onChange={(e) => set("discountType", e.target.value as any)}>
                    <option value="">None</option>
                    <option value="PERCENT">%</option>
                    <option value="FLAT">Flat</option>
                  </ThemedSelect>
                  {d.discountType && <input type="number" min="0" className={inputCls} style={inputStyle} value={d.discountValue} onChange={(e) => set("discountValue", Number(e.target.value))} />}
                </div>
              </Field>
              <Field label="Other charges"><input type="number" min="0" className={inputCls} style={inputStyle} value={d.otherCharges} onChange={(e) => set("otherCharges", Number(e.target.value))} /></Field>
              <label className="flex items-center gap-2 text-[14px] pt-6" style={{ color: "var(--sos-text-1)" }}>
                <input type="checkbox" checked={d.roundOff} onChange={(e) => set("roundOff", e.target.checked)} /> Round off total
              </label>
            </div>
            <div className="rounded-[16px] p-4 space-y-1.5 text-[14px] sos-tabular" style={{ background: "var(--sos-surface-2)" }}>
              {[
                ["Subtotal", t.subtotal],
                t.discountAmount ? ["Discount", -t.discountAmount] : null,
                t.cgst ? [`CGST ${d.gstRate / 2}%`, t.cgst] : null,
                t.sgst ? [`SGST ${d.gstRate / 2}%`, t.sgst] : null,
                t.igst ? [`IGST ${d.gstRate}%`, t.igst] : null,
                t.otherCharges ? ["Other charges", t.otherCharges] : null,
                t.roundOff ? ["Round off", t.roundOff] : null,
              ]
                .filter(Boolean)
                .map((x: any) => (
                  <div key={x[0]} className="flex justify-between" style={{ color: "var(--sos-text-2)" }}><span>{x[0]}</span><span>{money(x[1], d.currency)}</span></div>
                ))}
              <div className="flex justify-between text-[16px] font-semibold pt-1.5 border-t" style={{ color: "var(--sos-text-1)", borderColor: "var(--sos-border)" }}><span>Total</span><span>{money(t.total, d.currency)}</span></div>
              {displayedTds > 0 && <div className="flex justify-between" style={{ color: "var(--sos-text-2)" }}><span>TDS withheld by client</span><span>−{money(displayedTds, d.currency)}</span></div>}
              {t.amountPaid > 0 && <div className="flex justify-between" style={{ color: "var(--sos-text-2)" }}><span>Received</span><span>−{money(t.amountPaid, d.currency)}</span></div>}
              <div className="flex justify-between font-semibold" style={{ color: "var(--sos-primary)" }}><span>Amount payable</span><span>{money(displayedPayable, d.currency)}</span></div>
              {d.currency !== "INR" && <div className="text-[12px] text-right" style={{ color: "var(--sos-text-3)" }}>≈ {money(t.total * d.fxRate, "INR")} at {d.fxRate}</div>}
            </div>
          </Section>

          <Section title="Notes & terms">
            <Field label="Notes (printed)"><textarea rows={3} className={areaCls} style={inputStyle} value={doc.notes || ""} onChange={(e) => setPrintedTemplate("notes", e.target.value)} /></Field>
            <Field label="Terms (printed)"><textarea rows={6} className={areaCls} style={inputStyle} value={doc.terms || ""} onChange={(e) => setPrintedTemplate("terms", e.target.value)} /></Field>
            {d.taxMode === "EXPORT_LUT" && <Field label="Export declaration (printed)" hint="Add your LUT ARN in Settings."><textarea rows={2} className={areaCls} style={inputStyle} value={doc.declaration || ""} onChange={(e) => setPrintedTemplate("declaration", e.target.value)} /></Field>}
            <Field label="Internal note (never printed)"><textarea rows={2} className={areaCls} style={inputStyle} value={d.internalNotes} onChange={(e) => set("internalNotes", e.target.value)} /></Field>
          </Section>

        </fieldset>


        <div className="xl:sticky xl:top-[88px] space-y-2">
          <div className="sos-card overflow-hidden" style={{ height: "calc(100vh - 96px)", minHeight: 640, background: "#525659" }}>
            {previewUrl ? (
              <InvoicePdfPreview url={previewUrl} title="Invoice preview" />
            ) : (
              <div className="h-full flex items-center justify-center text-white/70 text-[13px] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Rendering invoice…
              </div>
            )}
          </div>
          <p className="text-[12px] text-center" style={{ color: "var(--sos-text-3)" }}>Live preview of the exact PDF the client receives.</p>
        </div>
      </div>

      <AnimatePresence>
      {payOpen && row && (
        <PaymentModal
          currency={d.currency}
          suggested={Math.max(0, invoiceDueAll(row) - Number(row.amount_paid || 0))}
          onClose={() => setPayOpen(false)}
          onSave={async (p) => {
            setPayOpen(false);
            await recordPayment(p);
          }}
        />
      )}
      </AnimatePresence>
    </div>
  );
};

const PaymentModal: React.FC<{ currency: string; suggested: number; onClose: () => void; onSave: (p: { amount: number; paid_on: string; method: string; reference: string }) => void }> = ({ currency, suggested, onClose, onSave }) => {
  const [amount, setAmount] = useState(String(Math.round(suggested * 100) / 100));
  const [date, setDate] = useState(todayStr());
  const [method, setMethod] = useState("Bank transfer");
  const [ref, setRef] = useState("");
  return (
    <Modal onClose={onClose} className="max-w-[440px] p-6 space-y-4">
        <h2 className="text-[19px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}><Receipt className="w-5 h-5" /> Record payment</h2>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Amount (${currency})`}><input type="number" className={inputCls} style={inputStyle} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Received on"><input type="date" className={inputCls} style={inputStyle} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Method">
            <ThemedSelect className={inputCls} style={inputStyle} value={method} onChange={(e) => setMethod(e.target.value)}>
              {["Bank transfer", "UPI", "Wise", "PayPal", "Card", "Cash", "Cheque"].map((m) => <option key={m}>{m}</option>)}
            </ThemedSelect>
          </Field>
          <Field label="Reference / UTR"><input className={inputCls} style={inputStyle} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" icon={<Check className="w-4 h-4" />} disabled={!(Number(amount) > 0)} onClick={() => onSave({ amount: Number(amount), paid_on: date, method, reference: ref })}>Save</Btn>
        </div>
    </Modal>
  );
};

// ─────────────────────────────────────────────── services
const ServicesPanel: React.FC<{ services: ServiceRow[]; settings: Partial<SettingsData>; onChanged: () => void; pushToast: ReturnType<typeof useStudioOS>["pushToast"] }> = ({ services, settings, onChanged, pushToast }) => {
  const [edit, setEdit] = useState<Partial<ServiceRow> | null>(null);
  const active = services.filter((s) => s.is_active);
  const { viewer } = useStudioOS();
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>Saved line items with their description, SAC and rate — one click to add to an invoice.</p>
        <Btn tone="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setEdit({ name: "", sac_code: (settings as any).defaultSac || "998386", gst_rate: Number(settings.defaultGstRate ?? 18), currency: "INR", is_active: true })}>Add service</Btn>
      </div>
      {edit && (
        <Section title={edit.id ? "Edit service" : "New service"}>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Name" className="sm:col-span-2"><input className={inputCls} style={inputStyle} value={edit.name || ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Description (printed under the item)" className="sm:col-span-2"><textarea rows={3} className={areaCls} style={inputStyle} value={edit.description || ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <Field label="SAC code"><input className={inputCls} style={inputStyle} value={edit.sac_code || ""} onChange={(e) => setEdit({ ...edit, sac_code: e.target.value })} /></Field>
            <Field label="Category"><input className={inputCls} style={inputStyle} value={edit.category || ""} onChange={(e) => setEdit({ ...edit, category: e.target.value })} placeholder="Brand film / Trailer / Retainer" /></Field>
            <Field label="Default rate"><input type="number" className={inputCls} style={inputStyle} value={edit.default_rate ?? ""} onChange={(e) => setEdit({ ...edit, default_rate: Number(e.target.value) })} /></Field>
            <Field label="GST %"><input type="number" className={inputCls} style={inputStyle} value={edit.gst_rate ?? 18} onChange={(e) => setEdit({ ...edit, gst_rate: Number(e.target.value) })} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Btn tone="ghost" onClick={() => setEdit(null)}>Cancel</Btn>
            <Btn tone="primary" disabled={!edit.name?.trim()} onClick={async () => { try { await saveService(edit); setEdit(null); onChanged(); pushToast("Service saved.", "success"); } catch (e: any) { pushToast(e?.message || "Failed.", "warn"); } }}>Save</Btn>
          </div>
        </Section>
      )}
      <div className="sos-card divide-y" style={{ borderColor: "var(--sos-border)" }}>
        {active.length === 0 && <p className="p-6 text-[14px] text-center" style={{ color: "var(--sos-text-3)" }}>No services yet.</p>}
        {active.map((s) => (
          <div key={s.id} className="px-5 py-3.5 flex items-center gap-4">
            <button type="button" className="flex-1 text-left min-w-0" onClick={() => setEdit(s)}>
              <span className="block text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{s.name}</span>
              <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{[s.category, s.sac_code ? `SAC ${s.sac_code}` : "", s.description].filter(Boolean).join(" · ")}</span>
            </button>
            <span className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{s.default_rate ? money(s.default_rate, s.currency || "INR") : "—"}</span>
            <StudioActionOverflow label={"More actions for " + s.name} actions={[
              { label: "Archive service", hint: "Existing invoices are unchanged. You can undo this.", run: async () => {
                if (!await askConfirm("Archive " + s.name + "? Existing invoice line items will not change.")) return;
                try {
                  await deleteService(s.id);
                  const logged = await logStudioDestruction(viewer.name, "payment", s.id, "invoice_service_archived");
                  onChanged();
                  pushToast(logged ? "Service archived." : "Service archived, but the audit entry could not be saved.", logged ? "success" : "warn", {
                    label: "Undo",
                    onClick: async () => {
                      try {
                        await saveService({ id: s.id, is_active: true });
                        const restoredLog = await logStudioDestruction(viewer.name, "payment", s.id, "invoice_service_restored");
                        onChanged();
                        pushToast(restoredLog ? "Service restored." : "Service restored, but the audit entry could not be saved.", restoredLog ? "success" : "warn");
                      } catch (x: any) { pushToast(x?.message || "Couldn't restore the service.", "warn"); }
                    },
                  });
                } catch (x: any) { pushToast(x?.message || "Couldn't archive the service.", "warn"); }
              } },
            ]} />
          </div>
        ))}
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────── settings
/**
 * Prepares an uploaded logo / signature for the invoice:
 *  - a flat white (or near-white) background becomes transparent, keeping ink and colours
 *    (colour-to-alpha, so anti-aliased edges stay smooth instead of a white halo)
 *  - empty margins are trimmed, a small even padding added, size capped
 * Images that already have transparency keep it and are only trimmed and resized.
 */
async function prepareInvoiceImage(file: File, max = 900): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  // Look at the border: opaque and light → a background to remove.
  let n = 0, light = 0, opaque = 0;
  const sample = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    n++;
    if (d[i + 3] > 245) opaque++;
    if (Math.min(d[i], d[i + 1], d[i + 2]) > 225) light++;
  };
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 80))) { sample(x, 0); sample(x, h - 1); }
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 80))) { sample(0, y); sample(w - 1, y); }
  if (opaque / n > 0.9 && light / n > 0.85) {
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      let a = Math.max(255 - r, 255 - g, 255 - b) / 255; // how far from white
      if (a < 0.05) a = 0;
      if (a === 0) { d[i + 3] = 0; continue; }
      d[i] = Math.round(255 - (255 - r) / a);
      d[i + 1] = Math.round(255 - (255 - g) / a);
      d[i + 2] = Math.round(255 - (255 - b) / a);
      d[i + 3] = Math.round(a * (d[i + 3] / 255) * 255);
    }
    ctx.putImageData(img, 0, 0);
  }

  // Trim transparent margins.
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return c.toDataURL("image/png");
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1 + pad * 2;
  out.height = y1 - y0 + 1 + pad * 2;
  out.getContext("2d")!.drawImage(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, x1 - x0 + 1, y1 - y0 + 1);
  return out.toDataURL("image/png");
}

/** Image field: preview + upload (cleaned automatically, saved straight away). */
const ImageSetting: React.FC<{ label: string; hint: string; value: string | null; dark?: boolean; onChange: (v: string | null) => Promise<void> }> = ({ label, hint, value, dark, onChange }) => {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <span className="block text-[12px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>{label}</span>
      <div className="flex items-center gap-3">
        <div className="w-32 h-20 rounded-[14px] border flex items-center justify-center overflow-hidden p-2" style={{ borderColor: "var(--sos-border)", background: dark ? "#0E0E10" : "#fff" }}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" style={{ color: "#999" }} /> : value ? <img src={value} alt="" className="max-w-full max-h-full object-contain" /> : <span className="text-[11px]" style={{ color: "#999" }}>None</span>}
        </div>
        <Btn onClick={() => ref.current?.click()} disabled={busy}>{value ? "Replace" : "Upload"}</Btn>
        {value && <Btn tone="ghost" onClick={() => onChange(null)} disabled={busy}>Remove</Btn>}
        <input
          ref={ref}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              await onChange(await prepareInvoiceImage(file));
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      <span className="block text-[11px] mt-1" style={{ color: "var(--sos-text-3)" }}>{hint}</span>
    </div>
  );
};

const SettingsPanel: React.FC<{ settings: Partial<SettingsData>; nextNumber: number; issuedCount: number; saveRef?: React.MutableRefObject<null | (() => Promise<void>)>; onSaved: (s: Partial<SettingsData>, n?: number) => Promise<void> }> = ({ settings, nextNumber, issuedCount, saveRef, onSaved }) => {
  const [s, setS] = useState<Record<string, any>>(settings);
  const [next, setNext] = useState(nextNumber);
  const [saving, setSaving] = useState(false);
  useEffect(() => setS(settings), [settings]);
  useEffect(() => setNext(nextNumber), [nextNumber]);
  // Header "Save settings" uses the same save, with the latest values.
  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = () => onSaved(s as Partial<SettingsData>, next !== nextNumber ? next : undefined);
    return () => {
      saveRef.current = null;
    };
  });
  const f = (k: string, label: string, opts: { hint?: string; area?: number; type?: string; className?: string } = {}) => (
    <Field label={label} hint={opts.hint} className={opts.className}>
      {opts.area ? (
        <textarea rows={opts.area} className={areaCls} style={inputStyle} value={s[k] ?? ""} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
      ) : (
        <input type={opts.type || "text"} className={inputCls} style={inputStyle} value={s[k] ?? ""} onChange={(e) => setS({ ...s, [k]: opts.type === "number" ? Number(e.target.value) : e.target.value })} />
      )}
    </Field>
  );
  // Images save immediately (no need to press Save settings).
  const img = (k: "logoUrl" | "logoUrlOnDark" | "signatureUrl", label: string, hint: string, dark = false) => (
    <ImageSetting
      label={label}
      hint={hint}
      value={s[k] || null}
      dark={dark}
      onChange={async (v) => {
        const next = { ...s, [k]: v };
        setS(next);
        await onSaved(next as Partial<SettingsData>);
      }}
    />
  );
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start w-full">
      <Section title="Invoice design" right={<Palette className="w-4 h-4" style={{ color: "var(--sos-text-3)" }} />}>
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Default look for new invoices. Each invoice can also pick its own design (Invoice details → Design).</p>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          {INVOICE_THEMES.map((t) => {
            const on = (s.invoiceTheme || "classic") === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.96 }}
                transition={JELLY}
                onClick={() => setS({ ...s, invoiceTheme: t.id })}
                className="text-left rounded-[16px] p-3 border-2 transition-colors"
                style={{ borderColor: on ? "var(--sos-primary)" : "var(--sos-border)", background: "var(--sos-surface-2)", boxShadow: on ? "0 10px 26px -14px color-mix(in srgb, var(--sos-primary-fill) 70%, transparent)" : "none" }}
              >
                <ThemeThumb id={t.id} />
                <span className="block text-[13px] font-semibold mt-2" style={{ color: "var(--sos-text-1)" }}>{t.name} {on && <Check className="inline w-3.5 h-3.5" style={{ color: "var(--sos-primary)" }} />}</span>
                <span className="block text-[11px]" style={{ color: "var(--sos-text-3)" }}>{t.blurb}</span>
              </motion.button>
            );
          })}
        </div>
      </Section>
      <Section title="Company (printed on every invoice)">
        <div className="grid sm:grid-cols-2 gap-3">
          {f("legalName", "Legal name", { className: "sm:col-span-2" })}
          {f("tradeName", "Trading as")}
          {f("gstin", "GSTIN")}
          {f("pan", "PAN")}
          {f("cin", "CIN")}
          {f("addressLine1", "Address line 1")}
          {f("addressLine2", "Address line 2")}
          {f("city", "City")}
          {f("state", "State")}
          {f("stateCode", "GST state code", { hint: "07 = Delhi. Decides CGST+SGST vs IGST." })}
          {f("postalCode", "PIN code")}
          {f("country", "Country")}
          {f("phone", "Phone")}
          {f("email", "Email")}
          {f("website", "Website")}
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          {img("logoUrl", "Logo", "Used on white invoices. Transparent PNG, square or stacked works best.")}
          {img("logoUrlOnDark", "Logo for dark headers", "White-text version, used by the Noir Gold design.", true)}
          {img("signatureUrl", "Signature / stamp", "Printed above “Authorized Signatory”. A white background is removed automatically.")}
        </div>
      </Section>
      <Section title="Bank & UPI">
        <div className="grid sm:grid-cols-2 gap-3">
          {f("bankName", "Bank")}
          {f("bankAccountName", "Account name")}
          {f("bankAccountNumber", "Account number")}
          {f("bankIfsc", "IFSC")}
          {f("bankBranch", "Branch")}
          {f("bankSwift", "SWIFT (international)")}
          {f("upiId", "UPI ID", { hint: "Shown on the client's invoice page as a scan-to-pay QR (INR)." })}
        </div>
      </Section>
      <Section title="Numbering">
        <div className="grid sm:grid-cols-4 gap-3">
          {f("invoicePrefix", "Prefix")}
          {f("invoicePadding", "Digits", { type: "number" })}
          {f("invoiceSuffix", "Suffix", { hint: "{FY} inserts 2026-27" })}
          <Field label="Next number" hint={issuedCount ? "Set to continue from your last invoice." : "Your first invoice number."}>
            <input type="number" min="1" className={inputCls} style={inputStyle} value={next} onChange={(e) => setNext(Number(e.target.value))} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-[14px]" style={{ color: "var(--sos-text-1)" }}>
          <input type="checkbox" checked={!!s.numberingResetsFY} onChange={(e) => setS({ ...s, numberingResetsFY: e.target.checked })} /> Restart at 1 every financial year (1 April)
        </label>
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Next invoice will be <b>{previewNumber(s, next)}</b>. Numbers are assigned on issue, one at a time, so they never repeat or skip.</p>
      </Section>
      <Section title="Defaults">
        <div className="grid sm:grid-cols-4 gap-3">
          <Field label="Currency">
            <ThemedSelect className={inputCls} style={inputStyle} value={s.defaultCurrency || "INR"} onChange={(e) => setS({ ...s, defaultCurrency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </ThemedSelect>
          </Field>
          {f("paymentTermsDays", "Payment terms (days)", { type: "number" })}
          {f("defaultGstRate", "GST rate %", { type: "number" })}
          {f("defaultSac", "Default SAC", { hint: "998386 / 999612" })}
        </div>
      </Section>
      <Section title="Templates">
        {f("notesTemplate", "Notes", { area: 3 })}
        {f("termsTemplate", "Terms & conditions", { area: 10 })}
        {f("exportDeclaration", "Export (LUT) declaration", { area: 2, hint: "Printed on export invoices. Put your current LUT ARN here." })}
      </Section>
      <ImportSection />
      <div className="flex justify-end sticky bottom-[calc(88px+env(safe-area-inset-bottom))] md:bottom-4 xl:col-span-2">
        <Btn tone="primary" icon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Settings2 className="w-4 h-4" />} disabled={saving} onClick={async () => { setSaving(true); try { await onSaved(s as Partial<SettingsData>, next !== nextNumber ? next : undefined); } finally { setSaving(false); } }}>
          Save settings
        </Btn>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────── import from invoice-gen
const ImportSection: React.FC = () => {
  const [busy, setBusy] = useState("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const [err, setErr] = useState("");
  const { reloadFromCloud } = useStudioOS();
  return (
    <Section title="Import from the old invoice app">
      <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
        In the old invoice app, sign in and open <b>/api/export</b> to download its data, then choose that file here. Customers are merged into your Studio OS clients (matched by email, then name); invoices keep their numbers and exact printed content. Safe to run again.
      </p>
      <label className="h-10 px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer w-fit" style={{ background: "var(--sos-primary-fill)", color: "#fff" }}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} {busy || "Choose export file"}
        <input
          type="file"
          accept="application/json,.json"
          className="hidden"
          disabled={!!busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            setErr("");
            setReport(null);
            setBusy("Reading…");
            try {
              const data = JSON.parse(await f.text());
              const rep = await importInvoiceGen(data, setBusy);
              setReport(rep);
              await reloadFromCloud();
            } catch (x: any) {
              setErr(x?.message || "Import failed.");
            } finally {
              setBusy("");
            }
          }}
        />
      </label>
      {err && <p className="text-[13px]" style={{ color: "#B42318" }}>{err}</p>}
      {report && (
        <p className="text-[13px]" style={{ color: "var(--sos-text-1)" }}>
          Imported {report.invoices} invoices ({report.skipped} already here), {report.payments} payments, {report.services} services. Clients: {report.clientsMatched} matched to existing, {report.clientsCreated} added. Next invoice number: {report.nextNumber}. Reload this page to see them.
        </p>
      )}
    </Section>
  );
};

// ─────────────────────────────────────────────── projects for an invoice
const ProjectsCard: React.FC<{ value: string[]; projects: StudioProject[]; clientId: string; suggestions: ProjectMatch[]; onChange: (ids: string[]) => void }> = ({ value, projects, clientId, suggestions, onChange }) => {
  const pick = projects.filter((p) => (!clientId || p.client_id === clientId) && !value.includes(p.id));
  const label = (id: string) => {
    const p = projects.find((x) => x.id === id);
    return p ? `${p.code} · ${p.title}` : "Project";
  };
  return (
    <div className="sos-card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold mr-1" style={{ color: "var(--sos-text-2)" }}>Projects</span>
        {value.length === 0 && <span className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>Not linked — link to show it in Money and the client portal.</span>}
        {value.map((id, i) => (
          <span key={id} className="inline-flex items-center gap-1.5 h-8 pl-3 pr-1.5 rounded-full text-[13px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
            {label(id)}
            {i === 0 && value.length > 1 && <span className="text-[10px] font-semibold uppercase" style={{ color: "var(--sos-text-3)" }}>Money</span>}
            <button type="button" aria-label="Unlink" className="w-5 h-5 rounded-full flex items-center justify-center" style={{ color: "var(--sos-text-3)" }} onClick={() => onChange(value.filter((x) => x !== id))}>
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
        {pick.length > 0 && (
          <ThemedSelect className="h-8 px-3 rounded-full border text-[13px]" style={inputStyle} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
            <option value="">+ Link project</option>
            {pick.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.title}</option>)}
          </ThemedSelect>
        )}
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--sos-primary)" }} />
          <span style={{ color: "var(--sos-text-3)" }}>From the invoice details:</span>
          {suggestions.slice(0, 4).map((m) => (
            <button key={m.projectId} type="button" title={m.reason} className="h-7 px-2.5 rounded-full font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-primary)" }} onClick={() => onChange([...value, m.projectId])}>
              + {label(m.projectId)}
            </button>
          ))}
          {suggestions.length > 1 && (
            <button type="button" className="h-7 px-2.5 rounded-full font-semibold" style={{ color: "var(--sos-text-2)" }} onClick={() => onChange([...value, ...suggestions.map((m) => m.projectId)])}>
              Link all
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// ─────────────────────────────────────────────── bulk auto-link (review before applying)
const AutoLinkModal: React.FC<{ rows: InvoiceRow[]; links: Record<string, string[]>; projects: StudioProject[]; onClose: () => void; onDone: (n: number) => void }> = ({ rows, links, projects, onClose, onDone }) => {
  const plan = useMemo(
    () =>
      rows
        .filter((r) => r.number && r.status !== "cancelled" && !(links[r.id]?.length || r.project_id))
        .map((r) => ({ row: r, matches: detectProjects(r.doc, r.client_id, projects as any) })),
    [rows, links, projects]
  );
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => Object.fromEntries(plan.map((x) => [x.row.id, preTick(x.matches)])));
  const [busy, setBusy] = useState(false);
  const label = (id: string) => {
    const p = projects.find((x) => x.id === id);
    return p ? `${p.code} · ${p.title}` : id;
  };
  const toggle = (inv: string, pid: string) => setChosen((c) => ({ ...c, [inv]: c[inv]?.includes(pid) ? c[inv].filter((x) => x !== pid) : [...(c[inv] || []), pid] }));
  const count = Object.values(chosen).filter((v) => (v as string[]).length).length;
  return (
    <Modal onClose={onClose} className="max-w-[860px] max-h-[86vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Auto-link projects</h2>
            <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>Matched from each invoice's client, items, descriptions and amounts. Strong matches are ticked — check the rest.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ color: "var(--sos-text-3)" }}><X className="w-5 h-5" /></button>
        </div>
        {plan.length === 0 && <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>Every issued invoice is already linked.</p>}
        {plan.map(({ row, matches }) => {
          const c = (row.doc?.customerSnapshot || {}) as Record<string, string>;
          const extra = (chosen[row.id] || []).filter((id) => !matches.some((m) => m.projectId === id));
          const others = projects.filter((p) => p.client_id === row.client_id && !matches.some((m) => m.projectId === p.id) && !extra.includes(p.id));
          return (
            <div key={row.id} className="rounded-[16px] p-4 space-y-2" style={{ background: "var(--sos-surface-2)" }}>
              <div className="flex justify-between gap-3 text-[14px]">
                <span className="font-semibold" style={{ color: "var(--sos-text-1)" }}>{row.number} · {c.companyName || c.displayName}</span>
                <PrivateAmount text={money(row.total, row.currency)} style={{ color: "var(--sos-text-2)" }} />
              </div>
              <p className="text-[12px] line-clamp-2" style={{ color: "var(--sos-text-3)" }}>{(row.doc?.lines || []).map((l) => [l.name, l.description].filter(Boolean).join(" — ")).join(" · ")}</p>
              <div className="flex flex-wrap gap-2">
                {matches.map((m) => (
                  <label key={m.projectId} title={m.reason} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] cursor-pointer" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }}>
                    <input type="checkbox" checked={!!chosen[row.id]?.includes(m.projectId)} onChange={() => toggle(row.id, m.projectId)} />
                    {label(m.projectId)} <span style={{ color: "var(--sos-text-3)" }}>{Math.round(Math.min(1, m.score) * 100)}%</span>
                  </label>
                ))}
                {extra.map((id) => (
                  <label key={id} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] cursor-pointer" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }}>
                    <input type="checkbox" checked onChange={() => toggle(row.id, id)} /> {label(id)}
                  </label>
                ))}
                {others.length > 0 && (
                  <ThemedSelect className="h-8 px-3 rounded-full border text-[13px]" style={inputStyle} value="" onChange={(e) => e.target.value && toggle(row.id, e.target.value)}>
                    <option value="">{matches.length ? "+ other project" : "No match — pick a project"}</option>
                    {others.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.title}</option>)}
                  </ThemedSelect>
                )}
                {!matches.length && !others.length && !extra.length && <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>This client has no projects in Studio OS yet.</span>}
              </div>
            </div>
          );
        })}
        <div className="flex justify-end gap-2 pt-1">
          <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
          <Btn
            tone="primary"
            disabled={!count || busy}
            icon={busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            onClick={async () => {
              setBusy(true);
              let n = 0;
              for (const { row } of plan) {
                const ids = chosen[row.id] || [];
                if (!ids.length) continue;
                await setInvoiceProjects(row, ids).catch(() => {});
                n++;
              }
              onDone(n);
            }}
          >
            Link {count} invoice{count === 1 ? "" : "s"}
          </Btn>
        </div>
    </Modal>
  );
};

/** Miniature of an invoice design for the picker. */
const ThemeThumb: React.FC<{ id: string }> = ({ id }) => {
  const t = themeById(id);
  const [page, accent, ink] = t.swatch;
  const dark = id === "noir";
  return (
    <div className="relative w-full aspect-[1/1.18] rounded-[10px] overflow-hidden border" style={{ background: dark ? "#fff" : page, borderColor: "var(--sos-border)" }}>
      {t.sideBar && <div className="absolute inset-y-0 left-0 w-[6%]" style={{ background: t.sideBar }} />}
      <div className="absolute inset-x-0 top-0 p-[7%]" style={{ background: dark ? page : "transparent", paddingLeft: t.sideBar ? "13%" : undefined }}>
        <div className="h-[5px] w-[30%] rounded-full mb-[6%]" style={{ background: accent }} />
        <div className={`${id === "mono" ? "h-[9px]" : "h-[6px]"} w-[62%] rounded-sm mb-[4%]`} style={{ background: dark ? "#fff" : ink }} />
        <div className="h-[3px] w-[44%] rounded-full mb-[3%]" style={{ background: dark ? "#777" : "#bbb" }} />
        <div className="h-[3px] w-[38%] rounded-full" style={{ background: dark ? "#777" : "#bbb" }} />
      </div>
      <div className="absolute inset-x-[7%] top-[46%]" style={{ left: t.sideBar ? "13%" : undefined }}>
        <div className="h-[2px] w-full mb-[6%]" style={{ background: accent }} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[6px] w-full mb-[4%] rounded-sm" style={{ background: id === "emerald" && i % 2 ? "#EAF4EF" : id === "ivory" ? "#EFE6D6" : "#EEE" }} />
        ))}
        <div className="h-[8px] w-[45%] ml-auto mt-[6%] rounded-sm" style={{ background: id === "noir" ? "#0E0E10" : accent, opacity: id === "classic" || id === "mono" ? 0.85 : 1 }} />
      </div>
    </div>
  );
};
