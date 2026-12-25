import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPort } from '../server.mjs';

test('preview port defaults to the documented address and rejects unusable values', () => {
  assert.equal(previewPort(undefined), 47639);
  assert.equal(previewPort(''), 47639);
  assert.equal(previewPort('47701'), 47701);
  for (const value of ['0', '80', '65536', '-1', '1e4', '0x2710', ' 47701', 'port']) {
    assert.throws(() => previewPort(value), /HAIR_STILLS_PORT/);
  }
});
