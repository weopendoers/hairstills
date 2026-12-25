import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const folderType = 'application/vnd.google-apps.folder';
const jpeg = 'image/jpeg';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function mockDrive({ initial = [], pageSize = 1000 } = {}) {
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
    const marker = { OpenDoers: 'publisher-folder-v1', HairStills: 'app-folder-v1', Photos: 'photo-folder-v2' }[body.name];
    assert.deepEqual(body.appProperties, { 'hair-stills': marker ?? 'photo-export-v1' });
    state.writes.push({ method, body });
    const entry = { ...base, ...body };
    files.set(entry.id, entry);
    return Response.json(record(entry));
  }
  return { files, state, verify, request };
}
