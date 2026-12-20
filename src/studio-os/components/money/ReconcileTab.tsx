import { isOpenTaxInvoice, isRecordedAllocation } from "../../../invoicing/financeStatus";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Check, CircleSlash, Keyboard, Link2, Sparkles, UserPlus } from "lucide-react";
import { useStudioOS } from "../../StudioOSContext";
import { ThemedSelect } from "../../../components/ThemedSelect";
import { askConfirm, askPrompt } from "../../../components/ConfirmDialog";
import { useMoneyHidden } from "../../privacy";
import {
  MoneyData,
  type MoneyClient,
  MoneyInvoice,
  Receipt,
  Suggestion,
  addAlias,
  allocate,
  ccy,
  clientFromPayer,
  fmtDate,
  inr,
  invoiceDue,
  receiptParty,
  suggestMatches,
  suggestReceipts,
  updateReceipt,
} from "./data";
import { Btn, ClientName, Empty, Field, Pill, Segmented, StatusPill, inputCls, inputStyle, payerText } from "./ui";

type Props = { data: MoneyData; reload: () => Promise<void>; focus?: string | null; invoiceFocus?: string | null };

export const ReconcileTab: React.FC<Props> = ({ data, reload, focus, invoiceFocus }) => {
  useMoneyHidden();
  const [mode, setMode] = useState<"receipts" | "invoices">(invoiceFocus && !focus ? "invoices" : "receipts");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Reconcile from"
          value={mode}
          onChange={setMode}
          options={[
            { v: "receipts", l: "Receipt → invoice" },
            { v: "invoices", l: "Invoice → receipt" },
          ]}
        />
        <span className="hidden md:inline-flex items-center gap-1.5 text-[12px]" style={{ color: "var(--sos-text-3)" }}>
          <Keyboard className="w-3.5 h-3.5" /> J / K to move · Enter accepts the top suggestion
        </span>
      </div>
      {mode === "receipts" ? <ReceiptFirst data={data} reload={reload} focus={focus} /> : <InvoiceFirst data={data} reload={reload} focus={invoiceFocus} />}
    </div>
  );
};

/** J / K / Enter on the page (not while typing). */
function useKeys(onMove: (d: 1 | -1) => void, onEnter: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        onMove(1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        onMove(-1);
      } else if (e.key === "Enter" && !(t && t.tagName === "BUTTON")) {
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onMove, onEnter]);
}

const ReceiptFirst: React.FC<Props> = ({ data, reload, focus }) => {
  const { pushToast } = useStudioOS();
  const clients = useMemo(() => new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c])), [data.clients]);
  const open = useMemo(
    () => data.receipts.filter((r) => (r.status === "unallocated" || r.status === "partly_allocated") && r.category === "client_receipt").sort((a, b) => a.txn_date.localeCompare(b.txn_date)),
    [data.receipts]
  );
  const [sel, setSel] = useState<string | null>(focus || null);
  useEffect(() => {
    if (!sel || !open.some((r) => r.id === sel)) setSel(open[0]?.id || null);
  }, [open, sel]);
  const r = open.find((x) => x.id === sel) || null;
  const [sugs, setSugs] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    setSugs(null);
    if (r) suggestMatches(r.id, 6).then(setSugs).catch(() => setSugs([]));
  }, [r?.id, r?.allocated_inr]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = useCallback(
    (d: 1 | -1) => {
      const i = open.findIndex((x) => x.id === sel);
      const n = open[Math.min(open.length - 1, Math.max(0, i + d))];
      if (n) setSel(n.id);
    },
    [open, sel]
  );

  const accept = useCallback(
    async (s: Suggestion, withTds = false) => {
      if (!r) return;
      setBusy("accept");
      try {
        for (const inv of s.invoices) {
          await allocate({
            receiptId: r.id,
            invoiceId: inv.invoice_id,
            amountInvoiceCcy: s.invoices.length > 1 ? inv.amount_invoice_ccy : null,
            method: "suggested_accepted",
            confidence: s.score,
            tds: withTds && s.tds_shortfall ? s.tds_shortfall : null,
          });
        }
        pushToast(`Matched to ${s.invoices.map((i) => i.number).join(" + ")}`, "success");
        await reload();
      } catch (e: any) {
        pushToast(e.message, "warn");
      } finally {
        setBusy("");
      }
    },
    [r, reload, pushToast]
  );
  const onEnter = useCallback(() => {
    if (sugs?.[0] && !busy) void accept(sugs[0]);
  }, [sugs, busy, accept]);
  useKeys(move, onEnter);

  if (!open.length) return <Empty>Every bank receipt is matched. Nothing to reconcile.</Empty>;

  return (
    <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4">
      <div className="sos-card overflow-hidden">
        <div className="px-4 py-3 text-[12px] font-semibold border-b" style={{ color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}>
          {open.length} receipt{open.length === 1 ? "" : "s"} to match
        </div>
        <ul className="max-h-[70vh] overflow-y-auto" role="listbox" aria-label="Receipts to match">
          {open.map((x) => {
            const p = receiptParty(x, clients);
            const active = x.id === sel;
            return (
              <li key={x.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => setSel(x.id)}
                  className="w-full text-left px-4 py-3 border-b flex items-start justify-between gap-3"
                  style={{ borderColor: "var(--sos-border)", background: active ? "var(--sos-violet-soft)" : undefined }}
                >
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>
                      {p.client ? <ClientName client={p.client} /> : payerText(x, null)}
                    </span>
                    <span className="block text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                      {fmtDate(x.txn_date)}
                      {!p.client && (p.suggested ? " · shared payer" : " · payer not recognised")}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    <span className="block text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                      {x.fx_currency ? ccy((x.fx_amount || 0) * ((x.amount_inr - x.allocated_inr) / x.amount_inr), x.fx_currency) : inr(x.amount_inr - x.allocated_inr)}
                    </span>
                    {x.status === "partly_allocated" && <span className="text-[11px]" style={{ color: "var(--sos-primary)" }}>left of {inr(x.amount_inr)}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {r && (
        <div className="space-y-4 min-w-0">
          <ReceiptHead r={r} data={data} reload={reload} />
          <div className="sos-card p-4 md:p-5 space-y-3">
            <h3 className="text-[15px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
              <Sparkles className="w-4 h-4" style={{ color: "var(--sos-primary)" }} /> Suggested matches
            </h3>
            {sugs === null ? (
              <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
                Looking…
              </p>
            ) : sugs.length === 0 ? (
              <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
                No invoice fits this receipt. Match it by hand below, track an old invoice in the Invoices tab, or mark it as no invoice expected.
              </p>
            ) : (
              <ul className="space-y-2">
                {sugs.map((s, i) => (
                  <li key={i} className="p-3 rounded-[16px] border" style={{ borderColor: i === 0 ? "var(--sos-primary)" : "var(--sos-border)" }}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                          {s.invoices.map((x) => x.number).join(" + ")}{" "}
                          <span className="font-normal sos-tabular" style={{ color: "var(--sos-text-2)" }}>
                            · {s.invoices.map((x) => ccy(x.amount_invoice_ccy, x.currency || data.invoices.find((i) => i.id === x.invoice_id)?.currency || r.fx_currency || "INR")).join(" + ")}
                          </span>
                        </div>
                        <div className="text-[12px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>
                          {s.reason}
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {s.exact && <Pill tone="green">Exact amount</Pill>}
                          {s.confirms_legacy && <Pill tone="violet">Confirms a recorded payment</Pill>}
                          {s.tds_shortfall ? <Pill tone="amber">Short by {s.tds_shortfall}: TDS?</Pill> : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <ScoreBar v={s.score} />
                        {s.tds_shortfall ? (
                          <Btn busy={busy === "accept"} onClick={() => accept(s, true)} title="The client deducted TDS: the invoice counts as paid">
                            With TDS
                          </Btn>
                        ) : null}
                        <Btn kind={i === 0 ? "primary" : "ghost"} busy={busy === "accept"} icon={<Check className="w-4 h-4" />} onClick={() => accept(s)}>
                          Accept
                        </Btn>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <ManualMatch r={r} data={data} reload={reload} />
        </div>
      )}
    </div>
  );
};

const ScoreBar: React.FC<{ v: number }> = ({ v }) => (
  <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] sos-tabular" style={{ color: "var(--sos-text-3)" }} title={`Confidence ${Math.round(v * 100)}%`}>
    <span className="w-12 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
      <span className="block h-1.5" style={{ width: `${Math.round(v * 100)}%`, background: v >= 0.85 ? "#17663F" : v >= 0.65 ? "#F59E0B" : "#9CA3AF" }} />
    </span>
    {Math.round(v * 100)}%
  </span>
);

const ReceiptHead: React.FC<{ r: Receipt; data: MoneyData; reload: () => Promise<void> }> = ({ r, data, reload }) => {
  const { pushToast } = useStudioOS();
  const clients = new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c]));
  const p = receiptParty(r, clients);
  const [busy, setBusy] = useState("");
  const run = async (k: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(k);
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
    <div className="sos-card p-4 md:p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="sos-num text-[24px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {inr(r.amount_inr)}
            {r.fx_currency && (
              <span className="text-[14px] font-normal ml-2" style={{ color: "var(--sos-text-2)" }}>
                {ccy(r.fx_amount || 0, r.fx_currency)} @ {r.fx_rate}
              </span>
            )}
          </div>
          <div className="text-[13px] break-words" style={{ color: "var(--sos-text-2)" }}>
            {fmtDate(r.txn_date)} · {payerText(r, p.client)}
            {r.bank_ref ? ` · ${r.bank_ref}` : ""}
          </div>
        </div>
        <StatusPill status={r.status} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {p.client ? (
          <span style={{ color: "var(--sos-text-1)" }}>
            From <ClientName client={p.client} strong />
          </span>
        ) : p.suggested ? (
          <>
            <span style={{ color: "var(--sos-text-2)" }}>
              Shared payer · maybe <ClientName client={p.suggested} strong />
            </span>
            <Btn kind="quiet" busy={busy === "conf"} onClick={() => run("conf", () => updateReceipt(r.id, { client_id: p.suggested!.id }), "Client confirmed")}>
              Yes, it's them
            </Btn>
          </>
        ) : (
          <>
            <span style={{ color: "var(--sos-text-2)" }}>Payer not recognised.</span>
            <ThemedSelect
              value=""
              onChange={async (e) => {
                const id = e.target.value;
                if (!id) return;
                const pat = r.payer_label || "";
                const remember = pat && (await askConfirm(`Remember "${pat}" as this client for future receipts?`));
                await run(
                  "pick",
                  async () => {
                    await updateReceipt(r.id, { client_id: id });
                    if (remember) await addAlias(id, pat, false);
                  },
                  remember ? "Client set and remembered" : "Client set"
                );
              }}
              className={`${inputCls} max-w-[240px]`}
              style={inputStyle}
              aria-label="Who paid"
            >
              <option value="">Who paid?</option>
              {data.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.is_confidential ? "Confidential client" : c.name}
                  {c.is_demo ? " (demo)" : ""}
                </option>
              ))}
            </ThemedSelect>
            <Btn
              icon={<UserPlus className="w-4 h-4" />}
              busy={busy === "new"}
              onClick={async () => {
                const name = await askPrompt("New client name", (r.payer_label || "").replace(/\s+/g, " ").trim());
                if (!name?.trim()) return;
                run("new", () => clientFromPayer(r.id, name.trim()), `Client ${name.trim()} created`);
              }}
            >
              Create client from this payer
            </Btn>
          </>
        )}
        <span className="flex-1" />
        <Btn
          icon={<CircleSlash className="w-4 h-4" />}
          busy={busy === "noinv"}
          disabled={r.allocated_inr > 0}
          onClick={() => run("noinv", () => updateReceipt(r.id, { status: "no_invoice_expected" }), "Marked: no invoice expected")}
        >
          No invoice expected
        </Btn>
      </div>
    </div>
  );
};

/** Match by hand, including splitting one receipt across invoices, and TDS. */
const ManualMatch: React.FC<{ r: Receipt; data: MoneyData; reload: () => Promise<void> }> = ({ r, data, reload }) => {
  const { pushToast } = useStudioOS();
  const clients = new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c]));
  const remInr = r.amount_inr - r.allocated_inr;
  const remFx = r.fx_currency && r.fx_amount ? Math.round(r.fx_amount * (remInr / r.amount_inr) * 100) / 100 : null;
  const candidates = data.invoices
    .filter((i) => i.kind === "tax_invoice" && ["issued", "partly_paid", "paid"].includes(i.status))
    .sort((a, b) => Number(b.client_id === r.client_id) - Number(a.client_id === r.client_id) || (b.issue_date || "").localeCompare(a.issue_date || ""));
  const [invId, setInvId] = useState("");
  const [amt, setAmt] = useState("");
  const [tds, setTds] = useState("");
  const [busy, setBusy] = useState(false);
  const inv = data.invoices.find((i) => i.id === invId) || null;
  const sameCcy = inv && inv.currency === (r.fx_currency || "INR");

  const save = async () => {
    if (!inv) return;
    const a = amt ? Number(amt) : null;
    if (!sameCcy && !(a && a > 0)) return pushToast(`Enter the amount in ${inv.currency}`, "warn");
    setBusy(true);
    try {
      const res: any = await allocate({ receiptId: r.id, invoiceId: inv.id, amountInvoiceCcy: a, method: "manual", tds: tds ? Number(tds) : null });
      pushToast(`${res.invoice}: ${res.invoice_status.replace("_", " ")}`, "success");
      setInvId("");
      setAmt("");
      setTds("");
      await reload();
    } catch (e: any) {
      pushToast(e.message, "warn");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="sos-card p-4 md:p-5">
      <summary className="cursor-pointer text-[15px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
        <Link2 className="w-4 h-4" /> Match by hand or split
      </summary>
      <div className="grid sm:grid-cols-3 gap-3 mt-3">
        <Field label="Invoice" className="sm:col-span-3">
          <ThemedSelect value={invId} onChange={(e) => setInvId(e.target.value)} className={inputCls} style={inputStyle}>
            <option value="">Pick an invoice</option>
            {candidates.map((i) => {
              const c = i.client_id ? clients.get(i.client_id) : null;
              return (
                <option key={i.id} value={i.id}>
                  {i.number}
                  {i.origin === "external" ? " (external)" : ""} · {c ? (c.is_confidential ? "Confidential" : c.name) : "No client"} · {i.currency} {i.amount_payable.toLocaleString("en-IN")} open
                  {i.status === "paid" ? " (paid, recorded)" : ""}
                </option>
              );
            })}
          </ThemedSelect>
        </Field>
        {inv && (
          <>
            <Field label={`Amount (${inv.currency})`} hint={sameCcy ? `Leave empty to use what fits (${remFx !== null ? `${r.fx_currency} ${remFx}` : `₹${remInr}`} left on the receipt)` : "Receipt and invoice are in different currencies"}>
              <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} className={`${inputCls} sos-tabular`} style={inputStyle} />
            </Field>
            <Field label={`TDS deducted (${inv.currency})`} hint={`Invoice due ${inv.currency} ${invoiceDue(inv).toLocaleString("en-IN")}`}>
              <input inputMode="decimal" value={tds} onChange={(e) => setTds(e.target.value)} placeholder={inv.tds_withheld ? String(inv.tds_withheld) : "0"} className={`${inputCls} sos-tabular`} style={inputStyle} />
            </Field>
            <div className="flex items-end">
              <Btn kind="primary" className="w-full" busy={busy} onClick={save}>
                Match
              </Btn>
            </div>
          </>
        )}
      </div>
    </details>
  );
};

/** Reverse: start from an invoice and find the receipt(s) that paid it. */
const InvoiceFirst: React.FC<{ data: MoneyData; reload: () => Promise<void>; focus?: string | null }> = ({ data, reload, focus }) => {
  const { pushToast } = useStudioOS();
  const clients = useMemo(() => new Map<string, MoneyClient>(data.clients.map((c) => [c.id, c])), [data.clients]);
  const legacyBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of data.allocations) if (isRecordedAllocation(a.method)) m.set(a.invoice_id, (m.get(a.invoice_id) || 0) + a.amount_invoice_ccy);
    return m;
  }, [data.allocations]);
  const list = useMemo(
    () =>
      data.invoices
        .filter((i) => isOpenTaxInvoice(i) || (i.kind === "tax_invoice" && i.status === "paid" && legacyBy.has(i.id)))
        .sort((a, b) => (a.issue_date || "").localeCompare(b.issue_date || "")),
    [data.invoices, legacyBy]
  );
  const [sel, setSel] = useState<string | null>(focus || null);
  useEffect(() => {
    if (!sel || !list.some((i) => i.id === sel)) setSel(list[0]?.id || null);
  }, [list, sel]);
  const inv = list.find((i) => i.id === sel) || null;
  const [sugs, setSugs] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSugs(null);
    if (inv) suggestReceipts(inv.id, 6).then(setSugs).catch(() => setSugs([]));
  }, [inv?.id, inv?.amount_paid]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = useCallback(
    (d: 1 | -1) => {
      const i = list.findIndex((x) => x.id === sel);
      const n = list[Math.min(list.length - 1, Math.max(0, i + d))];
      if (n) setSel(n.id);
    },
    [list, sel]
  );
  const accept = useCallback(
    async (s: any, withTds = false) => {
      if (!inv) return;
      setBusy(true);
      try {
        for (const rc of s.receipts) {
          await allocate({ receiptId: rc.receipt_id, invoiceId: inv.id, amountInvoiceCcy: s.receipts.length > 1 ? rc.amount_invoice_ccy : null, method: "suggested_accepted", confidence: s.score, tds: withTds ? s.tds_shortfall : null });
        }
        pushToast(`${inv.number} matched`, "success");
        await reload();
      } catch (e: any) {
        pushToast(e.message, "warn");
      } finally {
        setBusy(false);
      }
    },
    [inv, reload, pushToast]
  );
  useKeys(
    move,
    useCallback(() => {
      if (sugs?.[0] && !busy) void accept(sugs[0]);
    }, [sugs, busy, accept])
  );

  if (!list.length) return <Empty>No invoices waiting for a bank receipt.</Empty>;
  return (
    <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4">
      <div className="sos-card overflow-hidden">
        <ul className="max-h-[70vh] overflow-y-auto" role="listbox" aria-label="Invoices">
          {list.map((i) => {
            const c = i.client_id ? clients.get(i.client_id) : null;
            const recorded = legacyBy.get(i.id) || 0;
            return (
              <li key={i.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i.id === sel}
                  onClick={() => setSel(i.id)}
                  className="w-full text-left px-4 py-3 border-b flex items-start justify-between gap-3"
                  style={{ borderColor: "var(--sos-border)", background: i.id === sel ? "var(--sos-violet-soft)" : undefined }}
                >
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                      {i.number} {i.origin === "external" && <Pill>External</Pill>}
                    </span>
                    <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>
                      <ClientName client={c} fallback="No client" /> · {fmtDate(i.issue_date)}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    <span className="block text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                      {ccy(i.amount_payable > 0.5 ? i.amount_payable : recorded, i.currency)}
                    </span>
                    <span className="text-[11px]" style={{ color: recorded ? "var(--sos-primary)" : "var(--sos-text-3)" }}>
                      {recorded ? "recorded, confirm" : i.status === "partly_paid" ? "left to pay" : "open"}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {inv && (
        <div className="sos-card p-4 md:p-5 space-y-3 min-w-0">
          <div>
            <div className="sos-num text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              {inv.number} · {ccy(inv.total, inv.currency)}
            </div>
            <div className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
              Paid {ccy(inv.amount_paid, inv.currency)}
              {legacyBy.get(inv.id) ? ` (${ccy(legacyBy.get(inv.id)!, inv.currency)} recorded, not bank-matched)` : ""} · due {fmtDate(inv.due_date)}
            </div>
          </div>
          <h3 className="text-[15px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
            <ArrowLeftRight className="w-4 h-4" style={{ color: "var(--sos-primary)" }} /> Receipts that could be this payment
          </h3>
          {sugs === null ? (
            <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
              Looking…
            </p>
          ) : sugs.length === 0 ? (
            <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
              No open receipt fits. The money may not have arrived yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {sugs.map((s, i) => (
                <li key={i} className="p-3 rounded-[16px] border flex flex-wrap items-start justify-between gap-2" style={{ borderColor: i === 0 ? "var(--sos-primary)" : "var(--sos-border)" }}>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                      {s.receipts.map((x: any) => `${fmtDate(x.txn_date)} · ${x.fx_currency ? ccy(x.fx_amount, x.fx_currency) : inr(x.amount_inr)}`).join(" + ")}
                    </div>
                    <div className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                      {s.reason}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <ScoreBar v={s.score} />
                    {s.tds_shortfall ? (
                      <Btn busy={busy} onClick={() => accept(s, true)}>
                        With TDS
                      </Btn>
                    ) : null}
                    <Btn kind={i === 0 ? "primary" : "ghost"} busy={busy} icon={<Check className="w-4 h-4" />} onClick={() => accept(s)}>
                      Accept
                    </Btn>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export type { MoneyInvoice };
