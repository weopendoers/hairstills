import { GOOGLE_CLIENT_ID } from './config.mjs';
import { labels, VIEWS } from './shared.mjs';

const MiB = 1024 * 1024;
const ZIP_LIMIT = 128_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLIENT_ID = /^[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_URL = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const MARKER = 'photo-export-v1';
const DRIVE_ID = /^[a-zA-Z0-9_-]+$/;
const FILE_FIELDS = 'id,mimeType,ownedByMe,shared,sha256Checksum';
const encoder = new TextEncoder();
const noop = () => {};

class ExportError extends Error {}

function validDate(date) {
  if (typeof date !== 'string' || !DATE.test(date)) return false;
  const utc = new Date(date + 'T00:00:00Z');
  return Number.isFinite(+utc) && utc.toISOString().slice(0, 10) === date;
}

function idFragment(id) {
  if (typeof id !== 'string' || !UUID.test(id)) {
    throw new ExportError('A selected photo or check-in has an invalid ID.');
  }
  // UUID v7 and v4 both have random bytes at the end, even for check-ins created together.
  return id.replaceAll('-', '').toLowerCase().slice(-16);
}

export function planPhotoExport(sessions, dates) {
  const checkIns = new Map();
  const paths = new Set();
  const entries = [];
  for (const session of sessions) {
    if (!dates.has(session.date)) continue;
    if (!validDate(session.date)) throw new ExportError('A selected check-in has an invalid date.');
    const date = session.date;
    const folders = ['Hairmoir', date.slice(0, 4), date.slice(0, 7), date,
      'session-' + idFragment(session.id)];
    const folder = folders.join('/');
    if (checkIns.has(folder) && checkIns.get(folder) !== session.id) {
      throw new ExportError('Two selected check-ins have the same export folder name.');
    }
    checkIns.set(folder, session.id);
    for (const [viewId, photo] of Object.entries(session.photos)) {
      let angle = viewId;
      if (viewId.startsWith('custom-')) {
        angle = 'custom-' + idFragment(viewId.slice(7));
      } else if (!Object.hasOwn(VIEWS, viewId)) {
        throw new ExportError('A selected photo has an invalid angle.');
      }
      if (!(photo?.blob instanceof Blob) || photo.blob.type !== 'image/jpeg' ||
          photo.blob.size === 0 || photo.blob.size > 4 * MiB) {
        throw new ExportError('A selected photo is not a saved JPEG.');
      }
      const parts = [...folders, angle + '-' + idFragment(photo.id) + '.jpg'];
      const path = parts.join('/');
      if (paths.has(path)) throw new ExportError('Two selected photos have the same export name.');
      paths.add(path);
      entries.push({ date, viewId, blob: photo.blob, parts, path });
    }
  }
  return entries;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  if (year < 1980) return 33;
  if (year > 2107) return (127 << 9) | (12 << 5) | 31;
  return ((year - 1980) << 9) | (month << 5) | day;
}

function zipHeader(length, signature) {
  const header = new DataView(new ArrayBuffer(length));
  header.setUint32(0, signature, true);
  return header;
}

export async function createPhotoZip(entries, signal) {
  if (!entries.length) throw new ExportError('Choose at least one date with photos.');
  if (entries.length > 65535 || entries.reduce((size, entry) => size + entry.blob.size, 0) > ZIP_LIMIT) {
    throw new ExportError('This selection is too large for one ZIP (128 MB). Choose fewer dates.');
  }
  const files = [];
  const directory = [];
  let fileOffset = 0;
  let directorySize = 0;
  for (const { path, date, blob } of entries) {
    signal.throwIfAborted();
    const name = encoder.encode(path);
    const checksum = crc32(new Uint8Array(await blob.arrayBuffer()));
    const modified = dosDate(date);

    // Standard ZIP records with method 0 (stored). Only one JPEG is read into memory at a time.
    const local = zipHeader(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, modified, true);
    local.setUint32(14, checksum, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, name.length, true);
    files.push(local.buffer, name, blob);

    const central = zipHeader(46, 0x02014b50);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(14, modified, true);
    central.setUint32(16, checksum, true);
    central.setUint32(20, blob.size, true);
    central.setUint32(24, blob.size, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, fileOffset, true);
    directory.push(central.buffer, name);
    directorySize += central.byteLength + name.length;
    fileOffset += local.byteLength + name.length + blob.size;
  }
  signal.throwIfAborted();
  const end = zipHeader(22, 0x06054b50);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, fileOffset, true);
  return new Blob([...files, ...directory, end.buffer], { type: 'application/zip' });
}

async function digest(blob) {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function existingFile(directory, name) {
  try {
    return await directory.getFileHandle(name);
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    return null;
  }
}

function conflict() {
  return new ExportError('An export name is already in use by a different file. Keep that copy and choose another folder or download a ZIP.');
}

export async function exportToDirectory(root, entries, signal, progress = noop, verify = noop) {
  const folders = new Map([['', root]]);
  for (const { parts, blob } of entries) {
    let directory = root;
    let key = '';
    for (const name of parts.slice(0, -1)) {
      signal.throwIfAborted();
      key += '/' + name;
      if (!folders.has(key)) folders.set(key, await directory.getDirectoryHandle(name, { create: true }));
      directory = folders.get(key);
    }
    signal.throwIfAborted();
    const name = parts.at(-1);
    const existing = await existingFile(directory, name);
    if (existing) {
      const file = await existing.getFile();
      if (file.size !== blob.size || await digest(file) !== await digest(blob)) throw conflict();
      progress('skipped');
      continue;
    }

    signal.throwIfAborted();
    const handle = await directory.getFileHandle(name, { create: true });
    signal.throwIfAborted();
    const writer = await handle.createWritable({ mode: 'exclusive' });
    try {
      if ((await handle.getFile()).size > 0) throw conflict();
      signal.throwIfAborted();
      await verify();
      signal.throwIfAborted();
      await writer.write(blob);
      signal.throwIfAborted();
      await writer.close();
    } catch (error) {
      await writer.abort().catch(noop);
      throw error;
    }
    progress('written');
  }
}

function driveItem(file, mimeType) {
  if (!file || typeof file.id !== 'string' || !DRIVE_ID.test(file.id) || file.mimeType !== mimeType ||
      file.ownedByMe !== true || file.shared !== false) {
    throw new ExportError('Drive export needs a private destination that you own. Check sharing in Google Drive or use a ZIP.');
  }
  return file;
}

async function driveRequest(url, token, signal, options = {}, request = fetch) {
  signal.throwIfAborted();
  try {
    const response = await request(url, {
      ...options,
      headers: { ...options.headers, Authorization: 'Bearer ' + token },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
    });
    if (response.status === 401) {
      const error = new ExportError('Google Drive access expired. Choose your Google account again.');
      error.reconnect = true;
      throw error;
    }
    if (!response.ok) {
      throw new ExportError('Google Drive could not complete the request. Check your connection, access and available storage, then try again.');
    }
    return await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExportError) throw error;
    throw new ExportError('Could not confirm the Google Drive request. Check Drive and try again to skip copies already there.');
  }
}

export async function exportToGoogle(token, entries, signal, progress = noop, request = fetch, verify = noop) {
  const call = (url, options) => driveRequest(url, token, signal, options, request);
  const folders = new Map([['', 'root']]);
  const list = async (name, parent, folder) => {
    // These names and parent IDs contain only validated export characters.
    const q = [
      'trashed = false', `name = '${name}'`, `'${parent}' in parents`,
      ...(folder ? [`mimeType = '${FOLDER}'`, `appProperties has { key='hairmoir' and value='${MARKER}' }`] : []),
    ].join(' and ');
    const query = new URLSearchParams({
      q, fields: 'nextPageToken,files(' + FILE_FIELDS + ')',
      corpora: 'user', spaces: 'drive', pageSize: '100',
    });
    const result = await call(API + '/files?' + query);
    if (!Array.isArray(result?.files)) throw new ExportError('Google Drive returned an invalid file list. Try again.');
    if (result.nextPageToken || result.files.length > 1) {
      throw new ExportError('Google Drive has more than one matching export item. Check the Hairmoir folder or download a ZIP.');
    }
    return result.files[0];
  };
  const createFolder = async (name, parent) => {
    const existing = await list(name, parent, true);
    if (existing) return driveItem(existing, FOLDER).id;
    const metadata = { name, parents: [parent], mimeType: FOLDER, appProperties: { hairmoir: MARKER } };
    const folder = await call(API + '/files?fields=' + FILE_FIELDS, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata),
    });
    return driveItem(folder, FOLDER).id;
  };

  for (const { parts, blob } of entries) {
    let parent = 'root';
    let key = '';
    for (const name of parts.slice(0, -1)) {
      key += '/' + name;
      if (!folders.has(key)) folders.set(key, await createFolder(name, parent));
      parent = folders.get(key);
    }
    const name = parts.at(-1);
    const existing = await list(name, parent, false);
    if (existing) {
      if (driveItem(existing, 'image/jpeg').sha256Checksum !== await digest(blob)) {
        throw new ExportError('A different Drive file already uses this export name. Check the Hairmoir folder or download a ZIP.');
      }
      progress('skipped');
      continue;
    }
    const metadata = { name, parents: [parent], mimeType: 'image/jpeg' };
    const boundary = 'hairmoir-' + crypto.randomUUID();
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
      blob,
      `\r\n--${boundary}--\r\n`,
    ]);
    await verify();
    signal.throwIfAborted();
    const file = await call(UPLOAD + '?uploadType=multipart&fields=' + FILE_FIELDS, {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
    });
    driveItem(file, 'image/jpeg');
    progress('written');
  }
  return folders.get('/Hairmoir');
}

function oauth() {
  const api = globalThis.google?.accounts?.oauth2;
  return typeof api?.initTokenClient === 'function' ? api : null;
}

function loadGoogle(signal) {
  signal.throwIfAborted();
  if (oauth()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    const finish = error => {
      deadline.removeEventListener('abort', failed);
      script.onload = null;
      script.onerror = null;
      script.remove();
      if (error) reject(error);
      else resolve();
    };
    const failed = () => finish(new ExportError('Google sign-in could not load. Check your connection or use a ZIP.'));
    deadline.addEventListener('abort', failed, { once: true });
    script.src = GIS_URL;
    script.referrerPolicy = 'no-referrer';
    script.onload = () => oauth() ? finish() : failed();
    script.onerror = failed;
    document.head.append(script);
  });
}

function requestGoogleToken(clientId, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const api = oauth();
    if (!api) {
      reject(new ExportError('Enable Google sign-in before choosing your account.'));
      return;
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
    const finish = (error, connection) => {
      if (settled) return;
      settled = true;
      deadline.removeEventListener('abort', canceled);
      if (error) reject(error);
      else resolve(connection);
    };
    const canceled = () => finish(new ExportError('Google sign-in ended before access was granted.'));
    let settled = false;
    deadline.addEventListener('abort', canceled, { once: true });
    try {
      api.initTokenClient({
        client_id: clientId, scope: SCOPE, include_granted_scopes: false,
        callback(response) {
          const seconds = Number(response?.expires_in);
          if (!response?.access_token || !Number.isFinite(seconds) || seconds <= 0 ||
              !api.hasGrantedAllScopes(response, SCOPE)) {
            finish(new ExportError('Google Drive access was not granted.'));
            return;
          }
          finish(null, { token: response.access_token, expires: Date.now() + seconds * 1000 });
        },
        error_callback() {
          finish(new ExportError('Google sign-in closed or was blocked. Allow pop-ups and try again.'));
        },
      }).requestAccessToken({ prompt: 'select_account' });
    } catch {
      finish(new ExportError('Google sign-in could not open. Check the setup or use a ZIP.'));
    }
  });
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, action, className) {
  const element = node('button', text, className);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function details(title) {
  const element = node('details');
  element.append(node('summary', title));
  return element;
}

function exclusive(name, signal, work) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('hairmoir-photo-export-' + name, { signal }, work) : work();
}

const countPhotos = count => count + (count === 1 ? ' photo' : ' photos');

export function mountDrive(root, ctx) {
  const lifetime = new AbortController();
  const journal = ctx.get();
  const sessions = journal.sessions.filter(session => Object.keys(session.photos).length);
  const dates = [...new Set(sessions.map(session => session.date).filter(validDate))].sort().reverse();
  const initialDate = dates.includes(ctx.options?.date) ? ctx.options.date : dates[0];
  const selected = new Set(initialDate ? [initialDate] : []);
  const viewLabels = labels(journal);
  const demo = Boolean(ctx.demo);
  const canPickFolder = !demo && typeof globalThis.showDirectoryPicker === 'function';
  const configuredClient = CLIENT_ID.test(GOOGLE_CLIENT_ID) ? GOOGLE_CLIENT_ID : '';
  let entries = [];
  let previewURLs = [];
  let zipURL = '';
  let googleReady = false;
  let connection = null;
  let operation = null;

  const page = node('div', '', 'drive-export stack');
  root.append(page);
  page.append(node('h1', 'Export photos'));

  function cleanup() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    ctx.signal?.removeEventListener('abort', cleanup);
    connection = null;
    for (const url of previewURLs) URL.revokeObjectURL(url);
    if (zipURL) URL.revokeObjectURL(zipURL);
    page.remove();
  }
  ctx.signal?.addEventListener('abort', cleanup, { once: true });
  if (ctx.signal?.aborted) {
    cleanup();
    return cleanup;
  }
  if (!dates.length) {
    page.append(node('p', 'Save a check-in with photos to export it.', 'hint'));
    page.append(button('Go to Journal', () => ctx.go('journal')));
    return cleanup;
  }

  const picker = details('');
  picker.className = 'panel drive-dates';
  const dateSummary = picker.firstElementChild;
  const choices = node('div', '', 'drive-date-list');
  const dateInputs = dates.map(date => {
    const label = node('label');
    const input = node('input');
    input.type = 'checkbox';
    input.checked = selected.has(date);
    input.addEventListener('change', () => {
      if (input.checked) selected.add(date);
      else selected.delete(date);
      renderPreview();
    });
    label.append(input, document.createTextNode(date));
    choices.append(label);
    return input;
  });
  picker.append(choices);

  const preview = node('div', '', 'drive-preview stack');
  const destinations = node('section', '', 'drive-destinations panel stack');
  const privacy = node('p', 'Exported JPEGs are unencrypted. Anyone with access to the destination can view them. Export copies only the photos below. Removing them from your journal does not remove exported copies.', 'hint');
  const localActions = node('div', '', 'row drive-actions');
  const verify = demo ? noop : () => ctx.assertCurrent();
  const zipDownload = button('Download ZIP', () => run('Checking photos…', async signal => {
    await verify();
    signal.throwIfAborted();
    if (!zipURL) return;
    const link = node('a');
    link.href = zipURL;
    link.download = selected.size === 1 ? 'Hairmoir-' + [...selected][0] + '.zip' : 'Hairmoir-photos.zip';
    link.click();
    showStatus('Download requested. Check your downloads for the ZIP.');
  }), 'primary');
  zipDownload.hidden = true;
  const status = node('p', '', 'drive-status');
  status.hidden = true;
  status.setAttribute('role', 'status');
  const stop = button('Stop', () => {
    operation?.abort();
    showStatus('Stopping… Copies already saved will remain.');
  }, 'quiet');
  stop.hidden = true;
  const driveLink = node('a', 'Open Hairmoir in Google Drive', 'drive-result-link');
  driveLink.target = '_blank';
  driveLink.rel = 'noopener noreferrer';
  driveLink.hidden = true;

  function showStatus(message) {
    status.hidden = !message;
    status.textContent = message;
  }

  function clearZip() {
    if (zipURL) URL.revokeObjectURL(zipURL);
    zipURL = '';
    zipDownload.hidden = true;
  }

  function renderPreview() {
    for (const url of previewURLs) URL.revokeObjectURL(url);
    previewURLs = [];
    clearZip();
    driveLink.hidden = true;
    preview.replaceChildren();
    entries = [];
    dateSummary.textContent = selected.size === 1
      ? 'Date · ' + [...selected][0]
      : 'Dates · ' + selected.size + ' selected';
    try {
      entries = planPhotoExport(sessions, selected);
      showStatus('');
    } catch (error) {
      showStatus(error instanceof ExportError ? error.message : 'Could not preview these photos.');
    }
    if (!entries.length) {
      preview.append(node('p', 'Choose dates to preview their photos.', 'hint'));
    } else {
      const byDate = new Map();
      for (const entry of entries) {
        if (!byDate.has(entry.date)) byDate.set(entry.date, []);
        byDate.get(entry.date).push(entry);
      }
      for (const [date, photos] of [...byDate].sort(([a], [b]) => b.localeCompare(a))) {
        const section = node('section', '', 'drive-date-preview panel');
        section.append(node('h2', date));
        const grid = node('div', '', 'drive-photo-grid');
        for (const photo of photos) {
          const tile = node('figure');
          const label = viewLabels[photo.viewId] || 'Custom angle';
          const image = node('img');
          image.alt = label + ' on ' + date;
          image.loading = 'lazy';
          image.decoding = 'async';
          const url = URL.createObjectURL(photo.blob);
          previewURLs.push(url);
          image.src = url;
          tile.append(image, node('figcaption', label));
          grid.append(tile);
        }
        section.append(grid);
        preview.append(section);
      }
    }
    updateControls();
  }

  async function run(message, work, failure) {
    if (operation || lifetime.signal.aborted || !entries.length) return;
    operation = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, operation.signal]);
    driveLink.hidden = true;
    updateControls();
    showStatus(message);
    try {
      await work(signal);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (error?.reconnect) connection = null;
      showStatus(failure?.(error, signal.aborted) ??
        (signal.aborted || error?.name === 'AbortError' ? 'Export canceled.' :
          error instanceof ExportError ? error.message : 'Could not finish the export. Try again.'));
    } finally {
      operation = null;
      if (!lifetime.signal.aborted) updateControls();
    }
  }

  function writePhotos(kind) {
    let written = 0;
    let skipped = 0;
    const report = result => {
      if (result === 'written') written += 1;
      else skipped += 1;
      if (!lifetime.signal.aborted && !operation?.signal.aborted) {
        showStatus('Exporting ' + (written + skipped) + ' of ' + countPhotos(entries.length) + '…');
      }
    };
    const summary = () => countPhotos(written) + (kind === 'google' ? ' uploaded' : ' copied') +
      (skipped ? ' · ' + skipped + ' already there' : '') + '.';
    const reason = (error, stopped) => {
      if (stopped || error?.name === 'AbortError') {
        return (written || skipped ? summary() + ' ' : '') +
          (kind === 'google' ? 'Export stopped. Check Drive for copies already sent.' : 'Export canceled.');
      }
      return (written || skipped ? summary() + ' ' : '') +
        (error instanceof ExportError ? error.message :
          'Could not copy all photos. Check folder access or choose another folder.');
    };
    return run(kind === 'google' ? 'Checking your Drive folder…' : 'Choose a folder…', async signal => {
      if (kind === 'google') {
        if (demo || !connection || connection.expires <= Date.now()) {
          connection = null;
          throw new ExportError('Choose your Google account again before uploading.');
        }
        const id = await exclusive(kind, signal, async () => {
          await verify();
          return exportToGoogle(connection.token, entries, signal, report, fetch, verify);
        });
        signal.throwIfAborted();
        driveLink.href = 'https://drive.google.com/drive/folders/' + id;
        driveLink.hidden = false;
        showStatus(summary());
      } else {
        if (!canPickFolder) return;
        const folder = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
        signal.throwIfAborted();
        await exclusive(kind, signal, async () => {
          await verify();
          return exportToDirectory(folder, entries, signal, report, verify);
        });
        signal.throwIfAborted();
        showStatus(summary() + ' If you chose a synced folder, check Google Drive for desktop for sync status.');
      }
    }, reason);
  }

  const chooseFolder = button('Copy to a folder…', () => writePhotos('folder'), 'primary');
  const zipPrepare = button('Prepare ZIP', () => run('Preparing ZIP…', async signal => {
    clearZip();
    await verify();
    const archive = await createPhotoZip(entries, signal);
    await verify();
    signal.throwIfAborted();
    zipURL = URL.createObjectURL(archive);
    zipDownload.hidden = false;
    showStatus('ZIP ready with ' + countPhotos(entries.length) + '.');
  }), canPickFolder ? '' : 'primary');
  if (canPickFolder) localActions.append(chooseFolder);
  localActions.append(zipPrepare, zipDownload);
  const localHelp = canPickFolder
    ? 'To browse by date in Google Drive, choose a synced folder such as My Drive. Hairmoir creates a dated folder inside it.'
    : 'To browse by date in Google Drive, unzip the archive and upload the Hairmoir folder. On a phone, you can also open the extracted photos in Files.';
  const destinationTitle = node('h2', 'Save photos');
  destinations.append(destinationTitle, privacy, node('p', localHelp, 'hint'), localActions);
  if (canPickFolder) {
    const zipHelp = details('Using a ZIP');
    zipHelp.append(node('p', 'Unzip the download and upload the Hairmoir folder to Drive if you want to browse the photos there. ZIPs are limited to 128 MB of photos per download.', 'hint'));
    destinations.append(zipHelp);
  }

  const googleOptions = details('Upload directly to Google Drive');
  googleOptions.className = 'drive-google';
  const clientInput = node('input');
  clientInput.type = 'text';
  clientInput.autocomplete = 'off';
  clientInput.spellcheck = false;
  clientInput.autocapitalize = 'off';
  clientInput.addEventListener('input', () => {
    connection = null;
    updateControls();
  });
  const clientId = () => configuredClient || clientInput.value.trim();
  const googleActions = node('div', '', 'row drive-actions');
  const googleAccount = node('p', '', 'hint drive-account');
  const enableGoogle = button('Enable Google sign-in', () => {
    if (demo || !CLIENT_ID.test(clientId())) return;
    return run('Loading Google sign-in…', async signal => {
      ctx.externalScript();
      await loadGoogle(signal);
      signal.throwIfAborted();
      googleReady = true;
      showStatus('Google sign-in is ready. Choose your account.');
    });
  });
  const signIn = button('Choose Google account', () => {
    if (demo || !googleReady || !CLIENT_ID.test(clientId())) return;
    return run('Waiting for Google sign-in…', async signal => {
      connection = null;
      const granted = await requestGoogleToken(clientId(), signal);
      const url = API + '/about?' + new URLSearchParams({ fields: 'user(emailAddress)' });
      const profile = await driveRequest(url, granted.token, signal);
      const email = profile?.user?.emailAddress;
      if (typeof email !== 'string' || !email) {
        throw new ExportError('Could not confirm which Google account is connected. Try again or use a ZIP.');
      }
      signal.throwIfAborted();
      connection = { ...granted, email };
      showStatus('Review your photos and account before uploading.');
    });
  });
  const upload = button('Upload photos', () => writePhotos('google'), 'primary');
  const disconnect = button('Disconnect', () => {
    connection = null;
    driveLink.hidden = true;
    showStatus('Disconnected from Google Drive on this page.');
    updateControls();
  }, 'quiet');

  if (demo) {
    destinations.append(node('p', 'The demo offers ZIP downloads only.', 'hint'));
  } else {
    googleOptions.append(node('p', 'Google sign-in loads code from Google. After you enable it, leaving this screen locks and reloads the journal to close that code. Hairmoir requests access to files it creates or you open with it. Uploading is a separate step. Google receives the selected JPEGs and their dated folder names. This is a one-time export, with no automatic sync.', 'hint'));
    if (!configuredClient) {
      const advanced = details('Advanced setup');
      const clientLabel = node('label', 'Google OAuth web client ID');
      clientLabel.append(clientInput);
      advanced.append(node('p', 'Direct upload is optional on this site. To enable it, use your own web client ID with the Drive API enabled and this site registered as an authorized JavaScript origin.', 'hint'), clientLabel);
      googleOptions.append(advanced);
    }
    googleActions.append(enableGoogle, signIn, upload, disconnect);
    googleOptions.append(googleAccount, googleActions);
    destinations.append(googleOptions);
  }
  destinations.append(node('div', '', 'row drive-feedback'));
  destinations.lastElementChild.append(status, stop, driveLink);
  page.append(picker, preview, destinations);

  function updateControls() {
    const busy = Boolean(operation);
    const ready = entries.length > 0 && !busy;
    for (const input of dateInputs) input.disabled = busy;
    chooseFolder.disabled = !ready;
    zipPrepare.disabled = !ready;
    zipDownload.disabled = !ready;
    stop.hidden = !busy;
    clientInput.disabled = busy;
    enableGoogle.hidden = googleReady;
    enableGoogle.disabled = !ready || !CLIENT_ID.test(clientId());
    signIn.hidden = !googleReady;
    signIn.disabled = !ready || !CLIENT_ID.test(clientId());
    signIn.textContent = connection ? 'Switch Google account' : 'Choose Google account';
    upload.hidden = !connection;
    upload.disabled = !ready;
    upload.textContent = 'Upload ' + countPhotos(entries.length);
    disconnect.hidden = !connection;
    disconnect.disabled = busy;
    googleAccount.hidden = !connection;
    googleAccount.textContent = connection ? 'Destination · ' + connection.email + ' · My Drive / Hairmoir' : '';
  }

  renderPreview();
  return cleanup;
}
