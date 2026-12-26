import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as tick } from 'node:timers/promises'

async function until(ready) {
  for (let i = 0; !ready() && i < 200; ++i) await tick(5)
  assert.ok(ready())
}
import { createDriveAccess, hasDriveChoice, forgetDriveAccess } from '../src/drive-access.mjs'
import { create, restore, unlock } from '../src/vault.mjs'
import { emptyJournal } from '../src/shared.mjs'
import { createJournalSync } from '../src/journal-sync.mjs'
import { checkpoint, initialCheckpoint } from '../src/journal-sync-state.mjs'

const ticket = () => 'v1.' + crypto.randomUUID() + crypto.randomUUID()
const accountId = 'fixture'
const grant = () => ({ accountId, token: crypto.randomUUID(), email: 'test@example.invalid', expires: Date.now() + 3600000 })
const secret = 'fictional test fixture'
const client = '123-test.apps.googleusercontent.com'

function database() {
  const databases = new Map()
  let tail = Promise.resolve()
  return {
    databases,
    open(name) {
      const request = {}
      queueMicrotask(() => {
        const present = databases.has(name)
        if (!present) databases.set(name, new Map())
        const stores = databases.get(name)
        request.result = {
          name, close() {},
          createObjectStore(key) { stores.set(key, new Map()) },
          transaction() {
            const tasks = []
            let copy, aborted = false
            const tx = {
              abort() { aborted = true },
              objectStore(key) {
                function enqueue(visit) {
                  const entry = {}
                  tasks.push(() => {
                    entry.result = structuredClone(visit(copy.get(key)))
                    entry.onsuccess?.()
                  })
                  return entry
                }
                return {
                  get: id => enqueue(rows => rows.get(id)),
                  getAll: () => enqueue(rows => [...rows.values()]),
                  count: () => enqueue(rows => rows.size),
                  put: (value, id) => enqueue(rows => { rows.set(id, value) }),
                  delete: id => enqueue(rows => rows.delete(id)),
                }
              },
            }
            tail = tail.then(() => {
              copy = structuredClone(stores)
              for (const task of tasks) if (!aborted) task()
              if (!aborted) for (const [key, rows] of copy) stores.set(key, rows)
              if (aborted) tx.onabort?.()
              else tx.oncomplete?.()
            })
            return tx
          },
        }
        if (!present) request.onupgradeneeded?.()
        request.onsuccess()
      })
      return request
    },
  }
}

function environment(t) {
  const values = new Map(), locks = new Map(), host = new EventTarget()
  const localStorage = {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  }
  const navigator = { onLine: true, locks: { request(name, { signal }, action) {
    const next = (locks.get(name) ?? Promise.resolve()).then(() => { signal.throwIfAborted(); return action() })
    locks.set(name, next.catch(() => {}))
    return next
  } } }
  const indexedDB = database()
  for (const [key, value] of Object.entries({ indexedDB, localStorage, navigator,
    addEventListener: host.addEventListener.bind(host), BroadcastChannel: undefined })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key])
  }
  return { values, host, rows: () => indexedDB.databases.get('hair-stills-drive-access-v1')?.get('tickets') }
}

function session(t, vault, renew, options = {}) {
  const lifetime = new AbortController()
  const signal = lifetime.signal
  const drive = { connection: options.connection ?? null }
  const notices = []
  const sync = createJournalSync({ vault, drive, signal, store: { get: () => vault.journal },
    connect: () => { throw Error('no external calls') } })
  const access = createDriveAccess({ vault, signal, drive, sync, renew, client: options.client ?? client, notify: m => notices.push(m) })
  function close() { lifetime.abort(); vault.close() }
  t.after(close)
  return { drive, sync, access, notices, close, start: value => access.start(drive.connection, value) }
}

async function enroll(t, value = ticket(), link = true) {
  const vault = await create(secret, emptyJournal())
  if (link) await checkpoint(vault.storageId).write(null, initialCheckpoint(accountId))
  const tab = session(t, vault, undefined, { connection: grant() })
  await tab.start(value)
  assert.equal(tab.access.remembered(), true)
  return { ...tab, vault, value }
}

test('opt-in is encrypted, not synced or exported, resumes after unlock and forget survives immediate lock', async t => {
  const { values, rows } = environment(t)
  const first = await enroll(t)
  const { value, vault } = first
  const storageId = vault.storageId
  assert.ok(hasDriveChoice(storageId))
  const record = rows().get(vault.storageId)
  const backup = await vault.backup()
  for (const marker of [value, first.drive.connection.token, first.drive.connection.email]) {
    for (const bytes of [record.blob, backup, (await vault.committedBackup()).blob]) assert.equal((await bytes.text()).includes(marker), false)
    for (const data of [[...values], record, await checkpoint(vault.storageId).read(), first.notices]) {
      assert.equal(JSON.stringify(data).includes(marker), false)
    }
  }
  first.close()
  const inputs = []
  const renew = async (clientId, saved, id) => {
    inputs.push([clientId === client, saved === value, id === accountId])
    return { connection: grant(), ticket: saved }
  }
  const second = session(t, await unlock(secret), renew)
  await second.start()
  await until(() => second.drive.connection)
  assert.equal(second.drive.connection?.accountId, accountId)
  assert.equal('ticket' in second.drive.connection, false)
  assert.deepEqual(inputs, [[true,true,true]])
  const done = second.access.forget()
  second.close()
  assert.equal(await done, true)
  assert.equal(hasDriveChoice(storageId),false)
  assert.equal(rows().size, 0)
  assert.equal(values.size, 0)
  const next = session(t, await unlock(secret), renew)
  await next.start()
  await tick()
  assert.equal(next.drive.connection, null)
  assert.equal(inputs.length, 1)
})

test('a restored copy, different OAuth client and different Drive account cannot spend a saved ticket', async t => {
  environment(t)
  const first = await enroll(t)
  const local = await restore(await first.vault.backup(), secret, {slot:'0'.repeat(64)})
  await checkpoint(local.storageId).write(null, initialCheckpoint(accountId))
  const originalId = first.vault.storageId
  first.close()
  let requests = 0
  const renew = () => { requests++; throw Error() }
  await session(t, local, renew).start()
  await session(t, await unlock(secret), renew, {client:'123-other.apps.googleusercontent.com'}).start()
  const link = checkpoint(originalId)
  await link.write(await link.read(), initialCheckpoint('other'))
  await session(t, await unlock(secret), renew).start()
  await tick()
  assert.equal(requests, 0)
})

test('manual sign-in before sync, pause and offline unlock send nothing until explicitly enabled and online', async t => {
  const { host } = environment(t)
  const first = await enroll(t, ticket(), false)
  const link = checkpoint(first.vault.storageId)
  first.close()
  let requests = 0
  const renew = async (_, saved) => { requests++; return { connection: grant(), ticket: saved } }
  const tab = session(t, await unlock(secret), renew)
  await tab.start()
  await tick()
  assert.equal(requests, 0)
  tab.close()
  const paused = await link.write(null, { ...initialCheckpoint(accountId), enabled: false })
  const next = session(t, await unlock(secret), renew)
  await next.start()
  await tick()
  assert.equal(requests, 0)
  next.close()
  await link.write(paused, initialCheckpoint(accountId))
  navigator.onLine = false
  const third = session(t, await unlock(secret), renew)
  await third.start()
  await tick()
  assert.equal(requests, 0)
  navigator.onLine = true
  host.dispatchEvent(new Event('online'))
  await until(() => third.drive.connection)
  assert.equal(requests, 1)
  assert.equal(third.drive.connection?.accountId, accountId)
})

test('concurrent unlocked tabs serialize rotations, and a delayed rotation cannot undo disconnect', async t => {
  const { rows } = environment(t)
  const first = await enroll(t)
  first.close()
  const second = await unlock(secret), third = await unlock(secret)
  const next = ticket(), gate = Promise.withResolvers(), late = Promise.withResolvers()
  const calls = []
  const renew = async (_, saved) => {
    calls.push(saved === first.value ? 1 : saved === next ? 2 : 0)
    await (calls.length === 1 ? gate : late).promise
    return { connection: grant(), ticket: next }
  }
  const a = session(t, second, renew), b = session(t, third, renew)
  await a.start()
  await b.start()
  await until(() => calls.length === 1)
  assert.deepEqual(calls, [1])
  gate.resolve()
  await until(() => calls.length === 2)
  assert.deepEqual(calls, [1,2])
  await a.access.forget()
  late.resolve()
  await tick()
  assert.equal(b.drive.connection, null)
  assert.equal(rows().size, 0)
})

test('explicit disconnect while enrollment is still encrypting prevents late storage', async t => {
  const { values, rows } = environment(t)
  const vault = await create(secret, emptyJournal())
  const gate = Promise.withResolvers(), seal = vault.sealPrivate
  vault.sealPrivate = async (...args) => {
    const bytes = await seal.call(vault, ...args)
    await gate.promise
    return bytes
  }
  const tab = session(t, vault, undefined, { connection: grant() })
  const enrollment = tab.start(ticket())
  await until(() => values.size)
  const cleared = tab.access.forget()
  gate.resolve()
  await enrollment
  assert.equal(await cleared, true)
  assert.equal(rows().size, 0)
  assert.equal(values.size, 0)
  assert.equal(tab.drive.connection, null)
})

test('a permanent rejection clears consent but an older response cannot erase a newer enrollment', async t => {
  const { rows } = environment(t)
  const prior = await enroll(t)
  prior.close()
  const gate = Promise.withResolvers()
  let sent = false
  const reject = async () => { throw Object.assign(Error(), { permanent: true }) }
  const first = session(t, await unlock(secret), async () => { sent = true; await gate.promise; return reject() })
  const concurrent = await unlock(secret)
  await first.start()
  await until(() => sent)
  const latest = session(t, concurrent, undefined, { connection: grant() })
  await latest.start(ticket())
  gate.resolve()
  await tick()
  assert.ok(latest.access.remembered())
  latest.close()
  const next = session(t, await unlock(secret), reject)
  await next.start()
  await until(() => rows().size === 0)
  assert.equal(next.access.remembered(), false)
  assert.equal(next.drive.connection, null)
  assert.match(next.notices.at(-1), /Reconnect/)
})

test('paused or locked during exchange never activates a late grant', async t => {
  environment(t)
  const first = await enroll(t)
  first.close()
  for (const action of ['lock','pause']) {
    const gate = Promise.withResolvers()
    let sent = false
    const tab = session(t, await unlock(secret), async (_, saved) => {
      sent = true
      await gate.promise
      return { connection: grant(), ticket: saved }
    })
    await tab.start()
    await until(() => sent)
    if (action === 'pause') await tab.sync.configure(false)
    else tab.close()
    gate.resolve()
    await tick(10)
    assert.equal(tab.drive.connection, null)
  }
})

test('ordinary manual visits preserve consent, while disabled storage and declined consent never create it', async t => {
  const { values } = environment(t)
  const vault = await create(secret, emptyJournal())
  const tab = session(t, vault, undefined, { connection: grant() })
  await tab.start(null)
  assert.match(tab.notices.at(-1), /could not be saved/)
  assert.equal(tab.access.remembered(), false)
  tab.close()
  const available = navigator.locks
  navigator.locks = undefined
  const limited = session(t, await unlock(secret), undefined, { connection: grant() })
  await limited.start(ticket())
  assert.equal(values.size, 0)
  assert.ok(limited.drive.connection)
  limited.close()
  navigator.locks = available
  const enabled = session(t, await unlock(secret), undefined, { connection: grant() })
  await enabled.start(ticket())
  enabled.close()
  const manual = session(t, await unlock(secret), undefined, { connection: grant() })
  await manual.start()
  assert.equal(manual.access.remembered(), true)
  assert.equal(await manual.access.forget(), true)
  assert.equal(values.size, 0)
})

test('proactive renewal waits through a transfer, coalesces retries and outlasts an outage', async t => {
  const { host } = environment(t)
  const first = await enroll(t)
  first.close()
  const vault = await unlock(secret)
  t.after(() => vault.close())
  const drive = { connection: grant() }
  const now = Date.now()
  drive.connection.expires = now + 31_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  let requests = 0, busy = true, pending, retry = true
  const silent = []
  const sync = {
    unanswered: value => silent.push(value),
    read: () => ({ enabled: true, accountId }), busy: () => busy, subscribe: visit => visit(),
    connected: (connection, guard) => { if (guard()) drive.connection = connection },
  }
  const notices = []
  const access = createDriveAccess({ vault, client, sync, drive, signal: lifetime.signal,
    notify: m => notices.push(m),
    renew: async (_, saved) => {
      requests++
      if (retry) throw Error()
      return { connection: grant(), ticket: saved }
    },
  })
  await access.start(drive.connection)
  t.mock.timers.tick(5000)
  await tick()
  assert.equal(requests, 0)
  busy = false
  host.dispatchEvent(new Event('focus'))
  await until(() => requests === 1)
  // An outage lasts as long as it lasts. It never becomes "sign in again".
  let expected = 1
  for (const delay of [15000, 60000, 180000, 300000, 300000]) {
    t.mock.timers.tick(delay - 1)
    await tick()
    assert.equal(requests, expected)
    t.mock.timers.tick(1)
    expected++
    await until(() => requests === expected)
  }
  // Coming back tries sooner, with some distance to the last attempt.
  host.dispatchEvent(new Event('focus'))
  t.mock.timers.tick(29000)
  await tick()
  assert.equal(requests, expected)
  t.mock.timers.tick(1000)
  expected++
  await until(() => requests === expected)
  assert.deepEqual(silent.slice(-1), [true])
  assert.ok(!notices.some(n => /Reconnect/.test(n)))
  retry = false
  pending = access.retry()
  assert.equal(access.retry(), pending)
  await pending
  assert.equal(requests, expected + 1)
  assert.deepEqual(silent.slice(-1), [false])
  assert.ok(drive.connection.expires > Date.now())
})

test('a journal left open for hours renews on screen and reconnects after a hidden page returns', async t => {
  environment(t)
  const first = await enroll(t)
  first.close()
  const vault = await unlock(secret)
  t.after(() => vault.close())
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const page = Object.assign(new EventTarget(), { hidden: false })
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true })
  t.after(() => old ? Object.defineProperty(globalThis, 'document', old) : delete globalThis.document)
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const hour = () => ({ ...grant(), expires: Date.now() + 3_600_000 })
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const drive = { connection: hour() }
  let requests = 0
  const sync = {
    read: () => ({ enabled: true, accountId }), busy: () => false, subscribe: visit => visit(),
    connected: (connection, guard) => { if (guard()) drive.connection = connection },
  }
  const access = createDriveAccess({ vault, client, sync, drive, signal: lifetime.signal,
    renew: async (_, saved) => { requests++; return { connection: hour(), ticket: saved } } })
  await access.start(drive.connection)
  for (let hours = 1; hours <= 3; hours++) {
    t.mock.timers.tick(3_570_000)
    await until(() => requests === hours && !access.reconnecting() && drive.connection.expires > Date.now() + 3_500_000)
    await tick()
  }
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  t.mock.timers.tick(3_600_000 * 5)
  await tick()
  assert.equal(requests, 3)
  // The sync coordinator drops an expired connection and shows Reconnect.
  drive.connection = null
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  await until(() => requests === 4 && drive.connection)
  assert.ok(drive.connection.expires > Date.now())
})

test('a different account cannot replace the original enrollment while paused', async t => {
  const { rows, values } = environment(t)
  const prior = await enroll(t)
  const link = checkpoint(prior.vault.storageId)
  await link.write(await link.read(), { ...initialCheckpoint(accountId), enabled:false })
  const before = [...values]
  const originalRevision = rows().get(prior.vault.storageId).revision
  prior.close()
  const wrong = session(t, await unlock(secret), undefined, { connection:{ ...grant(), accountId:'another' } })
  await wrong.start(ticket())
  assert.match(wrong.notices.at(-1), /could not be saved/)
  assert.deepEqual([...values], before)
  assert.equal([...rows().values()][0].revision, originalRevision)
})

test('repeated Drive refusals of fresh access eventually stop even when the last wait exceeds one minute', async t => {
  environment(t)
  const first = await enroll(t)
  first.close()
  const vault = await unlock(secret)
  t.after(() => vault.close())
  const drive = { connection: null }
  t.mock.timers.enable({ apis: ['Date','setTimeout'], now: Date.now() })
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  let attempts = 0, changed
  const sync = {
    read: () => ({ enabled:true, accountId }), busy: () => false,
    subscribe(visit) { changed = visit; visit() },
    async connected(connection, guard) {
      if (guard()) {
        attempts++
        drive.connection = connection
        changed()
        drive.connection = null
        changed()
      }
    },
  }
  const notices = []
  const access = createDriveAccess({ vault, client, sync, drive, signal: lifetime.signal,
    notify: m => notices.push(m), renew: async (_, saved) => ({ connection:grant(), ticket:saved }) })
  await access.start()
  for (const [index, wait] of [15000,60000,180000].entries()) {
    await until(() => attempts === index + 1)
    t.mock.timers.tick(wait)
  }
  await until(() => attempts === 4)
  t.mock.timers.tick(3600000)
  await tick()
  assert.equal(attempts,4)
  assert.match(notices.at(-1), /Reconnect/)
})

test('logout while locked forgets the ticket even before sync was enabled', async t => {
  const { rows } = environment(t)
  const first = await enroll(t, ticket(), false)
  const id = first.vault.storageId
  first.close()
  assert.ok(rows().has(id))
  const cleared = forgetDriveAccess(id)
  assert.equal(hasDriveChoice(id), false)
  assert.equal(await cleared, true)
  assert.equal(rows().has(id), false)
})
