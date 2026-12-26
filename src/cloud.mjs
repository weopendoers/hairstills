import { isSmallerId } from './photo-copies.mjs';
import { VIEWS } from './shared.mjs';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const PHOTO_MARKER = 'photo-sync-v1';
const FOLDER_MARKER = 'photo-export-v1';
const TOP = 'OpenDoers';
const APP = 'Hair Stills';
// The name of the app folder up to 0.21.0.
const EARLIER_APP = 'HairStills';
// The app knows its folders by these marks and their IDs. People can rename or
// move them. Before 0.13 photos went to a folder in My Drive that has the same
// name as the app folder now. Its mark is the one of a date folder.
const FOLDER_MARKERS = new Map([
  [TOP, 'publisher-folder-v1'], [APP, 'app-folder-v1'],
  ['Photos', 'photo-folder-v2'], ['Journals', 'journal-folder-v2'],
]);
// The mark of a device that starts the first journal, and how long it counts.
const SETUP = 'setup-';
const SETUP_TIME = 600_000;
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
  return new CloudError('INVALID_DRIVE_RESPONSE', 'Google Drive returned incomplete or invalid photo sync metadata. Check My Drive/OpenDoers/Hair Stills and try again.');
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

const ownFile = file => file?.ownedByMe === true && fileId(file.id);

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

// Names are only for people. The app finds photos by the details it saved with
// each file, so older files keep their names and renamed files still work.
function photoName({ viewId, photoId }, taken) {
  const name = (VIEWS[viewId] ?? 'Custom angle') + (isSmallerId(photoId) ? ' (smaller)' : '');
  let number = 1;
  const numbered = () => name + (number > 1 ? ' ' + number : '') + '.jpg';
  while (taken.has(numbered().toLowerCase())) number++;
  return numbered();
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
  if (reasons.some(reason => /LimitExceeded$/.test(reason))) failure.limited = true;
  return failure;
}

export function createCloud(token, signal, request = fetch) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new CloudError('AUTH_REQUIRED', 'Connect a Google Drive account to sync photos.');
  }
  let uploading = false, place;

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

  // trashed is null for files in both places.
  async function find(query, fields, invalid = invalidResponse, trashed = false) {
    const params = new URLSearchParams({
      q: trashed === null ? query : 'trashed = ' + trashed + ' and (' + query + ')',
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

  const FOLDER_FIELDS = BASE_FIELDS + ',createdTime,owners(permissionId)';
  const markOf = file => file.appProperties?.['hair-stills'];
  const markedAs = (file, name) => markOf(file) === FOLDER_MARKERS.get(name);
  // Every device picks the same one of several folders.
  const byAge = (a, b) => String(a.createdTime ?? '').localeCompare(String(b.createdTime ?? '')) || a.id.localeCompare(b.id);
  const badList = () => new CloudError('REQUEST_FAILED', 'Google Drive returned an incomplete folder list. Your photos and notes are safe on this device.');
  const sharedFolder = file => new CloudError('JOURNAL_FOLDER', 'The folder ' + file.name +
    ' in Google Drive is shared. Stop sharing it to continue. Your photos and notes are safe on this device.');

  async function findFolders(query, trashed) {
    const files = await find(query, FOLDER_FIELDS, badList, trashed);
    if (files.some(file => !fileId(file?.id) || file.mimeType !== FOLDER)) throw badList();
    return files;
  }

  async function makeFolder(name, parent, write = start => start()) {
    const appProperties = { 'hair-stills': FOLDER_MARKERS.get(name) ?? FOLDER_MARKER, ...(name === APP ? { publisherId: parent } : {}) };
    const made = await write(() => call(FILES + '?' + new URLSearchParams({ fields: FOLDER_FIELDS }), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [parent], mimeType: FOLDER, appProperties }),
    }));
    if (!fileId(made?.id) || !belongsTo(made, parent)) throw badList();
    if (!privateOwned(made)) throw privateRequired();
    return made;
  }
  // Another device can make the same folder at this moment, or a reply can get
  // lost. Look again and use the oldest one.
  async function makeShared(name, parent, query, write) {
    const made = await makeFolder(name, parent, write);
    const found = (await findFolders(query)).filter(privateOwned);
    // A new folder can be missing from the list for a moment.
    if (!found.some(({ id }) => id === made.id)) found.push(made);
    return found.sort(byAge)[0];
  }

  async function survey(trashed) {
    const live = await findFolders([inFolder(TOP, 'root'), ...[...FOLDER_MARKERS.keys()].map(marked),
      ...[APP, EARLIER_APP].map(name => `name = '${name}' and mimeType = '${FOLDER}'`)].join(' or '), trashed);
    const tops = live.filter(file => markedAs(file, TOP) || (markOf(file) == null && file.name === TOP));
    const apps = live.filter(file => markedAs(file, APP) || (markOf(file) == null && [APP, EARLIER_APP].includes(file.name) &&
      tops.some(({ id }) => id === file.parents?.[0])));
    return { live, tops, apps };
  }
  // Journals and Photos inside this app folder, or the one that was moved out.
  function childOf(app, { live, apps }, name) {
    const all = live.filter(file => markedAs(file, name)).sort(byAge);
    return all.find(file => file.parents?.[0] === app.id) ??
      all.find(file => !apps.some(({ id }) => id === file.parents?.[0])) ?? null;
  }
  // The Journals folders with versions of this journal.
  async function holding(journalId, trashed) {
    if (!journalId) return new Set();
    const query = `appProperties has { key='hair-stills' and value='${JOURNAL_MARKER}' } and appProperties has { key='journalId' and value='${journalId}' }`;
    return new Set((await find(query, BASE_FIELDS, badList, trashed)).map(file => file.parents?.[0]));
  }
  // The folder that holds this journal comes first, then the oldest one.
  async function preferred(apps, found, journalId) {
    const sorted = [...apps].sort(byAge);
    if (sorted.length < 2 || !journalId) return sorted[0];
    const holders = await holding(journalId);
    return sorted.find(app => found.live.some(file => markedAs(file, 'Journals') && holders.has(file.id) && file.parents?.[0] === app.id)) ?? sorted[0];
  }

  // The names of earlier versions stay in use until this works. A failure or a
  // lost reply changes nothing, because the next sync looks again.
  async function useCurrentName(app, { apps }, write = start => start()) {
    if (app.name !== EARLIER_APP || !markedAs(app, APP) ||
        apps.some(file => file.name === APP && file.parents?.[0] === app.parents?.[0])) return;
    try {
      await write(() => call(fileURL(app.id, { fields: 'id,name' }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: APP }),
      }));
    } catch (error) {
      if (error.reconnect || signal.aborted) throw error;
    }
  }

  const inOrder = work => globalThis.navigator?.locks ?
    navigator.locks.request('hair-stills-drive-directories', { signal }, work) : work();

  // Find the private folder of the app or make it, without asking anyone.
  // known is the outer folder this device used before. If its folder is in
  // Trash, it goes back to where it was, because it can hold photos that no
  // device has. If Drive refuses that, a new folder takes its place.
  function checkFolder(options = {}) {
    return inOrder(() => locate(options));
  }
  async function locate({ known, journalId, write }) {
    let restored = false, refused = false;
    async function recover(missing, match) {
      if (!known || refused) return false;
      const { live } = await survey(true);
      const holders = await holding(journalId, true);
      // With several folders in Trash, the one with this journal matters.
      const lost = live.find(file => missing && markedAs(file, 'Journals') && holders.has(file.id)) ?? live.filter(match).sort(byAge)[0];
      if (!lost) return false;
      try {
        await putBack(lost.id);
        return restored = true;
      } catch (error) {
        if (error.code !== 'RESTORE_REFUSED') throw error;
        refused = true;
        return false;
      }
    }
    // One step more than there are folders to put back.
    for (let step = 0; step < 4; step++) {
      const found = await survey();
      const usable = found.apps.filter(privateOwned);
      let app = await preferred(usable, found, journalId);
      if (!app) {
        if (found.apps.length && (known || journalId)) throw sharedFolder(found.apps[0]);
        if (await recover(true, file => markedAs(file, APP) && [file.parents?.[0], file.appProperties.publisherId].includes(known))) continue;
        const top = found.tops.filter(privateOwned).sort(byAge)[0] ??
          await makeShared(TOP, 'root', inFolder(TOP, 'root'), write);
        app = await makeShared(APP, top.id, `${marked(APP)} and '${top.id}' in parents`, write);
        place = { app, found: { live: [app], apps: [app], tops: [top] } };
        return { id: top.id, replaced: Boolean(known), restored: false };
      }
      const children = ['Journals', 'Photos'].map(name => childOf(app, found, name));
      const shared = children.find(file => file && !privateOwned(file));
      if (shared) throw sharedFolder(shared);
      if (children.includes(null) && await recover(!children[0], file => file.parents?.[0] === app.id &&
          ['Journals', 'Photos'].some((name, i) => !children[i] && markedAs(file, name)))) continue;
      await useCurrentName(app, found, write);
      place = { app, found };
      // Versions from before 0.13 can be in a folder of their own.
      return { id: app.parents[0], replaced: Boolean(known) && !children[0] && !(await holding(journalId)).size, restored };
    }
    throw badList();
  }

  // Where new files of one kind go. verify runs right before each file is sent:
  // sharing or deleting any of these folders stops the upload.
  async function destination(name, { journalId, write, problem = privateRequired }) {
    if (!place) await checkFolder({ journalId, write });
    const { app, found } = place;
    let folder = childOf(app, found, name);
    if (!folder) {
      folder = await inOrder(() => makeChild(app, name, write, problem));
      found.live.push(folder);
    }
    const chain = [...found.tops.filter(({ id }) => id === app.parents[0]), app, folder];
    async function verify(dated) {
      const ids = [...chain, ...(dated ? [dated] : [])].map(({ id }) => id);
      const query = [inFolder(TOP, 'root'), ...[TOP, APP, name].map(marked), ...(dated ? [inFolder(dated.name, folder.id)] : [])].join(' or ');
      const now = new Map((await findFolders(query)).map(file => [file.id, file]));
      for (const id of ids) {
        const file = now.get(id) ?? await readFolder(id);
        if (!privateOwned(file) || file.mimeType !== FOLDER) throw problem();
      }
    }
    return { id: folder.id, verify };
  }
  async function makeChild(app, name, write, problem) {
    const query = `${marked(name)} and '${app.id}' in parents`;
    // Another tab or device can have made it since the last look.
    const [ready] = (await findFolders(query)).sort(byAge);
    if (ready) {
      if (!privateOwned(ready)) throw problem();
      return ready;
    }
    if (!privateOwned(await readFolder(app.id))) throw problem();
    return makeShared(name, app.id, query, write);
  }
  const readFolder = id => call(fileURL(id, { fields: FOLDER_FIELDS }), {},
    response => response.status === 404 ? null : response.json(), [404]);

  // Two devices can start their first journal at the same moment. Drive keeps
  // the marks of both in one folder, so the later one sees the mark of the
  // earlier one, takes its own back and waits for that journal. Returns the
  // marks of others. ignored are marks that no journal followed. A mark from
  // before a journal was deleted here started that journal, not a new one.
  async function claimSetup(id, ignored = []) {
    const { app } = place, own = SETUP + id;
    const marks = file => Object.entries(file?.appProperties ?? {}).filter(([key]) => key.startsWith(SETUP) && key !== own);
    const erased = Math.max(0, ...(await journals.listErased()).map(({ at }) => at));
    const recent = ([, time]) => Math.abs(Date.now() - Number(time)) < SETUP_TIME && Number(time) > erased;
    const change = appProperties => call(fileURL(app.id, { fields: FOLDER_FIELDS }), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties }),
    });
    const old = marks(await readFolder(app.id)).filter(mark => ignored.includes(mark[0]) || !recent(mark)).map(([key]) => [key, null]);
    const others = marks(await change({ ...Object.fromEntries(old), [own]: String(Date.now()) })).filter(recent).map(([key]) => key);
    if (others.length) await change({ [own]: null });
    return others;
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

  async function photoFolderId(accountId) {
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) return null;
    const mine = file => privateOwned(file) && file.mimeType === FOLDER && file.owners?.length === 1 && file.owners[0]?.permissionId === accountId;
    const found = await survey();
    const app = found.apps.filter(mine).sort(byAge)[0];
    if (!app && found.apps.length) return null;
    const folder = app && childOf(app, found, 'Photos');
    if (folder) return mine(folder) ? folder.id : null;
    // Before 0.13 all photos went to one folder at the top of My Drive.
    const old = (await findFolders(inFolder(APP, 'root'))).filter(file => markOf(file) === FOLDER_MARKER);
    if (old.length !== 1 || !mine(old[0]) || old[0].name !== APP || !fileId(old[0].parents?.[0])) return null;
    const now = await readFolder(old[0].id);
    return mine(now) && now.id === old[0].id && now.name === APP && markOf(now) === FOLDER_MARKER &&
      belongsTo(now, old[0].parents[0]) ? now.id : null;
  }

  const photoFile = id => call(fileURL(id, { fields: PHOTO_FIELDS }), {},
    response => response.status === 404 ? null : response.json(), [404]);

  async function photoExists({ fileId: id }) {
    const file = await photoFile(id);
    return Boolean(file) && file.trashed !== true;
  }

  // What Drive says about one photo, for a device that has not fetched it yet.
  // fromTrash also accepts a photo in Trash, where it can still be read.
  async function photoRow({ fileId: id, sha256, sourceId, fromTrash }) {
    const file = readable(await photoFile(id), fromTrash);
    const row = file ? verifiedPhoto(file) : null;
    if (row?.sha256 !== sha256 || row.photoId !== sourceId) {
      throw new CloudError('MISSING_PHOTO', 'The full photo is no longer in Google Drive.');
    }
    return fromTrash ? { ...row, fromTrash } : row;
  }
  const readable = (file, fromTrash) => file?.trashed !== true ? file : fromTrash ? { ...file, trashed: false } : null;

  async function verifyFile(item) {
    if (!validPhoto(item) || !fileId(item.fileId) || !validSize(item.size) || !validHash(item.sha256)) {
      throw invalidResponse();
    }
    const selected = { ...item };
    const file = readable(await photoFile(selected.fileId), selected.fromTrash);
    if (!file) {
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

  // Every JPEG this app saved in the account, from all journals. The journal
  // itself is not named in a JPEG, so the caller has to know its photo ID.
  // ids are files that the list may not show yet.
  async function photoFiles(ids = []) {
    const mine = file => ownFile(file) && file.trashed !== true && file.mimeType === JPEG &&
      markOf(file) === PHOTO_MARKER && uuid(file.appProperties.photoId);
    const files = new Map((await find(PHOTO_QUERY, PHOTO_FIELDS)).filter(mine).map(file => [file.id, file]));
    for (const id of ids) {
      const file = !files.has(id) && await photoFile(id);
      if (file && mine(file)) files.set(id, file);
    }
    return [...files.values()].map(({ id, appProperties: { photoId, sessionId } }) => ({ id, photoId, sessionId }));
  }

  // Google keeps a file in Trash for up to 30 days, so this can be undone.
  // Returns false if Google refuses it for this one file.
  async function trashFile(file, verify) {
    await verify();
    try {
      const result = await call(fileURL(file.id, { fields: 'id,trashed' }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
      }, response => response.status === 404 ? null : response.json(), [404]);
      if (result && (result.id !== file.id || result.trashed !== true)) throw invalidResponse();
      return true;
    } catch (error) {
      if (error.status === 403 && !error.limited) return false;
      throw error;
    }
  }

  async function upload(items, verify, progress = noProgress, confirmed = noProgress, reservePhoto, journalId) {
    signal.throwIfAborted();
    if (uploading) throw new CloudError('BUSY', 'A photo sync upload is already in progress.');
    if (!Array.isArray(items) || typeof verify !== 'function' || typeof progress !== 'function' || typeof confirmed !== 'function') {
      throw new CloudError('INVALID_PHOTO', 'Review and confirm the photos before syncing.');
    }

    const selected = [];
    const ids = new Set();
    for (const item of items) {
      if (!validPhoto(item) || !(item.blob instanceof Blob) || item.blob.type !== JPEG || !validSize(item.blob.size)) {
        throw new CloudError('INVALID_PHOTO', 'Choose saved photos up to 4 MiB with a readable image size.');
      }
      const key = item.photoId.toLowerCase();
      if (ids.has(key)) throw conflict();
      ids.add(key);
      const properties = Object.fromEntries(PHOTO_KEYS.map(key => [key, String(item[key])]));
      selected.push({ properties, key, blob: item.blob });
    }
    if (!selected.length) return [];

    uploading = true;
    try {
      const existing = await catalog();
      const saved = [];
      const dispatch = async (start, item) => {
        if (verify.dispatch) return verify.dispatch(start);
        await verify(item);
        return start();
      };
      const dates = new Map();

      // The list in Drive can lag behind the uploads of this run.
      const named = new Map(selected.map(({ properties }) => [properties.date, new Set()]));
      for (const { key, blob, properties } of selected) {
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
          const photosFolder = await destination('Photos', { journalId, write: start => dispatch(start) });
          const { date } = properties;
          if (!dates.has(date)) {
            const [dated] = (await findFolders(inFolder(date, photosFolder.id))).filter(file => markOf(file) === FOLDER_MARKER).sort(byAge);
            dates.set(date, dated ?? await makeFolder(date, photosFolder.id, start => dispatch(start)));
          }
          const { id: parent } = dates.get(date);
          const verifyPath = () => photosFolder.verify(dates.get(date));
          const files = await find(`'${parent}' in parents`, PHOTO_FIELDS);
          const file = files.find(({ appProperties: props }) =>
            props?.['hair-stills'] === PHOTO_MARKER && props.photoId?.toLowerCase() === key);

          if (file) {
            completed = verifiedPhoto(file);
          } else {
            const appProperties = { 'hair-stills': PHOTO_MARKER, ...properties };
            const taken = named.get(properties.date);
            for (const item of files) taken.add(String(item.name).toLowerCase());
            const name = photoName(properties, taken);
            taken.add(name.toLowerCase());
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
            let result = id === freshId ? null : await lookup();
            if (result?.trashed === true) result = null;
            else result ??= await send();
            if (!result) {
              await reserve(id);
              result = await send();
            }
            completed = verifiedPhoto(result);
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

  const journals = journalCloud({ call, find, fileURL, signal, destination, readFolder });
  return { list, upload, download, verifyFile, photoExists, photoRow, photoFiles, trashFile, photoFolderId, checkFolder, claimSetup, putBack, ...journals };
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

function journalCloud({ call, find, fileURL, signal, destination, readFolder }) {
  const folderError = () => new CloudError('JOURNAL_FOLDER',
    'Check My Drive/OpenDoers/Hair Stills/Journals. Keep each folder private and owned by you.');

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

  async function publishJournal(record, blob, verify, progress = noProgress) {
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
    Object.assign(appProperties, replacementFields(record));
    for (const [index, parent] of record.parents.entries()) appProperties['parent' + (index + 1)] = parent;
    Object.assign(appProperties, tookFields(record.took));
    Object.assign(appProperties, olderFields(record.older, Object.keys(appProperties).length));
    const folder = await destination('Journals', { journalId: record.journalId, write: start => dispatch(verify, start, false), problem: folderError });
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
  async function trashVersion(record, verify) {
    const file = await call(fileURL(record.id, { fields: JOURNAL_FIELDS }));
    const folder = fileId(file?.parents?.[0]) && await readFolder(file.parents[0]);
    if (!folder || !privateOwned(folder) || folder.appProperties?.['hair-stills'] !== FOLDER_MARKERS.get('Journals')) throw folderError();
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
    // The note about a whole journal says more. listErased reads that one.
    return files.filter(file => file.ownedByMe === true && file.appProperties?.journalId === journalId &&
      !file.appProperties.whole && fileId(file.appProperties.version)).map(file => file.appProperties.version);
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

  // The same kind of note says that a whole journal was deleted on purpose.
  // Every device reads it before it writes anything. App versions up to 0.21
  // know only the first kind. They read it as an emptied journal and do not put
  // their check-ins back, because version names a file they have never seen.
  // A note in Trash counts too, so nobody has to keep it in sight.
  async function listErased(journalId) {
    if (journalId !== undefined && !JOURNAL_ID.test(journalId)) throw journalError();
    const query = journalId === undefined ? "appProperties has { key='hair-stills' and value='" + DELETION_MARKER +
      "' } and appProperties has { key='whole' and value='yes' }" : noteQuery(journalId);
    return (await find(query, BASE_FIELDS + ',createdTime', journalError, null)).filter(file => ownFile(file) &&
      file.appProperties?.['hair-stills'] === DELETION_MARKER && file.appProperties.whole === 'yes' &&
      JOURNAL_ID.test(file.appProperties.journalId) && (journalId === undefined || file.appProperties.journalId === journalId))
      .map(file => ({ id: file.id, journalId: file.appProperties.journalId, at: Date.parse(file.createdTime) || null, trashed: file.trashed === true }))
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  }
  async function noteErased(journalId, verify) {
    // Google removes a note in Trash after a while. Make sure that one stays.
    if ((await listErased(journalId)).some(({ trashed }) => !trashed)) return;
    const id = await reserveFileId(call);
    const text = 'A Hair Stills journal was deleted here on purpose.\n' +
      'This note tells your other devices, so that they do not save it here again.\n' +
      'It holds no photos or notes. Delete it when no other device has the journal any more.\n';
    await verify();
    const file = await call(UPLOAD + '?' + new URLSearchParams({ uploadType: 'multipart', fields: BASE_FIELDS }),
      multipart({ id, name: 'Hair Stills journal deleted.txt', parents: ['root'], mimeType: 'text/plain',
        appProperties: { 'hair-stills': DELETION_MARKER, journalId, version: id, whole: 'yes' } }, new Blob([text], { type: 'text/plain' })));
    if (file?.id !== id || file.appProperties?.whole !== 'yes') throw journalError();
  }
  // Someone who kept a copy saves the journal in Drive again.
  async function forgetErased(journalId) {
    for (const { id } of await listErased(journalId)) {
      const result = await call(fileURL(id, { fields: 'id,appProperties' }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true, appProperties: { 'hair-stills': 'journal-returned-v1', whole: null } }),
      });
      if (result?.id !== id || result.appProperties?.whole) throw journalError();
    }
  }

  // Whether Google still shows this app a file or folder, in Trash or not.
  async function fileSeen(id) {
    return fileId(id) && await call(fileURL(id, { fields: 'id' }), {}, response => response.status !== 404, [404]);
  }

  // Everything of one journal that the app can tell by its mark: its versions,
  // damaged ones included, and the plain notes about earlier deletions.
  async function journalFiles(journalId) {
    if (!JOURNAL_ID.test(journalId)) throw journalError();
    const query = [markerQuery, "appProperties has { key='journalId' and value='" + journalId + "' }"].join(' and ');
    const mine = file => ownFile(file) && file.appProperties?.journalId === journalId;
    const versions = (await find(query, JOURNAL_FIELDS, journalError)).filter(file => mine(file) &&
      file.mimeType === JOURNAL && file.appProperties['hair-stills'] === JOURNAL_MARKER);
    const notes = (await find(noteQuery(journalId), BASE_FIELDS, journalError)).filter(file => mine(file) &&
      file.appProperties['hair-stills'] === DELETION_MARKER && !file.appProperties.whole);
    return { versions, notes };
  }
  // The record of one version, or null if its details are damaged.
  function versionRecord(file) {
    try { return descriptor(file); }
    catch (error) {
      if (error.code !== 'JOURNAL_REMOTE') throw error;
      return null;
    }
  }
  // Without this, a new device would report a newer copy as missing.
  async function forgetLatest(journalId, verify) {
    const key = LATEST + journalId;
    const folders = "appProperties has { key='hair-stills' and value='" + FOLDER_MARKERS.get('Journals') + "' }";
    for (const folder of await find(folders, BASE_FIELDS, journalError)) {
      if (!ownFile(folder) || folder.appProperties?.[key] === undefined) continue;
      await verify();
      await call(fileURL(folder.id, { fields: 'id' }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties: { [key]: null } }),
      });
    }
  }

  return { fileSeen, listErased, noteErased, forgetErased, journalFiles, versionRecord, forgetLatest, listDeletions, noteDeletion, lostJournals, noteLatest, listJournals, discoverJournals, journalFile, downloadJournal, reserveJournalId, publishJournal, trashVersion };
}
