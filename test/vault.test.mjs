import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { deviceAvailable } from '../src/passkey.mjs'
import { create, exists, hasDeviceUnlock, originalRevision, repairPhotos, restore, unlock, unlockAfterReload, unlockWithDevice, validate } from '../src/vault.mjs'
import { archiveRetakes, emptyJournal, removeHistoryPhoto, removeSession, sorted, writer } from '../src/shared.mjs'
import { accountSlot, recoverySlot, vaultDatabase } from '../src/accounts.mjs'
import { checkpoint, initialCheckpoint } from '../src/journal-sync-state.mjs'
import { reconcileJournal } from '../src/journal-sync-engine.mjs'
import { sha256 } from '../src/cloud.mjs'
import { previewMerge } from '../src/drive-merge.mjs'
import { initialBackup } from './fixtures/hair-stills-backups.mjs'
import { earlierBackup, earlierNote, earlierPassword, withPassword } from './fixtures/earlier-journal.mjs'

const PASSWORD = 'Fictional rehearsal only'
// Too short to choose now. Journals from earlier versions can still use it.
const SHORT_PASSWORD = 'sample'
const NEXT_PASSWORD = 'Fictional replacement words'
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

function remote(overrides) {
  return {
    fileId: 'fictional-file_001',
    sha256: 'a1'.repeat(32),
    sourceId: '00000000-0000-4000-8000-000000000003',
    preview: true,
    ...overrides,
  }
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

function journalWithObservations() {
  const state = journal()
  const [original, later] = state.sessions
  const updated = {
    ...original, date: '2024-03-01', condition: 'damp',
    photos: { ...original.photos, front: { id: crypto.randomUUID(), blob: new Blob([SECOND_JPEG_BYTES], { type: 'image/jpeg' }) } },
    observations: [{ metric: '12', view: '', value: 0 }, { metric: '32', view: '', value: 12.5 }],
    events: [{ type: 'cut', note: 'Fictional trim' }],
  }
  later.date = '2024-04-01'
  later.condition = 'wet'
  archiveRetakes(original, updated)
  state.sessions[0] = updated
  state.draft = structuredClone(updated)
  state.prefs.favorites = ['01', '32']
  const report = state.reports[0]
  report.model = 'fictional-model'
  report.findings = [
    { metric: '07', view: 'front', value: 0, photoIds: [original.photos.front.id], comparability: 'single', uncertainty: 'low', issues: [] },
    { metric: '07', view: 'front', value: null, photoIds: [...report.photoIds], comparability: 'unusable', uncertainty: 'high', issues: ['condition'] },
  ]
  return state
}

// The tests exercise the real Web Crypto API. This simulator models only the
// IndexedDB calls used by the vault and checkpoints, including serialized writes and rollback.
function isolatedStorage() {
  const databases = new Map()
  const local = new Map()
  databases.set('hair-stills-vault', local)
  let tail = Promise.resolve()
  const storage = {
    databases, stores: local,
    interruptNextWrite: null,
    open(name) {
      if (!databases.has(name)) databases.set(name, new Map())
      const stores = databases.get(name)
      const request = {}
      setImmediate(() => {
        let closed = false
        request.result = {
          name,
          createObjectStore(name) {
            stores.set(name, new Map())
          },
          close() {
            closed = true
          },
          transaction(names, mode) {
            if (closed) throw new DOMException('Closed', 'InvalidStateError')
            if (typeof names === 'string') names = [names]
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
                  put: (value, key) => schedule(name, 'put', store => {
                    storage.onWrite?.(name, value)
                    store.set(name === 'photos' ? value.key : key, structuredClone(value))
                  }),
                  add: value => schedule(name, 'add', store => {
                    storage.onWrite?.(name, value)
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
    .flatMap(item => [...Object.values(item.photos), ...(item.history ?? []).map(version => version.photo)])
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

test('validates optional fields, historical evidence and missing values', () => {
  validate(journalWithObservations())
  const invalid = [
    state => { state.prefs.favorites = ['01', '01'] },
    state => { state.prefs.favorites = [1] },
    state => { state.sessions[0].observations[0].metric = '1' },
    state => { state.sessions[0].observations[0].view = state.prefs.custom[0].id },
    state => { state.sessions[0].observations[0].value = 1.5 },
    state => { state.sessions[0].observations[1].value = -1 },
    state => { state.sessions[0].observations.push(state.sessions[0].observations[0]) },
    state => { state.sessions[0].events[0].type = 'diagnosis' },
    state => { state.sessions[0].events[0].note = 'x'.repeat(201) },
    state => { state.sessions[0].history[0].date = '2026-02-29' },
    state => { state.sessions[0].history[0].condition = 'invalid' },
    state => { state.sessions[0].history[0].photo = state.sessions[0].photos.front },
    state => { state.sessions[0].history[0].photo.blob = new Blob([JPEG_BYTES], { type: 'image/png' }) },
    state => { state.sessions[0].history = [] },
    state => { state.reports[0].model = ' ' },
    state => { state.reports[0].findings[0].metric = '32' },
    state => { state.reports[0].findings[0].value = 5 },
    state => { state.reports[0].findings[0].photoIds = [state.sessions[0].photos.front.id] },
    state => { state.reports[0].findings[0].view = 'back' },
    state => { state.reports[0].findings[1].photoIds.reverse() },
    state => { state.reports[0].findings[1].value = 4 },
    state => { state.reports[0].findings[1].issues = ['hidden'] },
    state => { state.reports[0].findings[1].uncertainty = 'low' },
    state => { state.reports[0].findings[1].comparability = 'limited' },
    state => { state.reports[0].findings.push(state.reports[0].findings[0]) },
  ]
  for (const invalidate of invalid) {
    const state = journalWithObservations()
    invalidate(state)
    assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
  }
})

test('validates clarified conditions against the exact paired photo evidence', () => {
  const state = journalWithObservations()
  const [earlier, later] = state.sessions
  const [single, pair] = state.reports[0].findings
  later.condition = 'unknown'
  Object.assign(pair, { value: 4, comparability: 'matched', uncertainty: 'low', issues: [] })
  validate(state) // Legacy findings may have unknown evidence and no clarification field.
  pair.clarifiedCondition = 'dry'
  validate(state)

  const invalid = [
    () => { single.clarifiedCondition = 'dry' },
    () => { pair.clarifiedCondition = 'unknown' },
    () => { pair.clarifiedCondition = 'damp' },
    () => { pair.clarifiedCondition = ['dry', 'dry'] },
    () => { pair.clarifiedCondition = undefined },
    () => { later.condition = 'dry' },
    () => { Object.assign(pair, { value: null, comparability: 'unusable', uncertainty: 'high', issues: ['focus'] }) },
  ]
  const originalPair = { ...pair }
  for (const invalidate of invalid) {
    invalidate()
    assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
    delete single.clarifiedCondition
    Object.assign(pair, originalPair)
    later.condition = 'unknown'
  }

  earlier.history[0].condition = 'unknown'
  state.draft.history[0].condition = 'unknown'
  Object.assign(pair, { value: 2, comparability: 'limited', uncertainty: 'moderate', issues: ['lighting'], clarifiedCondition: 'wet' })
  validate(state)
  later.condition = 'wet'
  validate(state)
  later.condition = 'damp'
  assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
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

test('accepts optional quality and Drive references and validates every field', () => {
  const state = journal()
  const saved = state.sessions[1].photos.front
  saved.remote = remote({ fileId: '_' })
  for (const quality of ['compact', 'balanced', 'detail']) {
    state.prefs.quality = quality
    validate(state)
  }
  saved.remote.fileId = 'Z'.repeat(200)
  validate(state)

  const invalidReferences = [
    undefined, null, [], {}, remote({ providerKey: 'fictional' }),
    remote({ fileId: '' }), remote({ fileId: 'Z'.repeat(201) }),
    remote({ fileId: 'folder/file' }), remote({ fileId: 'id\n' }),
    remote({ sha256: 'A1'.repeat(32) }), remote({ sha256: 'a'.repeat(63) }),
    remote({ sha256: 'a'.repeat(64) + '\n' }), remote({ sha256: 'z'.repeat(64) }),
    remote({ sourceId: 'filename.jpg' }), remote({ sourceId: remote().sourceId + '\n' }),
    remote({ preview: 'true' }),
  ]
  const incomplete = remote()
  delete incomplete.preview
  invalidReferences.push(incomplete)
  for (const reference of invalidReferences) {
    saved.remote = reference
    assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
  }
  delete saved.remote
  state.prefs.quality = 'original'
  assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
})

test('rejects mismatched Drive references for a photo ID shared with its draft', () => {
  const state = journal()
  const saved = state.sessions[0].photos.front
  const draft = state.draft.photos.front
  saved.remote = remote()
  for (const reference of [
    remote({ fileId: 'another_file' }), remote({ sha256: 'b'.repeat(64) }),
    remote({ sourceId: crypto.randomUUID() }), remote({ preview: false }),
  ]) {
    draft.remote = reference
    assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
  }
  delete draft.remote
  assert.throws(() => validate(state), { code: 'INVALID_JOURNAL' })
  draft.remote = { ...saved.remote }
  validate(state)
  draft.id = crypto.randomUUID()
  draft.remote.preview = false
  validate(state)
})

test('a committed sync projection excludes draft notes and draft-only photos, preserving full local recovery', async () => {
  const state = journal()
  state.draft.photos.crown = photo()
  const vault = await create(PASSWORD, state)
  const original = vault.revision
  const { blob, revision } = await vault.committedBackup()
  assert.notEqual(revision, original)
  const committed = await vault.readBackup(blob)
  await assertJournal(committed, { ...state, draft: null })
  const full = await vault.backup()
  assert.ok(full.size > blob.size)
  await assertJournal(await vault.readBackup(full), state)
  assert.equal(vault.revision, original)
  vault.close()
  await assert.rejects(vault.committedBackup(), {code:'CLOSED'})
})

// Install a journal as an earlier version would have left it.
async function createEarlier(password, journal, options) {
  const current = globalThis.indexedDB
  isolatedStorage()
  const vault = await create(PASSWORD, journal)
  const backup = await withPassword(await vault.backup(), PASSWORD, password)
  vault.close()
  globalThis.indexedDB = current
  return restore(backup, password, options)
}

test('creates encrypted independent photos, locks, and reopens with the same bytes', async () => {
  const source = journal()
  assert.equal(await exists(), false)
  await assert.rejects(unlock(PASSWORD), { code: 'MISSING' })
  for (const weak of ['x'.repeat(5), SHORT_PASSWORD, 'fourteen chars', 'passwordpassword', 'y'.repeat(257)]) {
    await assert.rejects(create(weak, source), { code: 'PASSWORD' })
  }
  assert.equal(await exists(), false)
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

test('restores a fixed Hair Stills backup with its original password', async () => {
  const saved = session({ front: { id: '00000000-0000-4000-8000-000000000002', blob: jpeg() } })
  saved.id = '00000000-0000-4000-8000-000000000001'
  const expected = {
    sessions: [saved],
    prefs: { views: ['front', 'top', 'crown', 'back'], custom: [], baseline: saved.id },
    draft: null,
    reports: [],
  }
  const restored = await restore(initialBackup, PASSWORD)
  await assertJournal(restored.journal, expected)
  restored.close()

  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, expected)
  await assertJournal(await reopened.readBackup(initialBackup), expected)
  reopened.close()
})

test('round trips retakes and observations and reads an earlier same-journal backup without installing', async () => {
  const state = journalWithObservations()
  const owner = await create(PASSWORD, state)
  const journalId = owner.journalId
  const initialRevision = owner.revision
  assert.match(journalId, /^[0-9a-f]{32}$/)
  const backup = await owner.backup()
  const sourceStorage = storage
  assert.equal(sourceStorage.stores.get('photos').size, 4)
  assert.ok(!Buffer.from(await backup.arrayBuffer()).includes('Fictional trim'))

  const next = structuredClone(state)
  const archived = next.sessions[0].history[0].photo.id
  assert.equal(removeHistoryPhoto(next, next.sessions[0].id, archived), true)
  await owner.save(next)
  assert.equal(owner.journalId, journalId)
  assert.notEqual(owner.revision, initialRevision)
  const savedRevision = owner.revision
  const installed = sourceStorage.stores.get('vault').get('journal')
  const photoKeys = [...sourceStorage.stores.get('photos').keys()]
  assert.equal(photoKeys.length, 3)
  const read = await owner.readBackup(backup)
  await assertJournal(read, state)
  read.prefs.favorites.pop()
  await assertJournal(await owner.readBackup(backup), state)
  await assertJournal(owner.journal, next)
  assert.equal(owner.revision, savedRevision)
  assert.equal(sourceStorage.stores.get('vault').get('journal'), installed)
  assert.deepEqual([...sourceStorage.stores.get('photos').keys()], photoKeys)
  await assert.rejects(owner.readBackup(initialBackup), { code: 'DIFFERENT_JOURNAL' })
  await assert.rejects(owner.readBackup(backup.slice(0, -1)), { code: 'INVALID_BACKUP' })
  const tampered = new Uint8Array(await backup.arrayBuffer())
  tampered[tampered.length - 1] ^= 1
  await assert.rejects(owner.readBackup(new Blob([tampered])), { code: 'CORRUPT' })
  owner.close()
  await assert.rejects(owner.readBackup(backup), { code: 'CLOSED' })

  const destination = isolatedStorage()
  const restored = await restore(backup, PASSWORD)
  assert.equal(restored.journalId, journalId)
  assert.equal(restored.revision, initialRevision)
  await assertJournal(restored.journal, state)
  restored.close()
  await assert.rejects(restore(backup, PASSWORD), { code: 'EXISTS' })
  const reopened = await unlock(PASSWORD)
  assert.equal(reopened.journalId, journalId)
  await assertJournal(reopened.journal, state)
  assert.equal(destination.stores.get('photos').size, 4)
  reopened.close()
})

test('saves and reopens clarified conditions without updating the original photo conditions', async () => {
  const state = journalWithObservations()
  state.sessions[1].condition = 'unknown'
  Object.assign(state.reports[0].findings[1], {
    value: null, comparability: 'unusable', uncertainty: 'high', issues: ['unclear'],
  })
  const owner = await create(PASSWORD, state)
  const next = structuredClone(state)
  Object.assign(next.reports[0].findings[1], {
    value: 4, comparability: 'matched', uncertainty: 'low', issues: [], clarifiedCondition: 'dry',
  })
  await owner.save(next)
  const backup = await owner.backup()
  owner.close()
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, next)
  await assertJournal(await reopened.readBackup(backup), next)
  assert.deepEqual(reopened.journal.sessions, state.sessions)
  reopened.close()
})

test('adding and removing a Drive reference keeps existing local photo objects', async () => {
  const source = journal()
  const vault = await create(PASSWORD, source)
  const original = storage.stores.get('photos')
  const updated = structuredClone(source)
  const saved = updated.sessions[0].photos.front
  const draft = updated.draft.photos.front
  saved.remote = remote({ sourceId: saved.id, preview: false })
  await assert.rejects(vault.save(updated), { code: 'INVALID_JOURNAL' })
  draft.remote = { ...saved.remote, sourceId: 'invalid-source' }
  await assert.rejects(vault.save(updated), { code: 'INVALID_JOURNAL' })
  draft.remote = { ...saved.remote }
  await vault.save(updated)
  assert.deepEqual(storage.stores.get('photos'), original)

  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, updated)
  assert.notEqual(reopened.journal.sessions[0].photos.front.remote, reopened.journal.draft.photos.front.remote)
  reopened.close()

  delete saved.remote
  delete draft.remote
  await vault.save(updated)
  vault.close()
  const removed = await unlock(PASSWORD)
  await assertJournal(removed.journal, source)
  assert.deepEqual(storage.stores.get('photos'), original)
  removed.close()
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

test('rejects different bytes under the same archived ID even at the same size', async () => {
  const state = journalWithObservations()
  const owner = await create(PASSWORD, state)
  const revision = owner.revision
  const next = structuredClone(state)
  const saved = next.sessions[0].history[0].photo
  const changed = new Uint8Array(await saved.blob.arrayBuffer())
  changed[changed.length - 1] ^= 1
  saved.blob = new Blob([changed], { type: 'image/jpeg' })
  next.draft.history[0].photo.blob = saved.blob
  await assert.rejects(owner.save(next), { code: 'INVALID_JOURNAL' })
  assert.equal(owner.revision, revision)
  await assertJournal(await owner.readBackup(await owner.backup()), state)
  owner.close()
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

test('an interruption rolls back photo writes, revision and sync marker and permits retry through the writer', async () => {
  const old = journal()
  const vault = await create(PASSWORD, old)
  const priorMarker = crypto.randomUUID()
  assert.equal(vault.syncMarker, null)
  await vault.save(old, { syncMarker: priorMarker })
  const priorRevision = vault.revision
  const store = writer(vault, vault.journal, () => true)
  const update = structuredClone(old)
  update.sessions[1].photos.front = photo()
  update.reports = []
  const nextMarker = crypto.randomUUID()
  const apply = () => store.update(state => Object.assign(state, update), undefined, { syncMarker: nextMarker })
  storage.interruptNextWrite = 'put'
  await assert.rejects(apply(), { name: 'QuotaExceededError' })
  assert.equal(vault.revision, priorRevision)
  assert.equal(vault.syncMarker, priorMarker)
  await assertJournal(store.get(), old)
  const reopened = await unlock(PASSWORD)
  assert.equal(reopened.revision, priorRevision)
  assert.equal(reopened.syncMarker, priorMarker)
  await assertJournal(reopened.journal, old)
  reopened.close()
  await apply()
  assert.notEqual(vault.revision, priorRevision)
  assert.equal(vault.syncMarker, nextMarker)
  await store.update(state => { state.sessions[1].notes = 'Fictional local edit' })
  update.sessions[1].notes = 'Fictional local edit'
  assert.equal(vault.syncMarker, nextMarker)
  const finalRevision = vault.revision
  vault.close()
  const retried = await unlock(PASSWORD)
  assert.equal(retried.revision, finalRevision)
  assert.equal(retried.syncMarker, nextMarker)
  await assertJournal(retried.journal, update)
  retried.close()
})

test('sync markers stay in local headers and disappear on backup restore', async () => {
  const state = journal()
  const owner = await create(PASSWORD, state)
  const marker = crypto.randomUUID()
  await owner.save(state, { syncMarker: marker })
  const revision = owner.revision
  for (const invalid of [null, '', 'not a UUID', { marker }]) {
    await assert.rejects(owner.save(state, { syncMarker: invalid }), { code: 'INVALID_SYNC_MARKER' })
  }
  assert.equal(owner.revision, revision)
  assert.equal(owner.syncMarker, marker)
  const backup = await owner.backup()
  assert.equal(Buffer.from(await backup.arrayBuffer()).includes(marker), false)
  await assertJournal(await owner.readBackup(backup), state)
  owner.close()
  assert.equal(owner.syncMarker, null)
  isolatedStorage()
  const restored = await restore(backup, PASSWORD)
  assert.equal(restored.revision, revision)
  assert.equal(restored.syncMarker, null)
  await assertJournal(restored.journal, state)
  restored.close()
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

test('round trips a six-character password, Drive references and photo bytes into independent storage', async () => {
  const initial = journal()
  initial.sessions.push(session())
  const owner = await createEarlier(SHORT_PASSWORD, initial)
  const expected = structuredClone(initial)
  const deletedId = expected.sessions.pop().id
  expected.sessions[0].notes = 'Fictional notes after edit'
  expected.prefs.quality = 'detail'
  expected.sessions[0].photos.front.remote = remote()
  expected.draft.photos.front.remote = { ...expected.sessions[0].photos.front.remote }
  expected.sessions[1].photos.front = {
    id: crypto.randomUUID(), blob: new Blob([SECOND_JPEG_BYTES], { type: 'image/jpeg' }),
    remote: remote({ fileId: 'fictional-full-size', preview: false }),
  }
  expected.reports[0].photoIds[1] = expected.sessions[1].photos.front.id
  await owner.save(expected)
  const source = storage
  owner.close()
  await assert.rejects(unlock('short'), { code: 'PASSWORD' })
  const exporting = await unlock(SHORT_PASSWORD)
  await assertJournal(exporting.journal, expected)
  const backup = await exporting.backup()
  assert.ok(!Buffer.from(await backup.arrayBuffer()).includes('fictional-file_001'))
  exporting.close()
  const destination = isolatedStorage()
  assert.notEqual(source, destination)
  assert.equal(await exists(), false)

  await assert.rejects(restore(backup, 'short'), { code: 'PASSWORD' })
  const restored = await restore(backup, SHORT_PASSWORD)
  await assertJournal(restored.journal, expected)
  restored.close()
  assert.equal(await exists(), true)
  await assert.rejects(restore(backup, SHORT_PASSWORD), { code: 'EXISTS' })
  await assert.rejects(create(PASSWORD, emptyJournal()), { code: 'EXISTS' })
  const reopened = await unlock(SHORT_PASSWORD)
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

test('restore detaches backup slices and checks persisted objects before opening a journal', async () => {
  const slices = new WeakSet()
  class Download extends Blob {
    slice(...args) {
      const part = super.slice(...args)
      slices.add(part)
      return part
    }
  }
  const download = new Download([initialBackup])
  let detached = 0
  storage.onWrite = (name, row) => {
    if (!slices.has(row.ciphertext)) detached++
  }
  const restored = await restore(download, PASSWORD)
  assert.equal(detached, 2)
  const revision = restored.revision
  const expected = restored.journal
  restored.close()
  const reopened = await unlock(PASSWORD)
  await assertJournal(reopened.journal, expected)
  reopened.close()

  const destination = isolatedStorage()
  assert.equal(await originalRevision(), null)
  destination.onWrite = (name, row) => {
    if (name === 'photos') row.ciphertext = download.slice(0, row.ciphertext.size)
  }
  await assert.rejects(restore(download, PASSWORD), { code: 'CORRUPT', photoFailure: true })
  assert.equal(await originalRevision(), revision)
  await assert.rejects(unlock(PASSWORD), { code: 'CORRUPT', photoFailure: true })
  destination.onWrite = null
  const repaired = await repairPhotos(PASSWORD, {}, initialBackup)
  await assertJournal(repaired.journal, expected)
  repaired.close()
})

test('legacy encrypted photo read failures are distinct and alternate reads still require authentication', async t => {
  const original = await restore(initialBackup, PASSWORD)
  original.close()
  const [row] = storage.stores.get('photos').values()
  const read = Blob.prototype.arrayBuffer
  t.mock.method(Blob.prototype, 'arrayBuffer', async function () {
    if (this.size === row.ciphertext.size) throw new DOMException('Synthetic failure', 'NotReadableError')
    return read.call(this)
  })
  await assert.rejects(unlock(PASSWORD), { photoFailure: true, message: /could not read/ })
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'FileReader')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'FileReader', descriptor)
    else delete globalThis.FileReader
  })
  let corrupt = false
  globalThis.FileReader = class {
    async readAsArrayBuffer(blob) {
      this.result = await read.call(blob)
      if (corrupt) new Uint8Array(this.result)[0] ^= 1
      this.onload()
    }
  }
  const opened = await unlock(PASSWORD)
  assert.equal(opened.journal.sessions.length, 1)
  opened.close()
  corrupt = true
  await assert.rejects(unlock(PASSWORD), { photoFailure: true, message: /could not be authenticated/ })
})

test('repair uses only matching encrypted rows and preserves the selected writer and its local changes', async t => {
  mockPlatform(t)
  const source = await create(PASSWORD, journalWithObservations())
  const { blob } = await source.committedBackup()
  const options = { slot: await accountSlot('fixture') }
  const owner = await restore(blob, PASSWORD, options)
  const expected = structuredClone(owner.journal)
  expected.sessions[0].notes = 'Unsynced local edit'
  expected.draft = session()
  const marker = crypto.randomUUID()
  await owner.save(expected, { syncMarker: marker })
  const revision = owner.revision
  const privateRow = await owner.sealPrivate('notes', { text: 'Local only' })
  await owner.enableDeviceUnlock(PASSWORD)
  const progress = checkpoint(owner.storageId)
  const saved = await progress.write(null, initialCheckpoint('fixture'))
  const before = await owner.backup()
  owner.close()
  const stores = storage.databases.get(vaultDatabase(options))
  const rows = stores.get('photos')
  const [first, second, third] = rows.values()
  const header = stores.get('vault').get('journal')
  const device = stores.get('vault').get('device-unlock')
  first.ciphertext = blob.slice(0, first.ciphertext.size)
  rows.delete(second.key)
  await assert.rejects(unlock(PASSWORD, options), { photoFailure: true })
  const repaired = await repairPhotos(PASSWORD, options, blob)
  assert.equal(repaired.revision, revision)
  assert.equal(repaired.syncMarker, marker)
  assert.equal(stores.get('photos').get(third.key), third)
  assert.equal(stores.get('vault').get('journal'), header)
  assert.equal(stores.get('vault').get('device-unlock'), device)
  assert.deepEqual(await progress.read(), saved)
  assert.deepEqual(await repaired.openPrivate('notes', privateRow), { text: 'Local only' })
  assert.deepEqual(await (await repaired.backup()).arrayBuffer(), await before.arrayBuffer())
  repaired.close()
  const deviceOpen = await unlockWithDevice(options)
  await assertJournal(deviceOpen.journal, expected)
  deviceOpen.close()
  const validRows = stores.get('photos')
  const again = await repairPhotos(PASSWORD, options, blob)
  await assertJournal(again.journal, expected)
  assert.equal(stores.get('photos'), validRows)
  again.close()
  await assertJournal(await source.readBackup(blob), { ...source.journal, draft: null })
  source.close()
})

test('repair refuses incomplete matches, wrong credentials, other journals and invalid source bytes without writes', async () => {
  const owner = await create(PASSWORD, journal())
  const partial = await owner.backup()
  const next = structuredClone(owner.journal)
  next.sessions.push(session())
  await owner.save(next)
  const full = await owner.backup()
  const bytes = new Uint8Array(await full.arrayBuffer())
  bytes[bytes.length - 1] ^= 1
  owner.close()
  const photos = storage.stores.get('photos')
  const [first, second] = photos.values()
  first.ciphertext = second.ciphertext
  await assert.rejects(repairPhotos(SHORT_PASSWORD, {}, full), { code: 'AUTH' })
  await assert.rejects(repairPhotos(PASSWORD, {}, initialBackup), { code: 'DIFFERENT_JOURNAL' })
  await assert.rejects(repairPhotos(PASSWORD, {}, new Blob([bytes])), { code: 'CORRUPT' })
  photos.delete([...photos.keys()].at(-1))
  await assert.rejects(repairPhotos(PASSWORD, {}, partial), { code: 'CORRUPT', message: /every affected photo/ })
  assert.equal(storage.stores.get('photos'), photos)
  const stop = new AbortController()
  storage.onWrite = () => stop.abort()
  await assert.rejects(repairPhotos(PASSWORD, {}, full, stop.signal), { name: 'AbortError' })
  assert.equal(storage.stores.get('photos'), photos)
  storage.onWrite = () => { storage.interruptNextWrite = 'put' }
  await assert.rejects(repairPhotos(PASSWORD, {}, full), { name: 'QuotaExceededError' })
  assert.equal(storage.stores.get('photos'), photos)
})

test('repair stops after either a competing save or another completed repair', async t => {
  const owner = await create(PASSWORD, journal())
  const backup = await owner.backup()
  const [first, second] = storage.stores.get('photos').values()
  first.ciphertext = second.ciphertext
  for (const action of ['save', 'repair']) {
    const started = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const derive = crypto.subtle.deriveKey.bind(crypto.subtle)
    const hold = t.mock.method(crypto.subtle, 'deriveKey', async (...args) => {
      started.resolve()
      await resume.promise
      return derive(...args)
    }, { times: 1 })
    const pending = repairPhotos(PASSWORD, {}, backup)
    await started.promise
    hold.mock.restore()
    try {
      if (action === 'save') await owner.save(owner.journal)
      else (await repairPhotos(PASSWORD, {}, backup)).close()
    } finally {
      resume.resolve()
    }
    const current = storage.stores.get('photos')
    await assert.rejects(pending, { code: 'CONFLICT' })
    assert.equal(storage.stores.get('photos'), current)
  }
  owner.close()
})

test('account slots isolate journals, checkpoint IDs and photo objects without claiming the default', async () => {
  const first = { slot: await accountSlot('fictional-id_01') }
  const second = { slot: await accountSlot('fictional-id_02') }
  assert.equal(first.slot, await accountSlot('fictional-id_01'))
  assert.notEqual(first.slot, second.slot)
  for (const id of [null, '', 'fictional@example.invalid', ' leading', [], 'x'.repeat(129)]) {
    await assert.rejects(accountSlot(id))
  }
  for (const options of [first.slot, { accountId: 'a' }, { slot: undefined }, { slot: '' }, { slot: 'local' }]) {
    await assert.rejects(exists(options))
  }
  const local = await create(PASSWORD, journal())
  const expected = journalWithObservations()
  const secret = 'Fictional account password'
  const source = await create(secret, expected, first)
  assert.equal(local.storageId, local.journalId)
  assert.notEqual(source.journalId, local.journalId)
  assert.equal(await exists(second), false)
  await assert.rejects(unlock(secret, second), { code: 'MISSING' })
  const bytes = await source.backup()
  const destination = { slot: await recoverySlot('fictional-id_01') }
  const recovered = await restore(bytes, secret, destination)
  assert.notEqual(recovered.storageId, source.storageId)
  assert.notEqual(destination.slot, await recoverySlot('fictional-id_02'))
  await assertJournal(recovered.journal, expected)
  recovered.close()
  await assert.rejects(restore(bytes, secret, destination), { code: 'EXISTS' })
  const copy = await restore(bytes, secret, second)
  assert.equal(copy.journalId, source.journalId)
  assert.notEqual(copy.storageId, source.storageId)
  const sealed = await source.sealPrivate('chats/one', { answer: 'fictional' })
  assert.deepEqual(await source.openPrivate('chats/one', sealed), { answer: 'fictional' })
  await assert.rejects(source.openPrivate('activity/one', sealed))
  await assert.rejects(copy.openPrivate('chats/one', sealed))
  assert.deepEqual(await (await source.backup()).arrayBuffer(), await bytes.arrayBuffer())
  assert.equal(copy.revision, source.revision)
  copy.close()
  const reopened = await unlock(secret, second)
  await assertJournal(reopened.journal, expected)
  await assert.rejects(restore(bytes, secret, second), { code: 'EXISTS' })
  await reopened.save(emptyJournal())
  await assertJournal((await unlock(secret, first)).journal, expected)
  await assertJournal((await unlock(PASSWORD)).journal, local.journal)
  assert.ok([...storage.databases.keys()].every(name => !name.includes('fictional-id')))
})

function mockPlatform(t) {
  const id = crypto.getRandomValues(new Uint8Array(16))
  const output = crypto.getRandomValues(new Uint8Array(32))
  const platform = {
    enabled: true, flags: 5, output, id, creates: 0, gets: 0,
    async create({ publicKey }) {
      this.creates++
      this.creation = publicKey
      return {
        type: 'public-key', rawId: id.buffer.slice(0),
        getClientExtensionResults: () => ({ prf: { enabled: this.enabled } }),
      }
    },
    async get({ publicKey }) {
      this.gets++
      this.request = publicKey
      await this.beforeGet?.()
      const auth = new Uint8Array(37)
      auth[32] = this.flags
      return {
        type: 'public-key', rawId: this.id.buffer.slice(0),
        response: { authenticatorData: auth.buffer },
        getClientExtensionResults: () => ({ prf: { results: { first: this.output?.buffer.slice(0) } } }),
      }
    },
  }
  for (const [name, value] of Object.entries({
    isSecureContext: true,
    PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => true },
    navigator: { credentials: platform },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  return platform
}

test('explicit device setup and local revocation leave journal, backup and manual access intact', async t => {
  const platform = mockPlatform(t)
  const expected = journalWithObservations()
  const password = 'Fictional device password'
  const owner = await create(password, expected)
  const before = await owner.backup()
  assert.equal(await deviceAvailable(), true)
  assert.equal(await hasDeviceUnlock(), false)
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  await assert.rejects(owner.enableDeviceUnlock(PASSWORD), { code: 'AUTH' })
  assert.equal(platform.creates, 0)
  await owner.enableDeviceUnlock(password)
  assert.equal(platform.creates, 1)
  assert.equal(platform.gets, 1)
  assert.equal(platform.creation.authenticatorSelection.userVerification, 'required')
  assert.equal(platform.creation.authenticatorSelection.authenticatorAttachment, 'platform')
  assert.equal(platform.request.userVerification, 'required')
  assert.deepEqual(platform.request.allowCredentials[0].id, platform.id)
  assert.equal(platform.request.extensions.prf.eval.first.length, 32)
  assert.equal(await hasDeviceUnlock(), true)
  const local = storage.stores.get('vault')
  const record = local.get('device-unlock')
  assert.deepEqual(Object.keys(record).sort(), ['id', 'input', 'iv', 'revision', 'version', 'wrapped'])
  assert.equal(record.wrapped.byteLength, 48)
  const backup = await owner.backup()
  assert.ok(Buffer.from(await before.arrayBuffer()).equals(Buffer.from(await backup.arrayBuffer())))
  for (const bytes of [Buffer.from(await backup.arrayBuffer()), Buffer.from(record.wrapped),
    Buffer.from(JSON.stringify([record, platform.creation, platform.request]))]) {
    assert.ok(!bytes.includes(password) && !bytes.includes(platform.output))
  }
  await assert.rejects(owner.enableDeviceUnlock(password), { code: 'CONFLICT' })
  owner.close()
  const reopened = await unlockWithDevice()
  await assertJournal(reopened.journal, expected)
  const marker = crypto.randomUUID()
  await reopened.save(emptyJournal(), { syncMarker: marker })
  reopened.close()
  const current = await unlockWithDevice()
  assert.equal(current.syncMarker, marker)
  await assert.rejects(current.revokeDeviceUnlock(PASSWORD), { code: 'AUTH' })
  assert.equal(await hasDeviceUnlock(), true)
  await current.revokeDeviceUnlock(password)
  current.close()
  assert.deepEqual(Object.keys(storage.stores.get('vault').get('device-unlock')), ['revision'])
  assert.equal(await hasDeviceUnlock(), false)
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  const fallback = await unlock(password)
  await assertJournal(fallback.journal, emptyJournal())
  assert.equal(platform.creates, 1)
  assert.equal(platform.gets, 3)
  isolatedStorage()
  const restored = await restore(backup, password)
  assert.equal(await hasDeviceUnlock(), false)
  await assertJournal(restored.journal, expected)
})

test('missing PRF, cancellation, invalid verification and failed writes never install access', async t => {
  const platform = mockPlatform(t)
  const owner = await createEarlier(SHORT_PASSWORD, emptyJournal())
  for (const [patch, code] of [
    [{ enabled: false }, 'DEVICE'],
    [{ flags: 1 }, 'DEVICE_CANCELED'],
    [{ flags: 4 }, 'DEVICE_CANCELED'],
    [{ output: undefined }, 'DEVICE'],
    [{ output: new Uint8Array(31) }, 'DEVICE'],
    [{ id: new Uint8Array(8) }, 'DEVICE_CANCELED'],
    [{ beforeGet() { throw Error('Synthetic credential error') } }, 'DEVICE_CANCELED'],
  ]) {
    const original = { ...platform }
    Object.assign(platform, patch)
    await assert.rejects(owner.enableDeviceUnlock(SHORT_PASSWORD), error =>
      error.code === code && !error.message.includes('Synthetic'))
    assert.equal(await hasDeviceUnlock(), false)
    Object.assign(platform, { beforeGet: null }, original)
  }
  storage.interruptNextWrite = 'put'
  await assert.rejects(owner.enableDeviceUnlock(SHORT_PASSWORD), { name: 'QuotaExceededError' })
  assert.equal(await hasDeviceUnlock(), false)
  await owner.enableDeviceUnlock(SHORT_PASSWORD)
  storage.interruptNextWrite = 'put'
  await assert.rejects(owner.revokeDeviceUnlock(SHORT_PASSWORD), { name: 'QuotaExceededError' })
  assert.equal(await hasDeviceUnlock(), true)
  const original = platform.output
  platform.output = crypto.getRandomValues(new Uint8Array(32))
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  platform.output = original
  await unlockWithDevice()
  await unlock(SHORT_PASSWORD)
})

test('device key is bound to slot, journal and authenticated record even with identical PRF output', async t => {
  mockPlatform(t)
  const owner = await create(PASSWORD, journal())
  await owner.enableDeviceUnlock(PASSWORD)
  const record = storage.stores.get('vault').get('device-unlock')
  const options = { slot: await accountSlot('fictional-03') }
  await restore(await owner.backup(), PASSWORD, options)
  assert.equal(await hasDeviceUnlock(options), false)
  const account = [...storage.databases.values()].at(-1)
  account.get('vault').set('device-unlock', structuredClone(record))
  await assert.rejects(unlockWithDevice(options), { code: 'DEVICE' })
  new Uint8Array(record.wrapped)[0] ^= 1
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  new Uint8Array(record.wrapped)[0] ^= 1
  const replacement = isolatedStorage()
  await create(PASSWORD, emptyJournal())
  replacement.stores.get('vault').set('device-unlock', structuredClone(record))
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  await unlock(PASSWORD)
})

test('closing, aborting and concurrent revocation invalidate pending device operations', async t => {
  const platform = mockPlatform(t)
  const owner = await create(PASSWORD, journal())
  const other = await unlock(PASSWORD)
  platform.beforeGet = () => owner.close()
  await assert.rejects(owner.enableDeviceUnlock(PASSWORD), { name: 'AbortError' })
  assert.equal(await hasDeviceUnlock(), false)
  platform.beforeGet = () => other.revokeDeviceUnlock(PASSWORD)
  await assert.rejects(other.enableDeviceUnlock(PASSWORD), { code: 'CONFLICT' })
  assert.equal(await hasDeviceUnlock(), false)
  platform.beforeGet = null
  await other.enableDeviceUnlock(PASSWORD)
  const controller = new AbortController()
  platform.beforeGet = () => controller.abort()
  await assert.rejects(unlockWithDevice({ signal: controller.signal }), { name: 'AbortError' })
  platform.beforeGet = () => other.revokeDeviceUnlock(PASSWORD)
  await assert.rejects(unlockWithDevice(), { code: 'CONFLICT' })
  assert.equal(await hasDeviceUnlock(), false)
  await unlock(PASSWORD)
})

test('dispatch starts only on the current durable revision and an active signal',async()=>{
  const local=await create(PASSWORD,journal())
  const other=await unlock(PASSWORD)
  const active=new AbortController()
  let starts=0
  const dispatch=()=>local.withCurrentForDispatch(local.revision,active.signal,()=>{starts++})
  await dispatch()
  await other.save(emptyJournal())
  await assert.rejects(dispatch(),{code:'CONFLICT'})
  active.abort()
  await assert.rejects(dispatch(),{name:'AbortError'})
  assert.equal(starts,1)
  local.close()
  other.close()
})

test('a password copy preserves the original hyphenated password, drafts and backups', async () => {
  const original = 'TEST-TEST-TEST-TEST-TEST-TEST-TEST-TEST'
  const state = journal()
  const source = await createEarlier(original, state)
  const before = await source.backup()
  const originalId = source.journalId
  for (const weak of ['short', SHORT_PASSWORD, 'fourteen chars']) await assert.rejects(source.passwordCopy(weak), { code: 'PASSWORD' })
  const copy = await source.passwordCopy(PASSWORD)
  assert.deepEqual(await before.arrayBuffer(), await (await source.backup()).arrayBuffer())
  await assert.rejects(source.readBackup(copy), { code: 'DIFFERENT_JOURNAL' })
  source.close()
  await assert.rejects(unlock(PASSWORD), { code: 'AUTH' })
  await assert.rejects(unlock(original.replaceAll('-', '')), { code: 'AUTH' })
  await assert.rejects(unlock(original.toLowerCase()), { code: 'AUTH' })
  const reopened = await unlock(original)
  await assertJournal(reopened.journal, state)
  reopened.close()
  storage = isolatedStorage()
  const originalBackup = await restore(before, original)
  await assertJournal(originalBackup.journal, state)
  originalBackup.close()
  storage = isolatedStorage()
  await assert.rejects(restore(copy, original), { code: 'AUTH' })
  const restored = await restore(copy, PASSWORD)
  assert.notEqual(restored.journalId, originalId)
  await assertJournal(restored.journal, state)
  restored.close()
})

test('a canceled or stale password copy cannot complete', async () => {
  const source = await create(PASSWORD, journal())
  const stop = new AbortController()
  const copy = source.passwordCopy(NEXT_PASSWORD, { signal: stop.signal })
  stop.abort()
  await assert.rejects(copy, { name: 'AbortError' })
  const other = await unlock(PASSWORD)
  await other.save(journal())
  await assert.rejects(source.passwordCopy(NEXT_PASSWORD), { code: 'CONFLICT' })
  other.close()
  source.close()
})

async function mergeFixture() {
  const connection = { accountId: 'fixture-merge', email: 'merge@example.invalid', expires: Date.now() + 600_000 }
  const target = { slot: await accountSlot(connection.accountId) }
  const local = journalWithObservations()
  const remote = journal()
  remote.draft = null
  remote.sessions[0].date = local.sessions[0].date
  const deleted = session()
  const source = await create(PASSWORD, { ...local, sessions: [...local.sessions, deleted] })
  const edited = structuredClone(source.journal)
  removeSession(edited, deleted.id)
  edited.draft.notes = local.draft.notes = 'Unfinished changes stay here'
  await source.save(edited)
  const device = await createEarlier(SHORT_PASSWORD, remote, { slot: await accountSlot('fixture-second-device') })
  const blob = await device.backup()
  const file = {
    id: 'first', journalId: device.journalId, revision: device.revision, parents: [],
    created: Date.now(), size: blob.size, sha256: await sha256(blob),
  }
  device.close()
  const versions = [file]
  const data = new Map([[file.id, blob]])
  const api = {
    checkFolder: async ({ known }) => {
      assert.ok(!known || known === 'fixture-parent')
      return { id: 'fixture-parent' }
    },
    listJournals: async () => [...versions],
    journalFile: async id => versions.find(item => item.id === id),
    downloadJournal: async item => data.get(item.id),
    reserveJournalId: async () => 'next-' + versions.length,
    publishJournal: (record, bytes, dispatch) => dispatch(() => {
      assert.equal(data.has(record.id), false)
      versions.push(record)
      data.set(record.id, bytes)
      return record
    }, true),
  }
  const signal = new AbortController().signal
  const ctx = {
    vault: source, get: () => source.journal, assertCurrent: () => source.assertCurrent(),
    drive: { connection }, sync: { read: () => ({ enabled: false }) },
  }
  const preview = (password = SHORT_PASSWORD, progress = checkpoint) =>
    previewMerge(ctx, api, versions.at(-1), password, signal, { checkpoint: progress })
  async function sync(vault) {
    const persistence = checkpoint(vault.storageId)
    return reconcileJournal({
      vault, api, persistence, signal, store: writer(vault, vault.journal, () => true),
      state: await persistence.read(), progress() {}, onRemoteChange() {},
    })
  }
  async function checkOriginals() {
    const original = await unlock(PASSWORD)
    await assertJournal(original.journal, local)
    original.close()
    assert.equal(await checkpoint(source.storageId).read(), null)
    assert.equal(await sha256(data.get(file.id)), file.sha256)
    await assertJournal(await source.readBackup(await source.backup()), local)
  }
  return { ctx, preview, sync, target, local, remote, versions, data, checkOriginals }
}

test('merge keeps both passwords scoped to their journals and appends one restorable Drive version', async () => {
  const { preview, sync, target, local, remote, versions, data, checkOriginals } = await mergeFixture()
  const expected = structuredClone(remote)
  expected.sessions.push(...sorted(local))
  expected.reports.push(...local.reports)
  expected.prefs.custom.push(...local.prefs.custom)
  expected.prefs.favorites = local.prefs.favorites
  const plan = await preview()
  assert.equal(plan.addedSessions, 2)
  assert.equal(plan.addedReports, 1)
  assert.equal(plan.duplicates, 0)
  assert.equal(plan.driveCount, 2)
  assert.equal(plan.total, 4)
  assert.equal(await exists(target), false)
  const { vault, options } = await plan.commit()
  plan.close()
  assert.deepEqual(options, target)
  assert.equal(vault.journalId, versions[0].journalId)
  assert.equal((await checkpoint(vault.storageId).read()).publisherId, 'fixture-parent')
  assert.equal(versions.length, 1)
  await assertJournal(vault.journal, expected)
  vault.close()
  await assert.rejects(unlock(PASSWORD, target), { code: 'AUTH' })
  const reopened = await unlock(SHORT_PASSWORD, target)
  await assertJournal(reopened.journal, expected)
  assert.equal((await sync(reopened)).kind, 'synced')
  reopened.close()
  assert.equal(versions.length, 2)
  assert.deepEqual(versions[1].parents, [versions[0].id])
  assert.equal(versions[1].size, plan.bytes)
  const repeat = await preview()
  assert.equal(repeat.addedSessions, 0)
  assert.equal(repeat.addedReports, 0)
  assert.equal(repeat.duplicates, 3)
  const again = await repeat.commit()
  await assertJournal(again.vault.journal, expected)
  assert.equal((await sync(again.vault)).kind, 'synced')
  assert.equal(versions.length, 2)
  again.vault.close()
  await checkOriginals()

  // Restore from the uploaded bytes alone on an empty offline device.
  isolatedStorage()
  const backup = data.get(versions[1].id)
  const installed = await restore(backup, SHORT_PASSWORD)
  installed.close()
  await assert.rejects(restore(backup, SHORT_PASSWORD), { code: 'EXISTS' })
  const offline = await unlock(SHORT_PASSWORD)
  await assertJournal(offline.journal, expected)
  offline.close()
})

test('wrong password, cancel and a changed Drive head leave both original journals intact', async () => {
  const { preview, target, checkOriginals, versions } = await mergeFixture()
  await assert.rejects(preview(PASSWORD), { code: 'AUTH' })
  const canceled = await preview()
  canceled.close()
  await assert.rejects(canceled.commit(), { code: 'MERGE_CONFLICT' })
  const reviewed = await preview()
  versions.push({ ...versions[0], id: 'newer', revision: crypto.randomUUID(), parents: [versions[0].id] })
  await assert.rejects(reviewed.commit(), { code: 'MERGE_CONFLICT' })
  reviewed.close()
  assert.equal(await exists(target), false)
  await checkOriginals()
})

test('a full destination cannot erase the source or Drive copy, and retry preserves the draft', async () => {
  const { preview, checkOriginals, versions } = await mergeFixture()
  const plan = await preview()
  storage.interruptNextWrite = 'add'
  await assert.rejects(plan.commit(), { name: 'QuotaExceededError' })
  plan.close()
  assert.equal(storage.interruptNextWrite, null)
  await checkOriginals()
  const retry = await preview()
  const { vault } = await retry.commit()
  assert.equal(vault.journal.sessions.length, 4)
  assert.equal(vault.journal.draft, null)
  vault.close()
  assert.equal(versions.length, 1)
  await checkOriginals()
})

test('a destination draft cannot quietly attach to an incoming check-in and never leaves the browser', async () => {
  const { preview, sync, target, local, data, versions, checkOriginals } = await mergeFixture()
  const existing = await restore(data.get('first'), SHORT_PASSWORD, target)
  await existing.save({ ...existing.journal, draft: { ...session(), id: local.sessions[0].id } })
  await assert.rejects(preview(), { code: 'MERGE_CONFLICT' })
  await existing.assertCurrent()
  const draft = session()
  await existing.save({ ...existing.journal, draft })
  existing.close()
  const plan = await preview()
  const { vault } = await plan.commit()
  assert.deepEqual(vault.journal.draft, draft)
  assert.equal((await sync(vault)).kind, 'synced')
  const uploaded = await vault.readBackup(data.get(versions.at(-1).id))
  await assertJournal(uploaded, { ...vault.journal, draft: null })
  vault.close()
  const reopened = await unlock(SHORT_PASSWORD, target)
  assert.deepEqual(reopened.journal.draft, draft)
  reopened.close()
  await checkOriginals()
})

test('a different account or another tab editing the source invalidates the reviewed merge', async () => {
  const { preview, ctx, target, versions } = await mergeFixture()
  const account = ctx.drive.connection
  const switched = await preview()
  ctx.drive.connection = { ...account, accountId: 'other' }
  await assert.rejects(switched.commit(), { code: 'MERGE_CONFLICT' })
  switched.close()
  ctx.drive.connection = account
  const stale = await preview()
  const other = await unlock(PASSWORD)
  const next = structuredClone(other.journal)
  next.sessions[0].notes = 'Newer offline observation'
  await other.save(next)
  await assert.rejects(stale.commit(), { code: 'CONFLICT' })
  stale.close()
  assert.equal(await exists(target), false)
  assert.equal(versions.length, 1)
  await other.assertCurrent()
  await assertJournal(other.journal, next)
  other.close()
})

async function interruptedActivation(existing) {
  const { preview, sync, target, checkOriginals, versions, data, ctx } = await mergeFixture()
  if (existing) {
    const destination = await restore(data.get('first'), SHORT_PASSWORD, target)
    const state = initialCheckpoint(ctx.drive.connection.accountId, 'first', destination.revision)
    await checkpoint(destination.storageId).write(null, state)
    destination.close()
  }
  const interrupted = await preview(SHORT_PASSWORD, id => {
    const progress = checkpoint(id)
    return {
      read: progress.read,
      write(previous, next, ...args) {
        if (next.enabled) throw new Error('Simulated interruption')
        return progress.write(previous, next, ...args)
      },
    }
  })
  await assert.rejects(interrupted.commit(), /Simulated interruption/)
  await checkOriginals()
  const saved = await unlock(SHORT_PASSWORD, target)
  const progress = await checkpoint(saved.storageId).read()
  assert.equal(progress.head, 'first')
  assert.equal(progress.enabled, false)
  assert.equal(saved.journal.sessions.length, 4)
  const revision = saved.revision
  saved.close()

  const retry = await preview()
  const { vault } = await retry.commit()
  assert.equal(vault.revision, revision)
  assert.equal((await sync(vault)).kind, 'synced')
  assert.equal(versions.length, 2)
  assert.deepEqual(versions[1].parents, ['first'])
  vault.close()
  await checkOriginals()
}

test('an interrupted merge into a new target resumes with the exact union and original Drive parent',
  () => interruptedActivation(false))
test('an interrupted merge pauses an enabled target until the saved union can be verified and retried',
  () => interruptedActivation(true))

test('password change checks the current credential and rejects invalid or unchanged passwords', async () => {
  const vault = await create(PASSWORD, journal())
  const before = await vault.backup()
  const change = (newPassword, currentPassword = PASSWORD) => vault.changePassword({ currentPassword, newPassword })
  for (const invalid of ['', 'short', SHORT_PASSWORD, 'fourteen chars', 'passwordpassword', '      ', 'x'.repeat(257), 'example\ud800', PASSWORD]) {
    await assert.rejects(change(invalid), { code: 'PASSWORD' })
  }
  await assert.rejects(vault.changePassword({ currentPassword: PASSWORD, newPassword: SHORT_PASSWORD, adopt: true }), TypeError)
  await assert.rejects(change(NEXT_PASSWORD, 'Wrong fictional password'), { code: 'AUTH' })
  await assert.rejects(vault.changePassword({ useDevice: true, newPassword: NEXT_PASSWORD }), { code: 'DEVICE' })
  assert.deepEqual(await (await vault.backup()).bytes(), await before.bytes())
  await assert.rejects(unlock(NEXT_PASSWORD), { code: 'AUTH' })
  vault.close()
})

test('a journal from an earlier version keeps its 6-character password until its owner chooses a longer one', async t => {
  mockPlatform(t)
  const restored = await restore(earlierBackup(), earlierPassword)
  const { journalId } = restored
  assert.equal(restored.journal.sessions[0].notes, earlierNote)
  restored.close()
  const vault = await unlock(earlierPassword)
  const saved = structuredClone(vault.journal)
  await assertJournal(await vault.readBackup(earlierBackup()), saved)
  await vault.enableDeviceUnlock(earlierPassword)
  await vault.revokeDeviceUnlock(earlierPassword)
  const change = newPassword => vault.changePassword({ currentPassword: earlierPassword, newPassword })
  await assert.rejects(change('sample2'), { code: 'PASSWORD' })
  await change(NEXT_PASSWORD)
  vault.close()
  await assert.rejects(unlock(earlierPassword), { code: 'AUTH' })
  const changed = await unlock(NEXT_PASSWORD)
  assert.equal(changed.journalId, journalId)
  await assertJournal(changed.journal, saved)
  changed.close()
  isolatedStorage()
  await assertJournal((await restore(earlierBackup(), earlierPassword)).journal, saved)
})

test('repeated password changes preserve journal identity, evidence and private records without exporting old keys', async () => {
  const options = { slot: await accountSlot('fixture-rotation') }
  const expected = journalWithObservations()
  expected.draft.photos.crown = photo()
  const owner = await create(PASSWORD, expected, options)
  const marker = crypto.randomUUID()
  await owner.save(expected, { syncMarker: marker })
  const { storageId, journalId, revision } = owner
  const original = await owner.backup()
  const ancestor = await owner.committedBackup()
  const firstPrivate = await owner.sealPrivate('chats/first', { example: 'before' })
  const stale = await unlock(PASSWORD, options)
  await owner.changePassword({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
  assert.notEqual(owner.revision, revision)
  assert.equal(owner.storageId, storageId)
  assert.equal(owner.journalId, journalId)
  assert.equal(owner.syncMarker, marker)
  await assertJournal(owner.journal, expected)
  await assert.rejects(stale.assertCurrent(), { code: 'CONFLICT' })
  await assert.rejects(stale.save(emptyJournal()), { code: 'CONFLICT' })
  stale.close()
  await assert.rejects(unlock(PASSWORD, options), { code: 'AUTH' })
  assert.deepEqual(await owner.openPrivate('chats/first', firstPrivate), { example: 'before' })
  const next = structuredClone(expected)
  next.draft.notes = 'Fictional edit after unlock'
  next.sessions.push(session())
  await owner.save(next)
  const secondPrivate = await owner.sealPrivate('chats/second', { example: 'after' })
  owner.close()

  const intermediate = await unlock(NEXT_PASSWORD, options)
  const latest = 'Fictional replacement password'
  await intermediate.changePassword({ currentPassword: NEXT_PASSWORD, newPassword: latest })
  intermediate.close()
  await assert.rejects(unlock(NEXT_PASSWORD, options), { code: 'AUTH' })
  const current = await unlock(latest, options)
  assert.equal(current.storageId, storageId)
  assert.equal(current.journalId, journalId)
  await assertJournal(current.journal, next)
  assert.deepEqual(await current.openPrivate('chats/first', firstPrivate), { example: 'before' })
  assert.deepEqual(await current.openPrivate('chats/second', secondPrivate), { example: 'after' })
  await assert.rejects(current.openPrivate('chats/second', firstPrivate))
  await assert.rejects(current.readBackup(ancestor.blob), { code: 'AUTH' })
  await assertJournal(await current.readAncestor(ancestor.blob), { ...expected, draft: null })
  const backup = await current.backup()
  const committed = await current.committedBackup()
  await assertJournal(await current.readBackup(committed.blob), { ...next, draft: null })
  current.close()

  // Reuse the very same slot in an empty browser. Slot binding alone cannot
  // account for a failure to read old private records in this environment.
  isolatedStorage()
  await assert.rejects(restore(original, latest, options), { code: 'AUTH' })
  await assert.rejects(restore(backup, PASSWORD, options), { code: 'AUTH' })
  const restored = await restore(backup, latest, options)
  assert.equal(restored.storageId, storageId)
  await assertJournal(restored.journal, next)
  await assert.rejects(restored.openPrivate('chats/first', firstPrivate))
  await assert.rejects(restored.openPrivate('chats/second', secondPrivate))
  await assert.rejects(restored.readAncestor(ancestor.blob), { code: 'AUTH' })
  restored.close()
  const old = await restore(original, PASSWORD)
  await assertJournal(old.journal, expected)
  old.close()
})

test('device password reset requires fresh verification even after device unlock and removes the old shortcut', async t => {
  const platform = mockPlatform(t)
  const expected = journalWithObservations()
  const owner = await create(PASSWORD, expected)
  const privateBlob = await owner.sealPrivate('chats/first', { example: 'before' })
  await owner.enableDeviceUnlock(PASSWORD)
  owner.close()
  const vault = await unlockWithDevice()
  const before = await vault.backup()
  const reset = (newPassword = NEXT_PASSWORD, signal) => vault.changePassword({ useDevice: true, newPassword, signal })
  const initial = platform.gets
  platform.beforeGet = () => { throw new DOMException('Canceled', 'NotAllowedError') }
  await assert.rejects(reset(), { code: 'DEVICE_CANCELED' })
  assert.equal(platform.gets, initial + 1)
  const controller = new AbortController()
  platform.beforeGet = () => controller.abort()
  await assert.rejects(reset(NEXT_PASSWORD, controller.signal), { name: 'AbortError' })
  platform.beforeGet = null
  platform.flags = 1
  await assert.rejects(reset(), { code: 'DEVICE_CANCELED' })
  platform.flags = 5
  await assert.rejects(reset(PASSWORD), { code: 'PASSWORD' })
  assert.equal(await hasDeviceUnlock(), true)
  assert.deepEqual(await (await vault.backup()).bytes(), await before.bytes())
  const count = platform.gets
  assert.equal((await reset()).deviceRemoved, true)
  assert.equal(platform.gets, count + 1)
  assert.equal(platform.request.userVerification, 'required')
  assert.deepEqual(platform.request.allowCredentials[0].id, platform.id)
  assert.equal(await vault.hasDeviceUnlock(), false)
  vault.close()
  await assert.rejects(unlockWithDevice(), { code: 'DEVICE' })
  await assert.rejects(unlock(PASSWORD), { code: 'AUTH' })
  const reopened = await unlock(NEXT_PASSWORD)
  await assertJournal(reopened.journal, expected)
  await reopened.enableDeviceUnlock(NEXT_PASSWORD)
  reopened.close()
  const enrolled = await unlockWithDevice()
  await assertJournal(enrolled.journal, expected)
  assert.deepEqual(await enrolled.openPrivate('chats/first', privateBlob), { example: 'before' })
  enrolled.close()
})

test('password change rolls back photo, private and device access together when storage fills', async t => {
  mockPlatform(t)
  const expected = journalWithObservations()
  const vault = await create(PASSWORD, expected)
  await vault.enableDeviceUnlock(PASSWORD)
  const privateBlob = await vault.sealPrivate('activity/one', { kind: 'fixture' })
  const before = await vault.backup()
  const change = () => vault.changePassword({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
  storage.interruptNextWrite = 'put'
  await assert.rejects(change(), { name: 'QuotaExceededError' })
  assert.equal(storage.interruptNextWrite, null)
  assert.deepEqual(await (await vault.backup()).bytes(), await before.bytes())
  await assert.rejects(unlock(NEXT_PASSWORD), { code: 'AUTH' })
  for (const restored of [await unlock(PASSWORD), await unlockWithDevice()]) {
    await assertJournal(restored.journal, expected)
    assert.deepEqual(await restored.openPrivate('activity/one', privateBlob), { kind: 'fixture' })
    restored.close()
  }
  await change()
  assert.equal(await hasDeviceUnlock(), false)
  assert.deepEqual(await vault.openPrivate('activity/one', privateBlob), { kind: 'fixture' })
  vault.close()
})

test('concurrent changes to the journal or device enrollment invalidate an in-flight device password reset', async t => {
  const platform = mockPlatform(t)
  const expected = journal()
  const owner = await create(PASSWORD, expected)
  await owner.enableDeviceUnlock(PASSWORD)
  const other = await unlock(PASSWORD)
  const reset = vault => vault.changePassword({ useDevice: true, newPassword: NEXT_PASSWORD })
  platform.beforeGet = () => other.revokeDeviceUnlock(PASSWORD)
  await assert.rejects(reset(owner), { code: 'CONFLICT' })
  assert.equal(await hasDeviceUnlock(), false)
  platform.beforeGet = null
  await other.enableDeviceUnlock(PASSWORD)
  expected.draft.notes = 'Newer draft in another tab'
  platform.beforeGet = () => other.save(expected)
  await assert.rejects(reset(owner), { code: 'CONFLICT' })
  platform.beforeGet = null
  await assert.rejects(unlock(NEXT_PASSWORD), { code: 'AUTH' })
  const restored = await unlockWithDevice()
  await assertJournal(restored.journal, expected)
  restored.close()
  other.close()
  owner.close()
})

test('only one of two concurrent password changes commits across tabs', async () => {
  const expected = journalWithObservations()
  const tabs = [await create(PASSWORD, expected), await unlock(PASSWORD)]
  const before = await tabs[0].sealPrivate('settings', { mode: 'example' })
  const passwords = [NEXT_PASSWORD, 'Another fictional password']
  const changes = await Promise.allSettled(tabs.map((tab, index) =>
    tab.changePassword({ currentPassword: PASSWORD, newPassword: passwords[index] })))
  const winner = changes.findIndex(change => change.status === 'fulfilled')
  assert.notEqual(winner, -1)
  assert.equal(changes[1 - winner].reason?.code, 'CONFLICT')
  for (const tab of tabs) tab.close()
  await assert.rejects(unlock(PASSWORD), { code: 'AUTH' })
  await assert.rejects(unlock(passwords[1 - winner]), { code: 'AUTH' })
  const current = await unlock(passwords[winner])
  await assertJournal(current.journal, expected)
  assert.deepEqual(await current.openPrivate('settings', before), { mode: 'example' })
  current.close()
})

test('locking the vault cancels pending sync ancestor reads during header and photo decoding', async () => {
  const owner = await create(PASSWORD, journal())
  const { blob } = await owner.committedBackup()
  const reading = owner.readAncestor(blob)
  owner.close()
  await assert.rejects(reading, { code: 'CLOSED' })
  const reopened = await unlock(PASSWORD)
  class LockDuringPhoto extends Blob {
    slice(start, end) {
      if (end === this.size) reopened.close()
      return super.slice(start, end)
    }
  }
  await assert.rejects(reopened.readAncestor(new LockDuringPhoto([blob])), { code: 'CLOSED' })
})

test('a manual unlock cannot open a stale snapshot after another tab changes its password', async t => {
  const expected = journalWithObservations()
  const owner = await create(PASSWORD, expected)
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const derive = crypto.subtle.deriveKey.bind(crypto.subtle)
  t.mock.method(crypto.subtle, 'deriveKey', async (...args) => {
    started.resolve()
    await resume.promise
    return derive(...args)
  }, { times: 1 })
  const pending = unlock(PASSWORD)
  await started.promise
  try {
    await owner.changePassword({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
  } finally {
    resume.resolve()
  }
  await assert.rejects(pending, { code: 'CONFLICT' })
  owner.close()
  const current = await unlock(NEXT_PASSWORD)
  await assertJournal(current.journal, expected)
  current.close()
})

test('a refresh pass opens only the journal it came from and stops at a password change', async () => {
  const first = await create(PASSWORD, journal())
  const pass = first.reloadPass
  first.close()
  assert.equal(first.reloadPass, null)
  const second = await unlockAfterReload(pass)
  assert.equal(second.journal.sessions[0].notes, 'Fictional window-light check')
  // Each opening has its own secret, so a refresh can follow a refresh.
  assert.notDeepEqual(second.reloadPass.secret, pass.secret)
  await assert.rejects(unlockAfterReload({ ...pass, secret: new Uint8Array(32) }))
  await second.changePassword({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD })
  const latest = second.reloadPass
  second.close()
  await assert.rejects(unlockAfterReload(pass), { code: 'AUTH' })
  const third = await unlockAfterReload(latest)
  third.close()
  const again = await unlock(NEXT_PASSWORD)
  again.close()
})
