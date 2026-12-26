import { EVENT_FIRST_DAY, EVENT_NOTE_LIMIT, eventDate, eventNote, fitsNote, hasOwnDate, savedEvent } from "./event-date.mjs"
import { today } from "./shared.mjs"
import { field, selectOptions } from "./capture-fields.mjs"
import { button, element } from "./ui.mjs"

const EVENT_TYPES = [["cut", "Haircut"], ["color", "Color change"], ["routine", "Routine or product change"], ["other", "Other event"]]

// Haircuts and other events recorded with the check-in.
export function createEventEditor(state, page) {
  const { draft } = state
  const editor = element("details", "", "capture-optional")
  const eventList = element("div", "", "capture-event-list")
  const addEvent = selectOptions([["", "Choose an event"], ...EVENT_TYPES])
  addEvent.addEventListener("change", () => {
    if (state.saving || !EVENT_TYPES.some(([type]) => type === addEvent.value)) return
    const index = draft.events?.length ?? 0
    draft.events = [...(draft.events ?? []), { type: addEvent.value, note: "" }]
    addEvent.value = ""
    page.updateDraft()
    renderEvents(index)
  })
  editor.append(element("summary", "Changes and events (optional)"), eventList, field("Add event", addEvent))
  let eventFields = []
  function renderEvents(focusIndex) {
    eventList.replaceChildren()
    eventFields = []
    const entries = draft.events ?? []
    entries.forEach((entry, index) => {
      const row = element("div", "", "capture-event")
      const type = selectOptions(EVENT_TYPES)
      type.value = entry.type
      const note = element("input")
      note.type = "text"
      note.value = eventNote(entry)
      note.maxLength = 200
      const day = element("input")
      day.type = "date"
      day.value = eventDate(entry, draft)
      // The year 2026 passes through 0002 and 0020 while it is typed.
      day.min = [EVENT_FIRST_DAY, day.value, draft.date].sort()[0]
      day.max = draft.date > today() ? draft.date : today()
      day.required = true
      const update = delayed => {
        note.setCustomValidity(!day.value || fitsNote(note.value, day.value, draft) ? "" :
          "Shorten the note to " + EVENT_NOTE_LIMIT + " characters to use this event date.")
        // A message now would interrupt someone typing a date. Saving checks again.
        if (!day.validity.valid || !note.validity.valid) return
        const next = savedEvent({ type: type.value, note: note.value, date: day.value }, draft)
        draft.events = draft.events.map((item, at) => at === index ? next : item)
        page.updateDraft({ delayed })
      }
      type.addEventListener("change", () => update())
      day.addEventListener("change", () => update())
      note.addEventListener("input", () => { update(true); note.reportValidity() })
      day.addEventListener("blur", () => { if (!note.validity.valid) note.reportValidity() })
      eventFields.push({ day, note })
      const removeEvent = button("Remove event", () => {
        draft.events = draft.events.filter((_item, at) => at !== index)
        if (!draft.events.length) delete draft.events
        page.updateDraft()
        renderEvents()
        addEvent.focus()
      }, "quiet")
      row.append(field("Event type", type), field("Event date", day), field("Event note (optional)", note), removeEvent)
      eventList.append(row)
      if (focusIndex === index) day.focus()
    })
  }
  if (draft.events?.length) editor.open = true
  renderEvents()

  return {
    editor,
    // Events without their own date follow the check-in.
    followDate() {
      eventFields.forEach(({ day }, index) => {
        if (draft.date > day.max) day.max = draft.date
        if (draft.date < day.min) day.min = draft.date
        if (!hasOwnDate(draft.events[index])) day.value = draft.date
      })
    },
    invalidField: () => eventFields.flatMap(({ day, note }) => [day, note]).find(input => !input.validity.valid)
  }
}
