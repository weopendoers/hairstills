import { vaultDatabase } from './accounts.mjs'
import { forgetDriveAccess } from './drive-access.mjs'
import { eraseCheckpoints } from './journal-sync-state.mjs'
import { erasePrivateData } from './private-data-store.mjs'
import { forgetProfile } from './profiles.mjs'
import { forgetReloads } from './reload.mjs'
import { eraseVault, exists } from './vault.mjs'

const pending = 'hair-stills-erasing'
function started() {
  try {
    const list = JSON.parse(localStorage.getItem(pending))
    return Array.isArray(list) ? list : []
  } catch { return [] }
}
function note(storageId, item) {
  const list = [...started().filter(other => other.storageId !== storageId), ...item ? [item] : []]
  if (list.length) localStorage.setItem(pending, JSON.stringify(list))
  else localStorage.removeItem(pending)
}

// Removes one journal from this browser. Its key goes first, so whatever an
// interruption leaves behind can no longer be read. finishErase removes the
// rest, also when the app opens next. Other journals here are not touched.
export async function eraseLocal({ storageId, revision, options, selector }) {
  note(storageId, { storageId, slot: options.slot, selector })
  try { await eraseVault(options, revision) }
  catch (error) {
    note(storageId)
    throw error
  }
  return finishErase()
}

// False if something could not be removed. The next start tries again.
export async function finishErase() {
  let complete = true
  for (const item of started()) complete = await clean(item) && complete
  return complete
}
async function clean({ storageId, slot, selector }) {
  const options = slot ? { slot } : {}
  try {
    vaultDatabase(options)
    // It stopped before the journal itself was deleted, so nothing is missing.
    // Or a new journal already took this place, and these are its settings.
    if (await exists(options)) {
      note(storageId)
      return true
    }
    await Promise.all([eraseCheckpoints(storageId), erasePrivateData(storageId), forgetReloads(options)])
    if (!await forgetDriveAccess(storageId)) return false
    // Sizes, reminders, review choices and other settings of this journal.
    for (const key of Object.keys(localStorage)) if (key.startsWith('hair-stills-') && key.endsWith('-' + storageId)) localStorage.removeItem(key)
    forgetProfile(options, selector)
    note(storageId)
    return true
  } catch {
    return false
  }
}
