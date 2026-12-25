import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyJournal } from '../src/shared.mjs'
import { validate } from '../src/vault.mjs'
import { readableFile } from '../src/portability.mjs'
import { insightsData } from '../src/insights-data.mjs'
import { METRICS, measuredPercent, validMeasure } from '../src/metrics.mjs'
import { chartSeries, chartSummary, trendSummaries, windowData } from '../src/trends.mjs'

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
      assert.equal(s.change, '1 of 3 (33%)')
      assert.deepEqual(s.points, [])
    } else if (metric.kind === 'change') {
      assert.equal(s.latest, metric.id === '33' ? '+2' : '+1')
      assert.equal(s.change, 'Higher')
      assert.equal(s.coverage, metric.id === '33' ? '1 / 1' : '2 / 2')
      assert.equal(s.points.length, 0)
    } else if (metric.kind === 'length') {
      assert.equal(s.latest, '14 cm')
      assert.equal(s.change, '+1 cm')
      assert.deepEqual(s.points, [12, 13, 14])
      assert.match(s.caption, /0.34 cm\/month/)
    } else {
      assert.equal(s.latest, '3/5')
      assert.equal(s.change, '+1 level')
      assert.deepEqual(s.points, [1, 2, 3])
      assert.equal(s.coverage, '3 / 3')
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
  assert.equal(chartSummary(groups[0], data).latest, '3/5')
  const sample = chartSummary(groups[1], data)
  assert.equal(sample.latest, '12%')
  assert.equal(sample.change, '+12 pp')
  assert.deepEqual(sample.points, [0, 12])
  assert.equal(sample.coverage, '2 / 3')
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
  assert.equal(chartSummary(group, data).change, '—')
  assert.deepEqual(chartSummary(group, data).points, [])
  a.condition = b.condition = c.condition = 'dry'
  b.date = c.date
  assert.equal(chartSeries(insightsData(journal), '29').length, 0)
  assert.equal(trendSummaries(journal).find(row => row.id === '32').change, '—')
  assert.equal(trendSummaries(journal).find(row => row.id === '02').change, '—')
})

test('a cut suppresses inferred monthly rate and both ends of a pair must be present', () => {
  const journal = fixture()
  journal.sessions[2].events = [{ type: 'cut', note: 'Trim' }]
  assert.match(trendSummaries(journal).find(item => item.id === '32').caption, /Rate unavailable/)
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
  const byModel = model => groups.find(item => item.source.includes(model))
  assert.equal(chartSummary(byModel('Sample A'), data).latest, '-2')
  assert.equal(chartSummary(byModel('Sample A'), data).coverage, '1 / 2')
  assert.equal(chartSummary(byModel('Sample B'), data).latest, '0')
  assert.match(byModel('Sample A').source, /visible scalp/)
  assert.equal(chartSeries(windowData(data, b.date, c.date), '29').find(item => item.source.includes('Sample A')).usable, 0)
  assert.ok(groups.some(item => item.source.startsWith('Manual')))
})

test('ratio differences and routine comparisons skip category-only rows while preserving angle and dates', () => {
  const journal = fixture()
  const [first, , last] = journal.sessions
  first.observations.find(o => o.metric === '07').measure = { span: 5, reference: 10 }
  last.observations.find(o => o.metric === '07').measure = { span: 7, reference: 10 }
  const data = insightsData(journal)
  const base = chartSeries(data, '07').find(group => group.kind === 'percent')
  assert.equal(chartSummary(base, data).change, '+20 pp')
  for (const id of ['30', '33']) {
    const series = chartSeries(data, id).find(group => group.unit === 'pp' && group.view === 'front')
    assert.equal(chartSummary(series, data).latest, '+20 pp')
    assert.deepEqual(series.points[0].entry.frames.map(frame => frame.sessionId), [first.id, last.id])
  }
})
