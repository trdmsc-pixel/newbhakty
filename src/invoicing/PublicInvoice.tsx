/**
 * Client-facing invoice page: thechantingstudio.in/i/<token>
 * Shows the exact PDF, what's due, bank details and (for INR) a scan-to-pay UPI QR.
 */
import React, { useEffect, useState } from "react";
import { loadPublicInvoice } from "./api";
import { buildUpiUri, money } from "./engine";
import type { InvoiceData } from "./types";
import { InvoicePdfPreview } from "./InvoicePdfPreview";

export default function PublicInvoice() {
  const token = window.location.pathname.split("/")[2] || "";
  const [state, setState] = useState<{ loading: boolean; inv?: any; error?: string }>({ loading: true });
  const [pdfUrl, setPdfUrl] = useState("");
  const [qr, setQr] = useState("");

  useEffect(() => {
    loadPublicInvoice(token)
      .then((inv) => setState(inv ? { loading: false, inv } : { loading: false, error: "This invoice link is not valid." }))
      .catch(() => setState({ loading: false, error: "Could not load this invoice." }));
  }, [token]);

  const doc: InvoiceData | undefined = state.inv?.doc;
  const due = state.inv ? Number(state.inv.amount_payable) || 0 : 0;
  const bank = (doc?.bankSnapshot || {}) as Record<string, string>;
  const issuer = (doc?.issuerSnapshot || {}) as Record<string, string>;
  const paid = state.inv?.status === "paid" || due <= 0.5;
  const cancelled = state.inv?.status === "cancelled";

  useEffect(() => {
    if (!doc) return;
    document.title = `Invoice ${doc.number} · ${issuer.tradeName || "The Chanting Studio"}`;
    let url = "";
    import("./renderPdf").then(async ({ renderInvoicePdf }) => {
      const blob = await renderInvoicePdf(doc);
      url = URL.createObjectURL(blob);
      setPdfUrl(url);
    });
    if (bank.upiId && doc.currency === "INR" && due > 0 && !cancelled) {
      import("qrcode").then((Q) =>
        Q.toDataURL(buildUpiUri(bank.upiId, issuer.legalName || "The Chanting Studio", due, doc.number), { width: 220, margin: 1 }).then(setQr)
      );
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async () => {
    if (!doc) return;
    const { downloadInvoicePdf } = await import("./renderPdf");
    await downloadInvoicePdf(doc);
  };

  if (state.loading) return <Shell><p className="text-white/60">Loading invoice…</p></Shell>;
  if (!doc) return <Shell><p className="text-white/80">{state.error}</p></Shell>;

  return (
    <Shell>
      <div className="w-full max-w-[1200px] grid lg:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
        <div className="rounded-2xl overflow-hidden bg-[#525659] h-[78vh] lg:h-[calc(100vh-96px)]">
          {pdfUrl ? <InvoicePdfPreview title={`Invoice ${doc.number}`} url={pdfUrl} /> : <div className="h-full flex items-center justify-center text-white/60 text-sm">Preparing invoice…</div>}
        </div>
        <aside className="space-y-4 lg:sticky lg:top-6">
          <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-6">
            <p className="text-[12px] uppercase tracking-[0.14em] text-white/50">Invoice {doc.number}</p>
            <p className="text-[13px] text-white/60 mt-1">{issuer.tradeName || issuer.legalName}</p>
            <p className="text-[34px] font-semibold text-white mt-4 tabular-nums">{money(cancelled ? 0 : due, doc.currency)}</p>
            <p className="text-[13px] mt-1" style={{ color: cancelled ? "#FCA5A5" : paid ? "#86EFAC" : "rgba(255,255,255,.6)" }}>
              {cancelled ? "This invoice was cancelled." : paid ? "Paid in full — thank you." : state.inv.due_date ? `Due ${new Date(state.inv.due_date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "Amount payable"}
            </p>
            <button type="button" onClick={download} className="mt-5 w-full h-12 rounded-full bg-white text-black text-[14px] font-semibold">
              Download PDF
            </button>
          </div>
          {!paid && !cancelled && (
            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-6 space-y-3 text-[13px]">
              {qr && (
                <div className="flex flex-col items-center gap-2 pb-2">
                  <img src={qr} alt="UPI QR code" className="w-[180px] h-[180px] rounded-lg bg-white p-2" />
                  <span className="text-white/60">Scan with any UPI app · {bank.upiId}</span>
                </div>
              )}
              <p className="text-white font-semibold">Bank transfer</p>
              {[
                ["Account name", bank.bankAccountName],
                ["Bank", bank.bankName],
                ["Account #", bank.bankAccountNumber],
                ["IFSC", bank.bankIfsc],
                ["SWIFT", doc.currency !== "INR" ? bank.bankSwift : ""],
                ["Reference", doc.number],
              ]
                .filter((r) => r[1])
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <span className="text-white/50">{k}</span>
                    <span className="text-white text-right select-all">{v}</span>
                  </div>
                ))}
            </div>
          )}
          <p className="text-[12px] text-white/40 text-center">Questions? {issuer.email || "studio@thechantingstudio.in"}</p>
        </aside>
      </div>
    </Shell>
  );
}

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-[#0B0B0D] flex justify-center p-4 sm:p-8" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
    {children}
  </div>
);
