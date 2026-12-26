import { GOOGLE_CLIENT_ID } from './config.mjs';
import { ensurePhotos, gettingText, leftText, photoBytes, showPhoto } from './photo-loader.mjs';
import { angleNames, VIEWS } from './shared.mjs';
import { button, element as node } from './ui.mjs';

const MiB = 1024 * 1024;
const ZIP_LIMIT = 128_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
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
    const folders = ['Hair Stills', date.slice(0, 4), date.slice(0, 7), date,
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
        throw new ExportError('A selected photo could not be read.');
      }
      const parts = [...folders, angle + '-' + idFragment(photo.id) + '.jpg'];
      const path = parts.join('/');
      if (paths.has(path)) throw new ExportError('Two selected photos have the same export name.');
      paths.add(path);
      entries.push({ date, viewId, blob: photo.blob, photo, parts, path });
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

function details(title) {
  const element = node('details');
  element.append(node('summary', title));
  return element;
}

function exclusive(name, signal, work) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('hair-stills-photo-export-' + name, { signal }, work) : work();
}

const countPhotos = count => count + (count === 1 ? ' photo' : ' photos');

export function mountDrive(root, ctx, { client = GOOGLE_CLIENT_ID } = {}) {
  const lifetime = new AbortController();
  const journal = ctx.get();
  const sessions = journal.sessions.filter(session => Object.keys(session.photos).length);
  const dates = [...new Set(sessions.map(session => session.date).filter(validDate))].sort().reverse();
  const selected = new Set(dates.slice(0, 1));
  const viewLabels = angleNames(journal);
  const demo = Boolean(ctx.demo);
  const canPickFolder = !demo && typeof globalThis.showDirectoryPicker === 'function';
  let entries = [];
  let previewURLs = [];
  let zipURL = '';
  let operation = null;
  let reviewDrive;

  const page = node('div', '', 'drive-export stack');
  root.append(page);
  page.append(node('h1', 'Export photos'));

  function cleanup() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    ctx.signal?.removeEventListener('abort', cleanup);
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
  const privacy = node('p', 'Exported photos are unencrypted. Anyone with access to the destination can view them. ZIP and folder exports use the size this device keeps, which can be smaller than the photos in Google Drive. Removing them from your journal does not remove exported copies.', 'hint');
  const localActions = node('div', '', 'row drive-actions');
  const verify = demo ? noop : () => ctx.assertCurrent();
  const zipDownload = button('Download ZIP', () => run('Checking photos…', async signal => {
    await verify();
    signal.throwIfAborted();
    if (!zipURL) return;
    const link = node('a');
    link.href = zipURL;
    link.download = selected.size === 1 ? 'Hair-Stills-' + [...selected][0] + '.zip' : 'Hair-Stills-photos.zip';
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
        const section = node('section', '', 'drive-date-preview');
        if (selected.size > 1) section.append(node('h2', date));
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
          showPhoto(image, photo.photo, lifetime.signal);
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
    updateControls();
    showStatus(message);
    try {
      await work(signal);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      showStatus(failure?.(error, signal.aborted) ??
        (signal.aborted || error?.name === 'AbortError' ? 'Export canceled.' :
          error instanceof ExportError ? error.message : 'Could not finish the export. Try again.'));
    } finally {
      operation = null;
      if (!lifetime.signal.aborted) updateControls();
    }
  }

  // Never export the stand-in of a photo that is only in Google Drive.
  async function collect(signal) {
    const left = await ensurePhotos(entries.map(entry => entry.photo), signal, (done, total) => showStatus(gettingText(done, total)));
    if (left) throw new ExportError(leftText(left) + ' Nothing was exported.');
    for (const entry of entries) entry.blob = await photoBytes(entry.photo, signal);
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
    const summary = () => countPhotos(written) + ' copied' +
      (skipped ? ' · ' + skipped + ' already there' : '') + '.';
    const reason = (error, stopped) => {
      if (stopped || error?.name === 'AbortError') {
        return (written || skipped ? summary() + ' ' : '') +
          'Export canceled.';
      }
      return (written || skipped ? summary() + ' ' : '') +
        (error instanceof ExportError ? error.message :
          'Could not copy all photos. Check folder access or choose another folder.');
    };
    return run('Choose a folder…', async signal => {
      if (!canPickFolder) return;
      const folder = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
      signal.throwIfAborted();
      await exclusive(kind, signal, async () => {
        await verify();
        await collect(signal);
        return exportToDirectory(folder, entries, signal, report, verify);
      });
      signal.throwIfAborted();
      showStatus(summary() + ' If you chose a synced folder, check Google Drive for desktop for sync status.');
    }, reason);
  }

  const chooseFolder = button('Copy to a folder…', () => writePhotos('folder'), 'primary');
  const zipPrepare = button('Prepare ZIP', () => run('Preparing ZIP…', async signal => {
    clearZip();
    await verify();
    await collect(signal);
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
    ? 'Choose a private folder. Hair Stills organizes the photos by date inside it.'
    : 'Unzip the download to browse photos by date. On a phone, open the extracted photos in Files.';
  const destinationTitle = node('h2', 'Save photos');
  destinations.append(destinationTitle, privacy, node('p', localHelp, 'hint'), localActions);
  if (canPickFolder) {
    const zipHelp = details('Using a ZIP');
    zipHelp.append(node('p', 'Unzip the download to browse photos by date. ZIPs are limited to 128 MB of photos per download.', 'hint'));
    destinations.append(zipHelp);
  }

  if (demo) destinations.append(node('p', 'The demo offers ZIP downloads only.', 'hint'));
  else if (client) {
    reviewDrive = button('Choose photos for Google Drive', () => run('Checking photos…', async signal => {
      await verify();
      signal.throwIfAborted();
      const photoIds = sessions.filter(session => selected.has(session.date))
        .flatMap(session => Object.values(session.photos).map(photo => photo.id));
      ctx.go('sync', { dates: [...selected], photoIds });
    }));
    destinations.append(node('p', 'Review the account and selected photos before uploading. This is separate from encrypted journal sync.', 'hint'), reviewDrive);
  }
  destinations.append(node('div', '', 'row drive-feedback'));
  destinations.lastElementChild.append(status, stop);
  page.append(picker, preview, destinations);

  function updateControls() {
    const busy = Boolean(operation);
    const ready = entries.length > 0 && !busy;
    for (const input of dateInputs) input.disabled = busy;
    if (reviewDrive) reviewDrive.disabled = !ready;
    chooseFolder.disabled = !ready;
    zipPrepare.disabled = !ready;
    zipDownload.disabled = !ready;
    stop.hidden = !busy;
  }

  renderPreview();
  return cleanup;
}
