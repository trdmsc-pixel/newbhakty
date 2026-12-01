import React, { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { listInvoices, listLinks, type InvoiceRow } from "../../invoicing/api";
import { BILLING_TONE, billingState, isDelivered, projectInvoices, type BillingState } from "../../invoicing/billing";
const INVOICE_INTENT_KEY = "sos_invoice_intent";
import type { StudioProject } from "../types";

let cache: { at: number; rows: InvoiceRow[]; links: Record<string, string[]> } | null = null;
async function load() {
  if (cache && Date.now() - cache.at < 20_000) return cache;
  const [rows, links] = await Promise.all([listInvoices(), listLinks()]);
  cache = { at: Date.now(), rows, links };
  return cache;
}

/** Project header: where billing stands (50% advance → 50% on delivery) and the next step. */
export const ProjectBillingButton: React.FC<{ project: StudioProject }> = ({ project }) => {
  const { gates, setRoute } = useStudioOS();
  const [b, setB] = useState<BillingState | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((c) => alive && setB(billingState(project, projectInvoices(project.id, c.rows, c.links), isDelivered(project, gates))))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [project, gates]);
  const go = () => {
    const preset = b?.action?.preset || (b?.invoices.length ? "open" : "advance");
    try {
      sessionStorage.setItem(INVOICE_INTENT_KEY, JSON.stringify({ projectId: project.id, preset }));
    } catch {
      /* ignore */
    }
    cache = null;
    setRoute("invoices");
  };
  const tone = BILLING_TONE[b?.tone || "muted"];
  return (
    <button type="button" onClick={go} title={b ? `${b.hint}${b.action ? ` — ${b.action.label}` : ""}` : "Invoices"} className="sos-jelly sos-jelly-ghost inline-flex items-center gap-2 h-11 pl-4 pr-2 text-[13px]">
      <FileText className="w-4 h-4" /> Invoices
      {b && (
        <span className="px-2.5 h-7 inline-flex items-center rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: tone.bg, color: tone.text }}>
          {b.action && b.action.preset !== "open" ? b.action.label : b.label}
        </span>
      )}
    </button>
  );
};
