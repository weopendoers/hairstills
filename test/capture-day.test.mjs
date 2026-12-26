import assert from "node:assert/strict"
import test from "node:test"
import { commitToDay } from "../src/capture-journal.mjs"
import { dayCheckIn, detailConflicts, joinCheckIns } from "../src/capture-day.mjs"
import { eventDate, savedEvent } from "../src/event-date.mjs"
import { emptyJournal, uid } from "../src/shared.mjs"
import { validate } from "../src/vault.mjs"

const photo = () => ({ id: uid(), blob: new Blob(["fictional"], { type: "image/jpeg" }) })
const checkIn = (views, details = {}) => ({
  id: uid(), date: "2026-04-12", created: 1, condition: "unknown", notes: "",
  photos: Object.fromEntries(views.map(view => [view, photo()])), ...details
})
const length = value => ({ metric: "32", view: "", value })
function journalWith(...sessions) {
  const journal = emptyJournal()
  journal.sessions.push(...sessions)
  return journal
}

test("a forgotten angle finds its day only when no saved photo is in the way", () => {
  const morning = checkIn(["front"])
  const journal = journalWith(morning)
  assert.equal(dayCheckIn(journal, checkIn(["crown"]), undefined, "crown").session, morning)
  assert.deepEqual(dayCheckIn(journal, checkIn(["front", "crown"]), undefined, "front"), { taken: ["front"] })
  assert.deepEqual(dayCheckIn(journal, checkIn([]), undefined, "front"), { taken: ["front"] })
  assert.equal(dayCheckIn(journal, checkIn(["crown"], { date: "2026-04-13" }), undefined, "crown"), undefined)
  assert.equal(dayCheckIn(journal, checkIn(["crown"], { notes: "x" }), undefined, "crown").session, morning)
  const linked = checkIn(["crown"])
  linked.photos.crown.remote = {}
  assert.equal(dayCheckIn(journal, linked, undefined, "crown").session, undefined)
  morning.notes = "y".repeat(2000)
  assert.equal(dayCheckIn(journal, checkIn(["crown"], { notes: "x" }), undefined, "crown").session, undefined)
})

test("two saved check-ins for one day stay apart until one changes date", () => {
  const morning = checkIn(["front"])
  const evening = checkIn(["crown"], { created: 2 })
  const journal = journalWith(morning, evening)
  assert.equal(dayCheckIn(journal, evening, evening, "crown"), undefined)
  const moved = checkIn(["back"], { date: "2026-04-10" })
  journal.sessions.push(moved)
  assert.equal(dayCheckIn(journal, { ...moved, date: "2026-04-12" }, moved, "back").session, evening)
})

test("joining keeps every note, event, reading and photo", () => {
  const saved = checkIn(["front"], {
    notes: "Morning", condition: "dry", events: [{ type: "cut", note: "" }],
    observations: [length(12), { metric: "07", view: "front", value: 1 }]
  })
  const added = checkIn(["crown"], {
    notes: "Forgot this", events: [{ type: "color", note: "" }], observations: [{ metric: "21", view: "", value: 2 }]
  })
  assert.deepEqual(detailConflicts(saved, added), [])
  const joined = joinCheckIns(saved, added, "")
  assert.equal(joined.id, saved.id)
  assert.equal(joined.notes, "Morning\nForgot this")
  assert.equal(joined.condition, "dry")
  assert.deepEqual(joined.events.map(event => event.type), ["cut", "color"])
  assert.deepEqual(joined.observations.map(item => item.metric).sort(), ["07", "21", "32"])
  assert.equal(joined.photos.front, saved.photos.front)
  assert.equal(joined.photos.crown.blob, added.photos.crown.blob)
  assert.notEqual(joined.photos.crown.id, added.photos.crown.id)
})

test("a different length or condition needs a choice before saving", () => {
  const saved = checkIn(["front"], { condition: "dry", observations: [length(12)] })
  const added = checkIn(["crown"], { condition: "wet", observations: [length(13)] })
  assert.deepEqual(detailConflicts(saved, added), [
    { saved: "dry hair", added: "wet hair" }, { saved: "hair length 12 cm", added: "hair length 13 cm" }
  ])
  const save = keep => {
    const journal = journalWith(structuredClone(saved))
    journal.draft = added
    commitToDay(journal, added, undefined, undefined, structuredClone(saved), keep)
    validate(journal)
    return journal
  }
  assert.throws(() => save(""), /Choose which details to keep/)
  const [first] = save("saved").sessions
  assert.deepEqual([first.condition, first.observations], ["dry", [length(12)]])
  const journal = save("added")
  assert.deepEqual([journal.sessions[0].condition, journal.sessions[0].observations], ["wet", [length(13)]])
  assert.equal(journal.sessions.length, 1)
  assert.equal(journal.draft, null)
})

test("a day changed elsewhere is never overwritten", () => {
  const seen = checkIn(["front"])
  const added = checkIn(["crown"])
  for (const change of [
    { ...seen, photos: { ...seen.photos, crown: photo() } }, { ...seen, notes: "Added in another tab" }
  ]) {
    const journal = journalWith(change)
    assert.throws(() => commitToDay(journal, added, undefined, undefined, seen, ""), /changed/)
    assert.deepEqual(journal.sessions, [change])
  }
  assert.throws(() => commitToDay(journalWith(), added, undefined, undefined, seen, ""), /changed/)
})

test("moving a saved check-in to another day carries its photos, history and baseline", () => {
  const day = checkIn(["front"])
  const history = [{ view: "crown", photo: photo(), date: "2026-04-10", condition: "dry" }]
  const original = checkIn(["crown"], { date: "2026-04-10", history })
  const journal = journalWith(original, day)
  journal.prefs.baseline = original.id
  journal.reports = [
    { id: uid(), sessionIds: [original.id], photoIds: [original.photos.crown.id], created: 9, text: "Fictional." },
    { id: uid(), sessionIds: [day.id], photoIds: [day.photos.front.id], created: 9, text: "Fictional." }
  ]
  commitToDay(journal, { ...original, date: day.date }, original, undefined, day, "")
  validate(journal)
  assert.equal(journal.sessions.length, 1)
  assert.deepEqual(Object.keys(journal.sessions[0].photos), ["front", "crown"])
  const [entry] = journal.sessions[0].history
  assert.deepEqual({ ...entry, photo: entry.photo.blob }, { ...history[0], photo: history[0].photo.blob })
  assert.equal(journal.prefs.baseline, day.id)
  assert.deepEqual(journal.reports.map(report => report.sessionIds), [[day.id]])
})

test("moving a check-in to another day keeps each of its events once", () => {
  const day = checkIn(["front"])
  const near = checkIn(["front"], { date: "2026-02-01" })
  const original = checkIn(["crown"], { date: "2026-04-10" })
  original.events = [savedEvent({ type: "color", note: "Fictional", date: "2026-02-02" }, original)]
  const journal = journalWith(near, original, day)
  commitToDay(journal, { ...original, date: day.date }, original, undefined, day, "")
  validate(journal)
  assert.deepEqual(journal.sessions.flatMap(session => (session.events ?? []).map(event => [session.id, eventDate(event, session)])),
    [[day.id, "2026-02-02"]])
})
