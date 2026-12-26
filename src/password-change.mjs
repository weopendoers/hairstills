import { downloadVersion, localize } from './linked-photos.mjs'
import { JOURNAL_LIMIT } from './cloud.mjs'
import { journalGraph } from './journal-sync-engine.mjs'
import { equivalent } from './journal-sync-merge.mjs'
import { withSyncSettings } from './journal-sync-state.mjs'
import { committedSize, inspectBackup } from './vault.mjs'

function stop(message) {
  throw Object.assign(new Error(message), {code:'PASSWORD_CHANGE'})
}

const syncFirst = () => stop('Finish syncing this journal first. Reconnect the linked Google account and check Drive sync.')
const changed = () => stop('The journal or sync settings changed. Reopen the journal and try again.')

// The password never crosses the network. Keep the verified Drive parent
// alongside the local change so an interruption can resume normal sync.
export async function changeJournalPassword({ vault, persistence, drive, connect, signal, options, check, expected }) {
  const {newPassword, currentPassword, useDevice, adoptDrive} = options
  const {storageId, journalId, revision} = vault
  const previous = await persistence.read()
  if (expected === undefined || previous?.enabled !== expected?.enabled ||
      previous?.accountId !== expected?.accountId) changed()
  const account = drive.connection
  function current() {
    signal.throwIfAborted()
    check()
    if (vault.revision !== revision) changed()
    if (previous && (!previous.enabled || !account || account !== drive.connection ||
        account.accountId !== previous.accountId || !(account.expires > Date.now()))) syncFirst()
  }
  current()
  if (!previous && adoptDrive) syncFirst()
  if (previous) {
    if (!previous.head || previous.pending || previous.applying || previous.mergeParents ||
        previous.equivalentHead || (!adoptDrive && (previous.superseded?.length ||
        (vault.passwordChange && vault.passwordChange.id !== previous.passwordChange)))) syncFirst()
    if (!adoptDrive && !previous.readable && committedSize(vault.journal) > JOURNAL_LIMIT) {
      stop('This journal exceeds the 256 MiB Drive limit. Download a backup before making changes.')
    }
  }
  async function verifyDrive() {
    current()
    if (!previous) return
    const api = connect(account.token, signal)
    const graph = await journalGraph(api, journalId, [previous.head])
    if (graph.heads.length !== 1 || [...graph.files.values()].some(file => file.objectVersion !== undefined)) syncFirst()
    const [head] = graph.heads
    if (!adoptDrive && head.id !== previous.head) {
      stop('Drive has a newer version. Sync first, or use the latest Drive password if it changed elsewhere.')
    }
    // Only the journal file needs the password. The photos are ordinary pictures.
    const blob = await downloadVersion(api, head, {vault:adoptDrive ? null : vault,password:newPassword,wanted:() => new Set()})
    current()
    if (adoptDrive) {
      const verified = await inspectBackup(blob, newPassword)
      if (verified.journalId !== journalId || verified.revision !== head.revision || verified.journal.draft) syncFirst()
    } else {
      const remote = await vault.readBackup(blob)
      if (!equivalent(head.linked ? await localize(remote, vault.journal) : remote, {...vault.journal, draft:null})) syncFirst()
    }
    current()
    const latest = await journalGraph(api, journalId, [head.id])
    if (latest.heads.length !== 1 || !equivalent(head, latest.heads[0])) changed()
  }
  return vault.changePassword({
    currentPassword, useDevice, newPassword, adopt: adoptDrive === true, signal,
    syncParent: adoptDrive ? null : previous?.head ?? null,
    beforeCommit: verifyDrive,
    commitGuard: replace => withSyncSettings(storageId, signal, async () => {
      const latest = await persistence.read()
      current()
      if (latest?.stamp !== previous?.stamp) changed()
      await replace()
    }),
  })
}
