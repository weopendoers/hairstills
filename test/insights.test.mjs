import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planAnalysis } from '../src/ai.mjs'
import { isTopic } from '../src/topics.mjs'
import { topicCoverage } from '../src/ai-observations.mjs'
import { validate } from '../src/vault.mjs'
import { comparisonPlan, evidenceJournal, sessionLabels } from '../src/compare.mjs'
import { emptyJournal, removeHistoryPhoto } from '../src/shared.mjs'
import { sample } from '../src/sample.mjs'
import { insightsData, latestLengthInterval, manualDifference, monthlyReview, reading, startOfRange } from '../src/insights-data.mjs'
import { windowData } from '../src/trends.mjs'

const photo = id => ({ id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) })
const session = (id, date, condition = 'dry', observations = []) => ({
  id, date, condition, created: Date.parse(date + 'T12:00:00Z'), notes: '',
  photos: { top: photo(id + '-top'), crown: photo(id + '-crown') }, observations,
})
const entry = (metric, view, value) => ({ metric, view, value })
const finding = (metric, view, value, photoIds, comparability = 'matched', uncertainty = 'low', issues = []) =>
  ({ metric, view, value, photoIds, comparability, uncertainty, issues })
const report = (id, created, sessionIds, findings, text = 'Fictional review') =>
  ({ id, created, sessionIds, findings, text, photoIds: [...new Set(findings.flatMap(item => item.photoIds))] })

test('calendar ranges clamp month ends and require both dates of a comparison', () => {
  assert.equal(startOfRange('2026-05-31', 3), '2026-02-28')
  assert.equal(startOfRange('2024-05-31', 3), '2024-02-29')
  const journal = emptyJournal()
  const early = session('first', '2026-02-27')
  const late = session('second', '2026-05-31')
  journal.sessions = [late, early]
  journal.reports = [report('first-review', 1, [early.id, late.id],
    [finding('29', 'crown', 2, [early.photos.crown.id, late.photos.crown.id])])]
  const data = insightsData(journal)
  const windowFor = months => windowData(data, startOfRange(late.date, months), late.date)
  assert.equal(windowFor(3).changes.length, 0)
  assert.deepEqual(windowFor(6).sessions.map(item => item.id), [early.id, late.id])
  assert.equal(windowFor(6).changes.length, 1)
})

test('latest repeat of the same evidence replaces its trend point and does not merge with manual observations', () => {
  const journal = emptyJournal()
  const early = session('early', '2026-01-01', 'dry', [entry('02', 'top', 0), entry('02', 'part', 1)])
  const late = session('late', '2026-02-01', 'damp')
  const source = [early.photos.top.id, late.photos.top.id]
  journal.sessions = [late, early]
  journal.reports = [
    report('first-report', 1, [early.id, late.id], [finding('02', 'top', 4, source)]),
    report('second-report', 2, [early.id, late.id], [
      finding('02', 'top', null, source, 'unusable', 'high', ['condition']),
      finding('02', 'top', 1, [early.photos.top.id], 'single'),
    ]),
  ]

  const data = insightsData(journal)
  assert.deepEqual(data.entries.map(item => [item.source, reading(item)]),
    [['Manual', 'Scalp hidden'], ['AI estimate', 'Small glimpses']])
  assert.equal(data.changes.length, 1)
  assert.equal(data.changes[0].report.id, 'second-report')
  assert.equal(reading(data.changes[0], true), 'Could not assess')
})

test('matching moisture clarification resolves only the exact saved pair and enables coverage', () => {
  const journal = emptyJournal()
  const first = session('first', '2026-01-01')
  const second = session('second', '2026-02-01', 'unknown')
  const ids = [first.photos.crown.id, second.photos.crown.id]
  const saved = finding('10', 'crown', 4, ids)
  journal.sessions = [first, second]
  journal.reports = [report('review', 1, [first.id, second.id], [saved])]
  const plan = planAnalysis(journal, { sessionIds: [first.id, second.id], views: ['crown'], metrics: ['10'] })
  const coverage = metric => topicCoverage(journal, plan).find(item => item.id === metric).status

  let data = insightsData(journal)
  assert.equal(reading(data.changes[0], true), 'Could not assess')
  assert.equal(coverage('10'), 'gap')
  first.condition = 'unknown'
  assert.equal(reading(insightsData(journal).changes[0], true), 'Could not assess')

  first.condition = 'dry'
  saved.clarifiedCondition = 'wet'
  assert.equal(reading(insightsData(journal).changes[0], true), 'Could not assess')
  saved.clarifiedCondition = 'dry'
  data = insightsData(journal)
  assert.equal(reading(data.changes[0], true), 'More visible crown coverage')
  assert.equal(coverage('10'), 'available')
  assert.deepEqual(data.changes[0].frames.map(frame => frame.condition), ['dry', 'dry'])
  assert.equal(data.changes[0].clarifiedCondition, 'dry')
  assert.equal(data.photos.get(ids[1]).condition, 'unknown')
  assert.equal(second.condition, 'unknown')
  assert.deepEqual(data.changes[0].photoIds, ids)

  // Clarification also applies when both conditions were unrecorded and the user confirmed both.
  first.condition = 'unknown'
  assert.equal(reading(insightsData(journal).changes[0], true), 'More visible crown coverage')
  saved.value = 3
  saved.comparability = 'limited'
  saved.uncertainty = 'moderate'
  saved.issues = ['framing']
  assert.equal(reading(insightsData(journal).changes[0], true), 'Possibly more visible crown coverage')
  saved.value = null
  saved.comparability = 'unusable'
  saved.uncertainty = 'high'
  assert.equal(insightsData(journal).changes[0].clarifiedCondition, undefined)
})

test('a different angle, an unknown condition or a same-day comparison cannot imply a manual change', () => {
  const first = session('first', '2026-01-01', 'dry', [entry('03', 'top', 1), entry('03', 'crown', 2)])
  const second = session('second', '2026-02-01', 'dry', [entry('03', 'top', 3)])
  const sameDay = session('third', first.date, 'dry', [entry('03', 'top', 4)])
  const unknown = session('fourth', '2026-02-03', 'unknown', [entry('03', 'top', 3)])
  const journal = { ...emptyJournal(), sessions: [first, second, sameDay, unknown] }
  const { entries } = insightsData(journal)
  assert.equal(reading(manualDifference('03', 'top', first, second, entries).second), 'Mostly covered')
  assert.equal(manualDifference('03', 'crown', first, second, entries), null)
  assert.equal(manualDifference('03', 'top', first, sameDay, entries), null)
  assert.equal(manualDifference('03', 'top', first, unknown, entries), null)
})

test('length uses a single area and distinct dates and reports a cut within the interval', () => {
  const first = session('first', '2026-01-01', 'dry', [entry('32', '', 14.4), entry('32', 'back', 8)])
  const second = session('second', '2026-02-01', 'dry', [entry('32', '', 12.1)])
  second.events = [{ type: 'cut', note: 'Trim' }]
  const journal = { ...emptyJournal(), sessions: [first, second] }
  let { entries, events } = insightsData(journal)
  const change = latestLengthInterval(entries, events, '')
  assert.equal(change.difference, -2.3)
  assert.equal(change.cuts.length, 1)
  assert.equal(change.monthly, null)
  second.events = []
  assert.equal(latestLengthInterval(entries, [], '').monthly, -2.26)
  assert.equal(latestLengthInterval(entries, events, 'back'), null)

  journal.sessions.push(session('third', second.date, 'dry', [entry('32', '', 12.8)]))
  ;({ entries, events } = insightsData(journal))
  assert.equal(latestLengthInterval(entries, events, ''), null)
})

test('earlier photo versions open with original evidence metadata and do not appear as current', () => {
  const journal = emptyJournal()
  const first = session('first', '2026-01-08')
  first.history = [{ view: 'top', photo: photo('older-top'), date: '2026-01-01', condition: 'wet' }]
  const last = session('last', '2026-03-08')
  journal.sessions = [first, last]
  const ids = ['older-top', last.photos.top.id]
  journal.reports = [
    report('archived-review', 1, [first.id, last.id], [finding('29', 'top', 2, ids)]),
    { id: 'legacy', created: 2, sessionIds: [first.id], photoIds: [first.photos.crown.id], text: 'Legacy report' },
  ]
  const data = insightsData(journal)
  assert.equal(data.changes.length, 0)
  assert.equal(data.reports.find(item => item.id === 'legacy').text, 'Legacy report')
  assert.equal(data.photos.get('older-top').date, '2026-01-01')
  assert.equal(data.photos.get('older-top').condition, 'wet')

  const evidence = evidenceJournal(journal, { sessionIds: [first.id, last.id], photoIds: ids })
  const plan = comparisonPlan(evidence.sessions, ['top'])
  assert.deepEqual(plan.angles[0].frames.map(item => item.photo.id), ids)
  assert.equal(plan.angles[0].frames[0].session.condition, 'wet')
  assert.equal(removeHistoryPhoto(journal, first.id, 'older-top'), true)
  assert.deepEqual(journal.reports.map(item => item.id), ['legacy'])
})

test('sample replay resets exact dates, evidence, favorites, gaps, and the measurement interval', async t => {
  const sources = []
  const paint = {drawImage: (image,x,y) => sources.push([image.src.split('/').pop(),x,y])}
  const previousDocument = globalThis.document
  const previousImage = globalThis.Image
  t.after(() => {
    globalThis.document = previousDocument
    globalThis.Image = previousImage
  })
  globalThis.Image = class {
    async decode(){ this.naturalWidth = 1200; this.naturalHeight = 900 }
  }
  globalThis.document = { createElement: () => ({
    getContext: () => paint,
    toBlob: (resolve, type) => resolve(new Blob(['fictional'], { type })),
  }) }

  const first = await sample()
  validate(first)
  assert.equal(sources.length,13)
  assert.ok(sources.every(([path])=>['guide-long.jpg','sample-history.jpg'].includes(path)))
  assert.ok(sources.some(([path,x,y])=>path==='sample-history.jpg'&&x===802&&y===602))
  assert.deepEqual(first.sessions.map(item => item.date), [
    '2025-07-08', '2025-08-08', '2025-09-08', '2025-10-08', '2025-11-08', '2025-12-08',
    '2026-01-08', '2026-04-09', '2026-07-08'])
  assert.equal(first.sessions.at(-2).photos.crown, undefined)
  // The sample teaches only the topics people see.
  assert.ok(first.prefs.favorites.every(isTopic))
  assert.ok(first.sessions.every(({ observations }) => observations.every(({ metric }) => isTopic(metric))))
  assert.equal(insightsData(first).history.length, 1)
  assert.equal(insightsData(first).changes.filter(item => item.value === null).length, 1)
  const getLength = journal => {
    const { entries, events } = insightsData(journal)
    return latestLengthInterval(entries, events, '')
  }
  assert.equal(getLength(first).difference, 1.3)
  assert.equal(getLength(first).cuts.length, 1)
  first.sessions.at(-1).observations.find(item => item.metric === '32').value = 54
  assert.equal(getLength(first).difference, 2.2)

  const reset = await sample()
  validate(reset)
  assert.equal(getLength(reset).difference, 1.3)
  assert.deepEqual(reset.reports.map(item => item.photoIds), first.reports.map(item => item.photoIds))
})

test('monthly review counts only current photos and includes only full pairs from local dates', () => {
  const prior = session('prior', '2025-12-31')
  const first = session('first', '2026-01-01', 'dry', [entry('32', '', 0)])
  const second = session('second', first.date, 'unknown')
  second.created += 1000
  delete second.photos.crown
  second.history = [{ photo: photo('archived'), view: 'top', date: first.date, condition: 'dry' }]
  second.events = [{ type: 'cut', note: 'Short trim' }]
  const last = session('last', '2026-01-31', 'wet')
  const after = session('after', '2026-02-01')
  const journal = { ...emptyJournal(), sessions: [second, first, last, after, prior] }
  journal.reports = [
    report('saved', 1, [prior.id, first.id, second.id, last.id, after.id], [
      finding('02', 'top', 2, [prior.photos.top.id, first.photos.top.id]),
      finding('02', 'top', 3, [first.photos.top.id, last.photos.top.id]),
      finding('02', 'top', 4, [last.photos.top.id, after.photos.top.id]),
      finding('02', 'top', 1, ['archived'], 'single'),
    ]),
  ]
  const data = insightsData(journal)
  const month = monthlyReview(data, '2026-01')
  assert.deepEqual(month.sessions.map(row => row.id), ['first', 'second', 'last'])
  assert.equal(month.days, 2)
  assert.equal(month.photoCount, 5)
  assert.deepEqual([...month.angles], [['top', 3], ['crown', 2]])
  assert.deepEqual(month.events.map(item => item.session.id), ['second'])
  assert.deepEqual(month.entries.map(item => reading(item)), ['0 cm'])
  assert.deepEqual(month.changes.map(item => reading(item, true)), ['Could not assess'])
  assert.equal(monthlyReview(data, '2026-03').sessions.length, 0)
})

test('month sources keep the same check-in numbers as Compare when creation times tie', () => {
  const journal = emptyJournal()
  journal.sessions = [session('a', '2026-04-05'), session('b', '2026-04-05')]
  const labels = sessionLabels(journal)
  const { sessions } = monthlyReview(insightsData(journal), '2026-04')
  assert.deepEqual(sessions.map(item => labels.get(item.id)),
    ['Apr 5, 2026 · Check-in 1', 'Apr 5, 2026 · Check-in 2'])
})
