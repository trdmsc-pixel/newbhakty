import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Banknote, CircleHelp, Clock, Landmark, Link2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useMoneyHidden } from "../../privacy";
import { MoneyData, ccy, fmtDate, inr, inrRaw, inrShort, moneySummary , type MoneyClient } from "./data";
import { Card, ClientName, Empty } from "./ui";
import type { MoneyTab } from "./MoneyTabs";

export const OverviewTab: React.FC<{ data: MoneyData; fyStart: number; version: number; goto: (t: MoneyTab, focus?: string) => void }> = ({ data, fyStart, version, goto }) => {
  const hidden = useMoneyHidden();
  const [retry, setRetry] = useState(0);
  const [s, setS] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let active = true;
    setS(null);
    setErr("");
    moneySummary(fyStart)
      .then((summary) => { if (active) setS(summary); })
      .catch((error: unknown) => {
        if (active) setErr(error instanceof Error ? error.message : "Please check your connection and try again.");
      });
    return () => { active = false; };
  }, [fyStart, version, retry]);
  const clients = useMemo(() => new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c])), [data.clients]);

  if (err) return <Card title="Money overview unavailable">
    <div role="alert" className="space-y-3 py-2">
      <p className="text-sm" style={{ color: "var(--sos-text-2)" }}>{err}</p>
      <button type="button" onClick={() => setRetry((n) => n + 1)} className="text-sm font-semibold min-h-11 px-3 rounded-xl" style={{ color: "var(--sos-primary)", background: "var(--sos-violet-soft)" }}>
        Try again
      </button>
    </div>
  </Card>;
  if (!s) return <div role="status" aria-label="Loading money" className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[0,1,2,3].map((i) => <div key={i} className="sos-card p-4 animate-pulse"><div className="h-3 w-24 rounded bg-[var(--sos-surface-2)]" /><div className="h-7 w-32 rounded bg-[var(--sos-surface-2)] mt-3" /></div>)}</div>;

  const rec = s.received;
  const out = s.outstanding;
  const bank = s.bank;
  const attention: { icon: React.ReactNode; text: string; sub: string; tab: MoneyTab; tone: string }[] = [];
  if (rec.unmatched_count > 0)
    attention.push({ icon: <Link2 className="w-4 h-4" />, text: `${rec.unmatched_count} receipt${rec.unmatched_count === 1 ? "" : "s"} to match`, sub: `${inr(rec.unmatched_inr)} not linked to an invoice yet`, tab: "reconcile", tone: "#9A3412" });
  if (rec.unidentified_count > 0)
    attention.push({ icon: <CircleHelp className="w-4 h-4" />, text: `${rec.unidentified_count} payer${rec.unidentified_count === 1 ? "" : "s"} not recognised`, sub: "Tell Money who paid, once, and it remembers", tab: "reconcile", tone: "#9A3412" });
  if (out.overdue_count > 0)
    attention.push({ icon: <AlertTriangle className="w-4 h-4" />, text: out.overdue_count + " overdue " + (out.overdue_count === 1 ? "invoice" : "invoices"), sub: out.over_30_count ? out.over_30_count + " over 30 days late, including part-paid balances" : "Includes any part-paid balances past their due date", tab: "invoices", tone: "#B42318" });
  if (s.recorded_not_matched.count > 0)
    attention.push({ icon: <Clock className="w-4 h-4" />, text: `${s.recorded_not_matched.count} recorded payment${s.recorded_not_matched.count === 1 ? "" : "s"} to confirm`, sub: "Marked paid on the invoice, not matched to a bank receipt yet", tab: "reconcile", tone: "var(--sos-primary)" });


  return (
    <div className="space-y-4">
      <div className="sos-figures grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <Stat label={`Received · ${s.fy}`} value={inr(rec.total_inr)} sub={`${rec.count} bank credit${rec.count === 1 ? "" : "s"}`} icon={<Banknote className="w-4 h-4" />} />
        <Stat label="Matched to invoices" value={inr(rec.matched_inr)} sub={rec.unmatched_count ? `${inr(rec.unmatched_inr)} still to match` : "Everything matched"} onClick={() => goto("reconcile")} />
        <Stat
          label="Outstanding"
          value={inr(out.total_inr)}
          sub={(out.by_currency || []).map((c: any) => ccy(c.amount, c.currency)).join(" + ") || "Nothing outstanding"}
          onClick={() => goto("invoices")}
          tone={out.overdue_count ? "#9A3412" : undefined}
        />
        <Stat
          label="Bank balance (statement)"
          value={bank?.closing_balance !== undefined && bank?.closing_balance !== null ? inr(bank.closing_balance) : "—"}
          sub={bank ? `${bank.name} ••${bank.account_last4} · ${fmtDate(bank.as_of_date)}` : "Add a statement checkpoint"}
          icon={<Landmark className="w-4 h-4" />}
        />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Money in, month by month" className="lg:col-span-2">
          <ReceiptsByMonth months={s.by_month || []} hidden={hidden} onOpenReceipts={() => goto("receipts")} />
        </Card>

        <Card title="Needs attention">
          {attention.length === 0 ? (
            <Empty>No overdue or unconfirmed items need attention. Check Reconcile when new receipts arrive.</Empty>
          ) : (
            <ul className="space-y-1">
              {attention.map((a) => (
                <li key={a.text}>
                  <button type="button" onClick={() => goto(a.tab)} className="w-full flex items-start gap-3 p-2.5 rounded-[14px] text-left hover:bg-[var(--sos-surface-2)]">
                    <span className="mt-0.5 shrink-0" style={{ color: a.tone }}>
                      {a.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                        {a.text}
                      </span>
                      <span className="block text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                        {a.sub}
                      </span>
                    </span>
                    <ArrowRight className="w-4 h-4 mt-1 shrink-0" style={{ color: "var(--sos-text-3)" }} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title={`Top clients · ${s.fy}`} action={<button type="button" className="text-[13px] font-semibold" style={{ color: "var(--sos-primary)" }} onClick={() => goto("clients")}>All clients</button>}>
          {(s.top_clients || []).length === 0 ? (
            <Empty>No receipts linked to a client this year. Use Reconcile to identify a payer.</Empty>
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--sos-border)" }}>
              {s.top_clients.map((c: any) => {
                const pct = rec.total_inr ? Math.round((Number(c.inr) / Number(rec.total_inr)) * 100) : 0;
                return (
                  <li key={c.client_id} className="py-2.5 flex items-center gap-3">
                    <div className="flex-1 min-w-0 text-[14px]" style={{ color: "var(--sos-text-1)" }}>
                      <ClientName client={clients.get(c.client_id)} fallback={c.name} />
                      {!hidden && <div aria-hidden="true" className="h-1.5 rounded-full mt-1.5" style={{ background: "var(--sos-surface-2)" }}>
                        <div className="h-1.5 rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: "var(--sos-primary)" }} />
                      </div>}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                        {inr(c.inr)}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                        {c.count} credit{c.count === 1 ? "" : "s"}{!hidden && ` · ${pct}%`}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Waiting for money" action={<button type="button" className="text-[13px] font-semibold" style={{ color: "var(--sos-primary)" }} onClick={() => goto("invoices")}>Invoices tracker</button>}>
          {(out.invoices || []).length === 0 ? (
            <Empty>No open invoices. Open the tracker to review paid invoices or register one issued elsewhere.</Empty>
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--sos-border)" }}>
              {out.invoices.slice(0, 6).map((i: any) => (
                <li key={i.invoice_id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                      {i.number}
                    </div>
                    <div className="text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>
                      {i.confidential ? "Confidential client" : i.client} · {i.days_overdue > 0 ? `${i.days_overdue} days overdue` : `due ${fmtDate(i.due_date)}`}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[14px] font-semibold sos-tabular" style={{ color: i.days_overdue > 30 ? "#B42318" : "var(--sos-text-1)" }}>
                      {ccy(i.outstanding, i.currency)}
                    </div>
                    {i.currency !== "INR" && (
                      <div className="text-[11px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                        ≈ {inr(i.outstanding_inr)}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {(s.demo_excluded.receipts_inr > 0 || s.demo_excluded.open_invoices > 0) && (
        <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
          Demo clients are left out of every total here.
        </p>
      )}
    </div>
  );
};

type SummaryMonth = { month: string; label: string; matched_inr: number | string; unmatched_inr: number | string };

const ReceiptsByMonth: React.FC<{ months: SummaryMonth[]; hidden: boolean; onOpenReceipts: () => void }> = ({ months, hidden, onOpenReceipts }) => {
  const bars = hidden ? [] : months.map((m) => ({
    label: m.label,
    matched: Number(m.matched_inr) || 0,
    unmatched: Number(m.unmatched_inr) || 0,
  }));
  const hasReceipts = bars.some((m) => m.matched !== 0 || m.unmatched !== 0);
  return <>
    {hidden ? (
      <Empty>Chart hidden for privacy. Use Show amounts to view the monthly breakdown.</Empty>
    ) : hasReceipts ? (
      <>
        <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: "var(--sos-text-2)" }}>
          <span className="font-semibold">Amount (INR)</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-sm" style={{ background: "#17663F" }} /> Matched to invoices</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-sm" style={{ background: "#F59E0B" }} /> Still to match</span>
        </div>
        <div className="h-[240px] min-w-0 -ml-2 mt-2" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart accessibilityLayer={false} data={bars} margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--sos-border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={14} tick={{ fontSize: 11, fill: "var(--sos-text-2)" }} />
              <YAxis tickLine={false} axisLine={false} width={52} tick={{ fontSize: 11, fill: "var(--sos-text-2)" }} tickFormatter={inrShort} />
              <Tooltip
                cursor={{ fill: "var(--sos-surface-2)" }}
                formatter={(v: any, n: any) => [inrRaw(Number(v)), n]}
                contentStyle={{ borderRadius: 12, border: "1px solid var(--sos-border)", background: "var(--sos-surface)", fontSize: 12 }}
              />
              <Bar dataKey="matched" name="Matched to invoices" stackId="a" fill="#17663F" isAnimationActive={false} />
              <Bar dataKey="unmatched" name="Still to match" stackId="a" fill="#F59E0B" radius={[6, 6, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-center text-xs" style={{ color: "var(--sos-text-2)" }}>Financial-year month</p>
      </>
    ) : (
      <div className="text-center py-4">
        <p className="text-sm" style={{ color: "var(--sos-text-2)" }}>No receipts in this financial year. Import a bank statement or add a receipt to start tracking.</p>
        <button type="button" onClick={onOpenReceipts} className="inline-flex items-center min-h-11 gap-1.5 text-sm font-semibold" style={{ color: "var(--sos-primary)" }}>
          Open Receipts <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    )}
    {months.length > 0 && <details className="mt-3 border-t" style={{ borderColor: "var(--sos-border)" }}>
      <summary className="cursor-pointer min-h-11 py-3 text-sm font-semibold" style={{ color: "var(--sos-primary)" }}>Monthly data table</summary>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[19rem] text-sm">
          <caption className="text-left pb-2 text-xs" style={{ color: "var(--sos-text-2)" }}>
            Receipt amounts by month in INR{hidden ? " · amounts hidden" : ""}
          </caption>
          <thead>
            <tr style={{ color: "var(--sos-text-2)" }}>
              <th scope="col" className="text-left p-2">Month</th>
              <th scope="col" className="text-right p-2">Matched</th>
              <th scope="col" className="text-right p-2">Still to match</th>
              <th scope="col" className="text-right p-2">Total</th>
            </tr>
          </thead>
          <tbody className="sos-tabular">
            {months.map((m) => {
              const matched = hidden ? 0 : Number(m.matched_inr) || 0;
              const unmatched = hidden ? 0 : Number(m.unmatched_inr) || 0;
              const cell = (value: number) => hidden ? <span aria-label="Amount hidden">₹ ••••••</span> : inrRaw(value);
              return <tr key={m.month} className="border-t" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
                <th scope="row" className="p-2 text-left font-medium">{m.label}</th>
                <td className="p-2 text-right whitespace-nowrap">{cell(matched)}</td>
                <td className="p-2 text-right whitespace-nowrap">{cell(unmatched)}</td>
                <td className="p-2 text-right whitespace-nowrap font-semibold">{cell(matched + unmatched)}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </details>}
  </>;
};

const Stat: React.FC<{ label: string; value: string; sub?: string; icon?: React.ReactNode; onClick?: () => void; tone?: string }> = ({ label, value, sub, icon, onClick, tone }) => {
  const Tag: any = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick} className="sos-card p-4 md:p-5 text-left w-full min-w-0">
      <p className="text-[12px] font-semibold flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}>
        {icon}
        <span className="truncate">{label}</span>
      </p>
      <p className="sos-num text-[22px] md:text-[24px] font-semibold mt-1 truncate" style={{ color: tone || "var(--sos-text-1)" }}>
        {value}
      </p>
      {sub && (
        <p className="text-[12px] mt-0.5 truncate" style={{ color: "var(--sos-text-3)" }}>
          {sub}
        </p>
      )}
    </Tag>
  );
};
