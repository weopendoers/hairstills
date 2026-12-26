import assert from 'node:assert/strict'
import test from 'node:test'
import { JOURNAL_LIMIT } from '../src/cloud.mjs'
import { mountSettings } from '../src/settings.mjs'
import { emptyJournal } from '../src/shared.mjs'
import { estimateStorage } from '../src/storage-estimate.mjs'
import { create } from '../src/vault.mjs'

const MiB = 1024 ** 2
const id = () => crypto.randomUUID()

// Simulate only the metadata of a photo. Reading, cloning or encoding its
// payload would fail, even for the ten-year case.
function photo(size) {
  return { id: id(), blob: {
    size,
    arrayBuffer() { assert.fail('Read synthetic photo bytes') },
    toJSON() { assert.fail('Serialized a photo payload') },
  } }
}
function session(photos) {
  return { id: id(), date: '2026-11-01', created: 1793577600000, notes: '', condition: 'dry', photos }
}
function projection(years, bytes) {
  const journal = emptyJournal()
  for (let month = 0; month < years * 12; month++) {
    const views = ['front', 'top', 'crown', 'back', 'left-side', 'right-side']
    const entry = session(Object.fromEntries(views.map(view => [view, photo(bytes)])))
    entry.created = Date.UTC(2026, month, 1)
    entry.date = new Date(entry.created).toISOString().slice(0, 10)
    journal.sessions.push(entry)
  }
  return journal
}

test('one, five and ten years of monthly six-view sessions use metadata only', () => {
  for (const [years, level, total] of [[1, 'normal', 45], [5, 'near', 225], [10, 'over', 450]]) {
    const result = estimateStorage(projection(years, 640 * 1024))
    assert.equal(result.level, level)
    assert.ok(result.snapshotBytes > total * MiB && result.snapshotBytes < (total + 1) * MiB)
    assert.equal(result.snapshotBytes, result.backupBytes)
    assert.equal(result.remainingBytes, JOURNAL_LIMIT - result.snapshotBytes)
    assert.ok(result.averageCheckInBytes > 3.75 * MiB)
  }
  assert.equal(estimateStorage(projection(1, 4 * MiB)).level, 'over')
})

function atSize(bytes) {
  const journal = emptyJournal()
  const size = Math.min(4 * MiB, Math.floor(bytes / 64))
  journal.sessions = Array.from({ length: 64 }, () => session({ front: photo(size) }))
  const last = journal.sessions.at(-1).photos.front.blob
  last.size += bytes - estimateStorage(journal).snapshotBytes
  assert.ok(last.size >= 1000000 && last.size <= 4 * MiB)
  return journal
}

test('warnings use unrounded bytes and exactly 256 MiB still fits', () => {
  assert.equal(JOURNAL_LIMIT, 256 * MiB)
  const warning = Math.ceil(JOURNAL_LIMIT * .8)
  for (const [bytes, level] of [
    [warning - 1, 'normal'], [warning, 'near'], [JOURNAL_LIMIT - 1, 'near'],
    [JOURNAL_LIMIT, 'at'], [JOURNAL_LIMIT + 1, 'over'],
  ]) {
    const result = estimateStorage(atSize(bytes))
    assert.equal(result.snapshotBytes, bytes)
    assert.equal(result.level, level)
    assert.equal(result.nextMayExceed, bytes === JOURNAL_LIMIT - 1)
  }
  const journal = atSize(JOURNAL_LIMIT - 1)
  journal.sessions[0].notes = '🙂'
  assert.equal(estimateStorage(journal).remainingBytes, -3)
})

test('a large check-in can warn before 80%, including earlier photos without evicting them', () => {
  const journal = emptyJournal()
  const entry = session({ front: photo(4 * MiB) })
  entry.history = Array.from({ length: 32 }, () => ({
    view: 'front', date: entry.date, condition: 'dry', photo: photo(4 * MiB),
  }))
  journal.sessions.push(entry)
  const result = estimateStorage(journal)
  assert.equal(result.level, 'near')
  assert.ok(result.snapshotBytes < .8 * JOURNAL_LIMIT)
  assert.equal(result.nextMayExceed, true)
  assert.equal(entry.history.length, 32)
})

// Minimal storage for the real vault's create and backup calls. Transactions
// only run in sequence here, in a fresh in-memory database.
function memoryStorage() {
  const stores = new Map()
  return { open(name) {
    const request = {}
    queueMicrotask(() => {
      request.result = {
        name, close() {},
        createObjectStore(key) { stores.set(key, new Map()) },
        transaction() {
          const tasks = []
          const tx = {
            objectStore(key) {
              const store = stores.get(key)
              const read = result => {
                const pending = { result }
                tasks.push(() => pending.onsuccess?.())
                return pending
              }
              return {
                get: id => read(store.get(id)), getAll: () => read([...store.values()]),
                count: () => read(store.size), add: item => store.set(item.key, item),
                put: (value, id) => store.set(id, value),
              }
            },
          }
          queueMicrotask(() => {
            for (const task of tasks) task()
            tx.oncomplete()
          })
          return tx
        },
      }
      request.onupgradeneeded()
      request.onsuccess()
    })
    return request
  } }
}

test('estimates match real encrypted files, including history, previews, Unicode and a shared draft photo', async t => {
  globalThis.indexedDB = memoryStorage()
  t.after(() => { delete globalThis.indexedDB })
  const journal = emptyJournal()
  const jpeg = () => ({ id: id(), blob: new Blob(['synthetic-frame'], { type: 'image/jpeg' }) })
  const entry = session({ front: jpeg() })
  entry.photos.front.remote = { sourceId: id(), fileId: 'synthetic', sha256: 'a'.repeat(64), preview: true }
  entry.notes = 'Fictional café ☀️'
  entry.history = [{ view: 'front', date: entry.date, condition: 'dry', photo: jpeg() }]
  journal.sessions.push(entry, session({ crown: jpeg() }))
  journal.reports = ['First', 'Second'].map(text => ({
    id: id(), created: entry.created, text, sessionIds: [entry.id], photoIds: [entry.photos.front.id],
  }))
  journal.draft = structuredClone(entry)
  journal.draft.photos.top = jpeg()
  journal.draft.notes = 'Private draft only'
  const vault = await create('Synthetic test only', journal)
  t.after(() => vault.close())
  const estimate = estimateStorage(journal)
  assert.equal(estimate.snapshotBytes, (await vault.committedBackup()).blob.size)
  assert.equal(estimate.backupBytes, (await vault.backup()).size)
  assert.ok(estimate.backupBytes > estimate.snapshotBytes)
  assert.equal(estimate.snapshotBytes, estimateStorage({ ...journal, draft: null }).snapshotBytes)
  assert.doesNotMatch(JSON.stringify(estimate), /Private|synthetic|Fictional/)
})

class Element extends EventTarget {
  children = []
  attributes = {}
  constructor(tag) { super(); this.tag = tag }
  append(...items) { this.children.push(...items) }
  replaceChildren(...items) { this.children = items }
  setAttribute(key, value) { this.attributes[key] = value }
  removeAttribute(key) { delete this.attributes[key] }
  focus() {}
}
const walk = node => [node, ...node.children.flatMap(walk)]
const text = node => walk(node).map(item => item.textContent).join(' ')

for (const phone of [true, false]) test('Settings shows local estimates and keeps backups available on ' + (phone ? 'phone' : 'desktop'), async t => {
  const root = new Element('main')
  const listeners = new Set()
  let journal = atSize(JOURNAL_LIMIT - 1)
  globalThis.matchMedia = () => Object.assign(new EventTarget(), { matches: phone })
  globalThis.document = { createElement: tag => new Element(tag) }
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: {
      estimate: async () => {
        if (phone) throw new Error('sensitive failure')
        return { usage: 900, quota: 1000 }
      },
      persist: () => assert.fail('Persistence requires a separate request'),
    },
  })
  t.after(() => {
    delete navigator.storage
    delete globalThis.matchMedia
    delete globalThis.document
  })
  const sync = {
    mountStatus() {},
    read: () => ({ enabled: true, result: { kind: 'waiting' } }),
    subscribe(listener, signal) {
      listeners.add(listener)
      signal.addEventListener('abort', () => listeners.delete(listener))
      listener()
    },
  }
  const cleanup = mountSettings(root, {
    signal: new AbortController().signal, get: () => journal, getUpdates: () => ({}), sync,
    vault: { backup: () => assert.fail('Prepared a backup automatically') },
    update: () => assert.fail('Changed saved data'),
  })
  t.after(cleanup)
  if (phone) {
    assert.ok(!walk(root).some(item => item.tag === 'meter'))
    walk(root).find(item => item.tag === 'button' && text(item).includes('Drive sync & storage')).onclick()
  }
  await new Promise(resolve => setImmediate(resolve))
  const meter = walk(root).find(item => item.tag === 'meter')
  assert.equal(meter.max, JOURNAL_LIMIT)
  assert.equal(meter.value, JOURNAL_LIMIT - 1)
  assert.match(meter.attributes['aria-valuetext'], /1 byte left/)
  assert.match(text(root), /256 MB sync limit/)
  assert.match(text(root), /would exceed the sync limit/)
  assert.match(text(root), phone ? /could not estimate the available space/ : /Space is running low/)
  assert.doesNotMatch(text(root), /sensitive failure/)
  function refresh(next) {
    journal = next
    for (const listener of listeners) listener()
  }
  refresh(atSize(JOURNAL_LIMIT))
  assert.match(text(root), /just fits/)
  refresh(atSize(JOURNAL_LIMIT + 1))
  assert.match(text(root), /1 byte over/)
  assert.match(text(root), /too large to sync/)
  assert.equal(meter.value, JOURNAL_LIMIT)
  const local = emptyJournal()
  local.draft = session({ front: photo(2 * MiB) })
  refresh(local)
  assert.ok(meter.value < 1024)
  assert.doesNotMatch(text(root), /too large|just fits/)
  assert.match(text(root), /2.0 MB including your draft/)
  const broken = emptyJournal()
  broken.sessions.push(session({ front: photo(NaN) }))
  refresh(broken)
  assert.equal(meter.hidden, true)
  assert.match(text(root), /Could not estimate the encrypted journal size/)
  assert.doesNotMatch(text(root), /NaN|Invalid photo size/)
  refresh(atSize(JOURNAL_LIMIT + 1))
  assert.equal(meter.hidden, false)
  walk(root).find(item => item.tag === 'button' && text(item).includes('Backups & export')).onclick()
  assert.ok(walk(root).some(item => item.id === 'download' && !item.disabled))
  cleanup()
  assert.equal(listeners.size, 0)
})
