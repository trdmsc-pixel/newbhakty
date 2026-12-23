import test from 'node:test';
import assert from 'node:assert/strict';
import { findModel, fitRun, fitSeconds, movedNote, resolutionsOf, type RunSpec } from '../../../src/studio-os/prompts/runSettings.js';

const spec = (o: Partial<RunSpec>): RunSpec => ({ id: 'm', label: 'M', kind: 'video', via: 'Any', limits: { image: 1, video: 0, audio: 0 }, total: null, verified: true, ...o });
const now = { model: 'old', aspect: '21:9', duration: '15s', resolution: '720p' };

test('choices the model allows are kept', () => {
  const m = spec({ aspects: ['16:9', '21:9'], duration: { min: 2, max: 30 }, resolutions: ['480p', '720p'] });
  assert.deepEqual(fitRun(m, now, 'video'), { ...now, model: 'm' });
  assert.equal(movedNote('M', now, fitRun(m, now, 'video'), 'video'), null);
});
test('choices it does not allow move to the closest, and are said out loud', () => {
  const m = spec({ aspects: ['16:9', '9:16'], options: [5, 8], duration: { min: 5, max: 8 }, resolutions: ['540p', '1080p'] });
  const next = fitRun(m, now, 'video');
  assert.deepEqual(next, { model: 'm', aspect: '16:9', duration: '8s', resolution: '1080p' });
  assert.equal(movedNote('M', now, next, 'video'), 'To fit M: aspect 21:9 is now 16:9, length 15s is now 8s, quality 720p is now 1080p.');
});
test('an unverified ratio is left alone', () => assert.equal(fitRun(spec({ aspects: ['16:9'], aspectsUnverified: ['21:9'] }), now, 'video').aspect, '21:9'));
test('lengths snap to fixed options', () => assert.equal(fitSeconds(spec({ options: [4, 6, 8] }), 7.4), 8));
test('image models without sizes offer none', () => { assert.deepEqual(resolutionsOf(spec({ kind: 'image' }), 'image'), []); assert.equal(fitRun(spec({ kind: 'image' }), now, 'image').resolution, ''); });
test('a built-in id finds the synced provider model', () => assert.equal(findModel([spec({ id: 'x' }), spec({ id: 'seedance_2_5' })], 'seedance-2.5')?.id, 'seedance_2_5'));
