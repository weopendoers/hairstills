import assert from 'node:assert/strict';
import test from 'node:test';
import { exists, restore, unlock } from '../src/vault.mjs';

const password = 'Fictional rehearsal only';
const favorite = '01';
const updatedNote = 'Fictional edit after upgrading to 0.1.0';

// Same V0 export as vault.test.mjs. It contains one synthetic JPEG.
const v0Backup = backupFixture([
  'SEFJUk1PMQr665czShYgGsvuxfwRLu9oODUyOGMzMGQtMGI1Zi00Y2M2LWJjYjktZDc3MmEyYzI1NzcyAAABv/ZMPq5hv2c6',
  'SqXLUCrcEgK3QY8n/y55x2jD7GpxZmX/sFJUk9UYg2tI+UFbMPfKTs3ntS/CmqVudnw1JCnKfdy7/BjBae9Xf+CpN43OvH3',
  'NmgT0PwMyVn2kXDE0QQjjarxDirJ+FLF4uQeMAgDOXPvlGAmukpcdROMQ/GhuBm1TrT8sPuaiK9HDg7t19Gx726BYRpb22Ek',
  'tpJfXR2vlYblIEbeWGGcy2KTMWPB6pOz2Tw1fvpMlArpYXDAFcIF+t6/WlsOi1bAMe1IB6wtZXi/Tco7XaLz6bXYlNFgbOle',
  'PwcTFeGF2+tcOo8TA8Vd18dYvpMvP3cNLHnap4xzuG9iLZGMPPvvvc3ORyu8lKielYSXKYyzv6NdJYGDP2OlhXWD1m7gqkHD',
  'BA4UxkhDI0KzPKDsHhBF9pt7rMWLbR94IvRstUCo4MmcL6OwqDiE9HAq81PB9RHsM/uPwHlTiSJbtUpwKnumg//L2OHOMqK0',
  '2MYytYFI/ZLVKlBntOgRdB8Hn/ajxit+azMnQC6efIWJGbwZKeTl3LdruN5HG2trYbDV3CZ0xszYTtHaF5436VOk7GKLgqie',
  'nKsw3eYLu35DSUmQPcf96SoPHcPNxmwM+n8Y6cux4BpRiOaUqp1V/KFB8WqnifKMQFbYUE/4Rp8eWPjgU842CIF5NPwQ07QY',
  'iL8RDhyoBluW8XmjeuVpAxgwecoMPBUzvrnBvn8jJADboQUk69nDI1rDXoRc5dlgRbvdl/yC+uGD5cxr8Bo++/aAqHfsu4Oc/',
  'IboYgmiQtlFB9NJQ6wE4q9aHFfque0fFCgN/ujLSIZDW3+FeoMwgi5QYnPUvyZ/lJNQ95FVGcKEPLxw21G3WNDoY3fYbQrB',
  'd3jkKXfQpphJcH6D9TnkE8uyAs97cktsiePR+puo+qJceKriWwYkH',
]);

// The V0 export above, opened, edited and exported by 0.1.0 at 9c7ab55.
// Keep this fixture fixed so a later vault must read a prior writer's data.
const editedBackup = backupFixture([
  'SEFJUk1PMQr665czShYgGsvuxfwRLu9oODViZjc1MjQtNTM4Ny00YjFiLThlNDItMTAzN2RkYjRhOGUzAAAB3TDenK64QO',
  'Bz9V8fqJKWOxV5yRatfAiWvrhmGVGxJWkxnRJ+PpqP9btAUutN+A/wMgC+6fXkaqAdKGbIakLqCoC+VIsBBVaSAgA4pQ1u',
  'LK3FMZHH8qXKo9SqSkR1yYKBlNJGCmN1lZlGde/0vtgghnLZYFjaZ5C61xwN7wd9UxXsde18l+b7mScNPFsVeXcJy2D5tK',
  'Rntxt6wIEiBYiw0Jsre0Skk15aj4zzSZTJjhkZyBOTt0xbJxBl4k3INr0YY0RnQLLHfajEtas4VpJ4PeT/Dz1mxumhXwhZ',
  'ZKNjO4iFN1+BF7QCNZz5l9xkgJc+ypgvppdyuEkQCJSiayUqJIUutAu6QDq+5Voqc1ATJq21UhBmKqKKp6Jt9gqN6EgR7q',
  'TMbwN1Thn503G9qaEcbQgd6N0kuvuI1Xh+ew2CpoxYpZzkb2HtFthLs2zEYRiOZHJiWCmOmsFS3WspuZzEpHpl3pe7fbtz',
  'uFPAE3RVe6xRvzist7iyq1NFCx2wqKU9i/z4HJC5fqh3c0TvrhaBxqrwiANPbg1HHNHAeP8Ze+SHd5VHpJUKInEtIgS9GB',
  'V5jOa1YS8ue78y5MLZA8XV7wzdThS7dkPaHsOcCBKNvyKQvW5J6ySqqBdn8PBcNZDSUmQPcf96SoPHcPNxmwM+n8Y6cux4',
  'BpRiOaUqp1V/KFB8WqnifKMQFbYUE/4Rp8eWPjgU842CIF5NPwQ07QYiL8RDhyoBluW8XmjeuVpAxgwecoMPBUzvrnBvn8',
  'jJADboQUk69nDI1rDXoRc5dlgRbvdl/yC+uGD5cxr8Bo++/aAqHfsu4Oc/IboYgmiQtlFB9NJQ6wE4q9aHFfque0fFCgN/',
  'ujLSIZDW3+FeoMwgi5QYnPUvyZ/lJNQ95FVGcKEPLxw21G3WNDoY3fYbQrBd3jkKXfQpphJcH6D9TnkE8uyAs97cktsieP',
  'R+puo+qJceKriWwYkH',
]);

function backupFixture(lines) {
  return new Blob([Buffer.from(lines.join(''), 'base64')], { type: 'application/octet-stream' });
}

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

test('rehearses saving and recovering an edited V0 journal through the current vault', async t => {
  useIsolatedStorage(t);
  const upgraded = await restore(v0Backup, password);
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

test('a recovery candidate reopens the journal exported by the 0.1.0 release candidate after editing', async t => {
  useIsolatedStorage(t);
  const original = await restore(v0Backup, password);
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
