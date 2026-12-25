import { angleNames as reviewNames } from './shared.mjs'
import { sessionTitles } from './ai-photos.mjs'

export { reviewNames }

// openSelection checks the source before navigation. Bind the destination to
// those slots on arrival, including gaps, across refreshes of the same route.
const snapshots = new WeakMap()
const changed = () => Error('The selected photos changed. Reopen the selection from Compare or Trends.')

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
      const photo = row.photos[view]
      if (photo) {
        if (!(photo.blob instanceof Blob)) throw changed()
        photoIds.push(photo.id)
      } else gaps.push(titles.get(id) + ' · ' + names[view])
      // Keep only identity for a refresh. Two IDs may legitimately share one immutable Blob.
      const source = photo ? new WeakSet([photo.blob]) : null
      slots.push({ id, title: titles.get(id), date: row.date, condition: row.condition, view, photoId: photo?.id, source })
    }
  }
  if (!valid(photoIds)) throw changed()
  function check(current) {
    const rows = new Map(current.sessions.map(row => [row.id, row]))
    const currentNames = reviewNames(current)
    const currentTitles = sessionTitles(current.sessions)
    for (const { id, title, date, condition, view, photoId, source } of slots) {
      const row = rows.get(id)
      if (!row || row.date !== date || row.condition !== condition ||
          currentTitles.get(id) !== title || currentNames[view] !== names[view] ||
          row.photos[view]?.id !== photoId || (source && !source.has(row.photos[view].blob))) throw changed()
    }
  }
  const snapshot = { photoIds, gaps, check }
  snapshots.set(options, snapshot)
  return snapshot
}
