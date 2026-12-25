import { sha256 } from './cloud.mjs'
import { journalGraph } from './journal-sync-engine.mjs'
import { equivalent } from './journal-sync-merge.mjs'
import { JournalSyncError } from './journal-sync-state.mjs'
import { downloadVersion, linkPhotos, pictures, resolveIndex, localize } from './linked-photos.mjs'
import { checkSnapshot } from './photo-repair.mjs'

const reviews = new WeakMap()
function stop() {
  throw new JournalSyncError('CLEANUP', 'Backup verification stopped. Sync again and review the remaining copies. Check Drive Trash if a move was interrupted.')
}

async function compare(source, recovered) {
  if (!equivalent(source, recovered)) stop()
  const restored = new Map([...pictures(recovered)].map(({photo}) => [photo.id, photo.blob]))
  for (const {photo} of pictures(source)) {
    if (await sha256(photo.blob) !== await sha256(restored.get(photo.id))) stop()
  }
}

function inventory(graph) {
  return [...graph.files.values()].sort((a,b) => a.id.localeCompare(b.id))
}

// A review is read-only and ephemeral. Preserve every version's data and
// ancestry, including earlier notes and retakes. Never publish a deleted
// JPEG merely to make an old version eligible for cleanup.
export async function cleanBackups({vault, api, state, signal, verify, report, measure, confirmation, account}) {
  const revision = vault.revision
  const journalId = vault.journalId
  async function guard() {
    signal.throwIfAborted()
    await verify()
    if (revision !== vault.revision || state.revision !== revision || !state.enabled || !state.readable ||
        state.accountId !== account.accountId || account.expires <= Date.now() || !state.publisherId ||
        state.pending || state.applying || state.mergeParents || state.equivalentHead || state.superseded?.length ||
        vault.journal.draft || !state.head) stop()
  }
  async function scan() {
    await guard()
    const graph = await journalGraph(api, journalId)
    if (graph.heads.length !== 1 || graph.heads[0].id !== state.head || !graph.heads[0].linked) stop()
    return graph
  }
  const graph = await scan()
  const files = inventory(graph)
  const expected = { files, revision, stamp:state.stamp }
  let reviewed
  if (confirmation !== undefined) {
    const prior = reviews.get(confirmation)
    reviewed = prior?.candidates
    reviews.delete(confirmation)
    if (!prior || prior.account !== account || !equivalent(expected, prior.expected)) stop()
  }
  // Reuse verified JPEG bytes within this pass only. Bound memory and
  // check live Drive metadata again before each move.
  const cache = new Map()
  let cachedBytes = 0
  const media = {...api, async download(row) {
    if (cache.has(row.fileId)) {
      await api.verifyFile(row)
      return cache.get(row.fileId)
    }
    const jpeg = await api.download(row)
    if (cachedBytes + jpeg.size <= 32 * 1024 * 1024) {
      cachedBytes += jpeg.size
      cache.set(row.fileId, jpeg)
    }
    return jpeg
  }}
  async function verifyCurrent() {
    const head = graph.heads[0]
    const full = await downloadVersion(media, head, {vault, measure})
    const recovered = await vault.readBackup(full)
    const local = vault.journal
    await linkPhotos(local, api, {signal, measure})
    await compare(local, await localize(recovered, local))
  }
  await verifyCurrent()
  const candidates = []
  const originals = files.filter(file => !file.linked)
  let processed = 0
  const dependencies = new Map()
  async function recover(old, replacement) {
    const blob = await api.downloadJournal(old)
    await checkSnapshot(blob, old)
    const source = await vault.readBackup(blob)
    if (source.draft || !source.sessions.length || [...pictures(source)].some(({photo}) => photo.remote?.preview)) return
    let index
    if (!replacement) {
      const links = await linkPhotos(source, api, {signal, measure})
      index = await vault.linkedIndex(source, links, old.revision, blob)
    } else index = await api.downloadJournal(replacement)
    if (index.size >= old.size) return
    const rows = []
    const reader = {download: row => {
      rows.push(row)
      return media.download(row)
    }}
    const full = await resolveIndex(reader, {...old, linked:true}, index, {vault, measure})
    dependencies.set(old.id, rows)
    await compare(source, await vault.readBackup(full))
    return index
  }
  const indexes = new Map()
  for (const old of originals) {
    report('Verifying older backups · ' + ++processed + ' of ' + originals.length)
    await guard()
    let index
    try {
      index = await recover(old, old.replacement)
    } catch (error) {
      if (!old.replacement && ['AUTH','PHOTO_CHANGED'].includes(error.code)) continue
      throw error
    }
    if (!index) continue
    if (confirmation && !old.replacement) indexes.set(old.id, index)
    const item = {id:old.id, size:index.size}
    candidates.push(item)
  }
  if (!equivalent(files, inventory(await scan()))) stop()
  if (confirmation === undefined) {
    const bytes = candidates.reduce((sum,item) => sum + graph.files.get(item.id).size - item.size, 0)
    const plan = Object.freeze({count:candidates.length, kept:originals.length-candidates.length, bytes})
    reviews.set(plan, {account, expected, candidates})
    return plan
  }
  // Confirmed candidates must be exactly the reviewed set. Stage and read
  // back ALL replacements before issuing even the first conditional trash.
  if (!equivalent(candidates, reviewed)) stop()
  for (const {id} of candidates) {
    const old = graph.files.get(id)
    if (old.replacement) continue
    const index = indexes.get(id)
    if (!index) stop()
    const record = {...old, id:await api.reserveJournalId(), linked:true, originalId:id,
      originalHash:old.sha256, originalTime:old.created, size:index.size, sha256:await sha256(index)}
    old.replacement = await api.publishJournal(record, index, guard, undefined, {publisherId:state.publisherId})
  }
  if (!equivalent(files, inventory(await scan()))) stop()
  for (const {id} of candidates) {
    const old = graph.files.get(id)
    if (!await recover(old, old.replacement)) stop()
  }
  await verifyCurrent()
  let moved = 0
  for (const {id} of candidates) {
    report('Moving verified originals to Drive Trash · ' + (moved + 1) + ' of ' + candidates.length)
    if (!equivalent(files, inventory(await scan()))) stop()
    const old = graph.files.get(id)
    for (const row of dependencies.get(id)) await api.verifyFile(row)
    await api.trashOriginal(old, old.replacement, state.publisherId, guard)
    const after = await api.journalFile(id)
    if (after?.physicalId !== old.replacement.id || after.sha256 !== old.replacement.sha256) stop()
    files[files.indexOf(old)] = after
    moved++
  }
  if (!equivalent(files, inventory(await scan()))) stop()
  return {moved}
}
