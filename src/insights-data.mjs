import { chronologicalSessions } from './compare-selection.mjs'
import { eventDate, eventNote } from './event-date.mjs'
import { METRIC_BY_ID, changeText, validObservationValue } from './metrics.mjs'
import { topicName, topicOf } from './topics.mjs'

export const EVENT_NAMES = { cut: 'Haircut', color: 'Color change', routine: 'Routine or product change', other: 'Other event' }

const knownConditions = new Set(['dry', 'damp', 'wet'])
const chronological = (a, b) => a.date.localeCompare(b.date) || a.created - b.created

export function startOfRange(end, months) {
  if (!months) return ''
  const date = new Date(end + 'T00:00:00Z')
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - months)
  const last = new Date(date)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  date.setUTCDate(Math.min(day, last.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

function frame(session, view, photo, date, condition, archived) {
  return { sessionId: session.id, view, photo, date, condition, archived }
}

export function insightsData(journal) {
  const sessions = chronologicalSessions(journal)
  const photos = new Map()
  const history = []
  const entries = []
  const changes = []
  const events = []

  for (const session of sessions) {
    for (const [view, photo] of Object.entries(session.photos)) {
      photos.set(photo.id, frame(session, view, photo, session.date, session.condition, false))
    }
    for (const { view, photo, date, condition } of session.history ?? []) {
      const archived = frame(session, view, photo, date, condition, true)
      photos.set(photo.id, archived)
      history.push(archived)
    }
    for (const [index, event] of (session.events ?? []).entries()) {
      events.push({ type: event.type, note: eventNote(event), stored: event.note, date: eventDate(event, session), index, session })
    }
    for (const { metric, view, value, measure } of session.observations ?? []) {
      const definition = METRIC_BY_ID[metric]
      if (!validObservationValue(definition, value) || definition.kind === 'change') continue
      const photo = session.photos[view]
      if (definition.source === 'photo' && (!definition.views.includes(view) || !photo)) continue
      if (view && !definition.views.includes(view)) continue
      entries.push({
        metric, view, value, ...(measure ? { measure } : {}), session, source: definition.kind === 'length' ? 'Measured' :
          definition.source === 'self' ? 'Self-reported' : 'Manual',
        frames: photo ? [photos.get(photo.id)] : [],
      })
    }
  }

  // Keep the newest review per model and exact evidence. Older reports without a model share one series.
  const seen = new Set()
  const reports = [...journal.reports].sort((a, b) => b.created - a.created)
  const bySession = new Map(sessions.map(session => [session.id, session]))
  for (const report of reports) {
    for (const finding of report.findings ?? []) {
      const { metric, view, value, photoIds, comparability, uncertainty } = finding
      const definition = METRIC_BY_ID[metric]
      if (!definition || definition.kind === 'length' || definition.source === 'self') continue
      const frames = photoIds.map(id => photos.get(id))
      if (frames.length < 1 || frames.length > 2 || frames.some(f => !f || f.archived || f.view !== view)) continue
      const [first, second] = frames
      if (second && (first.date >= second.date || first.sessionId === second.sessionId)) continue
      if (!second && (definition.kind === 'change' || comparability !== 'single')) continue
      if (second && !['matched', 'limited', 'unusable'].includes(comparability)) continue
      if (definition.views.length && !definition.views.includes(view) && !view.startsWith('custom-')) continue

      const key = JSON.stringify([report.model, metric, view, ...photoIds])
      if (seen.has(key)) continue
      seen.add(key)
      const valid = second ? Number.isInteger(value) && value >= 0 && value <= 4 :
        validObservationValue(definition, value)
      const assessed = valid && uncertainty !== 'high' && comparability !== 'unusable'
      const clarification = finding.clarifiedCondition
      const clarified = second && assessed && knownConditions.has(clarification) &&
        frames.some(frame => frame.condition === 'unknown') &&
        frames.every(frame => frame.condition === 'unknown' || frame.condition === clarification)
      const evidence = clarified ? frames.map(frame => ({ ...frame, condition: clarification })) : frames
      const comparable = !second || (knownConditions.has(evidence[0].condition) &&
        evidence[0].condition === evidence[1].condition)
      const entry = {
        ...finding, value: assessed && comparable ? value : null, frames: evidence, source: 'AI estimate',
        clarifiedCondition: clarified ? clarification : undefined,
        session: bySession.get((second ?? first).sessionId), report,
      }
      const collection = second ? changes : entries
      collection.push(entry)
    }
  }
  entries.sort((a, b) => chronological(a.session, b.session))
  changes.sort((a, b) => chronological(a.session, b.session))
  history.sort((a, b) => b.date.localeCompare(a.date))
  events.sort((a, b) => a.date.localeCompare(b.date))
  return { sessions, photos, history, entries, changes, events, reports }
}

// A calendar month follows saved check-in and event dates, regardless of when
// the photos were imported or reviewed. Never include half of a paired finding.
export function monthlyReview(data, month) {
  const within = item => item.date.slice(0, 7) === month
  const sessions = data.sessions.filter(within)
  const days = new Set(sessions.map(session => session.date)).size
  const angles = new Map()
  let photoCount = 0
  for (const session of sessions) {
    for (const view of Object.keys(session.photos)) {
      angles.set(view, (angles.get(view) ?? 0) + 1)
      photoCount++
    }
  }
  return {
    sessions, days, angles, photoCount,
    events: data.events.filter(within),
    entries: data.entries.filter(entry => within(entry.session)),
    changes: data.changes.filter(entry => entry.frames.every(within)),
  }
}

export function reading(entry, paired = false) {
  if (entry.value === null) return 'Could not assess'
  const metric = METRIC_BY_ID[entry.metric]
  if (metric.kind === 'length') return entry.value.toLocaleString('en', { maximumSignificantDigits: 12 }) + ' cm'
  return paired ? changeText(entry.metric, entry.value) : metric.labels[entry.value]
}

// What the person recorded on one check-in, ready to show. `words` also holds the
// topic an older scale belongs to, so a search for the topic finds it.
export function recordedReadings(session) {
  return (session.observations ?? []).filter(({ metric, value }) =>
    METRIC_BY_ID[metric]?.kind !== 'change' && validObservationValue(METRIC_BY_ID[metric], value)).map(entry => {
    const name = topicName(entry.metric)
    return { ...entry, name, text: reading(entry),
      words: [name, topicOf(entry.metric)?.name, METRIC_BY_ID[entry.metric].name, reading(entry)].join(' ') }
  })
}

export function manualDifference(topicId, view, before, after, entries) {
  const first = entries.find(entry => entry.metric === topicId && entry.view === view &&
    entry.session.id === before.id && entry.source === 'Manual')
  const second = entries.find(entry => entry.metric === topicId && entry.view === view &&
    entry.session.id === after.id && entry.source === 'Manual')
  if (!first || !second || before.date >= after.date || !view ||
      before.condition !== after.condition || before.condition === 'unknown') return null
  return { first, second }
}

export function contextBetween(events, before, after, types) {
  return events.filter(event => types.includes(event.type) && eventDate(event) >= before && eventDate(event) <= after)
}

// The area this person measures most often, the latest one if two are equal.
export function usualLengthView({ sessions }) {
  const counts = new Map()
  for (const { observations = [] } of [...sessions].sort((a, b) => b.date.localeCompare(a.date)))
    for (const { metric, view } of observations) if (metric === '32') counts.set(view, (counts.get(view) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

export function latestLengthInterval(entries, events, view) {
  const lengths = entries.filter(entry => entry.metric === '32' && entry.view === view)
  if (lengths.length < 2) return null
  const [first, second] = lengths.slice(-2)
  if (first.session.date === second.session.date || lengths.at(-3)?.session.date === first.session.date) return null
  const difference = Number((second.value - first.value).toPrecision(12))
  const cuts = contextBetween(events, first.session.date, second.session.date, ['cut'])
  const days = (Date.parse(second.session.date) - Date.parse(first.session.date)) / 86400000
  // A short gap or a haircut says nothing useful about a monthly pace.
  const monthly = cuts.length || days < 28 ? null : Math.round(difference * 30.4375 / days * 100) / 100
  return { first, second, difference, cuts, monthly }
}
