import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createCloud } from '../src/cloud.mjs';
import { planPhotoExport } from '../src/drive.mjs';

const folderType = 'application/vnd.google-apps.folder';
const jpeg = 'image/jpeg';
const rootId = 'root';
const id = (suffix, variant = '4000') => '00000000-0000-' + variant + '-8000-' + String(suffix).padStart(12, '0');
const image = (bytes = 'fictional JPEG bytes') => new Blob([bytes], { type: jpeg });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function photo(overrides = {}) {
  return {
    date: '2026-10-14', created: 1791982800000, sessionId: id(1), photoId: id(2),
    viewId: 'crown', edge: 1600, blob: image(), ...overrides,
  };
}

function descriptor(item = photo(), fileId = 'fixture-photo', bytes = 'fictional JPEG bytes') {
  const { date, created, sessionId, photoId, viewId, edge } = item;
  return { fileId, date, created, sessionId, photoId, viewId, edge, size: Buffer.byteLength(bytes), sha256: hash(bytes) };
}

function file(item = photo(), fileId = 'fixture-photo', bytes = 'fictional JPEG bytes', overrides = {}) {
  const { date, created, sessionId, photoId, viewId, edge, size, sha256 } = descriptor(item, fileId, bytes);
  return {
    id: fileId, mimeType: jpeg, ownedByMe: true, shared: false, trashed: false,
    size: String(size), sha256Checksum: sha256, bytes,
    appProperties: { 'hair-stills': 'photo-sync-v1', date, created: String(created), sessionId, photoId, viewId, edge: String(edge) },
    ...overrides,
  };
}

function mockDrive({ initial = [], pageSize = 1000 } = {}) {
  const files = new Map(initial.map(entry => [entry.id, entry]));
  const state = {
    calls: [], writes: [], events: [], failAuth: false, loseUploadReply: false, nextId: 0, hidden: new Set(),
  };
  const verify = async () => { state.events.push('verify'); };

  function record(entry) {
    const { bytes, mediaType, mediaBytes, ...metadata } = entry;
    return metadata;
  }

  async function request(target, options) {
    const url = new URL(target);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer fictional-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    options.signal.throwIfAborted();
    const method = options.method || 'GET';
    state.calls.push({ url, method });
    state.events.push(method);
    if (state.failAuth) return new Response('', { status: 401 });
    if (url.pathname.endsWith('/generateIds')) return Response.json({ ids: ['reserved-' + ++state.nextId] });

    if (url.searchParams.has('q')) {
      const q = url.searchParams.get('q');
      assert.match(q, /^trashed = false and \(/);
      const name = q.match(/name = '([^']+)'/)?.[1];
      const parent = q.match(/'([^']+)' in parents/)?.[1];
      const marker = q.match(/appProperties has \{ key='hair-stills' and value='([^']+)' \}/)?.[1];
      const type = q.match(/mimeType = '([^']+)'/)?.[1];
      const start = Number(url.searchParams.get('pageToken') || 0);
      const result = [...files.values()].filter(file => !file.trashed && !state.hidden.has(file.id) &&
        (!marker || file.appProperties?.['hair-stills'] === marker) && (!name || file.name === name) &&
        (!parent || file.parents?.includes(parent)) && (!type || file.mimeType === type));
      const cursor = start + pageSize;
      return Response.json({
        files: result.slice(start, cursor).map(record),
        ...(cursor < result.length ? { nextPageToken: String(cursor) } : {}),
      });
    }

    const fileId = url.pathname.match(/^\/drive\/v3\/files\/([\w-]+)$/)?.[1];
    const current = files.get(fileId);
    if (method === 'GET') {
      if (!current || state.hidden.has(fileId)) return new Response('', { status: 404 });
      if (url.searchParams.get('alt') === 'media') {
        return new Response(current.mediaBytes ?? current.bytes, { headers: { 'Content-Type': current.mediaType ?? jpeg } });
      }
      return Response.json(record(current));
    }
    assert.equal(state.events.at(-2), 'verify', 'each Drive write follows explicit verification');

    if (method === 'PATCH') {
      assert.ok(current);
      const body = JSON.parse(options.body);
      assert.deepEqual(Object.keys(body), ['appProperties']);
      state.writes.push({ method, body });
      Object.assign(current, body);
      return Response.json(record(current));
    }

    assert.equal(method, 'POST');
    const base = { id: 'fixture-' + ++state.nextId, ownedByMe: true, shared: false, trashed: false };
    if (url.pathname === '/upload/drive/v3/files') {
      assert.equal(url.searchParams.get('uploadType'), 'multipart');
      const boundary = options.headers['Content-Type'].split('boundary=')[1];
      const [, jsonPart, mediaPart] = (await options.body.text()).split('--' + boundary + '\r\n');
      assert.ok(jsonPart.startsWith('Content-Type: application/json; charset=UTF-8\r\n\r\n'));
      const metadata = JSON.parse(jsonPart.split('\r\n\r\n')[1]);
      assert.ok(mediaPart.startsWith('Content-Type: image/jpeg\r\n\r\n'));
      const bytes = mediaPart.split('\r\n\r\n')[1].split('\r\n--' + boundary)[0];
      const entry = { ...base, ...metadata, bytes, size: String(Buffer.byteLength(bytes)), sha256Checksum: hash(bytes) };
      state.writes.push({ method, body: metadata, bytes });
      assert.equal(files.has(entry.id), false, 'the same Drive ID is never created twice');
      files.set(entry.id, entry);
      if (state.loseUploadReply) {
        state.loseUploadReply = false;
        if (metadata.id) state.hidden.add(metadata.id);
        throw Error('Fictional lost upload reply');
      }
      return Response.json(record(entry));
    }

    assert.equal(url.pathname, '/drive/v3/files');
    const body = JSON.parse(options.body);
    assert.equal(body.mimeType, folderType);
    assert.deepEqual(body.appProperties, { 'hair-stills': 'photo-export-v1' });
    state.writes.push({ method, body });
    const entry = { ...base, ...body };
    files.set(entry.id, entry);
    return Response.json(record(entry));
  }
  return { files, state, verify, request };
}

function client(drive, controller = new AbortController()) {
  return createCloud('fictional-token', controller.signal, drive.request);
}

test('paginates metadata only and returns exactly the private, owned sync photos', async () => {
  const second = photo({ viewId: 'custom-' + id(5), photoId: id(3), edge: 2048 });
  const drive = mockDrive({ pageSize: 1, initial: [
    file(),
    file(photo({ photoId: id(4) }), 'shared', undefined, { shared: true }),
    file(second, 'second'),
    file(photo({ photoId: id(6) }), 'other-owner', undefined, { ownedByMe: false }),
    file(photo({ photoId: id(8) }), 'trashed', undefined, { trashed: true }),
    file(photo({ photoId: id(7) }), 'manual', undefined, { appProperties: {} }),
  ] });
  const cloud = client(drive);
  assert.equal(drive.state.calls.length, 0);
  assert.deepEqual(await cloud.list(), [descriptor(), descriptor(second, 'second')]);
  assert.equal(drive.state.calls.length, 4);
  assert.deepEqual(drive.state.calls.map(({ url }) => url.searchParams.get('pageToken')), [null, '1', '2', '3']);
  assert.ok(drive.state.calls.every(({ url, method }) => method === 'GET' && !url.searchParams.has('alt')));
});

test('concurrent identical uploads keep a linked copy usable and conflicts do not block other photos', async () => {
  const duplicate = mockDrive({ pageSize: 1, initial: [file(), file(undefined, 'duplicate')] });
  assert.deepEqual(await client(duplicate).list(), [descriptor(undefined,'duplicate')]);
  assert.deepEqual(await client(duplicate).list(new Set(['fixture-photo'])),[descriptor()]);
  const other=photo({photoId:id(9),viewId:'top'});
  const conflicting=mockDrive({initial:[file(),file(undefined,'conflicting','changed'),file(other,'other')]});
  assert.deepEqual(await client(conflicting).list(),[descriptor(other,'other')]);
  await assert.rejects(client(conflicting).upload([photo()],conflicting.verify));
  assert.equal(conflicting.state.writes.length,0);
});

test('refuses malformed private metadata and incomplete pages', async () => {
  const bad = [
    { size: '0042' }, { sha256Checksum: 'bad' }, { mimeType: 'image/png' },
    { id: '../injected' }, { appProperties: { 'hair-stills': 'photo-sync-v1' } },
  ];
  for (const fields of bad) {
    const drive = mockDrive({ initial: [file(undefined, undefined, undefined, fields)] });
    await assert.rejects(client(drive).list(), { code: 'INVALID_DRIVE_RESPONSE' });
  }
  for (const fields of [
    { edge: '1599' }, { edge: '65536' }, { edge: 1600 }, { date: '2026-02-30' }, { created: '1e4' },
    { sessionId: '../injected' }, { viewId: 'custom-../injected' },
  ]) {
    const entry = file();
    Object.assign(entry.appProperties, fields);
    const drive = mockDrive({ initial: [entry] });
    await assert.rejects(client(drive).list(), { code: 'INVALID_DRIVE_RESPONSE' });
  }

  let requests = 0;
  const looping = createCloud('fictional-token', new AbortController().signal, async () => {
    requests += 1;
    return Response.json({ files: [], nextPageToken: 'same-cursor' });
  });
  await assert.rejects(looping.list(), { code: 'INVALID_DRIVE_RESPONSE' });
  assert.equal(requests, 2);

  const incomplete = createCloud('fictional-token', new AbortController().signal,
    async () => Response.json({ files: [], incompleteSearch: true }));
  await assert.rejects(incomplete.list(), { code: 'INVALID_DRIVE_RESPONSE' });
});

test('uploads selected JPEGs using the export hierarchy, caches folder lookups, and sends only the sync fields', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  const first = photo({ notes: 'Fictional note', customLabel: 'Fictional label', token: 'Fictional key' });
  const second = photo({ photoId: id(3), viewId: 'custom-' + id(4), blob: image('other fictional JPEG') });
  const progress = [];
  const items = await cloud.upload([first, second], drive.verify, (...args) => progress.push(args));

  const session = { id: first.sessionId, date: first.date,
    photos: { [first.viewId]: { id: first.photoId, blob: first.blob }, [second.viewId]: { id: second.photoId, blob: second.blob } } };
  const plans = planPhotoExport([session], new Set([first.date]));
  const writes = drive.state.writes;
  const folderWrites = writes.filter(write => write.body.mimeType === folderType);
  const imageWrites = writes.filter(write => write.body.mimeType === jpeg);
  assert.deepEqual(folderWrites.map(write => write.body.name), plans[0].parts.slice(0, -1));
  assert.deepEqual(folderWrites.map(write => write.body.parents[0]), [rootId, 'fixture-1', 'fixture-2', 'fixture-3', 'fixture-4']);
  assert.deepEqual(imageWrites.map(write => write.body.name), plans.map(plan => plan.parts.at(-1)));
  assert.deepEqual(imageWrites.map(write => write.body.parents), [['fixture-5'], ['fixture-5']]);
  assert.deepEqual(imageWrites.map(write => write.bytes), ['fictional JPEG bytes', 'other fictional JPEG']);
  assert.deepEqual(Object.keys(imageWrites[0].body).sort(), ['appProperties', 'mimeType', 'name', 'parents']);
  assert.deepEqual(imageWrites[0].body.appProperties, {
    'hair-stills': 'photo-sync-v1', sessionId: first.sessionId, photoId: first.photoId, viewId: first.viewId,
    date: first.date, created: String(first.created), edge: String(first.edge),
  });
  assert.equal(drive.state.calls.filter(({ url }) => url.searchParams.get('q')?.includes('photo-export-v1')).length, 5);
  assert.deepEqual(items, [descriptor(first, 'fixture-6'), descriptor(second, 'fixture-7', 'other fictional JPEG')]);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.deepEqual(await cloud.list(), items);

  const noWrites = () => assert.fail('An identical existing version needs no verification for a write');
  assert.deepEqual(await cloud.upload([first, second], noWrites), items);
  assert.equal(writes.length, 7);
  await assert.rejects(cloud.upload([photo({ blob: image('different content') })], noWrites), { code: 'CONFLICT' });
  await assert.rejects(cloud.upload([photo({ date: '2026-10-15' })], noWrites), { code: 'CONFLICT' });
  await assert.rejects(cloud.upload([photo({ sessionId: id(1, '4001'), photoId: id(9) })], noWrites), { code: 'CONFLICT' });
  assert.equal(writes.length, 7);
});

test('rejects impossible selections and short edges before making Drive requests', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  assert.deepEqual(await cloud.upload([], drive.verify), []);
  for (const input of [
    photo({ edge: 1599 }),
    photo({ edge: 1600.5 }),
    photo({ edge: '1600' }),
    photo({ blob: new Blob(['fixture'], { type: 'image/png' }) }),
    photo({ blob: image('') }),
    photo({ blob: image(new Uint8Array(4 * 1024 * 1024 + 1)) }),
    photo({ date: '2026-02-29' }),
    photo({ sessionId: '../../outside' }),
  ]) {
    await assert.rejects(cloud.upload([input], drive.verify), { code: 'INVALID_PHOTO' });
  }
  await assert.rejects(cloud.upload([photo(), photo()], drive.verify), { code: 'CONFLICT' });
  await assert.rejects(cloud.upload([photo(), photo({ sessionId: id(1, '4001'), photoId: id(9) })], drive.verify),
    { code: 'CONFLICT' });
  assert.deepEqual(drive.state.calls, []);
});

test('registers an identical private manual export without resending its bytes', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  const [first] = await cloud.upload([photo()], drive.verify);
  const entry = drive.files.get(first.fileId);
  entry.appProperties = undefined;
  assert.deepEqual(await cloud.list(), []);
  const before = drive.state.writes.length;
  const [restored] = await cloud.upload([photo()], drive.verify);
  assert.deepEqual(restored, first);
  assert.equal(drive.state.writes.length, before + 1);
  assert.equal(drive.state.writes.at(-1).method, 'PATCH');
  assert.equal(drive.state.writes.at(-1).bytes, undefined);

  entry.appProperties = undefined;
  await assert.rejects(cloud.upload([photo({ blob: image('another picture') })], drive.verify), { code: 'CONFLICT' });
  entry.shared = true;
  await assert.rejects(cloud.upload([photo()], drive.verify), { code: 'PRIVATE_REQUIRED' });
  assert.equal(drive.state.writes.length, before + 1);
});

test('refuses shared sync IDs and folders before sending any new photo', async () => {
  const drive = mockDrive({ initial: [file(undefined, undefined, undefined, { shared: true })] });
  const cloud = client(drive);
  assert.deepEqual(await cloud.list(), []);
  await assert.rejects(cloud.upload([photo()], drive.verify), { code: 'PRIVATE_REQUIRED' });
  assert.equal(drive.state.writes.length, 0);

  const shared = mockDrive({ initial: [{
    id: 'fixture-folder', name: 'Hair Stills', parents: [rootId], mimeType: folderType, ownedByMe: true,
    shared: true, trashed: false, appProperties: { 'hair-stills': 'photo-export-v1' },
  }] });
  await assert.rejects(client(shared).upload([photo()], shared.verify), { code: 'PRIVATE_REQUIRED' });
  assert.deepEqual(shared.state.writes, []);
});

test('checks cached destinations for sharing or moves before the next photo write', async () => {
  const items = [photo(), photo({ photoId: id(4), viewId: 'front' })];
  for (const [change, code] of [[{ shared: true }, 'PRIVATE_REQUIRED'], [{ parents: ['elsewhere'] }, 'CONFLICT']]) {
    const drive = mockDrive();
    const cloud = client(drive);
    await assert.rejects(cloud.upload(items, drive.verify, () => {
      const parent = [...drive.files.values()].find(entry => entry.name?.startsWith('session-'));
      Object.assign(parent, change);
    }), { code });
    assert.equal(drive.state.writes.filter(write => write.body.mimeType === jpeg).length, 1);
  }
});

test('keeps confirmed writes, reconciles an unknown upload outcome and exposes expired access', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  drive.state.loseUploadReply = true;
  await assert.rejects(cloud.upload([photo()], drive.verify), { code: 'REQUEST_FAILED' });
  const [confirmed] = await cloud.upload([photo()], drive.verify);
  assert.equal(drive.state.writes.length, 6);
  assert.deepEqual(confirmed, descriptor(photo(), 'fixture-6'));
  drive.state.failAuth = true;
  await assert.rejects(cloud.list(), { code: 'AUTH_REQUIRED', reconnect: true });
});

test('rejected authorization and cancellation stop further mutations and progress', async () => {
  const drive = mockDrive();
  const controller = new AbortController();
  const cloud = client(drive, controller);
  await assert.rejects(cloud.upload([photo()], async () => { throw new Error('Fictional stale journal'); }), /stale journal/);
  assert.deepEqual(drive.state.writes, []);

  const progress = [];
  await assert.rejects(cloud.upload([photo(), photo({ photoId: id(3) })], drive.verify, (...args) => {
    progress.push(args);
    controller.abort();
  }), { name: 'AbortError' });
  assert.equal(drive.state.writes.filter(write => write.body.mimeType === jpeg).length, 1);
  assert.deepEqual(progress, [[1, 2]]);
  const before = drive.state.calls.length;
  await assert.rejects(cloud.list(), { name: 'AbortError' });
  await assert.rejects(cloud.download(descriptor()), { name: 'AbortError' });
  assert.equal(drive.state.calls.length, before);
});

test('downloads only the selected, still-private JPEG and verifies live metadata, length, MIME and digest', async () => {
  const drive = mockDrive({ initial: [file(), file(photo({ photoId: id(3) }), 'other')] });
  const cloud = client(drive);
  const [selected] = await cloud.list();
  assert.equal((await cloud.download(selected)).type, jpeg);
  assert.equal(await (await cloud.download(selected)).text(), 'fictional JPEG bytes');

  const item = drive.files.get(selected.fileId);
  item.shared = true;
  let calls = drive.state.calls.length;
  await assert.rejects(cloud.download(selected), { code: 'PRIVATE_REQUIRED' });
  assert.equal(drive.state.calls.length, calls + 1);
  item.shared = false;

  item.appProperties.date = '2026-10-15';
  calls = drive.state.calls.length;
  await assert.rejects(cloud.download(selected), { code: 'STALE_PHOTO' });
  assert.equal(drive.state.calls.length, calls + 1);
  item.appProperties.date = selected.date;

  item.mediaType = 'text/plain';
  await assert.rejects(cloud.download(selected), /did not return a JPEG/);
  item.mediaType = jpeg;
  item.mediaBytes = 'short';
  await assert.rejects(cloud.download(selected), /unexpected size/);
  item.mediaBytes = 'X'.repeat(selected.size + 1);
  await assert.rejects(cloud.download(selected), /unexpected size/);
  item.mediaBytes = 'X'.repeat(selected.size);
  await assert.rejects(cloud.download(selected), /checksum/);

  assert.ok(drive.state.calls.filter(({ url }) => url.searchParams.get('alt') === 'media')
    .every(({ url }) => url.pathname === '/drive/v3/files/' + selected.fileId));
});

test('persists each JPEG confirmation and checks the same reserved ID after an unknown outcome', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  const first = photo();
  const second = photo({ photoId: id(21), viewId: 'top' });
  const reservations = new Map();
  const confirmed = [];
  const reserve = async (photoId, generate) => {
    if (!reservations.has(photoId)) reservations.set(photoId, await generate());
    return reservations.get(photoId);
  };
  const confirmFirst = async item => {
    confirmed.push(item.photoId);
    drive.state.loseUploadReply = true;
  };
  await assert.rejects(cloud.upload([first, second], drive.verify, () => {}, confirmFirst, reserve),
    { code: 'REQUEST_FAILED' });
  assert.deepEqual(confirmed, [first.photoId]);
  const secondFile = reservations.get(second.photoId);
  assert.ok(drive.files.has(secondFile));
  drive.state.hidden.clear();
  await cloud.upload([second], drive.verify, () => {}, item => confirmed.push(item.photoId), reserve);
  assert.deepEqual(confirmed, [first.photoId, second.photoId]);
  assert.equal(drive.state.writes.filter(row => row.body.mimeType === jpeg).length, 2);
});
