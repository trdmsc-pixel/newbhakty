import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, RefreshCw } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { effectiveStatus, ExpensesPanel, GenerateInvoiceButton, InvoicesTable, LogInvoiceModal, MoneySummary, PayStatus } from "../components/Money";
import { MoneyEye, useMoneyHidden } from "../privacy";

/** Owner-only Money screen (also enforced by RLS on studio_payments / studio_expenses). */
export const MoneyScreen: React.FC = () => {
  useMoneyHidden();
  const { payments, settings, isOwner, reloadFromCloud, setRoute } = useStudioOS();
  // Invoices → Money: every issued invoice linked to a project gets (or refreshes) its row here.
  const [scan, setScan] = useState<{ busy: boolean; msg: string; unlinked: number }>({ busy: false, msg: "", unlinked: 0 });
  const runScan = useCallback(
    async (quiet = false) => {
      setScan((x) => ({ ...x, busy: true }));
      try {
        const { syncAllToMoney } = await import("../../invoicing/api");
        const r = await syncAllToMoney();
        await reloadFromCloud();
        setScan({ busy: false, unlinked: r.unlinked, msg: quiet ? "" : `Scanned invoices: ${r.synced} in Money.` });
      } catch (e: any) {
        setScan({ busy: false, unlinked: 0, msg: quiet ? "" : e?.message || "Scan failed." });
      }
    },
    [reloadFromCloud]
  );
  useEffect(() => {
    if (isOwner) void runScan(true);
  }, [isOwner]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<"invoices" | "expenses">("invoices");
  const [filter, setFilter] = useState<"all" | PayStatus>("all");
  const [logOpen, setLogOpen] = useState(false);
  const filtered = useMemo(() => (filter === "all" ? payments : payments.filter((p) => effectiveStatus(p) === filter)), [payments, filter]);

  if (!isOwner) return null;

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="sos-display text-[32px] md:text-[36px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>
            Money
          </h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            Invoices, receipts and TDS · owner only
            <span className="ml-2 text-[12px]" style={{ color: "var(--sos-text-3)" }}>1 USD = ₹{settings.usd_to_inr} · 1 EUR = ₹{settings.eur_to_inr}</span>
          </p>
        </div>
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
          <MoneyEye label />
          <button
            type="button"
            onClick={() => runScan(false)}
            disabled={scan.busy}
            title="Pull issued invoices from Invoices into Money (also runs automatically when you open Money)"
            className="sos-pill-btn px-4 h-11 text-[14px] font-semibold border inline-flex items-center gap-1.5"
            style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}
          >
            {scan.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Scan invoices
          </button>
          <button
            type="button"
            onClick={() => setLogOpen(true)}
            className="sos-pill-btn px-4 h-11 text-[14px] font-semibold border inline-flex items-center gap-1.5"
            style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}
          >
            <Plus className="w-4 h-4" /> Log Invoice
          </button>
          <GenerateInvoiceButton />
        </div>
      </div>

      {(scan.msg || scan.unlinked > 0) && (
        <div className="sos-card px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
          <span>
            {scan.msg} {scan.unlinked > 0 && `${scan.unlinked} issued invoice${scan.unlinked === 1 ? " isn't" : "s aren't"} linked to a project yet, so ${scan.unlinked === 1 ? "it's" : "they're"} not counted here.`}
          </span>
          {scan.unlinked > 0 && (
            <button type="button" className="font-semibold" style={{ color: "var(--sos-primary)" }} onClick={() => setRoute("invoices")}>
              Link them in Invoices →
            </button>
          )}
        </div>
      )}

      <MoneySummary payments={payments} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-full" style={{ background: "var(--sos-surface-2)" }} role="tablist">
          {(["invoices", "expenses"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className="px-5 min-h-[40px] rounded-full text-[13px] font-medium capitalize"
              style={{ background: tab === t ? "var(--sos-ink)" : "transparent", color: tab === t ? "var(--sos-ink-text)" : "var(--sos-text-2)" }}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === "invoices" && (
          <div className="flex flex-wrap gap-1.5" aria-label="Filter invoices">
            {(["all", "draft", "sent", "partly_paid", "overdue", "paid"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className="min-h-[36px] px-3 rounded-full text-[12px] font-medium capitalize"
                style={{ background: filter === f ? "var(--sos-violet-soft)" : "transparent", color: filter === f ? "var(--sos-primary)" : "var(--sos-text-2)" }}
              >
                {f.replace("_", " ")}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === "invoices" ? <InvoicesTable payments={filtered} /> : <ExpensesPanel />}
      {logOpen && <LogInvoiceModal onClose={() => setLogOpen(false)} />}
    </div>
  );
};
