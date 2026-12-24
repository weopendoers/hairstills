import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { create, exists, restore, unlock, validate } from '../src/vault.mjs'
import { emptyJournal } from '../src/shared.mjs'

const PASSWORD = 'Fictional rehearsal only'
const JPEG_BYTES = Buffer.from(
  '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABKAAEAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgACAAIAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AAA//2Q==',
  'base64',
)
const SECOND_JPEG_BYTES = Buffer.from(
  '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABLAAEBAAAAAAAAAAAAAAAAAAAACAEBAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAAgACAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AJ/AB//Z',
  'base64',
)

function jpeg() {
  return new Blob([JPEG_BYTES], { type: 'image/jpeg' })
}

function photo() {
  return { id: crypto.randomUUID(), blob: jpeg() }
}

function session(photos = { front: photo() }) {
  return {
    id: crypto.randomUUID(),
    date: '2024-02-29',
    created: Date.parse('2024-02-29T23:59:59.999Z'),
    notes: 'Fictional window-light check',
    condition: 'dry',
    photos,
  }
}

function journal() {
  const state = emptyJournal()
  const custom = 'custom-' + crypto.randomUUID()
  const front = photo()
  state.prefs.custom.push({ id: custom, label: 'Window check' })
  state.prefs.views.push(custom)
  const first = session({ front, [custom]: photo() })
  const second = session()
  state.sessions.push(first, second)
  state.draft = structuredClone(first)
  state.draft.notes = 'Fictional draft note'
  state.prefs.baseline = first.id
  state.reports.push({
    id: crypto.randomUUID(),
    created: first.created,
    text: 'Fictional report',
    sessionIds: [first.id, second.id],
    photoIds: [front.id, second.photos.front.id],
  })
  return state
}

// The tests exercise the real Web Crypto API. This simulator models only the
// IndexedDB calls used by the vault, including serialized writes and rollback.
function isolatedStorage() {
  const stores = new Map()
  let tail = Promise.resolve()
  const storage = {
    stores,
    interruptNextWrite: null,
    open() {
      const request = {}
      setImmediate(() => {
        let closed = false
        request.result = {
          createObjectStore(name) {
            stores.set(name, new Map())
          },
          close() {
            closed = true
          },
          transaction(names, mode) {
            if (closed) throw new DOMException('Closed', 'InvalidStateError')
            const requests = []
            let aborted = false
            let finished = false
            const write = mode === 'readwrite'
            let snapshot
            function schedule(name, method, operation) {
              if (finished || aborted) throw new DOMException('Inactive', 'TransactionInactiveError')
              const pending = {}
              requests.push(() => {
                if (write && storage.interruptNextWrite === method) {
                  storage.interruptNextWrite = null
                  tx.error = new DOMException('Simulated write interruption', 'QuotaExceededError')
                  tx.abort()
                  return
                }
                pending.result = structuredClone(operation(snapshot.get(name)))
                pending.onsuccess?.()
              })
              return pending
            }
            const tx = {
              abort() {
                if (finished) throw new DOMException('Finished', 'InvalidStateError')
                aborted = true
              },
              objectStore(name) {
                return {
                  get: key => schedule(name, 'get', store => store.get(key)),
                  getAll: () => schedule(name, 'getAll', store => [...store.values()]),
                  count: () => schedule(name, 'count', store => store.size),
                  put: (value, key) => schedule(name, 'put', store => { store.set(key, structuredClone(value)) }),
                  add: value => schedule(name, 'add', store => {
                    if (store.has(value.key)) {
                      tx.error = new DOMException('Duplicate key', 'ConstraintError')
                      tx.abort()
                      return
                    }
                    store.set(value.key, structuredClone(value))
                  }),
                  delete: key => schedule(name, 'delete', store => { store.delete(key) }),
                }
              },
            }
            tail = tail.then(() => {
              snapshot = new Map(names.map(name => [name, new Map(stores.get(name))]))
              for (let index = 0; index < requests.length && !aborted; index++) requests[index]()
              finished = true
              if (aborted) {
                tx.onabort?.()
                return
              }
              if (write) {
                for (const [name, records] of snapshot) stores.set(name, records)
              }
              tx.oncomplete?.()
            })
            return tx
          },
        }
        if (!stores.size) request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
  }
  globalThis.indexedDB = storage
  return storage
}

let storage
beforeEach(() => {
  storage = isolatedStorage()
})

async function assertJournal(actual, expected) {
  assert.deepEqual(actual, expected)
  const slots = state => [...state.sessions, state.draft].filter(Boolean)
    .flatMap(item => Object.values(item.photos))
  for (const [index, { blob }] of slots(actual).entries()) {
    assert.equal(blob.type, 'image/jpeg')
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), Buffer.from(await slots(expected)[index].blob.arrayBuffer()))
  }
}

test('accepts the empty, saved, and edited-draft shapes', () => {
  validate(emptyJournal())
  validate(journal())
  const draftOnly = emptyJournal()
  draftOnly.draft = session({})
  validate(draftOnly)
})

test('rejects malformed data, dangling references, and unsupported photo types', () => {
  const invalid = [
    state => { state.prefs.providerKey = 'fictional' },
    state => { state.prefs.custom[0].label = 'x'.repeat(41) },
    state => { state.prefs.views.push('unknown-view') },
    state => { state.prefs.baseline = crypto.randomUUID() },
    state => { state.sessions[0].date = '2025-02-29' },
    state => { state.sessions[0].notes = 'x'.repeat(2001) },
    state => { state.sessions[1].id += '\n' },
    state => { state.sessions[0].created = 1.5 },
    state => { state.sessions[0].photos = {} },
    state => { state.sessions.push(state.sessions[0]) },
    state => { state.sessions[1].photos.front = state.sessions[0].photos.front },
    state => { state.sessions[1].photos.front.blob = new Blob([JPEG_BYTES]) },
    state => { state.sessions[1].photos.front.blob = new Blob([], { type: 'image/jpeg' }) },
    state => { state.sessions[1].photos.front.blob = new Blob([new Uint8Array(4 * 1024 * 1024 + 1)], { type: 'image/jpeg' }) },
    state => { state.reports[0].photoIds.push(crypto.randomUUID()) },
    state => { state.reports[0].sessionIds.pop() },
    state => { state.reports[0].text = 'x'.repeat(12_001) },
    state => { delete state.sessions[1] },
  ]
  for (const invalidate of invalid) {
    const state = journal()
    invalidate(state)
    assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
  }
})

test('creates encrypted independent photos, locks, and reopens with the same bytes', async () => {
  const source = journal()
  assert.equal(await exists(), false)
  await assert.rejects(unlock(PASSWORD), { code: 'MISSING' })
  await assert.rejects(create('x'.repeat(9), source), { code: 'PASSWORD' })
  await assert.rejects(create('x'.repeat(257), source), { code: 'PASSWORD' })
  const vault = await create(PASSWORD, source)
  assert.equal(await exists(), true)
  await assertJournal(vault.journal, source)
  const header = storage.stores.get('vault').get('journal')
  const records = [...storage.stores.get('photos').values()]
  assert.equal(records.length, 3) // The draft shares two immutable photo objects.
  assert.deepEqual(Object.keys(header).sort(), ['ciphertext', 'revision', 'salt'])
  assert.ok(!Buffer.from(await header.ciphertext.arrayBuffer()).includes(source.sessions[0].notes))
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), ['ciphertext', 'key'])
    const bytes = Buffer.from(await record.ciphertext.arrayBuffer())
    assert.equal(bytes.length, JPEG_BYTES.length + 28)
    assert.ok(!bytes.includes(JPEG_BYTES))
  }
  vault.close()
  assert.equal(vault.journal, null)
  await assert.rejects(vault.backup(), { code: 'CLOSED' })
  await assert.rejects(vault.save(source), { code: 'CLOSED' })
  await assert.rejects(unlock('Different fictional passphrase'), { code: 'AUTH' })
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, source)
  reopened.close()
})

test('only writing a new photo or removing the last reference changes the photo store', async () => {
  const source = journal()
  const vault = await create(PASSWORD, source)
  const oldKeys = [...storage.stores.get('photos').keys()]
  const update = structuredClone(source)
  update.sessions[0].notes = 'Fictional edit'
  await vault.save(update)
  assert.deepEqual([...storage.stores.get('photos').keys()], oldKeys)

  update.draft.photos.front = photo()
  await vault.save(update)
  assert.equal(storage.stores.get('photos').size, 4)
  assert.ok(oldKeys.every(key => storage.stores.get('photos').has(key)))

  update.sessions[0] = update.draft
  update.draft = null
  update.reports = []
  await vault.save(update)
  assert.equal(storage.stores.get('photos').size, 3)
  assert.equal(oldKeys.filter(key => !storage.stores.get('photos').has(key)).length, 1)
  vault.close()
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, update)
  reopened.close()
})

test('two tabs cannot overwrite one another or bring back deleted photos', async () => {
  for (const deleteFirst of [true, false]) {
    isolatedStorage()
    const source = journal()
    const first = await create(PASSWORD, source)
    const second = await unlock(PASSWORD)
    const deletion = structuredClone(source)
    deletion.sessions.pop()
    deletion.reports = []
    const edit = structuredClone(source)
    edit.sessions[1].notes = 'Fictional tab edit'
    const winner = deleteFirst ? deletion : edit
    const loser = deleteFirst ? edit : deletion
    await second.assertCurrent()
    await first.save(winner)
    await first.assertCurrent()
    await assert.rejects(second.assertCurrent(), { code: 'CONFLICT' })
    await assert.rejects(second.save(loser), { code: 'CONFLICT' })
    await assert.rejects(second.backup(), { code: 'CONFLICT' })
    await assert.rejects(second.save(loser), { code: 'CONFLICT' })
    first.close()
    second.close()
    const reopened = await unlock(PASSWORD)
    await assertJournal(reopened.journal, winner)
    reopened.close()
  }
})

test('an interruption after photo writes rolls back the whole save and permits retry', async () => {
  const old = journal()
  const vault = await create(PASSWORD, old)
  const update = structuredClone(old)
  update.sessions[1].photos.front = photo()
  update.reports = []
  storage.interruptNextWrite = 'put'
  await assert.rejects(vault.save(update), { name: 'QuotaExceededError' })
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, old)
  reopened.close()
  await vault.save(update)
  vault.close()
  const retried = await unlock(PASSWORD)
  await assertJournal(retried.journal, update)
  retried.close()
})

test('closing while a save is preparing ciphertext leaves the previous revision intact', async () => {
  const old = journal()
  const vault = await create(PASSWORD, old)
  const update = structuredClone(old)
  update.sessions[1].photos.front = photo()
  update.reports = []
  const saving = vault.save(update)
  vault.close()
  await assert.rejects(saving, { code: 'CLOSED' })
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, old)
  reopened.close()
})

test('round trips the current saved journal and photo bytes into independent storage', async () => {
  const initial = journal()
  initial.sessions.push(session())
  const owner = await create(PASSWORD, initial)
  const expected = structuredClone(initial)
  const deletedId = expected.sessions.pop().id
  expected.sessions[0].notes = 'Fictional notes after edit'
  expected.sessions[1].photos.front = {
    id: crypto.randomUUID(), blob: new Blob([SECOND_JPEG_BYTES], { type: 'image/jpeg' }),
  }
  expected.reports[0].photoIds[1] = expected.sessions[1].photos.front.id
  await owner.save(expected)
  const backup = await owner.backup()
  const source = storage
  owner.close()
  const destination = isolatedStorage()
  assert.notEqual(source, destination)
  assert.equal(await exists(), false)

  const restored = await restore(backup, PASSWORD)
  await assertJournal(restored.journal, expected)
  restored.close()
  assert.equal(await exists(), true)
  await assert.rejects(restore(backup, PASSWORD), { code: 'EXISTS' })
  await assert.rejects(create(PASSWORD, emptyJournal()), { code: 'EXISTS' })
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, expected)
  assert.equal(reopened.journal.sessions.some(item => item.id === deletedId), false)
  assert.equal(source.stores.get('photos').size, 3)
  assert.equal(destination.stores.get('photos').size, 3)
  reopened.close()
})

test('rejects wrong passwords, truncated files, changed ciphertext and trailing bytes without installing', async () => {
  const owner = await create(PASSWORD, journal())
  const backup = await owner.backup()
  const bytes = new Uint8Array(await backup.arrayBuffer())
  const changed = Uint8Array.from(bytes)
  changed[changed.length - 1] ^= 1
  owner.close()
  isolatedStorage()
  const attempts = [
    [backup, 'Wrong fictional password', 'AUTH'],
    [new Blob(['broken backup']), PASSWORD, 'INVALID_BACKUP'],
    [backup.slice(0, backup.size - 1), PASSWORD, 'INVALID_BACKUP'],
    [new Blob([backup, 'trailing']), PASSWORD, 'INVALID_BACKUP'],
    [new Blob([changed]), PASSWORD, 'CORRUPT'],
  ]
  for (const [file, password, code] of attempts) {
    await assert.rejects(restore(file, password), { code })
    assert.equal(await exists(), false)
  }
  const restored = await restore(backup, PASSWORD)
  restored.close()
})

test('restore is atomic across storage interruption and competing initialization', async () => {
  const owner = await create(PASSWORD, journal())
  const backup = await owner.backup()
  owner.close()
  const destination = isolatedStorage()
  destination.interruptNextWrite = 'put'
  await assert.rejects(restore(backup, PASSWORD), { name: 'QuotaExceededError' })
  assert.equal(await exists(), false)
  assert.equal(destination.stores.get('photos').size, 0)

  const results = await Promise.allSettled([restore(backup, PASSWORD), restore(backup, PASSWORD)])
  const successes = results.filter(result => result.status === 'fulfilled')
  const failures = results.filter(result => result.status === 'rejected')
  assert.equal(successes.length, 1)
  assert.equal(failures.length, 1)
  assert.equal(failures[0].reason.code, 'EXISTS')
  successes[0].value.close()
})

test('authenticated photo objects cannot be substituted for one another', async () => {
  const owner = await create(PASSWORD, journal())
  const photos = storage.stores.get('photos')
  const [first, second] = photos.values()
  photos.set(first.key, { key: first.key, ciphertext: second.ciphertext })
  await assert.rejects(owner.backup(), { code: 'CORRUPT' })
  owner.close()
  await assert.rejects(unlock(PASSWORD), { code: 'CORRUPT' })
})
