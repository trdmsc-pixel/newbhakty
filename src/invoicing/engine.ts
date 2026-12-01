/**
 * Invoice maths — ported from the invoice-gen app, with the audit fixes:
 *  - a 0% GST rate stays 0% (it used to fall back to 18%)
 *  - totals are computed from the lines here, every time, so the PDF can't drift
 *  - tax mode resolves from the client's country / state, using the issuer's state code
 */
import { amountToWords } from "./amountToWords.js";
import type { InvoiceData, InvoiceLineData, SettingsData } from "./types";

export type TaxMode = "NONE" | "CGST_SGST" | "IGST" | "EXPORT_LUT";
export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD", "JPY", "CHF"] as const;
export const TAX_MODES: { id: TaxMode; label: string }[] = [
  { id: "CGST_SGST", label: "CGST + SGST (same state)" },
  { id: "IGST", label: "IGST (other state)" },
  { id: "EXPORT_LUT", label: "Export under LUT (0%)" },
  { id: "NONE", label: "No GST" },
];

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Indian GST state codes for place of supply. */
export const STATE_CODES: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", punjab: "03", chandigarh: "04", uttarakhand: "05", haryana: "06", delhi: "07",
  rajasthan: "08", "uttar pradesh": "09", bihar: "10", sikkim: "11", "arunachal pradesh": "12", nagaland: "13", manipur: "14", mizoram: "15",
  tripura: "16", meghalaya: "17", assam: "18", "west bengal": "19", jharkhand: "20", odisha: "21", chhattisgarh: "22", "madhya pradesh": "23",
  gujarat: "24", "dadra and nagar haveli and daman and diu": "26", maharashtra: "27", karnataka: "29", goa: "30", lakshadweep: "31", kerala: "32",
  "tamil nadu": "33", puducherry: "34", "andaman and nicobar islands": "35", telangana: "36", "andhra pradesh": "37", ladakh: "38",
};

export function stateCodeOf(place?: string | null): string | null {
  const p = (place || "").trim().toLowerCase();
  if (!p) return null;
  if (/^\d{2}$/.test(p)) return p;
  for (const [name, code] of Object.entries(STATE_CODES)) if (p.includes(name)) return code;
  if (/new delhi|ncr/.test(p)) return "07";
  if (/mumbai|pune/.test(p)) return "27";
  if (/bengaluru|bangalore/.test(p)) return "29";
  if (/gurugram|gurgaon|faridabad/.test(p)) return "06";
  if (/noida|ghaziabad|lucknow/.test(p)) return "09";
  if (/hyderabad/.test(p)) return "36";
  if (/chennai/.test(p)) return "33";
  if (/kolkata/.test(p)) return "19";
  return null;
}

export function resolveTaxMode(opts: { country?: string | null; currency?: string; placeOfSupply?: string | null; clientGstin?: string | null; issuerStateCode?: string | null }): TaxMode {
  const country = (opts.country || "India").trim().toLowerCase();
  if (country !== "india" || (opts.currency || "INR").toUpperCase() !== "INR") return "EXPORT_LUT";
  const issuer = opts.issuerStateCode || "07";
  const fromGstin = opts.clientGstin && /^\d{2}/.test(opts.clientGstin) ? opts.clientGstin.slice(0, 2) : null;
  const code = fromGstin || stateCodeOf(opts.placeOfSupply);
  if (!code) return "CGST_SGST";
  return code === issuer ? "CGST_SGST" : "IGST";
}

export function lineAmount(l: Pick<InvoiceLineData, "quantity" | "rate" | "discountPct">) {
  return r2((Number(l.quantity) || 0) * (Number(l.rate) || 0) * (1 - (Number(l.discountPct) || 0) / 100));
}

export interface TotalsInput {
  lines: Pick<InvoiceLineData, "quantity" | "rate" | "discountPct">[];
  discountType?: "PERCENT" | "FLAT" | null;
  discountValue?: number | null;
  taxMode: TaxMode;
  gstRate: number;
  otherCharges?: number;
  tdsPct?: number;
  roundOff?: boolean;
  amountPaid?: number;
}

export function computeTotals(i: TotalsInput) {
  const subtotal = r2(i.lines.reduce((s, l) => s + lineAmount(l), 0));
  let discountAmount = 0;
  if (i.discountType === "PERCENT" && i.discountValue) discountAmount = r2((subtotal * i.discountValue) / 100);
  else if (i.discountType === "FLAT" && i.discountValue) discountAmount = Math.min(subtotal, r2(i.discountValue));
  const taxable = Math.max(0, r2(subtotal - discountAmount));
  const rate = Number.isFinite(i.gstRate) ? i.gstRate : 18;
  let cgst = 0, sgst = 0, igst = 0;
  if (i.taxMode === "CGST_SGST") { cgst = r2((taxable * rate) / 200); sgst = cgst; }
  else if (i.taxMode === "IGST") igst = r2((taxable * rate) / 100);
  const otherCharges = r2(i.otherCharges || 0);
  const raw = taxable + cgst + sgst + igst + otherCharges;
  const total = i.roundOff ? Math.round(raw) : r2(raw);
  const roundOff = r2(total - raw);
  // TDS is withheld by the client on the taxable value (194J: 10% / 2%), never on GST.
  const tdsAmount = r2((taxable * (i.tdsPct || 0)) / 100);
  const amountPaid = r2(i.amountPaid || 0);
  const amountPayable = Math.max(0, r2(total - tdsAmount - amountPaid));
  return { subtotal, discountAmount, taxable, cgst, sgst, igst, otherCharges, roundOff, total, tdsAmount, amountPaid, amountPayable };
}

export function financialYear(d = new Date()) {
  const y = d.getFullYear();
  return d.getMonth() >= 3 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
}

export function previewNumber(s: Partial<SettingsData>, next: number) {
  return `${s.invoicePrefix ?? "INV-"}${String(next).padStart(Number(s.invoicePadding) || 5, "0")}${s.invoiceSuffix ?? ""}`;
}

export function money(n: number, currency = "INR") {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(n) || 0);
  } catch {
    return `${currency} ${(Number(n) || 0).toFixed(2)}`;
  }
}

export function buildUpiUri(upiId: string, payee: string, amount: number, invoiceNumber: string) {
  const q = new URLSearchParams({ pa: upiId, pn: payee, am: amount.toFixed(2), cu: "INR", tn: `Invoice ${invoiceNumber}` });
  return `upi://pay?${q.toString()}`;
}

/** Live rate (1 unit = N INR). ECB via Frankfurter; AED via its USD peg; fallbacks if offline. */
const FALLBACK: Record<string, number> = { INR: 1, USD: 87.5, EUR: 92.4, GBP: 110.8, AUD: 56.2, CAD: 63.8, SGD: 66.5, AED: 23.82, JPY: 0.58, CHF: 97.2 };
export async function fetchFxRate(currency: string): Promise<{ rate: number; date: string; source: string }> {
  const c = currency.toUpperCase();
  if (c === "INR") return { rate: 1, date: new Date().toISOString().slice(0, 10), source: "identity" };
  if (c === "AED") {
    const usd = await fetchFxRate("USD");
    return { rate: Math.round((usd.rate / 3.6725) * 10000) / 10000, date: usd.date, source: `USD peg (${usd.source})` };
  }
  for (const url of [`https://api.frankfurter.dev/v1/latest?base=${c}&symbols=INR`, `https://api.frankfurter.app/latest?from=${c}&to=INR`]) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const d = await res.json();
      if (d?.rates?.INR) return { rate: Number(d.rates.INR), date: d.date, source: "ECB (Frankfurter)" };
    } catch {
      /* try next */
    }
  }
  return { rate: FALLBACK[c] || 1, date: new Date().toISOString().slice(0, 10), source: "offline estimate — check before issuing" };
}

/** The document the PDF prints, assembled from the editor state + frozen snapshots. */
export function buildDoc(base: Partial<InvoiceData>, t: ReturnType<typeof computeTotals>): InvoiceData {
  return {
    id: base.id || "draft",
    number: base.number || "DRAFT",
    sequence: base.sequence || 0,
    financialYear: base.financialYear || null,
    status: (base.status as InvoiceData["status"]) || "DRAFT",
    copyLabel: base.copyLabel || "ORIGINAL FOR RECIPIENT",
    issueDate: base.issueDate || new Date().toISOString(),
    dueDate: base.dueDate || new Date().toISOString(),
    customerId: base.customerId || "",
    customerSnapshot: base.customerSnapshot || {},
    issuerSnapshot: base.issuerSnapshot || {},
    bankSnapshot: base.bankSnapshot || {},
    showShipping: Boolean(base.showShipping),
    placeOfSupply: base.placeOfSupply || null,
    currency: base.currency || "INR",
    baseCurrency: "INR",
    fxRate: base.fxRate || 1,
    fxRateDate: base.fxRateDate || new Date().toISOString(),
    fxRateSource: base.fxRateSource || "manual",
    subtotal: t.subtotal,
    discountType: base.discountType || null,
    discountValue: base.discountValue || null,
    discountAmount: t.discountAmount,
    taxMode: base.taxMode || "NONE",
    cgst: t.cgst,
    sgst: t.sgst,
    igst: t.igst,
    otherCharges: t.otherCharges,
    tdsAmount: t.tdsAmount,
    roundOff: t.roundOff,
    total: t.total,
    totalInBase: r2(t.total * (base.fxRate || 1)),
    amountPaid: t.amountPaid,
    amountInWords: amountToWords(t.total, base.currency || "INR"),
    notes: base.notes ?? null,
    terms: base.terms ?? null,
    declaration: base.declaration ?? null,
    internalNotes: null,
    publicToken: null,
    sentAt: null,
    viewedAt: null,
    lines: (base.lines || []).map((l, i) => ({ ...l, position: i + 1, amount: lineAmount(l) })),
    payments: [],
    createdAt: base.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
