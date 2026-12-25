import { downloadVersion } from './linked-photos.mjs'
import { ExportError } from './google.mjs'
import { accountSlot, journalSlot, recoverySlot, vaultDatabase } from './accounts.mjs'
import { createCloud } from './cloud.mjs'
import { checkpoint } from './journal-sync-state.mjs'
import { originalId, originalRevision, repairPhotos } from './vault.mjs'

function unavailable(message) {
  return Object.assign(new Error(message), { code: 'REPAIR' })
}

// Use the writer's confirmed snapshot. If restoration stopped before the
// checkpoint, require the exact original revision in a verified account slot.
export async function repairFromDrive(password, options, connection, signal, {
  identify = originalId, revision = originalRevision, progress = checkpoint, connect = createCloud, repair = repairPhotos,
} = {}) {
  signal.throwIfAborted()
  const journalId = await identify(options)
  const storageId = options.slot ? vaultDatabase(options) + ':' + journalId : journalId
  const state = journalId && await progress(storageId).read()
  const account = connection.accountId
  const missing = unavailable('No matching sync version for this account. Try a backup file or restore a separate copy from Drive.')
  if (!journalId || !account || (state && state.accountId !== account)) throw missing
  let exact
  if (!state?.head) {
    if (!options.slot || ![await accountSlot(account), await journalSlot(account, journalId),
        await recoverySlot(account)].includes(options.slot)) throw missing
    exact = await revision(options)
    if (!exact) throw missing
  }
  if (!(connection.expires > Date.now())) throw unavailable('Reconnect the same Google account to retry.')
  signal.throwIfAborted()
  let blob
  try {
    const api = connect(connection.token, signal)
    let file
    if (exact) {
      const matches = (await api.listJournals(journalId)).filter(f => f.revision === exact)
      if (matches.length !== 1) throw missing
      file = matches[0]
    } else {
      file = await api.journalFile(state.head)
      if (file?.id !== state.head) throw missing
    }
    if (file.journalId !== journalId) throw missing
    signal.throwIfAborted()
    blob = await downloadVersion(api, file, {password})
    await checkSnapshot(blob,file)
    signal.throwIfAborted()
    const current = await progress(storageId).read()
    if (current?.head !== state?.head || current?.accountId !== state?.accountId ||
        (exact && await revision(options) !== exact)) throw missing
  } catch (error) {
    signal.throwIfAborted()
    if (error === missing) throw error
    throw unavailable('Could not retrieve the matching Drive version. Check your connection or try an encrypted backup file.')
  }
  signal.throwIfAborted()
  return repair(password, options, blob, signal)
}

// Compare the public HAIRST1 header to the selection before restore commits.
// The vault still authenticates the manifest and every referenced photo.
export async function checkSnapshot(blob,selected){
  const header=new Uint8Array(await blob.slice(0,60).arrayBuffer())
  const decode=bytes=>new TextDecoder().decode(bytes)
  const journalId=Array.from(header.slice(8,24),byte=>byte.toString(16).padStart(2,'0')).join('')
  if(decode(header.slice(0,8))!=='HAIRST1\n'||journalId!==selected.journalId||
    decode(header.slice(24))!==selected.revision){
    throw new ExportError('The encrypted backup differs from its Drive listing. Choose another version.')
  }
}
