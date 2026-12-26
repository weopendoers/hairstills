import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyJournal, VIEWS } from '../src/shared.mjs'
import { validate } from '../src/vault.mjs'
import { readableFile } from '../src/portability.mjs'
import { insightsData } from '../src/insights-data.mjs'
import { topicName } from '../src/topics.mjs'
import { METRICS, measuredPercent, validMeasure } from '../src/metrics.mjs'
import {
  DEFAULT_TOPICS, changeLabel, chartIds, chartSeries, chartSummary, periodAt, readingCount, readingLabel, trendSummaries, windowData,
} from '../src/trends.mjs'

function session(date, views = ['top']) {
  const photos = Object.fromEntries(views.map(view => [view, { id: crypto.randomUUID(),
    blob: new Blob(['fictional'], { type: 'image/jpeg' }) }]))
  return { id: crypto.randomUUID(), date, created: Date.parse(date), condition: 'dry', notes: '', photos, observations: [] }
}

function fixture() {
  const journal = emptyJournal()
  journal.sessions = ['2026-01-08', '2026-04-09', '2026-07-08'].map((date, i) => {
    const item = session(date, ['top', 'part', 'crown', 'front', 'back', 'left-temple', 'left-side', 'ends', 'scalp'])
    if (i === 1) item.events = [{ type: 'routine', note: 'Cut back on products' }]
    for (const metric of METRICS) {
      if (metric.kind === 'change') continue
      const view = metric.source === 'photo' ? metric.views[0] : ''
      const value = metric.id === '32' ? 12 + i : i
      item.observations.push({ metric: metric.id, view, value })
    }
    return item
  })
  journal.prefs.favorites = METRICS.map(m => m.id)
  validate(journal)
  return journal
}

test('all 33 metrics yield auditable quantitative summaries without an AI account', () => {
  const journal = fixture()
  const summaries = trendSummaries(journal)
  assert.equal(summaries.length, 33)
  for (const metric of METRICS) {
    const s = summaries.find(row => row.id === metric.id)
    assert.equal(s.date, '2026-07-08')
    if (metric.kind === 'category') {
      assert.equal(s.latest, metric.labels[2])
      assert.equal(s.change, '1 of 3 readings')
      assert.deepEqual(s.points, [])
    } else if (metric.kind === 'change') {
      // Both ratings, never a bare direction.
      const { labels } = METRICS.find(({ id }) => topicName(id) === s.meaning)
      assert.equal(s.latest, labels[metric.id === '33' ? 0 : 1] + ' → ' + labels[2])
      assert.equal(s.points.length, 0)
    } else if (metric.kind === 'length') {
      assert.equal(s.latest, '14 cm')
      assert.equal(s.change, '+2 cm')
      assert.deepEqual(s.points, [12, 13, 14])
    } else {
      assert.equal(s.latest, metric.labels[2])
      assert.equal(s.previous, metric.labels[0])
      assert.equal(s.change, '2 steps up')
      assert.deepEqual(s.points, [1, 2, 3])
    }
  }
})

test('point sample, landmarks and units remain distinct from legacy ratings and readable downloads carry both', async () => {
  const journal = fixture()
  const add = (i, id, measure) => { journal.sessions[i].observations.find(item => item.metric === id).measure = measure }
  add(0, '02', { points: [] })
  add(2, '02', { points: [0, 1, 24] })
  add(2, '07', { span: 75, reference: 50 })
  validate(journal)
  const data = insightsData(journal)
  const groups = chartSeries(data, '02')
  assert.equal(groups.length, 2)
  assert.equal(chartSummary(groups[0]).latest, 'Some scalp visible')
  const sample = chartSummary(groups[1])
  assert.equal(sample.latest, '12%')
  assert.equal(sample.change, '12 points up')
  assert.equal(sample.meaning, 'Visible scalp at 3 of 25 dots')
  assert.deepEqual(sample.points, [0, 12])
  const json = JSON.parse(await readableFile(journal, 'json').text())
  assert.equal(json.records.find(item => item.reference === 50).percent, 150)
  assert.equal(json.records.find(item => item.points?.length === 0).percent, 0)
  const csv = await readableFile(journal, 'csv').text()
  assert.match(csv, /"0\|1\|24"/)
  assert.match(csv, /25|5x5/)
  add(2, '02', { points: [0, 0] })
  assert.throws(() => validate(journal))
  for (const bad of [null, [], { points: [25] }, { points: [1.5] }, { points: [-1] }, { points: [], text: 'other' }]) {
    assert.equal(validMeasure('02', bad), false)
  }
  assert.equal(validMeasure('04', { span: 2, reference: 1 }), false)
  assert.equal(validMeasure('04', { span: 1, reference: 0 }), false)
  assert.equal(validMeasure('32', { points: [1] }), false)
  assert.equal(measuredPercent('04', { span: 1, reference: 9 }), 11.1)
})

test('angle and condition split, unknown conditions and ambiguous dates suppress directional estimates', () => {
  const journal = fixture()
  const [a, b, c] = journal.sessions
  c.observations.push({ metric: '02', view: 'crown', value: 4 })
  b.condition = 'wet'
  c.condition = 'unknown'
  let data = insightsData(journal)
  assert.equal(chartSeries(data, '02').length, 4)
  assert.equal(chartSeries(data, '33').length, 0)
  a.condition = 'unknown'
  data = insightsData(journal)
  const group = chartSeries(data, '02').find(item => item.view === 'top' && item.condition === 'unknown')
  assert.equal(chartSummary(group).change, '—')
  assert.deepEqual(chartSummary(group).points, [])
  a.condition = b.condition = c.condition = 'dry'
  b.date = c.date
  assert.equal(chartSeries(insightsData(journal), '29').length, 0)
  assert.equal(trendSummaries(journal).find(row => row.id === '32').change, '—')
  assert.equal(trendSummaries(journal).find(row => row.id === '02').change, '—')
})

test('both ends of a pair must be present', () => {
  const journal = fixture()
  const data = insightsData(journal)
  assert.equal(chartSeries(windowData(data, '2026-01-09', '2026-07-08'), '33').length, 0)
  assert.equal(chartSeries(windowData(data, '2026-01-08', '2026-07-07'), '33').length, 0)
  assert.ok(chartSeries(windowData(data, '2026-01-08', '2026-07-08'), '33').length)
})

test('matched AI changes use signed confidence codes. Limited and unanswered pairs are gaps, never manual data', () => {
  const journal = fixture()
  const [a, b, c] = journal.sessions
  const makeReport = (before, after, comparability, value, model) => {
    const photoIds = [before.photos.top.id, after.photos.top.id]
    return { id: crypto.randomUUID(), created: after.created, sessionIds: [before.id, after.id], model, text: 'Fictional', photoIds,
      findings: [{ metric: '02', view: 'top', photoIds, value, comparability, uncertainty: 'low', issues: [] }] }
  }
  journal.reports = [makeReport(a, b, 'matched', 0, 'Sample A'), makeReport(b, c, 'limited', 4, 'Sample A'),
    makeReport(a, c, 'matched', 2, 'Sample B')]
  const data = insightsData(journal)
  const groups = chartSeries(data, '29')
  const byModel = model => groups.find(item => item.about.model === model)
  assert.equal(chartSummary(byModel('Sample A')).latest, 'Less visible scalp')
  assert.equal(chartSummary(byModel('Sample A')).meaning, '')
  assert.deepEqual(byModel('Sample A').points.map(point => point.value), [-2, null])
  assert.equal(chartSummary(byModel('Sample B')).latest, 'No clear difference')
  assert.equal(chartSeries(windowData(data, b.date, c.date), '29').find(item => item.about.model === 'Sample A').usable, 0)
  assert.ok(groups.some(item => item.about.method === 'My ratings'))
})

test('ratio differences and routine comparisons skip category-only rows while preserving angle and dates', () => {
  const journal = fixture()
  const [first, , last] = journal.sessions
  first.observations.find(o => o.metric === '07').measure = { span: 5, reference: 10 }
  last.observations.find(o => o.metric === '07').measure = { span: 7, reference: 10 }
  const data = insightsData(journal)
  const base = chartSeries(data, '07').find(group => group.kind === 'percent')
  assert.equal(chartSummary(base).change, '20 points up')
  for (const id of ['30', '33']) {
    const series = chartSeries(data, id).find(group => group.unit === 'pp' && group.view === 'front')
    assert.equal(chartSummary(series).latest, '50% → 70%')
    assert.deepEqual(series.points[0].entry.frames.map(frame => frame.sessionId), [first.id, last.id])
  }
})

test('a repeat replaces only the same model’s reading on the same evidence', () => {
  const journal = emptyJournal()
  const [first, last] = journal.sessions = [session('2026-01-10'), session('2026-02-10')]
  const photoIds = [first.photos.top.id, last.photos.top.id]
  const review = (model, created, value) => ({
    id: crypto.randomUUID(), model, created, sessionIds: [first.id, last.id], photoIds, text: 'Fictional',
    findings: ['single', 'matched'].map((comparability, index) => ({
      metric: '02', view: 'top', value, comparability, uncertainty: 'low', issues: [],
      photoIds: photoIds.slice(0, index + 1),
    })),
  })
  journal.reports = [review('A', 1, 1), review('B', 2, 4), review('A', 3, 0)]
  validate(journal)
  const data = insightsData(journal)
  for (const items of [data.entries, data.changes]) {
    assert.deepEqual(items.map(entry => [entry.report.model, entry.value]), [['A', 0], ['B', 4]])
  }
  const series = chartSeries(data, '02')
  assert.equal(series.length, 4)
  for (const group of series) assert.equal(group.points.length, 1)
})

test('equally populated routine charts open on the most recent usable interval, including Overview', () => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['33']
  journal.sessions = [1, 2, 3, 4, 5].map(month => {
    const checkIn = session('2026-0' + month + '-08')
    if (month % 2) checkIn.observations = [{ metric: '02', view: 'top', value: month - 1 }]
    else checkIn.events = [{ type: 'routine', note: '' }]
    return checkIn
  })
  assert.equal(trendSummaries(journal)[0].date, '2026-05-08')
  const range = windowData(insightsData(journal), '2026-01-01', '2026-04-30')
  assert.equal(chartSeries(range, '33')[0].event.session.date, '2026-02-08')
})

test('series and reading labels stay plain, distinct and free of internal terms for all topics', () => {
  const journal = fixture()
  const [first, second, last] = journal.sessions
  for (const row of [first, last]) row.observations.find(item => item.metric === '02').measure = { points: [1] }
  second.events.push({ type: 'routine', note: 'New brush' })
  const data = insightsData(journal)
  for (const { id } of METRICS) {
    const series = chartSeries(data, id)
    for (const view of new Set(series.map(item => item.view))) {
      const names = series.filter(item => item.view === view).map(item => item.source)
      assert.equal(new Set(names).size, names.length, names.join(' | '))
    }
    for (const group of series) {
      const summary = chartSummary(group)
      const text = [group.source, summary.latest, readingLabel(summary, VIEWS), changeLabel(summary)].join(' | ')
      assert.doesNotMatch(text, /\(pp\)|\bpp\b|levels|\d{4}-\d{2}-\d{2}|Manual change|undefined|null/, text)
    }
  }
  const routine = trendSummaries(journal).find(item => item.id === '33')
  assert.match(readingLabel(routine, VIEWS), /Jan 8, 2026 → Jul 8, 2026 · routine change on Apr 9, 2026$/)
  const length = trendSummaries(journal).find(item => item.id === '32')
  assert.equal(readingLabel(length, VIEWS), 'Jul 8, 2026')
  assert.equal(changeLabel(length), '+2 cm since Jan 8, 2026')
  assert.equal(chartSeries(data, '32')[0].source, 'My measurements')
})

test('periods sit next to each other without gaps and return to the same dates', () => {
  for (const months of [1, 3, 6, 12]) {
    for (const max of ['2026-07-08', '2026-03-31', '2024-02-29', '2026-12-31']) {
      let previous = periodAt({ months, max }, 0)
      assert.equal(previous.end, max)
      for (let step = 1; step < 30; step++) {
        const period = periodAt({ months, max }, step)
        assert.equal(Date.parse(previous.start) - Date.parse(period.end), 86400000)
        assert.ok(period.start < period.end)
        previous = period
      }
    }
  }
  assert.deepEqual(periodAt({ months: 12, max: '2026-07-08' }, 1), { start: '2024-07-07', end: '2025-07-07' })
  const custom = { months: -1, max: '2026-07-08', from: '2026-06-01', to: '2026-06-30' }
  assert.deepEqual(periodAt(custom, 1), { start: '2026-05-02', end: '2026-05-31' })
  assert.deepEqual(periodAt(custom, -1), { start: '2026-07-01', end: '2026-07-08' })
})

test('five default topics are followed until readings or saved choices say otherwise', () => {
  const journal = emptyJournal()
  const ids = () => chartIds(journal, insightsData(journal))
  assert.deepEqual(ids(), [...DEFAULT_TOPICS])
  assert.ok(DEFAULT_TOPICS.length >= 3 && DEFAULT_TOPICS.length <= 5)
  const row = session('2026-03-01', ['front', 'crown'])
  row.observations = [{ metric: '06', view: 'front', value: 2 }, { metric: '10', view: 'crown', value: 2 }]
  journal.sessions = [row]
  assert.deepEqual(ids(), ['10', '06', '32', '02', '04', '08'])
  journal.prefs.favorites = ['21']
  assert.deepEqual(ids(), ['21'])

  const full = fixture()
  delete full.prefs.favorites
  const data = insightsData(full)
  assert.deepEqual(chartIds(full, data), [...DEFAULT_TOPICS])
  for (const { id } of METRICS) assert.ok(readingCount(data, id), id)
})
