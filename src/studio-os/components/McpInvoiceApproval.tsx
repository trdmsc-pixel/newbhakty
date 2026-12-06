import { useEffect, useState } from 'react';
import { studioApi } from '../api';
import type { McpInvoiceIntent } from '../mcpInvoiceIntent';

type Preview = { action: 'issue' | 'send'; approval: string; invoice: { id: string; number: string | null; status: string; issue_date: string; due_date: string | null; currency: string; total: number; amount_payable: number; customer: string; lines: Array<{ name: string; quantity: number; rate: number; amount: number }> }; preview: null | { to: string[]; subject: string; body: string; projects: string[] } };
type Outcome = { ok: true; invoice?: { number?: string }; rung?: number; emailed?: string[]; warning?: string };

export default function McpInvoiceApproval({ intent }: { intent: McpInvoiceIntent }) {
  const { id, action, revision, ticket } = intent;
  const route = `/api/studio-os/mcp-invoice-approval/${encodeURIComponent(id)}`;
  const [review, setReview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Outcome | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    studioApi<Preview>(route + '?' + new URLSearchParams({action, revision, ticket})).then((value) => { if (active) setReview(value); }).catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Could not load this approval.'); });
    return () => { active = false; };
  }, [route, action, revision, ticket]);
  const submit = async () => {
    if (!review || !review.approval || busy || result) return;
    setBusy(true);
    setError('');
    try { setResult(await studioApi<Outcome>(route, { method: 'POST', body: { action, revision, ticket, approval: review.approval } })); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not complete this approval. Check the invoice status before trying again.'); }
    finally { setBusy(false); }
  };
  const invoice = review?.invoice;
  const send = review?.preview;
  return <section className="sos-card max-w-3xl p-5 md:p-7 space-y-4" aria-labelledby="mcp-invoice-review" style={{color:'var(--sos-text-1)'}}>
    <a className="underline text-sm" href="/studio-os/invoices">Back to invoices</a>
    <h1 id="mcp-invoice-review" className="sos-display text-xl font-semibold">{action === 'issue' ? 'Review invoice to issue' : 'Review invoice delivery'}</h1>
    {!review && !error && <p role="status">Loading the invoice and latest approval details…</p>}
    {error && <p role="alert">{error}</p>}
    {invoice && <>
      <p><strong>{invoice.number || 'Unnumbered draft'}</strong> · {invoice.customer} · {invoice.status}</p>
      <p>Invoice date: {invoice.issue_date} · Due: {invoice.due_date || 'not set'} · Total: <strong>{invoice.currency} {invoice.total}</strong> · Due amount: {invoice.currency} {invoice.amount_payable}</p>
      {invoice.lines?.length > 0 && <ul className="space-y-1 text-sm">{invoice.lines.map((line, i) => <li key={i} className="break-words">{line.name} · {line.quantity} × {line.rate} = {line.amount}</li>)}</ul>}
      <a className="underline text-sm" href={'/studio-os/invoices?invoice=' + encodeURIComponent(id)} target="_blank" rel="noopener noreferrer">Open full invoice and PDF preview</a>
    </>}
    {send && <div className="space-y-2 border rounded-xl p-3" style={{borderColor:'var(--sos-border)'}}>
      <p><strong>To:</strong> {send.to.length ? send.to.join(', ') : 'No email recipients; portal only'}</p>
      <p><strong>Client portal projects:</strong> {send.projects.length ? send.projects.join(', ') : 'None'}</p>
      <p><strong>Subject:</strong> {send.subject || 'Not emailed'}</p>
      {send.body && <p className="whitespace-pre-wrap break-words text-sm">{send.body}</p>}
    </div>}
    {result ? <div role="status" className="space-y-1">
      <p>{action === 'issue' ? `Issued${result.invoice?.number ? ` as ${result.invoice.number}` : ''}.` : 'Delivery approved.'}</p>
      {action === 'send' && <p>Emails sent: {result.emailed?.length ?? 0} · Portal notifications: {result.rung ?? 0}</p>}
      {result.warning && <p>{result.warning}</p>}
    </div> : review && <>
      <p className="text-sm">{action === 'issue' ? 'This assigns a permanent invoice number. It does not send an email.' : 'Only confirm if you want to send the exact invoice and delivery shown above.'}</p>
      <button className="sos-pill-btn border py-2 px-4 font-semibold" disabled={busy || (action === 'send' && !send)} onClick={() => void submit()}>{busy ? 'Working…' : action === 'issue' ? 'Confirm and issue invoice' : 'Confirm and send invoice'}</button>
    </>}
  </section>;
}
