import { equivalent } from './journal-sync-merge.mjs'
import { journalGraph, replacedVersions } from './journal-graph.mjs'
import { JournalSyncError } from './journal-sync-state.mjs'
import { linkPhotos, pictures } from './linked-photos.mjs'
import { isMissing, photoIdentity } from './photo-copies.mjs'

const stop = () => new JournalSyncError('CLEANUP', 'Something changed in Google Drive. Nothing else was moved. Sync again and retry.')
const incomplete = () => new JournalSyncError('CLEANUP', 'A photo of this journal is missing in Google Drive. The older encrypted copies may still hold it, so nothing was moved.')

// Move the complete encrypted copies from before ordinary photo files to
// Trash. First check that the current version opens with this journal's key
// and that Drive holds every photo of it with the right checksum.
export async function moveOldCopies({ vault, api, state, signal, verify, report, measure, account }) {
  const { revision, journalId } = vault
  async function guard() {
    signal.throwIfAborted()
    await verify()
    if (revision !== vault.revision || state.revision !== revision || !state.enabled || !state.readable || !state.head ||
        state.accountId !== account.accountId || account.expires <= Date.now() || !state.publisherId ||
        state.pending || state.applying || state.mergeParents || state.superseded?.length || vault.journal.draft) throw stop()
  }
  async function scan() {
    await guard()
    return journalGraph(api, journalId)
  }
  const graph = await scan()
  const old = replacedVersions(graph, state.head)
  if (!old.length) return { moved: 0 }
  report('Checking your photos in Google Drive…')
  const { journal } = vault
  if (state.gone?.length || state.left?.length || [...pictures(journal)].some(({ photo }) => isMissing(photo))) throw incomplete()
  const links = await linkPhotos(journal, api, { signal, measure })
  const rows = new Map((await vault.indexRows(await api.downloadJournal(graph.files.get(state.head)))).map(row => [row.photoId, row]))
  for (const { photo } of pictures(journal)) {
    const row = rows.get(photoIdentity(photo)), link = links.get(photoIdentity(photo))
    if (!row || !link || row.fileId !== link.fileId || row.sha256 !== link.sha256 || row.size !== link.size) throw stop()
  }
  if (!equivalent([...graph.files.keys()].sort(), [...(await scan()).files.keys()].sort())) throw stop()
  let moved = 0
  for (const record of old) {
    report('Moving older copies to Drive Trash · ' + (moved + 1) + ' of ' + old.length)
    await api.trashVersion(record, state.publisherId, guard)
    moved++
  }
  return { moved }
}
