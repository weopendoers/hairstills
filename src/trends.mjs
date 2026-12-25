import { METRIC_BY_ID, measuredPercent, GRID_FEATURE } from './metrics.mjs'
import { insightsData, reading, latestLengthInterval } from './insights-data.mjs'
import { directionFor } from './ai-observations.mjs'

export const HISTORY_INPUTS = {
  '29': ['01', '02', '03', '04', '05', '06', '10'],
  '30': ['07', '08', '09'],
  '31': ['16'],
}
const conditions = { dry: 'Dry', wet: 'Wet', damp: 'Damp', unknown: 'Unknown condition' }
export const number = n => n.toLocaleString('en', { maximumSignificantDigits: 6 })
const signed = n => (n > 0 ? '+' : '') + number(n)
export function windowData(data, start, end) {
  const within = ({ date }) => date >= start && date <= end
  return {
    sessions: data.sessions.filter(within),
    entries: data.entries.filter(item => within(item.session)),
    changes: data.changes.filter(item => item.frames.every(within)),
    events: data.events.filter(item => within(item.session)),
  }
}

export function chartIds(journal, data) {
  if (journal.prefs.favorites?.length) return journal.prefs.favorites
  const populated = new Set([...data.entries, ...data.changes].filter(e => e.value !== null).map(e => e.metric))
  return populated.size ? [...populated].slice(0, 4) : ['32', '02', '10']
}

// Manual changes use the difference between two recorded values. Never assign
// an AI confidence code to a manual pair. For routines use the nearest readings
// strictly before and after the event, leaving ambiguous same-day pairs out.
function addManualChanges(id, entries, routines, add) {
  const groups = new Map()
  for (const item of entries) {
    if (item.source !== 'Manual' || item.session.condition === 'unknown' ||
        id !== '33' && !HISTORY_INPUTS[id]?.includes(item.metric)) continue
    const key = item.metric + ':' + item.view + ':' + item.session.condition
    function record(unit, value) {
      const slot = key + ':' + unit
      if (!groups.has(slot)) groups.set(slot, { unit, rows: [] })
      groups.get(slot).rows.push({ item, value })
    }
    const percent = measuredPercent(item.metric, item.measure)
    if (percent !== null) record('pp', percent)
    if (METRIC_BY_ID[item.metric].kind === 'ordinal') record('levels', item.value)
  }
  for (const { unit, rows } of groups.values()) {
    const counts = new Map()
    for (const { item } of rows) counts.set(item.session.date, (counts.get(item.session.date) ?? 0) + 1)
    function compare(left, right, event) {
      if (!left || !right) return
      const before = left.item, after = right.item
      if (counts.get(before.session.date) !== 1 || counts.get(after.session.date) !== 1) return
      const entry = { ...after, before, after, unit, frames: [before.frames[0], after.frames[0]] }
      add(entry, 'change', Number((right.value - left.value).toFixed(1)), event)
    }
    if (id === '33') {
      for (const event of routines) {
        const date = event.session.date
        compare(rows.findLast(row => row.item.session.date < date), rows.find(row => row.item.session.date > date), event)
      }
    } else {
      for (let i = 1; i < rows.length; i++) compare(rows[i - 1], rows[i])
    }
  }
}

export const pairedLabel = entry => entry.unit
  ? METRIC_BY_ID[entry.metric].name + ' · ' + entry.unit
  : reading(entry, true)

// Build independent series. Do not give a pair the meaning of a single value,
// compare two models, or silently relabel a change in scalp visibility as coverage.
export function chartSeries(data, id) {
  const metric = METRIC_BY_ID[id]
  const series = new Map()
  function add(entry, kind, value, event) {
    const { view, source, report, frames } = entry
    const topic = METRIC_BY_ID[entry.metric]
    const paired = kind === 'change'
    const condition = frames.length && topic.source === 'photo' ? frames[0].condition : ''
    const mode = kind === 'percent' ? GRID_FEATURE[id] ? 'Grid sample' : 'Landmark ratio' :
      entry.unit ? 'Manual change (' + entry.unit + ')' : kind === 'change' ? 'AI comparison' : source
    const key = JSON.stringify([view, mode, report?.model, condition, topic.id, event?.session.id, event?.index])
    if (!series.has(key)) {
      const property = entry.unit ? topic.name : paired && topic.source === 'photo' && directionFor(topic.id)
      const label = [mode, report?.model, conditions[condition], property,
        event && ('Routine ' + event.session.date + ' · ' + (event.index + 1))].filter(Boolean).join(' · ')
      series.set(key, { id, key, kind, view, source: label, condition, unit: entry.unit, event, points: [] })
    }
    series.get(key).points.push({ entry, value })
  }
  for (const item of data.entries) {
    if (id !== item.metric) continue
    const measured = measuredPercent(id, item.measure)
    if (measured !== null) add(item, 'percent', measured)
    add(item, metric.kind, item.value === null ? null : item.value + (metric.kind === 'ordinal' ? 1 : 0))
  }
  const routines = data.events.filter(item => item.type === 'routine')
  if (metric.kind === 'change') addManualChanges(id, data.entries, routines, add)
  for (const item of data.changes) {
    const value = item.comparability === 'matched' && item.value !== null ? item.value - 2 : null
    if (id === '33') {
      for (const event of routines) {
        if (event.session.date > item.frames[0].date && event.session.date < item.frames[1].date) {
          add(item, 'change', value, event)
        }
      }
    } else if (item.metric === id || HISTORY_INPUTS[id]?.includes(item.metric)) add(item, 'change', value)
  }
  // Prefer repeated readings, then the most recent usable evidence. A routine
  // usually has just one pair, so insertion order would favor the oldest event.
  return [...series.values()].map(group => {
    const valid = group.points.filter(point => point.value !== null)
    return { ...group, usable: valid.length, latestDate: valid.at(-1)?.entry.session.date ?? '' }
  }).sort((a, b) => b.usable - a.usable || Number(a.kind === 'change') - Number(b.kind === 'change') ||
    b.latestDate.localeCompare(a.latestDate) || (b.event?.session.date ?? '').localeCompare(a.event?.session.date ?? '') ||
    Number(b.kind === 'percent') - Number(a.kind === 'percent'))
}

export function chartSummary(series, data) {
  const { id, view, kind, source, condition } = series
  const points = series.points.filter(p => p.value !== null)
  const last = points.at(-1)
  const previous = points.at(-2)
  const summary = {
    id, name: METRIC_BY_ID[id].name, view, kind, source, latest: '—', change: '—',
    points: ['ordinal', 'length', 'percent'].includes(kind) && condition !== 'unknown' &&
      new Set(points.map(p => p.entry.session.date)).size === points.length ? points.map(p => p.value) : [],
    coverage: kind === 'change' ? points.length + ' / ' + series.points.length :
      points.length + ' / ' + data.sessions.length,
  }
  if (!last) return summary
  const { entry, value } = last
  summary.date = entry.session.date
  summary.caption = kind === 'percent' ? GRID_FEATURE[id] ? entry.measure.points.length + ' of 25 points · ' + GRID_FEATURE[id]
    : 'Distance relative to the reference' : kind === 'change' ? pairedLabel(entry) : reading(entry)
  if (kind === 'category') {
    const count = points.filter(p => p.value === value).length
    summary.latest = reading(entry)
    summary.change = count + ' of ' + points.length + ' (' + number(Math.round(100 * count / points.length)) + '%)'
  } else if (kind === 'change') {
    summary.latest = signed(value) + (entry.unit === 'pp' ? ' pp' : '')
    summary.change = entry.unit ? value > 0 ? 'Higher' : value < 0 ? 'Lower' : 'Unchanged' : reading(entry, true)
    const property = entry.unit ? pairedLabel(entry) : METRIC_BY_ID[entry.metric].source === 'photo'
      ? directionFor(entry.metric) : METRIC_BY_ID[entry.metric].name
    summary.caption = entry.frames.map(f => f.date).join(' → ') + ' · ' + property
  } else {
    summary.latest = number(value) + (kind === 'length' ? ' cm' : kind === 'percent' ? '%' : '/5')
    const uniqueDates = previous && previous.entry.session.date !== summary.date &&
      points.at(-3)?.entry.session.date !== previous.entry.session.date
    if (uniqueDates && condition !== 'unknown') {
      const difference = value - previous.value
      summary.change = signed(difference) + (kind === 'length' ? ' cm' : kind === 'percent' ? ' pp' :
        Math.abs(difference) === 1 ? ' level' : ' levels')
      summary.previousDate = previous.entry.session.date
      if (kind === 'length') {
        const interval = latestLengthInterval(data.entries, data.events, view)
        const days = (Date.parse(summary.date) - Date.parse(summary.previousDate)) / 86400000
        summary.caption = interval?.cuts.length ? 'Haircut in this interval · Rate unavailable' :
          days >= 28 ? signed(Math.round(difference * 30.4375 / days * 100) / 100) + ' cm/month · Net length change' :
          'At least 28 days between measurements needed for a monthly rate'
      }
    }
  }
  return summary
}

export function trendSummaries(journal) {
  const data = insightsData(journal)
  return chartIds(journal, data).map(id => {
    const series = chartSeries(data, id)[0]
    return series ? chartSummary(series, data) : {
      id, name: METRIC_BY_ID[id].name, source: '', view: METRIC_BY_ID[id].views[0] ?? '',
      latest: '—', change: '—', points: [], coverage: '0 / ' + data.sessions.length,
    }
  })
}
