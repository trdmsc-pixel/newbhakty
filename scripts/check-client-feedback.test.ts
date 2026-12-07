import assert from "node:assert/strict";
import test from "node:test";
import { normalizeClientFeedback, normalizeClientFeedbackPage } from "../src/studio-os/lib/clientFeedback";

const project = "10000000-0000-4000-8000-000000000001";
const parent = "10000000-0000-4000-8000-000000000002";
const source = "10000000-0000-4000-8000-000000000003";
const version = "10000000-0000-4000-8000-000000000004";
const client = "10000000-0000-4000-8000-000000000005";
const at = "2026-11-11T15:00:00Z";
const row = (fields = {}) => ({
  feedback_id: 'asset_comment:' + source, source_id: source, kind: 'asset_comment',
  project_id: project, client_id: client, title: 'Costume test', created_at: at,
  target_id: parent, target_kind: 'bible', comment_id: source, version_id: version, episode: 4, tab: 'assets', state: 'new',
  ...fields,
});
const params = (href: string | null | undefined) => new URL(href ?? '/', 'https://sample.invalid').searchParams;

test('creative Bible opens the correct asset comment, preserving the commented version and episode', () => {
  const item = normalizeClientFeedback(row());
  assert.equal(item?.target?.kind, 'bible');
  assert.equal(params(item?.href).get('focus'), 'asset:' + parent + '|comment:' + source);
  assert.equal(params(item?.href).get('version'), version);
  assert.equal(params(item?.href).get('episode'), '4');
});
test('time-coded video feedback retains its exact comment, deliverable and time', () => {
  const item = normalizeClientFeedback(row({
    feedback_id: 'review_comment:' + source, kind: 'review_comment', target_kind: 'deliverable', tab: 'deliverables', timecode: 4.5,
  }));
  assert.equal(params(item?.href).get('focus'), 'comment:' + source);
  assert.equal(params(item?.href).get('target'), parent);
  assert.equal(params(item?.href).get('time'), '4.5');
});
test('project-less portal messages still target their actual client and message, never a guessed project', () => {
  const item = normalizeClientFeedback(row({
    feedback_id: 'message:' + source, kind: 'message', target_kind: 'thread', project_id: null, tab: null,
  }));
  assert.match(item?.href ?? '', /^\/studio-os\/clients\?/);
  assert.equal(params(item?.href).get('feedbackClient'), client);
  assert.equal(params(item?.href).get('feedbackMessage'), source);
});
test('read state is independent from workflow and the page retains global badge counts', () => {
  const page = normalizeClientFeedbackPage({
    items: [row({ read_at: null, state: 'resolved' }), row({ feedback_id: 'approval:' + source })],
    unreadCount: 190, unreadByProject: { [project]: { total: 99, tabs: { assets: 6, emails: 93 } }, evil: { total: 8 } }, nextCursor: { createdAt: at, id: 'asset_comment:' + source },
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].status, 'resolved');
  assert.equal(page.items[0].readAt, null);
  assert.deepEqual(Object.keys(page.unreadByProject), [project]);
  assert.equal(page.unreadByProject[project].tabs.emails, 93);
  assert.equal(page.unreadCount, 190);
  assert.deepEqual(page.nextCursor, { createdAt: at, id: 'asset_comment:' + source });
});
test('invalid and malicious target data never supplies a URL', () => {
  const item = normalizeClientFeedback(row({ target_id: 'https://sample.invalid', href: 'https://sample.invalid', asset_kind: 'does not affect routing' }));
  assert.equal(item?.target, null);
  assert.equal(item?.href, null);
});
