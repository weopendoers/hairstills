// Keep an unlocked journal open across a refresh of the same tab, and nothing
// else. The journal key is stored here only while the journal is open, wrapped
// by a random secret. That secret stays in memory until the page unloads, then
// waits in this tab for one use within seconds. Lock, log out and the idle
// timer delete the wrapped key.
const database = 'hair-stills-reload-v1'
const store = 'sessions'
const slot = 'hair-stills-reload'
const LIMIT = 30_000
const ABANDONED = 86_400_000
const UUID = /^[0-9a-f-]{36}$/

async function transact(mode, visit) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode)
      const request = visit(tx.objectStore(store))
      tx.oncomplete = () => resolve(request?.result)
      tx.onabort = () => reject(tx.error ?? new Error('Could not update this tab’s session.'))
    })
  } finally {
    db.close()
  }
}

// Rows left by a closed tab or a crash hold no secret. They go after a day.
function clearAbandoned(rows) {
  const request = rows.openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    if (!(cursor.value.at > Date.now() - ABANDONED)) cursor.delete()
    cursor.continue()
  }
}

const forget = id => transact('readwrite', rows => { rows.delete(id) }).catch(() => {})

// A deleted journal leaves no wrapped key, not even one of a crashed tab.
export const forgetReloads = options => transact('readwrite', rows => {
  const request = rows.openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    if (cursor.value.options?.slot === options.slot) cursor.delete()
    cursor.continue()
  }
})

// One per unlocked journal. Every failure only means that a refresh asks for the password.
export function createReload(vault, options) {
  const id = crypto.randomUUID()
  let saved, closed = false, queue = Promise.resolve()
  function update(connection) {
    const pass = vault.reloadPass
    if (closed || !pass || !globalThis.indexedDB) return queue
    return queue = queue.then(async () => {
      if (closed) return
      const drive = connection ? await vault.sealPrivate('reload/' + id, connection) : null
      if (closed) return
      await transact('readwrite', rows => {
        rows.put({ id, options, iv: pass.iv, wrapped: pass.wrapped, drive, at: Date.now() })
        clearAbandoned(rows)
      })
      saved = pass
    }).catch(() => {})
  }
  return {
    update,
    // Runs while the page unloads, so it must be synchronous.
    // trail names the pages before this one, so Back still works after a refresh.
    arm(remaining, page, trail = []) {
      if (closed || !saved || saved !== vault.reloadPass || !(remaining > 0)) return false
      try {
        sessionStorage.setItem(slot, JSON.stringify({
          id, page, trail, secret: [...saved.secret], until: Date.now() + Math.min(LIMIT, remaining),
        }))
        closed = true
        return true
      } catch { return false }
    },
    drop() {
      if (closed) return
      closed = true
      void queue.then(() => forget(id))
    },
  }
}

// Read and remove the secret at once, whatever happens next.
export function claimReload(win = window) {
  let claim
  try {
    claim = JSON.parse(win.sessionStorage.getItem(slot))
    win.sessionStorage.removeItem(slot)
  } catch { return null }
  if (!claim || !UUID.test(claim.id)) return null
  const refreshed = win.performance?.getEntriesByType?.('navigation')[0]?.type === 'reload'
  const secret = Array.isArray(claim.secret) && claim.secret.length === 32 ? new Uint8Array(claim.secret) : null
  if (refreshed && secret && claim.until > Date.now() && claim.until <= Date.now() + LIMIT)
    return { id: claim.id, page: claim.page, trail: Array.isArray(claim.trail) ? claim.trail : [], secret }
  void forget(claim.id)
  return null
}

// The wrapped key works once.
export async function takeReload({ id, secret }) {
  const row = await transact('readonly', rows => rows.get(id))
  await transact('readwrite', rows => { rows.delete(id) })
  return row && { options: row.options, drive: row.drive, pass: { secret, iv: row.iv, wrapped: row.wrapped } }
}
