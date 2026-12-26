import { vaultDatabase } from './accounts.mjs'
import { forgetDriveAccess } from './drive-access.mjs'
import { eraseCheckpoints } from './journal-sync-state.mjs'
import { erasePrivateData } from './private-data-store.mjs'
import { forgetProfile } from './profiles.mjs'
import { forgetReloads } from './reload.mjs'
import { eraseVault, exists } from './vault.mjs'

const pending = 'hair-stills-erasing'

// Removes one journal from this browser. Its key goes first, so whatever an
// interruption leaves behind can no longer be read. finishErase removes the
// rest, also when the app opens next. Other journals here are not touched.
export async function eraseLocal({ storageId, revision, options }) {
  localStorage.setItem(pending, JSON.stringify({ storageId, slot: options.slot }))
  try { await eraseVault(options, revision) }
  catch (error) {
    localStorage.removeItem(pending)
    throw error
  }
  return finishErase()
}

// False if something could not be removed. The next start tries again.
export async function finishErase() {
  let saved
  try { saved = JSON.parse(localStorage.getItem(pending)) } catch { return true }
  if (!saved) return true
  const { storageId, slot } = saved, options = slot ? { slot } : {}
  try {
    vaultDatabase(options)
    // It stopped before the journal itself was deleted, so nothing is missing.
    if (await exists(options)) {
      localStorage.removeItem(pending)
      return true
    }
    await Promise.all([eraseCheckpoints(storageId), erasePrivateData(storageId), forgetReloads(options)])
    if (!await forgetDriveAccess(storageId)) return false
    // Sizes, reminders, review choices and other settings of this journal.
    for (const key of Object.keys(localStorage)) if (key.startsWith('hair-stills-') && key.endsWith('-' + storageId)) localStorage.removeItem(key)
    forgetProfile(options)
    localStorage.removeItem(pending)
    return true
  } catch {
    return false
  }
}
