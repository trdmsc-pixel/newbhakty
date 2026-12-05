import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { ThemedSelect } from "../../../components/ThemedSelect";
import { MoneyEye } from "../../privacy";
import { currentFyStart, fyRange, useMoneyData } from "./data";
import { Btn, Empty, Segmented, inputCls, inputStyle } from "./ui";
import { OverviewTab } from "./OverviewTab";
import { ReceiptsTab } from "./ReceiptsTab";
import { ReconcileTab } from "./ReconcileTab";
import { InvoicesTrackerTab } from "./InvoicesTrackerTab";
import { ClientsTab } from "./ClientsTab";
import { PnLTab } from "./PnLTab";

export type MoneyTab = "overview" | "receipts" | "reconcile" | "invoices" | "clients" | "pnl";
const TABS: { v: MoneyTab; l: string }[] = [
  { v: "overview", l: "Overview" },
  { v: "receipts", l: "Receipts" },
  { v: "reconcile", l: "Reconcile" },
  { v: "invoices", l: "Invoices" },
  { v: "clients", l: "Clients" },
  { v: "pnl", l: "P&L" },
];
const KEY = "sos_money_tab";

export const MoneyTabs: React.FC = () => {
  const { data, loading, error, reload } = useMoneyData();
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<MoneyTab>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab") as MoneyTab | null;
    const saved = (fromUrl || sessionStorage.getItem(KEY)) as MoneyTab | null;
    return saved && TABS.some((t) => t.v === saved) ? saved : "overview";
  });
  const [focus, setFocus] = useState<string | null>(() => new URLSearchParams(window.location.search).get("receipt"));
  const [invoiceFocus] = useState<string | null>(() => new URLSearchParams(window.location.search).get("invoice"));
  const [fyStart, setFyStart] = useState(currentFyStart());
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, tab);
    } catch {
      /* ignore */
    }
  }, [tab]);
  const refresh = useCallback(async () => {
    await reload();
    setVersion((v) => v + 1);
  }, [reload]);
  const goto = useCallback((t: MoneyTab, f?: string) => {
    setFocus(f || null);
    setTab(t);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  const unmatched = data.receipts.filter((r) => (r.status === "unallocated" || r.status === "partly_allocated") && r.category === "client_receipt").length;
  const years: number[] = [];
  for (let y = currentFyStart(); y >= 2024; y--) years.push(y);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <Segmented
          label="Money sections"
          value={tab}
          onChange={(t) => goto(t)}
          options={TABS.map((t) => ({
            v: t.v,
            l:
              t.v === "reconcile" && unmatched ? (
                <span className="inline-flex items-center gap-1.5">
                  {t.l}
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold inline-flex items-center justify-center" style={{ background: "#F59E0B", color: "#1F1300" }}>
                    {unmatched}
                  </span>
                </span>
              ) : (
                t.l
              ),
          }))}
        />
        <div className="flex items-center gap-2">
          <ThemedSelect value={String(fyStart)} onChange={(e) => setFyStart(Number(e.target.value))} className={`${inputCls} w-[150px]`} style={inputStyle} aria-label="Financial year">
            {years.map((y) => (
              <option key={y} value={y}>
                {fyRange(y).label}
              </option>
            ))}
          </ThemedSelect>
          <MoneyEye label />
          <Btn onClick={refresh} icon={<RefreshCw className="w-4 h-4" />} aria-label="Refresh" title="Refresh" />
        </div>
      </div>
      {error && <p className="text-[13px]" style={{ color: "#B42318" }}>{error}</p>}
      {loading ? (
        <Empty>Loading money…</Empty>
      ) : tab === "overview" ? (
        <OverviewTab data={data} fyStart={fyStart} version={version} goto={goto} />
      ) : tab === "receipts" ? (
        <ReceiptsTab data={data} reload={refresh} fyStart={fyStart} goto={goto} />
      ) : tab === "reconcile" ? (
        <ReconcileTab data={data} reload={refresh} focus={focus} invoiceFocus={invoiceFocus} />
      ) : tab === "invoices" ? (
        <InvoicesTrackerTab data={data} reload={refresh} />
      ) : tab === "clients" ? (
        <ClientsTab data={data} reload={refresh} fyStart={fyStart} />
      ) : (
        <PnLTab data={data} fyStart={fyStart} version={version} />
      )}
    </div>
  );
};
