import assert from 'node:assert/strict'
import test from 'node:test'
import { aiSummary, clearAISession, mountAIUsage, mountAISettings, prepareAI, reviewControls, trackRequest } from '../src/ai-settings.mjs'
import { usageSummary } from '../src/ai-provider.mjs'
import { all, mountScreen, withText } from './ai-fixture.mjs'
import { createPrivateData, mountPrivateData } from '../src/private-data.mjs'

// One serialized database per journal. Stage writes so aborts roll back.
function storage() {
  const databases = new Map()
  const database = {
    databases,
    open(name) {
      const request = {}
      const delay = database.nextOpen
      database.nextOpen = null
      setImmediate(async () => {
        if (delay) await delay
        if (!databases.has(name)) {
          databases.set(name, new Map())
          request.result = { createObjectStore() {} }
          request.onupgradeneeded()
        }
        const rows = databases.get(name)
        let closed = false
        request.result = {
          close() { closed = true },
          transaction() {
            assert.ok(!closed)
            let pending, key, staged, aborted
            const tx = {
              objectStore: () => ({
                get(id) { key = id; return pending = {} },
                put(value, id) {
                  assert.equal(key, id)
                  staged = structuredClone(value)
                  database.beforeCommit?.()
                  if (database.fail) tx.abort()
                },
              }),
              abort() { aborted = true },
            }
            setImmediate(() => {
              if (!aborted) {
                pending.result = structuredClone(rows.get(key))
                pending.onsuccess()
              }
              if (aborted) return tx.onabort({ type: 'abort' })
              if (staged) rows.set(key, staged)
              tx.oncomplete({ type: 'complete' })
            })
            return tx
          },
        }
        const connection = request.result
        database.disconnect = () => {
          connection.close()
          connection.onclose?.()
        }
        request.onsuccess()
      })
      return request
    },
  }
  return database
}

function replace(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, value })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous)
    else delete globalThis[key]
  })
}

async function setup(t) {
  const db = storage()
  replace(t, 'indexedDB', db)
  replace(t, 'BroadcastChannel', undefined)
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const encode = value => new TextEncoder().encode(value)
  function tab(journalId = 'fictional', storageId) {
    const lifetime = new AbortController()
    t.after(() => lifetime.abort())
    const binding = (slot, iv) => ({
      name: 'AES-GCM', iv, additionalData: encode('hair-stills/v1/private/' + (storageId ?? journalId) + '/' + slot),
    })
    const vault = {
      journalId, storageId,
      async sealPrivate(slot, state) {
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const bytes = await crypto.subtle.encrypt(binding(slot, iv), key, encode(JSON.stringify(state)))
        return new Blob([iv, bytes])
      },
      async openPrivate(slot, blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const plain = await crypto.subtle.decrypt(binding(slot, bytes.slice(0, 12)), key, bytes.slice(12))
        return JSON.parse(new TextDecoder().decode(plain))
      },
    }
    return { ...createPrivateData(vault, lifetime.signal), vault, lock: () => lifetime.abort() }
  }
  return { db, tab, first: tab(), second: tab(), stored: () => [...db.databases.values()][0] }
}

const turn = (n, extra) => ({ id: crypto.randomUUID(), at: Math.floor(Date.now() / 60000) * 60000, status: 'done',
  question: 'Fictional question ' + n, answer: 'Fictional answer ' + n, photos: [], ...extra })
const chat = (...numbers) => ({ turns: numbers.map(n => turn(n)) })
const start = (data, options) => data.beginChat({ temporary: false, id: crypto.randomUUID(), ...options })
const save = async (data, n) => (await start(data))(chat(n))
const answers = rows => rows.map(row => row.turns.map(turn => Number(turn.answer.split(' ').at(-1))).join())
// The record an earlier version keeps: single exchanges under their own key.
async function saveOlder({ stored }, data, numbers, limit = 20) {
  await data.history()
  const revision = crypto.randomUUID()
  const rows = numbers.map(n => ({ id: crypto.randomUUID(), at: n * 60000, question: 'Fictional question ' + n, answer: 'Fictional answer ' + n }))
    .sort((a, b) => b.at - a.at)
  const blob = await data.vault.sealPrivate('chats/' + revision, { generation: crypto.randomUUID(), limit, rows })
  stored().set('chats', { revision, blob })
  return rows
}

function pause(vault, method) {
  const original = vault[method]
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  vault[method] = async (...args) => {
    entered.resolve()
    await resume.promise
    return original(...args)
  }
  return { waiting: entered.promise, resume: resume.resolve }
}

test('opt-in is independent, journal-specific and off by default, with no persistent rows', async t => {
  const { first, tab, db, stored } = await setup(t)
  const id = crypto.randomUUID()
  assert.equal(await first.beginChat({ temporary: true, id }), null)
  assert.equal(await first.beginChat(), null)
  assert.equal(await first.record('unknown'), false)
  assert.equal(db.databases.size, 0)
  assert.equal(await first.record('unlock'), false)
  assert.equal(await start(first), null)
  assert.equal(stored().size, 0)
  await first.setActivity(true, null)
  assert.equal(await start(first), null)
  await first.setHistoryLimit(5, null)
  assert.equal(await first.beginChat({ temporary: true, id }), null)
  assert.equal(await first.beginChat({ temporary: 0, id }), null)
  assert.equal(await first.beginChat({ temporary: false }), null)
  assert.equal(await save(first, 1), true)
  assert.equal(await tab('other').record('unlock'), false)
  assert.equal(await start(tab('other')), null)
  assert.equal(db.databases.size, 2)
  assert.equal((await tab().history()).rows.length, 1)
})

test('minute-only activity rejects unknown actions and retains the newest 50 even in a burst', async t => {
  const { first, second } = await setup(t)
  await first.setActivity(true, null)
  for (const action of ['__proto__', 'constructor', 'toString', ['ai'], {}, 'private note']) {
    assert.equal(await first.record(action), false)
  }
  const results = await Promise.all(Array.from({ length: 52 }, (_, n) =>
    first.record(n < 2 ? 'unlock' : n === 51 ? 'sync' : 'ai', { question: 'Never persist' })))
  assert.ok(results.every(Boolean))
  const { rows, revision } = await second.activity()
  assert.equal(rows.length, 50)
  rows.forEach(({ at }, index) => {
    assert.equal(at % 60000, 0)
    assert.deepEqual(rows[index], { action: index ? 'ai' : 'sync', at })
  })
  await second.setActivity(false, revision)
  assert.equal(await first.record('ai'), false)
  assert.deepEqual((await first.activity()).rows, rows)
  await first.clearActivity((await first.activity()).revision)
  assert.deepEqual((await second.activity()).rows, [])
  assert.equal((await second.activity()).enabled, false)
})

test('disable, re-enable and clear invalidate queued writers and stale consent controls', async t => {
  const { first, second } = await setup(t)
  await first.setActivity(true, null)
  const original = (await first.activity()).revision
  const block = pause(first.vault, 'sealPrivate')
  const queued = [first.record('unlock'), first.record('backup')]
  await block.waiting
  await second.setActivity(false, original)
  await assert.rejects(first.setActivity(true, original), { code: 'CHANGED' })
  await second.setActivity(true, (await second.activity()).revision)
  block.resume()
  assert.deepEqual(await Promise.all(queued), [false, false])
  const next = pause(first.vault, 'sealPrivate')
  const pending = first.record('ai')
  await next.waiting
  await second.clearActivity((await second.activity()).revision)
  next.resume()
  assert.equal(await pending, false)
  assert.deepEqual((await first.activity()).rows, [])
  assert.equal(await first.record('export'), true)
})

test('competing appends merge while consent holds, without overwriting other entries', async t => {
  const { first, second } = await setup(t)
  await first.setActivity(true, null)
  await first.setHistoryLimit(5, null)
  const block = pause(first.vault, 'sealPrivate')
  const pending = [first.record('backup'), save(first, 1)]
  await block.waiting
  await second.activity()
  await second.history()
  assert.equal(await second.record('sync'), true)
  await save(second, 2)
  block.resume()
  assert.deepEqual(await Promise.all(pending), [true, true])
  assert.deepEqual((await first.activity()).rows.map(row => row.action).sort(), ['backup', 'sync'])
  assert.deepEqual(answers((await second.history()).rows).sort(), ['1', '2'])
})

test('only text persists, and readable exports contain no extra context, images, IDs or settings', async t => {
  const { first, stored } = await setup(t)
  await first.setHistoryLimit(5, null)
  const submit = await start(first)
  for (const question of [null, [], ' ', new Blob(['image']), 'data:image/jpeg;base64,ABC', 'a'.repeat(32001)]) {
    assert.equal(await submit({ turns: [turn(1, { question })] }), false)
  }
  for (const extra of [{ answer: 'blob:https://example.invalid/photo' }, { answer: '' }, { status: 'waiting' }, { at: 1 },
    { photos: [new Blob(['photo'])] }, { photos: Array(9).fill('P1') },
    { reason: 'offline' }, { status: 'failed', answer: '', reason: 'PRIVATE provider text' }]) assert.equal(await submit({ turns: [turn(1, extra)] }), false)
  assert.equal(await submit({ turns: [] }), false)
  const kept = [turn(1, { photos: ['P1 · 2026-01-05 · Crown'] }), turn(2, { status: 'stopped', answer: '' }), turn(3, { status: 'failed', answer: '', reason: 'offline' })]
  assert.equal(await submit({ turns: kept.map(item => ({ ...item, usage: 'omitted', key: 'omitted', problem: 'omitted' })) }), true)
  const { revision, rows } = await first.history()
  assert.deepEqual(rows, [{ id: rows[0].id, at: rows[0].at, turns: kept }])
  assert.deepEqual([...stored().keys()], ['conversations'])
  const value = stored().get('conversations')
  assert.deepEqual(Object.keys(value), ['revision', 'blob'])
  assert.doesNotMatch(await value.blob.text(), /Fictional|omitted|question/)
  let download
  await first.exportHistory(revision, blob => { download = blob })
  assert.equal(download.type, 'application/json')
  const time = at => new Date(at).toISOString()
  assert.deepEqual(JSON.parse(await download.text()), { format: 'hair-stills-chat-v2', conversations: [{ updated: time(rows[0].at), messages: [
    { at: time(kept[0].at), question: 'Fictional question 1', answer: 'Fictional answer 1', photos: ['P1 · 2026-01-05 · Crown'] },
    { at: time(kept[1].at), question: 'Fictional question 2', answer: '', status: 'stopped' },
    { at: time(kept[2].at), question: 'Fictional question 3', answer: '', status: 'failed' },
  ] }] })
})

test('a conversation grows in place, merges with another tab and drops only a question asked again', async t => {
  const { first, second } = await setup(t)
  await first.setHistoryLimit(5, null)
  const id = crypto.randomUUID()
  const [one, two, three] = [turn(1, { status: 'stopped', answer: '' }), turn(2), turn(3)]
  const here = await start(first, { id })
  assert.equal(await here({ turns: [one] }), true)
  assert.equal(await here({ turns: [{ ...one, status: 'done', answer: 'Fictional answer 1' }] }), true)
  await second.history()
  const there = await start(second, { id, known: true })
  assert.equal(await there({ turns: [two] }), true)
  assert.equal(await here({ turns: [three] }), true)
  assert.deepEqual(answers((await first.history()).rows), ['1,2,3'])
  // Asking a failed question again replaces its earlier row.
  assert.equal(await here({ turns: [three], removed: [one.id] }), true)
  assert.deepEqual(answers((await second.history()).rows), ['2,3'])
})

test('a deleted or dropped conversation never comes back', async t => {
  const { first, second } = await setup(t)
  await first.setHistoryLimit(5, null)
  const id = crypto.randomUUID()
  const submit = await start(first, { id })
  await submit(chat(1))
  const { revision } = await second.history()
  await second.deleteChat(id, revision)
  assert.equal(await submit(chat(1, 2)), false)
  await first.history()
  assert.equal(await submit(chat(1, 2)), false)
  assert.equal(await (await start(first, { id, known: true }))(chat(1, 2)), false)
  assert.deepEqual((await first.history()).rows, [])
  const dropped = crypto.randomUUID()
  const old = await start(first, { id: dropped })
  await old(chat(1))
  for (let n = 2; n <= 6; n++) await save(first, n)
  assert.equal(await old(chat(1, 7)), false)
  assert.deepEqual(answers((await first.history()).rows), ['6', '5', '4', '3', '2'])
})

test('single exchanges from an earlier version open, continue, export and delete, and their record keeps its shape', async t => {
  const context = await setup(t)
  const { first, second, stored } = context
  const [newest, oldest] = await saveOlder(context, first, [1, 2])
  const before = stored().get('chats')
  let state = await first.history()
  // Saving whole conversations is a new choice. The earlier one is not reused.
  assert.equal(state.limit, 0)
  assert.equal(await start(first), null)
  assert.deepEqual(answers(state.rows), ['2', '1'])
  assert.deepEqual(state.rows[0], { id: newest.id, at: newest.at, older: true, turns: [
    { id: newest.id, at: newest.at, status: 'done', question: newest.question, answer: newest.answer, photos: [] }] })
  await first.setHistoryLimit(5, state.revision)
  state = await first.history()
  const [row] = state.rows
  assert.equal(await (await start(first, { id: row.id }))({ turns: [...row.turns, turn(3)] }), true)
  state = await second.history()
  assert.deepEqual(answers(state.rows), ['2,3', '1'])
  assert.deepEqual(state.rows.map(item => !!item.older), [false, true])
  // An earlier version can still read exactly what it wrote.
  assert.equal(stored().get('chats'), before)
  let file
  await second.exportHistory(state.revision, blob => { file = blob }, oldest.id)
  assert.equal(JSON.parse(await file.text()).conversations.length, 1)
  assert.match(await file.text(), /Fictional question 1/)
  await second.deleteChat(newest.id, state.revision)
  state = await second.history()
  assert.deepEqual(answers(state.rows), ['1'])
  await second.setHistoryLimit(0, state.revision)
  assert.deepEqual((await first.history()).rows, [])
  const record = stored().get('chats')
  const { limit, rows } = await first.vault.openPrivate('chats/' + record.revision, record.blob)
  assert.deepEqual([limit, rows], [20, []])
})

test('starting new chats as temporary keeps saved ones and still allows saving a chosen one', async t => {
  const { first, second, stored, tab } = await setup(t)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  await first.setNewChats({ temporary: true }, (await first.history()).revision)
  let state = await second.history()
  assert.deepEqual([state.temporary, state.limit, answers(state.rows)], [true, 5, ['1']])
  assert.equal(await save(first, 2), true)
  assert.equal((await second.history()).temporary, true)
  await assert.rejects(first.setNewChats({ temporary: 1 }, (await first.history()).revision))
  await first.setHistoryLimit(20, (await first.history()).revision)
  assert.equal((await tab().history()).temporary, false)
  assert.deepEqual([...stored().keys()], ['conversations'])
})

test('retention trims oldest first, clear and opt-out invalidate even unsaved replies', async t => {
  const { first, second } = await setup(t)
  await assert.rejects(first.setHistoryLimit(-1, null))
  await first.setHistoryLimit(20, null)
  for (let i = 0; i < 6; i++) await save(first, i)
  await second.setHistoryLimit(5, (await second.history()).revision)
  await first.history()
  await save(first, 6)
  const { rows, revision } = await first.history()
  assert.deepEqual(answers(rows), ['6', '5', '4', '3', '2'])
  const late = await start(first)
  await second.clearHistory(revision)
  assert.equal(await late(chat(7)), false)
  const later = await start(first)
  await second.setHistoryLimit(0, (await second.history()).revision)
  assert.equal(await start(first), null)
  await second.setHistoryLimit(5, (await second.history()).revision)
  assert.equal(await later(chat(8)), false)
  assert.deepEqual((await second.history()).rows, [])
})

for (const reverse of [false, true]) test('concurrent deletes keep the control and block stale downloads, reversed=' + reverse, async t => {
  const { tab, first, second } = await setup(t)
  const [a, b] = reverse ? [second, first] : [first, second]
  await a.setHistoryLimit(5, null)
  await save(a, 0)
  await b.history()
  await save(b, 1)
  const { rows: [target, control], revision } = await a.history()
  const queued = await start(a)
  const block = pause(a.vault, 'openPrivate')
  const delivered = []
  const download = a.exportHistory(revision, file => delivered.push(file))
  const deletion = a.deleteChat(target.id, revision)
  const staleList = a.history()
  await block.waiting
  await b.deleteChat(target.id, revision)
  block.resume()
  await Promise.all([download, deletion, staleList].map(job => assert.rejects(job, { code: 'CHANGED' })))
  assert.equal(await queued(chat(2)), false)
  assert.deepEqual(delivered, [])
  const latest = await tab().history()
  assert.deepEqual(latest.rows, [control])
  await a.exportHistory(latest.revision, file => delivered.push(file))
  assert.equal(delivered.length, 1)
  assert.doesNotMatch(await delivered[0].text(), /Fictional question 1/)
})

test('a concurrent append wins before deletion only if the user can review the refreshed list', async t => {
  const { first, second, tab } = await setup(t)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  const { revision, rows: [target] } = await first.history()
  const block = pause(first.vault, 'sealPrivate')
  const pending = first.deleteChat(target.id, revision)
  await block.waiting
  await second.history()
  await save(second, 2)
  block.resume()
  await assert.rejects(pending, { code: 'CHANGED' })
  const latest = await first.history()
  assert.equal(latest.rows.length, 2)
  await first.deleteChat(target.id, latest.revision)
  assert.deepEqual((await tab().history()).rows, [latest.rows[0]])
})

test('lock stops active transactions, delayed decryptions and submissions', async t => {
  const { db, first, second, tab } = await setup(t)
  await first.setActivity(true, null)
  await first.setHistoryLimit(5, null)
  await save(first, 0)
  const delayed = await start(first)
  const block = pause(first.vault, 'openPrivate')
  const reading = first.history()
  await block.waiting
  first.lock()
  block.resume()
  await assert.rejects(reading, { name: 'AbortError' })
  await assert.rejects(delayed(chat(1)), { name: 'AbortError' })
  assert.equal(await first.record('ai'), false)
  await second.activity()
  db.beforeCommit = second.lock
  assert.equal(await second.record('sync'), false)
  assert.ok(second.signal.aborted)
  assert.deepEqual((await tab().activity()).rows, [])
  const third = tab()
  await third.history()
  const sealing = pause(third.vault, 'sealPrivate')
  const pending = save(third, 2)
  await sealing.waiting
  third.lock()
  sealing.resume()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal((await tab().history()).rows.length, 1)
})

test('write failure leaves prior state intact, authenticated slots prevent swapping and permit explicit reset', async t => {
  const { db, first, second, stored } = await setup(t)
  await first.setHistoryLimit(5, null)
  await first.setActivity(true, null)
  await save(first, 1)
  const original = await first.history()
  db.fail = true
  await assert.rejects(first.clearHistory(original.revision))
  assert.equal(await first.record('export'), false)
  db.fail = false
  assert.deepEqual(await second.history(), original)
  for (const kind of ['conversations', 'chats']) {
    stored().set(kind, stored().get('activity'))
    await assert.rejects(first.history(), { code: 'DAMAGED', kind })
    await assert.rejects(first.resetDamaged(kind, original.revision))
    await first.resetDamaged(kind, stored().get(kind).revision)
  }
  assert.equal(await start(second), null)
  await second.activity()
  assert.equal(await second.record('export'), true)
})

class Element {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.textContent = ''
  }
  setAttribute(key, value) { this[key] = value }
  append(...nodes) {
    for (const child of nodes) {
      child.parent = this
      this.children.push(child)
    }
  }
  focus() {}
  remove() { this.parent.children = this.parent.children.filter(item => item !== this) }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes) }
  walk() { return [this, ...this.children.flatMap(node => node.walk())] }
  text() { return this.walk().map(item => item.textContent).join(' ') }
  find(label) { return this.walk().find(item => item.textContent === label || item.tag === label) }
  async click(label) {
    const target = this.find(label)
    assert.ok(target && !target.disabled, label)
    return target.onclick()
  }
}

function page(t, data, demo = false, context = {}) {
  const root = new Element('main')
  const controller = new AbortController()
  const prompts = [], files = [], revoked = []
  const ui = { root, prompts, files, revoked, accept: false }
  replace(t, 'window', new EventTarget())
  replace(t, 'confirm', message => { prompts.push(message); return ui.accept })
  replace(t, 'document', { createElement(tag) {
    const node = new Element(tag)
    if (tag === 'a') node.click = () => files.push(node.download)
    return node
  } })
  replace(t, 'URL', { createObjectURL: () => 'blob:fixture', revokeObjectURL: url => revoked.push(url) })
  const ctx = { demo, privateData: data, signal: controller.signal, ...context }
  const closers = ['activity', 'chats'].map(kind => mountPrivateData(root, ctx, kind))
  const cleanup = () => { for (const close of closers) close() }
  t.after(cleanup)
  return Object.assign(ui, {
    closePanel: cleanup,
    leave: () => controller.abort(),
    async limit(n) {
      const select = root.find('select')
      select.value = String(n)
      select.onchange()
      await root.click('Apply')
    },
  })
}

test('settings support consent, cancellation, readable exports, confirmed deletion and lock cleanup', async t => {
  const { first, second } = await setup(t)
  const ui = page(t, first)
  const { root } = ui
  await t.waitFor(() => assert.ok(root.find('select') && root.find('Keep an activity log')))
  await root.click('Keep an activity log')
  assert.equal((await second.activity()).enabled, true)
  await ui.limit(5)
  const submit = await start(first)
  await submit({ turns: [turn(0, { question: '<img src="fictional">' })] })
  await t.waitFor(() => assert.ok(root.find('<img src="fictional">')))
  assert.ok(!root.find('img'))
  await ui.limit(0)
  assert.equal(root.find('select').value, '5')
  assert.equal((await first.history()).rows.length, 1)
  await root.click('Download all chats')
  assert.deepEqual(ui.files, [])
  assert.match(ui.prompts.at(-1), /unencrypted/)
  ui.accept = true
  const schedule = setTimeout
  replace(t, 'setTimeout', (callback, ms, ...args) => ms === 30000 ? undefined : schedule(callback, ms, ...args))
  await root.click('Download all chats')
  assert.deepEqual(ui.files, ['Hair-Stills-chat.json'])
  await t.waitFor(() => assert.ok(root.text().includes('Chat download requested')))
  await root.click('Stop recording')
  await root.click('Clear activity')
  assert.equal((await second.activity()).rows.length, 0)
  await root.click('Delete')
  assert.equal((await second.history()).rows.length, 0)
  await save(first, 3)
  await t.waitFor(() => assert.ok(root.find('Delete all chats')))
  await root.click('Delete all chats')
  assert.equal((await second.history()).limit, 5)
  await ui.limit(0)
  assert.equal(await start(second), null)
  first.lock()
  assert.equal(root.children.length, 0)
  assert.deepEqual(ui.revoked, ['blob:fixture'])
})

test('the saved list opens a chat, downloads one alone and says which came from an earlier version', async t => {
  const context = await setup(t)
  const { first } = context
  await first.setHistoryLimit(5, null)
  await saveOlder(context, first, [1])
  await save(first, 2)
  const opened = [], texts = []
  const ui = page(t, { ...first, exportHistory: (revision, deliver, id) => first.exportHistory(revision, file => { texts.push(file.text()); deliver(file) }, id) },
    false, { go: (...args) => opened.push(args) })
  replace(t, 'setTimeout', Object.assign((callback, ms, ...args) => ms === 30000 ? undefined : setImmediate(callback, ...args)))
  const { root } = ui
  await t.waitFor(() => assert.ok(root.find('Fictional question 2')))
  assert.match(root.text(), /1 question · saved by an earlier version/)
  await root.find('Fictional question 1').parent.onclick()
  const [, older] = (await first.history()).rows
  assert.deepEqual(opened, [['chat', { chatId: older.id }]])
  ui.accept = true
  await root.click('Download')
  assert.match(ui.prompts.at(-1), /unencrypted/)
  assert.match(await texts[0], /Fictional question 2/)
  assert.doesNotMatch(await texts[0], /Fictional question 1/)
})

test('failed settings writes stay off, stale controls cannot download and unmount suppresses delayed views', async t => {
  const { db, first, second } = await setup(t)
  const ui = page(t, first)
  ui.accept = true
  const { root } = ui
  await t.waitFor(() => assert.ok(root.find('select')))
  db.fail = true
  await ui.limit(5)
  assert.match(root.text(), /Could not finish/)
  assert.equal(root.find('select').value, '0')
  db.fail = false
  await ui.limit(5)
  await save(first, 7)
  await t.waitFor(() => assert.ok(root.find('Download all chats')))
  await second.clearHistory((await second.history()).revision)
  await root.click('Download all chats')
  assert.deepEqual(ui.files, [])
  assert.match(root.text(), /list changed/)
  assert.doesNotMatch(root.text(), /Fictional question/)
  const block = pause(first.vault, 'openPrivate')
  window.dispatchEvent(new Event('focus'))
  await block.waiting
  ui.leave()
  block.resume()
  await second.history()
  assert.equal(root.children.length, 0)
})

test('an unexpected database close lets the next stop and clear reopen storage', async t => {
  const { first, tab, db } = await setup(t)
  await first.setActivity(true, null)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  const pending = await start(first)
  const activity = await first.activity()
  const history = await first.history()
  db.disconnect()
  await first.setActivity(false, activity.revision)
  await first.clearHistory(history.revision)
  assert.equal(await pending(chat(2)), false)
  const reopened = tab()
  assert.equal((await reopened.activity()).enabled, false)
  assert.deepEqual((await reopened.history()).rows, [])
})

test('returning to unchanged lists preserves edits, expanded text and failed stop feedback', async t => {
  const { db, first, second } = await setup(t)
  await first.setActivity(true, null)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  let reads = 0
  const tracked = read => async () => {
    const result = await read()
    reads++
    return result
  }
  const { root } = page(t, { ...first, activity: tracked(first.activity), history: tracked(first.history) })
  await t.waitFor(() => assert.ok(root.find('Stop recording') && root.find('select')))
  db.fail = true
  await root.click('Stop recording')
  db.fail = false
  assert.match(root.text(), /Could not finish/)
  const select = root.find('select')
  select.value = '0'
  select.onchange()
  const details = root.find('details')
  details.open = true
  reads = 0
  window.dispatchEvent(new Event('focus'))
  await t.waitFor(() => assert.equal(reads, 2))
  assert.equal(root.find('select') === select, true)
  assert.equal(root.find('details').open, true)
  assert.equal(root.find('Apply').disabled, false)
  assert.match(root.text(), /Could not finish/)
  const slow = pause(first.vault, 'openPrivate')
  window.dispatchEvent(new Event('focus'))
  await slow.waiting
  await second.clearHistory((await second.history()).revision)
  slow.resume()
  await t.waitFor(() => assert.ok(root.find('No saved chats yet.') || root.find('Try again')))
  assert.ok(root.find('No saved chats yet.'))
  assert.equal(root.find('select').value, '5')
  assert.doesNotMatch(root.text(), /Fictional question/)
})

test('focus after a transient read error restores the actual choice', async t => {
  const { first } = await setup(t)
  await first.setHistoryLimit(20, null)
  let available = false
  const { root } = page(t, { ...first, history: async () => {
    if (!available) throw new Error()
    return first.history()
  } })
  await t.waitFor(() => assert.ok(root.find('Try again')))
  available = true
  window.dispatchEvent(new Event('focus'))
  await t.waitFor(() => assert.equal(root.find('select')?.value, '20'))
})

for (const fail of [false, true]) test('confirmed stop survives leaving the panel and reports the result, fail=' + fail, async t => {
  const { db, first, second } = await setup(t)
  await first.setActivity(true, null)
  const gate = Promise.withResolvers(), notices = []
  const ui = page(t, first, false, {
    assertCurrent: options => options?.finishOnNavigation ? gate.promise : Promise.reject(new Error('View closed')),
    sessionNotice: text => notices.push(text),
  })
  await t.waitFor(() => assert.ok(ui.root.find('Stop recording')))
  const stopping = ui.root.click('Stop recording')
  ui.closePanel()
  db.fail = fail
  gate.resolve()
  await stopping
  assert.equal((await second.activity()).enabled, fail)
  assert.equal(ui.root.children.length, 0)
  assert.equal(notices.length, 1)
  assert.match(notices[0], fail ? /Could not finish/ : /Recording stopped/)
})

test('leaving cancels a pending readable download even when the journal stays open', async t => {
  const { first, second } = await setup(t)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  const gate = Promise.withResolvers(), notices = []
  const context = { assertCurrent: () => gate.promise, sessionNotice: text => notices.push(text) }
  const ui = page(t, first, false, context)
  ui.accept = true
  await t.waitFor(() => assert.ok(ui.root.find('Download all chats')))
  const download = ui.root.click('Download all chats')
  ui.closePanel()
  gate.resolve()
  await download
  assert.deepEqual(ui.files, [])
  assert.deepEqual(notices, [])
  assert.equal((await second.history()).rows.length, 1)
})

for (const lock of [false, true]) test('leaving during a confirmed clear respects the active unlock, lock=' + lock, async t => {
  const { first, second } = await setup(t)
  await first.setHistoryLimit(5, null)
  await save(first, 1)
  const pending = await start(first)
  const gate = Promise.withResolvers(), notices = []
  const ui = page(t, first, false, {
    assertCurrent: options => options?.finishOnNavigation ? gate.promise : Promise.reject(new Error('View closed')),
    sessionNotice: text => notices.push(text),
  })
  ui.accept = true
  await t.waitFor(() => assert.ok(ui.root.find('Delete all chats')))
  const clearing = ui.root.click('Delete all chats')
  ui.closePanel()
  if (lock) first.lock()
  gate.resolve()
  await clearing
  if (lock) {
    assert.deepEqual(notices, [])
    await assert.rejects(pending(chat(2)), { name: 'AbortError' })
  } else {
    assert.match(notices[0], /Saved chats deleted/)
    assert.equal(await pending(chat(2)), false)
  }
  const { limit, rows } = await second.history()
  assert.equal(limit, 5)
  assert.deepEqual(answers(rows), lock ? ['1'] : [])
})

test('demo never opens private storage', async t => {
  const { first, db } = await setup(t)
  const { root } = page(t, first, true)
  assert.equal(db.databases.size, 0)
  assert.equal(root.find('select'), undefined)
})

test('activity and chat history mount alone, each with its own purpose', async t => {
  const { first } = await setup(t)
  page(t, first)
  for (const [kind, own, other] of [['activity', 'Keep an activity log', 'Apply'], ['chats', 'Apply', 'Keep an activity log']]) {
    const root = new Element('main')
    const close = mountPrivateData(root, { privateData: first, signal: new AbortController().signal }, kind)
    await t.waitFor(() => assert.ok(root.find(own)))
    assert.ok(!root.find(other))
    close()
  }
})

for (const change of ['enable', 'clear', 're-enable']) test('a delayed first open cannot adopt consent from a later ' + change, async t => {
  const { first, second, db } = await setup(t)
  if (change !== 'enable') {
    await second.setActivity(true, null)
    await second.setHistoryLimit(5, null)
  }
  const gate = Promise.withResolvers()
  db.nextOpen = gate.promise
  const activity = first.record('unlock')
  const chat = start(first)
  if (change === 'clear') {
    await second.clearActivity((await second.activity()).revision)
    await second.clearHistory((await second.history()).revision)
  } else {
    if (change === 're-enable') {
      await second.setActivity(false, (await second.activity()).revision)
      await second.setHistoryLimit(0, (await second.history()).revision)
    }
    await second.setActivity(true, (await second.activity()).revision)
    await second.setHistoryLimit(5, (await second.history()).revision)
  }
  gate.resolve()
  assert.deepEqual([await activity, Boolean(await chat)], [false, false])
  assert.deepEqual((await first.activity()).rows, [])
  assert.deepEqual((await first.history()).rows, [])
  assert.equal(await first.record('sync'), true)
  assert.equal(await save(first, 1), true)
})

test('same journal in different local profiles has independent preferences, records and authenticated scopes', async t => {
  const { tab, db } = await setup(t)
  const a = tab('shared', 'profile-a'), b = tab('shared', 'profile-b')
  await a.setActivity(true, null)
  await a.setHistoryLimit(5, null)
  await save(a, 1)
  assert.equal((await b.activity()).enabled, false)
  assert.equal((await b.history()).limit, 0)
  const [source, other] = [...db.databases.values()]
  other.set('conversations', source.get('conversations'))
  await assert.rejects(b.history(), { code: 'DAMAGED' })
  a.vault.storageId = 'profile-b'
  await assert.rejects(a.history(), { name: 'AbortError' })
  assert.equal(await a.record('sync'), false)
})

test('retention uses event minutes across delayed commits, with most recent commit first on ties', async t => {
  const { first, second } = await setup(t)
  let now = 60000
  t.mock.method(Date, 'now', () => now)
  await first.setActivity(true, null)
  await first.setHistoryLimit(5, null)
  await second.activity()
  await second.history()
  const block = pause(first.vault, 'sealPrivate')
  const slow = first.record('backup')
  const oldChat = await start(first)
  const late = oldChat(chat(1))
  await block.waiting
  for (let n = 2; n <= 51; n++) {
    now = n * 60000
    assert.equal(await second.record('sync'), true)
    if (n <= 6) assert.equal(await save(second, n), true)
  }
  block.resume()
  const saved = await Promise.all([slow, late])
  const rows = (await second.activity()).rows
  assert.deepEqual(rows.map(row => row.at / 60000), Array.from({ length: 50 }, (_, i) => 51 - i))
  // A chat counts from its latest save. An activity entry keeps its event minute.
  assert.deepEqual((await second.history()).rows.map(row => row.at / 60000), [51, 6, 5, 4, 3])
  assert.deepEqual(saved, [false, true])
  await first.record('export')
  assert.deepEqual((await second.activity()).rows.slice(0, 2).map(row => row.action), ['export', 'sync'])
  const prior = await start(first)
  now += 60000
  await save(second, 53)
  assert.equal(await prior(chat(52)), true)
  assert.equal(await save(first, 54), true)
  assert.deepEqual(answers((await second.history()).rows), ['54', '52', '53', '1', '6'])
})

test('an open tab cannot use a new consent generation without observing it before dispatch', async t => {
  const { first, second } = await setup(t)
  await second.setActivity(true, null)
  await second.setHistoryLimit(5, null)
  await first.activity()
  await first.history()
  await second.clearActivity((await second.activity()).revision)
  await second.clearHistory((await second.history()).revision)
  // No broadcast or refresh. The first attempts discover the new generation.
  assert.equal(await first.record('backup'), false)
  assert.equal(await start(first), null)
  assert.deepEqual((await second.activity()).rows, [])
  assert.deepEqual((await second.history()).rows, [])
  assert.equal(await first.record('sync'), true)
  assert.equal(await save(first, 1), true)
})

test('a late consent read cannot undo a more recent choice observed by this tab', async t => {
  const { first, second } = await setup(t)
  await first.setActivity(true, null)
  const original = first.vault.openPrivate
  const block = pause(first.vault, 'openPrivate')
  const old = first.activity()
  await block.waiting
  await second.clearActivity((await second.activity()).revision)
  first.vault.openPrivate = original
  await first.activity()
  block.resume()
  await assert.rejects(old, { code: 'CHANGED' })
  assert.equal(await first.record('sync'), true)
})

const projectMarker = () => 'sk-' + crypto.randomUUID()
async function keySettings(t, privateData) {
  const ctx = { aiSession: {}, privateData, demo: false }
  await prepareAI(ctx)
  const { root, cleanup } = mountScreen(t, mountAISettings, ctx)
  const state = ctx.aiSession.readAI()
  const input = all(root, node => node.type === 'password')[0]
  const click = label => withText(root, 'button', label).click()
  return { ctx, state, root, cleanup, input, click }
}

test('device key is explicit, encrypted, journal scoped and cleared independently of model defaults', async t => {
  const { first, tab, stored } = await setup(t)
  const { ctx, input, click, state, root, cleanup } = await keySettings(t, first)
  assert.equal(stored().size, 0)
  const marker = projectMarker()
  input.value = marker
  click('Use until lock')
  const [model, effort] = all(root, node => node.tag === 'select')
  model.value = 'gpt-6-luna'
  effort.value = 'high'
  for (const field of [model, effort]) field.dispatchEvent(new Event('change'))
  await state.defaultsWrite
  assert.equal((await first.aiKey.read()).value, null)
  assert.deepEqual((await first.aiDefaults.read()).value, { model: model.value, effort: effort.value })
  click('Save on this device')
  await state.saving
  assert.equal(input.value, '')
  assert.equal(aiSummary(ctx).status, 'Key saved here')
  assert.equal(aiSummary(ctx).model, 'GPT 6 Luna')
  assert.equal(JSON.stringify(ctx.aiSession), '{}')
  for (const row of stored().values()) {
    assert.deepEqual(Object.keys(row).sort(), ['blob', 'revision'])
    assert.ok(!(await row.blob.text()).includes(marker))
  }
  cleanup()
  first.lock()
  clearAISession(ctx.aiSession)
  assert.equal(state.key, undefined)
  assert.equal((await tab('other').aiKey.read()).value, null)
  assert.equal((await tab('fictional', 'other-profile').aiKey.read()).value, null)
  const reopened = await keySettings(t, tab())
  assert.equal(reopened.state.key === marker, true)
  assert.equal(reopened.state.model, model.value)
  assert.equal(reopened.state.effort, effort.value)
  const controls = reviewControls(reopened.ctx, reopened.state, 250, () => {}, () => {})
  assert.equal(controls.ready(), true)
  assert.equal(await controls.dispatch(async () => controls.take() === marker), true)
  controls.changeKey()
  assert.equal(controls.ready(), false)
  const substitute = projectMarker()
  all(controls.node, node => node.type === 'password')[0].value = substitute
  assert.equal(controls.take() === substitute, true)
  assert.equal(controls.ready(), false)
  controls.dispose()
  assert.equal(reopened.state.key === marker, true)
  reopened.click('Clear key')
  await reopened.state.saving
  assert.equal(reopened.state.key, undefined)
  const last = await keySettings(t, tab())
  assert.equal(last.state.key, undefined)
  assert.equal(last.state.model, model.value)
  assert.equal(last.state.effort, effort.value)
})

test('revoking a saved key blocks another tab at dispatch, even without a broadcast', async t => {
  const { first, second } = await setup(t)
  const revision = await first.aiKey.save(null, projectMarker())
  const { ctx, state } = await keySettings(t, second)
  const controls = reviewControls(ctx, state, 100, () => {}, () => {})
  assert.equal(controls.ready(), true)
  const late = pause(second.vault, 'sealPrivate')
  const write = second.aiKey.save(revision, projectMarker())
  await late.waiting
  await first.aiKey.save(revision, null)
  late.resume()
  await assert.rejects(write, { code: 'CHANGED' })
  let calls = 0
  await assert.rejects(controls.dispatch(async () => { calls++ }), /verify the saved key/)
  assert.equal(calls, 0)
  assert.equal(state.key, undefined)
  assert.equal(controls.ready(), false)
  assert.equal((await second.aiKey.read()).value, null)
  controls.dispose()
})

test('damaged or locked storage never enables a saved key and failed saves keep editable input', async t => {
  const { first, second, db, stored } = await setup(t)
  const { state, input, click } = await keySettings(t, first)
  const marker = projectMarker()
  input.value = marker
  db.fail = true
  click('Save on this device')
  await state.saving
  assert.equal(state.key, undefined)
  assert.equal(input.value === marker, true)
  db.fail = false
  click('Save on this device')
  await state.saving
  const late = pause(second.vault, 'openPrivate')
  const ctx = { aiSession: {}, demo: false, privateData: second }
  const read = prepareAI(ctx)
  await late.waiting
  second.lock()
  clearAISession(ctx.aiSession)
  late.resume()
  await read
  assert.deepEqual(ctx.aiSession, {})
  stored().get('ai-key').blob = new Blob(['damaged'])
  const damaged = await keySettings(t, first)
  assert.equal(damaged.state.key, undefined)
  assert.equal(damaged.state.keyDamaged, true)
  damaged.click('Clear key')
  await damaged.state.saving
  assert.equal((await first.aiKey.read()).value, null)
})

test('usage falls back to a labeled session list without private storage and keeps pricing available', t => {
  const ctx = { aiSession: {}, demo: false }
  assert.equal(aiSummary(ctx).status, 'No key')
  for (let n = 0; n < 21; n++) trackRequest(ctx, 'Chat', 'gpt-6-luna')('Example ' + n)
  const { root } = mountScreen(t, mountAIUsage, ctx)
  assert.equal(all(root, node => node.textContent.includes('Example ')).length, 20)
  assert.ok(all(root, node => node.textContent.includes('locking clears this list')).length)
  const rates = withText(root, 'summary', 'Pricing and data policies').parentNode
  assert.equal(rates.tag, 'details')
  assert.ok(!rates.open)
  assert.ok(withText(rates, 'a', 'API pricing'))
  clearAISession(ctx.aiSession)
  assert.equal(ctx.aiSession.readAI, undefined)
})

const spent = (input, output, dollars) => input + ' input tokens and ' + output + ' output tokens · estimated $' + dollars + ' USD'

test('AI usage survives a lock with monthly totals, separates unknown costs and stores no content', async t => {
  const { first, tab, stored } = await setup(t)
  const ctx = { aiSession: {}, privateData: first, demo: false }
  trackRequest(ctx, 'Chat', 'gpt-6-luna')(spent(400, 50, '0.0012'))
  trackRequest(ctx, 'Analysis', 'gpt-6.2-sol')('')
  trackRequest(ctx, 'Chat', 'gpt-6-luna')
  await first.usage.settled()
  const row = stored().get('ai-usage')
  assert.deepEqual(Object.keys(row).sort(), ['blob', 'revision'])
  assert.ok(!(await row.blob.text()).includes('Chat'))
  first.lock()
  const next = tab()
  const { rows, months } = await next.usage.read()
  assert.deepEqual(rows.map(item => item.feature), ['Chat', 'Analysis', 'Chat'])
  assert.deepEqual(Object.keys(rows[2]).sort(), ['at', 'cost', 'feature', 'id', 'input', 'model', 'output'])
  assert.deepEqual(Object.keys(rows[0]).sort(), ['at', 'feature', 'id', 'model'])
  assert.equal(months.length, 1)
  assert.deepEqual({ ...months[0], month: '' }, { month: '', requests: 3, priced: 1, input: 400, output: 50, cost: 1200 })
  assert.deepEqual((await tab('fictional', 'other-profile').usage.read()).rows, [])
  assert.equal((await next.activity()).rows.length, 0)
})

test('usage merges across tabs, keeps totals past the list limit and ignores a reply after clearing', async t => {
  const { first, second } = await setup(t)
  for (let n = 0; n < 55; n++) {
    const data = n % 2 ? first : second
    data.usage.complete(data.usage.begin('Chat', 'gpt-6-luna'), { input: 1, output: 1, cost: 10 })
  }
  await Promise.all([first.usage.settled(), second.usage.settled()])
  const saved = await first.usage.read()
  assert.equal(saved.rows.length, 50)
  assert.equal(saved.months[0].requests, 55)
  assert.equal(saved.months[0].cost, 550)
  const late = first.usage.begin('Chat', 'gpt-6-luna')
  await first.usage.settled()
  await second.usage.clear((await second.usage.read()).revision)
  first.usage.complete(late, { input: 1, output: 1, cost: 10 })
  await first.usage.settled()
  assert.deepEqual((await first.usage.read()).months, [])
  await assert.rejects(first.usage.clear(saved.revision), { code: 'CHANGED' })
})

test('unsaved or damaged usage is reported instead of shown as zero', async t => {
  const { first, second, stored, db } = await setup(t)
  db.fail = true
  first.usage.begin('Chat', 'gpt-6-luna')
  await first.usage.settled()
  assert.equal((await first.usage.read()).missed, true)
  db.fail = false
  assert.equal(first.usage.begin('Unlisted', 'gpt-6-luna'), undefined)
  first.usage.begin('Chat', 'gpt-6-luna')
  await first.usage.settled()
  const row = stored().get('ai-usage')
  row.blob = new Blob(['damaged'])
  await assert.rejects(second.usage.read(), { code: 'DAMAGED' })
  second.usage.begin('Chat', 'gpt-6-luna')
  await second.usage.settled()
  assert.equal(stored().get('ai-usage').revision, row.revision)
  await second.usage.clear(row.revision)
  assert.deepEqual((await second.usage.read()).months, [])
})

test('an unknown cost shows its limit only when every one is known, in a record of its own', async t => {
  const { first, tab, stored } = await setup(t)
  const ctx = { aiSession: {}, privateData: first, demo: false }
  trackRequest(ctx, 'Chat', 'gpt-6-luna', 0.0021)
  trackRequest(ctx, 'Chat', 'gpt-6.2-sol', 0.0455)
  trackRequest(ctx, 'Chat', 'gpt-6-luna', 0.003)(spent(400, 50, '0.0012'))
  await first.usage.settled()
  const shown = (root, pattern) => all(root, node => pattern.test(node.textContent)).length
  const { root } = mountScreen(t, mountAIUsage, ctx)
  await t.waitFor(() => assert.equal(shown(root, /^3 requests · about \$0\.0012 plus 2 with unknown cost, up to about \$0\.0476$/), 2))
  assert.equal(shown(root, /GPT 6\.2 Sol · Cost unknown, up to about \$0\.0455$/), 1)
  assert.ok(stored().has('usage-limits'))
  // One request without a limit makes the total unknown again.
  trackRequest(ctx, 'Analysis', 'gpt-6.2-sol')
  await first.usage.settled()
  await t.waitFor(() => assert.equal(shown(root, /plus 3 with unknown cost$/), 2))
  first.lock()
  const next = tab()
  const saved = await next.usage.read()
  assert.deepEqual(saved.rows.map(row => row.limit), [undefined, undefined, 45500, 2100])
  await next.usage.clear(saved.revision)
  assert.equal((await tab().usage.read()).rows.length, 0)
  const session = { aiSession: {}, demo: false }
  trackRequest(session, 'Chat', 'gpt-6-luna', 0.0021)
  assert.equal(shown(mountScreen(t, mountAIUsage, session).root, /Cost unknown, up to about \$0\.0021\. Check OpenAI billing\.$/), 1)
})

test('Usage & cost shows saved totals, says when a cost is unknown and clears after confirmation', async t => {
  const { first, second } = await setup(t)
  const ctx = { aiSession: {}, privateData: first, demo: false }
  trackRequest(ctx, 'Chat', 'gpt-6-luna')(usageSummary({ input_tokens: 1400, output_tokens: 50 }, 'gpt-6-luna', 100))
  trackRequest(ctx, 'Analysis', 'gpt-6.2-sol')
  await first.usage.settled()
  const { root } = mountScreen(t, mountAIUsage, ctx)
  const shown = pattern => all(root, node => pattern.test(node.textContent)).length
  await t.waitFor(() => assert.equal(shown(/^2 requests · about \$\d\.\d{4} plus 1 with unknown cost$/), 2))
  assert.ok(shown(/stays after you lock/))
  assert.ok(shown(/1,400 input tokens, 50 output tokens/))
  let answer = false
  replace(t, 'confirm', () => answer)
  withText(root, 'button', 'Clear usage history').click()
  assert.equal((await second.usage.read()).rows.length, 2)
  answer = true
  withText(root, 'button', 'Clear usage history').click()
  await t.waitFor(() => assert.equal(shown(/^No requests · \$0$/), 2))
  assert.deepEqual((await second.usage.read()).rows, [])
})

test('an unlock is recorded after the first read only while the log is on', async t => {
  const { first, tab } = await setup(t)
  const unlock = data => data.activity().then(() => data.record('unlock'))
  assert.equal(await unlock(tab()), false)
  await first.setActivity(true, null)
  assert.equal(await unlock(tab()), true)
  assert.deepEqual((await first.activity()).rows.map(row => row.action), ['unlock'])
})

test('an unfinished question is kept only while chats are saved, and clearing them clears it', async t => {
  const { first: data, second } = await setup(t)
  const draft = { id: crypto.randomUUID(), text: 'Is my part wider?', photos: ['PHOTO_SOURCE'] }
  assert.equal(await data.chatDraft.save(draft), false)
  assert.equal(await data.chatDraft.read(), null)
  await data.setHistoryLimit(20, (await data.history()).revision)
  assert.equal(await data.chatDraft.save(draft), true)
  assert.deepEqual(await second.chatDraft.read(), draft)
  for (const clear of [
    async () => data.clearHistory((await data.history()).revision),
    async () => data.setHistoryLimit(0, (await data.history()).revision),
  ]) {
    await data.setHistoryLimit(20, (await data.history()).revision)
    await data.chatDraft.save(draft)
    await clear()
    await data.setHistoryLimit(20, (await data.history()).revision)
    assert.equal(await data.chatDraft.read(), null)
  }
  await assert.rejects(data.chatDraft.save({ ...draft, photo: undefined, photos: [{ blob: 1 }] }))
})
