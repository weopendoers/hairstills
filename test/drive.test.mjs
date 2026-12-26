import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotoZip, exportToDirectory, planPhotoExport } from '../src/drive.mjs';

const date = '2026-10-14';
const sessionId = '00000000-0000-4000-8000-000000000001';
const photoId = '00000000-0000-4000-8000-000000000002';
const retakeId = '00000000-0000-4000-8000-000000000003';
const otherId = '00000000-0000-4000-8000-000000000004';
const customId = 'custom-' + otherId;
const fixture = (value = '123456789') => new Blob([value], { type: 'image/jpeg' });
const photo = (id = photoId, blob = fixture()) => ({ id, blob });
const checkIn = (photos = { crown: photo() }, day = date, id = sessionId) => ({
  id, date: day, created: 0, notes: 'Fictional journal note', condition: 'unknown', photos,
});
const plan = (sessions = [checkIn()], dates = [date]) => planPhotoExport(sessions, new Set(dates));
const signal = () => new AbortController().signal;
const firstPath = 'Hair Stills/2026/2026-10/2026-10-14/session-8000000000000001/crown-8000000000000002.jpg';

test('plans only selected dates, retains same-day check-ins and versions, and uses safe custom names', () => {
  const entries = plan([
    checkIn(),
    checkIn({ front: photo(retakeId), [customId]: photo(otherId) }, date, otherId),
    checkIn({ crown: photo() }, '2026-10-13'),
  ]);
  assert.deepEqual(entries.map(entry => entry.path), [
    firstPath,
    'Hair Stills/2026/2026-10/2026-10-14/session-8000000000000004/front-8000000000000003.jpg',
    'Hair Stills/2026/2026-10/2026-10-14/session-8000000000000004/custom-8000000000000004-8000000000000004.jpg',
  ]);
  assert.deepEqual(Object.keys(entries[0]), ['date', 'viewId', 'blob', 'photo', 'parts', 'path']);
  const [retake] = plan([checkIn({ crown: photo(retakeId) })]);
  assert.notEqual(retake.path, firstPath);
  assert.deepEqual(plan([checkIn()], []), []);
});

test('rejects invalid dates, paths, duplicate names and non-JPEG objects before export', () => {
  assert.throws(() => plan([checkIn(undefined, '../outside')], ['../outside']), /invalid date/);
  assert.throws(() => plan([checkIn(undefined, '2026-02-30')], ['2026-02-30']), /invalid date/);
  assert.throws(() => plan([checkIn(undefined, date, '../outside')]), /invalid ID/);
  assert.throws(() => plan([checkIn({ '../outside': photo() })]), /invalid angle/);
  assert.throws(() => plan([checkIn({ 'custom-../outside': photo() })]), /invalid ID/);
  assert.throws(() => plan([checkIn({ crown: photo("quote'") })]), /invalid ID/);
  assert.throws(() => plan([checkIn(), checkIn()]), /same export name/);
  assert.throws(() => plan([checkIn(), checkIn({ front: photo() }, date,
    '00000000-0000-4001-8000-000000000001')]), /same export folder name/);
  assert.throws(() => plan([checkIn({ crown: photo(photoId, new Blob(['x'])) })]), /could not be read/);
  assert.throws(() => plan([checkIn({ crown: photo(photoId, fixture('')) })]), /could not be read/);
});

test('writes a store-only ZIP with dated relative paths, correct checksums and matching directory records', async () => {
  const entries = plan([checkIn({ crown: photo(), front: photo(retakeId, fixture('front')) })]);
  const archive = await createPhotoZip(entries, signal());
  assert.equal(archive.type, 'application/zip');
  const buffer = await archive.arrayBuffer();
  const bytes = new DataView(buffer);
  const end = bytes.byteLength - 22;
  const decoder = new TextDecoder();
  assert.equal(bytes.getUint32(end, true), 0x06054b50);
  assert.equal(bytes.getUint16(end + 10, true), entries.length);
  let central = bytes.getUint32(end + 16, true);
  const directoryStart = central;
  for (const entry of entries) {
    const offset = bytes.getUint32(central + 42, true);
    const length = bytes.getUint16(offset + 26, true);
    assert.equal(bytes.getUint32(offset, true), 0x04034b50);
    assert.equal(bytes.getUint32(central, true), 0x02014b50);
    assert.equal(bytes.getUint16(offset + 8, true), 0);
    assert.equal(bytes.getUint16(central + 10, true), 0);
    assert.equal(bytes.getUint16(offset + 12, true), ((2026 - 1980) << 9) | (10 << 5) | 14);
    assert.equal(bytes.getUint32(offset + 18, true), entry.blob.size);
    if (entry.path === firstPath) assert.equal(bytes.getUint32(offset + 14, true), 0xcbf43926);
    assert.equal(bytes.getUint32(central + 16, true), bytes.getUint32(offset + 14, true));
    assert.equal(decoder.decode(buffer.slice(offset + 30, offset + 30 + length)), entry.path);
    assert.equal(decoder.decode(buffer.slice(central + 46, central + 46 + length)), entry.path);
    const data = offset + 30 + length;
    assert.deepEqual(buffer.slice(data, data + entry.blob.size), await entry.blob.arrayBuffer());
    central += 46 + length;
  }
  assert.equal(central, end);
  assert.equal(bytes.getUint32(end + 12, true), end - directoryStart);
});

test('declines an empty, oversized or canceled ZIP', async () => {
  await assert.rejects(createPhotoZip([], signal()), /at least one date/);
  const fourMiB = fixture(new Uint8Array(4 * 1024 * 1024));
  const entries = Array.from({ length: 33 }, (_, i) => {
    const id = '00000000-0000-4000-8000-' + i.toString(16).padStart(12, '0');
    return checkIn({ crown: photo(photoId, fourMiB) }, date, id);
  });
  await assert.rejects(createPhotoZip(plan(entries), signal()), /too large/);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(createPhotoZip(plan(), abort.signal), { name: 'AbortError' });
});

function fakeDirectory(state = { writes: 0, files: new Map() }, prefix = '') {
  return {
    state,
    async getDirectoryHandle(name, options) {
      assert.equal(options.create, true);
      return fakeDirectory(state, prefix + name + '/');
    },
    async getFileHandle(name, options) {
      const path = prefix + name;
      if (!state.files.has(path)) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        state.files.set(path, new Blob());
      }
      return {
        async getFile() { return state.files.get(path); },
        async createWritable({ mode }) {
          assert.equal(mode, 'exclusive');
          let next;
          return {
            async write(blob) { next = blob; },
            async close() {
              state.files.set(path, next);
              state.writes += 1;
            },
            async abort() {},
          };
        },
      };
    },
  };
}

test('folder copy skips identical snapshots and preserves a retake, without replacing another file', async () => {
  const root = fakeDirectory();
  const outcomes = [];
  const copy = sessions => exportToDirectory(root, plan(sessions), signal(), result => outcomes.push(result));
  await copy([checkIn()]);
  await copy([checkIn()]);
  await copy([checkIn({ crown: photo(retakeId, fixture('retake')) })]);
  await assert.rejects(copy([checkIn({ crown: photo(photoId, fixture('too short')) })]), /different file/);
  assert.equal(root.state.writes, 2);
  assert.deepEqual(outcomes, ['written', 'skipped', 'written']);
  assert.equal(await root.state.files.get(firstPath).text(), '123456789');
});

test('folder copy stops between photos and preserves confirmed copies for retry', async () => {
  const root = fakeDirectory();
  const abort = new AbortController();
  const entries = plan([checkIn({ crown: photo(), front: photo(retakeId) })]);
  await assert.rejects(exportToDirectory(root, entries, abort.signal, () => abort.abort()), { name: 'AbortError' });
  assert.equal(root.state.writes, 1);
  const outcomes = [];
  await exportToDirectory(root, entries, signal(), result => outcomes.push(result));
  assert.deepEqual(outcomes, ['skipped', 'written']);
});
