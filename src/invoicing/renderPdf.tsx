/** PDF rendering in the browser — the exact document the original invoice app produced. Lazy-loaded. */
import React from "react";
import { pdf } from "@react-pdf/renderer";
import { InvoicePdfDocument } from "./InvoicePdf";
import type { InvoiceData, SettingsData } from "./types";

export async function renderInvoicePdf(invoice: InvoiceData, settings?: Partial<SettingsData> | null): Promise<Blob> {
  return pdf(<InvoicePdfDocument invoice={invoice} settings={(settings || null) as SettingsData | null} />).toBlob();
}

export function pdfFileName(invoice: InvoiceData) {
  const c = (invoice.customerSnapshot || {}) as Record<string, string>;
  const who = (c.companyName || c.displayName || "Client").replace(/[^a-zA-Z0-9]/g, "_").slice(0, 30);
  return `${invoice.number}_${who}.pdf`;
}

export async function downloadInvoicePdf(invoice: InvoiceData, settings?: Partial<SettingsData> | null) {
  const blob = await renderInvoicePdf(invoice, settings);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = pdfFileName(invoice);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
