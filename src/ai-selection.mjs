import { usablePhoto } from './photo-copies.mjs'
import { angleNames as reviewNames, photoSource } from './shared.mjs'
import { sessionTitles } from './ai-photos.mjs'

export { reviewNames }

// Pin the slots before asynchronous navigation. The destination checks them
// on arrival and again on refresh. Never replace a prior snapshot.
const snapshots = new WeakMap()
const changed = () => Error('The selected photos changed. Reopen the selection from Compare or Trends.')

export function rememberSelection(journal, options) {
  if (options?.views && options.sessionIds && !snapshots.has(options)) bindSelection(journal, options)
}

export function bindSelection(journal, options) {
  if (snapshots.has(options)) {
    const snapshot = snapshots.get(options)
    snapshot.check(journal)
    return snapshot
  }
  const { sessionIds, views } = options
  const valid = ids => Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string' && id) &&
    ids.length === new Set(ids).size
  if (!valid(sessionIds) || !valid(views) || options.photoIds !== undefined) throw changed()
  const names = reviewNames(journal)
  const titles = sessionTitles(journal.sessions)
  const sessions = new Map(journal.sessions.map(row => [row.id, row]))
  const slots = []
  const gaps = []
  const photoIds = []
  for (const id of sessionIds) {
    const row = sessions.get(id)
    if (!row) throw changed()
    for (const view of views) {
      if (!Object.hasOwn(names, view)) throw changed()
      const photo = usablePhoto(row.photos[view])
      if (photo) {
        if (!(photo.blob instanceof Blob)) throw changed()
        photoIds.push(photo.id)
      } else gaps.push(titles.get(id) + ' · ' + names[view])
      // Keep only identity for a refresh. Two IDs may legitimately share one immutable Blob.
      const source = photo ? photoSource(photo) : null
      const bytes = photo ? new WeakSet([photo.blob]) : null
      slots.push({ id, title: titles.get(id), date: row.date, condition: row.condition, view, photoId: photo?.id, source, bytes })
    }
  }
  if (!valid(photoIds)) throw changed()
  function check(current) {
    const rows = new Map(current.sessions.map(row => [row.id, row]))
    const currentNames = reviewNames(current)
    const currentTitles = sessionTitles(current.sessions)
    for (const { id, title, date, condition, view, source, bytes } of slots) {
      const row = rows.get(id)
      const photo = usablePhoto(row?.photos[view])
      if (!row || row.date !== date || row.condition !== condition ||
          currentTitles.get(id) !== title || currentNames[view] !== names[view] ||
          (photo ? photoSource(photo) : null) !== source ||
          (photo && !photo.remote && !bytes.has(photo.blob))) throw changed()
    }
    // A backup may have renamed a photo since. Use the IDs it has now.
    photoIds.splice(0, photoIds.length, ...slots.flatMap(({ id, view }) => usablePhoto(rows.get(id).photos[view])?.id ?? []))
  }
  // Follow a hair condition that the person records while using this selection.
  function record(id, condition) {
    for (const slot of slots) if (slot.id === id) slot.condition = condition
  }
  const snapshot = { photoIds, gaps, check, record }
  snapshots.set(options, snapshot)
  return snapshot
}
