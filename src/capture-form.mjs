import { TOPICS, isTopic, topicName } from "./topics.mjs"
import { METRICS, METRIC_BY_ID, ratingViews, validObservationValue } from "./metrics.mjs"
import { VIEWS, newestFirst, today } from "./shared.mjs"
import { dayCheckIn, detailConflicts, joinCheckIns } from "./capture-day.mjs"
import { createEventEditor } from "./capture-events.mjs"
import { field, selectOptions } from "./capture-fields.mjs"
import { obsoleteReports, photoObservations } from "./capture-journal.mjs"
import { button, element } from "./ui.mjs"

const LENGTH_METRIC = "32"
// Ask about a likely typo without refusing a true measurement.
const UNLIKELY_LENGTH = 200

// Date, details and the save row, with the warnings shown before saving.
export function createCaptureForm(state, page) {
  const { ctx, draft, original } = state
  const returnToAI = ctx.options?.returnToAI
  let day
  let dayConflicts = []

  const form = element("form", "", "capture-layout")
  form.noValidate = true
  const date = element("input")
  date.type = "date"
  date.required = true
  date.min = "0001-01-01"
  date.max = "9999-12-31"
  date.value = draft.date
  const dateHint = element("small", "Today. Change it for older photos.", "hint")
  dateHint.id = "capture-date-hint"
  date.setAttribute("aria-describedby", dateHint.id)
  const dateRow = element("div", "", "capture-date")
  const addToDayInput = element("input")
  addToDayInput.type = "checkbox"
  addToDayInput.checked = true
  const addToDayText = element("span")
  const addToDayField = element("label", "", "capture-add-to-day")
  addToDayField.append(addToDayInput, addToDayText)
  dateRow.append(field("Date", date), dateHint, addToDayField)

  const detailsPanel = element("details", "", "capture-details")
  const detailsSummary = element("summary")
  const detailsLabel = element("span")
  detailsSummary.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/></svg>'
  detailsSummary.append(detailsLabel)
  const detailsBody = element("div", "", "stack")
  detailsPanel.append(detailsSummary, detailsBody)
  const events = createEventEditor(state, page)
  const condition = selectOptions([
    ["unknown", "Not recorded"], ["dry", "Dry"], ["damp", "Damp"], ["wet", "Wet"]
  ])
  condition.value = draft.condition
  const notes = element("textarea")
  notes.rows = 3
  notes.maxLength = 2000
  notes.value = draft.notes
  const length = element("input")
  length.type = "number"
  length.min = "0"
  length.step = "any"
  length.inputMode = "decimal"
  // Lengths compare only within one area, so start with the one used last.
  const lengthOf = view => draft.observations?.find(item => item.metric === LENGTH_METRIC && item.view === view)?.value
  const areas = ["", ...METRIC_BY_ID[LENGTH_METRIC].views]
  const lastArea = newestFirst(ctx.get()).flatMap(session => session.observations ?? [])
    .find(item => item.metric === LENGTH_METRIC && areas.includes(item.view))?.view ?? ""
  const area = selectOptions(areas.map(view => [view, view ? VIEWS[view] : "Overall"]))
  area.value = [lastArea, ...areas].find(view => lengthOf(view) !== undefined) ?? lastArea
  let measured = area.value
  length.value = String(lengthOf(measured) ?? "")
  const keepLength = () => setObservation(LENGTH_METRIC, length.value === "" ? null : Number(length.value), measured)
  length.addEventListener("input", () => {
    if (length.validity.valid) keepLength()
    else refresh()
  })
  // Choosing an area files this reading there, unless that area already has one.
  area.addEventListener("change", () => {
    const other = lengthOf(area.value)
    if (other === undefined && length.validity.valid) {
      setObservation(LENGTH_METRIC, null, measured)
      measured = area.value
      keepLength()
    } else {
      measured = area.value
      length.value = String(other ?? "")
      refresh()
    }
  })
  const lengthHint = element("small", "Measure the same section the same way each time. Trends compares lengths of the same area.")
  lengthHint.id = "capture-length-hint"
  length.setAttribute("aria-describedby", lengthHint.id)
  const lengthField = field("Hair length in cm (optional)", length)
  const areaField = field("Measured at", area)
  lengthField.append(lengthHint)
  const notesField = field("Notes (optional)", notes)
  notesField.classList.add("capture-notes")
  detailsBody.append(
    field("Was your hair dry or wet?", condition),
    lengthField,
    areaField,
    notesField
  )
  const optional = element("details", "", "capture-optional")
  const optionalFields = element("div", "", "capture-optional-fields")
  function setObservation(metric, value, view = "") {
    const observations = (draft.observations ?? []).filter(item => item.metric !== metric || item.view !== view)
    if (validObservationValue(METRIC_BY_ID[metric], value)) observations.push({ metric, view, value })
    if (observations.length) draft.observations = observations
    else delete draft.observations
    page.updateDraft({ delayed: true })
  }

  // The topics everyone sees, and any other personal rating this journal already holds.
  const journal = ctx.get()
  const used = new Set([draft, ...journal.sessions].flatMap(session => (session.observations ?? []).map(item => item.metric)))
  for (const id of journal.prefs.favorites ?? []) used.add(id)
  const selfReports = METRICS.filter(({ id, source }) => source === "self" && (isTopic(id) || used.has(id)))
  for (const metric of selfReports) {
    const select = selectOptions([["", "Not recorded"], ...metric.labels.map((label, index) => [String(index), label])])
    select.value = String(draft.observations?.find(item => item.metric === metric.id && item.view === "")?.value ?? "")
    select.addEventListener("change", () => setObservation(metric.id, select.value === "" ? null : Number(select.value)))
    optionalFields.append(field(topicName(metric.id), select))
  }
  optional.append(element("summary", "How your hair and scalp feel (optional)"), optionalFields)

  // A Front photo, for example, supports no rating. That is fine, so say what works.
  const enough = element("p", "Length and notes work with any photo. To rate something like your crown in Trends later, add a photo of that area.", "hint")
  detailsBody.append(enough, optional, events.editor)
  if (draft.observations?.some(item => item.view === "" && item.metric !== LENGTH_METRIC &&
    METRIC_BY_ID[item.metric]?.source === "self")) optional.open = true

  const footer = element("div", "", "capture-footer")
  const firstShotHint = element("p", "One photo is enough.", "hint capture-first-hint")
  const impact = element("p", "", "hint capture-impact")
  const save = element("button", returnToAI ? "Save and return to AI" :
    original ? "Save changes" : "Save check-in", "primary")
  save.type = "submit"
  const saveReview = button("Save & review with AI", () => page.save(true))
  saveReview.title = "Save and choose photos for an AI review. Nothing is sent yet."
  const discard = element("details", "", "capture-discard")
  const discardConfirmation = element("div", "", "capture-discard-confirmation")
  discardConfirmation.append(
    element("p", original ? "Your saved check-in will stay as it is." : "Photos and notes in this draft will be deleted."),
    // Keep comes first because it can land where Discard was just tapped.
    button(original ? "Keep editing" : "Keep draft", () => {
      discard.open = false
      discardSummary.focus()
    }),
    button(original ? "Yes, discard changes" : "Yes, discard draft", () => page.discard(), "danger")
  )
  const discardSummary = element("summary", original ? "Discard changes" : "Discard draft")
  discard.append(discardSummary, discardConfirmation)
  discard.addEventListener("toggle", () => {
    // Wait out a double tap, or its second tap lands on whatever moved there.
    if (discard.open) setTimeout(() => {
      if (discard.open && discard.isConnected) discardConfirmation.scrollIntoView?.({ block: "center" })
    }, 400)
  })
  detailsBody.append(saveReview)
  const keepDetails = selectOptions([])
  const keepField = field("This date already has different details. Which should stay?", keepDetails)
  const saveLabel = save.textContent

  function refreshDay() {
    const found = date.validity.valid ? dayCheckIn(ctx.get(), draft, original, state.selected) : undefined
    const names = views => {
      const text = views.slice(0, 2).map(state.name).join(", ")
      return views.length > 2 ? text + " + " + (views.length - 2) : text
    }
    addToDayField.hidden = !found?.session
    if (found?.session) addToDayText.textContent = "Add to " +
      (found.ordinal ? "Check-in " + found.ordinal : "this day’s check-in") + " (" + names(Object.keys(found.session.photos)) + ")"
    addToDayInput.checked = state.addToDay
    day = state.addToDay ? found?.session : undefined
    const conflicts = day ? detailConflicts(day, draft) : []
    if (JSON.stringify(conflicts) !== JSON.stringify(dayConflicts)) {
      dayConflicts = conflicts
      const list = side => conflicts.map(item => item[side]).join(", ")
      const options = selectOptions([["", "Choose"], ["saved", "Saved earlier: " + list("saved")], ["added", "Entered now: " + list("added")]])
      keepDetails.replaceChildren(...options.children)
      keepDetails.value = ""
    }
    keepField.hidden = !conflicts.length
    dateHint.hidden = Boolean(found?.session) || (!found && (Boolean(original) || date.value !== today()))
    dateHint.textContent = !found ? "Today. Change it for older photos." : found.taken.length ?
      names(found.taken) + (found.taken.length > 1 ? " are" : " is") + " saved for this day. " + (Object.keys(draft.photos).length ?
        "This saves separately." : "Another one saves separately.") :
      "This saves separately from the day’s other check-in."
    save.textContent = !day || returnToAI ? saveLabel : "Add to " + (draft.date === today() ? "today’s" :
      new Date(draft.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })) + " check-in"
  }

  function refresh() {
    const count = Object.keys(draft.photos).length
    refreshDay()
    const affected = new Set([
      ...original ? obsoleteReports(ctx.get(), original, draft) : [],
      ...day ? obsoleteReports(ctx.get(), day, joinCheckIns(day, draft, keepDetails.value)) : [],
      // Joining another day's check-in retires this one, with every review of it.
      ...day && original ? ctx.get().reports.filter(report => report.sessionIds.includes(original.id)) : []
    ]).size
    const source = original ?? state.journal.draft
    const observations = photoObservations(source).filter(({ view }) =>
      source.photos[view]?.id !== draft.photos[view]?.id).length
    const hasDetails = draft.notes || draft.condition !== "unknown" || draft.events?.length ||
      draft.observations?.some(item => item.view === "")
    // Details alone stay in the draft. Say so where the save action belongs.
    enough.hidden = !count || TOPICS.some(({ id }) => METRIC_BY_ID[id].source === "photo" &&
      ratingViews(METRIC_BY_ID[id]).some(view => draft.photos[view]))
    const needsPhoto = !count && Boolean(hasDetails || detailsPanel.open || original)
    const warnings = []
    if (needsPhoto) warnings.push("Add a photo to save this check-in. Until then, your details stay in this draft." +
      (draft.events?.length ? " To note an event without a photo, open Trends and choose Haircuts and other events." : ""))
    const removed = state.removedViews().length
    if (removed) warnings.push("Saving will delete " + removed + (removed === 1 ? " saved photo." : " saved photos."))
    if (!date.validity.valid) warnings.push("Enter a valid date before leaving.")
    else if (date.value > today()) warnings.push("This date is in the future.")
    if (!length.validity.valid) warnings.push("Enter a length of 0 cm or more, or clear the field before leaving.")
    else if (Number(length.value) > UNLIKELY_LENGTH) {
      warnings.push("Check the hair length. " + Number(length.value).toLocaleString("en-US") + " cm is longer than most people are tall.")
    }
    if (day && draft.notes && day.notes && draft.notes !== day.notes) {
      warnings.push("Your notes will follow the ones already saved for this day.")
    }
    if (affected) warnings.push("Saving these changes removes " + affected +
      (affected === 1 ? " report" : " reports") + " affected by photo removal or a change to the date or to dry or wet hair.")
    if (observations) warnings.push("Saving these changes clears " + observations +
      (observations === 1 ? " reading for a changed photo." : " readings for changed photos."))
    impact.textContent = warnings.join(" ")
    impact.hidden = !impact.textContent
    detailsLabel.textContent = hasDetails || original ? "Edit details" : "Add length or notes"
    saveReview.disabled = save.disabled = state.busy || !count ||
      Boolean(dayConflicts.length && !keepDetails.value)
    saveReview.hidden = !count || !!returnToAI
    save.hidden = !count && !needsPhoto
    firstShotHint.hidden = page.cameraCovers() || count > 0 || needsPhoto
    footer.hidden = !count && !page.hasMessage() && !warnings.length
    discard.hidden = !page.draftEdited() && !state.journal.draft && date.validity.valid && length.validity.valid
  }

  function validateDate() {
    return date.reportValidity()
  }

  function validateDetails() {
    if (!validateDate()) return false
    if (!length.validity.valid) {
      detailsPanel.open = true
      length.reportValidity()
      return false
    }
    const invalid = events.invalidField()
    if (invalid) {
      detailsPanel.open = events.editor.open = true
      invalid.reportValidity()
      return false
    }
    return true
  }

  const listenerOptions = { signal: state.signal }
  function updateDate(event) {
    if (state.lastPhotoChange?.imported) delete state.lastPhotoChange.previousDate
    if (!date.validity.valid || draft.date === date.value) {
      refresh()
      if (event.type === "change") page.persistPending()
      return
    }
    draft.date = date.value
    events.followDate()
    page.dateChanged()
    page.updateDraft({ delayed: event.type === "input" })
  }
  date.addEventListener("input", updateDate, listenerOptions)
  addToDayInput.addEventListener("change", () => {
    state.addToDay = addToDayInput.checked
    refresh()
  }, listenerOptions)
  keepDetails.addEventListener("change", refresh, listenerOptions)
  date.addEventListener("change", updateDate, listenerOptions)
  condition.addEventListener("change", () => {
    draft.condition = condition.value
    page.updateDraft()
  }, listenerOptions)
  notes.addEventListener("input", () => {
    draft.notes = notes.value
    page.updateDraft({ delayed: true })
  }, listenerOptions)
  notes.addEventListener("change", () => {
    page.persistPending()
  }, listenerOptions)
  let reveal
  // A tap means the person has moved on. The page must not move under it.
  form.addEventListener("pointerdown", () => clearTimeout(reveal), { ...listenerOptions, capture: true })
  detailsPanel.addEventListener("toggle", () => {
    refresh()
    clearTimeout(reveal)
    // The save bar can cover the fields that were just opened.
    const crowded = detailsPanel.getBoundingClientRect?.().top > innerHeight / 2
    // Wait out a double tap so the second one cannot land on a save button.
    const place = window.scrollY
    if (detailsPanel.open && crowded) reveal = setTimeout(() => {
      if (state.working() && detailsPanel.open && window.scrollY === place && !detailsBody.contains(document.activeElement)) {
        detailsPanel.scrollIntoView({ block: "start" })
      }
    }, 350)
  }, listenerOptions)
  form.addEventListener("keydown", event => {
    // Enter in a field must not save the check-in before its warnings are read.
    if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault()
  }, listenerOptions)
  form.addEventListener("submit", event => {
    event.preventDefault()
    page.save()
  }, listenerOptions)

  return {
    form,
    date,
    dateRow,
    footer,
    refresh,
    validateDate,
    validateDetails,
    // The saved check-in these photos will join, if any.
    get day() { return day },
    get keep() { return keepDetails.value },
    setDate(value) { date.value = draft.date = value },
    // Discard stays outside the details, so changing your mind never requires opening them.
    assemble({ header, shotPanel, feedback, retry }) {
      form.append(header, shotPanel, detailsPanel, discard, firstShotHint, footer)
      footer.append(keepField, impact, feedback, retry, save)
    },
    editing: () => document.activeElement === date || detailsPanel.contains(document.activeElement),
    refreshBusy() {
      for (const panel of [detailsPanel, discard]) {
        for (const control of panel.querySelectorAll("button, input, select, textarea")) control.disabled = state.saving
      }
      date.disabled = addToDayInput.disabled = keepDetails.disabled = state.saving
    }
  }
}
