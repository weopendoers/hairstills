import { CloudError, sha256 } from './cloud.mjs';
import { BINARY, LIMIT, digest, fileId, invalid } from './object-format.mjs';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FIELDS = 'id,name,parents,mimeType,ownedByMe,shared,trashed,appProperties,createdTime,size,sha256Checksum';
const FOLDER = 'application/vnd.google-apps.folder';
const NAME = 'Hair Stills Encrypted Objects';
const ROOT = 'journal-object-folder-v1';
export const OBJECT = 'journal-object-v1';
export const MANIFEST = 'journal-manifest-v1';
export const marker = file => file?.appProperties?.['hair-stills'];
const privateError = () => new CloudError('JOURNAL_FOLDER',
  'Keep one private Hair Stills Encrypted Objects folder in My Drive. Check ownership, location and sharing.');

function privateFile(file) {
  return fileId(file?.id) && file.ownedByMe === true && file.shared === false && file.trashed === false &&
    Array.isArray(file.parents) && file.parents.length === 1 && fileId(file.parents[0]);
}

export function usableFile(file, kind, folder) {
  if (!privateFile(file)) return false;
  const size = Number(file.size);
  return marker(file) === kind && file.parents[0] === folder.id && file.mimeType === BINARY &&
    Number.isSafeInteger(size) && String(size) === file.size && size > 0 && size <= LIMIT &&
    digest(file.sha256Checksum) && file.sha256Checksum === file.appProperties.digest;
}

async function readBytes(response, file) {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== BINARY ||
      !response.body) throw invalid();
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > Number(file.size)) {
        void reader.cancel().catch(() => {});
        throw invalid();
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const blob = new Blob(parts, { type: BINARY });
  if (String(size) !== file.size || await sha256(blob) !== file.sha256Checksum) throw invalid();
  return blob;
}

// The guarded callback starts fetch synchronously inside the vault barrier.
async function dispatch(verify, start, sendsBytes) {
  if (verify.supportsDispatch === true) return verify(start, sendsBytes);
  await verify();
  return start();
}

// Only create immutable files. An uncertain POST gets one lookup by reserved
// ID. The journal controller owns the bounded retry budget for a fresh pass.
export function objectDrive(token, signal, request) {
  async function call(url, options = {}, read = response => response.json(), allowMissing = false) {
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
    try {
      const response = await request(url, {
        ...options, signal: deadline, cache: 'no-store', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: { ...options.headers, Authorization: 'Bearer ' + token },
      });
      deadline.throwIfAborted();
      if (response.status === 401) throw new CloudError('AUTH_REQUIRED', 'Reconnect Google Drive to continue syncing.');
      // A denied individual file can be isolated. Never downgrade quota,
      // account, listing or unknown errors to an incomplete journal.
      if (url.startsWith(FILES + '/')) {
        if (response.status === 404) {
          if (allowMissing) return null;
          throw invalid();
        }
        if (response.status === 403) {
          let errors;
          try { errors = (await response.json()).error?.errors; } catch {}
          if (Array.isArray(errors) && errors.length && errors.every(item =>
            ['insufficientFilePermissions', 'appNotAuthorizedToFile'].includes(item?.reason))) throw invalid();
        }
      }
      if (!response.ok) throw Object.assign(new CloudError('REQUEST_FAILED',
        'Google Drive could not complete the request. Check access and available storage.'), { status: response.status });
      const result = await read(response);
      deadline.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CloudError) throw error;
      throw new CloudError('REQUEST_FAILED', 'Could not confirm the Drive transfer. Check your connection and try again.');
    }
  }

  async function find(kind, filter = '') {
    const params = new URLSearchParams({
      q: "trashed = false and appProperties has { key='hair-stills' and value='" + kind + "' }" + filter,
      fields: 'nextPageToken,incompleteSearch,files(' + FIELDS + ')', corpora: 'user', spaces: 'drive', pageSize: '1000',
    });
    const files = new Map(), pages = new Set();
    while (pages.size < 1000) {
      const page = await call(FILES + '?' + params);
      if (!Array.isArray(page?.files) || page.incompleteSearch) throw invalid();
      for (const file of page.files) {
        if (marker(file) !== kind || files.has(file.id)) throw invalid();
        files.set(file.id, file);
      }
      const next = page.nextPageToken;
      if (next == null || next === '') return [...files.values()];
      if (typeof next !== 'string' || pages.has(next)) throw invalid();
      pages.add(next);
      params.set('pageToken', next);
    }
    throw invalid();
  }

  async function get(id) {
    if (!fileId(id)) throw invalid();
    const file = await call(FILES + '/' + id + '?' + new URLSearchParams({ fields: FIELDS }), {}, undefined, true);
    if (file !== null && file?.id !== id) throw invalid();
    return file;
  }

  function folderInfo(file) {
    if (!privateFile(file) || file.name !== NAME || marker(file) !== ROOT || file.mimeType !== FOLDER) throw privateError();
    return { id: file.id, parent: file.parents[0] };
  }

  async function folder(verify) {
    const matches = await find(ROOT);
    if (matches.length === 0 && verify) {
      const made = await dispatch(verify, () => call(FILES + '?' + new URLSearchParams({ fields: FIELDS }), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: NAME, parents: ['root'], mimeType: FOLDER, appProperties: { 'hair-stills': ROOT } }),
      }), false);
      matches.push(made);
    }
    if (matches.length !== 1) throw privateError();
    const result = folderInfo(matches[0]);
    const roots = await find(ROOT, " and 'root' in parents");
    if (roots.length !== 1 || folderInfo(roots[0]).id !== result.id || roots[0].parents[0] !== result.parent) throw privateError();
    return result;
  }

  async function media(file) {
    return call(FILES + '/' + file.id + '?alt=media', {}, response => readBytes(response, file));
  }

  async function put(folder, id, kind, blob, hash, verify, properties = {}) {
    if (!fileId(id)) throw invalid();
    const metadata = {
      id, parents: [folder.id], mimeType: BINARY, name: kind === OBJECT ? 'Encrypted data' : 'Encrypted journal version',
      appProperties: { 'hair-stills': kind, digest: hash, ...properties },
    };
    const boundary = 'hair-stills-' + crypto.randomUUID();
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(metadata), '\r\n--' + boundary + '\r\nContent-Type: ' + BINARY + '\r\n\r\n',
      blob, '\r\n--' + boundary + '--\r\n',
    ]);
    if (folderInfo(await get(folder.id)).parent !== folder.parent) throw privateError();
    let failure, started = false;
    const start = () => {
      started = true;
      return call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: 'id' }), {
        method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
      });
    };
    try {
      await dispatch(verify, start, kind === MANIFEST);
      if (!started) throw invalid();
    } catch (error) {
      if (!started || signal.aborted || error.reconnect || error.status === 403 || error.status === 429) throw error;
      failure = error;
    }
    const file = await get(id);
    if (!file) throw failure ?? invalid();
    if (!usableFile(file, kind, folder)) throw invalid();
    if (file.sha256Checksum !== hash || file.size !== String(blob.size)) throw invalid();
    await media(file);
    return file;
  }

  return { find, get, folder, media, put };
}
