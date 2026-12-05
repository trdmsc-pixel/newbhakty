import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, Paperclip, Plus, Trash2 } from "lucide-react";
import { supabase } from "../../../lib/supabase";
import { useStudioOS } from "../../StudioOSContext";
import { ThemedSelect } from "../../../components/ThemedSelect";
import { askConfirm } from "../../../components/ConfirmDialog";
import { useMoneyHidden } from "../../privacy";
import { newUuid } from "../../uuid";
import { CATEGORY_LABEL, MoneyData, ReceiptCategory, ccy, fmtDate, fyRange, inr, moneySummary, todayStr } from "./data";
import { Btn, Card, Empty, Field, inputCls, inputStyle } from "./ui";
import { downloadXlsx } from "./xlsx";

export const EXPENSE_LABEL: Record<string, string> = {
  software: "Software & AI tools",
  ai_subscription: "Software & AI tools",
  freelancer: "Freelancers",
  hardware: "Equipment",
  bank_charges: "Bank charges",
  travel: "Travel",
  office: "Office",
  other: "Other",
};
const FORM_CATS = ["software", "freelancer", "hardware", "bank_charges", "travel", "office", "other"];

type Expense = { id: string; paid_on: string; vendor: string; amount: number; currency: string; category: string; is_company: boolean; project_id: string | null; notes: string | null; receipt_path: string | null };

export const PnLTab: React.FC<{ data: MoneyData; fyStart: number; version: number }> = ({ data, fyStart, version }) => {
  useMoneyHidden();
  const { projects, pushToast } = useStudioOS();
  const fy = fyRange(fyStart);
  const [items, setItems] = useState<Expense[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ paid_on: todayStr(), vendor: "", amount: "", currency: "INR", category: "software", is_company: true, project_id: "", notes: "" });

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data: rows } = await supabase
      .from("studio_expenses")
      .select("id, paid_on, vendor, amount, currency, category, is_company, project_id, notes, receipt_path")
      .is("archived_at", null)
      .gte("paid_on", fy.start)
      .lte("paid_on", fy.end)
      .order("paid_on", { ascending: false });
    setItems(((rows || []) as any[]).map((r) => ({ ...r, amount: Number(r.amount) })));
    moneySummary(fyStart).then(setSummary).catch(() => null);
  }, [fy.start, fy.end, fyStart]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const demo = useMemo(() => new Set(data.clients.filter((c) => c.is_demo).map((c) => c.id)), [data.clients]);
  const income = data.receipts.filter((r) => r.txn_date >= fy.start && r.txn_date <= fy.end && r.status !== "ignored" && !(r.client_id && demo.has(r.client_id)));
  const incomeBy = (Object.keys(CATEGORY_LABEL) as ReceiptCategory[]).map((c) => ({ c, v: income.filter((r) => r.category === c).reduce((t, r) => t + r.amount_inr, 0) })).filter((x) => x.v > 0);
  const incomeTotal = income.reduce((t, r) => t + r.amount_inr, 0);
  const company = items.filter((x) => x.is_company);
  const inrExp = company.filter((x) => (x.currency || "INR") === "INR");
  const otherCcy = company.filter((x) => (x.currency || "INR") !== "INR");
  const expBy = [...new Set(inrExp.map((x) => EXPENSE_LABEL[x.category] || x.category))].map((l) => ({ l, v: inrExp.filter((x) => (EXPENSE_LABEL[x.category] || x.category) === l).reduce((t, x) => t + x.amount, 0) }));
  const expTotal = inrExp.reduce((t, x) => t + x.amount, 0);
  const net = incomeTotal - expTotal;

  const add = async () => {
    const amt = Number(f.amount);
    if (!supabase || !f.vendor.trim() || !(amt > 0)) return pushToast("Vendor and amount are required", "warn");
    setBusy(true);
    try {
      let receipt_path: string | null = null;
      if (file) {
        if (file.size > 10 * 1024 * 1024) throw new Error("Receipt must be under 10 MB");
        receipt_path = `${fy.label.replace(/\s/g, "")}/${newUuid()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80)}`;
        const up = await supabase.storage.from("studio-receipts").upload(receipt_path, file, { contentType: file.type || "application/octet-stream" });
        if (up.error) throw new Error(`Receipt upload failed: ${up.error.message}`);
      }
      const { error } = await supabase.from("studio_expenses").insert({
        paid_on: f.paid_on,
        vendor: f.vendor.trim(),
        amount: amt,
        currency: f.currency,
        category: f.category,
        is_company: f.is_company,
        project_id: f.project_id || null,
        notes: f.notes.trim() || null,
        receipt_path,
      });
      if (error) throw new Error(error.message);
      setF({ ...f, vendor: "", amount: "", notes: "" });
      setFile(null);
      pushToast("Expense added", "success");
      await load();
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy(false);
    }
  };

  const exportXlsx = () => {
    downloadXlsx(`PnL-${fy.label.replace(/\s/g, "")}.xlsx`, [
      {
        name: "Summary",
        rows: [
          [`Profit & loss · ${fy.label} (cash basis)`, ""],
          ["Money received (bank)", Math.round(incomeTotal * 100) / 100],
          ...incomeBy.map((x) => [`  ${CATEGORY_LABEL[x.c]}`, Math.round(x.v * 100) / 100]),
          ["Company expenses (₹)", Math.round(expTotal * 100) / 100],
          ...expBy.map((x) => [`  ${x.l}`, Math.round(x.v * 100) / 100]),
          ["Net (received − expenses)", Math.round(net * 100) / 100],
          ["", ""],
          ["Cash basis: income is what reached the bank in the year, not what was invoiced. Demo clients are excluded.", ""],
        ],
      },
      {
        name: "Income",
        rows: [["Date", "Payer", "Category", "Amount (₹)", "Bank ref"], ...income.map((r) => [r.txn_date, r.payer_label || r.narration, CATEGORY_LABEL[r.category], r.amount_inr, r.bank_ref || ""])],
      },
      {
        name: "Expenses",
        rows: [["Date", "Vendor", "Category", "Amount", "Currency", "Company/Personal", "Notes"], ...items.map((x) => [x.paid_on, x.vendor, EXPENSE_LABEL[x.category] || x.category, x.amount, x.currency, x.is_company ? "Company" : "Personal", x.notes || ""])],
      },
    ]);
  };

  const remove = async (x: Expense) => {
    if (!supabase || !(await askConfirm(`Remove the ${x.vendor} expense?`))) return;
    await supabase.from("studio_expenses").update({ archived_at: new Date().toISOString() }).eq("id", x.id);
    await load();
  };
  const openReceipt = async (path: string) => {
    const { data: u } = (await supabase?.storage.from("studio-receipts").createSignedUrl(path, 120)) || { data: null };
    if (u?.signedUrl) window.open(u.signedUrl, "_blank", "noopener,noreferrer");
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
          <b>Cash basis</b>: income is what reached the bank in {fy.label}, not what was invoiced. Expenses are entered by hand.
        </p>
        <Btn icon={<FileSpreadsheet className="w-4 h-4" />} onClick={exportXlsx}>
          Export XLSX
        </Btn>
      </div>

      <div className="grid md:grid-cols-3 gap-3 md:gap-4">
        <Card title="Money received">
          <p className="sos-num text-[26px] font-semibold" style={{ color: "#17663F" }}>
            {inr(incomeTotal)}
          </p>
          <ul className="mt-2 space-y-1 text-[13px]">
            {incomeBy.map((x) => (
              <li key={x.c} className="flex justify-between" style={{ color: "var(--sos-text-2)" }}>
                <span>{CATEGORY_LABEL[x.c]}</span>
                <span className="sos-tabular">{inr(x.v)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Company expenses">
          <p className="sos-num text-[26px] font-semibold" style={{ color: "#B42318" }}>
            {inr(expTotal)}
          </p>
          <ul className="mt-2 space-y-1 text-[13px]">
            {expBy.map((x) => (
              <li key={x.l} className="flex justify-between" style={{ color: "var(--sos-text-2)" }}>
                <span>{x.l}</span>
                <span className="sos-tabular">{inr(x.v)}</span>
              </li>
            ))}
            {otherCcy.length > 0 && (
              <li className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                Plus {otherCcy.map((x) => ccy(x.amount, x.currency)).join(", ")} in other currencies (not converted).
              </li>
            )}
            {expBy.length === 0 && <li style={{ color: "var(--sos-text-3)" }}>None entered yet.</li>}
          </ul>
        </Card>
        <Card title="Net">
          <p className="sos-num text-[26px] font-semibold" style={{ color: net >= 0 ? "var(--sos-text-1)" : "#B42318" }}>
            {net < 0 ? "−" : ""}
            {inr(Math.abs(net))}
          </p>
          <p className="text-[12px] mt-2" style={{ color: "var(--sos-text-3)" }}>
            Received minus company expenses. Outstanding on invoices: {summary ? inr(summary.outstanding.total_inr) : "…"}.
          </p>
        </Card>
      </div>

      <Card title="Add an expense">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          <Field label="Date">
            <input type="date" value={f.paid_on} onChange={set("paid_on")} className={inputCls} style={inputStyle} />
          </Field>
          <Field label="Vendor" className="md:col-span-2">
            <input value={f.vendor} onChange={set("vendor")} placeholder="e.g. Runway" className={inputCls} style={inputStyle} />
          </Field>
          <Field label="Amount">
            <input inputMode="decimal" value={f.amount} onChange={set("amount")} className={`${inputCls} sos-tabular`} style={inputStyle} />
          </Field>
          <Field label="Currency">
            <ThemedSelect value={f.currency} onChange={set("currency")} className={inputCls} style={inputStyle}>
              <option>INR</option>
              <option>USD</option>
              <option>EUR</option>
            </ThemedSelect>
          </Field>
          <Field label="Category">
            <ThemedSelect value={f.category} onChange={set("category")} className={inputCls} style={inputStyle}>
              {FORM_CATS.map((c) => (
                <option key={c} value={c}>
                  {EXPENSE_LABEL[c]}
                </option>
              ))}
            </ThemedSelect>
          </Field>
          <Field label="Project (optional)" className="col-span-2">
            <ThemedSelect value={f.project_id} onChange={set("project_id")} className={inputCls} style={inputStyle}>
              <option value="">General</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.title}
                </option>
              ))}
            </ThemedSelect>
          </Field>
          <Field label="Paid by">
            <ThemedSelect value={f.is_company ? "c" : "p"} onChange={(e) => setF({ ...f, is_company: e.target.value === "c" })} className={inputCls} style={inputStyle}>
              <option value="c">Company</option>
              <option value="p">Personal</option>
            </ThemedSelect>
          </Field>
          <Field label="Notes" className="col-span-2 md:col-span-1">
            <input value={f.notes} onChange={set("notes")} className={inputCls} style={inputStyle} />
          </Field>
          <label className="flex items-end">
            <span className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[14px] border border-dashed text-[13px] cursor-pointer px-2 truncate" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)" }}>
              <Paperclip className="w-4 h-4 shrink-0" /> <span className="truncate">{file ? file.name : "Bill"}</span>
            </span>
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          <div className="flex items-end">
            <Btn kind="primary" className="w-full" busy={busy} icon={<Plus className="w-4 h-4" />} onClick={add}>
              Add
            </Btn>
          </div>
        </div>
      </Card>

      <div className="sos-card overflow-x-auto">
        {items.length === 0 ? (
          <Empty>No expenses in {fy.label}.</Empty>
        ) : (
          <table className="w-full text-left min-w-[640px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                {["Date", "Vendor", "Category", "Paid by", "Amount", ""].map((h, i) => (
                  <th key={h + i} scope="col" className={`py-3 px-3 font-semibold ${i === 4 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id} className="border-t" style={{ borderColor: "var(--sos-border)" }}>
                  <td className="py-2.5 px-3 text-[13px] sos-tabular" style={{ color: "var(--sos-text-2)" }}>
                    {fmtDate(x.paid_on)}
                  </td>
                  <td className="py-2.5 px-3 text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                    {x.vendor}
                  </td>
                  <td className="py-2.5 px-3 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
                    {EXPENSE_LABEL[x.category] || x.category}
                  </td>
                  <td className="py-2.5 px-3 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
                    {x.is_company ? "Company" : "Personal"}
                  </td>
                  <td className="py-2.5 px-3 text-[13px] font-semibold sos-tabular text-right" style={{ color: "var(--sos-text-1)" }}>
                    {ccy(x.amount, x.currency)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex justify-end">
                      {x.receipt_path && (
                        <button type="button" onClick={() => openReceipt(x.receipt_path!)} className="w-11 h-11 rounded-full inline-flex items-center justify-center" aria-label="Open bill" style={{ color: "var(--sos-text-2)" }}>
                          <Paperclip className="w-4 h-4" />
                        </button>
                      )}
                      <button type="button" onClick={() => remove(x)} className="w-11 h-11 rounded-full inline-flex items-center justify-center" aria-label={`Remove ${x.vendor}`} style={{ color: "var(--sos-text-3)" }}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
