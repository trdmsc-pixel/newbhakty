export type McpInvoiceIntent = { id: string; action: 'issue' | 'send'; revision: string; ticket: string };
export const isInvoiceId = (value: string | null): value is string => Boolean(value && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value));
export function parseMcpInvoiceIntent(search: string): McpInvoiceIntent | null {
  const p = new URLSearchParams(search);
  const keys = ['mcp_invoice', 'mcp_action', 'mcp_revision', 'mcp_ticket'];
  if (keys.some((k) => p.getAll(k).length !== 1)) return null;
  const [id, action, revision, ticket] = keys.map((k) => p.get(k));
  if (!isInvoiceId(id) || (action !== 'issue' && action !== 'send') || !revision || revision.length > 64 || !Number.isFinite(Date.parse(revision)) || !ticket || !/^[A-Za-z0-9_.-]{24,1800}$/.test(ticket)) return null;
  return { id, action, revision, ticket };
}

export function mcpInvoiceLoginQuery(search: string) {
  const p = new URLSearchParams(search);
  const intent = parseMcpInvoiceIntent(search);
  if (intent) return '?' + new URLSearchParams({mcp_invoice: intent.id, mcp_action: intent.action, mcp_revision: intent.revision, mcp_ticket: intent.ticket});
  const invoice = p.get('invoice');
  return isInvoiceId(invoice) ? '?' + new URLSearchParams({ invoice }) : p.get('tab') === 'settings' ? '?tab=settings' : '';
}
