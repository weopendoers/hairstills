import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EVENT_NOTE_LIMIT, eventDate, eventNote, fitsNote, hasOwnDate, nearestCheckIn, savedEvent } from '../src/event-date.mjs'
import { insightsData, latestLengthInterval, monthlyReview } from '../src/insights-data.mjs'
import { filterCheckIns } from '../src/overview.mjs'
import { readableFile } from '../src/portability.mjs'
import { angleNames, emptyJournal } from '../src/shared.mjs'
import { chartSeries, windowData } from '../src/trends.mjs'
import { validate } from '../src/vault.mjs'

const uuid = () => crypto.randomUUID()
const checkIn = (date, length) => ({
  id: uuid(), date, created: Date.parse(date + 'T12:00:00Z'), notes: '', condition: 'dry',
  photos: { crown: { id: uuid(), blob: new Blob(['fictional'], { type: 'image/jpeg' }) } },
  observations: [{ metric: '32', view: '', value: length }, { metric: '10', view: 'crown', value: length > 11 ? 2 : 1 }],
})
function fixture() {
  const journal = emptyJournal()
  journal.sessions = [checkIn('2026-01-10', 10), checkIn('2026-03-20', 12)]
  journal.sessions[0].events = [savedEvent({ type: 'routine', note: 'New shampoo', date: '2026-02-01' }, journal.sessions[0])]
  return journal
}

test('events without their own date, and notes that merely start with one, read and save unchanged', () => {
  const session = { date: '2026-01-10' }
  for (const note of ['', 'Trim', '2026-02-01', '2026-02-01 · Trim', '\u2060', '2026-02-31\u2060 · Trim', '2026-02-01\u2060Trim']) {
    const event = { type: 'cut', note }
    assert.equal(hasOwnDate(event), false)
    assert.equal(eventDate(event, session), session.date)
    assert.equal(eventNote(event), note)
    assert.deepEqual(savedEvent({ ...event, date: session.date }, session), event)
  }
})

test('a dated event keeps the released format, its date and its whole note', () => {
  const session = { date: '2026-01-10' }
  for (const note of ['', 'New shampoo', 'Two\nlines · here', 'x'.repeat(EVENT_NOTE_LIMIT)]) {
    const event = savedEvent({ type: 'routine', note, date: '2026-02-01' }, session)
    assert.deepEqual(Object.keys(event), ['type', 'note'])
    assert.ok(event.note.length <= 200)
    assert.equal(eventDate(event, session), '2026-02-01')
    assert.equal(eventNote(event), note)
  }
  assert.equal(fitsNote('x'.repeat(200), session.date, session), true)
  assert.equal(fitsNote('x'.repeat(200), '2026-02-01', session), false)
  validate(fixture())
})

test('the nearest check-in carries an event', () => {
  const sessions = [{ date: '2026-01-10' }, { date: '2026-03-20' }]
  assert.equal(nearestCheckIn(sessions, '2026-02-01'), sessions[0])
  assert.equal(nearestCheckIn(sessions, '2026-03-01'), sessions[1])
  assert.equal(nearestCheckIn(sessions, '2020-01-01'), sessions[0])
  assert.equal(nearestCheckIn([], '2026-01-01'), undefined)
})

test('charts, months, cut intervals, search and exports use the real date', async () => {
  const journal = fixture()
  const data = insightsData(journal)
  assert.equal(data.events[0].date, '2026-02-01')
  assert.equal(monthlyReview(data, '2026-01').events.length, 0)
  assert.equal(monthlyReview(data, '2026-02').events.length, 1)
  assert.equal(windowData(data, '2026-01-01', '2026-01-31').events.length, 0)
  const [series] = chartSeries(data, '33')
  assert.equal(series.about.around, 'Around Feb 1, 2026')
  assert.deepEqual(series.points.map(point => point.value), [1])

  assert.equal(filterCheckIns(journal.sessions, angleNames(journal), { query: 'Feb 1' }).length, 1)
  assert.equal(filterCheckIns(journal.sessions, angleNames(journal), { query: 'Feb 2' }).length, 0)

  const { records } = JSON.parse(await readableFile(journal, 'json', true).text())
  const row = records.find(item => item.type === 'event')
  assert.equal(row.date, '2026-02-01')
  assert.equal(row.text, 'New shampoo')
  assert.equal(row.condition, undefined)
  const plain = await readableFile(journal, 'json', false).text()
  assert.doesNotMatch(plain, /shampoo/)
  assert.match(plain, /2026-02-01/)

  // A cut after the last check-in belongs to neither interval nor pace.
  journal.sessions[1].events = [savedEvent({ type: 'cut', note: '', date: '2026-04-01' }, journal.sessions[1])]
  const cuts = () => { const next = insightsData(journal); return latestLengthInterval(next.entries, next.events, '').cuts.length }
  assert.equal(cuts(), 0)
  journal.sessions[1].events = [savedEvent({ type: 'cut', note: '', date: '2026-03-01' }, journal.sessions[1])]
  assert.equal(cuts(), 1)
})
