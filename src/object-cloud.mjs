import { replacementFields, replacements, CloudError, createCloud, sha256 } from './cloud.mjs';
import { journalGraph } from './journal-sync-engine.mjs';
import { BINARY, checkBackup, invalid, localObjects, readParts, sameRecord, splitBackup, validateRecord } from './object-format.mjs';
import { MANIFEST, OBJECT, marker, objectDrive, usableFile } from './object-drive.mjs';

const manifestFilter = id => id === undefined ? '' : " and appProperties has { key='journalId' and value='" + id + "' }";
const journalIdOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(id);

function markIncomplete(incomplete, file, error) {
  if (!incomplete || !['JOURNAL_REMOTE', 'JOURNAL_FOLDER'].includes(error.code)) throw error;
  const id = file.appProperties?.journalId;
  incomplete.add(journalIdOK(id) ? id : null);
}

function describe(file, folder) {
  if (!usableFile(file, MANIFEST, folder)) throw invalid();
  const { journalId, revision, parent1, parent2, length, backup } = file.appProperties;
  const parents = [parent1, parent2].filter(id => id !== undefined);
  const record = { objectVersion: 1, id: file.id, journalId, revision, parents, sha256: backup,
    ...replacements(file.appProperties, file.id, parents), size: Number(length), created: Date.parse(file.createdTime) };
  validateRecord(record);
  if (String(record.size) !== length || !Number.isFinite(record.created) ||
      (parent2 !== undefined && parent1 === undefined)) throw invalid();
  return record;
}

function requireParts(parts, files) {
  for (const [hash, size] of parts) {
    if (files.get(hash)?.size !== String(size)) throw invalid();
  }
}

// Pass an unlocked vault only for explicitly enabled writers. Discovery and
// restore also work before unlock. Legacy snapshots keep their original IDs.
export function createObjectCloud(token, signal, { vault, request = fetch } = {}) {
  const legacy = createCloud(token, signal, request);
  const drive = objectDrive(token, signal, request);

  async function catalog(folder) {
    const files = new Map();
    for (const file of await drive.find(OBJECT, " and '" + folder.id + "' in parents")) {
      // The folder spans multiple journals. Exclude unusable candidates.
      // Each caller requires every digest in its own manifest below.
      if (!usableFile(file, OBJECT, folder)) continue;
      // Concurrent clients may have created identical ciphertext. Either
      // private, checksum-verified copy can satisfy a content reference.
      const hash = file.sha256Checksum;
      if (!files.has(hash) || file.id < files.get(hash).id) files.set(hash, file);
    }
    return files;
  }

  async function references(file, record, folder) {
    if (!sameRecord(describe(file, folder), record)) throw invalid();
    return readParts(record, await drive.media(file));
  }

  async function listJournals(journalId) {
    if (journalId !== undefined && !journalIdOK(journalId)) throw invalid();
    const records = await legacy.listJournals(journalId);
    return withManifests(records, journalId);
  }

  async function discoverLegacy() {
    if (legacy.discoverJournals) return legacy.discoverJournals();
    // Older full-snapshot readers only expose a strict list. Fall back to
    // individual descriptors if a damaged file prevented listing them.
    const incomplete = new Set();
    try {
      return { files: await legacy.listJournals(), incomplete };
    } catch (error) {
      if (error.code !== 'JOURNAL_REMOTE') throw error;
    }
    const files = [];
    for (const file of await drive.find('journal-snapshot-v1')) {
      try {
        const record = await legacy.journalFile(file.id);
        if (!record) throw invalid();
        files.push(record);
      } catch (error) {
        markIncomplete(incomplete, file, error);
      }
    }
    return { files, incomplete };
  }

  async function discoverJournals() {
    const { files, incomplete } = await discoverLegacy();
    const combined = await withManifests(files, undefined, incomplete);
    return { files: combined, incomplete };
  }

  // Only onboarding supplies the incomplete set. Sync remains strict.
  async function withManifests(records, journalId, incomplete) {
    const manifests = await drive.find(MANIFEST, manifestFilter(journalId));
    if (!manifests.length) return records;
    let folder;
    try {
      folder = await drive.folder();
    } catch (error) {
      for (const file of manifests) markIncomplete(incomplete, file, error);
      return records;
    }
    const versions = new Map();
    for (const file of manifests) {
      try {
        const record = describe(file, folder);
        if (journalId !== undefined && record.journalId !== journalId) throw invalid();
        versions.set(file, record);
      } catch (error) {
        markIncomplete(incomplete, file, error);
      }
    }
    const parents = new Set([...records, ...versions.values()].flatMap(record =>
      (record.supersedes ? [...record.parents, record.supersedes, ...(record.supersededIds ?? [])] : record.parents)
        .map(id => record.journalId + '/' + id)));
    const objects = await catalog(folder);
    async function checkReferences(file, record) {
      try {
        requireParts(await references(file, record, folder), objects);
      } catch (error) {
        markIncomplete(incomplete, file, error);
        versions.delete(file);
      }
    }
    const isParent = record => parents.has(record.journalId + '/' + record.id);
    // The engine can mark an unchanged head synced without downloading it.
    for (const [file, record] of versions) {
      if (!isParent(record)) await checkReferences(file, record);
    }
    // Onboarding offers earlier copies for incomplete journals. Check these
    // candidates too, without reading every past manifest of healthy journals.
    if (incomplete?.size) {
      for (const [file, record] of versions) {
        if (isParent(record) && incomplete.has(record.journalId)) await checkReferences(file, record);
      }
    }
    return [...records, ...versions.values()];
  }

  async function journalFile(id) {
    const file = await drive.get(id);
    if (!file) return null;
    if (marker(file) !== MANIFEST) return legacy.journalFile(id);
    const folder = await drive.folder();
    const record = describe(file, folder);
    requireParts(await references(file, record, folder), await catalog(folder));
    return record;
  }

  async function downloadJournal(record) {
    const file = await drive.get(record.id);
    if (!file) throw invalid();
    if (marker(file) !== MANIFEST) return legacy.downloadJournal(record);
    const folder = await drive.folder();
    const parts = await references(file, record, folder);
    const files = await catalog(folder);
    requireParts(parts, files);
    const local = await localObjects(vault, record.journalId, signal);
    const bytes = [];
    for (const [hash] of parts) bytes.push(local.get(hash) ?? await drive.media(files.get(hash)));
    const blob = new Blob(bytes, { type: BINARY });
    await checkBackup(record, blob);
    signal.throwIfAborted();
    return blob;
  }

  async function publishJournal(input, blob, verify, progress = () => {}) {
    if (!vault) throw new CloudError('AUTH_REQUIRED', 'Unlock the journal before sending an encrypted version.');
    // Pin the descriptor before handing control back to asynchronous callers.
    const record = structuredClone(input);
    if (verify.supportsDispatch !== true) await verify();
    const { objects, manifest } = await splitBackup(vault, record, blob, signal);
    const hash = await sha256(manifest);
    const known = await drive.get(record.id);
    if (known) {
      // A pending write can predate activation or have lost its last reply.
      if (marker(known) !== MANIFEST) {
        const saved = await legacy.journalFile(record.id);
        if (!saved || !sameRecord(saved, record)) throw invalid();
        await legacy.downloadJournal(saved);
        return saved;
      }
      if (known.sha256Checksum !== hash) throw invalid();
      const saved = await journalFile(record.id);
      if (!saved || !sameRecord(saved, record)) throw invalid();
      return saved;
    }

    const folder = await drive.folder(verify);
    const existing = await catalog(folder);
    const committed = new Set();
    const parents = [];
    for (const id of record.parents) {
      const file = await drive.get(id);
      if (marker(file) === MANIFEST) {
        const parent = describe(file, folder);
        if (parent.journalId !== record.journalId) throw invalid();
        const parts = await references(file, parent, folder);
        requireParts(parts, existing);
        for (const [digest] of parts) committed.add(digest);
        parents.push({ parent, parts, hash: file.sha256Checksum });
      } else {
        const parent = file && await legacy.journalFile(id);
        if (parent?.journalId !== record.journalId) throw invalid();
        parents.push({ parent });
      }
    }

    let sent = 0;
    for (const [digest, bytes] of objects) {
      const file = existing.get(digest);
      if (file) {
        if (file.size !== String(bytes.size)) throw invalid();
        // A previous attempt may have stopped before its read-back.
        if (!committed.has(digest)) await drive.media(file);
      } else {
        const id = await legacy.reserveJournalId();
        await drive.put(folder, id, OBJECT, bytes, digest, verify);
      }
      sent += bytes.size;
      progress(sent, blob.size + manifest.size);
    }

    // Re-list after the last object. Never publish a version on the strength
    // of a local cache, a partial listing or a successful upload response.
    if (parents.some(({ parent }) => parent.parents.length)) {
      // An ancestor can disappear during staging too. Reuse graph validation
      // with fresh descriptors and point lookups for delayed search results.
      await journalGraph({
        listJournals: async id => [
          ...await legacy.listJournals(id),
          ...(await drive.find(MANIFEST, manifestFilter(id))).map(file => describe(file, folder)),
        ],
        journalFile,
      }, record.journalId, record.parents);
    }
    const durable = await catalog(folder);
    for (const [digest, bytes] of objects) {
      if (durable.get(digest)?.size !== String(bytes.size)) throw invalid();
    }
    // Staging may take minutes. Pin each parent's identity and exact
    // manifest, including objects the new version no longer references.
    for (const { parent, parts, hash } of parents) {
      if (parts) {
        const file = await drive.get(parent.id);
        if (file?.sha256Checksum !== hash || !sameRecord(describe(file, folder), parent)) throw invalid();
        requireParts(parts, durable);
      } else {
        const current = await legacy.journalFile(parent.id);
        if (!current || !sameRecord(current, parent)) throw invalid();
      }
    }
    const properties = { journalId: record.journalId, revision: record.revision,
      backup: record.sha256, length: String(record.size) };
    Object.assign(properties, replacementFields(record));
    record.parents.forEach((id, index) => { properties['parent' + (index + 1)] = id; });
    const file = await drive.put(folder, record.id, MANIFEST, manifest, hash, verify, properties);
    const saved = describe(file, folder);
    if (!sameRecord(saved, record)) throw invalid();
    progress(blob.size + manifest.size, blob.size + manifest.size);
    return saved;
  }

  return { ...legacy, listJournals, discoverJournals, journalFile, downloadJournal, publishJournal };
}
