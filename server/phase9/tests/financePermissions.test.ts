import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCESS_SCOPES } from '../mcpAccess.js';
import { scopedMcpTools } from '../claudeMcp.js';
import { mcpInvoiceLoginQuery, parseMcpInvoiceIntent } from '../../../src/studio-os/mcpInvoiceIntent.js';

const names = (...scopes: string[]) => scopedMcpTools(scopes).map(t => t.name);
test('invoice drafting, issue, delivery and config permissions are separate', () => {
  assert.ok(names('invoices.write').includes('studio_create_invoice_draft'));
  assert.ok(names('invoices.read').includes('studio_list_invoices'));
  assert.ok(names('invoices.read').includes('studio_get_invoice'));
  assert.deepEqual(names('invoices.issue'), ['studio_prepare_invoice_issue']);
  assert.deepEqual(names('invoices.send'), ['studio_prepare_invoice_send']);
  assert.ok(names('invoices.config.read').includes('studio_list_services'));
  assert.ok(names('invoices.config.write').includes('studio_update_invoice_settings'));
  for(const name of ['studio_prepare_invoice_issue','studio_prepare_invoice_send','studio_update_service']) {
    assert.ok(!names('finance.read','finance.write','invoices.read','invoices.write').includes(name));
    assert.ok(names(...ACCESS_SCOPES).includes(name));
  }
  assert.ok(names('finance.read').includes('studio_money_view_records'));
  assert.ok(!names('finance.read').includes('studio_money_save_view'));
});

test('owner approval link survives login without copying arbitrary query values', () => {
  const id = '0cc349fb-56f0-4abb-97d0-d86f00d4cd5a';
  const ticket = 'test-every-field-in-an-approval.signature';
  const revision = '2026-12-06T11:23:00.000Z';
  const q = new URLSearchParams({mcp_invoice:id,mcp_action:'send',mcp_ticket:ticket,mcp_revision:revision,anything:'no'}).toString();
  assert.deepEqual(parseMcpInvoiceIntent(q), {id,action:'send',ticket,revision});
  assert.equal(mcpInvoiceLoginQuery(q).includes('anything'), false);
  assert.equal(parseMcpInvoiceIntent(q + '&mcp_action=issue'), null);
  assert.equal(parseMcpInvoiceIntent(q.replace('send','delete')), null);
  assert.equal(mcpInvoiceLoginQuery(`?invoice=${id}`), `?invoice=${id}`);
  assert.equal(mcpInvoiceLoginQuery('?tab=settings&redirect=example'), '?tab=settings');
});
