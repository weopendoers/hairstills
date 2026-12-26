import { METRICS, METRIC_BY_ID, comparedFeature, measuredPercent, GRID_FEATURE, DISTANCE_FEATURE } from './metrics.mjs'
import { insightsData, reading, startOfRange } from './insights-data.mjs'
import { resultName, topicName } from './topics.mjs'

export const HISTORY_INPUTS = {
  '29': ['01', '02', '03', '04', '05', '06', '10'],
  '30': ['07', '08', '09'],
  '31': ['16'],
}
export const conditions = { dry: 'Dry hair', wet: 'Wet hair', damp: 'Damp hair', unknown: 'Dry or wet not noted' }
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })
export const dateText = date => dateFormat.format(Date.parse(date))
export const number = n => n.toLocaleString('en', { maximumSignificantDigits: 6 })
const signed = n => (n > 0 ? '+' : '') + number(n)
export function windowData(data, start, end) {
  const within = ({ date }) => date >= start && date <= end
  return {
    sessions: data.sessions.filter(within),
    entries: data.entries.filter(item => within(item.session)),
    changes: data.changes.filter(item => item.frames.every(within)),
    events: data.events.filter(within),
  }
}

const daysAfter = (date, amount) => {
  const result = new Date(Date.parse(date) + amount * 86400000).toISOString().slice(0, 10)
  return result < '0001-01-01' ? '0001-01-01' : result
}

// Adjacent periods never overlap. Counting whole steps from one fixed period
// lets a later step return to exactly the same dates, even at month ends.
// `anchor` ends that fixed period. Negative steps move forward from it.
export function periodAt({ months, max, anchor = max, from, to }, steps) {
  if (months < 0) {
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
    const end = daysAfter(to, -steps * days)
    return { start: daysAfter(from, -steps * days), end: end > max ? max : end }
  }
  let end = anchor
  let start = startOfRange(end, months)
  for (let i = 0; i > steps && end < max; i--) {
    start = daysAfter(end, 1)
    end = startOfRange(start, -months)
    if (end > max) end = max
  }
  for (let i = 0; i < steps; i++) {
    end = daysAfter(start, -1)
    start = startOfRange(end, months)
  }
  return { start, end }
}

// Length is a plain measurement. The other four cover the places where people
// usually notice change and have ordered levels, so a chart shows a direction.
export const DEFAULT_TOPICS = Object.freeze(['32', '02', '04', '10', '08'])
const AUTOMATIC_CARDS = 5

export const hasChart = (data, id) => chartSeries(data, id).some(series => series.usable)

// Counts everything saved for a topic, including AI comparisons without a chart.
export function readingCount(data, id) {
  if (METRIC_BY_ID[id].kind === 'change') return chartSeries(data, id).reduce((sum, { points }) => sum + points.length, 0)
  return [...data.entries, ...data.changes].filter(item => item.metric === id).length
}

export function chartIds(journal, data) {
  if (journal.prefs.favorites?.length) return journal.prefs.favorites
  const started = DEFAULT_TOPICS.filter(id => hasChart(data, id))
  // Personal readings come before topics that only an AI review filled in.
  const personal = new Set(data.entries.filter(entry => !entry.report).map(entry => entry.metric))
  const others = METRICS.filter(({ id, kind }) => kind !== 'change' && !DEFAULT_TOPICS.includes(id) && hasChart(data, id))
    .map(({ id }) => id).sort((a, b) => Number(personal.has(b)) - Number(personal.has(a)))
  return [...started, ...others.slice(0, AUTOMATIC_CARDS - started.length),
    ...DEFAULT_TOPICS.filter(id => !started.includes(id))]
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
        const { date } = event
        compare(rows.findLast(row => row.item.session.date < date), rows.find(row => row.item.session.date > date), event)
      }
    } else {
      for (let i = 1; i < rows.length; i++) compare(rows[i - 1], rows[i])
    }
  }
}

const steps = (n, noun) => number(Math.abs(n)) + ' ' + noun + (Math.abs(n) === 1 ? '' : 's')
const moved = (n, noun) => n ? steps(n, noun) + (n > 0 ? ' up' : ' down') : 'No change'
const capital = text => text[0].toUpperCase() + text.slice(1)

// Name both ends. For scalp visibility a step up is less hair, so a bare
// direction would mislead under a title such as "Change in coverage".
function betweenRatings({ unit, metric, before, after }, value) {
  if (!value) return 'No change'
  const text = unit === 'pp' ? item => number(measuredPercent(metric, item.measure)) + '%' : item => reading(item)
  return text(before) + ' → ' + text(after)
}

// Name a comparison by what changed. A bare "More" would not say more of what.
export function pairedLabel(entry, value) {
  if (entry.unit) return topicName(entry.metric) + ' · ' + betweenRatings(entry, value)
  return reading(entry, true)
}

const featureName = entry => !entry.unit && METRIC_BY_ID[entry.metric].source === 'photo'
  ? capital(comparedFeature(entry.metric)) : topicName(entry.metric)

// Describe a series only by what sets it apart from the others in its menu.
// A single series needs no more than its method.
function nameSeries(all) {
  for (const group of all) {
    const siblings = all.filter(item => item.view === group.view)
    const differs = ['topic', 'method', 'model', 'condition', 'around']
      .filter(key => new Set(siblings.map(item => item.about[key])).size > 1)
    const label = differs.map(key => group.about[key]).filter(Boolean).join(' · ') || group.about.method
    const repeated = siblings.slice(0, siblings.indexOf(group)).filter(item => item.label === label).length
    group.label = label
    group.source = repeated ? label + ' (' + (repeated + 1) + ')' : label
  }
  return all
}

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
      const about = {
        topic: paired ? featureName(entry) : '',
        method: kind === 'percent' || entry.unit === 'pp' ? GRID_FEATURE[topic.id] ? 'Dot count' : 'Size ratio' :
          entry.unit ? 'My ratings' : paired ? 'AI comparison' : report ? 'AI estimate' :
          kind === 'length' ? 'My measurements' : 'My ratings',
        model: report?.model ?? '',
        condition: conditions[condition] ?? '',
        around: event ? 'Around ' + dateText(event.date) : '',
      }
      series.set(key, { id, key, kind, view, about, condition, unit: entry.unit, event, points: [] })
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
        if (event.date > item.frames[0].date && event.date < item.frames[1].date) {
          add(item, 'change', value, event)
        }
      }
    } else if (item.metric === id || HISTORY_INPUTS[id]?.includes(item.metric)) add(item, 'change', value)
  }
  // Prefer repeated readings, then the most recent usable evidence. A routine
  // usually has just one pair, so insertion order would favor the oldest event.
  return nameSeries([...series.values()].map(group => {
    const valid = group.points.filter(point => point.value !== null)
    return { ...group, usable: valid.length, latestDate: valid.at(-1)?.entry.session.date ?? '' }
  }).sort((a, b) => b.usable - a.usable || Number(a.kind === 'change') - Number(b.kind === 'change') ||
    b.latestDate.localeCompare(a.latestDate) || (b.event?.date ?? '').localeCompare(a.event?.date ?? '') ||
    Number(a.kind === 'percent') - Number(b.kind === 'percent')))
}

// A chart holds one scale. One that only an AI review filled in goes by its topic.
const seriesName = ({ id, points }) =>
  points.length && points.every(({ entry }) => entry.report) ? resultName(id) : topicName(id)

export function chartSummary(series) {
  const { id, view, kind, source, condition, event } = series
  const points = series.points.filter(p => p.value !== null)
  const last = points.at(-1)
  const count = date => points.filter(p => p.entry.session.date === date).length
  const summary = {
    id, name: seriesName(series), view, kind, source, latest: '—', meaning: '', change: '—',
    points: ['ordinal', 'length', 'percent'].includes(kind) && condition !== 'unknown' &&
      new Set(points.map(p => p.entry.session.date)).size === points.length ? points.map(p => p.value) : [],
  }
  if (!last) return summary
  const { entry, value } = last
  summary.date = entry.session.date
  if (kind === 'category') {
    const matching = points.filter(p => p.value === value).length
    summary.latest = reading(entry)
    summary.change = matching + ' of ' + points.length + ' readings'
    return summary
  }
  if (kind === 'change') {
    summary.latest = entry.unit ? betweenRatings(entry, value) : reading(entry, true)
    // The words for a compared pair already say what changed.
    summary.meaning = entry.unit || entry.value === 2 ? featureName(entry) : ''
    summary.dates = entry.frames.map(frame => frame.date)
    summary.around = event?.date
    return summary
  }
  summary.latest = kind === 'length' ? number(value) + ' cm' : kind === 'percent' ? number(value) + '%' : reading(entry)
  summary.meaning = kind === 'ordinal' ? 'Level ' + value + ' of 5' : kind === 'length' ? '' : GRID_FEATURE[id]
    ? capital(GRID_FEATURE[id]) + ' at ' + entry.measure.points.length + ' of 25 dots'
    : DISTANCE_FEATURE[id][0] + ' as a share of ' + DISTANCE_FEATURE[id][1].toLowerCase()
  const first = points[0]
  const since = first.entry.session.date
  if (since === summary.date || condition === 'unknown' || count(since) > 1 || count(summary.date) > 1) return summary
  const difference = Number((value - first.value).toPrecision(12))
  summary.since = since
  summary.change = !difference ? 'No change' : kind === 'length' ? signed(difference) + ' cm' :
    moved(difference, kind === 'percent' ? 'point' : 'step')
  if (kind === 'ordinal' && difference) summary.previous = reading(first.entry)
  return summary
}

// The two lines below are shared by Trends and Overview. They never include
// internal units, series keys or ISO dates.
export function readingLabel(summary, viewNames) {
  const place = summary.view && (viewNames[summary.view] ?? 'Custom angle')
  const when = summary.dates ? summary.dates.map(dateText).join(' → ') : summary.date && dateText(summary.date)
  return [summary.meaning, place, when, summary.around && 'routine change on ' + dateText(summary.around)]
    .filter(Boolean).join(' · ')
}

export function changeLabel(summary) {
  if (summary.kind === 'category') return summary.change
  if (!summary.since) return ''
  return summary.previous ? 'Was “' + summary.previous + '” on ' + dateText(summary.since)
    : summary.change + ' since ' + dateText(summary.since)
}

export function trendSummaries(journal) {
  const data = insightsData(journal)
  return chartIds(journal, data).map(id => {
    const series = chartSeries(data, id)[0]
    return series ? chartSummary(series) : {
      id, name: topicName(id), source: '', view: METRIC_BY_ID[id].views[0] ?? '',
      latest: '—', meaning: '', change: '—', points: [],
    }
  })
}
