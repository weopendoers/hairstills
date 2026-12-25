const storeName = 'local'
const changed = () => Object.assign(new Error('This list changed. Review it and try again.'), { code: 'CHANGED' })
const unavailable = () => new Error('Check browser storage and try again.')
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const minute = () => Math.floor(Date.now() / 60000) * 60000
const validTime = at => Number.isSafeInteger(at) && at % 60000 === 0 && Number.isFinite(new Date(at).getTime())

export const actions = Object.freeze({
  unlock: 'Journal unlocked',
  sync: 'Drive sync completed',
  backup: 'Encrypted backup requested',
  export: 'Journal export requested',
  ai: 'AI request sent',
  'chat-export': 'Chat download requested',
})
export const limits = Object.freeze([0, 5, 20, 50])

const validAction = action => typeof action === 'string' && Object.hasOwn(actions, action)
const textOnly = value => typeof value === 'string' && value.length <= 32000 && value.trim().length > 0 &&
  !/(?:data\s*:\s*(?:image\/|[^,\s]*;base64,)|blob:(?:https?:|null\/)|[A-Za-z0-9+/]{256,})/i.test(value)
const validRow = (kind, row) => validTime(row.at) && (kind === 'activity'
  ? validAction(row.action) && Object.keys(row).length === 2
  : uuid(row.id) && textOnly(row.question) && textOnly(row.answer) && Object.keys(row).length === 4)

function validState(kind, state) {
  return uuid(state.generation) && Array.isArray(state.rows) &&
    (kind === 'activity' ? typeof state.enabled === 'boolean' && state.rows.length <= 50
      : limits.includes(state.limit) && state.rows.length <= state.limit &&
        new Set(state.rows.map(row => row.id)).size === state.rows.length) &&
    state.rows.every(row => validRow(kind, row))
}

// One entry per provider request plus totals per calendar month. Entries keep
// the counts OpenAI reported, never a prompt, reply, photo reference or key.
const usageRows = 50, usageMonths = 240
const count = value => Number.isSafeInteger(value) && value >= 0
const spend = item => count(item.input) && count(item.output) && count(item.cost)
const usageFeatures = Object.freeze(['Chat', 'Analysis'])
const validEntry = row => uuid(row.id) && validTime(row.at) && usageFeatures.includes(row.feature) &&
  typeof row.model === 'string' && /^[\w.-]{1,60}$/.test(row.model) &&
  (Object.keys(row).length === 4 || (Object.keys(row).length === 7 && spend(row)))
const validMonth = item => /^\d{4}-\d{2}$/.test(item.month) && count(item.requests) && count(item.priced) &&
  item.priced <= item.requests && spend(item)
const validUsage = state => Array.isArray(state?.rows) && state.rows.length <= usageRows && state.rows.every(validEntry) &&
  Array.isArray(state.months) && state.months.length <= usageMonths && state.months.every(validMonth)
export function usageMonth(at) {
  const date = new Date(at)
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
}

function open(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    let blocked = false
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onerror = request.onblocked = () => { blocked = true; reject(unavailable()) }
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

// The session holds no decrypted history between calls. Each list has an
// independent revision for transactions and a consent generation for late work.
export function createPrivateData(vault, signal) {
  const id = vault.storageId ?? vault.journalId
  const name = 'hair-stills-private-v1-' + id
  const events = new EventTarget()
  let connection, channel
  function check() {
    if (signal.aborted || !id || (vault.storageId ?? vault.journalId) !== id) throw new DOMException('Journal locked.', 'AbortError')
  }
  check()
  try {
    channel = new BroadcastChannel(name)
    channel.onmessage = ({ data }) => {
      if (data === 'activity' || data === 'chats' || data === 'ai-key' || data === 'ai-usage') events.dispatchEvent(new Event(data))
    }
  } catch { /* Cross-tab notifications are optional. Transactions guard every write. */ }
  signal.addEventListener('abort', () => {
    channel?.close()
    connection?.then(db => db.close(), () => {})
  }, { once: true })

  async function transact(kind, mode, visit) {
    check()
    const opening = connection ??= open(name)
    let db
    try {
      db = await opening
    } catch {
      if (connection === opening) connection = null
      throw unavailable()
    }
    check()
    // Reopen on the next operation. Never replay an interrupted write.
    db.onclose = db.onversionchange = () => {
      db.close()
      if (connection === opening) connection = null
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode, { durability: 'strict' })
      const store = tx.objectStore(storeName)
      const read = store.get(kind)
      let result, failure
      const abort = () => {
        try { tx.abort() } catch { /* Already finished. */ }
      }
      signal.addEventListener('abort', abort, { once: true })
      tx.onabort = tx.oncomplete = event => {
        signal.removeEventListener('abort', abort)
        try {
          check()
          if (event.type === 'abort') throw failure ?? unavailable()
          resolve(result)
        } catch (error) { reject(error) }
      }
      read.onsuccess = () => {
        try {
          check()
          result = visit(read.result, store)
        } catch (error) {
          failure = error
          abort()
        }
      }
    })
  }

  function compare(kind, expected, mode, visit) {
    return transact(kind, mode, (current, store) => {
      if ((current === undefined ? null : current?.revision) !== expected) throw changed()
      return visit?.(store)
    })
  }

  // AI settings never enter the journal manifest or history export. Separate
  // revisions keep a delayed model change from writing a cleared key back.
  function privateSetting(kind, maxBytes = 4096) {
    return {
      async read() {
        const row = await transact(kind, 'readonly', value => value)
        if (row === undefined) return { revision: null, value: null }
        const revision = row?.revision
        let value
        try {
          if (!uuid(revision) || !(row.blob instanceof Blob) || row.blob.size > maxBytes) throw unavailable()
          value = await vault.openPrivate(kind + '/' + revision, row.blob)
        } catch {
          check()
          return { revision, damaged: true }
        }
        await compare(kind, revision, 'readonly')
        return { revision, value }
      },
      async save(expected, value) {
        check()
        const revision = crypto.randomUUID()
        const blob = await vault.sealPrivate(kind + '/' + revision, value)
        await compare(kind, expected, 'readwrite', store => store.put({ revision, blob }, kind))
        if (kind !== 'ai-defaults') {
          try { channel?.postMessage(kind) } catch { /* Dispatch checks the revision too. */ }
        }
        return revision
      },
    }
  }

  // Cache only authenticated consent, never rows. A slow read must not
  // replace the choice observed by a newer read or committed write.
  const consent = {}, latest = {}
  function remember(kind, state) {
    latest[kind] = null
    consent[kind] = (kind === 'activity' ? state.enabled : state.limit) ? state.generation : null
  }

  async function read(kind) {
    const ticket = latest[kind] = {}
    const state = await snapshot(kind)
    check()
    if (latest[kind] === ticket) remember(kind, state)
    return state
  }

  async function snapshot(kind) {
    const raw = await transact(kind, 'readonly', value => value)
    check()
    if (raw === undefined) return { revision: null, generation: null, rows: [], ...(kind === 'activity' ? { enabled: false } : { limit: 0 }) }
    try {
      if (!uuid(raw.revision) || !(raw.blob instanceof Blob) || raw.blob.size > 20 * 1024 * 1024) throw unavailable()
      const state = await vault.openPrivate(kind + '/' + raw.revision, raw.blob)
      check()
      if (!validState(kind, state)) throw unavailable()
      // Normalize earlier snapshots that may have been written out of order.
      state.rows.sort((a, b) => b.at - a.at)
      return { ...state, revision: raw.revision }
    } catch {
      check()
      throw Object.assign(unavailable(), { code: 'DAMAGED', revision: raw?.revision })
    }
  }

  async function write(kind, { revision: before, ...state }) {
    check()
    const revision = crypto.randomUUID()
    const blob = await vault.sealPrivate(kind + '/' + revision, state)
    check()
    await compare(kind, before, 'readwrite', store => store.put({ revision, blob }, kind))
    check()
    remember(kind, state)
    if (kind === 'activity' && !state.rows.length) missed = false
    events.dispatchEvent(new Event(kind))
    try { channel?.postMessage(kind) } catch { /* The write already committed. */ }
  }

  async function list(kind) {
    const { generation, ...state } = await read(kind)
    await compare(kind, state.revision, 'readonly')
    check()
    return state
  }

  // All explicit changes, including a clear of an empty list, invalidate
  // outstanding submissions. A stale settings page must review the new state.
  async function change(kind, revision, update) {
    const state = await read(kind)
    if (revision !== state.revision) throw changed()
    update(state)
    state.generation = crypto.randomUUID()
    await write(kind, state)
  }

  async function append(kind, generation, row) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const state = await read(kind)
      const limit = kind === 'activity' ? (state.enabled ? 50 : 0) : state.limit
      if (!limit || state.generation !== generation) return false
      // Equal minutes use reverse commit order without storing finer times.
      const index = state.rows.findIndex(item => item.at <= row.at)
      if (index < 0 && state.rows.length >= limit) return false
      state.rows.splice(index < 0 ? state.rows.length : index, 0, row)
      if (state.rows.length > limit) state.rows.pop()
      try {
        await write(kind, state)
        return true
      } catch (error) {
        if (error.code !== 'CHANGED') throw error
      }
    }
    throw changed()
  }

  let tail = Promise.resolve(), missed = false
  function missedActivity() {
    if (!signal.aborted && !missed) {
      missed = true
      events.dispatchEvent(new Event('activity'))
    }
    return false
  }
  function record(action) {
    if (!validAction(action) || signal.aborted) return Promise.resolve(false)
    // Never let a later database open or preference change authorize this event.
    const generation = consent.activity
    if (!generation) return read('activity').then(() => false, missedActivity)
    const row = { action, at: minute() }
    const job = tail.then(() => append('activity', generation, row))
    tail = job.catch(missedActivity)
    return tail
  }

  // Usage is a running record, so concurrent tabs merge instead of asking for
  // a review. A write that fails is reported and never delays the request.
  const usageRecord = privateSetting('ai-usage', 64 * 1024)
  const damagedUsage = revision => Object.assign(unavailable(), { code: 'DAMAGED', revision })
  let usageTail = Promise.resolve(), usageMissed = false
  async function readUsage() {
    const { revision, value, damaged } = await usageRecord.read()
    if (damaged || (value && !validUsage(value))) throw damagedUsage(revision)
    return { revision, rows: value?.rows ?? [], months: value?.months ?? [] }
  }
  async function changeUsage(update) {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const { revision, ...state } = await readUsage()
        if (update(state) === false) return
        await usageRecord.save(revision, state)
        events.dispatchEvent(new Event('ai-usage'))
        return
      } catch (error) {
        if (error.code !== 'CHANGED') throw error
        // Two tabs in step could keep replacing each other's read.
        await new Promise(resolve => setTimeout(resolve, Math.random() * 10 * (attempt + 1)))
      }
    }
    throw changed()
  }
  function queueUsage(update) {
    return usageTail = usageTail.then(() => changeUsage(update)).catch(() => {
      if (signal.aborted || usageMissed) return
      usageMissed = true
      events.dispatchEvent(new Event('ai-usage'))
    })
  }
  const usage = {
    // Record the attempt first. A lock or lost reply then leaves an unknown cost.
    begin(feature, model) {
      const row = { id: crypto.randomUUID(), at: minute(), feature, model }
      if (!validEntry(row)) return void queueUsage(() => { throw unavailable() })
      const month = usageMonth(row.at)
      void queueUsage(state => {
        state.rows = [row, ...state.rows].slice(0, usageRows)
        let total = state.months.find(item => item.month === month)
        if (!total) {
          total = { month, requests: 0, priced: 0, input: 0, output: 0, cost: 0 }
          state.months = [total, ...state.months].slice(0, usageMonths)
        }
        total.requests++
      })
      return row.id
    },
    // Cost is in millionths of a US dollar.
    complete(id, { input, output, cost }) {
      if (!spend({ input, output, cost })) return Promise.resolve()
      return queueUsage(state => {
        const row = state.rows.find(item => item.id === id)
        if (!row || spend(row)) return false
        Object.assign(row, { input, output, cost })
        const total = state.months.find(item => item.month === usageMonth(row.at))
        if (!total) return false
        total.priced++
        total.input += input
        total.output += output
        total.cost += cost
      })
    },
    settled: () => usageTail,
    watch: (listener, signal) => events.addEventListener('ai-usage', listener, { signal }),
    read: async () => ({ ...await readUsage(), missed: usageMissed }),
    async clear(revision) {
      check()
      await usageRecord.save(revision, null)
      usageMissed = false
      events.dispatchEvent(new Event('ai-usage'))
    },
  }

  async function beginChat({ temporary } = {}) {
    if (temporary !== false) return null
    const generation = consent.chats
    const at = minute()
    const state = await read('chats')
    check()
    if (!generation || !state.limit || state.generation !== generation) return null
    let used = false
    return async ({ question, answer, temporary = false } = {}) => {
      check()
      if (used || temporary !== false || !textOnly(question) || !textOnly(answer)) return false
      used = true
      return append('chats', generation, { id: crypto.randomUUID(), at, question, answer })
    }
  }

  async function exportHistory(revision, deliver) {
    const state = await read('chats')
    if (state.revision !== revision || !state.rows.length) throw changed()
    const file = new Blob([JSON.stringify({ format: 'hair-stills-chat-v1', exchanges: state.rows.map(
      ({ at, question, answer }) => ({ at: new Date(at).toISOString(), question, answer }),
    ) }, null, 2)], { type: 'application/json' })
    // Deliver synchronously during the final read so a queued deletion cannot
    // commit between checking the snapshot and starting the download.
    await compare('chats', revision, 'readonly', () => { deliver(file) })
  }

  return {
    signal, events, record, beginChat, exportHistory,
    aiDefaults: privateSetting('ai-defaults'),
    aiKey: privateSetting('ai-key'),
    usage,
    async dispatchWithKey(revision, start) {
      // Begin synchronously during the final read, before a competing write
      // can commit. Never retry a provider request if the transaction fails.
      if (!uuid(revision)) throw changed()
      let request
      try {
        await compare('ai-key', revision, 'readonly', () => {
          request = Promise.resolve(start())
          // The request can reject before the read transaction completes.
          request.catch(() => {})
        })
      } catch (error) {
        if (!request) throw error
      }
      return request
    },
    activity: async () => ({ ...await list('activity'), missed }),
    history: () => list('chats'),
    setActivity: (enabled, revision) => change('activity', revision, state => {
      if (typeof enabled !== 'boolean') throw unavailable()
      state.enabled = enabled
    }),
    clearActivity: revision => change('activity', revision, state => { state.rows = [] }),
    setHistoryLimit: (limit, revision) => change('chats', revision, state => {
      if (!limits.includes(limit)) throw unavailable()
      state.limit = limit
      state.rows = state.rows.slice(0, limit)
    }),
    deleteChat: (id, revision) => change('chats', revision, state => {
      if (!state.rows.some(row => row.id === id)) throw changed()
      state.rows = state.rows.filter(row => row.id !== id)
    }),
    clearHistory: revision => change('chats', revision, state => { state.rows = [] }),
    async resetDamaged(kind, revision) {
      if (!['activity', 'chats'].includes(kind)) throw unavailable()
      try {
        await read(kind)
      } catch (error) {
        if (error.code !== 'DAMAGED' || error.revision !== revision) throw error
        return write(kind, { revision, generation: crypto.randomUUID(), rows: [],
          ...(kind === 'activity' ? { enabled: false } : { limit: 0 }) })
      }
      throw changed()
    },
  }
}
