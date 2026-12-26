import { METRIC_BY_ID } from "./metrics.mjs"
import { topicName } from "./topics.mjs"
import { chronologicalSessions, uid } from "./shared.mjs"

const MAX_VIEWS = 16
const MAX_NOTES = 2000
const key = item => item.metric + ":" + item.view
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second)
const joinNotes = (saved, added) => !added || saved === added ? saved : saved ? saved + "\n" + added : added

function joinEvents(saved = [], added = []) {
  return [...saved, ...added.filter(event => !saved.some(item => same(item, event)))]
}

// Finds a check-in on the same date that has room for every new photo.
// Two saved check-ins for one day stay apart until one of them changes date.
export function dayCheckIn(journal, draft, original, selected) {
  if (original?.date === draft.date) return
  const saved = chronologicalSessions(journal).filter(item => item.date === draft.date)
  const others = saved.filter(item => item.id !== draft.id).reverse()
  if (!others.length) return
  const photographed = Object.keys(draft.photos)
  const views = photographed.length ? photographed : [selected]
  const taken = session => views.filter(view => session.photos[view])
  // A photo linked to a Drive copy stays where that copy says it belongs.
  const linked = [...Object.values(draft.photos), ...(draft.history ?? []).map(entry => entry.photo)].some(photo => photo.remote)
  const session = !linked && others.find(item => !taken(item).length &&
    Object.keys(item.photos).length + views.length <= MAX_VIEWS &&
    joinNotes(item.notes, draft.notes).length <= MAX_NOTES)
  // Journal numbers the check-ins of a day that has several.
  return session ? { session, taken: [], ordinal: saved.length > 1 ? saved.indexOf(session) + 1 : 0 } : { taken: taken(others[0]) }
}

// Lists details recorded differently, so neither value is dropped unseen.
export function detailConflicts(saved, added) {
  const conflicts = []
  if (added.condition !== "unknown" && saved.condition !== "unknown" && added.condition !== saved.condition) {
    conflicts.push({ saved: saved.condition + " hair", added: added.condition + " hair" })
  }
  for (const item of added.observations ?? []) {
    const other = saved.observations?.find(entry => key(entry) === key(item))
    if (!other || same(other, item)) continue
    const metric = METRIC_BY_ID[item.metric]
    const text = ({ value }) => topicName(metric.id).toLowerCase() + " " +
      (metric.kind === "length" ? value + " cm" : (metric.labels?.[value] ?? value + "").toLowerCase())
    conflicts.push({ saved: text(other), added: text(item) })
  }
  return conflicts
}

// The saved check-in keeps its ID and its photos. Only details can change.
export function joinCheckIns(saved, added, keep) {
  const useAdded = keep === "added"
  // Storage ties each photo ID to one check-in, so photos that join another get new IDs.
  const renew = photo => ({ ...photo, id: uid() })
  const photos = Object.fromEntries(Object.entries(added.photos).map(([view, photo]) => [view, renew(photo)]))
  const joined = { ...saved, photos: { ...saved.photos, ...photos }, notes: joinNotes(saved.notes, added.notes) }
  if (added.condition !== "unknown" && (saved.condition === "unknown" || useAdded)) joined.condition = added.condition
  const first = useAdded ? added.observations : saved.observations
  const second = useAdded ? saved.observations : added.observations
  const observations = new Map([...(second ?? []), ...(first ?? [])].map(item => [key(item), { ...item }]))
  if (observations.size) joined.observations = [...observations.values()]
  const events = joinEvents(saved.events, added.events)
  if (events.length) joined.events = events
  const history = [...(saved.history ?? []), ...(added.history ?? []).map(entry => ({ ...entry, photo: renew(entry.photo) }))]
  if (history.length) joined.history = history
  return joined
}
