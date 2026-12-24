import { VIEWS } from './shared.mjs';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const PHOTO_MARKER = 'photo-sync-v1';
const FOLDER_MARKER = 'photo-export-v1';
const FOLDER = 'application/vnd.google-apps.folder';
const JPEG = 'image/jpeg';
const MIN_EDGE = 1600;
const MAX_SIZE = 4 * 1024 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const FILE_ID = /^[A-Za-z0-9_-]+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const BASE_FIELDS = 'id,name,parents,mimeType,ownedByMe,shared,trashed,appProperties';
const PHOTO_FIELDS = BASE_FIELDS + ',size,sha256Checksum';
const PHOTO_QUERY = `appProperties has { key='hairmoir' and value='${PHOTO_MARKER}' }`;
const PHOTO_KEYS = ['photoId', 'sessionId', 'viewId', 'date', 'created', 'edge'];
const noProgress = () => {};

export class CloudError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    if (code === 'AUTH_REQUIRED') this.reconnect = true;
  }
}

function conflict() {
  return new CloudError('CONFLICT', 'Google Drive contains conflicting copies of a Hairmoir photo or folder. Review those copies before syncing again.');
}

function privateRequired() {
  return new CloudError('PRIVATE_REQUIRED', 'Photo sync requires private Drive files and folders that you own. Check sharing in Google Drive.');
}

function invalidResponse() {
  return new CloudError('INVALID_DRIVE_RESPONSE', 'Google Drive returned incomplete or invalid photo sync metadata. Check the Hairmoir folder and try again.');
}

function uuid(value) {
  return typeof value === 'string' && UUID.test(value);
}

function fileId(value) {
  return typeof value === 'string' && FILE_ID.test(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+stamp) && stamp.toISOString().slice(0, 10) === value;
}

function validPhoto(item) {
  return item && uuid(item.photoId) && uuid(item.sessionId) &&
    typeof item.viewId === 'string' &&
    (Object.hasOwn(VIEWS, item.viewId) || (item.viewId.startsWith('custom-') && uuid(item.viewId.slice(7)))) &&
    validDate(item.date) && Number.isSafeInteger(item.created) &&
    Number.isInteger(item.edge) && item.edge >= MIN_EDGE && item.edge <= 65535;
}

function validSize(size) {
  return Number.isInteger(size) && size > 0 && size <= MAX_SIZE;
}

function validHash(hash) {
  return typeof hash === 'string' && SHA256.test(hash);
}

function integerProperty(value) {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return NaN;
  const number = Number(value);
  return String(number) === value ? number : NaN;
}

function privateOwned(file) {
  return file?.ownedByMe === true && file.shared === false && file.trashed === false;
}

function belongsTo(file, parent) {
  return Array.isArray(file.parents) && file.parents.length === 1 && fileId(file.parents[0]) &&
    (parent === 'root' || file.parents[0] === parent);
}

function verifiedPhoto(file) {
  if (!privateOwned(file)) throw privateRequired();
  const props = file.appProperties;
  if (file.mimeType !== JPEG || !fileId(file.id) || props?.hairmoir !== PHOTO_MARKER) throw invalidResponse();
  const item = {
    fileId: file.id,
    sha256: file.sha256Checksum,
    size: integerProperty(file.size),
    photoId: props.photoId,
    sessionId: props.sessionId,
    viewId: props.viewId,
    date: props.date,
    created: integerProperty(props.created),
    edge: integerProperty(props.edge),
  };
  if (!validPhoto(item) || !validSize(item.size) || !validHash(item.sha256)) throw invalidResponse();
  return item;
}

function samePhoto(a, b) {
  return a.sha256 === b.sha256 && a.size === b.size && PHOTO_KEYS.every(key => a[key] === b[key]);
}

function photoPath({ sessionId, viewId, date, photoId }) {
  // Keep names identical to the manual photo export so the copies can share the dated folders.
  const fragment = id => id.replaceAll('-', '').toLowerCase().slice(-16);
  const angle = viewId.startsWith('custom-') ? 'custom-' + fragment(viewId.slice(7)) : viewId;
  return {
    folders: ['Hairmoir', date.slice(0, 4), date.slice(0, 7), date, 'session-' + fragment(sessionId)],
    name: angle + '-' + fragment(photoId) + '.jpg',
  };
}

export async function sha256(blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function multipart(metadata, blob) {
  const boundary = 'hairmoir-' + crypto.randomUUID();
  return {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    body: new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
      blob,
      `\r\n--${boundary}--\r\n`,
    ]),
  };
}

async function readJPEG(response, item, signal) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== JPEG || !response.body) {
    void response.body?.cancel().catch(noProgress);
    throw new CloudError('INVALID_JPEG', 'Google Drive did not return a JPEG.');
  }

  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > item.size) break;
      parts.push(value);
    }
  } finally {
    if (signal.aborted || size > item.size) void reader.cancel().catch(noProgress);
    reader.releaseLock();
  }
  if (size !== item.size) throw new CloudError('INVALID_JPEG', 'The downloaded photo has an unexpected size.');
  const blob = new Blob(parts, { type: JPEG });
  if (await sha256(blob) !== item.sha256) {
    throw new CloudError('INVALID_JPEG', 'The downloaded photo did not pass its checksum check.');
  }
  return blob;
}

export function createCloud(token, signal, request = fetch) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new CloudError('AUTH_REQUIRED', 'Connect a Google Drive account to sync photos.');
  }
  let uploading = false;

  async function call(url, options = {}, read = response => response.json()) {
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
    try {
      const response = await request(url, {
        ...options,
        headers: { ...options.headers, Authorization: 'Bearer ' + token },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: deadline,
      });
      if (response.status === 401) {
        throw new CloudError('AUTH_REQUIRED', 'Google Drive access expired. Connect your account again.');
      }
      if (!response.ok) {
        throw new CloudError('REQUEST_FAILED', 'Google Drive could not complete photo sync. Check your access, connection and available storage, then try again.');
      }
      const result = await read(response, deadline);
      deadline.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CloudError) throw error;
      throw new CloudError('REQUEST_FAILED', 'Could not confirm the Google Drive request. Refresh the photo list before trying again.');
    }
  }

  async function find(query, fields) {
    const params = new URLSearchParams({
      q: 'trashed = false and (' + query + ')',
      fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
      corpora: 'user',
      spaces: 'drive',
      pageSize: '1000',
    });
    const files = [];
    const tokens = new Set();
    while (true) {
      const page = await call(FILES + '?' + params);
      if (!Array.isArray(page?.files) || page.incompleteSearch) throw invalidResponse();
      files.push(...page.files);
      const cursor = page.nextPageToken;
      if (cursor == null || cursor === '') return files;
      if (typeof cursor !== 'string' || tokens.has(cursor)) throw invalidResponse();
      tokens.add(cursor);
      params.set('pageToken', cursor);
    }
  }

  async function catalog(preferred=new Set()) {
    const photos = new Map();
    const ids = new Set();
    for (const file of await find(PHOTO_QUERY, PHOTO_FIELDS)) {
      const item = privateOwned(file) ? verifiedPhoto(file) : null;
      const id = file?.appProperties?.photoId;
      if (!uuid(id)) continue;
      const key = id.toLowerCase();
      if (photos.has(key)) {
        const old=photos.get(key);
        // A concurrent upload can create a second file. Preserve the copy
        // already linked here and block only an ambiguous photo identity.
        if (!old || !item || !samePhoto(old,item)) photos.set(key,null);
        else if (!preferred.has(old.fileId) && (preferred.has(item.fileId) || item.fileId<old.fileId)) photos.set(key,item);
        continue;
      }
      if (item && ids.has(item.fileId)) throw conflict();
      if (item) ids.add(item.fileId);
      // Keep shared IDs internally so an upload cannot silently create a replacement copy.
      photos.set(key, item);
    }
    return photos;
  }

  async function list(preferred) {
    return [...(await catalog(preferred)).values()].filter(Boolean);
  }

  const fileURL = (id, params) => FILES + '/' + id + '?' + new URLSearchParams(params);

  async function verifyFile(item) {
    if (!validPhoto(item) || !fileId(item.fileId) || !validSize(item.size) || !validHash(item.sha256)) {
      throw invalidResponse();
    }
    const selected = { ...item };
    const current = verifiedPhoto(await call(fileURL(selected.fileId, { fields: PHOTO_FIELDS })));
    if (current.fileId !== selected.fileId || !samePhoto(current, selected)) {
      throw new CloudError('STALE_PHOTO', 'The selected Drive photo changed. Refresh the photo list and select it again.');
    }
    return current;
  }

  async function download(item) {
    const selected = await verifyFile(item);
    return call(fileURL(selected.fileId, { alt: 'media' }), {}, (response, deadline) => readJPEG(response, selected, deadline));
  }

  async function upload(items, verify, progress = noProgress) {
    signal.throwIfAborted();
    if (uploading) throw new CloudError('BUSY', 'A photo sync upload is already in progress.');
    if (!Array.isArray(items) || typeof verify !== 'function' || typeof progress !== 'function') {
      throw new CloudError('INVALID_PHOTO', 'Review and confirm the photos before syncing.');
    }

    const selected = [];
    const ids = new Set();
    const paths = new Set();
    const checkIns = new Map();
    for (const item of items) {
      if (!validPhoto(item) || !(item.blob instanceof Blob) || item.blob.type !== JPEG || !validSize(item.blob.size)) {
        throw new CloudError('INVALID_PHOTO', 'Photo sync needs saved JPEGs of at least 1600 pixels on the long edge and at most 4 MiB.');
      }
      const { folders, name } = photoPath(item);
      const folder = folders.join('/');
      const path = folder + '/' + name;
      const key = item.photoId.toLowerCase();
      if (ids.has(key) || paths.has(path) || (checkIns.has(folder) && checkIns.get(folder) !== item.sessionId)) {
        throw conflict();
      }
      ids.add(key);
      paths.add(path);
      checkIns.set(folder, item.sessionId);
      const properties = Object.fromEntries(PHOTO_KEYS.map(key => [key, String(item[key])]));
      selected.push({ properties, folders, name, key, blob: item.blob });
    }
    if (!selected.length) return [];

    uploading = true;
    try {
      const existing = await catalog();
      for (const item of existing.values()) {
        if (!item) continue;
        const targetSession = checkIns.get(photoPath(item).folders.join('/'));
        if (targetSession && targetSession !== item.sessionId) throw conflict();
      }
      const folderIds = new Map([['', 'root']]);
      const saved = [];

      function folderId(file, name, parent) {
        if (!privateOwned(file)) throw privateRequired();
        if (!fileId(file.id) || file.mimeType !== FOLDER || file.name !== name ||
            file.appProperties?.hairmoir !== FOLDER_MARKER) throw invalidResponse();
        if (!belongsTo(file, parent)) throw conflict();
        return file.id;
      }

      async function checkFolder(id, name, parent) {
        const folder = await call(fileURL(id, { fields: BASE_FIELDS }));
        if (folderId(folder, name, parent) !== id) throw invalidResponse();
      }

      async function privateFolder(names) {
        let parent = 'root';
        let parentName;
        let grandparent;
        let path = '';
        for (const name of names) {
          path += '/' + name;
          if (!folderIds.has(path)) {
            const found = await find(`name = '${name}' and '${parent}' in parents and mimeType = '${FOLDER}' and ` +
              `appProperties has { key='hairmoir' and value='${FOLDER_MARKER}' }`, BASE_FIELDS);
            for (const match of found) folderId(match,name,parent);
            let folder = found.sort((a,b)=>a.id.localeCompare(b.id))[0];
            if (!folder) {
              const metadata = { name, parents: [parent], mimeType: FOLDER, appProperties: { hairmoir: FOLDER_MARKER } };
              if (parentName) await checkFolder(parent, parentName, grandparent);
              await verify();
              folder = await call(FILES + '?' + new URLSearchParams({ fields: BASE_FIELDS }), {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata),
              });
            }
            folderIds.set(path, folderId(folder, name, parent));
          }
          grandparent = parent;
          parent = folderIds.get(path);
          parentName = name;
        }
        return { parent, grandparent };
      }

      for (const { key, blob, folders, name, properties } of selected) {
        signal.throwIfAborted();
        const expected = { ...properties, created: Number(properties.created), edge: Number(properties.edge),
          sha256: await sha256(blob), size: blob.size };

        const prior = existing.get(key);
        let completed;
        if (existing.has(key)) {
          if (!prior) throw privateRequired();
          if (!samePhoto(prior, expected)) throw conflict();
          completed = prior;
        } else {
          const { parent, grandparent } = await privateFolder(folders);
          const matches = await find(`name = '${name}' and '${parent}' in parents`, PHOTO_FIELDS);
          if (matches.length > 1) throw conflict();
          const file = matches[0];

          if (file?.appProperties?.hairmoir === PHOTO_MARKER) {
            completed = verifiedPhoto(file);
          } else {
            await checkFolder(parent, folders.at(-1), grandparent);
            const appProperties = { hairmoir: PHOTO_MARKER, ...properties };
            let result;
            if (file) {
              if (!privateOwned(file)) throw privateRequired();
              if (!fileId(file.id) || file.mimeType !== JPEG || file.sha256Checksum !== expected.sha256 ||
                  integerProperty(file.size) !== expected.size || file.appProperties?.hairmoir != null) throw conflict();
              // Register a matching manual export without sending its bytes again.
              await verify();
              result = await call(fileURL(file.id, { fields: PHOTO_FIELDS }), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ appProperties }),
              });
              if (result?.id !== file.id) throw invalidResponse();
            } else {
              const metadata = { name, parents: [parent], mimeType: JPEG, appProperties };
              const options = multipart(metadata, blob);
              await verify();
              result = await call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: PHOTO_FIELDS }), options);
            }
            completed = verifiedPhoto(result);
            if (!belongsTo(result, parent) || result.name !== name) throw conflict();
          }
          if (!samePhoto(completed, expected)) throw conflict();
        }
        signal.throwIfAborted();
        saved.push(completed);
        progress(saved.length, selected.length);
      }
      return saved;
    } finally {
      uploading = false;
    }
  }

  return { list, upload, download, verifyFile };
}
