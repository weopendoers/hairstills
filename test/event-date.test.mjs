import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EVENT_NOTE_LIMIT, eventDate, eventFor, eventNote, fitsNote, hasOwnDate, nearestCheckIn, savedEvent } from '../src/event-date.mjs'
import { insightsData, latestLengthInterval, monthlyReview } from '../src/insights-data.mjs'
import { filterCheckIns } from '../src/overview.mjs'
import { readableFile } from '../src/portability.mjs'
import { angleNames, emptyJournal, removeSession } from '../src/shared.mjs'
import { lengthChanges } from '../src/ai-observations.mjs'
import { planAnalysis, prepareRequest } from '../src/ai.mjs'
import { checkInDetails, eventDetails, photoChoices, prepareChat } from '../src/chat-request.mjs'
import { mergeJournals } from '../src/journal-sync-merge.mjs'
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

  const between = (from, to) => filterCheckIns(journal.sessions, angleNames(journal), { from, to }).length
  assert.equal(between('2026-02-01', '2026-02-28'), 1)
  assert.equal(between('2026-01-11', '2026-01-31'), 0)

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

test('a note typed in the dated form keeps its exact text', () => {
  const session = { date: '2026-01-10' }
  for (const note of ['2026-02-01\u2060 · Trim', '2026-02-01\u2060']) for (const date of [session.date, '2026-03-04']) {
    const event = savedEvent({ type: 'cut', note, date }, session)
    assert.equal(eventNote(event), note)
    assert.equal(eventDate(event, session), date)
  }
})

test('an event edited in an older version still reads sensibly', () => {
  const read = note => {
    const journal = fixture()
    const [session] = journal.sessions
    session.events[0].note = note
    validate(journal)
    const [event] = insightsData(journal).events
    return [event.date, event.note]
  }
  const { note } = fixture().sessions[0].events[0]
  assert.deepEqual(read(note), ['2026-02-01', 'New shampoo'])
  assert.deepEqual(read(note.replace('New', 'Gentle')), ['2026-02-01', 'Gentle shampoo'])
  assert.deepEqual(read(note.replace('02-01', '02-08')), ['2026-02-08', 'New shampoo'])
  // Text cleared, with and without the trim older versions apply.
  assert.deepEqual(read('2026-02-01\u2060 · '), ['2026-02-01', ''])
  assert.deepEqual(read('2026-02-01\u2060 ·'), ['2026-02-01', ''])
  // Without a whole date it is an ordinary note on the check-in's day.
  assert.deepEqual(read('New shampoo'), ['2026-01-10', 'New shampoo'])
  assert.deepEqual(read('2026-02-31\u2060 · New'), ['2026-01-10', '2026-02-31\u2060 · New'])
})

test('a corrected check-in date recomputes whether the event date differs', () => {
  const [session] = fixture().sessions
  const moved = date => { const next = { ...session, date }; return eventFor(session.events[0], next) }
  assert.deepEqual(moved('2026-02-01'), { type: 'routine', note: 'New shampoo' })
  assert.deepEqual(moved('2026-01-05'), session.events[0])
})

test('deleting a check-in keeps events from other days once, on the nearest check-in and its draft', () => {
  const base = fixture()
  base.sessions.push(checkIn('2026-06-01', 14))
  base.sessions[0].events.push({ type: 'cut', note: 'Same day' })
  const remove = () => { const next = structuredClone(base); removeSession(next, base.sessions[0].id); validate(next); return next }
  const next = remove()
  assert.deepEqual(insightsData(next).events.map(event => [event.type, event.date, event.note, event.session.id]),
    [['routine', '2026-02-01', 'New shampoo', base.sessions[1].id]])

  // Both devices delete it, or one does while the other edits the target.
  assert.equal(insightsData(mergeJournals(base, remove(), remove()).journal).events.length, 1)
  const edited = structuredClone(base)
  edited.sessions[1].notes = 'Edited elsewhere'
  const merged = mergeJournals(base, remove(), edited).journal
  assert.equal(merged.sessions[0].notes, 'Edited elsewhere')
  assert.equal(insightsData(merged).events.length, 1)
  // Two different event edits need a choice instead of losing one.
  edited.sessions[1].events = [{ type: 'color', note: '' }]
  assert.equal(mergeJournals(base, remove(), edited).conflicts.length, 1)

  const drafting = structuredClone(base)
  drafting.draft = structuredClone(drafting.sessions[1])
  removeSession(drafting, base.sessions[0].id)
  assert.equal(drafting.draft.events.length, 1)

  const onDay = structuredClone(base)
  onDay.sessions[1].date = '2026-02-01'
  removeSession(onDay, base.sessions[0].id)
  assert.deepEqual(onDay.sessions[0].events, [{ type: 'routine', note: 'New shampoo' }])

  const last = fixture()
  last.sessions.length = 1
  removeSession(last, last.sessions[0].id)
  assert.equal(last.sessions.length, 0)
})

test('the stored form stays out of readable files, AI requests and coverage', async () => {
  const journal = fixture()
  for (const type of ['json', 'csv']) for (const text of [true, false]) {
    assert.ok(!(await readableFile(journal, type, text).text()).includes('\u2060'))
  }
  for (const query of ['\u2060', '2026-02-01\u2060']) {
    assert.equal(filterCheckIns(journal.sessions, angleNames(journal), { query: 'x' + query }).length, 0)
  }
  const plan = planAnalysis(journal, { sessionIds: journal.sessions.map(({ id }) => id), views: ['crown'], metrics: ['10'] })
  const image = 'data:image/jpeg;base64,/9j/2Q=='
  const [model, effort] = ['gpt-6.1-terra', 'medium']
  const request = prepareRequest(plan, new Map(plan.photos.map(({ ref }) => [ref, image])), model, effort)
  const photos = photoChoices(journal).map((photo, i) => ({ ...photo, ref: 'P' + (i + 1) }))
  const chat = prepareChat({ question: 'What changed?', earlier: [], photos, checkIns: checkInDetails(journal, photos) }, new Map(photos.map(({ ref }) => [ref, image])), { model, effort })
  // An analysis never sends events. Chat sends them only as its own readable field.
  assert.doesNotMatch(JSON.stringify([request, chat]), /\u2060|shampoo|2026-02-01/)
  assert.deepEqual(eventDetails(journal, []), [])
  const events = eventDetails(journal, photos)
  assert.ok(events.some(({ date, type, note }) => date === '2026-02-01' && type === 'routine' && note === 'New shampoo'))
  assert.doesNotMatch(JSON.stringify(events), /\u2060/)
  const dates = photos.map(({ date }) => date).sort()
  assert.ok(events.every(({ date }) => date >= dates[0] && date <= dates.at(-1)))
  const latest = photos.filter(({ date }) => date === dates.at(-1))
  assert.ok(!eventDetails(journal, latest).some(({ date }) => date === '2026-02-01'))
  const withEvents = prepareChat({ question: 'What changed?', photos, events }, new Map(photos.map(({ ref }) => [ref, image])), { model, effort })
  assert.deepEqual(JSON.parse(JSON.parse(withEvents.body).input[0].content[0].text).events, events)
  // A haircut counts on its own date, not on the date of its check-in.
  const [first, last] = [dates[0], dates.at(-1)].map(date => journal.sessions.find(session => session.date === date))
  for (const [index, session] of [first, last].entries()) session.observations = [{ metric: '32', view: '', value: 10 + index }]
  const cuts = date => {
    first.events = [savedEvent({ type: 'cut', note: '', date }, first)]
    return lengthChanges(journal, [first, last])[0].cuts
  }
  assert.deepEqual(cuts('2026-02-01'), ['2026-02-01'])
  assert.deepEqual(cuts('2025-12-01'), [])
})

test('Chat details include lengths noted for an area in Trends', () => {
  const journal = fixture()
  const [first] = journal.sessions
  first.observations = [{ metric: '32', view: '', value: 30 }, { metric: '32', view: 'back', value: 28 }]
  const photos = photoChoices(journal).filter(({ sessionId }) => sessionId === first.id).map((photo, i) => ({ ...photo, ref: 'P' + (i + 1) }))
  const [row] = checkInDetails(journal, photos)
  assert.equal(row.lengthCm, 30)
  assert.deepEqual(row.lengthsCm, [{ area: 'back', cm: 28 }])
})
