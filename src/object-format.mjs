import { replacementFields, sameReplacements, CloudError, JOURNAL_LIMIT, sha256 } from './cloud.mjs';

export const BINARY = 'application/octet-stream';
export const LIMIT = 4 * 1024 * 1024 + 28; // One maximum-size HAIRST1 photo including nonce and tag.
export const invalid = () => new CloudError('JOURNAL_REMOTE',
  'An encrypted journal file is missing, damaged or unsupported. Check Drive and keep your local backup.');
export const fileId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
export const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function validateRecord({ id, journalId, revision, parents, supersedes, supersededIds, size, sha256 }) {
  if (!Array.isArray(parents)) throw invalid();
  replacementFields({id, parents, supersedes, supersededIds});
  if (!fileId(id) || typeof journalId !== 'string' || !/^[a-f0-9]{32}$/.test(journalId) ||
      typeof revision !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(revision) ||
      !Array.isArray(parents) || parents.length > 2 || new Set(parents).size !== parents.length ||
      ![...parents].every(parent => fileId(parent) && parent !== id) ||
      (supersedes !== undefined && (!fileId(supersedes) || supersedes === id || parents.includes(supersedes))) ||
      !Number.isSafeInteger(size) || size < 93 || size > JOURNAL_LIMIT || !digest(sha256)) throw invalid();
}

export function sameRecord(a, b) {
  return a.id === b.id && sameReplacements(a, b) && a.journalId === b.journalId && a.revision === b.revision &&
    a.size === b.size && a.sha256 === b.sha256 && a.parents.length === b.parents.length &&
    a.parents.every((parent, i) => parent === b.parents[i]);
}

// Read just the public HAIRST1 header. The vault alone authenticates the
// manifest and photos. Its encrypted lengths determine every photo boundary.
export async function checkBackup(record, blob) {
  validateRecord(record);
  if (!(blob instanceof Blob) || blob.type !== BINARY || blob.size !== record.size) throw invalid();
  const bytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const salt = Array.from(bytes.slice(8, 24), n => n.toString(16).padStart(2, '0')).join('');
  const length = new DataView(bytes.buffer).getUint32(60);
  if (String.fromCharCode(...bytes.slice(0, 8)) !== 'HAIRST1\n' || salt !== record.journalId ||
      String.fromCharCode(...bytes.slice(24, 60)) !== record.revision ||
      length <= 28 || length > 64 * 1024 * 1024 + 28 || 64 + length > blob.size ||
      await sha256(blob) !== record.sha256) throw invalid();
  return 64 + length;
}

export async function splitBackup(vault, record, blob, signal) {
  const end = await checkBackup(record, blob);
  const decoded = await vault.readBackup(blob);
  const journal = decoded.journal ?? decoded;
  if (journal.draft !== null) throw new CloudError('DRAFT', 'Finish the draft before syncing the journal.');
  const { objects, parts } = await sliceObjects(journal, blob, end, signal);
  const manifest = encode(record, parts);
  if (manifest.size > LIMIT) throw new CloudError('TOO_LARGE', 'Too many photo references for incremental sync. Keep an encrypted backup.');
  return { objects, manifest };
}

// vault.backup authenticates the local bytes. Use the sizes from that same
// revision only, and reuse a slice only when its ciphertext hash matches.
export async function localObjects(vault, journalId, signal) {
  if (!vault || vault.journalId !== journalId || vault.journal.draft) return new Map();
  const journal = vault.journal;
  const blob = await vault.backup();
  if (journal !== vault.journal || blob.size > JOURNAL_LIMIT) return new Map();
  const length = new DataView(await blob.slice(60, 64).arrayBuffer()).getUint32(0);
  return (await sliceObjects(journal, blob, 64 + length, signal)).objects;
}

async function sliceObjects(journal, blob, end, signal) {
  const objects = new Map();
  const parts = [];
  let offset = 0;
  async function take(size) {
    signal.throwIfAborted();
    if (size <= 0 || size > LIMIT || offset + size > blob.size) throw invalid();
    const bytes = blob.slice(offset, offset + size, BINARY);
    const hash = await sha256(bytes);
    objects.set(hash, bytes);
    parts.push([hash, size]);
    offset += size;
  }
  while (offset < end) await take(Math.min(end - offset, LIMIT));
  // Match vault.inspect's insertion order, including retained retakes.
  for (const session of journal.sessions) {
    for (const photo of Object.values(session.photos)) await take(photo.blob.size + 28);
    for (const { photo } of session.history ?? []) await take(photo.blob.size + 28);
  }
  if (offset !== blob.size) throw invalid();
  return { objects, parts };
}

function encode({ id, journalId, revision, parents, supersedes, supersededIds, size, sha256 }, parts) {
  const data = { version: 1, id, journalId, revision, parents, supersedes, supersededIds, size, sha256, parts };
  return new Blob([JSON.stringify(data)], { type: BINARY });
}

export async function readParts(record, blob) {
  let data;
  try {
    data = JSON.parse(await blob.text());
  } catch {
    throw invalid();
  }
  if (data?.version !== 1 || !Array.isArray(data.parts)) throw invalid();
  validateRecord(data);
  if (!sameRecord(record, data)) throw invalid();
  let total = 0;
  for (const part of data.parts) {
    if (!Array.isArray(part) || part.length !== 2 || !digest(part[0]) ||
        !Number.isInteger(part[1]) || part[1] < 1 || part[1] > LIMIT) throw invalid();
    total += part[1];
    if (total > record.size) throw invalid();
  }
  if (total !== record.size) throw invalid();
  return data.parts;
}
