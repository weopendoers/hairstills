import { archiveRetakes, newestFirst, removeSession } from "./shared.mjs"
import { METRIC_BY_ID } from "./metrics.mjs"
import { dayCheckIn, detailConflicts, joinCheckIns } from "./capture-day.mjs"

// Every change Capture makes to a journal. Nothing here touches the page.
export class CaptureError extends Error {}

export function copySession(session) {
  const copy = { ...session, photos: { ...session.photos } }
  for (const key of ["observations", "events", "history"]) {
    if (session[key]) copy[key] = session[key].map(item => ({ ...item }))
  }
  return copy
}

function sessionDetailsChanged(first, second) {
  return first.date !== second.date ||
    first.condition !== second.condition ||
    first.notes !== second.notes ||
    JSON.stringify(first.observations ?? []) !== JSON.stringify(second.observations ?? []) ||
    JSON.stringify(first.events ?? []) !== JSON.stringify(second.events ?? []) ||
    JSON.stringify(first.history?.map(({ photo, ...entry }) => ({ ...entry, id: photo.id })) ?? []) !==
      JSON.stringify(second.history?.map(({ photo, ...entry }) => ({ ...entry, id: photo.id })) ?? [])
}

function sessionChanged(latest, known) {
  return latest.id !== known.id || latest.created !== known.created ||
    sessionDetailsChanged(latest, known) ||
    Object.keys(latest.photos).length !== Object.keys(known.photos).length ||
    Object.entries(latest.photos).some(([view, photo]) => known.photos[view]?.id !== photo.id)
}

function assertDraftOwner(journal, session, editSource) {
  if (journal.draft && journal.draft.id !== session.id) {
    throw new CaptureError("Another draft is open. Return to Capture to resume it.")
  }
  if (!editSource) return -1
  const index = journal.sessions.findIndex(item => item.id === session.id)
  if (index === -1) throw new CaptureError("This check-in was deleted. The edit could not be saved.")
  if (sessionChanged(journal.sessions[index], editSource)) {
    throw new CaptureError("This check-in changed. Reopen it before editing.")
  }
  return index
}

export function photoObservations(session, view) {
  return (session?.observations ?? []).filter(item => METRIC_BY_ID[item.metric]?.source === "photo" &&
    (view === undefined || item.view === view))
}

export function writePreferences(journal, preferences) {
  if (preferences) Object.assign(journal.prefs, preferences)
}

function copyWithCurrentPhotos(journal, session, index) {
  const copy = copySession(session)
  const saved = journal.sessions[index]
  const openDraft = journal.draft?.id === session.id ? journal.draft : undefined
  const savedPhotos = saved?.photos
  const draftPhotos = openDraft?.photos
  for (const [view, photo] of Object.entries(copy.photos)) {
    const current = savedPhotos?.[view]?.id === photo.id ? savedPhotos[view] : draftPhotos?.[view]
    if (current?.id === photo.id) copy.photos[view] = current
  }
  if (copy.observations) {
    // Trends stores manual photo observations by angle. Use the previous
    // photo ID in that angle to prevent a reading following a replacement.
    const sourceIds = new Map()
    const key = item => item.metric + ":" + item.view
    for (const source of [openDraft, saved]) {
      for (const item of photoObservations(source)) sourceIds.set(key(item), source.photos[item.view]?.id)
    }
    copy.observations = copy.observations.filter(item => {
      if (METRIC_BY_ID[item.metric]?.source !== "photo") return true
      const id = copy.photos[item.view]?.id
      return Boolean(id) && (!sourceIds.has(key(item)) || sourceIds.get(key(item)) === id)
    })
    if (!copy.observations.length) delete copy.observations
  }
  if (saved) {
    // Recompute newly archived versions from the saved check-in. Undo and
    // explicit removal can change whether a draft replacement should survive.
    if (saved.history) copy.history = saved.history.map(entry => ({ ...entry }))
    else delete copy.history
    archiveRetakes(saved, copy)
  }
  return copy
}

export function saveCaptureDraft(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  journal.draft = copyWithCurrentPhotos(journal, session, index)
  writePreferences(journal, preferences)
}

export function obsoleteReports(journal, original, updated) {
  const detailsChanged = original.date !== updated.date || original.condition !== updated.condition
  const invalidIds = new Set(Object.entries(original.photos)
    .filter(([view, photo]) => !updated.photos[view] || (detailsChanged && updated.photos[view].id === photo.id))
    .map(([, photo]) => photo.id))
  return journal.reports.filter(report => report.photoIds.some(id => invalidIds.has(id)))
}

export function commitCapture(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  if (!Object.keys(session.photos).length) throw new CaptureError("Add a photo before saving.")
  if (index < 0) {
    if (journal.sessions.some(item => item.id === session.id)) {
      throw new CaptureError("This check-in was already saved.")
    }
    journal.sessions.push(copyWithCurrentPhotos(journal, session, index))
  } else {
    const removed = new Set(obsoleteReports(journal, journal.sessions[index], session))
    journal.sessions[index] = copyWithCurrentPhotos(journal, session, index)
    journal.reports = journal.reports.filter(report => !removed.has(report))
  }
  journal.draft = null
  writePreferences(journal, preferences)
}

// Adds the photos to a check-in already saved for the same date.
export function commitToDay(journal, session, editSource, preferences, day, keep) {
  const index = assertDraftOwner(journal, session, editSource)
  if (!Object.keys(session.photos).length) throw new CaptureError("Add a photo before saving.")
  const current = dayCheckIn(journal, session, editSource)?.session
  if (current?.id !== day.id || sessionChanged(current, day)) {
    throw new CaptureError("The other check-in for this date changed. Look at your choices again, then save.")
  }
  if (!keep && detailConflicts(current, session).length) throw new CaptureError("Choose which details to keep.")
  const joined = joinCheckIns(copySession(current), copyWithCurrentPhotos(journal, session, index), keep)
  const obsolete = new Set(obsoleteReports(journal, current, joined))
  if (editSource) {
    // Every photo and detail now lives in the other check-in.
    const pinned = journal.prefs.baseline === session.id
    // That includes events with their own dates, which a deletion would keep elsewhere.
    journal.sessions[index] = { ...journal.sessions[index], events: [] }
    removeSession(journal, session.id)
    if (pinned) journal.prefs.baseline = current.id
  }
  journal.sessions = journal.sessions.map(item => item === current ? joined : item)
  journal.reports = journal.reports.filter(report => !obsolete.has(report))
  journal.draft = null
  writePreferences(journal, preferences)
}

export function captureReferences(journal, session, view) {
  // An edit can change the date. Place the draft where it would sort
  // after saving and preserve the original ordinal for exact ties.
  const sessions = journal.sessions.slice()
  const index = sessions.findIndex(row => row.id === session.id)
  if (index < 0) sessions.push(session)
  else sessions[index] = session
  const ordered = newestFirst({ sessions })
  const earlier = ordered.slice(ordered.indexOf(session) + 1).find(item => item.photos[view])
  const result = earlier ? [{ label: "The check-in before", session: earlier }] : []
  const pinned = journal.sessions.find(item =>
    item.id === journal.prefs.baseline && item.id !== session.id && item.photos[view])
  if (pinned && pinned.id !== earlier?.id) result.push({ label: "Your starting photo", session: pinned })
  return result
}
