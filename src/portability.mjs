import { eventDate, eventNote } from './event-date.mjs'
import { VIEWS, labels, sorted } from './shared.mjs'
import { METRIC_BY_ID, ratingViews, measuredPercent, DISTANCE_FEATURE, GRID_FEATURE } from './metrics.mjs'
import { directionFor } from './ai-observations.mjs'

export function readingFields({ metric, value, measure }, paired = false) {
  const definition = METRIC_BY_ID[metric]
  const scale = paired ? METRIC_BY_ID['29'] : definition
  const percent = measuredPercent(metric, measure)
  const extra = percent === null ? {} : measure.points ? {
    percent, method: '5x5 grid · ' + GRID_FEATURE[metric], points: measure.points,
  } : {
    percent, method: DISTANCE_FEATURE[metric].join(' / '), span: measure.span, reference: measure.reference,
  }
  return {
    ...extra, metric, topic: definition.name, value,
    unit: scale.kind === 'length' ? 'cm' : scale.kind,
    label: value === null ? 'Could not assess' : scale.labels[value] ?? '',
    // The topic and the compared property can point in opposite directions.
    ...(paired && definition.source === 'photo' ? { direction: directionFor(metric) } : {}),
  }
}

// Keep an allowlist. The vault and the sync system can gain fields without
// automatically extending the scope of a readable download.
function* records(journal, includeText) {
  const names = includeText ? labels(journal) : VIEWS
  const angle = view => ({ view, angle: view ? names[view] ?? 'Custom angle' : '' })
  const note = text => includeText ? { text } : {}
  for (const session of sorted(journal)) {
    const { id: sessionId, date, condition, created } = session
    const base = { sessionId, date, condition }
    yield { type: 'session', ...base, createdMs: created, ...note(session.notes) }
    for (const [view, photo] of Object.entries(session.photos)) {
      yield { type: 'photo', ...base, ...angle(view), photoId: photo.id, preview: !!photo.remote?.preview }
    }
    for (const { view, date, condition, photo } of session.history ?? []) {
      yield { type: 'earlierPhoto', sessionId, date, condition, ...angle(view), photoId: photo.id, preview: !!photo.remote?.preview }
    }
    for (const entry of session.observations ?? []) {
      const definition = METRIC_BY_ID[entry.metric]
      // As in Trends, older entries with a missing or unrelated angle have no photo evidence.
      const photo = definition.source === 'photo' && ratingViews(definition).includes(entry.view) && session.photos[entry.view]
      yield {
        type: 'observation', ...base, ...angle(entry.view), ...readingFields(entry),
        ...(photo ? { photoIds: [photo.id] } : {}),
      }
    }
    for (const event of session.events ?? []) {
      const day = eventDate(event, session)
      // The check-in's hair condition says nothing about another day.
      yield { type: 'event', sessionId, date: day, ...(day === date ? { condition } : {}), event: event.type, ...note(eventNote(event)) }
    }
  }
  for (const report of journal.reports) {
    const { id: reportId, created, model, sessionIds, photoIds } = report
    yield { type: 'report', reportId, createdMs: created, model, sessionIds, photoIds, ...note(report.text) }
    for (const finding of report.findings ?? []) {
      const { photoIds, comparability, uncertainty, issues, clarifiedCondition } = finding
      yield {
        type: 'finding', reportId, ...angle(finding.view), ...readingFields(finding, photoIds.length === 2),
        photoIds, comparability, uncertainty, issues, clarifiedCondition,
      }
    }
  }
}

const columns = [
  'type', 'sessionId', 'date', 'condition', 'createdMs', 'view', 'angle', 'photoId', 'preview',
  'metric', 'topic', 'value', 'unit', 'label', 'direction', 'event', 'reportId', 'model', 'sessionIds', 'photoIds',
  'comparability', 'uncertainty', 'issues', 'clarifiedCondition', 'text', 'method', 'percent', 'points', 'span', 'reference',
]

function cell(value) {
  let text = Array.isArray(value) ? value.join('|') : String(value ?? '')
  // Quoting alone does not prevent spreadsheets from evaluating formulas.
  if (typeof value === 'string' && /^(?:[\t\r\n]|[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－])/u.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}

export function readableFile(journal, format, includeText = false) {
  const rows = records(journal, includeText === true)
  if (format === 'json') {
    const data = {
      format: 'hair-stills-records-v1', includesText: includeText === true,
      date: 'Local check-in date. Events use the day they happened.', createdMs: 'Milliseconds since the Unix epoch',
      records: [...rows],
    }
    return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  }
  if (format !== 'csv') throw new TypeError('Choose JSON or CSV.')
  const lines = [columns.join(',') + '\r\n']
  for (const row of rows) lines.push(columns.map(key => cell(row[key])).join(',') + '\r\n')
  return new Blob(lines, { type: 'text/csv;charset=utf-8' })
}
