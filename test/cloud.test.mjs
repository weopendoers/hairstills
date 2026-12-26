import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mockDrive } from './fixtures/photo-drive.mjs';
import { createCloud } from '../src/cloud.mjs';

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
  const unavailable = new Set();
  assert.deepEqual(await client(conflicting).list(undefined, unavailable), [descriptor(other, 'other')]);
  assert.deepEqual([...unavailable], [photo().photoId]);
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
    { edge: '0' }, { edge: '-1' }, { edge: '65536' }, { edge: 1600 }, { date: '2026-02-30' }, { created: '1e4' },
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

test('uploads selected JPEGs under readable names, caches folder lookups, and sends only the sync fields', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  const first = photo({ notes: 'Fictional note', customLabel: 'Fictional label', token: 'Fictional key' });
  const second = photo({ photoId: id(3), viewId: 'custom-' + id(4), blob: image('other fictional JPEG') });
  const progress = [];
  const items = await cloud.upload([first, second], drive.verify, (...args) => progress.push(args));

  const writes = drive.state.writes;
  const folderWrites = writes.filter(write => write.body.mimeType === folderType);
  const imageWrites = writes.filter(write => write.body.mimeType === jpeg);
  assert.deepEqual(folderWrites.map(write => write.body.name), ['HairStills', 'Photos', '2026-10-14']);
  assert.deepEqual(folderWrites.map(write => write.body.parents[0]), ['publisher', 'fixture-1', 'fixture-2']);
  assert.deepEqual(imageWrites.map(write => write.body.name), ['Crown.jpg', 'Custom angle.jpg']);
  assert.deepEqual(imageWrites.map(write => write.body.parents), [['fixture-3'], ['fixture-3']]);
  assert.deepEqual(imageWrites.map(write => write.bytes), ['fictional JPEG bytes', 'other fictional JPEG']);
  assert.deepEqual(Object.keys(imageWrites[0].body).sort(), ['appProperties', 'mimeType', 'name', 'parents']);
  assert.deepEqual(imageWrites[0].body.appProperties, {
    'hair-stills': 'photo-sync-v1', sessionId: first.sessionId, photoId: first.photoId, viewId: first.viewId,
    date: first.date, created: String(first.created), edge: String(first.edge),
  });
  assert.equal(drive.state.calls.filter(({ url }) => url.searchParams.get('q')?.startsWith("trashed = false and (name = 'OpenDoers'")).length, 1);
  assert.deepEqual(items, [descriptor(first, 'fixture-4'), descriptor(second, 'fixture-5', 'other fictional JPEG')]);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.deepEqual(await cloud.list(), items);

  const noWrites = () => assert.fail('An identical existing version needs no verification for a write');
  assert.deepEqual(await cloud.upload([first, second], noWrites), items);
  assert.equal(writes.length, 5);
  await assert.rejects(cloud.upload([photo({ blob: image('different content') })], noWrites), { code: 'CONFLICT' });
  await assert.rejects(cloud.upload([photo({ date: '2026-10-15' })], noWrites), { code: 'CONFLICT' });
  assert.equal(writes.length, 5);
});

test('rejects impossible selections and invalid edges before making Drive requests', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  assert.deepEqual(await cloud.upload([], drive.verify), []);
  for (const input of [
    photo({ edge: 0 }),
    photo({ edge: -1 }),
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
  assert.deepEqual(drive.state.calls, []);
});

const names = drive => [...drive.files.values()].filter(entry => entry.mimeType === jpeg).map(entry => entry.name);

test('numbers a second photo of the same angle and day, also beside files with other names', async () => {
  const drive = mockDrive();
  const { smallerId } = await import('../src/photo-copies.mjs');
  const second = { sessionId: id(11), created: 1791986400000 };
  await client(drive).upload([photo(), photo({ photoId: id(3), viewId: 'left-temple' }),
    photo({ ...second, photoId: id(12) }), photo({ photoId: smallerId(id(13)) })], drive.verify);
  assert.deepEqual(names(drive), ['Crown.jpg', 'Left temple.jpg', 'Crown 2.jpg', 'Crown (smaller).jpg']);
  // The person renames one and removes the details of another.
  const [first, temple] = [...drive.files.values()].filter(entry => entry.mimeType === jpeg);
  first.name = 'My favourite.jpg';
  temple.appProperties = undefined;
  await client(drive).upload([photo({ photoId: id(14) }), photo({ photoId: id(3), viewId: 'left-temple' })], drive.verify);
  assert.deepEqual(names(drive), ['My favourite.jpg', 'Left temple.jpg', 'Crown 2.jpg', 'Crown (smaller).jpg', 'Crown.jpg', 'Left temple 2.jpg']);
  assert.equal((await client(drive).list()).length, 5);
  const before = drive.state.writes.length;
  await client(drive).upload([photo()], drive.verify);
  assert.equal(drive.state.writes.length, before);
});

test('an upload that an earlier app version started keeps its name and place', async () => {
  const drive = mockDrive();
  const earlier = file(photo(), 'reserved', undefined, { name: 'crown-8000000000000002.jpg', parents: ['session-folder'] });
  drive.files.set('reserved', earlier);
  drive.state.hidden.add('reserved');
  const [saved] = await client(drive).upload([photo()], drive.verify, undefined, undefined, async () => {
    drive.state.hidden.clear();
    return 'reserved';
  });
  assert.equal(saved.fileId, 'reserved');
  assert.deepEqual(names(drive), ['crown-8000000000000002.jpg']);
});

test('refuses shared sync IDs and folders before sending any new photo', async () => {
  const drive = mockDrive({ initial: [file(undefined, undefined, undefined, { shared: true })] });
  const cloud = client(drive);
  assert.deepEqual(await cloud.list(), []);
  await assert.rejects(cloud.upload([photo()], drive.verify), { code: 'PRIVATE_REQUIRED' });
  assert.equal(drive.state.writes.length, 0);

  const shared = mockDrive({ initial: [{
    id: 'fixture-folder', name: 'OpenDoers', parents: [rootId], mimeType: folderType, ownedByMe: true,
    shared: true, trashed: false, appProperties: { 'hair-stills': 'publisher-folder-v1' },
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
      const parent = [...drive.files.values()].find(entry => entry.name === '2026-10-14');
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
  assert.equal(drive.state.writes.length, 4);
  assert.deepEqual(confirmed, descriptor(photo(), 'fixture-4'));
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
  await assert.rejects(cloud.download(selected), /did not return a photo/);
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

test('a first small JPEG uses at most 15 requests with a reservation and keeps its actual dimensions', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  const small = photo({ edge: 384 });
  const [saved] = await cloud.upload([small], drive.verify, undefined, undefined, (_, generate) => generate());
  assert.ok(drive.state.calls.length <= 15, String(drive.state.calls.length));
  assert.equal(saved.edge, 384);
  assert.deepEqual(await cloud.list(), [saved]);
  assert.equal(await (await cloud.download(saved)).text(), await small.blob.text());
});

test('a moved or shared date folder during ID reservation blocks the first JPEG write', async () => {
  const drive = mockDrive();
  const cloud = client(drive);
  await assert.rejects(cloud.upload([photo()], drive.verify, undefined, undefined, async (_, generate) => {
    const folder = [...drive.files.values()].find(f => f.name === '2026-10-14');
    folder.shared = true;
    return generate();
  }), { code: 'PRIVATE_REQUIRED' });
  assert.ok(drive.state.writes.every(write => write.body.mimeType === folderType));
});

test('Drive failures distinguish storage, authorization, rate limits and connectivity without provider content', async () => {
  for (const [status, reason, expected] of [
    [403, 'storageQuotaExceeded', /storage is full/],
    [403, 'userRateLimitExceeded', /request limit/],
    [403, 'insufficientFilePermissions', /permissions/],
    [401, '', /expired/],
    [429, '', /request limit/],
    [503, '', /temporarily unavailable/],
    [0, '', /connection/],
  ]) {
    const cloud = createCloud('fictional', new AbortController().signal, async () => {
      if (!status) throw Error('sensitive details');
      return Response.json({ error: { message: 'sensitive details', errors: [{ reason }] } }, { status });
    });
    await assert.rejects(cloud.list(), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /sensitive details/);
      assert.equal(Boolean(error.reconnect), status === 401);
      return true;
    });
  }
});

test('onboarding isolates unreadable journal descriptors while scoped sync remains strict', async () => {
  const props = { 'hair-stills': 'journal-snapshot-v1', journalId: 'a'.repeat(32), revision: id(1), digest: hash('fixture') };
  const healthy = {
    id: 'healthy', appProperties: props, ownedByMe: true, shared: false, trashed: false,
    size: '7', sha256Checksum: props.digest, mimeType: 'application/octet-stream', createdTime: '2026-11-01T00:00:00Z',
  };
  const broken = { ...healthy, id: 'broken', shared: true, appProperties: { ...props, journalId: 'b'.repeat(32) } };
  const cloud = client(mockDrive({ initial: [healthy, broken] }));
  const { files, incomplete } = await cloud.discoverJournals();
  assert.deepEqual(files.map(item => item.id), ['healthy']);
  assert.deepEqual([...incomplete], [broken.appProperties.journalId]);
  await assert.rejects(cloud.listJournals(broken.appProperties.journalId), { code: 'JOURNAL_REMOTE' });
});

// Versions up to 0.15.1 could store a smaller copy of a complete version.
test('a smaller copy of an earlier version opens after the complete one is gone', async () => {
  const [smaller, complete] = [hash('smaller'), hash('complete')], journalId = 'a'.repeat(32);
  const props = { 'hair-stills': 'journal-snapshot-v1', journalId, revision: id(1) };
  const entry = { ownedByMe: true, shared: false, trashed: false, mimeType: 'application/octet-stream', createdTime: '2026-11-01T00:00:00Z' };
  const original = { ...entry, id: 'complete', size: '8', sha256Checksum: complete, appProperties: { ...props, digest: complete } };
  const copy = { ...entry, id: 'smaller', size: '7', sha256Checksum: smaller, bytes: 'smaller', mediaType: entry.mimeType,
    appProperties: { ...props, linkedDigest: smaller, originalId: 'complete', originalHash: complete, originalTime: String(Date.parse(entry.createdTime)) } };
  const drive = mockDrive({ initial: [original, copy] }), cloud = client(drive);
  assert.deepEqual((await cloud.listJournals(journalId)).map(file => [file.id, file.replacement?.id]), [['complete', 'smaller']]);
  drive.files.delete('complete');
  const [record] = await cloud.listJournals(journalId);
  assert.equal(record.id, 'complete');
  assert.equal(await (await cloud.downloadJournal(record)).text(), 'smaller');
});

test('replacement references reject gaps, malformed counts, duplicates, parent aliases and overflow',async()=>{
  const {replacementFields,replacements}=await import('../src/cloud.mjs')
  const base={id:'new-id',parents:['parent'],supersedes:'old-id'}
  for(const supersededIds of [[],['parent'],['old-id'],['new-id'],['invalid/id'],['other','other'],Array.from({length:12},(_,i)=>'older-'+i)]){
    assert.throws(()=>replacementFields({...base,supersededIds}))
  }
  const fields=replacementFields({...base,supersededIds:['older','oldest']})
  for(const props of [{...fields,replacementCount:'2'},{...fields,replacementCount:'4'},{...fields,replacementCount:'03'},{supersedes2:'older'}]){
    assert.throws(()=>replacements(props,base.id,base.parents))
  }
})

test('reuses a private visible publisher directory and keeps prior JPEG exports in place', async () => {
  const publisher = { id: 'existing', name: 'OpenDoers', parents: ['root'], mimeType: folderType,
    ownedByMe: true, shared: false, trashed: false };
  const legacy = file(undefined, 'legacy', undefined, { parents: ['old-session'] });
  const untouched = structuredClone(legacy);
  const drive = mockDrive({ initial: [publisher, legacy] });
  const next = photo({ viewId: 'front', photoId: id(7) });
  const [prior, saved] = await client(drive).upload([photo(), next], drive.verify);
  assert.deepEqual(prior, descriptor(photo(), 'legacy'));
  assert.deepEqual(drive.files.get('legacy'), untouched);
  assert.deepEqual(drive.state.writes.map(write => write.body.name),
    ['HairStills', 'Photos', '2026-10-14', 'Front.jpg']);
  assert.deepEqual(drive.state.writes[0].body.parents, ['existing']);
  assert.deepEqual(await client(drive).list(), [prior, saved]);
  const ambiguous = mockDrive({ initial: [publisher, { ...publisher, id: 'duplicate' }] });
  await assert.rejects(client(ambiguous).upload([photo()], ambiguous.verify), { code: 'CONFLICT' });
  assert.deepEqual(ambiguous.state.writes, []);
});

test('sharing, moving or renaming any ancestor at reservation blocks the JPEG', async () => {
  for (const [name, patch, code] of [
    ['OpenDoers', { shared: true }, 'PRIVATE_REQUIRED'],
    ['HairStills', { parents: ['elsewhere'] }, 'CONFLICT'],
    ['Photos', { name: 'Unrelated' }, 'CONFLICT'],
    ['2026-10-14', { ownedByMe: false }, 'PRIVATE_REQUIRED'],
  ]) {
    const drive = mockDrive();
    await assert.rejects(client(drive).upload([photo()], drive.verify, undefined, undefined, async (_, generate) => {
      Object.assign([...drive.files.values()].find(entry => entry.name === name), patch);
      return generate();
    }), { code });
    assert.ok(drive.state.writes.every(write => write.body.mimeType === folderType));
  }
});

test('two writers share a single new path and recover from a lost directory reply', async () => {
  const drive = mockDrive();
  const interrupted = createCloud('fictional-token', new AbortController().signal, async (url, options) => {
    const response = await drive.request(url, options);
    if (options.method === 'POST' && JSON.parse(options.body).name === 'HairStills') {
      throw Error('Fictional failure after the directory write');
    }
    return response;
  });
  await assert.rejects(interrupted.upload([photo()], drive.verify), { code: 'REQUEST_FAILED' });
  assert.deepEqual(drive.state.writes.map(write => write.body.name), ['HairStills']);
  const other = photo({ photoId: id(42), viewId: 'front' });
  // This test uses the browser lock implementation exposed by Node 24.
  const writer = item => client(drive).upload([item], drive.verify);
  await Promise.all([writer(photo()), writer(other)]);
  const folders = drive.state.writes.filter(write => write.body.mimeType === folderType);
  assert.deepEqual(folders.map(write => write.body.name),
    ['HairStills', 'Photos', '2026-10-14']);
  assert.equal((await client(drive).list()).length, 2);
});

test('a hidden publisher is selected once for concurrent JPEGs and reused after a fresh connection', async () => {
  const drive = mockDrive({ pageSize: 2 });
  drive.state.hidden.add('publisher');
  let picks = 0;
  const open = () => createCloud('fictional-token', new AbortController().signal, drive.request, async (token, signal) => {
    assert.equal(token, 'fictional-token');
    signal.throwIfAborted();
    picks++;
    drive.state.hidden.delete('publisher');
    return 'publisher';
  });
  assert.equal(await open().photoFolderId('owner'), null);
  await open().list();
  assert.equal(picks, 0);
  const other = photo({ viewId: 'front', photoId: id(42) });
  await Promise.all([open().upload([photo()], drive.verify), open().upload([other], drive.verify)]);
  const later = photo({ viewId: 'top', photoId: id(43) });
  await open().upload([later], drive.verify);
  assert.equal(picks, 1);
  assert.equal((await open().list()).length, 3);
  assert.deepEqual(drive.state.writes.filter(write => write.body.name === 'HairStills').map(write => write.body.parents), [['publisher']]);
  assert.equal([...drive.files.values()].filter(entry => entry.name === 'OpenDoers').length, 1);
});

test('a first setup creates one private OpenDoers folder and reuses it', async () => {
  const drive = mockDrive();
  drive.files.delete('publisher');
  const open = () => createCloud('fictional-token', new AbortController().signal, drive.request, () => assert.fail('No folder choice is needed'));
  const made = await open().prepareParent(undefined, { create: true });
  assert.equal(await open().prepareParent(undefined, { create: true }), made);
  await open().upload([photo()], drive.verify);
  const folders = [...drive.files.values()].filter(entry => entry.name === 'OpenDoers');
  assert.deepEqual(folders.map(entry => entry.id), [made]);
  assert.equal(folders[0].appProperties['hair-stills'], 'publisher-folder-v1');
  assert.deepEqual(drive.state.writes.find(write => write.body.name === 'HairStills').body.parents, [made]);
});

test('no second OpenDoers folder appears when one is known, hidden or created at the same time', async () => {
  const picker = () => { throw Error('Folder selection canceled.'); };
  const connect = drive => createCloud('fictional-token', new AbortController().signal, drive.request, picker);
  // Without the explicit first setup, or with a recorded folder, the person chooses.
  for (const args of [[], [undefined, {}], ['publisher', { create: true }]]) {
    const drive = mockDrive();
    drive.state.hidden.add('publisher');
    await assert.rejects(connect(drive).prepareParent(...args), { code: 'SELECT_PARENT' });
    assert.deepEqual(drive.state.writes, []);
  }
  // Its own app folder is visible, so the outer folder exists out of sight.
  const used = mockDrive();
  await client(used).upload([photo()], used.verify);
  used.state.hidden.add('publisher');
  const before = used.state.writes.length;
  await assert.rejects(connect(used).prepareParent(undefined, { create: true }), { code: 'SELECT_PARENT' });
  assert.equal(used.state.writes.length, before);
  // Another device creates the same folder between the check and the write.
  const race = mockDrive();
  const publisher = race.files.get('publisher');
  race.files.delete('publisher');
  const api = createCloud('fictional-token', new AbortController().signal, async (url, options) => {
    if (options.method === 'POST') race.files.set('other', { ...publisher, id: 'other' });
    return race.request(url, options);
  }, picker);
  await assert.rejects(api.prepareParent(undefined, { create: true }), { code: 'CONFLICT' });
});

test('canceled, stale, inaccessible and unsafe folder selections make no photo writes', async () => {
  for (const reason of ['cancel', 'abort', 'different', 'invisible', 'trashed', 'shared', 'wrong owner', 'nested', 'duplicate']) {
    const drive = mockDrive();
    const publisher = drive.files.get('publisher');
    const controller = new AbortController();
    drive.state.hidden.add('publisher');
    const api = createCloud('fictional-token', controller.signal, drive.request, async () => {
      if (reason === 'cancel') throw Error('Folder selection canceled.');
      if (reason === 'abort') controller.abort();
      if (reason !== 'invisible') drive.state.hidden.clear();
      if (reason === 'trashed') publisher.trashed = true;
      if (reason === 'shared') publisher.shared = true;
      if (reason === 'wrong owner') publisher.ownedByMe = false;
      if (reason === 'nested') publisher.parents = ['other'];
      if (reason === 'duplicate') drive.files.set('other', { ...publisher, id: 'other' });
      return reason === 'different' ? 'other' : 'publisher';
    });
    await assert.rejects(api.upload([photo()], drive.verify), reason === 'abort' ? { name: 'AbortError' } :
      { code: ['shared', 'wrong owner'].includes(reason) ? 'PRIVATE_REQUIRED' : 'SELECT_PARENT' });
    assert.deepEqual(drive.state.writes, []);
  }
});

test('a competing top-level folder appearing after reservation stops the photo upload', async () => {
  const drive = mockDrive();
  await assert.rejects(client(drive).upload([photo()], drive.verify, undefined, undefined, async (_, generate) => {
    drive.files.set('second', { ...drive.files.get('publisher'), id: 'second' });
    return generate();
  }), { code: 'CONFLICT' });
  assert.ok(drive.state.writes.every(write => write.body.mimeType === folderType));
});

test('substituting the parent or app folder cannot redirect a JPEG after setup or reconnect', async () => {
  for (const change of ['before first upload', 'moved app', 'renamed app']) {
    const drive = mockDrive();
    const api = client(drive);
    assert.equal(await api.prepareParent(), 'publisher');
    if (change !== 'before first upload') await api.upload([photo()], drive.verify);
    const writes = drive.state.writes.length;
    const app = [...drive.files.values()].find(file => file.name === 'HairStills');
    if (change === 'renamed app') {
      app.name = 'Archived';
      drive.files.set('replacement', { ...app, id: 'replacement', name: 'HairStills', appProperties: {} });
    } else {
      const publisher = drive.files.get('publisher');
      drive.files.set('replacement', { ...publisher, id: 'replacement' });
      publisher.name = 'Archived';
      if (app) app.parents = ['replacement'];
    }
    const next = change === 'before first upload' ? api : client(drive);
    await assert.rejects(next.upload([photo({ photoId: id(91), viewId: 'front' })], drive.verify),
      { code: change === 'renamed app' ? 'CONFLICT' : 'PARENT_CHANGED' });
    assert.equal(drive.state.writes.length, writes);
  }
});
