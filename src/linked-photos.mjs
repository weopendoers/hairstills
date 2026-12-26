import { sha256 } from './cloud.mjs'
import { expandDriveIndex } from './vault.mjs'
import { makePreview, photoEdge } from './capture-photo.mjs'
import { cloneJournal } from './shared.mjs'
import { JournalSyncError } from './journal-sync-state.mjs'
import { fullId, isMissing, isSmallerId, missingPicture, photoIdentity as source, smallerId } from './photo-copies.mjs'
import { VIEWS } from './shared.mjs'

const changed = () => new JournalSyncError('PHOTO_CHANGED',
  'A saved JPEG is missing, private to another account or changed. Check Photos and Drive Trash. The local copy stays here.')
const hashes = new WeakMap()
const dimensions = new WeakMap()
async function longEdge(blob, measure) {
  if (!dimensions.has(blob)) dimensions.set(blob, await measure(blob))
  return dimensions.get(blob)
}

export const localSizes = [768, 1024, 1600, 0]
const sizeKey = id => 'hair-stills-local-edge-' + id
export function localEdge(id) {
  try {
    const value = globalThis.localStorage?.getItem(sizeKey(id))
    if (value != null && localSizes.includes(Number(value))) return Number(value)
  } catch { /* Browser preferences can be unavailable. */ }
  return 1024
}
export function setLocalEdge(id, edge) {
  if (!localSizes.includes(edge)) throw new RangeError()
  localStorage.setItem(sizeKey(id), String(edge))
}

export function* pictures(journal) {
  for (const session of journal.sessions) {
    for (const [view, photo] of Object.entries(session.photos)) yield { session, view, photo, date:session.date }
    for (const {view, photo, date} of session.history ?? []) yield { session, view, photo, date }
  }
}

async function digest(blob) {
  if (!hashes.has(blob)) hashes.set(blob, await sha256(blob))
  return hashes.get(blob)
}

const photoName = (journal, view, date) =>
  (VIEWS[view] ?? journal.prefs?.custom?.find(item => item.id === view)?.label ?? 'photo') + ' of ' + date
const sharedPhoto = name => new JournalSyncError('PHOTO_SHARED', 'The JPEG for ' + name +
  ' is shared or exists twice in Drive. Stop sharing it or remove the extra copy there. Your photos and notes are safe on this device.')
const lateList = () => new JournalSyncError('PHOTO_LIST',
  'Google Drive has not listed all photos yet. Your photos are safe on this device.')

// Only reuse a photo belonging to this check-in and angle. Corrected dates
// don't change a photo's identity. Never upload an existing local preview.
// With repairs, a JPEG that is gone or was replaced in Drive is reported there
// and never stops the other photos. Without it, any difference stops.
// With them comes what this device knows about deleted files: saved reads which
// photos the last version found in Drive, restore and left list the photos that
// come back or stay deleted, lostFolder says that a new folder replaced the old
// one, and onLost records photos that come back without a question.
export async function linkPhotos(journal, api, { signal, upload, measure = photoEdge, repairs, saved, restore = [], left = [], lostFolder = false, onLost } = {}) {
  const preferred = new Set([...pictures(journal)].map(({photo}) => photo.remote?.fileId))
  const blocked = new Set()
  const rows = await api.list(preferred, blocked)
  const links = new Map(rows.map(row => [row.photoId, row]))
  const missing = [], gone = []
  let known = 0, before
  const belongs = (row, session, view) => row && session.id === row.sessionId && session.created === row.created && view === row.viewId
  // The list can lag behind. Ask for the exact file before giving up on it.
  async function confirmGone(photo) {
    if (photo.remote && await api.photoExists?.(photo.remote)) throw lateList()
  }
  async function store({ photo, session, view, date, photoId }) {
    const edge = await longEdge(photo.blob, measure)
    missing.push({sessionId:session.id, created:session.created, date, viewId:view, photoId, blob:photo.blob, edge})
  }
  for (const { session, view, photo, date } of pictures(journal)) {
    signal.throwIfAborted()
    const photoId = source(photo)
    const row = links.get(photoId)
    if (blocked.has(photoId.toLowerCase())) throw repairs ? sharedPhoto(photoName(journal, view, date)) : changed()
    if (row && !belongs(row, session, view)) throw changed()
    const { remote } = photo
    const held = !remote?.preview
    if (row || remote) known++
    if (repairs) {
      const full = isSmallerId(photoId) && links.get(fullId(photoId))
      if (belongs(full, session, view)) {
        repairs.push({ kind: 'link', photo, row: full })
        continue
      }
      const same = row && (remote ? remote.sha256 === row.sha256 : held && row.sha256 === await digest(photo.blob))
      if (isMissing(photo)) {
        // Keep pointing at the lost file. It can come back from Drive Trash.
        repairs.push({ kind: same ? 'fetch' : 'keep', photo, row, session, view, date })
        continue
      }
      if (same && remote && remote.fileId !== row.fileId) {
        repairs.push({ kind: 'link', photo, row })
        continue
      }
      if (row && !same) {
        // Another device can store its smaller copy first.
        repairs.push({ kind: isSmallerId(photoId) ? 'link' : held ? 'renew' : 'smaller', photo, row })
        continue
      }
      if (!row) {
        before ??= remote || !saved ? before : await saved()
        const fileId = remote?.fileId ?? before?.get(photoId)
        if (fileId) {
          await confirmGone({ remote: remote ?? { fileId } })
          if (!remote) known++
          gone.push({ photo, session, view, date, photoId, fileId, held })
          continue
        }
        if (!upload) {
          repairs.push({ kind: 'upload', photo })
          continue
        }
      }
    }
    if (!row) {
      if (remote || !upload) throw changed()
      await store({ photo, session, view, date, photoId })
      continue
    }
    if ((remote && (remote.fileId !== row.fileId || remote.sha256 !== row.sha256)) ||
        (held && (row.size !== photo.blob.size || row.sha256 !== await digest(photo.blob) ||
          row.edge !== await longEdge(photo.blob, measure)))) throw changed()
  }
  // Someone who deletes a photo in Drive may mean it, so ask before it comes
  // back. If several photos were saved and all are gone, the folder was lost.
  const open = gone.filter(({ photoId }) => !left.includes(photoId))
  const lost = open.length > 0 && (lostFolder || (open.length > 1 && open.length === known - (gone.length - open.length)))
  // An interrupted upload must not make the rest look deleted on purpose.
  if (lost) await onLost?.(open.map(({ photoId }) => photoId))
  for (const item of gone) {
    const { photo, photoId, held } = item
    // Another device already saved its smaller version after a yes.
    const wanted = restore.includes(photoId) || (held && belongs(links.get(smallerId(photoId)), item.session, item.view))
    if (left.includes(photoId) || (!lost && !wanted)) repairs.push({ ...item, kind: 'keep', asks: true })
    else if (photo.remote) repairs.push({ ...item, kind: held ? 'release' : 'smaller' })
    else if (upload) await store(item)
    else repairs.push({ ...item, kind: 'upload' })
  }
  if (repairs?.some(({ kind }) => kind !== 'keep')) return links
  if (missing.length) {
    for (const row of await upload(missing)) links.set(row.photoId, row)
    for (const item of missing) {
      const row = links.get(item.photoId)
      if (!row || row.sha256 !== await digest(item.blob) || row.size !== item.blob.size || row.edge !== item.edge) throw changed()
    }
  }
  return links
}

// Change only what the journal says about each photo. The uploads that follow
// store the best copy this device holds. No local photo is dropped here.
export async function repairLinks(journal, repairs, api, measure = photoEdge) {
  const changes = new Map()
  for (const { kind, photo, row } of repairs) {
    const { id, blob, remote } = photo
    const link = { fileId: row?.fileId, sha256: row?.sha256, sourceId: row?.photoId, preview: true }
    if (kind === 'release') changes.set(id, { id, blob })
    if (kind === 'renew') changes.set(id, { id: crypto.randomUUID(), blob })
    if (kind === 'smaller') changes.set(id, { id: smallerId(remote.sourceId), blob })
    if (kind === 'fetch') changes.set(id, { id: row.photoId, blob: await verifiedJpeg(api, row, measure) })
    if (kind === 'link') {
      const linked = remote && !remote.preview ? { ...remote, fileId: row.fileId } : link
      changes.set(id, { id, blob, remote: linked })
    }
  }
  if (!changes.size) return null
  const next = cloneJournal(journal)
  for (const { photo } of pictures(next)) {
    const change = changes.get(photo.id)
    if (!change) continue
    delete photo.remote
    Object.assign(photo, change)
  }
  return renamePhotos(next, new Map([...changes].map(([id, change]) => [id, change.id])))
}

async function verifiedJpeg(api, row, measure) {
  const jpeg = await api.download(row)
  if (jpeg.size !== row.size || await digest(jpeg) !== row.sha256 || await longEdge(jpeg, measure) !== row.edge) throw changed()
  return jpeg
}

const unavailable = error => ['MISSING_PHOTO', 'STALE_PHOTO', 'PRIVATE_REQUIRED'].includes(error?.code) ||
  error?.filePermission === true

// With missing, a JPEG that cannot be used is listed there and leaves a clearly
// marked picture in its place. Without it, every JPEG must be complete.
export async function resolveIndex(api, record, blob, {vault, password, ancestor, measure = photoEdge, missing} = {}) {
  if (!record.linked) return blob
  const header = new Uint8Array(await blob.slice(0, 60).arrayBuffer())
  const id = Array.from(header.slice(8, 24), byte => byte.toString(16).padStart(2,'0')).join('')
  if (id !== record.journalId || new TextDecoder().decode(header.slice(24)) !== record.revision) throw changed()
  async function download(row) {
    try { return await verifiedJpeg(api, row, measure) }
    catch (error) {
      if (!missing || !unavailable(error)) throw error
      missing.push(row)
      return null
    }
  }
  return vault ? vault.expandIndex(blob, download, ancestor) : expandDriveIndex(blob, password, download)
}

export async function downloadVersion(api, record, options) {
  return resolveIndex(api, record, await api.downloadJournal(record), options)
}

// Prepare replacements in memory. The caller commits them in one guarded
// vault transaction after Drive confirmed both the index and its originals.
export async function smallerLocalCopy(journal, links, api, edge, signal, encode = makePreview, measure = photoEdge) {
  if (!edge || journal.draft) return
  if (![...pictures(journal)].some(({photo}) => !photo.remote?.preview && !photo.remote?.keep &&
      links.get(source(photo))?.edge > edge)) return
  const next = cloneJournal(journal)
  const ids = new Map()
  for (const {photo} of pictures(next)) {
    signal.throwIfAborted()
    const row = links.get(source(photo))
    if (!row || photo.remote?.preview || photo.remote?.keep || row.edge <= edge || row.edge < 1600) continue
    if (row.sha256 !== await digest(photo.blob)) throw changed()
    const preview = await encode(photo.blob, edge)
    if (preview.size >= photo.blob.size || await measure(preview) !== edge) continue
    await verifiedJpeg(api, row, measure)
    signal.throwIfAborted()
    const id = crypto.randomUUID()
    ids.set(photo.id, id)
    Object.assign(photo, {id, blob:preview, remote:{fileId:row.fileId, sha256:row.sha256, sourceId:row.photoId, preview:true}})
  }
  if (!ids.size) return
  return renamePhotos(next, ids)
}

function renamePhotos(journal, ids) {
  for (const report of journal.reports) {
    for (const item of [report, ...(report.findings ?? [])]) item.photoIds = item.photoIds.map(id => ids.get(id) ?? id)
  }
  return journal
}

// A remembered version names the photos as they were. This device can have
// made a smaller copy of the same photo since then.
export function adoptPhotos(earlier, local) {
  const known = new Map([...pictures(local)].map(item => [source(item.photo), item.photo]))
  const ids = new Map()
  for (const { photo } of pictures(earlier)) {
    const saved = known.get(source(photo))
    if (!saved) continue
    ids.set(photo.id, saved.id)
    delete photo.remote
    Object.assign(photo, saved)
  }
  return renamePhotos(earlier, ids)
}

// Resolution is local. Compare and merge using the same local photo and
// evidence IDs only after the saved original matches the downloaded bytes.
// kept lists full photos that this device holds and Drive no longer has.
export async function localize(remote, local, kept = []) {
  const known = new Map([...pictures(local)].map(item => [source(item.photo),item]))
  const ids = new Map()
  const next = cloneJournal(remote)
  for (const {session,view,photo} of pictures(next)) {
    const id = source(photo)
    let prior = known.get(id)
    if (!prior && isSmallerId(id)) {
      const full = known.get(fullId(id))
      if (full && !full.photo.remote?.preview && full.session.id === session.id && full.view === view) {
        prior = full
        kept.push(id)
      }
    }
    if (!prior || prior.session.id !== session.id || prior.view !== view) continue
    let saved = prior.photo
    if (isMissing(saved) && !isMissing(photo)) continue
    if (!isMissing(photo) && !kept.includes(id)) {
      const hash = saved.remote?.preview ? saved.remote.sha256 : await digest(saved.blob)
      const same = await digest(photo.blob) === hash
      if (!same && isSmallerId(id)) continue
      if (!same) throw changed()
      if (photo.remote && saved.remote && photo.remote.fileId !== saved.remote.fileId) {
        saved = {...saved, remote:{...saved.remote, fileId:photo.remote.fileId}}
      }
    }
    ids.set(photo.id, saved.id)
    delete photo.remote
    Object.assign(photo, saved)
  }
  return renamePhotos(next, ids)
}
