import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const folderType = 'application/vnd.google-apps.folder';
const jpeg = 'image/jpeg';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function mockDrive({ initial = [], pageSize = 1000 } = {}) {
  const files = new Map(initial.map(entry => [entry.id, entry]));
  if (!initial.some(item => item.name === 'OpenDoers')) {
    files.set('publisher', { id: 'publisher', name: 'OpenDoers', parents: ['root'], mimeType: folderType,
      ownedByMe: true, shared: false, trashed: false });
  }
  const state = {
    calls: [], writes: [], events: [], failAuth: false, loseUploadReply: false, nextId: 0, hidden: new Set(), refuseTrash: new Set(),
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
      assert.match(q, /^trashed = (?:false|true) and \(/);
      const wanted = q.startsWith('trashed = true');
      const queries = q.split(' or ').map(part => {
        const name = part.match(/name = '([^']+)'/)?.[1];
        const parent = part.match(/'([^']+)' in parents/)?.[1];
        const marker = part.match(/appProperties has \{ key='hair-stills' and value='([^']+)' \}/)?.[1];
        const type = part.match(/mimeType = '([^']+)'/)?.[1];
        return file => (!marker || file.appProperties?.['hair-stills'] === marker) && (!name || file.name === name) &&
          (!parent || file.parents?.includes(parent)) && (!type || file.mimeType === type);
      });
      const start = Number(url.searchParams.get('pageToken') || 0);
      const result = [...files.values()].filter(file => Boolean(file.trashed) === wanted && !state.hidden.has(file.id) &&
        queries.some(matches => matches(file)));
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
    // The empty folders of a first setup and their name hold nothing from the journal.
    const setup = typeof options.body === 'string' && ['OpenDoers', 'Hair Stills'].includes(JSON.parse(options.body).name);
    // Several files move to Trash at once, so their checks and requests mix.
    const trashes = method === 'PATCH' && options.body === '{"trashed":true}';
    if (trashes) assert.ok(state.events.filter(event => event === 'verify').length >= state.writes.length);
    // Putting a file back looks it up in between.
    else if (!setup && options.body !== '{"trashed":false}') assert.equal(state.events.at(-2), 'verify', 'each Drive write follows explicit verification');

    if (method === 'PATCH') {
      assert.ok(current);
      const body = JSON.parse(options.body);
      assert.ok(['appProperties', 'name', 'trashed'].includes(Object.keys(body).join()));
      state.writes.push({ method, body });
      if (body.trashed && state.refuseTrash.has(fileId)) return new Response('', { status: 403 });
      Object.assign(current, body);
      return Response.json(record(current));
    }

    assert.equal(method, 'POST');
    const base = { id: 'fixture-' + ++state.nextId, ownedByMe: true, shared: false, trashed: false };
    if (url.pathname === '/upload/drive/v3/files') {
      assert.equal(url.searchParams.get('uploadType'), 'multipart');
      const boundary = options.headers['Content-Type'].split('boundary=')[1];
      const [, jsonPart, mediaPart] = Buffer.from(await options.body.arrayBuffer()).toString('latin1').split('--' + boundary + '\r\n');
      assert.ok(jsonPart.startsWith('Content-Type: application/json; charset=UTF-8\r\n\r\n'));
      const metadata = JSON.parse(jsonPart.split('\r\n\r\n')[1]);
      assert.ok(mediaPart.startsWith('Content-Type: image/jpeg\r\n\r\n'));
      const raw = mediaPart.split('\r\n\r\n')[1].split('\r\n--' + boundary)[0];
      const bytes = /[^\x00-\x7f]/.test(raw) ? Buffer.from(raw, 'latin1') : raw;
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
    const marker = { OpenDoers: 'publisher-folder-v1', 'Hair Stills': 'app-folder-v1', Photos: 'photo-folder-v2' }[body.name];
    const properties = { 'hair-stills': marker ?? 'photo-export-v1' };
    if (body.name === 'Hair Stills') properties.publisherId = body.parents[0];
    assert.deepEqual(body.appProperties, properties);
    if (body.name === 'OpenDoers') assert.deepEqual(body.parents, ['root']);
    state.writes.push({ method, body });
    const entry = { ...base, ...body };
    files.set(entry.id, entry);
    return Response.json(record(entry));
  }
  return { files, state, verify, request };
}
