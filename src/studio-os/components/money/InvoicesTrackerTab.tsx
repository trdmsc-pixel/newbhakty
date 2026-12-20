import { daysInvoiceOverdue, isOpenTaxInvoice, isRecordedAllocation } from "../../../invoicing/financeStatus";
import React, { useMemo, useState } from "react";
import { FilePlus2, Percent } from "lucide-react";
import { useStudioOS } from "../../StudioOSContext";
import { ThemedSelect } from "../../../components/ThemedSelect";
import { askPrompt } from "../../../components/ConfirmDialog";
import { useMoneyHidden } from "../../privacy";
import { MoneyData, MoneyInvoice, ccy, fmtDate, inr, invoiceRate, registerExternalInvoice, setTds, todayStr , type MoneyClient } from "./data";
import { Btn, ClientName, Empty, Field, Modal, Pill, Segmented, inputCls, inputStyle } from "./ui";

type Bucket = "all" | "current" | "1-30" | "31-60" | "61-90" | "90+" | "paid";
const bucketOf = (i: MoneyInvoice): Exclude<Bucket, "all"> => {
  if (!isOpenTaxInvoice(i)) return "paid";
  const d = daysInvoiceOverdue(i);
  if (!d) return "current";
  return d <= 30 ? "1-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "90+";
};
const BUCKET_LABEL: Record<Exclude<Bucket, "all">, string> = { current: "Not due", "1-30": "1–30 days late", "31-60": "31–60", "61-90": "61–90", "90+": "90+ days", paid: "Paid" };

export const InvoicesTrackerTab: React.FC<{ data: MoneyData; reload: () => Promise<void> }> = ({ data, reload }) => {
  useMoneyHidden();
  const { pushToast } = useStudioOS();
  const [bucket, setBucket] = useState<Bucket>("all");
  const [adding, setAdding] = useState(false);
  const clients = useMemo(() => new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c])), [data.clients]);
  const receipts = useMemo(() => new Map(data.receipts.map((r) => [r.id, r])), [data.receipts]);
  const byInv = useMemo(() => {
    const m = new Map<string, typeof data.allocations>();
    for (const a of data.allocations) m.set(a.invoice_id, [...(m.get(a.invoice_id) || []), a]);
    return m;
  }, [data.allocations]);

  const all = data.invoices.filter((i) => i.kind === "tax_invoice" && i.status !== "cancelled");
  const real = all.filter((i) => !(i.client_id && clients.get(i.client_id)?.is_demo));
  const rows = all.filter((i) => bucket === "all" || bucketOf(i) === bucket);
  const sums = (Object.keys(BUCKET_LABEL) as Exclude<Bucket, "all">[])
    .filter((b) => b !== "paid")
    .map((b) => ({ b, n: real.filter((i) => bucketOf(i) === b).length, inr: real.filter((i) => bucketOf(i) === b).reduce((t, i) => t + i.amount_payable * invoiceRate(i), 0) }));

  const editTds = async (i: MoneyInvoice) => {
    const cur = i.tds_withheld ?? (Number(i.doc?.tdsAmount) || 0);
    const v = await askPrompt(`TDS the client deducted on ${i.number}, in ${i.currency} (0 or empty to clear)`, cur ? String(cur) : "");
    if (v === null) return;
    const n = v.trim() === "" ? null : Number(v);
    if (n !== null && !(n >= 0)) return pushToast("Enter a number", "warn");
    try {
      await setTds(i.id, n === 0 ? null : n);
      await reload();
      pushToast(n ? `${i.number}: TDS ${i.currency} ${n} recorded` : `${i.number}: TDS cleared`, "success");
    } catch (e: any) {
      pushToast(e.message, "warn");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {sums.map((s) => (
          <button key={s.b} type="button" onClick={() => setBucket(bucket === s.b ? "all" : s.b)} className="sos-card p-3 md:p-4 text-left" style={bucket === s.b ? { outline: "2px solid var(--sos-primary)" } : undefined}>
            <p className="text-[12px] font-semibold" style={{ color: s.b === "current" ? "var(--sos-text-2)" : s.b === "1-30" ? "#9A3412" : "#B42318" }}>
              {BUCKET_LABEL[s.b]}
            </p>
            <p className="sos-num text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              {inr(s.inr)}
            </p>
            <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
              {s.n} invoice{s.n === 1 ? "" : "s"}
            </p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="Filter"
          value={bucket}
          onChange={setBucket}
          options={[{ v: "all", l: "All" }, ...(["current", "1-30", "31-60", "61-90", "90+", "paid"] as const).map((b) => ({ v: b as Bucket, l: BUCKET_LABEL[b] }))]}
        />
        <Btn icon={<FilePlus2 className="w-4 h-4" />} onClick={() => setAdding(true)} title="An invoice made outside Studio OS (old Word / PDF), so receipts can be matched to it">
          Track external invoice
        </Btn>
      </div>

      <div className="sos-card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>No invoices here.</Empty>
        ) : (
          <table className="w-full text-left min-w-[860px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                {["Invoice", "Client", "Due", "Total", "Received", "Outstanding", "FX difference", ""].map((h, k) => (
                  <th key={h + k} scope="col" className={`py-3 px-3 font-semibold ${k >= 3 && k <= 6 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const al = byInv.get(i.id) || [];
                const bank = al.filter((a) => !isRecordedAllocation(a.method));
                const recorded = al.filter((a) => isRecordedAllocation(a.method)).reduce((t, a) => t + a.amount_invoice_ccy, 0);
                const bankCcy = bank.reduce((t, a) => t + a.amount_invoice_ccy, 0);
                const bankInr = bank.reduce((t, a) => t + a.amount_inr, 0);
                const fxDiff = i.currency !== "INR" && bank.length ? bankInr - bankCcy * invoiceRate(i) : null;
                const b = bucketOf(i);
                const c = i.client_id ? clients.get(i.client_id) : null;
                const tds = i.tds_withheld ?? (Number(i.doc?.tdsAmount) || 0);
                const lastDate = bank.map((a) => (a.receipt_id ? receipts.get(a.receipt_id)?.txn_date : null)).filter(Boolean).sort().pop();
                return (
                  <tr key={i.id} className="border-t align-top" style={{ borderColor: "var(--sos-border)" }}>
                    <td className="py-3 px-3">
                      <div className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                        {i.number}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {i.origin === "external" && <Pill>External</Pill>}
                        {tds > 0 && <Pill tone="blue">TDS {ccy(tds, i.currency)}</Pill>}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[13px] max-w-[200px]" style={{ color: "var(--sos-text-1)" }}>
                      <ClientName client={c} fallback="No client" />
                      <div className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                        Issued {fmtDate(i.issue_date)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[13px] whitespace-nowrap">
                      <div style={{ color: "var(--sos-text-2)" }}>{fmtDate(i.due_date)}</div>
                      <Pill tone={b === "paid" ? "green" : b === "current" ? "grey" : b === "1-30" ? "amber" : "red"}>{BUCKET_LABEL[b]}</Pill>
                    </td>
                    <td className="py-3 px-3 text-right text-[13px] sos-tabular whitespace-nowrap" style={{ color: "var(--sos-text-1)" }}>
                      {ccy(i.total, i.currency)}
                    </td>
                    <td className="py-3 px-3 text-right text-[13px] sos-tabular whitespace-nowrap">
                      <div style={{ color: "var(--sos-text-1)" }}>{ccy(bankCcy, i.currency)} <span className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>bank</span></div>
                      {recorded > 0 && (
                        <div className="text-[11px]" style={{ color: "var(--sos-primary)" }} title="Marked paid on the invoice, not yet matched to a bank receipt">
                          + {ccy(recorded, i.currency)} recorded
                        </div>
                      )}
                      {lastDate && (
                        <div className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                          last {fmtDate(lastDate)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right text-[13px] font-semibold sos-tabular whitespace-nowrap" style={{ color: i.amount_payable > 0.5 ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
                      {ccy(i.amount_payable, i.currency)}
                      {i.currency !== "INR" && i.amount_payable > 0.5 && (
                        <div className="text-[11px] font-normal" style={{ color: "var(--sos-text-3)" }}>
                          ≈ {inr(i.amount_payable * invoiceRate(i))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right text-[13px] sos-tabular whitespace-nowrap" style={{ color: fxDiff === null ? "var(--sos-text-3)" : fxDiff >= 0 ? "#17663F" : "#B42318" }} title={fxDiff === null ? "" : `Bank rupees vs invoice rate ${i.fx_rate}`}>
                      {fxDiff === null ? "—" : `${fxDiff >= 0 ? "+" : "−"}${inr(Math.abs(fxDiff))}`}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Btn kind="quiet" icon={<Percent className="w-3.5 h-3.5" />} onClick={() => editTds(i)} title="The client paid net of TDS">
                        TDS
                      </Btn>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
        An invoice is paid when bank receipts cover its total less any TDS the client deducted. Demo clients are shown here but never counted in totals.
      </p>
      {adding && <ExternalInvoiceModal data={data} reload={reload} onClose={() => setAdding(false)} />}
    </div>
  );
};

const ExternalInvoiceModal: React.FC<{ data: MoneyData; reload: () => Promise<void>; onClose: () => void }> = ({ data, reload, onClose }) => {
  const { pushToast } = useStudioOS();
  const [f, setF] = useState({ number_text: "", client_id: "", total: "", currency: "INR", issue_date: todayStr(), due_date: "", fx_rate: "", tds_withheld: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (!f.number_text.trim() || !f.client_id || !(Number(f.total) > 0)) return pushToast("Number, client and total are required", "warn");
    setBusy(true);
    try {
      const res: any = await registerExternalInvoice({
        number_text: f.number_text.trim(),
        client_id: f.client_id,
        total: Number(f.total),
        currency: f.currency,
        issue_date: f.issue_date || null,
        due_date: f.due_date || null,
        fx_rate: f.fx_rate ? Number(f.fx_rate) : null,
        tds_withheld: f.tds_withheld ? Number(f.tds_withheld) : null,
        notes: f.notes,
      });
      await reload();
      pushToast(`${res.number} is now tracked${res.suggested_receipts?.length ? ` · ${res.suggested_receipts.length} receipt(s) may match` : ""}`, "success");
      onClose();
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Track an external invoice" sub="Made outside Studio OS. It keeps its own number and never uses the invoice sequence." onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Invoice number (as printed)">
          <input value={f.number_text} onChange={set("number_text")} className={inputCls} style={inputStyle} />
        </Field>
        <Field label="Client">
          <ThemedSelect value={f.client_id} onChange={set("client_id")} className={inputCls} style={inputStyle}>
            <option value="">Pick a client</option>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.is_confidential ? "Confidential client" : c.name}
                {c.is_demo ? " (demo)" : ""}
              </option>
            ))}
          </ThemedSelect>
        </Field>
        <Field label="Total">
          <input inputMode="decimal" value={f.total} onChange={set("total")} className={`${inputCls} sos-tabular`} style={inputStyle} />
        </Field>
        <Field label="Currency">
          <ThemedSelect value={f.currency} onChange={set("currency")} className={inputCls} style={inputStyle}>
            <option>INR</option>
            <option>USD</option>
            <option>EUR</option>
            <option>GBP</option>
          </ThemedSelect>
        </Field>
        <Field label="Issued">
          <input type="date" value={f.issue_date} onChange={set("issue_date")} className={inputCls} style={inputStyle} />
        </Field>
        <Field label="Due">
          <input type="date" value={f.due_date} onChange={set("due_date")} className={inputCls} style={inputStyle} />
        </Field>
        {f.currency !== "INR" && (
          <Field label="Rupee rate on the invoice">
            <input inputMode="decimal" value={f.fx_rate} onChange={set("fx_rate")} className={`${inputCls} sos-tabular`} style={inputStyle} />
          </Field>
        )}
        <Field label={`TDS the client deducts (${f.currency})`} hint="Leave empty if none">
          <input inputMode="decimal" value={f.tds_withheld} onChange={set("tds_withheld")} className={`${inputCls} sos-tabular`} style={inputStyle} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} onClick={save}>
          Track invoice
        </Btn>
      </div>
    </Modal>
  );
};
