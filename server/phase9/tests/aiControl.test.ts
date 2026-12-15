import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiAllowed, normalizeAiControl, AI_AREAS, UNSAFE_CLICK, areaForTool } from '../../../src/studio-os/aiControl.js';
import { normalizeDeckPrefs } from '../../../src/studio-os/workspacePrefs.js';
import { scopedMcpTools } from '../claudeMcp.js';

test('everything is on by default and unknown keys are dropped', () => {
  const c = normalizeAiControl({ junk: { claude: false } });
  assert.ok(!('junk' in c));
  for (const a of AI_AREAS) assert.equal(c[a.id].chatgpt, true);
});

test('a switched-off area refuses only that AI', () => {
  const c = normalizeAiControl({ 'ws.generate': { chatgpt: false }, money: { gemini: false } });
  assert.equal(aiAllowed(c, 'ChatGPT', 'generate_prompt').ok, false);
  assert.equal(aiAllowed(c, 'Claude', 'generate_prompt').ok, true);
  assert.equal(aiAllowed(c, 'Gemini', 'money_summary').ok, false);
  assert.equal(aiAllowed(c, 'Gemini', 'studio_list_expenses').ok, false);
  assert.equal(aiAllowed(c, 'ChatGPT', 'money_summary').ok, true);
});

test('studio_ui actions map to their screen or area', () => {
  const c = normalizeAiControl({ mail: { claude: false }, click: { claude: false }, 'ws.navigate': { gemini: false } });
  assert.equal(aiAllowed(c, 'Claude', 'studio_ui', { action: 'open_screen', screen: 'mail' }).ok, false);
  assert.equal(aiAllowed(c, 'Claude', 'studio_ui', { action: 'open_screen', screen: 'drive' }).ok, true);
  assert.equal(aiAllowed(c, 'Claude', 'studio_ui', { action: 'click', text: 'Generate' }).ok, false);
  assert.equal(aiAllowed(c, 'Gemini', 'studio_ui', { action: 'workspace_tab', tab: 'files' }).ok, false);
});

test('invoices and money tools fall in their areas; destructive buttons are never pressed', () => {
  assert.equal(areaForTool('studio_prepare_invoice_send')?.id, 'invoices');
  assert.equal(areaForTool('studio_money_report')?.id, 'money');
  assert.ok(UNSAFE_CLICK.test('Delete prompt'));
  assert.ok(UNSAFE_CLICK.test('Send to client'));
  assert.ok(!UNSAFE_CLICK.test('Generate on Higgsfield'));
});

test('settings keep the AI control list, and the new tools are exposed with scopes', () => {
  const p = normalizeDeckPrefs({ aiControl: { tasks: { chatgpt: false } } });
  assert.equal(p.aiControl.tasks.chatgpt, false);
  const names = scopedMcpTools(['workspace.read', 'workspace.write']).map((t) => t.name);
  for (const n of ['generate_prompt', 'quote_prompt_generation', 'studio_ui']) assert.ok(names.includes(n), n);
  assert.ok(!scopedMcpTools(['workspace.read']).map((t) => t.name).includes('generate_prompt'));
});
