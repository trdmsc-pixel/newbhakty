import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDefaults, fitDuration, isPending, changedKinds } from '../../../src/studio-os/applyDefaults.js';
import { normalizeDeckPrefs } from '../../../src/studio-os/workspacePrefs.js';

test('only prompts not generated yet are pending', () => {
  assert.equal(isPending({ id: '1', kind: 'video', status: 'ready', results: [] }), true);
  assert.equal(isPending({ id: '2', kind: 'video', status: 'draft' }), true);
  assert.equal(isPending({ id: '3', kind: 'video', status: 'generated', results: [] }), false);
  assert.equal(isPending({ id: '4', kind: 'video', status: 'ready', results: [{ url: 'x' }] }), false);
  assert.equal(isPending({ id: '5', kind: 'video', status: 'generating' }), false);
  assert.equal(isPending({ id: '6', kind: 'image', status: 'approved' }), false);
});

test('defaults replace engine/model/aspect/resolution and fit the duration to the model', () => {
  const specs = [{ server_id: 'kf', model_id: 'minimax-h3', duration_min: 4, duration_max: 15, resolutions: ['720p', '2k'] }];
  const s = applyDefaults({ mcp: 'hf', model: 'seedance', aspect: '16:9', duration: '30s', resolution: '480p' }, 'video', { engine: 'kf', model: 'minimax-h3', aspect: '21:9', resolution: '1080p' }, specs);
  assert.deepEqual(s, { mcp: 'kf', model: 'minimax-h3', aspect: '21:9', resolution: '720p', duration: '15s' });
  const img = applyDefaults({ aspect: '16:9', duration: '5s' }, 'image', { engine: '', model: '', aspect: '1:1', resolution: '2k' }, []);
  assert.deepEqual(img, { aspect: '1:1', resolution: '2k' });
  assert.equal(fitDuration('7s', 'video', { server_id: 'a', model_id: 'b', duration_options: [4, 6, 8] }), '6s');
});

test('changedKinds sees which kind changed', () => {
  const a = normalizeDeckPrefs({});
  const b = normalizeDeckPrefs({ image: { aspect: '1:1', resolution: '2k' } });
  assert.deepEqual(changedKinds(a, b), ['image']);
});
