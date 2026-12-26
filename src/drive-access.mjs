import { renewGoogle } from './google.mjs'
import { checkpoint, withSyncSettings } from './journal-sync-state.mjs'

const database = 'hair-stills-drive-access-v1'
const store = 'tickets'
const reconnect = 'Reconnect Google Drive to keep syncing. Your journal is saved here.'
const notSaved = 'Google is connected for now. Automatic reconnect could not be saved on this browser.'
const delays = [15_000, 60_000, 180_000]
const steadyRetry = 300_000
const validTicket = value => typeof value === 'string' && /^v1\.[A-Za-z0-9_-]{39,2797}$/.test(value)

// A hint for the locked screen only. The encrypted row and enabled checkpoint
// must still be checked after unlock before any credential can be used.
export function hasDriveChoice(id) {
  try { return Boolean(id && localStorage.getItem(database + ':' + id)) } catch { return false }
}

// This store is outside both the journal database and sync checkpoints.
// A single transaction compares and replaces a specific encrypted revision.
async function transact(id, mode, visit) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode, { durability: 'strict' })
      const records = tx.objectStore(store)
      const read = records.get(id)
      let result
      read.onsuccess = () => {
        try { result = visit(read.result, records) }
        catch { tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(new Error('Could not update saved Drive access.'))
    })
  } finally {
    db.close()
  }
}

// Invalidate the local marker before yielding, even when logging out from
// the locked screen. Leave a subsequent enrollment in another tab intact.
export async function forgetDriveAccess(id, generation) {
  if (!id) return true
  let removed = true
  try { localStorage.removeItem(database + ':' + id) } catch { removed = false }
  try {
    await transact(id, 'readwrite', (row, records) => {
      if (row && (!hasDriveChoice(id) || (generation && row.generation === generation))) records.delete(id)
    })
    return removed
  } catch {
    return false
  }
}

// Each unlocked journal observes exactly one enrollment. A new sign-in
// cannot give a previously disconnected tab permission to run again.
export function createDriveAccess({ vault, signal, client, sync, drive, notify = () => {},
  renew = renewGoogle, persistence = checkpoint(vault.storageId) }) {
  const id = vault.storageId
  const slot = database + ':' + id
  const lifetime = new AbortController()
  const active = AbortSignal.any([signal, lifetime.signal])
  const events = new EventTarget()
  let timer, saving = false, pending, started = false, selected, blocked = false
  let failures = 0, retryAt = 0, lastRenewal = 0, triedAt = 0, asked = false, waiting = false
  // The marker carries no credential or account identity. Removing it
  // synchronously disables reuse even if the page closes during IDB cleanup.
  function marker() {
    try { return id && localStorage.getItem(slot) } catch { return null }
  }
  let generation = marker()
  function current() {
    return !active.aborted && vault.storageId === id && !!generation && generation === marker()
  }
  function changed() { events.dispatchEvent(new Event('change')) }
  function stop() {
    lifetime.abort()
    sync.unanswered?.(false)
    sync.disconnect()
    changed()
  }
  active.addEventListener('abort', () => clearTimeout(timer), { once: true })

  // Keep automatic rejection and a new enrollment in different tabs from
  // racing over the consent marker. Manual forget never waits for a lock.
  function changeConsent(action) {
    return navigator.locks.request(slot + ':consent', { signal: active }, action)
  }

  function forget() {
    const forgotten = forgetDriveAccess(id, generation)
    stop()
    return forgotten
  }

  async function save(accountId, ticket, previous) {
    const revision = crypto.randomUUID()
    const blob = await vault.sealPrivate('drive-access/' + revision, { client, accountId, ticket, generation })
    await transact(id, 'readwrite', (row, records) => {
      if (!current() || (previous && row?.revision !== previous.revision)) throw Error()
      records.put({ generation, revision, blob }, id)
    })
  }

  function eligible(accountId) {
    if (!current() || !accountId || (selected && selected !== accountId)) return false
    const state = sync.read()
    return state.enabled && !state.paused && !state.stale && state.accountId === accountId &&
      (!drive.connection || drive.connection.accountId === accountId)
  }

  async function exchange() {
    const accountId = sync.read().accountId
    const row = await transact(id, 'readonly', value => value)
    if (!current()) return
    if (row?.generation !== generation || !(row.blob instanceof Blob) || row.blob.size > 8192) throw Error()
    const saved = await vault.openPrivate('drive-access/' + row.revision, row.blob)
    if (saved?.generation !== generation || saved.client !== client || saved.accountId !== accountId ||
        !validTicket(saved.ticket)) throw Error()

    let request
    // Coordinate initiation with Pause. The provider wait must never hold
    // the settings lock or delay a local edit, lock or disconnect.
    await withSyncSettings(id, active, async () => {
      const link = await persistence.read()
      if (!link?.enabled || link.accountId !== accountId) {
        // A pause notification may still be queued in this tab.
        retryAt = Date.now() + delays[0]
        return
      }
      if (!eligible(accountId) || sync.busy() || navigator.onLine === false) return
      asked = true
      request = renew(client, saved.ticket, accountId, active)
      request.catch(() => {})
    })
    if (!request) return
    const { connection, ticket } = await request
    if (!current()) return
    if (connection?.accountId !== accountId || !validTicket(ticket) || !(connection.expires > Date.now())) throw Error()
    if (ticket !== saved.ticket) await save(accountId, ticket, row)
    const guard = () => eligible(accountId) && !sync.busy()
    if (!guard()) return
    lastRenewal = Date.now()
    retryAt = 0
    waiting = false
    sync.unanswered?.(false)
    await sync.connected(connection, guard)
  }

  // An outage is not missing access. Keep trying for as long as it lasts.
  function outage(error) {
    // Without a request the saved access itself is unusable.
    if (!asked) return backoff()
    retryAt = Date.now() + (delays[failures++] ?? steadyRetry)
    waiting = true
    sync.unanswered?.(error?.clock ? error.message : true)
  }

  // Drive refused fresh access again and again. Only a new sign-in helps.
  function backoff() {
    if (failures < delays.length) retryAt = Date.now() + delays[failures++]
    else {
      blocked = true
      waiting = false
      sync.unanswered?.(false)
      notify(reconnect)
    }
  }

  // Coming back to the app tries sooner, but not in quick succession.
  function soon() {
    if (waiting) retryAt = Math.min(retryAt, triedAt + 30_000)
    plan()
  }

  function plan() {
    clearTimeout(timer)
    if (active.aborted || saving || pending || blocked || !globalThis.navigator?.locks?.request || !eligible(sync.read().accountId) ||
        navigator.onLine === false || globalThis.document?.hidden) return
    const now = Date.now()
    if (drive.connection && lastRenewal && now - lastRenewal >= 60_000) {
      failures = 0
      lastRenewal = 0
    }
    // Repeated provider rejections of a fresh token must not spin forever.
    if (!drive.connection && lastRenewal && now - lastRenewal < 60_000 && !retryAt) backoff()
    if (blocked) return
    const delay = Math.max(retryAt - now, (drive.connection?.expires ?? 0) - now - 30_000,
      sync.busy() ? 5000 : 0)
    if (delay > 0) {
      timer = setTimeout(plan, delay)
      return
    }
    triedAt = Date.now()
    asked = false
    pending = navigator.locks.request(slot, { signal: active }, exchange).catch(async error => {
      if (!current()) return
      if (error?.permanent) {
        try {
          await changeConsent(async () => {
            if (!current()) return
            const cleared = await forget()
            if (!signal.aborted) notify(cleared ? reconnect : 'Could not clear saved Drive access. Revoke access in Google.')
          })
        } catch { if (current()) outage(error) }
      } else outage(error)
    }).finally(() => {
      pending = null
      if (!active.aborted) {
        changed()
        plan()
      }
    })
    changed()
  }

  async function start(connection, ticket) {
    if (started || active.aborted) return
    started = true
    selected = connection?.accountId
    if (ticket === null) notify(notSaved)
    if (!id || !client || !globalThis.navigator?.locks?.request || !globalThis.indexedDB) {
      if (ticket) notify(notSaved)
      return
    }
    globalThis.addEventListener?.('storage', event => {
      if ((event.key === slot || event.key === null) && generation && !current()) stop()
    }, { signal: active })
    if (ticket !== undefined && ticket !== null) {
      if (!selected || !validTicket(ticket) || drive.connection !== connection) return notify(notSaved)
      saving = true
      try {
        await changeConsent(async () => {
          await withSyncSettings(id, active, async () => {
            const link = await persistence.read()
            active.throwIfAborted()
            if (drive.connection !== connection || (link && link.accountId !== selected)) throw Error()
            generation = crypto.randomUUID()
            localStorage.setItem(slot, generation)
          })
          try {
            await save(selected, ticket)
          } catch (error) {
            if (generation === marker()) localStorage.removeItem(slot)
            throw error
          }
        })
        if (current()) notify('Drive will reconnect after you unlock this journal with sync on.')
      } catch {
        if (!active.aborted) notify(notSaved)
      } finally {
        saving = false
        if (!active.aborted) changed()
      }
    }
    if (!current()) return
    globalThis.addEventListener?.('online', soon, { signal: active })
    globalThis.addEventListener?.('focus', soon, { signal: active })
    globalThis.document?.addEventListener?.('visibilitychange', soon, { signal: active })
    sync.subscribe(plan, active)
  }

  return {
    start, forget,
    remembered: () => !saving && current(),
    reconnecting: () => Boolean(pending && current() && !drive.connection),
    subscribe(listener, pageSignal) {
      events.addEventListener('change', listener, { signal: pageSignal })
      return () => events.removeEventListener('change', listener)
    },
    retry() {
      failures = retryAt = lastRenewal = 0
      blocked = false
      plan()
      return pending
    },
  }
}
