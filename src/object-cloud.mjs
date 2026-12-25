import { CloudError, createCloud, sha256 } from './cloud.mjs';
import { BINARY, checkBackup, invalid, localObjects, readParts, sameRecord, splitBackup, validateRecord } from './object-format.mjs';
import { MANIFEST, OBJECT, checkFile, marker, objectDrive } from './object-drive.mjs';

function describe(file, folder) {
  checkFile(file, MANIFEST, folder);
  const { journalId, revision, parent1, parent2, length, backup } = file.appProperties;
  const parents = [parent1, parent2].filter(id => id !== undefined);
  const record = { objectVersion: 1, id: file.id, journalId, revision, parents, sha256: backup,
    size: Number(length), created: Date.parse(file.createdTime) };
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
      checkFile(file, OBJECT, folder);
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
    if (journalId !== undefined && (typeof journalId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(journalId))) throw invalid();
    const records = await legacy.listJournals(journalId);
    const filter = journalId === undefined ? '' : " and appProperties has { key='journalId' and value='" + journalId + "' }";
    const manifests = await drive.find(MANIFEST, filter);
    if (!manifests.length) return records;
    const folder = await drive.folder();
    const versions = manifests.map(file => describe(file, folder));
    const parents = new Set([...records, ...versions].flatMap(record => record.parents));
    const objects = await catalog(folder);
    // The engine can mark an unchanged head synced without downloading it.
    // Verify its small manifest and current Drive checksums on each discovery.
    for (const [index, record] of versions.entries()) {
      if (journalId !== undefined && record.journalId !== journalId) throw invalid();
      if (!parents.has(record.id)) requireParts(await references(manifests[index], record, folder), objects);
    }
    return [...records, ...versions];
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
    await verify();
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
    for (const id of record.parents) {
      const file = await drive.get(id);
      if (marker(file) === MANIFEST) {
        const parent = describe(file, folder);
        if (parent.journalId !== record.journalId) throw invalid();
        const parts = await references(file, parent, folder);
        requireParts(parts, existing);
        for (const [digest] of parts) committed.add(digest);
      } else if (!file || (await legacy.journalFile(id))?.journalId !== record.journalId) throw invalid();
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
    const durable = await catalog(folder);
    for (const [digest, bytes] of objects) {
      if (durable.get(digest)?.size !== String(bytes.size)) throw invalid();
    }
    const properties = { journalId: record.journalId, revision: record.revision,
      backup: record.sha256, length: String(record.size) };
    record.parents.forEach((id, index) => { properties['parent' + (index + 1)] = id; });
    const file = await drive.put(folder, record.id, MANIFEST, manifest, hash, verify, properties);
    const saved = describe(file, folder);
    if (!sameRecord(saved, record)) throw invalid();
    progress(blob.size + manifest.size, blob.size + manifest.size);
    return saved;
  }

  return { ...legacy, listJournals, journalFile, downloadJournal, publishJournal };
}
