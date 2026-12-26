import { chooseParent } from './choose-parent.mjs';
import { isSmallerId } from './photo-copies.mjs';
import { VIEWS } from './shared.mjs';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const PHOTO_MARKER = 'photo-sync-v1';
const FOLDER_MARKER = 'photo-export-v1';
const LEGACY_PHOTOS = 'Hair Stills';
const PHOTO_PATH = ['OpenDoers', 'HairStills', 'Photos'];
const JOURNAL_PATH = ['OpenDoers', 'HairStills', 'Journals'];
const FOLDER_MARKERS = new Map([
  ['OpenDoers', 'publisher-folder-v1'], ['HairStills', 'app-folder-v1'],
  ['Photos', 'photo-folder-v2'], ['Journals', 'journal-folder-v2'],
]);
const FOLDER = 'application/vnd.google-apps.folder';
const JPEG = 'image/jpeg';
const MAX_SIZE = 4 * 1024 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const FILE_ID = /^[A-Za-z0-9_-]+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const BASE_FIELDS = 'id,name,parents,mimeType,ownedByMe,shared,trashed,appProperties';
const PHOTO_FIELDS = BASE_FIELDS + ',size,sha256Checksum';
const PHOTO_QUERY = `appProperties has { key='hair-stills' and value='${PHOTO_MARKER}' }`;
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
  return new CloudError('CONFLICT', 'Google Drive contains conflicting copies of an exported photo or folder. Review those copies before syncing again.');
}

function privateRequired() {
  return new CloudError('PRIVATE_REQUIRED', 'Photo sync requires private Drive files and folders that you own. Check sharing in Google Drive.');
}

function invalidResponse() {
  return new CloudError('INVALID_DRIVE_RESPONSE', 'Google Drive returned incomplete or invalid photo sync metadata. Check My Drive/OpenDoers/HairStills and try again.');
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
    Number.isInteger(item.edge) && item.edge > 0 && item.edge <= 65535;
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
  if (file.mimeType !== JPEG || !fileId(file.id) || props?.['hair-stills'] !== PHOTO_MARKER) throw invalidResponse();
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
  // Keep session and photo names compatible with the portable ZIP export.
  const fragment = id => id.replaceAll('-', '').toLowerCase().slice(-16);
  const angle = (viewId.startsWith('custom-') ? 'custom-' + fragment(viewId.slice(7)) : viewId) +
    (isSmallerId(photoId) ? '-smaller' : '');
  return {
    folders: [...PHOTO_PATH, date, 'session-' + fragment(sessionId)],
    name: angle + '-' + fragment(photoId) + '.jpg',
  };
}

export async function sha256(blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function multipart(metadata, blob) {
  const boundary = 'hair-stills-' + crypto.randomUUID();
  return {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    body: new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${blob.type}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--\r\n`,
    ]),
  };
}

async function readMedia(response, item, signal, mimeType, invalid) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== mimeType || !response.body) {
    void response.body?.cancel().catch(noProgress);
    throw invalid(mimeType === JPEG ? 'Google Drive did not return a photo.' : 'Google Drive returned the wrong file type.');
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
  if (size !== item.size) throw invalid('The downloaded file has an unexpected size.');
  const blob = new Blob(parts, { type: mimeType });
  if (await sha256(blob) !== item.sha256) {
    throw invalid('The downloaded file did not pass its checksum check.');
  }
  return blob;
}

// Only map known reasons to our own messages. Provider errors can contain private details.
async function requestFailure(response) {
  const status = response.status;
  let reasons = [];
  if (status === 403) {
    try {
      const errors = (await response.json()).error?.errors;
      if (Array.isArray(errors)) reasons = errors.map(error => error?.reason);
    } catch {}
  }
  let message = 'Drive could not finish this request. Refresh the list and try again.';
  if (status === 507 || reasons.includes('storageQuotaExceeded')) {
    message = 'Google Drive storage is full. Free up space, then try again. You can still save a backup here.';
  } else if (status === 429 || reasons.some(reason =>
    ['userRateLimitExceeded', 'rateLimitExceeded', 'dailyLimitExceeded'].includes(reason))) {
    message = 'Google Drive has reached a request limit. Wait before trying again.';
  } else if (status === 403) {
    message = 'Drive denied access. Check file permissions and reconnect the same Google account.';
  } else if (status === 404) {
    message = 'A Drive file is missing. Check the account and Drive Trash, then refresh.';
  } else if (status >= 500) {
    message = 'Google Drive is temporarily unavailable. Check again in a few minutes.';
  }
  const failure = Object.assign(new CloudError('REQUEST_FAILED', message), { status });
  // Only a file-specific denial can be isolated during parent discovery.
  // Ambiguous, mixed, account-wide and quota failures must stop the scan.
  if (reasons.length && reasons.every(reason =>
    reason === 'insufficientFilePermissions' || reason === 'appNotAuthorizedToFile')) {
    failure.filePermission = true;
  }
  return failure;
}

export function createCloud(token, signal, request = fetch, pickParent = chooseParent) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new CloudError('AUTH_REQUIRED', 'Connect a Google Drive account to sync photos.');
  }
  let uploading = false, preparedId;

  async function call(url, options = {}, read = response => response.json(), accept = [], timeout = 45000) {
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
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
      if (!response.ok && !accept.includes(response.status)) {
        throw await requestFailure(response);
      }
      const result = await read(response, deadline);
      deadline.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CloudError) throw error;
      throw new CloudError('REQUEST_FAILED', deadline.aborted ?
        'Google Drive took too long. Refresh to check progress before retrying.' :
        'Could not confirm the Drive request. Check your connection and refresh before retrying.');
    }
  }

  async function find(query, fields, invalid = invalidResponse, trashed = false) {
    const params = new URLSearchParams({
      q: 'trashed = ' + trashed + ' and (' + query + ')',
      fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
      corpora: 'user',
      spaces: 'drive',
      pageSize: '1000',
    });
    const files = [];
    const tokens = new Set();
    while (true) {
      const page = await call(FILES + '?' + params);
      if (!Array.isArray(page?.files) || page.incompleteSearch) throw invalid();
      files.push(...page.files);
      const cursor = page.nextPageToken;
      if (cursor == null || cursor === '') return files;
      if (typeof cursor !== 'string' || tokens.has(cursor)) throw invalid();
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

  async function list(preferred, unavailable) {
    const photos = await catalog(preferred);
    if (unavailable) {
      for (const [id, photo] of photos) if (!photo) unavailable.add(id);
    }
    return [...photos.values()].filter(Boolean);
  }

  const fileURL = (id, params) => FILES + '/' + id + '?' + new URLSearchParams(params);
  const marked = name => `appProperties has { key='hair-stills' and value='${FOLDER_MARKERS.get(name)}' }`;
  const inFolder = (name, parent) => `name = '${name}' and '${parent}' in parents and mimeType = '${FOLDER}'`;

  // Folder names come only from our constants, validated dates and UUIDs.
  // Drive resolves 'root' to an actual parent ID. Pin that ID on the first
  // response and recheck the entire chain immediately before sending data.
  function directoryResolver({ write, journalError, owner, interactive = false, publisherId, create = false } = {}) {
    const fields = BASE_FIELDS + (owner ? ',owners(permissionId)' : '');
    const cache = new Map();
    function validate(file, name, parent, expectedId) {
      if (!privateOwned(file)) throw journalError?.() ?? privateRequired();
      const marker = file.appProperties?.['hair-stills'];
      const expected = FOLDER_MARKERS.get(name) ?? FOLDER_MARKER;
      if (name === 'OpenDoers' && ((preparedId && file.id !== preparedId) ||
          (publisherId !== undefined && publisherId !== file.id))) {
        throw new CloudError('PARENT_CHANGED', 'The OpenDoers folder changed. Restore the original folder in My Drive before syncing.');
      }
      if (name === 'HairStills' && file.appProperties?.publisherId != null && file.appProperties.publisherId !== parent) {
        throw new CloudError('PARENT_CHANGED', 'Move HairStills back to its original private OpenDoers folder before syncing.');
      }
      const reusable = (name === 'OpenDoers' || name === 'HairStills') && marker == null;
      if (!fileId(file.id) || file.id === 'root' || file.id === file.parents?.[0] ||
          (expectedId && (file.id !== expectedId || file.parents?.[0] !== parent)) ||
          file.mimeType !== FOLDER || file.name !== name ||
          (!reusable && marker !== expected) || !belongsTo(file, parent) ||
          (owner && (!Array.isArray(file.owners) || file.owners.length !== 1 || file.owners[0]?.permissionId !== owner))) {
        throw journalError?.() ?? conflict();
      }
      return { id: file.id, parent: file.parents[0], name };
    }

    async function check({ id, name, parent }) {
      const fresh = await call(fileURL(id, { fields }), {},
        response => response.status === 404 ? null : response.json(), [404]);
      validate(fresh, name, parent, id);
    }

    function byName(name, parent) {
      const path = inFolder(name, parent);
      // Include a moved app folder. Its marker must still resolve to the
      // same ID and parent as the visible HairStills child.
      return name === 'HairStills' && write ? `(${path}) or ${marked(name)}` : path;
    }
    // Two devices can replace a deleted folder at the same moment. Each uses
    // the one it recorded and leaves the other set of folders alone.
    function ofThisSet(file, publisher) {
      const props = file?.appProperties;
      if (publisherId && file?.name === 'OpenDoers' && file.id !== publisherId && props?.['hair-stills'] === FOLDER_MARKERS.get('OpenDoers')) return false;
      return props?.['hair-stills'] !== FOLDER_MARKERS.get('HairStills') || props.publisherId == null ||
        props.publisherId === publisher || file.parents?.[0] === publisher;
    }
    async function verifyWritePath(chain) {
      // Check the pinned IDs and detect competing folders in a single list
      // before sending data. Restrict the results to these exact paths.
      const query = chain.map(({ name, parent }, index) =>
        '(' + byName(name, index === 0 ? 'root' : parent) + ')').join(' or ');
      const files = (await find(query, fields, journalError)).filter(file => ofThisSet(file, chain[0].id));
      if (files.length !== chain.length) throw journalError?.() ?? conflict();
      for (const { id, name, parent } of chain) {
        const current = files.find(file => file?.id === id);
        if (!current) throw journalError?.() ?? conflict();
        validate(current, name, parent, id);
      }
    }

    async function resolve(names) {
      const chain = [];
      let path = '', created = false;
      for (const name of names) {
        const parent = chain.at(-1)?.id ?? 'root';
        path += '/' + name;
        if (!cache.has(path)) {
          const query = byName(name, parent);
          let matches = created ? [] : (await find(query, fields, journalError)).filter(file => ofThisSet(file, parent));
          // drive.file may hide another app's root. An empty page never
          // authorizes creation, even after an account reset or a lost grant.
          if (name === 'OpenDoers' && !matches.length) {
            if (!interactive && !write) return null;
            if ((await find(marked(name), fields, journalError)).length) {
              throw journalError?.() ?? conflict();
            }
            if (!interactive) {
              throw new CloudError('SELECT_PARENT', 'Open Drive sync and choose Sync now to select your private OpenDoers folder.');
            }
            // Create the outer folder only on a first setup that asked for it. A
            // recorded folder or a visible app folder means one already exists.
            const known = publisherId != null || (await find([marked('HairStills'), marked('Journals'), marked('Photos')].join(' or '),
              fields, journalError)).length;
            if (create && !known) {
              const made = await call(FILES + '?' + new URLSearchParams({ fields }), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, parents: ['root'], mimeType: FOLDER, appProperties: { 'hair-stills': FOLDER_MARKERS.get(name) } }),
              });
              // Another device may have set up the same account at this moment.
              const found = await find(query, fields, journalError);
              if (found.length > 1 || (found.length && found[0]?.id !== made?.id)) throw journalError?.() ?? conflict();
              cache.set(path, validate(made, name, parent));
              created = true;
              chain.push(cache.get(path));
              continue;
            }
            let selected;
            try {
              selected = await pickParent(token, signal);
            } catch (error) {
              signal.throwIfAborted();
              throw new CloudError('SELECT_PARENT', error?.message || 'Choose your OpenDoers folder to continue.');
            }
            signal.throwIfAborted();
            matches = await find(query, fields, journalError);
            if (!fileId(selected) || matches.length !== 1 || matches[0]?.id !== selected) {
              throw new CloudError('SELECT_PARENT', 'Choose the private OpenDoers folder directly in My Drive for this Google account and try again.');
            }
          }
          if (matches.length > 1) throw journalError?.() ?? conflict();
          let folder = matches[0];
          if (!folder && name !== 'OpenDoers') {
            if (!write) return null;
            const marker = FOLDER_MARKERS.get(name) ?? FOLDER_MARKER;
            // Never replace a moved app or journal folder with a new tree.
            if (journalError && name !== 'HairStills') {
              const elsewhere = await find([marked(name), marked('HairStills')].join(' or '), fields, journalError);
              const others = new Set(elsewhere.filter(file => file.name === 'HairStills' && file.id !== parent).map(file => file.id));
              if (elsewhere.some(file => file.name !== 'HairStills' && !others.has(file.parents?.[0]))) throw journalError();
            }
            // A new parent was validated on creation. An existing parent may
            // have been moved or shared while looking up a child.
            if (chain.length && (!created || journalError)) await check(chain.at(-1));
            const appProperties = { 'hair-stills': marker };
            if (name === 'HairStills') appProperties.publisherId = parent;
            folder = await write(() => call(FILES + '?' + new URLSearchParams({ fields }), {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name, parents: [parent], mimeType: FOLDER, appProperties }),
            }));
            if (name === 'HairStills' && folder?.appProperties?.publisherId !== parent) throw journalError?.() ?? conflict();
            created = true;
          } else created = false;
          cache.set(path, validate(folder, name, parent));
        } else created = false;
        chain.push(cache.get(path));
      }
      return { id: chain.at(-1).id,
        verify: () => write ? verifyWritePath(chain) : Promise.all(chain.map(check)) };
    }

    // Photo exports and encrypted sync use different locks and may run in
    // parallel. Serialize folder discovery and creation across those writers.
    return names => (write || interactive) && globalThis.navigator?.locks ?
      navigator.locks.request('hair-stills-drive-directories', { signal }, () => resolve(names)) :
      resolve(names);
  }

  const FOLDERS = ['OpenDoers', 'HairStills', 'Journals', 'Photos'];
  const folderChanged = message => new CloudError('JOURNAL_FOLDER', message + ' Your photos and notes are safe on this device.');
  const inTrash = file => Object.assign(new CloudError('FOLDER_TRASHED', 'The folder ' + file.name +
    ' is in your Google Drive Trash. Your photos and notes are safe on this device, but new ones are not backed up.'),
  { folder: { id: file.id, name: file.name } });
  const readFolder = id => call(fileURL(id, { fields: BASE_FIELDS + ',createdTime' }), {},
    response => response.status === 404 ? null : response.json(), [404]);

  // Look at the folders before anything else. A deleted one is replaced, one in
  // Trash waits for the person, and one that only moved is never copied. With
  // renew, the person chose a new copy and what is in Trash stays there.
  async function checkFolder(publisherId, { renew = false } = {}) {
    const fields = BASE_FIELDS + ',createdTime';
    const invalid = () => new CloudError('REQUEST_FAILED', 'Google Drive returned an incomplete folder list. Your photos and notes are safe on this device.');
    const inRoot = inFolder('OpenDoers', 'root');
    const oldest = (a, b) => String(a.createdTime ?? '').localeCompare(String(b.createdTime ?? '')) || a.id.localeCompare(b.id);
    const search = '(' + inRoot + ') or ' + FOLDERS.map(marked).join(' or ');
    const live = await find(search, fields, invalid);
    if (live.some(file => !fileId(file?.id))) throw invalid();
    const [top, app] = FOLDERS;
    const is = (file, name) => file.appProperties?.['hair-stills'] === FOLDER_MARKERS.get(name) || file.name === name;
    // Only the folders in the top level of My Drive answer this query.
    const tops = async () => (await find(inRoot, fields, invalid)).filter(privateOwned).sort(oldest);
    let folder = publisherId && live.find(file => file.id === publisherId);
    let known = publisherId && (folder || await readFolder(publisherId));
    if (known?.trashed) {
      // Another device may have made a new copy already. Use that one.
      const used = (await tops()).some(file => live.some(item => is(item, app) && item.parents?.[0] === file.id &&
        item.appProperties?.publisherId === file.id));
      if (!renew && !used) throw inTrash(known);
      known = null;
    }
    if (known) {
      if (known.name !== top) throw folderChanged('The folder OpenDoers in Google Drive has another name now. Rename it back to OpenDoers.');
      if (!privateOwned(known)) throw folderChanged('The folder OpenDoers in Google Drive is shared. Stop sharing it to continue.');
      if (!(await tops()).some(file => file.id === known.id)) {
        throw folderChanged('The folder OpenDoers was moved. Put it back at the top level of My Drive.');
      }
      folder = known;
    } else {
      // Drive hides folders of other apps. A visible HairStills folder in a
      // hidden parent means that only the access to the parent is missing.
      const apps = live.filter(file => is(file, app) && file.appProperties?.publisherId === file.parents?.[0]);
      if (apps.some(file => (!publisherId || file.parents[0] === publisherId) && !live.some(item => item.id === file.parents[0]))) {
        throw new CloudError('SELECT_PARENT', 'Open Drive sync and choose Sync now to select your private OpenDoers folder.');
      }
      const candidates = await tops();
      folder = candidates.find(file => apps.some(item => item.parents[0] === file.id)) ?? candidates[0];
      const unusable = live.find(file => file.appProperties?.['hair-stills'] === FOLDER_MARKERS.get(top));
      if (!folder && unusable) {
        throw folderChanged(privateOwned(unusable) ? 'The folder OpenDoers was moved or renamed. Put it back at the top level of My Drive.' :
          'The folder OpenDoers in Google Drive is shared. Stop sharing it to continue.');
      }
      if (!folder) {
        const [lost] = publisherId || renew ? [] : (await find(marked(top), fields, invalid, true)).sort(oldest);
        if (lost) throw inTrash(lost);
        const made = await call(FILES + '?' + new URLSearchParams({ fields }), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: top, parents: ['root'], mimeType: FOLDER, appProperties: { 'hair-stills': FOLDER_MARKERS.get(top) } }),
        });
        if (!fileId(made?.id) || !privateOwned(made)) throw invalid();
        // Another device can have replaced the folder at this moment. Use the
        // older one on both.
        folder = (await tops())[0] ?? made;
        return { id: folder.id, replaced: folder.id === made.id };
      }
    }
    let parent = folder;
    const lost = [];
    for (const name of [app, 'Journals', 'Photos']) {
      const under = name === app ? folder : parent;
      const child = live.filter(file => is(file, name) && file.parents?.[0] === under.id).sort(oldest)[0];
      if (child && child.name !== name) throw folderChanged('The folder ' + name + ' in Google Drive has another name now. Rename it back to ' + name + '.');
      if (child && !privateOwned(child)) throw folderChanged('The folder ' + name + ' in Google Drive is shared. Stop sharing it to continue.');
      if (!child) {
        const sets = new Set(live.filter(file => is(file, app)).map(file => file.id));
        if (live.some(file => file.appProperties?.['hair-stills'] === FOLDER_MARKERS.get(name) &&
            (name === app ? file.appProperties.publisherId === folder.id : !sets.has(file.parents?.[0])))) {
          throw folderChanged('The folder ' + name + ' was moved. Put it back into ' + under.name + ' in Google Drive.');
        }
        lost.push([name, under]);
      }
      if (name === app) {
        if (!child) break;
        parent = child;
      }
    }
    if (lost.length) {
      const trashed = await find(lost.map(([name]) => marked(name)).join(' or '), fields, invalid, true);
      for (const [name, under] of lost) {
        const file = trashed.find(item => is(item, name) && item.parents?.[0] === under.id);
        if (file && !renew) throw inTrash(file);
      }
    }
    // Only the device that has to make the folder again may say so. A device
    // that finds the new one just goes on there.
    return { id: folder.id, replaced: Boolean(publisherId) && lost.some(([name]) => name !== 'Photos') };
  }

  // Take a file or folder out of Trash. A file inside a trashed folder needs
  // that folder. Drive may refuse this to an app that only has access to its
  // own files. Say how to do it by hand then.
  async function putBack(id) {
    if (!fileId(id)) throw invalidResponse();
    const refused = () => new CloudError('RESTORE_REFUSED',
      'Google Drive did not let Hair Stills put it back. Open Google Drive, choose Trash, select it and choose Restore. Then come back here.');
    const read = key => call(fileURL(key, { fields: 'id,parents,trashed,explicitlyTrashed' }), {},
      response => [403, 404].includes(response.status) ? null : response.json(), [403, 404]);
    const chain = [];
    for (let key = id; key && chain.length < 8;) {
      const file = await read(key);
      if (!file?.trashed) break;
      if (file.explicitlyTrashed !== false) chain.unshift(file.id);
      key = file.parents?.[0];
    }
    for (const key of chain) {
      try {
        await call(fileURL(key, { fields: 'id,trashed' }), {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: false }),
        });
      } catch (error) {
        if (error.status === 403 || error.status === 400) throw refused();
        throw error;
      }
    }
    const file = await read(id);
    if (!file || file.trashed) throw refused();
  }

  async function prepareParent(publisherId, { create = false } = {}) {
    const parent = await directoryResolver({ interactive: true, publisherId, create })(['OpenDoers']);
    await parent.verify();
    preparedId = parent.id;
    return preparedId;
  }

  async function photoFolderId(accountId) {
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) return null;
    const resolve = directoryResolver({ owner: accountId });
    try {
      const folder = await resolve(PHOTO_PATH) ?? await resolve([LEGACY_PHOTOS]);
      if (!folder) return null;
      await folder.verify();
      return folder.id;
    } catch (error) {
      if (['PRIVATE_REQUIRED', 'CONFLICT'].includes(error.code)) return null;
      throw error;
    }
  }

  const photoFile = id => call(fileURL(id, { fields: PHOTO_FIELDS }), {},
    response => response.status === 404 ? null : response.json(), [404]);

  async function photoExists({ fileId: id }) {
    const file = await photoFile(id);
    return Boolean(file) && file.trashed !== true;
  }

  // What Drive says about one photo, for a device that has not fetched it yet.
  async function photoRow({ fileId: id, sha256, sourceId }) {
    const file = await photoFile(id);
    const row = file && file.trashed !== true ? verifiedPhoto(file) : null;
    if (row?.sha256 !== sha256 || row.photoId !== sourceId) {
      throw new CloudError('MISSING_PHOTO', 'The full photo is no longer in Google Drive.');
    }
    return row;
  }

  async function verifyFile(item) {
    if (!validPhoto(item) || !fileId(item.fileId) || !validSize(item.size) || !validHash(item.sha256)) {
      throw invalidResponse();
    }
    const selected = { ...item };
    const file = await photoFile(selected.fileId);
    if (!file || file.trashed === true) {
      throw new CloudError('MISSING_PHOTO', 'The full photo is no longer in Google Drive. This device still has a smaller version.');
    }
    const current = verifiedPhoto(file);
    if (current.fileId !== selected.fileId || !samePhoto(current, selected)) {
      throw new CloudError('STALE_PHOTO', 'The selected Drive photo changed. Refresh the photo list and select it again.');
    }
    return current;
  }

  async function download(item, checkBeforeMedia = noProgress) {
    const selected = await verifyFile(item);
    // Keep this guard synchronous with dispatch after the metadata round trip.
    checkBeforeMedia();
    return call(fileURL(selected.fileId, { alt: 'media' }), {}, (response, deadline) => readMedia(response, selected, deadline, JPEG, message => new CloudError('INVALID_JPEG', message)));
  }

  async function upload(items, verify, progress = noProgress, confirmed = noProgress, reservePhoto, publisherId, interactive = true) {
    signal.throwIfAborted();
    if (uploading) throw new CloudError('BUSY', 'A photo sync upload is already in progress.');
    if (!Array.isArray(items) || typeof verify !== 'function' || typeof progress !== 'function' || typeof confirmed !== 'function') {
      throw new CloudError('INVALID_PHOTO', 'Review and confirm the photos before syncing.');
    }

    const selected = [];
    const ids = new Set();
    const paths = new Set();
    const checkIns = new Map();
    for (const item of items) {
      if (!validPhoto(item) || !(item.blob instanceof Blob) || item.blob.type !== JPEG || !validSize(item.blob.size)) {
        throw new CloudError('INVALID_PHOTO', 'Choose saved photos up to 4 MiB with a readable image size.');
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
      const saved = [];
      const dispatch = async (start, item) => {
        if (verify.dispatch) return verify.dispatch(start);
        await verify(item);
        return start();
      };
      const privateFolder = directoryResolver({ interactive, publisherId, write: start => dispatch(start) });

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
          const { id: parent, verify: verifyPath } = await privateFolder(folders);
          const matches = await find(`name = '${name}' and '${parent}' in parents`, PHOTO_FIELDS);
          if (matches.length > 1) throw conflict();
          const file = matches[0];

          if (file?.appProperties?.['hair-stills'] === PHOTO_MARKER) {
            completed = verifiedPhoto(file);
          } else {
            const appProperties = { 'hair-stills': PHOTO_MARKER, ...properties };
            let result;
            if (file) {
              if (!privateOwned(file)) throw privateRequired();
              if (!fileId(file.id) || file.mimeType !== JPEG || file.sha256Checksum !== expected.sha256 ||
                  integerProperty(file.size) !== expected.size || file.appProperties?.['hair-stills'] != null) throw conflict();
              // Register a matching manual export without sending its bytes again.
              await verifyPath();
              result = await dispatch(() => call(fileURL(file.id, { fields: PHOTO_FIELDS }), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ appProperties }),
              }), expected);
              if (result?.id !== file.id) throw invalidResponse();
            } else {
              let freshId, id;
              const reserve = async used => {
                id = reservePhoto ? await reservePhoto(key, async () => {
                  freshId = await reserveFileId(call);
                  return freshId;
                }, used) : undefined;
                if (id !== undefined && !fileId(id)) throw invalidResponse();
              };
              async function lookup() {
                if (!id) return null;
                const known = await photoFile(id);
                if (known && known.id !== id) throw invalidResponse();
                return known;
              }
              async function send() {
                const metadata = { name, parents: [parent], mimeType: JPEG, appProperties };
                if (id) metadata.id = id;
                await verifyPath();
                try {
                  return await dispatch(() => call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: PHOTO_FIELDS }),
                    multipart(metadata, blob)), expected);
                } catch (error) {
                  if (!id || error.reconnect || signal.aborted || error.status === 403 || error.status === 429) throw error;
                  const known = await lookup();
                  // Drive can refuse the ID of a file that was deleted for good.
                  if (!known && error.status >= 400 && error.status < 500 && id !== freshId) return null;
                  if (!known) throw error;
                  return known;
                }
              }
              await reserve();
              // Only a reused reservation can have a previous upload to reconcile.
              result = id === freshId ? null : await lookup();
              if (result?.trashed === true) result = null;
              else result ??= await send();
              if (!result) {
                await reserve(id);
                result = await send();
              }
            }
            completed = verifiedPhoto(result);
            if (!belongsTo(result, parent) || result.name !== name) throw conflict();
          }
          if (!samePhoto(completed, expected)) throw conflict();
        }
        await confirmed(completed);
        signal.throwIfAborted();
        saved.push(completed);
        progress(saved.length, selected.length);
      }
      return saved;
    } finally {
      uploading = false;
    }
  }

  return { list, upload, download, verifyFile, photoExists, photoRow, photoFolderId, checkFolder, putBack, prepareParent, ...journalCloud({ call, find, fileURL, signal, directoryResolver }) };
}

const JOURNAL = 'application/octet-stream';
const JOURNAL_MARKER = 'journal-snapshot-v1';
const DELETION_MARKER = 'journal-deleted-v1';
const LATEST = 'latest-';
const JOURNAL_FIELDS = BASE_FIELDS + ',createdTime,size,sha256Checksum';
export const JOURNAL_LIMIT = 256 * 1024 * 1024;
const CHUNK = 8 * 1024 * 1024;
const JOURNAL_ID = /^[A-Za-z0-9_-]{16,100}$/;
const journalError = () => new CloudError('JOURNAL_REMOTE',
  'A journal version in Drive is unavailable or has changed. Check whether the encrypted files are still private and in Drive.');

async function reserveFileId(call) {
  const result = await call(FILES + '/generateIds?' + new URLSearchParams({ count: '1', space: 'drive' }));
  if (!Array.isArray(result?.ids) || result.ids.length !== 1 || !fileId(result.ids[0])) throw journalError();
  return result.ids[0];
}

// A single replacement must cover every uncertain predecessor, even when
// only the newest timed-out upload eventually appears on another device.
export function replacementFields({id, parents, supersedes, supersededIds}) {
  if (supersedes === undefined && supersededIds === undefined) return {};
  if (supersededIds !== undefined &&
      (!Array.isArray(supersededIds) || !supersededIds.length || supersededIds.length > 11)) throw journalError();
  const ids = [supersedes, ...(supersededIds ?? [])];
  if (new Set(ids).size !== ids.length ||
      ids.some(value => !fileId(value) || value === id || parents.includes(value))) throw journalError();
  const fields = { supersedes };
  if (ids.length > 1) {
    fields.replacementCount = String(ids.length);
    ids.slice(1).forEach((value, index) => { fields['supersedes' + (index + 2)] = value; });
  }
  return fields;
}

export function replacements(props, id, parents) {
  const count = props.replacementCount === undefined ? 1 : Number(props.replacementCount);
  if (props.replacementCount !== undefined &&
      (!Number.isInteger(count) || count < 2 || count > 12 || String(count) !== props.replacementCount)) throw journalError();
  const result = props.supersedes === undefined ? {} : { supersedes: props.supersedes };
  if (count > 1) result.supersededIds = Array.from({length: count - 1}, (_, i) => props['supersedes' + (i + 2)]);
  const fields = replacementFields({id, parents, ...result});
  if (Object.keys(props).some(key => key.startsWith('supersedes') && !Object.hasOwn(fields, key))) throw journalError();
  return result;
}

// Drive allows 30 private properties per file, 124 bytes each. The names of
// earlier versions use what is left. App versions without them ignore these.
const PROPERTY_LIMIT = 30;
const OLDER_FIELDS = 7;
const OLDER_PER_FIELD = 9;
export const OLDER_LIMIT = OLDER_FIELDS * OLDER_PER_FIELD;
const OLDER_ID = /^[A-Za-z0-9_-]{1,12}$/;

function olderFields(older = [], used) {
  const fields = {};
  const room = Math.min(OLDER_FIELDS, PROPERTY_LIMIT - used);
  for (let i = 0; i < room && i * OLDER_PER_FIELD < older.length; i++) {
    fields['older' + (i + 1)] = older.slice(i * OLDER_PER_FIELD, (i + 1) * OLDER_PER_FIELD).join(',');
  }
  return fields;
}

function olderVersions(props) {
  if (props.older1 === undefined) return {};
  const older = Array.from({ length: OLDER_FIELDS }, (_, i) => props['older' + (i + 1)]?.split(',') ?? [])
    .flat().filter(id => OLDER_ID.test(id));
  return { older };
}

// What a device took over while a question waits: the version it came from and
// the check-ins that still need an answer. Leaving one out is always safe.
const TOOK_FIELDS = 4;
const TOOK_LIMIT = 11;
const CHECK_IN_ID = /^[0-9a-f]{8}$/;

function tookFields(took = []) {
  return Object.fromEntries(took.filter(({ open }) => open.length <= TOOK_LIMIT).slice(-TOOK_FIELDS)
    .map(({ version, open }, i) => ['took' + (i + 1), [version, ...open].join(',')]));
}

function tookVersions(props) {
  const took = Array.from({ length: TOOK_FIELDS }, (_, i) => props['took' + (i + 1)]?.split(',') ?? [])
    .filter(([version, ...open]) => OLDER_ID.test(version ?? '') && open.length && open.every(id => CHECK_IN_ID.test(id)))
    .map(([version, ...open]) => ({ version, open }));
  return took.length ? { took } : {};
}

export function sameReplacements(a, b) {
  return a.supersedes === b.supersedes && a.supersededIds?.length === b.supersededIds?.length &&
    (a.supersededIds === undefined || a.supersededIds.every((id, i) => id === b.supersededIds[i]));
}

function journalCloud({ call, find, fileURL, signal, directoryResolver }) {
  const folderError = () => new CloudError('JOURNAL_FOLDER',
    'Check My Drive/OpenDoers/HairStills/Journals. Keep each folder private, in place and owned by you.');

  async function dispatch(verify, start, sendsBytes) {
    if (verify.supportsDispatch) return verify(start, sendsBytes);
    await verify();
    return start();
  }

  const markerQuery = "appProperties has { key='hair-stills' and value='" + JOURNAL_MARKER + "' }";

  function descriptor(file) {
    const props = file?.appProperties;
    const parents = [props?.parent1, props?.parent2].filter(value => value !== undefined);
    const size = integerProperty(file?.size);
    const created = Date.parse(file?.createdTime);
    const linked = props?.linkedDigest !== undefined;
    const alias = props?.originalId;
    if (linked && props.digest !== undefined) throw journalError();
    if (alias !== undefined && (!linked || !fileId(alias) || alias === file.id || parents.includes(alias) ||
        !validHash(props.originalHash) || !Number.isSafeInteger(integerProperty(props.originalTime)))) throw journalError();
    if (!privateOwned(file) || file.mimeType !== JOURNAL || props?.['hair-stills'] !== JOURNAL_MARKER ||
        !fileId(file.id) || typeof props.journalId !== 'string' || !JOURNAL_ID.test(props.journalId) || !uuid(props.revision) ||
        (props.supersedes !== undefined && (!fileId(props.supersedes) || props.supersedes === file.id)) ||
        !parents.every(id => fileId(id) && id !== file.id) || new Set(parents).size !== parents.length ||
        !Number.isSafeInteger(size) || size <= 0 || size > JOURNAL_LIMIT ||
        !validHash(file.sha256Checksum) || file.sha256Checksum !== (linked ? props.linkedDigest : props.digest) || !Number.isFinite(created)) throw journalError();
    return { id: file.id, journalId: props.journalId, revision: props.revision, parents,
      ...replacements(props, file.id, parents), ...olderVersions(props), ...tookVersions(props), size, sha256: file.sha256Checksum, created,
      ...(linked ? { linked: true } : {}),
      ...(alias ? { originalId: alias, originalHash: props.originalHash, originalTime: Number(props.originalTime) } : {}) };
  }

  // A compact replacement keeps the same logical node and all its parents.
  // Until the owner trashes the original it remains authoritative.
  function versions(records) {
    const result = new Map();
    const copies = new Map();
    for (const entry of records) {
      if (entry.originalId) continue;
      if (result.has(entry.id)) throw journalError();
      result.set(entry.id, entry);
    }
    // A concurrent cleanup can stage more than one valid replacement.
    for (const entry of [...records].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      const id = entry.originalId;
      if (!id) continue;
      const prior = copies.get(id);
      if (prior) {
        if (prior.originalHash !== entry.originalHash || prior.originalTime !== entry.originalTime ||
            prior.journalId !== entry.journalId || prior.revision !== entry.revision || !sameReplacements(prior,entry) ||
            prior.parents.join(' ') !== entry.parents.join(' ')) throw journalError();
        continue;
      }
      copies.set(id, entry);
      const old = result.get(id);
      if (!old) {
        result.set(id, { ...entry, id, physicalId: entry.id, created: entry.originalTime });
      } else {
        if (old.linked || old.journalId !== entry.journalId || old.revision !== entry.revision ||
            old.sha256 !== entry.originalHash || old.created !== entry.originalTime ||
            !sameReplacements(old, entry) || old.parents.join(' ') !== entry.parents.join(' ')) throw journalError();
        old.replacement = entry;
      }
    }
    return [...result.values()];
  }

  async function listJournals(journalId) {
    if (journalId !== undefined && !JOURNAL_ID.test(journalId)) throw journalError();
    const filter = journalId === undefined ? '' : " and appProperties has { key='journalId' and value='" + journalId + "' }";
    const files = await find(markerQuery + filter, JOURNAL_FIELDS, journalError);
    return versions(files.map(file => {
      const record = descriptor(file);
      if (journalId !== undefined && record.journalId !== journalId) throw journalError();
      return record;
    }));
  }

  // Onboarding can offer other journals even when one descriptor is
  // damaged. The sync engine always uses the strict, scoped list above.
  async function discoverJournals() {
    // A reader that overrides listJournals but inherits this method may see
    // additional formats. Use its strict list until it supplies its own
    // per-journal discovery. Never report an empty account from a partial scan.
    if (this?.listJournals && this.listJournals !== listJournals) {
      return { files: await this.listJournals(), incomplete: new Set() };
    }
    const files = [], incomplete = new Set();
    for (const file of await find(markerQuery, JOURNAL_FIELDS, journalError)) {
      try {
        files.push(descriptor(file));
      } catch (error) {
        if (error.code !== 'JOURNAL_REMOTE') throw error;
        const id = file?.appProperties?.journalId;
        incomplete.add(typeof id === 'string' && JOURNAL_ID.test(id) ? id : null);
      }
    }
    const available = [];
    const groups = new Map();
    for (const file of files) {
      if (!groups.has(file.journalId)) groups.set(file.journalId, []);
      groups.get(file.journalId).push(file);
    }
    for (const [id, group] of groups) {
      try { available.push(...versions(group)); }
      catch (error) {
        if (error.code !== 'JOURNAL_REMOTE') throw error;
        incomplete.add(id);
      }
    }
    return { files: available, incomplete };
  }

  async function journalFile(id, resolveAlias = true) {
    if (!fileId(id)) throw journalError();
    const result = await call(fileURL(id, { fields: JOURNAL_FIELDS }), {},
      response => response.status === 404 ? null : response.json(), [404]);
    if (!result || result.trashed) {
      if (!resolveAlias) return null;
      const query = markerQuery + " and appProperties has { key='originalId' and value='" + id + "' }";
      const matches = (await find(query, JOURNAL_FIELDS, journalError)).filter(file => file.appProperties?.originalId === id);
      if (!matches.length) return null;
      const [alias] = versions(matches.map(descriptor));
      if (alias.id !== id) throw journalError();
      return alias;
    }
    const record = descriptor(result);
    if (record.id !== id) throw journalError();
    return record;
  }

  function sameVersion(a, b) {
    return a?.id === b.id && a.linked === b.linked && a.originalId === b.originalId &&
      a.originalHash === b.originalHash && a.originalTime === b.originalTime && sameReplacements(a, b) && a.journalId === b.journalId && a.revision === b.revision &&
      a.size === b.size && a.sha256 === b.sha256 && a.parents.length === b.parents.length &&
      a.parents.every((id, index) => id === b.parents[index]);
  }

  async function downloadJournal(record) {
    const id = record.physicalId ?? record.id;
    if (!sameVersion(await journalFile(id, false), { ...record, id })) throw journalError();
    return call(fileURL(id, { alt: 'media' }), {},
      (response, deadline) => readMedia(response, record, deadline, JOURNAL, journalError), [], 600000);
  }

  const reserveJournalId = () => reserveFileId(call);

  async function uploadChunks(metadata, blob, verify, progress) {
    const target = UPLOAD + '?' + new URLSearchParams({ uploadType: 'resumable', fields: JOURNAL_FIELDS });
    const session = await verify(() => call(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': JOURNAL,
        'X-Upload-Content-Length': String(blob.size) },
      body: JSON.stringify(metadata),
    }, response => response.headers.get('location')), false);
    const url = session && new URL(session);
    if (!url || url.origin !== 'https://www.googleapis.com' ||
        url.pathname !== '/upload/drive/v3/files' || !url.searchParams.get('upload_id') ||
        url.username || url.password || url.hash) throw journalError();
    let offset = 0;
    while (offset < blob.size) {
      const end = Math.min(offset + CHUNK, blob.size);
      const result = await verify(() => call(url.href, {
        method: 'PUT',
        headers: { 'Content-Type': JOURNAL, 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + blob.size },
        body: blob.slice(offset, end, JOURNAL),
      }, async response => response.status === 308 ?
        { range: response.headers.get('range') } : { file: await response.json() }, [308]), true);
      if (result.file) {
        if (end !== blob.size) throw journalError();
        progress(end, blob.size);
        return result.file;
      }
      const match = /^bytes=0-(\d+)$/.exec(result.range);
      const acknowledged = match ? Number(match[1]) + 1 : 0;
      if (acknowledged <= offset || acknowledged > end || acknowledged >= blob.size) throw journalError();
      offset = acknowledged;
      progress(offset, blob.size);
    }
  }

  async function publishJournal(record, blob, verify, progress = noProgress, { interactive = false, publisherId } = {}) {
    const known = await journalFile(record.id, false);
    if (known) {
      if (!sameVersion(known, record)) throw journalError();
      return known;
    }
    if (!JOURNAL_ID.test(record.journalId) || !uuid(record.revision) || !validHash(record.sha256) ||
        !(blob instanceof Blob) || blob.type !== JOURNAL || record.size !== blob.size ||
        blob.size <= 0 || blob.size > JOURNAL_LIMIT || record.parents.length > 2 ||
        !record.parents.every(id => fileId(id) && id !== record.id) ||
        new Set(record.parents).size !== record.parents.length) throw journalError();
    const appProperties = { 'hair-stills': JOURNAL_MARKER, journalId: record.journalId, revision: record.revision,
      // Older clients require digest. They must stop before writing to a linked history.
      ...(record.linked ? { linkedDigest: record.sha256 } : { digest: record.sha256 }) };
    if (record.originalId) Object.assign(appProperties, { originalId: record.originalId,
      originalHash: record.originalHash, originalTime: String(record.originalTime) });
    Object.assign(appProperties, replacementFields(record));
    for (const [index, parent] of record.parents.entries()) appProperties['parent' + (index + 1)] = parent;
    Object.assign(appProperties, tookFields(record.took));
    Object.assign(appProperties, olderFields(record.older, Object.keys(appProperties).length));
    const resolve = directoryResolver({ interactive, publisherId, write: start => dispatch(verify, start, false), journalError: folderError });
    const folder = await resolve(JOURNAL_PATH);
    const name = record.linked ? 'Hair Stills encrypted index ' + record.revision + '.hair-index' :
      'Hair Stills encrypted journal ' + record.revision + '.hair-stills';
    const metadata = { id: record.id, name,
      parents: [folder.id], mimeType: JOURNAL, appProperties };
    async function verifyDestination(start, sendsBytes) {
      await folder.verify();
      return dispatch(verify, start, sendsBytes);
    }
    let uploaded;
    try {
      if (blob.size > 5 * 1024 * 1024) uploaded = await uploadChunks(metadata, blob, verifyDestination, progress);
      else {
        uploaded = await verifyDestination(() => call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: JOURNAL_FIELDS }),
          multipart(metadata, blob)), true);
        progress(blob.size, blob.size);
      }
    } catch (error) {
      if (error.reconnect || signal.aborted || error.status === 403 || error.status === 429) throw error;
      // A timeout or 409 is reconciled against the reserved ID before retry.
      const found = await journalFile(record.id);
      if (!found) throw error;
      if (!sameVersion(found, record)) throw journalError();
      return found;
    }
    const result = descriptor(uploaded);
    if (!sameVersion(result, record) || !belongsTo(uploaded, folder.id)) throw journalError();
    await markLatest(folder.id, result);
    return result;
  }

  // The folder remembers which version was the newest. A new device can then
  // tell that it is missing. Sync itself never depends on this.
  async function markLatest(folder, { id, journalId, created }) {
    const key = LATEST + journalId, value = id + '.' + created;
    if (key.length + value.length > 124) return;
    try {
      await call(fileURL(folder, { fields: 'id' }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appProperties: { [key]: value } }),
      });
    } catch (error) {
      if (error.reconnect || signal.aborted) throw error;
    }
  }

  // Journals saved by an earlier app version have no such note yet.
  async function noteLatest(record) {
    const folders = "trashed = false and appProperties has { key='hair-stills' and value='" + FOLDER_MARKERS.get('Journals') + "' }";
    for (const folder of await find(folders, BASE_FIELDS, journalError)) {
      if (folder.appProperties?.[LATEST + record.journalId] !== record.id + '.' + record.created) await markLatest(folder.id, record);
    }
  }

  // What the folder and Drive Trash still know about versions that the
  // normal list does not show.
  async function lostJournals() {
    const latest = new Map();
    const folders = "appProperties has { key='hair-stills' and value='" + FOLDER_MARKERS.get('Journals') + "' }";
    for (const file of await find(folders, BASE_FIELDS, journalError)) {
      for (const [key, value] of Object.entries(file.appProperties ?? {})) {
        const [, id, created] = /^([\w-]+)\.(\d+)$/.exec(value) ?? [];
        if (!key.startsWith(LATEST) || !fileId(id)) continue;
        const journalId = key.slice(LATEST.length);
        if (!(latest.get(journalId)?.created >= Number(created))) latest.set(journalId, { id, journalId, created: Number(created) });
      }
    }
    const trashed = [];
    for (const file of await find(markerQuery, JOURNAL_FIELDS, journalError, true)) {
      try { trashed.push(descriptor({ ...file, trashed: false })); }
      catch (error) { if (error.code !== 'JOURNAL_REMOTE') throw error; }
    }
    return { latest, trashed };
  }

  // Versions never change after their upload. Check that this is still the
  // same private file in the journal folder, then move it to Trash.
  async function trashVersion(record, publisherId, verify) {
    const folder = publisherId && await directoryResolver({ publisherId, journalError: folderError })(JOURNAL_PATH);
    if (!folder) throw folderError();
    await folder.verify();
    const file = await call(fileURL(record.id, { fields: JOURNAL_FIELDS }));
    if (record.linked || !belongsTo(file, folder.id) || !sameVersion(descriptor(file), record)) throw journalError();
    await verify();
    const result = await call(fileURL(record.id, { fields: 'id,trashed' }), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    });
    if (result?.id !== record.id || result.trashed !== true) throw journalError();
  }

  // Deleting every check-in in the app is deliberate. This note stays outside
  // the app folder, so another device that was offline cannot undo it later.
  const noteQuery = journalId => "appProperties has { key='hair-stills' and value='" + DELETION_MARKER +
    "' } and appProperties has { key='journalId' and value='" + journalId + "' }";
  async function listDeletions(journalId) {
    if (!JOURNAL_ID.test(journalId)) throw journalError();
    const files = [...await find(noteQuery(journalId), BASE_FIELDS, journalError),
      ...await find(noteQuery(journalId), BASE_FIELDS, journalError, true)];
    return files.filter(file => file.ownedByMe === true && file.appProperties?.journalId === journalId &&
      fileId(file.appProperties.version)).map(file => file.appProperties.version);
  }
  async function noteDeletion(journalId, version, verify) {
    if (!fileId(version) || (await listDeletions(journalId)).includes(version)) return;
    const text = 'All check-ins of a Hair Stills journal were deleted here on purpose.\n' +
      'This note stops your other devices from putting them back.\n' +
      'It holds no photos or notes. Delete it when no other device uses the journal any more.\n';
    await verify();
    const file = await call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: BASE_FIELDS }),
      multipart({ name: 'Hair Stills journal deleted.txt', parents: ['root'], mimeType: 'text/plain',
        appProperties: { 'hair-stills': DELETION_MARKER, journalId, version } }, new Blob([text], { type: 'text/plain' })));
    if (file?.appProperties?.version !== version) throw journalError();
  }

  return { listDeletions, noteDeletion, lostJournals, noteLatest, listJournals, discoverJournals, journalFile, downloadJournal, reserveJournalId, publishJournal, trashVersion };
}
