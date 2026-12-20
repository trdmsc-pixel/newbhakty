import { isOpenTaxInvoice } from "../../../invoicing/financeStatus";
import React, { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useStudioOS } from "../../StudioOSContext";
import { askConfirm } from "../../../components/ConfirmDialog";
import { useMoneyHidden } from "../../privacy";
import { MoneyData, addAlias, ccy, fmtDate, fyRange, inr, invoiceRate, removeAlias } from "./data";
import { Btn, ClientName, Empty, Pill, inputCls, inputStyle } from "./ui";

export const ClientsTab: React.FC<{ data: MoneyData; reload: () => Promise<void>; fyStart: number }> = ({ data, reload, fyStart }) => {
  useMoneyHidden();
  const { pushToast } = useStudioOS();
  const fy = fyRange(fyStart);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pattern, setPattern] = useState("");
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    return data.clients
      .map((c) => {
        const rec = data.receipts.filter((r) => r.client_id === c.id && r.status !== "ignored");
        const recFy = rec.filter((r) => r.txn_date >= fy.start && r.txn_date <= fy.end);
        const inv = data.invoices.filter((i) => i.client_id === c.id && i.kind === "tax_invoice" && i.status !== "cancelled");
        const open = inv.filter(isOpenTaxInvoice);
        const outstandingByCcy = new Map<string, number>();
        for (const i of open) outstandingByCcy.set(i.currency, (outstandingByCcy.get(i.currency) || 0) + i.amount_payable);
        return {
          c,
          receivedFy: recFy.reduce((t, r) => t + r.amount_inr, 0),
          receivedAll: rec.reduce((t, r) => t + r.amount_inr, 0),
          count: rec.length,
          last: rec.map((r) => r.txn_date).sort().pop() || null,
          outstandingInr: open.reduce((t, i) => t + i.amount_payable * invoiceRate(i), 0),
          outstandingByCcy: [...outstandingByCcy.entries()],
          invoices: inv.length,
          aliases: data.aliases.filter((a) => a.client_id === c.id),
          unmatched: rec.filter((r) => r.status === "unallocated" || r.status === "partly_allocated").length,
        };
      })
      .filter((x) => x.count || x.invoices || x.aliases.length)
      .sort((a, b) => b.receivedFy - a.receivedFy || b.outstandingInr - a.outstandingInr);
  }, [data, fy.start, fy.end]);
  const others = data.clients.filter((c) => !rows.some((r) => r.c.id === c.id));

  const add = async (clientId: string) => {
    if (pattern.replace(/[^A-Za-z0-9]/g, "").length < 3) return pushToast("Use at least 3 letters or digits from the narration", "warn");
    setBusy(true);
    try {
      const r: any = await addAlias(clientId, pattern.trim(), shared);
      setPattern("");
      setShared(false);
      await reload();
      pushToast(r.receipts_identified ? `Saved · ${r.receipts_identified} receipt(s) recognised` : "Saved", "success");
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy(false);
    }
  };

  const body = (x: (typeof rows)[number] | { c: (typeof data.clients)[number]; aliases: typeof data.aliases }) => (
    <div className="px-4 pb-4 space-y-3">
      <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
        Text in a bank narration that means this client paid. Money recognises new receipts from it.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {x.aliases.length === 0 && <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>No payer names yet.</span>}
        {x.aliases.map((a) => (
          <span key={a.id} className="inline-flex items-center gap-1 pl-3 pr-1 py-1 rounded-full text-[12px] font-mono" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
            {a.pattern}
            {a.is_ambiguous && <Pill tone="amber">shared payer</Pill>}
            <button
              type="button"
              aria-label={`Remove ${a.pattern}`}
              className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-[var(--sos-surface)]"
              onClick={async () => {
                if (!(await askConfirm(`Stop recognising "${a.pattern}" as this client? Receipts already matched stay as they are.`))) return;
                await removeAlias(a.id).catch((e) => pushToast(e.message, "warn"));
                await reload();
              }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="e.g. ARCULUS HOLDINGS" className={`${inputCls} font-mono`} style={inputStyle} aria-label="Payer name in the bank narration" />
        <label className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap px-1" style={{ color: "var(--sos-text-2)" }} title="A payment service used by several clients (e.g. Wise): only suggests this client">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Shared payer
        </label>
        <Btn kind="primary" busy={busy} icon={<Plus className="w-4 h-4" />} onClick={() => add(x.c.id)}>
          Add
        </Btn>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {rows.length === 0 && <Empty>No clients with money yet.</Empty>}
      {rows.map((x) => (
        <div key={x.c.id} className="sos-card overflow-hidden">
          <button type="button" onClick={() => setOpenId(openId === x.c.id ? null : x.c.id)} className="w-full p-4 grid grid-cols-2 md:grid-cols-[minmax(0,3fr)_repeat(3,minmax(0,2fr))] gap-3 text-left items-center" aria-expanded={openId === x.c.id}>
            <div className="col-span-2 md:col-span-1 min-w-0">
              <div className="text-[15px]" style={{ color: "var(--sos-text-1)" }}>
                <ClientName client={x.c} strong />
              </div>
              <div className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                {x.count} receipt{x.count === 1 ? "" : "s"} · {x.invoices} invoice{x.invoices === 1 ? "" : "s"}
                {x.last ? ` · last paid ${fmtDate(x.last)}` : ""}
                {x.unmatched ? ` · ${x.unmatched} to match` : ""}
              </div>
            </div>
            <Metric label={`Received ${fy.label}`} value={inr(x.receivedFy)} />
            <Metric label="Received, all time" value={inr(x.receivedAll)} />
            <Metric label="Outstanding" value={x.outstandingByCcy.length ? x.outstandingByCcy.map(([c, v]) => ccy(v, c)).join(" + ") : "—"} tone={x.outstandingInr > 0 ? "#9A3412" : undefined} />
          </button>
          {openId === x.c.id && body(x)}
        </div>
      ))}
      {others.length > 0 && (
        <details className="sos-card p-4">
          <summary className="cursor-pointer text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {others.length} other client{others.length === 1 ? "" : "s"} (no money yet)
          </summary>
          <ul className="mt-2 divide-y" style={{ borderColor: "var(--sos-border)" }}>
            {others.map((c) => (
              <li key={c.id}>
                <button type="button" className="w-full py-2.5 text-left text-[14px]" onClick={() => setOpenId(openId === c.id ? null : c.id)} style={{ color: "var(--sos-text-1)" }}>
                  <ClientName client={c} />
                </button>
                {openId === c.id && body({ c, aliases: data.aliases.filter((a) => a.client_id === c.id) })}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};

const Metric: React.FC<{ label: string; value: string; tone?: string }> = ({ label, value, tone }) => (
  <div className="min-w-0">
    <div className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
      {label}
    </div>
    <div className="text-[14px] font-semibold sos-tabular truncate" style={{ color: tone || "var(--sos-text-1)" }}>
      {value}
    </div>
  </div>
);
