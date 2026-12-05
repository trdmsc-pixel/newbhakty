import React, { useMemo, useState } from "react";
import { Download, FileSpreadsheet, Link2, Plus, Search, Unlink } from "lucide-react";
import { useStudioOS } from "../../StudioOSContext";
import { ThemedSelect } from "../../../components/ThemedSelect";
import { askPrompt } from "../../../components/ConfirmDialog";
import { useMoneyHidden } from "../../privacy";
import {
  CATEGORY_LABEL,
  METHOD_LABEL,
  MoneyData,
  type MoneyClient,
  type MoneyInvoice,
  Receipt,
  ReceiptCategory,
  ReceiptStatus,
  STATUS_LABEL,
  ccy,
  ccyRaw,
  fmtDate,
  fyRange,
  inr,
  receiptParty,
  unallocate,
  updateReceipt,
  upsertReceipts,
} from "./data";
import { Btn, ClientName, Drawer, Empty, Field, Modal, Pill, StatusPill, inputCls, inputStyle, payerText } from "./ui";
import { downloadCsv, downloadXlsx } from "./xlsx";
import type { MoneyTab } from "./MoneyTabs";

type Props = { data: MoneyData; reload: () => Promise<void>; fyStart: number; goto: (t: MoneyTab, focus?: string) => void };

export const ReceiptsTab: React.FC<Props> = ({ data, reload, fyStart, goto }) => {
  useMoneyHidden();
  const fy = fyRange(fyStart);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "open" | ReceiptStatus>("all");
  const [clientId, setClientId] = useState("");
  const [allYears, setAllYears] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const clients = useMemo(() => new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c])), [data.clients]);
  const invoices = useMemo(() => new Map<string, MoneyInvoice>(data.invoices.map((i) => [i.id, i])), [data.invoices]);
  const allocsBy = useMemo(() => {
    const m = new Map<string, typeof data.allocations>();
    for (const a of data.allocations) if (a.receipt_id) m.set(a.receipt_id, [...(m.get(a.receipt_id) || []), a]);
    return m;
  }, [data.allocations]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.receipts.filter((r) => {
      if (!allYears && (r.txn_date < fy.start || r.txn_date > fy.end)) return false;
      if (status === "open" && !["unallocated", "partly_allocated"].includes(r.status)) return false;
      if (status !== "all" && status !== "open" && r.status !== status) return false;
      if (clientId && r.client_id !== clientId && r.suggested_client_id !== clientId) return false;
      if (needle) {
        const c = r.client_id ? clients.get(r.client_id) : null;
        const hay = [r.narration, r.payer_label, r.bank_ref, c && !c.is_confidential ? c.name : "", String(r.amount_inr), r.notes].join(" ").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [data.receipts, q, status, clientId, allYears, fy.start, fy.end, clients]);

  const total = rows.reduce((t, r) => t + r.amount_inr, 0);
  const sheetRows = () => [
    ["Date", "Value date", "Payer", "Client", "Bank ref", "Amount (₹)", "Foreign", "Rate", "Category", "Status", "Matched (₹)", "Invoices", "Narration", "Notes"],
    ...rows.map((r) => {
      const c = r.client_id ? clients.get(r.client_id) : null;
      return [
        r.txn_date,
        r.value_date || "",
        payerText(r, c),
        c ? (c.is_confidential ? "Confidential client" : c.name) : "",
        r.bank_ref || "",
        r.amount_inr,
        r.fx_currency ? `${r.fx_currency} ${r.fx_amount}` : "",
        r.fx_rate ?? "",
        CATEGORY_LABEL[r.category],
        STATUS_LABEL[r.status],
        r.allocated_inr,
        (allocsBy.get(r.id) || []).map((a) => invoices.get(a.invoice_id)?.number).filter(Boolean).join(", "),
        c?.is_confidential ? "" : r.narration,
        r.notes || "",
      ];
    }),
  ];
  const fileBase = `receipts-${allYears ? "all" : fy.label.replace(/\s/g, "")}`;
  const current = open ? data.receipts.find((r) => r.id === open) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-3">
        <label className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search payer, ref, amount, note" className={`${inputCls} pl-10`} style={inputStyle} aria-label="Search receipts" />
        </label>
        <div className="grid grid-cols-2 md:flex gap-2">
          <ThemedSelect value={status} onChange={(e) => setStatus(e.target.value as any)} className={`${inputCls} md:w-[160px]`} style={inputStyle} aria-label="Status">
            <option value="all">All statuses</option>
            <option value="open">Still to match</option>
            {(Object.keys(STATUS_LABEL) as ReceiptStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </ThemedSelect>
          <ThemedSelect value={clientId} onChange={(e) => setClientId(e.target.value)} className={`${inputCls} md:w-[200px]`} style={inputStyle} aria-label="Client">
            <option value="">All clients</option>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.is_confidential ? "Confidential client" : c.name}
                {c.is_demo ? " (demo)" : ""}
              </option>
            ))}
          </ThemedSelect>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => setAllYears((v) => !v)} aria-pressed={allYears} title="Show every year, not just the selected FY">
            {allYears ? "All years" : fy.label}
          </Btn>
          <Btn icon={<Download className="w-4 h-4" />} onClick={() => downloadCsv(`${fileBase}.csv`, sheetRows())}>
            CSV
          </Btn>
          <Btn icon={<FileSpreadsheet className="w-4 h-4" />} onClick={() => downloadXlsx(`${fileBase}.xlsx`, [{ name: "Receipts", rows: sheetRows() }])}>
            XLSX
          </Btn>
          <Btn kind="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setAdding(true)}>
            Add receipt
          </Btn>
        </div>
      </div>

      <div className="text-[13px] flex flex-wrap gap-x-4 gap-y-1" style={{ color: "var(--sos-text-2)" }}>
        <span>
          {rows.length} receipt{rows.length === 1 ? "" : "s"} · <b className="sos-tabular">{inr(total)}</b>
        </span>
        <span>Every row is one credit on the bank statement.</span>
      </div>

      <div className="sos-card overflow-hidden">
        {rows.length === 0 ? (
          <Empty>No receipts match these filters.</Empty>
        ) : (
          <>
            {/* Phone: cards */}
            <ul className="md:hidden divide-y" style={{ borderColor: "var(--sos-border)" }}>
              {rows.map((r) => {
                const p = receiptParty(r, clients);
                return (
                  <li key={r.id}>
                    <button type="button" onClick={() => setOpen(r.id)} className="w-full p-4 text-left space-y-1">
                      <div className="flex justify-between gap-3">
                        <span className="text-[14px] font-semibold min-w-0 truncate" style={{ color: "var(--sos-text-1)" }}>
                          {p.client ? <ClientName client={p.client} /> : payerText(r, null)}
                        </span>
                        <span className="text-[14px] font-semibold sos-tabular shrink-0" style={{ color: "var(--sos-text-1)" }}>
                          {inr(r.amount_inr)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                        <span>
                          {fmtDate(r.txn_date)}
                          {r.fx_currency ? ` · ${ccy(r.fx_amount || 0, r.fx_currency)}` : ""}
                        </span>
                        <StatusPill status={r.status} />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            {/* Desktop: table */}
            <table className="hidden md:table w-full text-left">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                  {["Date", "From", "Bank ref", "Amount", "Status", "Matched to"].map((h, i) => (
                    <th key={h} scope="col" className={`py-3 px-3 font-semibold ${i === 3 ? "text-right" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const p = receiptParty(r, clients);
                  const al = allocsBy.get(r.id) || [];
                  return (
                    <tr key={r.id} onClick={() => setOpen(r.id)} className="border-t cursor-pointer hover:bg-[var(--sos-surface-2)]" style={{ borderColor: "var(--sos-border)" }}>
                      <td className="py-3 px-3 text-[13px] sos-tabular whitespace-nowrap" style={{ color: "var(--sos-text-2)" }}>
                        {fmtDate(r.txn_date)}
                      </td>
                      <td className="py-3 px-3 text-[13px] max-w-[280px]" style={{ color: "var(--sos-text-1)" }}>
                        <div className="truncate">{p.client ? <ClientName client={p.client} strong /> : <b>{payerText(r, null)}</b>}</div>
                        <div className="text-[11px] truncate" style={{ color: "var(--sos-text-3)" }}>
                          {p.client ? payerText(r, p.client) : p.suggested ? `Maybe ${p.suggested.is_confidential ? "a confidential client" : p.suggested.name}?` : "Payer not recognised"}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-[12px] font-mono" style={{ color: "var(--sos-text-3)" }}>
                        {r.bank_ref || "—"}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                          {inr(r.amount_inr)}
                        </div>
                        {r.fx_currency && (
                          <div className="text-[11px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                            {ccy(r.fx_amount || 0, r.fx_currency)} @ {r.fx_rate}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="py-3 px-3 text-[12px]" style={{ color: "var(--sos-text-2)" }}>
                        {al.length ? al.map((a) => invoices.get(a.invoice_id)?.number).join(", ") : r.category !== "client_receipt" ? CATEGORY_LABEL[r.category] : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>

      {current && <ReceiptDrawer r={current} data={data} reload={reload} onClose={() => setOpen(null)} goto={goto} />}
      {adding && <AddReceiptModal data={data} reload={reload} onClose={() => setAdding(false)} />}
    </div>
  );
};

export const ReceiptDrawer: React.FC<{ r: Receipt; data: MoneyData; reload: () => Promise<void>; onClose: () => void; goto: (t: MoneyTab, focus?: string) => void }> = ({ r, data, reload, onClose, goto }) => {
  const { pushToast } = useStudioOS();
  const [busy, setBusy] = useState("");
  const clients = new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c]));
  const invoices = new Map<string, MoneyInvoice>(data.invoices.map((i) => [i.id, i]));
  const allocs = data.allocations.filter((a) => a.receipt_id === r.id);
  const p = receiptParty(r, clients);
  const acc = data.accounts.find((a) => a.id === r.account_id);
  const [notes, setNotes] = useState(r.notes || "");

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      await reload();
      pushToast(ok, "success");
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy("");
    }
  };

  return (
    <Drawer title={inr(r.amount_inr)} sub={`${fmtDate(r.txn_date)} · ${acc ? `${acc.name} ••${acc.account_last4}` : "Bank"}`} onClose={onClose}>
      <div className="flex flex-wrap gap-1.5">
        <StatusPill status={r.status} />
        <Pill>{CATEGORY_LABEL[r.category]}</Pill>
        {r.source === "claude_connector" && <Pill tone="violet">Logged by Claude</Pill>}
        {r.fx_currency && <Pill tone="blue">{ccyRaw(r.fx_amount || 0, r.fx_currency)} @ {r.fx_rate}</Pill>}
      </div>

      <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-[13px]">
        <dt style={{ color: "var(--sos-text-3)" }}>Payer</dt>
        <dd className="col-span-2 break-words" style={{ color: "var(--sos-text-1)" }}>
          {payerText(r, p.client)}
        </dd>
        <dt style={{ color: "var(--sos-text-3)" }}>Narration</dt>
        <dd className="col-span-2 break-words font-mono text-[12px]" style={{ color: "var(--sos-text-2)" }}>
          {p.client?.is_confidential ? "Hidden (confidential client)" : r.narration || "—"}
        </dd>
        <dt style={{ color: "var(--sos-text-3)" }}>Bank ref</dt>
        <dd className="col-span-2 font-mono text-[12px]" style={{ color: "var(--sos-text-1)" }}>
          {r.bank_ref || "None on the statement"}
        </dd>
        {r.value_date && r.value_date !== r.txn_date && (
          <>
            <dt style={{ color: "var(--sos-text-3)" }}>Value date</dt>
            <dd className="col-span-2">{fmtDate(r.value_date)}</dd>
          </>
        )}
        {r.fx_charges_inr ? (
          <>
            <dt style={{ color: "var(--sos-text-3)" }}>Bank charges</dt>
            <dd className="col-span-2 sos-tabular">{inr(r.fx_charges_inr)}</dd>
          </>
        ) : null}
        <dt style={{ color: "var(--sos-text-3)" }}>Matched</dt>
        <dd className="col-span-2 sos-tabular">
          {inr(r.allocated_inr)} of {inr(r.amount_inr)}
        </dd>
      </dl>

      <section className="space-y-2">
        <h4 className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
          Matched to
        </h4>
        {allocs.length === 0 ? (
          <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
            Not matched to an invoice.
          </p>
        ) : (
          allocs.map((a) => {
            const inv = invoices.get(a.invoice_id);
            return (
              <div key={a.id} className="flex items-center justify-between gap-2 p-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
                <div className="min-w-0 text-[13px]">
                  <div className="font-semibold" style={{ color: "var(--sos-text-1)" }}>
                    {inv?.number || "Invoice"} · {ccy(a.amount_invoice_ccy, inv?.currency || "INR")}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                    {METHOD_LABEL[a.method]}
                    {a.matched_by === "claude_connector" ? " by Claude" : ""} · {fmtDate(a.matched_at)}
                  </div>
                </div>
                <Btn
                  kind="quiet"
                  busy={busy === a.id}
                  icon={<Unlink className="w-4 h-4" />}
                  onClick={async () => {
                    const reason = await askPrompt("Why undo this match? (kept in the history)", "");
                    if (!reason?.trim()) return;
                    run(a.id, () => unallocate(a.id, reason), "Match undone");
                  }}
                >
                  Unmatch
                </Btn>
              </div>
            );
          })
        )}
        {["unallocated", "partly_allocated"].includes(r.status) && (
          <Btn
            kind="primary"
            className="w-full"
            icon={<Link2 className="w-4 h-4" />}
            onClick={() => {
              onClose();
              goto("reconcile", r.id);
            }}
          >
            Find the invoice
          </Btn>
        )}
      </section>

      <section className="grid grid-cols-1 gap-3">
        <Field label="Client">
          <ThemedSelect
            value={r.client_id || ""}
            onChange={(e) => run("client", () => updateReceipt(r.id, { client_id: e.target.value || null }), "Client updated")}
            className={inputCls}
            style={inputStyle}
          >
            <option value="">{p.suggested ? `Not set (maybe ${p.suggested.is_confidential ? "confidential client" : p.suggested.name})` : "Not set"}</option>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.is_confidential ? "Confidential client" : c.name}
                {c.is_demo ? " (demo)" : ""}
              </option>
            ))}
          </ThemedSelect>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <ThemedSelect value={r.category} onChange={(e) => run("cat", () => updateReceipt(r.id, { category: e.target.value }), "Category updated")} className={inputCls} style={inputStyle}>
              {(Object.keys(CATEGORY_LABEL) as ReceiptCategory[]).map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </ThemedSelect>
          </Field>
          <Field label="Invoice expected?">
            <ThemedSelect
              value={r.status === "no_invoice_expected" || r.status === "ignored" ? r.status : "unallocated"}
              disabled={r.allocated_inr > 0}
              onChange={(e) => run("st", () => updateReceipt(r.id, { status: e.target.value }), "Updated")}
              className={inputCls}
              style={inputStyle}
            >
              <option value="unallocated">Yes, match it</option>
              <option value="no_invoice_expected">No invoice expected</option>
              <option value="ignored">Ignore (not income)</option>
            </ThemedSelect>
          </Field>
        </div>
        <Field label="Notes">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3.5 py-2.5 rounded-[14px] border text-[14px]" style={inputStyle} />
        </Field>
        {notes !== (r.notes || "") && (
          <Btn busy={busy === "notes"} onClick={() => run("notes", () => updateReceipt(r.id, { notes }), "Note saved")}>
            Save note
          </Btn>
        )}
      </section>
      <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
        Amounts, dates and bank references come from the statement and can't be edited. Added {fmtDate(r.created_at)} by {r.last_actor === "claude_connector" ? "Claude" : r.last_actor === "manual" ? "you" : r.last_actor}.
      </p>
    </Drawer>
  );
};

const AddReceiptModal: React.FC<{ data: MoneyData; reload: () => Promise<void>; onClose: () => void }> = ({ data, reload, onClose }) => {
  const { pushToast } = useStudioOS();
  const [f, setF] = useState({ account_last4: data.accounts[0]?.account_last4 || "4232", txn_date: new Date().toISOString().slice(0, 10), amount_inr: "", narration: "", bank_ref: "", payer_label: "", fx_currency: "", fx_amount: "", fx_rate: "", client_id: "", category: "client_receipt", notes: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const amt = Number(f.amount_inr);
    if (!(amt > 0) || !f.txn_date) return pushToast("Date and amount are required", "warn");
    setBusy(true);
    try {
      const row: Record<string, unknown> = {
        account_last4: f.account_last4,
        txn_date: f.txn_date,
        amount_inr: amt,
        narration: f.narration || f.payer_label,
        bank_ref: f.bank_ref || null,
        payer_label: f.payer_label || null,
        category: f.category,
        notes: f.notes || null,
        client_id: f.client_id || null,
      };
      if (f.fx_currency && Number(f.fx_amount) > 0) Object.assign(row, { fx_currency: f.fx_currency, fx_amount: Number(f.fx_amount), fx_rate: Number(f.fx_rate) || null });
      const res: any = await upsertReceipts([row]);
      const r0 = res?.rows?.[0];
      if (r0?.error) throw new Error(r0.error);
      await reload();
      pushToast(r0?.status === "already_existed" ? "That credit is already logged" : r0?.auto_allocated ? `Logged and matched to ${r0.auto_allocated.invoice}` : "Receipt logged", "success");
      onClose();
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Add a bank receipt" sub="One credit from the bank statement, exactly as shown." onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date credited">
          <input type="date" value={f.txn_date} onChange={set("txn_date")} className={`${inputCls} sos-tabular`} style={inputStyle} />
        </Field>
        <Field label="Amount (₹)">
          <input inputMode="decimal" value={f.amount_inr} onChange={set("amount_inr")} className={`${inputCls} sos-tabular`} style={inputStyle} />
        </Field>
        <Field label="Payer (as on the statement)" className="col-span-2">
          <input value={f.payer_label} onChange={set("payer_label")} className={inputCls} style={inputStyle} />
        </Field>
        <Field label="Bank ref (UTR)" hint="Leave empty if the statement has none">
          <input value={f.bank_ref} onChange={set("bank_ref")} className={`${inputCls} font-mono`} style={inputStyle} />
        </Field>
        <Field label="Account">
          <ThemedSelect value={f.account_last4} onChange={set("account_last4")} className={inputCls} style={inputStyle}>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.account_last4}>
                {a.name} ••{a.account_last4}
              </option>
            ))}
          </ThemedSelect>
        </Field>
        <Field label="Foreign currency" hint="For an inward remittance">
          <ThemedSelect value={f.fx_currency} onChange={set("fx_currency")} className={inputCls} style={inputStyle}>
            <option value="">None</option>
            <option>USD</option>
            <option>EUR</option>
            <option>GBP</option>
          </ThemedSelect>
        </Field>
        {f.fx_currency ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Amount">
              <input inputMode="decimal" value={f.fx_amount} onChange={set("fx_amount")} className={`${inputCls} sos-tabular`} style={inputStyle} />
            </Field>
            <Field label="Rate">
              <input inputMode="decimal" value={f.fx_rate} onChange={set("fx_rate")} className={`${inputCls} sos-tabular`} style={inputStyle} />
            </Field>
          </div>
        ) : (
          <div />
        )}
        <Field label="Client (if you know)">
          <ThemedSelect value={f.client_id} onChange={set("client_id")} className={inputCls} style={inputStyle}>
            <option value="">Detect from payer</option>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.is_confidential ? "Confidential client" : c.name}
                {c.is_demo ? " (demo)" : ""}
              </option>
            ))}
          </ThemedSelect>
        </Field>
        <Field label="Category">
          <ThemedSelect value={f.category} onChange={set("category")} className={inputCls} style={inputStyle}>
            {(Object.keys(CATEGORY_LABEL) as ReceiptCategory[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </ThemedSelect>
        </Field>
        <Field label="Narration" className="col-span-2">
          <input value={f.narration} onChange={set("narration")} className={inputCls} style={inputStyle} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} onClick={save}>
          Log receipt
        </Btn>
      </div>
    </Modal>
  );
};
