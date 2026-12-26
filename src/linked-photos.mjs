import { sha256 } from './cloud.mjs'
import { expandDriveIndex } from './vault.mjs'
import { makePreview, photoEdge } from './capture-photo.mjs'
import { cloneJournal } from './shared.mjs'
import { JournalSyncError } from './journal-sync-state.mjs'

const changed = () => new JournalSyncError('PHOTO_CHANGED',
  'A saved JPEG is missing, private to another account or changed. Check Photos and Drive Trash. The local copy stays here.')
const source = p => p.remote?.sourceId ?? p.id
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

// Only reuse a photo belonging to this check-in and angle. Corrected dates
// don't change a photo's identity. Never upload an existing local preview.
export async function linkPhotos(journal, api, { signal, upload, measure = photoEdge } = {}) {
  const preferred = new Set([...pictures(journal)].map(({photo}) => photo.remote?.fileId))
  const blocked = new Set()
  const rows = await api.list(preferred, blocked)
  const links = new Map(rows.map(row => [row.photoId, row]))
  const missing = []
  for (const { session, view, photo, date } of pictures(journal)) {
    signal.throwIfAborted()
    const photoId = source(photo)
    const row = links.get(photoId)
    if (!row) {
      if (blocked.has(photoId.toLowerCase()) || photo.remote || !upload) throw changed()
      const edge = await longEdge(photo.blob, measure)
      missing.push({sessionId:session.id, created:session.created, date, viewId:view, photoId, blob:photo.blob, edge})
      continue
    }
    if (session.id !== row.sessionId || session.created !== row.created || view !== row.viewId ||
        (photo.remote && (photo.remote.fileId !== row.fileId || photo.remote.sha256 !== row.sha256)) ||
        (!photo.remote?.preview && (row.size !== photo.blob.size || row.sha256 !== await digest(photo.blob) ||
          row.edge !== await longEdge(photo.blob, measure)))) throw changed()
  }
  if (missing.length) {
    for (const row of await upload(missing)) links.set(row.photoId, row)
    for (const item of missing) {
      const row = links.get(item.photoId)
      if (!row || row.sha256 !== await digest(item.blob) || row.size !== item.blob.size || row.edge !== item.edge) throw changed()
    }
  }
  return links
}

async function verifiedJpeg(api, row, measure) {
  const jpeg = await api.download(row)
  if (jpeg.size !== row.size || await digest(jpeg) !== row.sha256 || await longEdge(jpeg, measure) !== row.edge) throw changed()
  return jpeg
}

export async function resolveIndex(api, record, blob, {vault, password, ancestor, measure = photoEdge} = {}) {
  if (!record.linked) return blob
  const header = new Uint8Array(await blob.slice(0, 60).arrayBuffer())
  const id = Array.from(header.slice(8, 24), byte => byte.toString(16).padStart(2,'0')).join('')
  if (id !== record.journalId || new TextDecoder().decode(header.slice(24)) !== record.revision) throw changed()
  async function download(row) {
    return verifiedJpeg(api, row, measure)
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
export async function localize(remote, local) {
  const known = new Map([...pictures(local)].map(item => [source(item.photo),item]))
  const ids = new Map()
  const next = cloneJournal(remote)
  for (const {session,view,photo} of pictures(next)) {
    const prior = known.get(photo.id)
    if (!prior || prior.session.id !== session.id || prior.view !== view) continue
    const saved = prior.photo
    const hash = saved.remote?.preview ? saved.remote.sha256 : await digest(saved.blob)
    if (await digest(photo.blob) !== hash ||
        (photo.remote && saved.remote && photo.remote.fileId !== saved.remote.fileId)) throw changed()
    ids.set(photo.id, saved.id)
    delete photo.remote
    Object.assign(photo, saved)
  }
  return renamePhotos(next, ids)
}
