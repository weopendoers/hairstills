import { downloadVersion, localize } from './linked-photos.mjs'
import { ensurePhotos, leftText } from './photo-loader.mjs'
import { vaultDatabase } from './accounts.mjs'
import { JOURNAL_LIMIT } from './cloud.mjs'
import { combineJournals } from './combine-journals.mjs'
import { shortId } from './journal-graph.mjs'
import { journalFingerprint, journalGraph } from './journal-sync-engine.mjs'
import { equivalent } from './journal-sync-merge.mjs'
import { checkpoint as syncCheckpoint, initialCheckpoint, withSyncSettings } from './journal-sync-state.mjs'
import { driveTarget } from './profiles.mjs'
import { committedSize, inspectBackup, originalId, unlock } from './vault.mjs'

function stop(message) {
  throw Object.assign(new Error(message), { code: 'MERGE_CONFLICT' })
}

// One discovery policy for sign-in, recovery and merge. A damaged or
// inaccessible parent affects only its journal. Never infer an empty Drive
// from a partial listing or authorize a writer for an unsupported history.
export async function discoverVersions(api, signal, sourceId) {
  const {files, incomplete} = api.discoverJournals ? await api.discoverJournals() :
    {files:await api.listJournals(), incomplete:new Set()}
  // A journal that was deleted on purpose is not offered, even if some of its
  // files are still on their way to Trash.
  const erased = new Set((await api.listErased?.() ?? []).map(({ journalId }) => journalId))
  for (const id of erased) incomplete.delete(id)
  const groups = new Map()
  for (const file of files) {
    if (file.journalId === sourceId || erased.has(file.journalId)) continue
    if (!groups.has(file.journalId)) groups.set(file.journalId, [])
    groups.get(file.journalId).push(file)
  }
  const current = [], snapshots = [], choices = [], graphs = new Map()
  let hasObjectHistory = false, unavailable = incomplete.size
  for (const [id, versions] of groups) {
    signal?.throwIfAborted()
    if (!incomplete.has(id)) {
      try {
        const graph = await journalGraph({
          listJournals: async () => versions, journalFile: key => api.journalFile?.(key),
        }, id)
        graphs.set(id, graph)
        if (unsupported(graph)) {
          snapshots.push(...graph.heads)
          hasObjectHistory = true
          unavailable++
        } else {
          current.push(...graph.heads)
          if (graph.heads.length === 1) choices.push(graph.heads[0])
          else unavailable++
        }
        continue
      } catch (error) {
        const deniedParent = error.status === 403 && error.filePermission === true
        if (!deniedParent && !['MISSING_VERSION','JOURNAL_REMOTE','JOURNAL_FOLDER'].includes(error.code)) throw error
        incomplete.add(id)
        unavailable++
      }
    }
    snapshots.push(...versions)
  }
  return {files: files.filter(({ journalId }) => !erased.has(journalId)), current, snapshots, incomplete, hasObjectHistory, choices, unavailable, graphs, erased}
}

// The newest version of each journal that is no longer in the normal list, if
// it is newer than everything the list shows. Older gaps do not matter.
export async function findLost(api, { graphs, incomplete, erased = new Set() }) {
  if (!api.lostJournals) return []
  const { latest, trashed } = await api.lostJournals()
  const lost = new Map()
  for (const file of [...latest.values(), ...trashed]) {
    const { id, journalId, created } = file
    if (incomplete.has(journalId) || erased.has(journalId)) continue
    const graph = graphs.get(journalId)
    if (graph && (graph.ancestors(...graph.heads.map(head => head.id)).has(shortId(id)) ||
        graph.heads.some(head => head.created >= created))) continue
    if (lost.get(journalId)?.created >= created && !(file.revision && lost.get(journalId).id === id)) continue
    lost.set(journalId, { id, journalId, created, trashed: Boolean(file.revision), found: graph?.heads[0] ?? null })
  }
  return [...lost.values()].sort((a, b) => b.created - a.created)
}

export async function mergeCandidates(api, sourceId, signal) {
  const {choices, unavailable} = await discoverVersions(api, signal, sourceId)
  return {choices:choices.sort((a, b) => b.created - a.created), unavailable}
}

function unsupported(graph) {
  return [...graph.files.values()].some(f => f.objectVersion !== undefined)
}

function singleHead(graph) {
  if (graph.heads.length !== 1 || unsupported(graph)) {
    stop('Resolve competing or unsupported Drive versions before merging. Both journals are still available separately.')
  }
  return graph.heads[0]
}

// The user authorizes one specific Drive head. Never treat an older snapshot
// or an independent journal as the common ancestor of two writers.
export async function previewMerge(ctx, api, file, password, signal, {checkpoint = syncCheckpoint} = {}) {
  const account = ctx.drive.connection
  // The other journal needs the photos themselves, not a stand-in.
  const left = await ensurePhotos(null, signal)
  if (left) stop(leftText(left))
  const local = ctx.get()
  const revision = ctx.vault.revision
  const id = file.journalId
  let target, backup, saving = false, closed = false
  function close() {
    closed = true
    signal.removeEventListener('abort', close)
    target?.close()
    target = backup = null
  }
  function check() {
    signal.throwIfAborted()
    if (closed || ctx.get() !== local || ctx.vault.revision !== revision ||
        !account || account !== ctx.drive.connection || account.expires <= Date.now() ||
        ctx.sync.read().enabled || ctx.sync.busy?.()) {
      stop('The journal or connection changed. Pause sync and review the merge again.')
    }
  }
  async function verifyHead() {
    check()
    const head = singleHead(await journalGraph(api, id))
    if (!equivalent(head, file)) stop('Drive changed. Check for journals again to review the latest version.')
    await ctx.assertCurrent()
    check()
  }
  if (id === ctx.vault.journalId) stop('This is the same journal. Use journal sync instead.')
  try {
    await verifyHead()
    const sourceState = await checkpoint(ctx.vault.storageId).read()
    if (sourceState && (sourceState.enabled || sourceState.accountId !== account.accountId)) {
      stop('Connect the original Google account and pause journal sync before merging.')
    }
    const options = await driveTarget(account.accountId, id, {originalId, checkpoint})
    const storageId = options.slot ? vaultDatabase(options) + ':' + id : id
    const progress = checkpoint(storageId)
    let previous = await progress.read()
    if (previous && (previous.accountId !== account.accountId || previous.pending || previous.applying ||
        previous.equivalentHead || previous.mergeParents || previous.superseded?.length ||
        (previous.head && previous.head !== file.id))) {
      stop('Open the destination journal and finish syncing it first. Then try the merge again.')
    }
    check()
    const blob = await downloadVersion(api, file, {password})
    check()
    backup = await inspectBackup(blob, password)
    if (backup.journalId !== id || backup.revision !== file.revision || backup.journal.draft) {
      stop('This Drive file does not match the selected saved journal. Check your backups.')
    }
    let remote = backup.journal
    const base = initialCheckpoint(account.accountId, file.id, file.revision, await journalFingerprint(remote, id))
    if (await originalId(options)) {
      target = await unlock(password, options)
      if (file.linked) remote = await localize(remote, target.journal)
      if (target.journalId !== id) stop('The saved journal changed. Choose the Drive journal again.')
    }
    password = ''
    check()
    const planned = await combineJournals(local, {...remote, draft:target?.journal.draft ?? null}, signal)
    const {journal, ...counts} = planned
    if (target) {
      // A previous interrupted merge may have saved the reviewed union locally.
      // Only accept an exact base or exact union, including all photo bytes.
      const saved = {...target.journal, draft:null}
      if (!equivalent(saved, remote) && !equivalent(saved, {...journal, draft:null})) {
        stop('This device has other changes to the Drive journal. Open it and sync those changes first.')
      }
      await combineJournals(saved, journal, signal)
    }
    const bytes = committedSize(journal)
    if (!file.linked && bytes > JOURNAL_LIMIT) stop('The combined journal exceeds the 256 MiB Drive limit. Keep both journals separately.')
    await ctx.assertCurrent()
    check()
    signal.addEventListener('abort', close, {once:true})
    return {
      ...counts, bytes, linked:file.linked, total:journal.sessions.length, driveCount:remote.sessions.length,
      close,
      async commit() {
        check()
        if (saving) stop('A merge is already in progress.')
        saving = true
        try {
          const {id: publisherId} = await api.checkFolder({known: previous?.publisherId, journalId: file.journalId})
          await verifyHead()
          return await withSyncSettings(storageId, signal, async () => {
            const currentSource = await checkpoint(ctx.vault.storageId).read()
            if (currentSource?.stamp !== sourceState?.stamp || (await progress.read())?.stamp !== previous?.stamp) {
              stop('Sync settings changed. Review both journals again.')
            }
            await ctx.assertCurrent()
            check()
            if (target) await target.assertCurrent()
            else target = await backup.install(options, signal)
            check()
            // Persist the real parent before adding anything. An interruption
            // leaves either a verified Drive copy or a resumable local edit.
            if (!previous?.head || previous.enabled) {
              const parent = previous?.head ? previous : base
              previous = await progress.write(previous, {...parent, enabled:false}, signal, check)
            }
            check()
            if (!equivalent(target.journal, journal)) await target.save(journal)
            await target.backup()
            check()
            await progress.write(previous, {...previous, publisherId, enabled:true, ...(file.linked ? {readable:true} : {})}, signal, check)
            check()
            const vault = target
            target = null
            return {vault, options}
          })
        } finally {
          close()
        }
      },
    }
  } catch (error) {
    close()
    throw error
  }
}
