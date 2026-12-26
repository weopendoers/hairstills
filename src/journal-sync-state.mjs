const DATABASE = 'hair-stills-journal-sync';
const STORE = 'checkpoint';

export class JournalSyncError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Shared by consent changes and request initiation only. Transfer time,
// local edits and retries must never delay a pause.
export function withSyncSettings(storageId, signal, action) {
  const locks = globalThis.navigator?.locks;
  signal.throwIfAborted();
  return locks ? locks.request('hair-stills-journal-settings-' + storageId, { signal }, action) : action();
}

export function checkpoint(id, database = globalThis.indexedDB) {
  async function transact(mode, action) {
    if (!database) throw new JournalSyncError('STORAGE', 'This browser cannot save journal sync progress.');
    const db = await new Promise((resolve, reject) => {
      const request = database.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, mode, { durability: 'strict' });
        const store = transaction.objectStore(STORE);
        const request = store.get(id);
        let result, failure;
        transaction.onabort = () => reject(failure ?? transaction.error);
        transaction.oncomplete = () => resolve(result);
        request.onsuccess = () => {
          try {
            result = action(request.result ?? null, store);
          } catch (error) {
            failure = error;
            transaction.abort();
          }
        };
      });
    } finally {
      db.close();
    }
  }

  return {
    read: () => transact('readonly', value => value),
    clear: mine => transact('readwrite', (current, store) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => { for (const key of keys.result) if (mine(key)) store.delete(key); };
    }),
    write: (previous, value, signal, validate) => transact('readwrite', (current, store) => {
      signal?.throwIfAborted();
      validate?.();
      if (current?.stamp !== previous?.stamp) {
        throw new JournalSyncError('CHECKPOINT_CHANGED', 'Journal sync changed in another tab. Try again.');
      }
      const next = { ...value, stamp: crypto.randomUUID() };
      store.put(next, id);
      return next;
    }),
  };
}

// Everything saved here about one journal, with its reserved photo files.
export async function eraseCheckpoints(id, database = globalThis.indexedDB) {
  await checkpoint(id, database).clear(key => key === id || String(key).startsWith('photo:' + id + ':'));
}

// What sync repaired by itself and the person has not read yet. Entries hold
// no dates or notes. Photo IDs lead to them once the journal is open.
export function addNotice(notices = [], notice) {
  const prior = notices.find(item => item.kind === notice.kind);
  const photos = [...new Set([...(prior?.photos ?? []), ...(notice.photos ?? [])])];
  return [...notices.filter(item => item !== prior), { ...notice, ...(photos.length ? { photos } : {}) }];
}

export function initialCheckpoint(accountId, head = null, revision = null, fingerprint = null) {
  return { accountId, enabled: true, head, revision, fingerprint, equivalentHead: null, applying: null, mergeParents: null, pending: null, lastSynced: null };
}
