import assert from 'node:assert/strict';
import test from 'node:test';
import { exists, restore, unlock } from '../src/vault.mjs';
import { editedBackup, initialBackup } from './fixtures/hair-stills-backups.mjs';

const password = 'Fictional rehearsal only';
const favorite = '01';
const updatedNote = 'Fictional edit before release recovery';

// This rehearsal exercises the real vault and encryption. Each database is an
// isolated browser profile with asynchronous IndexedDB requests in memory.
function isolatedDatabase() {
  const stores = new Map();
  return {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          createObjectStore(name) { stores.set(name, new Map()); },
          close() {},
          transaction(names, mode) {
            const operations = [];
            const snapshot = new Map(names.map(name => [name, new Map(stores.get(name))]));
            let aborted = false;
            function schedule(operation) {
              const pending = {};
              operations.push(() => {
                pending.result = structuredClone(operation());
                pending.onsuccess?.();
              });
              return pending;
            }
            const transaction = {
              abort() { aborted = true; },
              objectStore(name) {
                const store = snapshot.get(name);
                return {
                  get: key => schedule(() => store.get(key)),
                  getAll: () => schedule(() => [...store.values()]),
                  count: () => schedule(() => store.size),
                  add: value => schedule(() => {
                    assert.equal(store.has(value.key), false);
                    store.set(value.key, structuredClone(value));
                  }),
                  put: (value, key) => schedule(() => { store.set(key, structuredClone(value)); }),
                  delete: key => schedule(() => { store.delete(key); }),
                };
              },
            };
            queueMicrotask(() => {
              for (const operation of operations) {
                if (aborted) break;
                operation();
              }
              if (aborted) {
                transaction.onabort();
                return;
              }
              if (mode === 'readwrite') for (const [name, store] of snapshot) stores.set(name, store);
              transaction.oncomplete();
            });
            return transaction;
          },
        };
        if (!stores.size) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    },
  };
}

function useIsolatedStorage(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  });
  globalThis.indexedDB = isolatedDatabase();
}

async function assertRecovered(journal, expected) {
  assert.deepEqual(journal.prefs.favorites, [favorite]);
  assert.equal(journal.sessions[0].notes, updatedNote);
  assert.deepEqual(journal, expected);
  const actualPhoto = journal.sessions[0].photos.front.blob;
  const expectedPhoto = expected.sessions[0].photos.front.blob;
  assert.equal(actualPhoto.type, 'image/jpeg');
  assert.deepEqual(await actualPhoto.arrayBuffer(), await expectedPhoto.arrayBuffer());
}

function editJournal(journal) {
  const updated = structuredClone(journal);
  updated.prefs.favorites = [favorite];
  updated.sessions[0].notes = updatedNote;
  return updated;
}

test('rehearses saving and recovering an edited Hair Stills journal', async t => {
  useIsolatedStorage(t);
  const upgraded = await restore(initialBackup, password);
  assert.equal(upgraded.journal.sessions.length, 1);
  assert.equal(upgraded.journal.prefs.favorites, undefined);
  const updated = editJournal(upgraded.journal);
  await upgraded.save(updated);
  upgraded.close();

  const reopened = await unlock(password);
  await assertRecovered(reopened.journal, updated);
  const exported = await reopened.backup();
  reopened.close();

  globalThis.indexedDB = isolatedDatabase();
  assert.equal(await exists(), false);
  const recovered = await restore(exported, password);
  await assertRecovered(recovered.journal, updated);
  recovered.close();
  const restoredProfile = await unlock(password);
  await assertRecovered(restoredProfile.journal, updated);
  restoredProfile.close();
});

test('reopens a fixed Hair Stills backup containing a saved note, favorite and photo', async t => {
  useIsolatedStorage(t);
  const original = await restore(initialBackup, password);
  const expected = editJournal(original.journal);
  original.close();

  globalThis.indexedDB = isolatedDatabase();
  const recovered = await restore(editedBackup, password);
  await assertRecovered(recovered.journal, expected);
  recovered.close();
  const reopened = await unlock(password);
  await assertRecovered(reopened.journal, expected);
  reopened.close();
});
