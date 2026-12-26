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
// Earlier versions saved single exchanges under "chats" and reject a record of
// any other shape. Keep reading those. Conversations live under their own key.
export const turnStates = Object.freeze(['done', 'cut', 'stopped', 'failed'])
// Why a reply failed, when known. Never provider text.
export const failReasons = Object.freeze(['key', 'access', 'limit', 'offline', 'quiet'])
const maxTurns = 200, maxListBytes = 20 * 1024 * 1024
const validTurn = turn => uuid(turn?.id) && validTime(turn.at) && turnStates.includes(turn.status) &&
  textOnly(turn.question) && (turn.answer === '' ? turn.status !== 'done' : textOnly(turn.answer)) &&
  Array.isArray(turn.photos) && turn.photos.length <= 8 && turn.photos.every(text => textOnly(text) && text.length <= 400) &&
  (Object.keys(turn).length === 6 || (Object.keys(turn).length === 7 && turn.status === 'failed' && failReasons.includes(turn.reason)))
const validTurns = turns => Array.isArray(turns) && turns.length > 0 && turns.length <= maxTurns && turns.every(validTurn) &&
  new Set(turns.map(turn => turn.id)).size === turns.length
const rowChecks = {
  activity: row => validAction(row.action) && Object.keys(row).length === 2,
  chats: row => uuid(row.id) && textOnly(row.question) && textOnly(row.answer) && Object.keys(row).length === 4,
  conversations: row => uuid(row.id) && validTurns(row.turns) && Object.keys(row).length === 3,
}
const validRow = (kind, row) => validTime(row?.at) && rowChecks[kind](row)

function validState(kind, state) {
  return uuid(state.generation) && Array.isArray(state.rows) &&
    (kind !== 'conversations' || state.temporary === undefined || typeof state.temporary === 'boolean') &&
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

// Chats, the AI key, usage and activity of one deleted journal.
export async function erasePrivateData(id) {
  const name = 'hair-stills-private-v1-' + id
  const db = await open(name)
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' })
      tx.objectStore(storeName).clear()
      tx.oncomplete = resolve
      tx.onabort = () => reject(unavailable())
    })
  } finally { db.close() }
  try { indexedDB.deleteDatabase(name) } catch {}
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
      if (data === 'activity' || data === 'chats' || data === 'conversations' || data === 'ai-key' || data === 'ai-usage') events.dispatchEvent(new Event(data))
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
        if (!['ai-defaults', 'chat-settings'].includes(kind)) {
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
      if (!uuid(raw.revision) || !(raw.blob instanceof Blob) || raw.blob.size > maxListBytes) throw unavailable()
      const state = await vault.openPrivate(kind + '/' + raw.revision, raw.blob)
      check()
      if (!validState(kind, state)) throw unavailable()
      // Normalize earlier snapshots that may have been written out of order.
      state.rows.sort((a, b) => b.at - a.at)
      return { ...state, revision: raw.revision }
    } catch {
      check()
      throw Object.assign(unavailable(), { code: 'DAMAGED', kind, revision: raw?.revision })
    }
  }

  async function write(kind, { revision: before, ...state }) {
    check()
    const revision = crypto.randomUUID()
    const blob = await vault.sealPrivate(kind + '/' + revision, state)
    check()
    if (blob.size > maxListBytes) throw unavailable()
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

  // Build the row from the latest list, so a retry merges with other writers.
  async function append(kind, generation, build) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const state = await read(kind)
      const limit = kind === 'activity' ? (state.enabled ? 50 : 0) : state.limit
      if (!limit || state.generation !== generation) return false
      const row = build(state.rows)
      if (!row) return false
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
    const job = tail.then(() => append('activity', generation, () => row))
    tail = job.catch(missedActivity)
    return tail
  }

  // Usage is a running record, so concurrent tabs merge instead of asking for
  // a review. A write that fails is reported and never delays the request.
  const usageRecord = privateSetting('ai-usage', 64 * 1024)
  // Released versions reject a usage entry with any other field, so the most an
  // unfinished request can cost has its own record, keyed by entry ID.
  const limitRecord = privateSetting('usage-limits')
  async function readLimits() {
    const { revision, value } = await limitRecord.read()
    return { revision, limits: new Map(Object.entries(value ?? {}).filter(([, limit]) => count(limit))) }
  }
  async function saveLimit(id, limit) {
    const { rows } = await readUsage()
    const { revision, limits } = await readLimits()
    const kept = rows.filter(row => row.cost === undefined && limits.has(row.id)).map(row => [row.id, limits.get(row.id)])
    await limitRecord.save(revision, Object.fromEntries([[id, limit], ...kept]))
    events.dispatchEvent(new Event('ai-usage'))
  }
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
    begin(feature, model, limit) {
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
      // Without it, the entry only says that the cost is unknown.
      if (count(limit)) usageTail = usageTail.then(() => saveLimit(row.id, limit)).catch(() => {})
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
    async read() {
      const saved = await readUsage()
      const { limits } = await readLimits().catch(() => ({ limits: new Map() }))
      return { ...saved, missed: usageMissed,
        rows: saved.rows.map(row => row.cost === undefined && limits.has(row.id) ? { ...row, limit: limits.get(row.id) } : row) }
    },
    async clear(revision) {
      check()
      await usageRecord.save(revision, null)
      await limitRecord.read().then(saved => saved.revision && limitRecord.save(saved.revision, null)).catch(() => {})
      usageMissed = false
      events.dispatchEvent(new Event('ai-usage'))
    },
  }

  // Returns a function that saves the conversation as it grows, or null without
  // consent. A change of consent or any deletion in another tab ends its use.
  // Pass known once it was saved, so a later deletion is never undone.
  async function beginChat({ temporary, id, known = false } = {}) {
    if (temporary !== false || !uuid(id)) return null
    const generation = consent.conversations
    const state = await read('conversations')
    check()
    if (!generation || !state.limit || state.generation !== generation) return null
    known ||= state.rows.some(row => row.id === id)
    let saving = Promise.resolve()
    return ({ turns, removed = [] }) => {
      const copy = turns.map(({ id, at, status, question, answer, photos, reason }) =>
        ({ id, at, status, question, answer, photos: [...photos], ...(reason ? { reason } : {}) }))
      const drop = new Set(removed)
      const job = saving.then(async () => {
        check()
        if (!validTurns(copy)) return false
        const saved = await append('conversations', generation, rows => {
          const index = rows.findIndex(row => row.id === id)
          // Deleted or pushed out by newer chats. Never bring it back.
          if (known && index < 0) return null
          const [before] = index < 0 ? [] : rows.splice(index, 1)
          const latest = new Map(copy.map(turn => [turn.id, turn]))
          const merged = (before?.turns ?? []).filter(turn => !drop.has(turn.id)).map(turn => latest.get(turn.id) ?? turn)
          const present = new Set(merged.map(turn => turn.id))
          merged.push(...copy.filter(turn => !present.has(turn.id)))
          return merged.length > maxTurns ? null : { id, at: minute(), turns: merged }
        })
        known ||= saved
        return saved
      })
      saving = job.catch(() => {})
      return job
    }
  }

  // An unfinished question and the photos picked for it, by reference. It follows
  // the choice to save chats: without that choice nothing is written, and clearing
  // saved chats clears it too.
  const draftRecord = privateSetting('chat-draft', 64 * 1024)
  const validDraft = value => uuid(value?.id) && typeof value.text === 'string' && value.text.length <= 4000 &&
    Array.isArray(value.photos) && value.photos.length <= 8 && value.photos.every(source => typeof source === 'string' && source.length <= 200)
  let draftTail = Promise.resolve()
  async function changeDraft(value) {
    for (let attempt = 0; ; attempt++) {
      const { revision } = await draftRecord.read()
      if (value && !(await list('conversations')).limit) return false
      try {
        await draftRecord.save(revision, value)
        return true
      } catch (error) {
        if (error.code !== 'CHANGED' || attempt > 4) throw error
      }
    }
  }
  const chatDraft = {
    async read() {
      const { value } = await draftRecord.read()
      return validDraft(value) && (await list('conversations')).limit ? value : null
    },
    save(value) {
      if (value !== null && !validDraft(value)) return Promise.reject(unavailable())
      const job = draftTail.then(() => changeDraft(value))
      draftTail = job.catch(() => {})
      return job
    },
  }

  // One list for the page. A conversation continued from an older saved
  // exchange keeps its ID and replaces it here.
  const revisions = (...values) => values.some(Boolean) ? values.map(value => value ?? '').join('/') : null
  const revisionParts = value => (value ?? '/').split('/').map(part => part || null)
  async function history() {
    const { revision, limit, temporary = false, rows } = await list('conversations')
    const older = await list('chats')
    const ids = new Set(rows.map(row => row.id))
    return { revision: revisions(revision, older.revision), limit, temporary,
      rows: [...rows, ...older.rows.filter(row => !ids.has(row.id)).map(({ id, at, question, answer }) => ({
        id, at, older: true, turns: [{ id, at, status: 'done', question, answer, photos: [] }],
      }))].sort((a, b) => b.at - a.at) }
  }
  // Change each stored list only when needed. Deletions finish the older list
  // first, so an interruption can never reveal an exchange again.
  async function changeHistory(revision, { conversations, chats }) {
    const [current, older] = revisionParts(revision)
    const latest = await list('chats')
    if (latest.revision !== older) throw changed()
    if ((await list('conversations')).revision !== current) throw changed()
    if (chats && latest.rows.length) await change('chats', older, chats)
    if (conversations) await change('conversations', current, conversations)
  }

  async function exportHistory(revision, deliver, id) {
    const state = await history()
    const rows = id === undefined ? state.rows : state.rows.filter(row => row.id === id)
    if (state.revision !== revision || !rows.length) throw changed()
    const time = at => new Date(at).toISOString()
    const file = new Blob([JSON.stringify({ format: 'hair-stills-chat-v2', conversations: rows.map(({ at, turns }) => ({
      updated: time(at), messages: turns.map(({ at, status, question, answer, photos }) => ({
        at: time(at), question, answer, ...(status === 'done' ? {} : { status }), ...(photos.length ? { photos } : {}),
      })),
    })) }, null, 2)], { type: 'application/json' })
    // Deliver synchronously during the final read so a queued deletion cannot
    // commit between checking the snapshot and starting the download.
    const [current, older] = revisionParts(revision)
    await compare('chats', older, 'readonly')
    await compare('conversations', current, 'readonly', () => { deliver(file) })
  }

  return {
    signal, events, record, beginChat, exportHistory, chatDraft,
    unsavedReports: privateSetting('unsaved-reports', 2 * 1024 * 1024),
    aiDefaults: privateSetting('ai-defaults'),
    chatSettings: privateSetting('chat-settings', 64 * 1024),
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
    history,
    setActivity: (enabled, revision) => change('activity', revision, state => {
      if (typeof enabled !== 'boolean') throw unavailable()
      state.enabled = enabled
    }),
    clearActivity: revision => change('activity', revision, state => { state.rows = [] }),
    // Turning history off deletes everything, including older saved exchanges.
    async setHistoryLimit(limit, revision) {
      await changeHistory(revision, {
        conversations: state => {
          if (!limits.includes(limit)) throw unavailable()
          state.limit = limit
          state.temporary = false
          state.rows = state.rows.slice(0, limit)
        },
        chats: limit === 0 && (state => { state.rows = [] }),
      })
      if (!limit) await chatDraft.save(null)
    },
    // Whether new chats start temporary while saved chats stay.
    setNewChats: ({ temporary }, revision) => changeHistory(revision, { conversations: state => {
      if (typeof temporary !== 'boolean') throw unavailable()
      state.temporary = temporary
    } }),
    async deleteChat(id, revision) {
      const remove = state => { state.rows = state.rows.filter(row => row.id !== id) }
      const [saved, older] = [await list('conversations'), await list('chats')].map(({ rows }) => rows.some(row => row.id === id))
      if (!saved && !older) throw changed()
      await changeHistory(revision, { conversations: saved && remove, chats: older && remove })
      if ((await chatDraft.read())?.id === id) await chatDraft.save(null)
    },
    async clearHistory(revision) {
      await changeHistory(revision, {
        conversations: state => { state.rows = [] }, chats: state => { state.rows = [] },
      })
      await chatDraft.save(null)
    },
    async resetDamaged(kind, revision) {
      if (!['activity', 'chats', 'conversations'].includes(kind)) throw unavailable()
      try {
        await read(kind)
      } catch (error) {
        if (error.code !== 'DAMAGED' || error.revision !== revision) throw error
        await write(kind, { revision, generation: crypto.randomUUID(), rows: [],
          ...(kind === 'activity' ? { enabled: false } : { limit: 0 }) })
        if (kind === 'conversations') await chatDraft.save(null)
        return
      }
      throw changed()
    },
  }
}
