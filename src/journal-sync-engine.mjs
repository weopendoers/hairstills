import { JOURNAL_LIMIT, sha256 } from './cloud.mjs';
import { validate } from './vault.mjs';
import { JournalSyncError } from './journal-sync-state.mjs';

const missingVersion = () => new JournalSyncError('MISSING_VERSION',
  'A version needed for sync is missing in Drive. Restore the encrypted file from Drive Trash, then retry.');
const localEdit = () => new JournalSyncError('LOCAL_EDIT', 'New changes were saved here. Checking again…');

function checkVersion(saved, record) {
  if (saved?.id !== record.id || saved.journalId !== record.journalId ||
      saved.revision !== record.revision || saved.size !== record.size ||
      saved.sha256 !== record.sha256 || !equivalent(saved.parents, record.parents)) {
    throw new JournalSyncError('JOURNAL_REMOTE', 'The Drive version differs from the expected upload. Check the encrypted files before retrying.');
  }
}

export async function journalGraph(api, journalId, pinned = []) {
  const files = new Map();
  function add(record) {
    if (files.has(record.id) || record.journalId !== journalId) throw missingVersion();
    files.set(record.id, record);
  }
  for (const record of await api.listJournals(journalId)) add(record);
  async function get(id) {
    if (files.has(id)) return;
    const record = await api.journalFile(id);
    if (record?.id !== id) throw missingVersion();
    add(record);
  }
  for (const id of [pinned].flat().filter(Boolean)) await get(id);
  for (const record of files.values()) {
    for (const parent of record.parents) await get(parent);
  }
  return describeGraph(files);
}

export function describeGraph(files) {
  const children = new Map([...files.keys()].map(id => [id, []]));
  const remaining = new Map();
  for (const record of files.values()) {
    remaining.set(record.id, record.parents.length);
    for (const parent of record.parents) {
      if (!children.has(parent)) throw missingVersion();
      children.get(parent).push(record.id);
    }
  }
  const roots = [...remaining.keys()].filter(id => remaining.get(id) === 0);
  // Check for cycles without recursion, including long journal histories.
  for (const id of roots) {
    for (const child of children.get(id)) {
      remaining.set(child, remaining.get(child) - 1);
      if (!remaining.get(child)) roots.push(child);
    }
  }
  if (roots.length !== files.size) throw missingVersion();
  const heads = [...files.values()].filter(record => !children.get(record.id).length)
    .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  return { files, heads };
}

function ancestors(files, id) {
  const visited = new Set([id]);
  for (const entry of visited) {
    for (const parent of files.get(entry).parents) visited.add(parent);
  }
  return visited;
}

function commonBase(files, left, right) {
  const first = ancestors(files, left), second = ancestors(files, right);
  const shared = new Set([...first].filter(id => second.has(id)));
  const latest = new Set(shared);
  for (const id of shared) for (const parent of files.get(id).parents) latest.delete(parent);
  return latest.size === 1 ? files.get([...latest][0]) : null;
}

// Authenticated photo IDs identify immutable bytes. Size and type add a check
// without reading every photo a second time during metadata comparison.
function normalized(value) {
  if (value instanceof Blob) return { size: value.size, type: value.type };
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized(value[key])]));
  }
  return value;
}

export function journalFingerprint(journal, journalId) {
  // The local checkpoint keeps a salted content fingerprint instead of a
  // plaintext base journal or a full download for every small local edit.
  return sha256(new Blob([journalId, JSON.stringify(normalized(journal))]));
}

function equivalent(left, right) {
  return left === right || JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
}

export function mergeJournals(base, left, right) {
  if (equivalent(left, right)) return left;
  if (!base) return null;
  const conflict = Symbol();
  function pick(before, a, b) {
    if (equivalent(a, b) || equivalent(before, b)) return a;
    if (equivalent(before, a)) return b;
    throw conflict;
  }
  function records(before, a, b) {
    const maps = [before, a, b].map(list => new Map(list.map(item => [item.id, item])));
    const keys = new Set(maps.flatMap(map => [...map.keys()]));
    return [...keys].map(id => pick(...maps.map(map => map.get(id)))).filter(Boolean);
  }
  try {
    const prefs = {};
    for (const key of new Set([...Object.keys(base.prefs), ...Object.keys(left.prefs), ...Object.keys(right.prefs)])) {
      const value = pick(base.prefs[key], left.prefs[key], right.prefs[key]);
      if (value !== undefined) prefs[key] = value;
    }
    const merged = {
      sessions: records(base.sessions, left.sessions, right.sessions),
      reports: records(base.reports, left.reports, right.reports),
      draft: pick(base.draft, left.draft, right.draft), prefs,
    };
    validate(merged);
    return merged;
  } catch (error) {
    if (error === conflict || error.code === 'INVALID_JOURNAL') return null;
    throw error;
  }
}

export async function reconcileJournal({
  vault, store, api, persistence, state: original, signal, progress, onRemoteChange, onInventory = () => {}, resolve,
}) {
  let state = original;
  const journalId = vault.journalId;
  async function verify() {
    signal.throwIfAborted();
    await vault.assertCurrent();
    const saved = await persistence.read();
    if (!saved?.enabled || saved.stamp !== state.stamp) {
      throw new JournalSyncError('CHECKPOINT_CHANGED', 'Journal sync settings or progress changed in another tab.');
    }
    signal.throwIfAborted();
  }
  async function save(fields) {
    signal.throwIfAborted();
    state = await persistence.write(state, { ...state, ...fields }, signal);
  }
  async function acknowledge(saved) {
    const { record, fingerprint } = state.pending;
    checkVersion(saved, record);
    await save({ head: saved.id, equivalentHead: null, revision: record.revision, fingerprint,
      pending: null, mergeParents: null, lastSynced: Date.now() });
  }
  async function publishPending() {
    const { record, blob } = state.pending;
    async function beforeSend() {
      await store.settled();
      await verify();
      if (vault.revision !== record.revision || store.get().draft) throw localEdit();
    }
    for (const id of record.parents) {
      const parent = await api.journalFile(id);
      if (parent?.id !== id || parent.journalId !== journalId) throw missingVersion();
    }
    await beforeSend();
    progress('Uploading encrypted journal…');
    const saved = await api.publishJournal(record, blob, beforeSend, (sent, total) => {
      progress('Uploading encrypted journal · ' + Math.round(100 * sent / total) + '%');
    });
    await acknowledge(saved);
  }
  async function upload(parents, revision) {
    progress('Preparing encrypted journal…');
    if (vault.revision !== revision) throw localEdit();
    const fingerprint = await journalFingerprint(store.get(), journalId);
    if (vault.revision !== revision) throw localEdit();
    const blob = await vault.backup();
    if (blob.size > JOURNAL_LIMIT) {
      throw new JournalSyncError('TOO_LARGE', 'This journal exceeds the 256 MiB Drive sync limit. You can still download an encrypted backup.');
    }
    const id = await api.reserveJournalId();
    const record = { id, journalId, revision, parents, size: blob.size, sha256: await sha256(blob) };
    await verify();
    if (vault.revision !== revision || store.get().draft) throw localEdit();
    await save({ pending: { record, blob, fingerprint } });
    await publishPending();
  }
  async function read(record) {
    progress('Downloading encrypted journal…');
    const data = await vault.readBackup(await api.downloadJournal(record));
    signal.throwIfAborted();
    return data.journal ?? data;
  }
  async function finishApply() {
    const intent = state.applying;
    if (!intent) return;
    if (vault.syncMarker !== intent.marker) {
      // The durable intent exists, but its vault transaction did not commit.
      await save({ applying: null });
      return;
    }
    if (intent.lineage.parents) {
      await save({ applying: null, mergeParents: intent.lineage.parents });
      return;
    }
    const revision = vault.revision;
    const signature = await journalFingerprint(store.get(), journalId);
    // Additional edits can exist by the time this runs. Keep the newly
    // installed Drive version as their base and upload the newer local data.
    await save({ ...intent.lineage, applying: null, fingerprint: intent.fingerprint,
      revision: signature === intent.fingerprint ? revision : null, lastSynced: Date.now() });
  }
  async function apply(next, expected, lineage) {
    await verify();
    if (vault.revision !== expected) throw localEdit();
    if (store.get().draft) return false;
    const fingerprint = await journalFingerprint(next, journalId);
    if (vault.revision !== expected) throw localEdit();
    if (equivalent(store.get(), next)) {
      await save(lineage.parents ? { mergeParents: lineage.parents } :
        { ...lineage, revision: expected, fingerprint, lastSynced: Date.now() });
      return true;
    }
    // Save the intended parents first. The opaque marker is then written in
    // the same local transaction as the journal and survives later edits.
    const marker = crypto.randomUUID();
    await save({ applying: { marker, lineage, fingerprint } });
    await verify();
    await store.update(value => {
      signal.throwIfAborted();
      if (vault.revision !== expected || value.draft) throw localEdit();
      Object.assign(value, next);
    }, signal, { syncMarker: marker });
    if (vault.syncMarker !== marker) {
      throw new JournalSyncError('STORAGE', 'Could not confirm the journal version in browser storage.');
    }
    onRemoteChange();
    await finishApply();
    return true;
  }
  await store.settled();
  await verify();
  await finishApply();
  async function inspectDrive(pin) {
    const graph = await journalGraph(api, journalId, [state.head, state.equivalentHead, ...(state.mergeParents ?? []), pin]);
    signal.throwIfAborted();
    const bytes = [...graph.files.values()].reduce((total, file) => total + file.size, 0);
    onInventory({ count: graph.files.size, bytes });
    return graph;
  }
  if (store.get().draft) return { kind: 'draft' };
  progress('Checking for journal changes…');
  // A lost reply can hide a committed parent from the listing. Check the
  // reserved ID before deciding whether the pending bytes are still needed.
  const pending = state.pending;
  const known = pending && await api.journalFile(pending.record.id);
  if (known) checkVersion(known, pending.record);
  let graph = await inspectDrive(known?.id);
  if (pending) {
    const { record } = pending;
    const saved = graph.files.get(record.id);
    if (saved) {
      await acknowledge(saved);
    } else if (vault.revision !== record.revision) {
      // Keep both original merge parents, never the obsolete encrypted body.
      // Remember metadata in case the timed-out write becomes visible later.
      await save({ pending: null, superseded: [...(state.superseded ?? []), record] });
    } else {
      await publishPending();
      graph = await inspectDrive();
    }
  }
  async function recoverLateWrite() {
    const late = state.superseded?.find(record => graph.files.has(record.id));
    if (!late) return false;
    checkVersion(graph.files.get(late.id), late);
    // The local journal already supersedes this device's old operation.
    // Join only that exact version. Edits by other devices remain separate.
    const parents = [state.head, state.equivalentHead].filter(Boolean);
    if (parents.length === 2) {
      await save({ mergeParents: parents });
    } else {
      await save({ mergeParents: [...parents, late.id],
        superseded: state.superseded.filter(record => record.id !== late.id) });
    }
    return true;
  }
  if (!state.mergeParents) await recoverLateWrite();
  if (state.mergeParents) {
    if (resolve) throw localEdit();
    await upload(state.mergeParents, vault.revision);
    return { kind: 'again' };
  }
  let revision = vault.revision;

  // A manually restored backup can already be an exact Drive version.
  if (!state.head) {
    const match = [...graph.files.values()].find(record => record.revision === revision);
    if (match && equivalent(store.get(), await read(match))) {
      if (vault.revision !== revision) throw localEdit();
      await save({ head: match.id, revision, fingerprint: await journalFingerprint(store.get(), journalId) });
    }
  }
  if (revision !== state.revision) {
    if (resolve) throw localEdit();
    if (store.get().draft) return { kind: 'draft' };
    // Saving and then discarding a draft changes the local vault revision,
    // even when the committed journal is exactly equal to its Drive base.
    const signature = await journalFingerprint(store.get(), journalId);
    const base = graph.files.get(state.head);
    if (base && (state.fingerprint ? signature === state.fingerprint : equivalent(store.get(), await read(base)))) {
      if (vault.revision !== revision) throw localEdit();
      await save({ revision, fingerprint: signature });
    }
  }
  if (revision !== state.revision) {
    // Save offline edits against their actual base, including deletions. Other
    // heads remain available even if automatic reconciliation stops.
    const parents = [state.head, state.equivalentHead].filter(Boolean);
    await upload(parents, revision);
    graph = await inspectDrive();
    if (await recoverLateWrite()) return { kind: 'again' };
    revision = vault.revision;
  }
  if (revision !== state.revision) throw localEdit();

  let { heads, files } = graph;
  if (heads.length === 1) {
    if (resolve) throw localEdit();
    const [tip] = heads;
    if (tip.id === state.head) return { kind: 'synced', at: state.lastSynced };
    if (store.get().draft) return { kind: 'draft' };
    const next = await read(tip);
    const applied = await apply(next, revision, { head: tip.id, equivalentHead: null });
    if (!applied) return { kind: 'draft' };
    return state.revision === vault.revision ? { kind: 'synced', at: state.lastSynced } : { kind: 'again' };
  }

  if (store.get().draft) return { kind: 'draft' };
  // Include the local head first so a conflict can identify this device's copy.
  heads = [...heads].sort((a, b) => Number(b.id === state.head) - Number(a.id === state.head));
  const [a, b] = heads;
  const parents = [a.id, b.id];
  if (resolve && (resolve.parents.join(' ') !== parents.join(' ') || !parents.includes(resolve.id) || resolve.revision !== revision)) {
    throw localEdit();
  }
  const left = a.id === state.head ? store.get() : await read(a);
  const right = b.id === state.head ? store.get() : await read(b);
  const equal = equivalent(left, right);
  const base = equal || resolve ? null : commonBase(files, a.id, b.id);
  const next = resolve ? (resolve.id === a.id ? left : right) :
    mergeJournals(base && await read(base), left, right);
  if (vault.revision !== revision) throw localEdit();
  if (!next) {
    return { kind: 'conflict', revision, parents, choices: [
      { file: a, local: a.id === state.head, count: left.sessions.length },
      { file: b, local: b.id === state.head, count: right.sessions.length },
    ] };
  }

  if (equal && heads.length === 2) {
    // Two devices may independently produce the same merge. Keep both as
    // parents of the next real edit rather than uploading another full copy.
    const [head, equivalentHead] = [...parents].sort();
    const applied = await apply(next, revision, { head, equivalentHead });
    if (!applied) return { kind: 'draft' };
    return state.revision === vault.revision ? { kind: 'synced', at: state.lastSynced } : { kind: 'again' };
  }
  const applied = await apply(next, revision, { parents });
  if (!applied || store.get().draft) return { kind: 'draft' };
  await upload(state.mergeParents, vault.revision);
  // Another device may have published while this merge was transferring.
  return { kind: 'again' };
}
