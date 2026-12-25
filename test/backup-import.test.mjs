import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewBackup } from '../src/backup-import-plan.mjs'
import { mountBackupImport } from '../src/backup-import.mjs'
import { create, restore, unlock, validate } from '../src/vault.mjs'
import { emptyJournal, removeSession, uid, writer } from '../src/shared.mjs'
import { initialBackup } from './fixtures/hair-stills-backups.mjs'

// Disposable storage for sequential, real vault operations, including a
// simulated abort after staging the entire transaction.
function profile() {
  let stores = new Map()
  return {
    open() {
      const request = {}
      queueMicrotask(() => {
        request.result = {
          close() {},
          createObjectStore(name) { stores.set(name, new Map()) },
          transaction() {
            const next = structuredClone(stores)
            const tasks = []
            let aborted = false
            function enqueue(fn) {
              const pending = {}
              tasks.push(() => {
                pending.result = structuredClone(fn())
                pending.onsuccess?.()
              })
              return pending
            }
            const tx = {
              abort() { aborted = true },
              objectStore(name) {
                const store = next.get(name)
                return {
                  count: () => enqueue(() => store.size),
                  get: key => enqueue(() => store.get(key)),
                  getAll: () => enqueue(() => [...store.values()]),
                  delete: key => enqueue(() => store.delete(key)),
                  add: item => enqueue(() => {
                    assert.ok(!store.has(item.key))
                    store.set(item.key, structuredClone(item))
                  }),
                  put: (item, key) => enqueue(() => {
                    store.set(key, structuredClone(item))
                    if (globalThis.indexedDB.failWrite) tx.abort()
                  }),
                }
              },
            }
            queueMicrotask(() => {
              for (const task of tasks) if (!aborted) task()
              if (aborted) return tx.onabort()
              stores = next
              tx.oncomplete()
            })
            return tx
          },
        }
        if (!stores.size) request.onupgradeneeded()
        request.onsuccess()
      })
      return request
    },
  }
}

function photo(n = 1) {
  return { id: uid(), blob: new Blob([Uint8Array.of(255, 216, n, 255, 217)], { type: 'image/jpeg' }) }
}

function session() {
  return { id: uid(), date: '2026-03-09', created: Date.parse('2026-03-09T23:59:59-04:00'),
    notes: 'Spring', condition: 'dry', photos: { front: photo() } }
}

function sample() {
  const first = session(), second = session()
  first.observations = [{ metric: '32', view: '', value: 0 }]
  first.events = [{ type: 'cut', note: 'Fictional trim' }]
  first.history = [{ view: 'front', date: '2026-03-01', condition: 'wet', photo: photo(2) }]
  second.photos.front.remote = { preview: true, fileId: uid(), sourceId: uid(), sha256: '0'.repeat(64) }
  const evidence = first.history[0].photo.id
  const review = { id: uid(), created: first.created, text: 'Fictional review', model: 'example',
    sessionIds: [first.id, second.id], photoIds: [evidence, second.photos.front.id],
    findings: [{ metric: '07', view: 'front', value: 0, photoIds: [evidence],
      comparability: 'single', uncertainty: 'low', issues: [] }] }
  const journal = emptyJournal()
  journal.sessions.push(first, second)
  journal.reports.push(review)
  journal.draft = session()
  journal.prefs.baseline = first.id
  return journal
}

function context(vault) {
  const store = writer(vault, vault.journal, () => true)
  return { vault, signal: new AbortController().signal, get: store.get,
    update: mutate => store.update(mutate), assertCurrent: () => vault.assertCurrent() }
}

const ids = items => new Set(items.map(item => item.id))
const preview = (ctx, file) => previewBackup(ctx, file, ctx.signal)
const stale = { code: 'VIEW_STALE' }

test('HAIRST1 verifies every photo before consent, rolls back failed imports and reopens without duplicates', async t => {
  t.after(() => { delete globalThis.indexedDB })
  globalThis.indexedDB = profile()
  const password = 'Synthetic transfer only'
  const source = await create(password, emptyJournal())
  const base = await source.backup()
  const journal = sample()
  const deleted = session()
  journal.sessions.push(deleted)
  await source.save(journal)
  removeSession(journal, deleted.id)
  journal.sessions[0].events[0].note = 'Edited fictional trim'
  await source.save(journal)
  const expected = structuredClone(source.journal)
  const file = await source.backup()
  assert.deepEqual(source.journal, expected)
  source.close()

  // An empty snapshot retains this journal's salt and unlocked key.
  globalThis.indexedDB = profile()
  const destination = await restore(base, password)
  const ctx = context(destination)
  const original = destination.revision
  await assert.rejects(preview(ctx, initialBackup), { code: 'DIFFERENT_JOURNAL' })
  await assert.rejects(preview(ctx, file.slice(0, -1)), { code: 'INVALID_BACKUP' })
  const damaged = new Uint8Array(await file.arrayBuffer())
  damaged[damaged.length - 1] ^= 1 // Last photo belongs to the excluded draft.
  await assert.rejects(preview(ctx, new Blob([damaged])), { code: 'CORRUPT' })
  const plan = await preview(ctx, file)
  const sessions = ids(expected.sessions), reports = ids(expected.reports)
  assert.deepEqual(ids(plan.sessions), sessions)
  assert.equal(plan.hasDraft, true)
  await assert.rejects(plan.add(new Set(), new Set()), stale)
  await assert.rejects(plan.add(new Set([deleted.id]), new Set()), stale)
  await assert.rejects(plan.add(new Set([expected.sessions[0].id]), reports), stale)
  assert.equal(destination.revision, original)
  globalThis.indexedDB.failWrite = true
  await assert.rejects(plan.add(sessions, reports), { code: 'STORAGE' })
  assert.deepEqual(ctx.get(), emptyJournal())
  assert.equal(destination.revision, original)
  globalThis.indexedDB.failWrite = false
  await plan.add(sessions, reports)
  await assert.rejects(plan.add(sessions, reports), stale)
  destination.close()

  const reopened = await unlock(password)
  const merged = { ...emptyJournal(), sessions: expected.sessions, reports: expected.reports }
  assert.deepEqual(reopened.journal, merged)
  for (const [i, item] of merged.sessions.entries()) {
    const actual = reopened.journal.sessions[i]
    assert.deepEqual(await actual.photos.front.blob.arrayBuffer(), await item.photos.front.blob.arrayBuffer())
    if (item.history) assert.deepEqual(await actual.history[0].photo.blob.arrayBuffer(), await item.history[0].photo.blob.arrayBuffer())
  }
  const revision = reopened.revision
  const again = await preview(context(reopened), file)
  assert.equal(again.unchanged, 3)
  assert.deepEqual([again.sessions, again.reports, again.conflicts], [[], [], []])
  await assert.rejects(again.add(sessions, reports), stale)
  assert.equal(reopened.revision, revision)
  reopened.close()
  const twice = await unlock(password)
  assert.deepEqual(twice.journal, merged)
  twice.close()
})

function fixture(current = emptyJournal(), backup = sample()) {
  const vault = { journal: current, revision: uid(), async assertCurrent() {},
    async readBackup() { return structuredClone(backup) },
    async save(next) {
      validate(next)
      this.revision = uid()
      this.journal = next
    } }
  return context(vault)
}

test('selective additions preserve current draft, settings, same-day check-ins and all unselected records', async () => {
  const incoming = sample(), local = sample()
  const ctx = fixture(local, incoming)
  const first = await preview(ctx)
  first.sessions[0].notes = 'Unverified replacement'
  await first.add(ids([incoming.sessions[0]]), new Set())
  assert.deepEqual(ctx.get(), { ...local, sessions: [...local.sessions, incoming.sessions[0]] })
  const second = await preview(ctx)
  assert.deepEqual(second.reports[0].needs, [incoming.sessions[1].id])
  await second.add(ids(second.sessions), new Set())
  const third = await preview(ctx)
  assert.deepEqual(third.reports[0].needs, [])
  await third.add(new Set(), ids(incoming.reports))
  assert.deepEqual(ctx.get(), { ...local, sessions: [...local.sessions, ...incoming.sessions],
    reports: [...local.reports, ...incoming.reports] })
})

test('conflicting records, reused photo identities and mismatched custom angles block dependent reviews', async () => {
  const incoming = sample()
  const [first, second] = incoming.sessions
  const local = emptyJournal()
  local.sessions.push(structuredClone(first))
  local.sessions[0].history[0].photo.blob = photo(9).blob // Same length and ID, different bytes.
  local.draft = session()
  local.draft.photos.top = { ...photo(), id: second.photos.front.remote.sourceId }
  const ctx = fixture(local, incoming)
  const plan = await preview(ctx)
  assert.equal(plan.conflicts.length, 3)
  assert.deepEqual([plan.sessions, plan.reports], [[], []])
  await assert.rejects(plan.add(ids(incoming.sessions), ids(incoming.reports)), stale)
  assert.deepEqual(ctx.get(), local)

  const same = structuredClone(incoming)
  same.reports[0].text = 'Changed here'
  same.sessions[0].notes = 'Changed here'
  const different = await preview(fixture(same, incoming))
  assert.equal(different.conflicts.length, 2)
  assert.equal(different.unchanged, 1)

  const view = 'custom-' + uid()
  incoming.prefs.custom.push({ id: view, label: 'Fictional angle' })
  first.photos[view] = photo()
  const destination = emptyJournal()
  destination.draft = structuredClone(second)
  for (const custom of [[], [{ id: view, label: 'Renamed angle' }]]) {
    destination.prefs.custom = custom
    const blocked = await preview(fixture(destination, incoming))
    assert.equal(blocked.conflicts.length, 3)
  }
  destination.prefs.custom = incoming.prefs.custom
  assert.deepEqual((await preview(fixture(destination, incoming))).sessions, [first])
})

test('rechecks the revision after reads, after confirmation and inside the writer queue', async () => {
  for (const phase of ['readBackup', 'assertCurrent', 'update']) {
    const ctx = fixture()
    const target = phase === 'readBackup' ? ctx.vault : ctx
    const original = target[phase]
    const plan = phase === 'readBackup' ? null : await preview(ctx)
    target[phase] = (...args) => {
      ctx.vault.revision = uid()
      return original(...args)
    }
    await assert.rejects(plan ? plan.add(ids(plan.sessions), new Set()) : preview(ctx), stale)
    assert.deepEqual(ctx.get(), emptyJournal())
  }
})

class Element {
  children = []
  style = {}
  constructor(tag) { this.tag = tag }
  append(...nodes) {
    this.children.push(...nodes)
    for (const node of nodes) node.parent = this
  }
  replaceChildren() { this.children = [] }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this) }
  setAttribute(key, value) { this[key] = value }
  focus() { document.activeElement = this }
  all(tag) {
    return [...(this.tag === tag ? [this] : []), ...this.children.flatMap(child => child.all(tag))]
  }
}

function mount(t, ctx) {
  const root = new Element('div')
  const controller = new AbortController()
  const messages = []
  globalThis.document = { createElement: tag => new Element(tag) }
  ctx.signal = controller.signal
  ctx.notify = message => messages.push(message)
  const cleanup = mountBackupImport(root, ctx)
  t.after(() => { cleanup(); delete globalThis.document })
  const choose = root.all('input')[0]
  function check(file = initialBackup) {
    choose.files = [file]
    return choose.onchange()
  }
  return { root, messages, check, controller, boxes: () => root.all('input').slice(1),
    cancel: () => root.all('button')[0].onclick(),
    status: () => root.all('p').find(node => node.role === 'status').textContent }
}

function select(box, value = true) {
  assert.ok(!box.disabled)
  box.checked = value
  box.onchange()
}

test('only reviewed, explicitly selected records can return after deletion, even on double click', async t => {
  const journal = sample()
  const local = structuredClone(journal)
  removeSession(local, local.sessions[0].id)
  const ctx = fixture(local, journal)
  const ui = mount(t, ctx)
  await ui.check()
  assert.match(ui.status(), /verified/)
  assert.ok(ui.root.all('p').some(node => node.textContent.includes('deleted') && node.textContent.includes('Google Drive')))
  const [sessionBox, reportBox] = ui.boxes()
  const add = ui.root.all('button').at(-1)
  assert.ok(add.disabled && !sessionBox.checked && reportBox.disabled)
  select(sessionBox)
  select(reportBox)
  select(sessionBox, false)
  assert.ok(!reportBox.checked && reportBox.disabled && add.disabled)
  assert.deepEqual(ctx.get(), local)
  select(sessionBox)
  const previous = ctx.update
  ctx.update = async () => { throw new Error('Sensitive details') }
  await add.onclick()
  assert.ok(sessionBox.checked)
  assert.match(ui.root.all('p').find(node => node.role === 'alert').textContent, /storage/)
  ctx.update = previous
  await Promise.all([add.onclick(), add.onclick()])
  assert.deepEqual(ids(ctx.get().sessions), ids(journal.sessions))
  assert.deepEqual(ctx.get().reports, [])
  assert.equal(ui.messages.length, 1)
  assert.equal(ui.boxes().length, 0)
})

test('cancel, failed verification, replacement and lock retire previews and release local URLs', async t => {
  const ctx = fixture()
  const ui = mount(t, ctx)
  const deferred = Promise.withResolvers()
  const read = ctx.vault.readBackup
  ctx.vault.readBackup = () => deferred.promise
  const checking = ui.check()
  assert.equal(ui.boxes().length, 0)
  ui.cancel()
  ctx.vault.readBackup = read
  await ui.check()
  deferred.resolve(emptyJournal())
  await checking
  assert.equal(ui.boxes().length, 3)
  const details = ui.root.all('details')[0]
  details.open = true
  details.ontoggle()
  const urls = ui.root.all('img').map(img => img.src)
  assert.equal(urls.length, 2)
  select(ui.boxes()[0])
  const oldButton = ui.root.all('button').at(-1)
  const revoked = []
  t.mock.method(URL, 'revokeObjectURL', url => { revoked.push(url) })
  ctx.vault.readBackup = async () => { throw Object.assign(new Error('Private detail'), { code: 'AUTH' }) }
  await ui.check()
  assert.deepEqual(revoked, urls)
  assert.match(ui.status(), /password/)
  assert.doesNotMatch(ui.status(), /Private/)
  assert.equal(ui.boxes().length, 0)
  await oldButton.onclick()
  assert.deepEqual(ctx.get(), emptyJournal())
  ctx.vault.readBackup = read
  await ui.check()
  const submit = ui.root.all('button').at(-1)
  select(ui.boxes()[0])
  const pending = submit.onclick()
  ui.controller.abort()
  await pending
  assert.deepEqual(ui.root.children, [])
  assert.deepEqual(ctx.get(), emptyJournal())
  assert.deepEqual(ui.messages, [])
})

test('sample journal never exposes the picker or authenticates a file', async t => {
  const ctx = fixture()
  ctx.demo = true
  ctx.vault.readBackup = () => assert.fail('Do not open files in the sample')
  assert.deepEqual(mount(t, ctx).root.children, [])
  await assert.rejects(preview(ctx), stale)
})

test('review choices identify the cited photos in order and distinguish same-day reviews with identical text', async t => {
  const incoming = sample()
  const second = incoming.sessions[1]
  second.photos = { crown: second.photos.front }
  const [report] = incoming.reports
  report.created = Date.parse('2026-03-10T12:00:00Z')
  incoming.reports.push({ ...report, id: uid(), created: report.created + 1000, photoIds: [...report.photoIds].reverse() })
  incoming.reports.push({ ...report, id: uid() })
  const ctx = fixture(emptyJournal(), incoming)
  const ui = mount(t, ctx)
  await ui.check()
  const titles = ui.root.all('span').slice(2).map(node => node.textContent)
  assert.equal(new Set(titles).size, 3)
  assert.match(titles[0], /2026-03-01 · Front \(earlier\).*2026-03-09 · Crown/)
  assert.match(titles[1], /2026-03-09 · Crown.*2026-03-01 · Front \(earlier\)/)
  const times = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'medium' })
  for (const [i, item] of incoming.reports.entries()) {
    assert.ok(titles[i].includes('Created ' + times.format(item.created)))
  }
  select(ui.boxes()[0])
  select(ui.boxes()[1])
  select(ui.boxes()[3])
  await ui.root.all('button').at(-1).onclick()
  assert.deepEqual(ctx.get().reports, [incoming.reports[1]])
})

test('refreshes Backups once with the committed snapshot after a successful import into an empty journal', async t => {
  globalThis.indexedDB = profile()
  t.after(() => { delete globalThis.indexedDB })
  const vault = await create('Fictional refresh test', sample())
  t.after(() => vault.close())
  const file = await vault.backup()
  await vault.save(emptyJournal())
  const ctx = context(vault)
  const snapshots = []
  let download
  ctx.go = (page, options) => {
    snapshots.push({ page, options, journal: ctx.get(), revision: vault.revision })
    download = vault.backup()
  }
  const ui = mount(t, ctx)
  const original = vault.revision
  await ui.check(file)
  select(ui.boxes()[0])
  const add = ui.root.all('button').at(-1)
  const update = ctx.update
  ctx.update = async () => { throw new Error('Storage full') }
  await add.onclick()
  assert.deepEqual(snapshots, [])
  ctx.update = update
  await Promise.all([add.onclick(), add.onclick()])
  assert.notEqual(ctx.vault.revision, original)
  assert.equal(ctx.get().sessions.length, 1)
  assert.deepEqual(snapshots, [{ page: 'settings', options: { section: 'backups' },
    journal: vault.journal, revision: vault.revision }])
  assert.deepEqual(await vault.readBackup(await download), ctx.get())
})
