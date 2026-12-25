// A haircut or a new shampoo often falls on a day without a photo. The saved
// format ties each event to a check-in, and released versions refuse a journal
// with any extra event field. An event with its own date therefore keeps it at
// the start of the note, behind a character nobody types. Older versions show
// "2026-02-01 · New shampoo". Only this module reads or writes that form. Any
// other note is ordinary and stays as it is. An older version trims the space
// after the separator when someone clears the text, so that ending counts too.
const MARK = '\u2060'
const GAP = ' · '
const DATED = new RegExp('^(\\d{4}-\\d{2}-\\d{2})' + MARK + '(?: ·|' + GAP + '([\\s\\S]*))?$')
const NOTE_LIMIT = 200
export const EVENT_FIRST_DAY = '1900-01-01'
export const EVENT_NOTE_LIMIT = NOTE_LIMIT - '2026-02-01'.length - MARK.length - GAP.length

const calendarDate = text => {
  const time = Date.parse(text + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text
}

function parts(note) {
  const match = note.match(DATED)
  return match && calendarDate(match[1]) ? { date: match[1], note: match[2] ?? '' } : { note }
}

export const hasOwnDate = event => parts(event.note).date !== undefined
export const eventNote = event => parts(event.note).note
export const eventDate = (event, checkIn = event.session) => event.date ?? parts(event.note).date ?? checkIn.date

// An event on the check-in's own day needs no date, so it is stored as before.
// A note that someone typed in the dated form keeps its text by adding a date.
export function savedEvent({ type, note, date }, checkIn) {
  return { type, note: date === checkIn.date && !parts(note).date ? note : date + MARK + (note && GAP + note) }
}

// Store an event again after its check-in changed, so a date shows only while it differs.
export const eventFor = (event, checkIn, previous = checkIn) =>
  savedEvent({ type: event.type, note: eventNote(event), date: eventDate(event, previous) }, checkIn)

export const fitsNote = (note, date, checkIn) => savedEvent({ type: '', note, date }, checkIn).note.length <= NOTE_LIMIT

export function nearestCheckIn(sessions, date) {
  const distance = session => Math.abs(Date.parse(session.date) - Date.parse(date))
  return sessions.reduce((best, session) => !best || distance(session) < distance(best) ||
    distance(session) === distance(best) && session.date === best.date ? session : best, undefined)
}
