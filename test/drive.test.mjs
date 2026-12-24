import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createPhotoZip, exportToDirectory, exportToGoogle, planPhotoExport } from '../src/drive.mjs';

const folderType = 'application/vnd.google-apps.folder';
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
const firstPath = 'Hairmoir/2026/2026-10/2026-10-14/session-8000000000000001/crown-8000000000000002.jpg';

test('plans only selected dates, retains same-day check-ins and versions, and uses safe custom names', () => {
  const entries = plan([
    checkIn(),
    checkIn({ front: photo(retakeId), [customId]: photo(otherId) }, date, otherId),
    checkIn({ crown: photo() }, '2026-10-13'),
  ]);
  assert.deepEqual(entries.map(entry => entry.path), [
    firstPath,
    'Hairmoir/2026/2026-10/2026-10-14/session-8000000000000004/front-8000000000000003.jpg',
    'Hairmoir/2026/2026-10/2026-10-14/session-8000000000000004/custom-8000000000000004-8000000000000004.jpg',
  ]);
  assert.deepEqual(Object.keys(entries[0]), ['date', 'viewId', 'blob', 'parts', 'path']);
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
  assert.throws(() => plan([checkIn({ crown: photo(photoId, new Blob(['x'])) })]), /saved JPEG/);
  assert.throws(() => plan([checkIn({ crown: photo(photoId, fixture('')) })]), /saved JPEG/);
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

function fakeDrive() {
  const files = new Map();
  const state = { loseUploadReply: false, failAuth: false, calls: 0 };
  let nextId = 0;
  const request = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer fictional-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    options.signal.throwIfAborted();
    state.calls += 1;
    if (state.failAuth) return new Response('', { status: 401 });
    if (options.method !== 'POST') {
      const q = url.searchParams.get('q');
      assert.ok(q.startsWith('trashed = false'));
      const [, name, parent] = q.match(/name = '([^']+)' and '([^']+)' in parents/);
      const matched = [...files.values()].filter(file => file.name === name && file.parents[0] === parent &&
        (!q.includes('appProperties') || file.appProperties?.hairmoir === 'photo-export-v1'));
      return Response.json({ files: matched });
    }
    const id = 'fictional-' + ++nextId;
    const file = { id, ownedByMe: true, shared: false };
    if (url.pathname === '/upload/drive/v3/files') {
      assert.equal(url.searchParams.get('uploadType'), 'multipart');
      const boundary = options.headers['Content-Type'].split('boundary=')[1];
      const [metadataPart, imagePart] = (await options.body.text()).split('--' + boundary + '\r\n').slice(1);
      assert.ok(metadataPart.startsWith('Content-Type: application/json; charset=UTF-8\r\n\r\n'));
      assert.ok(imagePart.startsWith('Content-Type: image/jpeg\r\n\r\n'));
      const metadata = JSON.parse(metadataPart.split('\r\n\r\n')[1]);
      assert.deepEqual(Object.keys(metadata).sort(), ['mimeType', 'name', 'parents']);
      const image = imagePart.split('\r\n\r\n')[1].split('\r\n--' + boundary)[0];
      Object.assign(file, metadata, { sha256Checksum: createHash('sha256').update(image).digest('hex'), image });
      files.set(id, file);
      if (state.loseUploadReply) {
        state.loseUploadReply = false;
        throw new Error('Simulated lost response');
      }
    } else {
      const metadata = JSON.parse(options.body);
      assert.equal(metadata.mimeType, folderType);
      assert.deepEqual(metadata.appProperties, { hairmoir: 'photo-export-v1' });
      Object.assign(file, metadata);
      files.set(id, file);
    }
    return Response.json(file);
  };
  return { request, state, files };
}

test('Drive creates owned date folders, uploads only reviewed JPEGs, skips duplicates and retains retakes', async () => {
  const drive = fakeDrive();
  const outcomes = [];
  const send = sessions => exportToGoogle('fictional-token', plan(sessions), signal(),
    result => outcomes.push(result), drive.request);
  const rootId = await send([checkIn(), checkIn(undefined, '2026-10-13', otherId)]);
  assert.equal(await send([checkIn()]), rootId);
  assert.equal(await send([checkIn({ crown: photo(retakeId, fixture('retake')) })]), rootId);
  assert.deepEqual(outcomes, ['written', 'skipped', 'written']);
  const files = [...drive.files.values()];
  assert.deepEqual(files.map(file => file.name), firstPath.split('/').concat('crown-8000000000000003.jpg'));
  assert.deepEqual(files.filter(file => file.image).map(file => file.image), ['123456789', 'retake']);
  for (let i = 1; i < 6; i += 1) assert.deepEqual(files[i].parents, [files[i - 1].id]);
  assert.equal(files[0].parents[0], 'root');
  assert.equal(files.at(-1).parents[0], files[4].id);
});

test('Drive retry reconciles a lost upload acknowledgement and refuses shared or conflicting files', async () => {
  const drive = fakeDrive();
  const outcomes = [];
  const send = async (sessions, abortSignal = signal()) => exportToGoogle('fictional-token', plan(sessions), abortSignal,
    result => outcomes.push(result), drive.request);
  drive.state.loseUploadReply = true;
  await assert.rejects(send([checkIn()]), /Could not confirm/);
  const rootId = await send([checkIn()]);
  assert.deepEqual(outcomes, ['skipped']);
  await assert.rejects(send([checkIn({ crown: photo(photoId, fixture('different')) })]), /different Drive file/);
  drive.files.get(rootId).shared = true;
  await assert.rejects(send([checkIn()]), /private destination/);
  assert.equal(drive.files.size, 6);
  drive.state.failAuth = true;
  await assert.rejects(send([checkIn()]), { reconnect: true });
  const abort = new AbortController();
  abort.abort();
  const previousCalls = drive.state.calls;
  await assert.rejects(send([checkIn()], abort.signal), { name: 'AbortError' });
  assert.equal(drive.state.calls, previousCalls);
});
