import assert from 'node:assert/strict';
import test from 'node:test';
import { alignmentsFor, forgetAlignments } from '../src/compare-adjust.mjs';

test('an alignment survives a photo becoming a smaller copy, on either side', () => {
  const before = alignmentsFor('journal');
  before({ id: 'a' }, { id: 'b' }).tilt = 3;
  const copy = (id, sourceId) => ({ id, remote: { sourceId, preview: true } });
  const after = alignmentsFor('journal');
  assert.deepEqual(after(copy('x', 'a'), copy('y', 'b')), { tilt: 3 });
  assert.deepEqual(after({ id: 'a' }, { id: 'c' }), {});
  forgetAlignments();
});
