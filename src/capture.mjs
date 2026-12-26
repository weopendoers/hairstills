import { AREAS, STANDARD_VIEWS, VIEWS, archiveRetakes, labels, newestFirst, removeSession, today, uid } from "./shared.mjs"
import { EVENT_FIRST_DAY, EVENT_NOTE_LIMIT, eventDate, eventFor, eventNote, fitsNote, hasOwnDate, savedEvent } from "./event-date.mjs"
import { METRICS, METRIC_BY_ID, validObservationValue } from "./metrics.mjs"
import { MIN_CAPTURE_EDGE, angleNames, captureQualityHint } from "./capture-guidance.mjs"
import { openLens, rememberLens, lensError, permissionDenied, stopTracks } from "./capture-lens.mjs"
import { reviewImports } from "./capture-import.mjs"
import { dayCheckIn, detailConflicts, joinCheckIns } from "./capture-day.mjs"

const MAX_VIEWS = 16
const MAX_JPEG_BYTES = 4 * 1024 * 1024
const PREVIEW_EDGE = 1024
const CAMERA_PAUSED = "Camera paused. Wait for the preview or choose Library."
const SELF_REPORTS = METRICS.filter(metric => metric.source === "self")
const LENGTH_METRIC = "32"
// Ask about a likely typo without refusing a true measurement.
const UNLIKELY_LENGTH = 200
const EVENT_TYPES = [["cut", "Haircut"], ["color", "Color change"], ["routine", "Routine or product change"], ["other", "Other event"]]
export const PHOTO_QUALITY = {
  compact: { label: "Compact", edge: 1600, jpeg: 0.86 },
  balanced: { label: "Balanced", edge: 2560, jpeg: 0.9 },
  detail: { label: "Detail", edge: 3200, jpeg: 0.92 }
}

function captureQuality(value) {
  return Object.hasOwn(PHOTO_QUALITY, value) ? value : "balanced"
}

const directions = {
  front: "Hold the phone at your hairline. Brush your hair back.",
  top: "Hold the phone directly above your head. Aim straight down.",
  crown: "Aim down from behind to center the swirl.",
  back: "Hold the phone behind you at ear height.",
  "left-temple": "Bring the phone just in front of your own left temple. Gently move your hair so the hairline corner is visible.",
  "right-temple": "Bring the phone just in front of your own right temple. Gently move your hair so the hairline corner is visible.",
  "left-side": "Hold the phone level with your own left ear. Aim across at your profile and include the hair above your ear.",
  "right-side": "Hold the phone level with your own right ear. Aim across at your profile and include the hair above your ear.",
  part: "Make the same part each time. Hold the phone overhead and frame the exposed line from end to end.",
  scalp: "Move the phone close to the same exposed area of scalp in similar light. Move back a little if the lens cannot focus.",
  ends: "Hold a small section of hair against a plain background. Aim the phone at the tips in even light."
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function button(text, action, className = "") {
  const node = element("button", text, className)
  node.type = "button"
  node.addEventListener("click", action)
  return node
}

function field(text, input) {
  const label = element("label", "", "capture-field")
  label.append(element("span", text), input)
  return label
}

function selectOptions(options) {
  const select = element("select")
  for (const [value, label] of options) {
    const option = element("option", label)
    option.value = value
    select.append(option)
  }
  return select
}

function copySession(session) {
  const copy = { ...session, photos: { ...session.photos } }
  for (const key of ["observations", "events", "history"]) {
    if (session[key]) copy[key] = session[key].map(item => ({ ...item }))
  }
  return copy
}

class CaptureError extends Error {}

function sessionChanged(latest, known) {
  return latest.id !== known.id || latest.created !== known.created ||
    sessionDetailsChanged(latest, known) ||
    Object.keys(latest.photos).length !== Object.keys(known.photos).length ||
    Object.entries(latest.photos).some(([view, photo]) => known.photos[view]?.id !== photo.id)
}

function assertDraftOwner(journal, session, editSource) {
  if (journal.draft && journal.draft.id !== session.id) {
    throw new CaptureError("Another draft is open. Return to Capture to resume it.")
  }
  if (!editSource) return -1
  const index = journal.sessions.findIndex(item => item.id === session.id)
  if (index === -1) throw new CaptureError("This check-in was deleted. The edit could not be saved.")
  if (sessionChanged(journal.sessions[index], editSource)) {
    throw new CaptureError("This check-in changed. Reopen it before editing.")
  }
  return index
}

function sessionDetailsChanged(first, second) {
  return first.date !== second.date ||
    first.condition !== second.condition ||
    first.notes !== second.notes ||
    JSON.stringify(first.observations ?? []) !== JSON.stringify(second.observations ?? []) ||
    JSON.stringify(first.events ?? []) !== JSON.stringify(second.events ?? []) ||
    JSON.stringify(first.history?.map(({ photo, ...entry }) => ({ ...entry, id: photo.id })) ?? []) !==
      JSON.stringify(second.history?.map(({ photo, ...entry }) => ({ ...entry, id: photo.id })) ?? [])
}

function photoObservations(session, view) {
  return (session?.observations ?? []).filter(item => METRIC_BY_ID[item.metric]?.source === "photo" &&
    (view === undefined || item.view === view))
}

function writePreferences(journal, preferences) {
  if (preferences) Object.assign(journal.prefs, preferences)
}

function copyWithCurrentPhotos(journal, session, index) {
  const copy = copySession(session)
  const saved = journal.sessions[index]
  const openDraft = journal.draft?.id === session.id ? journal.draft : undefined
  const savedPhotos = saved?.photos
  const draftPhotos = openDraft?.photos
  for (const [view, photo] of Object.entries(copy.photos)) {
    const current = savedPhotos?.[view]?.id === photo.id ? savedPhotos[view] : draftPhotos?.[view]
    if (current?.id === photo.id) copy.photos[view] = current
  }
  if (copy.observations) {
    // Trends stores manual photo observations by angle. Use the previous
    // photo ID in that angle to prevent a reading following a replacement.
    const sourceIds = new Map()
    const key = item => item.metric + ":" + item.view
    for (const source of [openDraft, saved]) {
      for (const item of photoObservations(source)) sourceIds.set(key(item), source.photos[item.view]?.id)
    }
    copy.observations = copy.observations.filter(item => {
      if (METRIC_BY_ID[item.metric]?.source !== "photo") return true
      const id = copy.photos[item.view]?.id
      return Boolean(id) && (!sourceIds.has(key(item)) || sourceIds.get(key(item)) === id)
    })
    if (!copy.observations.length) delete copy.observations
  }
  if (saved) {
    // Recompute newly archived versions from the saved check-in. Undo and
    // explicit removal can change whether a draft replacement should survive.
    if (saved.history) copy.history = saved.history.map(entry => ({ ...entry }))
    else delete copy.history
    archiveRetakes(saved, copy)
  }
  return copy
}

export function saveCaptureDraft(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  journal.draft = copyWithCurrentPhotos(journal, session, index)
  writePreferences(journal, preferences)
}

function obsoleteReports(journal, original, updated) {
  const detailsChanged = original.date !== updated.date || original.condition !== updated.condition
  const invalidIds = new Set(Object.entries(original.photos)
    .filter(([view, photo]) => !updated.photos[view] || (detailsChanged && updated.photos[view].id === photo.id))
    .map(([, photo]) => photo.id))
  return journal.reports.filter(report => report.photoIds.some(id => invalidIds.has(id)))
}

export function commitCapture(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  if (!Object.keys(session.photos).length) throw new CaptureError("Add a photo before saving.")
  if (index < 0) {
    if (journal.sessions.some(item => item.id === session.id)) {
      throw new CaptureError("This check-in was already saved.")
    }
    journal.sessions.push(copyWithCurrentPhotos(journal, session, index))
  } else {
    const removed = new Set(obsoleteReports(journal, journal.sessions[index], session))
    journal.sessions[index] = copyWithCurrentPhotos(journal, session, index)
    journal.reports = journal.reports.filter(report => !removed.has(report))
  }
  journal.draft = null
  writePreferences(journal, preferences)
}

// Adds the photos to a check-in already saved for the same date.
export function commitToDay(journal, session, editSource, preferences, day, keep) {
  const index = assertDraftOwner(journal, session, editSource)
  if (!Object.keys(session.photos).length) throw new CaptureError("Add a photo before saving.")
  const current = dayCheckIn(journal, session, editSource)?.session
  if (current?.id !== day.id || sessionChanged(current, day)) {
    throw new CaptureError("The other check-in for this date changed. Look at your choices again, then save.")
  }
  if (!keep && detailConflicts(current, session).length) throw new CaptureError("Choose which details to keep.")
  const joined = joinCheckIns(copySession(current), copyWithCurrentPhotos(journal, session, index), keep)
  const obsolete = new Set(obsoleteReports(journal, current, joined))
  if (editSource) {
    // Every photo and detail now lives in the other check-in.
    const pinned = journal.prefs.baseline === session.id
    // That includes events with their own dates, which a deletion would keep elsewhere.
    journal.sessions[index] = { ...journal.sessions[index], events: [] }
    removeSession(journal, session.id)
    if (pinned) journal.prefs.baseline = current.id
  }
  journal.sessions = journal.sessions.map(item => item === current ? joined : item)
  journal.reports = journal.reports.filter(report => !obsolete.has(report))
  journal.draft = null
  writePreferences(journal, preferences)
}

export function captureReferences(journal, session, view) {
  // An edit can change the date. Place the draft where it would sort
  // after saving and preserve the original ordinal for exact ties.
  const sessions = journal.sessions.slice()
  const index = sessions.findIndex(row => row.id === session.id)
  if (index < 0) sessions.push(session)
  else sessions[index] = session
  const ordered = newestFirst({ sessions })
  const earlier = ordered.slice(ordered.indexOf(session) + 1).find(item => item.photos[view])
  const result = earlier ? [{ label: "Previous check-in", session: earlier }] : []
  const pinned = journal.sessions.find(item =>
    item.id === journal.prefs.baseline && item.id !== session.id && item.photos[view])
  if (pinned && pinned.id !== earlier?.id) result.push({ label: "Pinned baseline", session: pinned })
  return result
}

function resizeFrame(canvas, source, width, height, edge) {
  const scale = Math.min(1, edge / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d", { alpha: false })
  if (!context) throw new Error("Photo processing is unavailable in this browser.")
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
}

async function canvasJpeg(canvas, quality, signal) {
  signal?.throwIfAborted()
  let abort
  try {
    const blob = await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal?.addEventListener("abort", abort, { once: true })
      canvas.toBlob(resolve, "image/jpeg", quality)
    })
    signal?.throwIfAborted()
    if (blob?.type !== "image/jpeg" || !blob.size) throw new Error("This photo could not be saved as a JPEG.")
    return blob
  } finally {
    signal?.removeEventListener("abort", abort)
  }
}

function releaseCanvas(canvas) {
  canvas.width = 0
  canvas.height = 0
}

export async function encodeCaptureJpeg(source, width, height, choice = "balanced", signal) {
  signal?.throwIfAborted()
  if (!(width > 0 && height > 0)) throw new Error("The image is empty.")
  const preset = PHOTO_QUALITY[captureQuality(choice)]
  const edge = Math.min(preset.edge, Math.max(width, height))
  const floor = Math.min(MIN_CAPTURE_EDGE, edge)
  const frame = element("canvas")
  let smaller
  try {
    // Hold the first frame so the camera can stop before asynchronous JPEG encoding finishes.
    resizeFrame(frame, source, width, height, edge)
    for (const quality of [preset.jpeg, ...[0.86, 0.82].filter(value => value < preset.jpeg)]) {
      const blob = await canvasJpeg(frame, quality, signal)
      if (blob.size <= MAX_JPEG_BYTES) return blob
    }
    for (let next = edge; next > floor;) {
      next = Math.max(floor, Math.floor(next * 0.85))
      smaller ??= element("canvas")
      resizeFrame(smaller, frame, frame.width, frame.height, next)
      const blob = await canvasJpeg(smaller, 0.82, signal)
      if (blob.size <= MAX_JPEG_BYTES) return blob
    }
    throw Object.assign(new Error("This photo could not fit the 4 MiB limit. Try another photo."), {
      code: "PHOTO_TOO_LARGE"
    })
  } finally {
    releaseCanvas(frame)
    if (smaller) releaseCanvas(smaller)
  }
}

async function withDecodedPhoto(file, usePhoto, signal) {
  signal?.throwIfAborted()
  if (typeof createImageBitmap === "function") {
    let bitmap
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      // A browser's image element may support formats that ImageBitmap cannot decode.
    }
    if (bitmap) {
      try {
        signal?.throwIfAborted()
        return await usePhoto(bitmap, bitmap.width, bitmap.height)
      } finally {
        bitmap.close()
      }
    }
  }

  signal?.throwIfAborted()
  const url = URL.createObjectURL(file)
  const image = element("img")
  const abort = () => image.removeAttribute("src")
  signal?.addEventListener("abort", abort, { once: true })
  try {
    image.src = url
    await image.decode()
    signal?.throwIfAborted()
    return await usePhoto(image, image.naturalWidth, image.naturalHeight)
  } finally {
    signal?.removeEventListener("abort", abort)
    image.removeAttribute("src")
    URL.revokeObjectURL(url)
  }
}

export async function photoEdge(blob) {
  return withDecodedPhoto(blob, (_source, width, height) => Math.max(width, height))
}

export function makePreview(blob, edge = PREVIEW_EDGE) {
  return withDecodedPhoto(blob, async (source, width, height) => {
    if (Math.max(width, height) <= edge) return blob
    const canvas = element("canvas")
    try {
      resizeFrame(canvas, source, width, height, edge)
      return await canvasJpeg(canvas, 0.84)
    } finally {
      releaseCanvas(canvas)
    }
  })
}

async function prepareCapture(source, width, height, quality, signal) {
  const hint = captureQualityHint(source, width, height)
  const blob = await encodeCaptureJpeg(source, width, height, quality, signal)
  return { blob, hint }
}

function errorText(error, fallback) {
  if (error?.code === "CONFLICT") return "This journal changed in another tab. Reopen the journal and try again."
  if (error?.name === "QuotaExceededError") {
    return "Storage is full. Free up space without clearing this site’s data, then try again."
  }
  return error instanceof CaptureError ? error.message : fallback
}

function mountUnavailableEdit(root, ctx, lockedByDraft) {
  const panel = element("section", "", "panel stack capture")
  root.append(element("h1", "Edit check-in"), panel)
  if (lockedByDraft) {
    panel.append(
      element("p", "Finish your current draft before starting this capture."),
      button("Resume draft", () => ctx.go("capture"), "primary")
    )
  } else {
    panel.append(element("p", "This check-in is no longer in your journal."))
  }
  panel.append(button("Back to journal", () => ctx.go("journal"), "quiet"))
  return () => root.replaceChildren()
}

export function mountCapture(root, ctx) {
  const journal = ctx.get()
  const requestedId = ctx.options?.editId
  const requestedView = ctx.options?.view
  const knownViews = labels(journal)
  const target = Object.hasOwn(knownViews, requestedView) ? requestedView : undefined
  const returnToAI = ctx.options?.returnToAI
  const original = journal.sessions.find(session => session.id === (requestedId ?? journal.draft?.id))
  if (requestedId && !original) return mountUnavailableEdit(root, ctx, false)
  if (journal.draft && ((requestedId && journal.draft.id !== requestedId) || (target && !requestedId))) {
    return mountUnavailableEdit(root, ctx, true)
  }
  const draft = journal.draft ? copySession(journal.draft) : original ? copySession(original) : {
    id: uid(), date: today(), created: Date.now(), notes: "", condition: "unknown", photos: {}
  }
  const preferences = {
    views: (journal.prefs.views.length ? journal.prefs.views : STANDARD_VIEWS).slice(0, MAX_VIEWS),
    custom: journal.prefs.custom.map(view => ({ ...view })),
    quality: captureQuality(journal.prefs.quality)
  }
  const events = new AbortController()
  let active = true
  let revision = 0
  let persisted = 0
  let draftRevision = 0
  let preferenceRevision = 0
  let qualityRevision = 0
  let writeTimer
  let draftWrite
  let photoTask
  let finalization
  let departureWaitingForFinalization = false
  let finished = false
  let saving = false
  let processing = false
  let stream
  let video
  let waitingForVideo = false
  let cameraEvents
  let cameraVersion = 0
  let cameraSource
  let cameraCapture
  let cameraAngle
  let cameraCount
  let flip
  let cameraDone
  let cameraSkip
  let cameraLibrary
  let overlayTool
  let facing
  let previewUrl
  let referenceLayer
  let referenceControls
  let referenceUrl
  let sampleUrl
  const chosenReferences = new Map()
  let noticeTimer
  let referenceOpacity = 0
  let delay = "0"
  let framing = "outline"
  let cancelCountdown
  let focusedCapture = Boolean(target)
  let lastPhotoChange
  let pendingShot
  // A forgotten angle belongs with the photos already saved for its date.
  let addToDay = true
  let day
  let dayConflicts = []

  let displayNames = angleNames({ prefs: preferences })
  const name = view => displayNames[view] ?? view
  function allAngles() {
    const photographed = Object.keys(draft.photos)
    const planned = focusedCapture ? [target] : preferences.views
    const available = planned.filter(view => !draft.photos[view])
      .slice(0, MAX_VIEWS - photographed.length)
    const visible = new Set([...photographed, ...available])
    return [...new Set([...planned.filter(view => visible.has(view)), ...photographed])]
  }
  let selected = target ?? (original && !journal.draft ? allAngles().find(view => draft.photos[view]) : undefined) ??
    allAngles().find(view => !draft.photos[view]) ?? allAngles()[0]

  root.classList.add("capture")
  const title = element("h1", original ? "Edit check-in" : "New check-in")
  const form = element("form", "", "capture-layout")
  form.noValidate = true
  const anglePanel = element("details", "", "capture-angles")
  const settingsBody = element("div", "", "stack")
  const shotPanel = element("section", "", "panel capture-shot")
  const detailsPanel = element("details", "", "capture-details")
  const detailsSummary = element("summary")
  const detailsLabel = element("span")
  detailsSummary.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/></svg>'
  detailsSummary.append(detailsLabel)
  const detailsBody = element("div", "", "stack")
  detailsPanel.append(detailsSummary, detailsBody)
  const footer = element("div", "", "capture-footer")
  const feedback = element("p", "", "capture-status")
  feedback.setAttribute("role", "status")
  const retry = button("Retry draft save", async () => {
    if (processing || saving || retry.hidden || !working()) return
    const shot = pendingShot
    const version = revision
    const cameraAtRetry = cameraVersion
    const write = persistDraft()
    if (!await write || !working() || !shot || draft.photos[shot.view]?.id !== shot.id) return
    // A new import or camera session can start before this retry resolves.
    if (draftWrite?.promise === write && version === revision && cameraVersion === cameraAtRetry &&
        !processing && !saving && !finished && !cancelCountdown && !importDialog.open) finishShot(shot)
  }, "quiet")
  retry.hidden = true
  root.append(form)
  const header = element("div", "", "capture-heading")
  header.append(title, anglePanel)
  const firstShotHint = element("p", "One photo is enough.", "hint capture-first-hint")
  form.append(header, shotPanel, detailsPanel)

  const angleHeading = element("summary")
  angleHeading.title = "Choose angles and photo quality"
  angleHeading.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h3m4 0h11M3 12h10m4 0h4M3 18h5m4 0h9"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></svg>'
  angleHeading.append(element("span", "Choose angles"))
  anglePanel.append(angleHeading, settingsBody)
  anglePanel.open = focusedCapture
  const angleChoices = element("fieldset", "", "capture-choices")
  const choiceList = element("div", "", "capture-choice-list")
  const choiceStatus = element("p", "", "capture-status")
  choiceStatus.setAttribute("role", "status")
  angleChoices.append(element("legend", "What do you want to photograph?"),
    element("p", "Select the areas you want to follow. Your choice is kept for next time.", "hint"),
    choiceList, choiceStatus)
  const choices = new Map()
  // Remember where a cleared angle was, in case it is selected again.
  let angleOrder = [...preferences.views]
  const otherAngles = button("Show all my angles", () => {
    focusedCapture = false
    if (!allAngles().includes(selected)) {
      stopCamera()
      selected = allAngles()[0]
    }
    refresh()
    choices.get(preferences.views[0]).input.focus()
  }, "quiet")
  const templateEditor = element("details", "", "capture-template-editor")
  const templateContent = element("div", "", "capture-template-content")
  const angleList = element("ul", "", "capture-angle-list")
  angleList.setAttribute("aria-label", "Angles")
  templateEditor.append(element("summary", "Add your own angle or change the order"), templateContent)
  settingsBody.append(angleChoices, templateEditor, otherAngles)

  function placementDiagram() {
    const image = element("img", "", "capture-diagram")
    image.alt = ""
    image.width = 286
    image.height = 150
    return image
  }
  const directionsText = element("p", "", "hint")
  const diagram = placementDiagram()
  const instruction = element("div", "", "capture-instruction")
  const examples = element("div", "", "capture-examples")
  examples.setAttribute("role", "img")
  // These fictional pictures must never pass for the person's own photos.
  examples.append(...["long", "short"].map(length => {
    const example = element("div", "", "capture-example capture-example-" + length)
    example.append(element("span", "Example"))
    return example
  }))
  instruction.append(examples, diagram, directionsText)
  const liveGuide = element("details", "", "capture-live-guide")
  const liveGuideSummary = element("summary")
  const liveDiagram = placementDiagram()
  const liveDirections = element("p", "", "hint")
  const guideContent = element("div", "", "camera-help")
  guideContent.append(liveDiagram, liveDirections)
  liveGuide.append(liveGuideSummary, guideContent)
  const preview = element("div", "", "capture-preview")
  const viewfinder = element("dialog", "", "capture-viewfinder")
  viewfinder.setAttribute("aria-label", "Take photos")
  const camera = element("div", "", "capture-camera")
  viewfinder.append(camera)
  viewfinder.addEventListener("cancel", event => {
    event.preventDefault()
    if (cancelCountdown) cancelCountdown()
    else closeCamera()
  })
  const angleSlot = element("div", "", "capture-angle-slot")
  angleSlot.append(angleList)
  const actions = element("div", "", "capture-actions")
  const shotStatus = element("p", "", "capture-status")
  shotStatus.setAttribute("role", "status")
  const observationNotice = element("p",
    "Replacing or removing this photo clears its manual observations when you save.", "hint")
  const quality = selectOptions(Object.entries(PHOTO_QUALITY).map(([id, preset]) =>
    [id, preset.label + " · up to " + preset.edge.toLocaleString("en-US") + " px"]))
  quality.value = preferences.quality
  const qualityHint = element("p",
    "Applies only to photos you add or retake. Larger photos show more detail and use more space.",
    "hint")
  qualityHint.id = "capture-quality-hint"
  quality.setAttribute("aria-describedby", qualityHint.id)
  const qualityOptions = element("details", "", "capture-quality")
  const qualityFields = element("div", "", "capture-quality-fields")
  qualityFields.append(field("Size for new photos", quality), qualityHint)
  const qualitySummary = element("summary")
  qualityOptions.append(qualitySummary, qualityFields)
  const continueToPhotos = button("Continue to photos", () => {
    anglePanel.open = false
    focusReview()
  })
  settingsBody.append(qualityOptions, continueToPhotos)
  let filePicker
  let cancelImport
  const importDialog = element("dialog", "", "capture-import")
  const fileInput = element("input")
  fileInput.type = "file"
  fileInput.accept = "image/*"
  fileInput.hidden = true
  const openCamera = button("", () => void startCamera(), "capture-take")
  const importPhoto = button("", () => {
    if (cancelImport) return cancelImport()
    if (processing || saving) return
    stopCamera()
    if (ctx.demo) {
      const sample = sampleFor(selected)
      if (sample) void startPhoto(() => prepareImport(sample.blob))
      return
    }
    if (!validateDate()) return
    filePicker = { view: selected }
    fileInput.click()
  }, "quiet capture-library")
  function deletionTarget() {
    if (draft.photos[selected]) return selected
    const last = lastPhotoChange?.view
    if (cameraSource && draft.photos[last]) return last
  }

  function refreshAfterCorrection(preferred) {
    choiceStatus.textContent = ""
    const angles = allAngles()
    const nextView = cameraSource && angles.includes(selected) ? selected :
      angles.includes(preferred) ? preferred : angles[0]
    const changed = selected !== nextView
    selected = nextView
    if (cameraSource && ctx.demo && !sampleFor(selected)) stopCamera()
    if (cameraSource) {
      if (ctx.demo && changed) setSamplePreview(cameraSource)
      showReference()
    }
    refresh()
  }

  async function persistCorrection() {
    const write = updateDraft()
    const version = revision
    if (!await write && working() && revision === version && !saving) {
      stopCamera()
      retry.focus()
    }
  }

  const remove = button("Delete photo", () => {
    const view = deletionTarget()
    if (processing || saving || !view) return
    cancelCountdown?.()
    pendingShot = undefined
    lastPhotoChange = { view, previous: draft.photos[view], observations: takePhotoObservations(view) }
    delete draft.photos[view]
    refreshAfterCorrection(selected)
    shotStatus.textContent = name(view) + " photo removed from draft."
    undo.focus()
    void persistCorrection()
  }, "quiet danger")
  function undoChange(change) {
    if (processing || saving || !change) return
    const { view, previous, observations, imported, previousDate } = change
    pendingShot = undefined
    lastPhotoChange = undefined
    const undoDeletion = previous && !draft.photos[view]
    if (undoDeletion) cancelCountdown?.()
    else stopCamera()
    if (imported) {
      for (const angle of imported) delete draft.photos[angle]
      if (previousDate) date.value = draft.date = previousDate
    } else if (previous) draft.photos[view] = previous
    else delete draft.photos[view]
    if (observations.length) draft.observations = [...(draft.observations ?? []), ...observations]
    refreshAfterCorrection(view)
    shotStatus.textContent = imported ? "Import undone." :
      previous ? name(view) + " photo restored in draft." : "Photo removed from draft."
    if (cameraCapture) cameraCapture.focus()
    else focusReview()
    void persistCorrection()
  }
  const undo = button("Undo", () => undoChange(lastPhotoChange), "quiet")
  const restoreActions = element("div", "", "capture-actions")

  // A moved photo has a new ID but the same bytes, also after the draft is reopened.
  function isMoved(view) {
    const saved = original?.photos[view]
    return Boolean(saved) && Object.values(draft.photos).some(photo => photo.blob.size === saved.blob.size &&
      !Object.values(original.photos).some(other => other.id === photo.id))
  }

  function removedViews() {
    return original ? Object.keys(original.photos).filter(view => !draft.photos[view] && !isMoved(view)) : []
  }

  function refreshRestores() {
    restoreActions.replaceChildren()
    for (const view of removedViews()) {
      const previous = original.photos[view]
      // Undo may bring back a retake instead. Offer the saved version only
      // when that exact photo cannot already be recovered with Undo.
      if (lastPhotoChange?.previous?.id === previous.id) continue
      const restore = button("Restore saved " + name(view), () => {
        if (draft.photos[view] || processing || saving) return
        if (Object.keys(draft.photos).length >= MAX_VIEWS) {
          shotStatus.textContent = "Remove a photo to make room for the saved photo."
          return
        }
        // Older drafts can still have a reading for an empty angle.
        takePhotoObservations(view)
        undoChange({ view, previous, observations: photoObservations(original, view) })
      }, "quiet")
      restoreActions.append(restore)
    }
    restoreActions.hidden = !restoreActions.firstElementChild
  }
  const review = button("Review last photo", () => {
    if (!lastPhotoChange || processing || saving) return
    const { view, hint } = lastPhotoChange
    stopCamera()
    chooseAngle(view, true)
    shotStatus.textContent = hint ?? ""
  }, "quiet")
  const retake = button("Retake", () => {
    if (processing || saving || !cameraSource || !lastPhotoChange || !draft.photos[lastPhotoChange.view]) return
    cancelCountdown?.()
    selected = lastPhotoChange.view
    if (ctx.demo) setSamplePreview(cameraSource)
    showReference()
    shotStatus.textContent = ""
    refresh()
    cameraCapture.focus()
  })
  const recovery = element("div", "", "capture-actions")
  const move = selectOptions([])
  move.className = "capture-move"
  move.setAttribute("aria-label", "Move photo to another angle")
  move.addEventListener("change", () => {
    const view = move.value
    const photo = draft.photos[selected]
    if (processing || saving || !photo || !name(view) || draft.photos[view]) return
    const from = name(selected)
    // Readings describe the angle, so they cannot follow the photo.
    takePhotoObservations(selected)
    const back = isMoved(view) && original.photos[view].blob.size === photo.blob.size
    delete draft.photos[selected]
    // A saved photo ID always means one angle. Moving back restores it with its readings.
    draft.photos[view] = back ? original.photos[view] : { ...photo, id: uid() }
    if (back) {
      const readings = photoObservations(original, view)
      if (readings.length) draft.observations = [...(draft.observations ?? []), ...readings]
    }
    lastPhotoChange = pendingShot = undefined
    selected = view
    refresh()
    focusReview()
    shotStatus.textContent = "Moved from " + from + " to " + name(view) + "."
    void persistCorrection()
  }, { signal: events.signal })
  recovery.append(review, retake, move, remove, undo)
  const shotFeedback = element("div", "", "capture-shot-feedback")
  actions.append(openCamera, importPhoto)
  if (!ctx.demo) root.append(importDialog)

  root.append(viewfinder)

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
  // One date covers every photo, so it stays in view above them.
  shotPanel.append(angleSlot, dateRow, instruction, preview, observationNotice,
    actions, shotFeedback, restoreActions)
  if (!ctx.demo) shotPanel.append(fileInput)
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
  length.value = String(draft.observations?.find(item => item.metric === LENGTH_METRIC && item.view === "")?.value ?? "")
  length.addEventListener("input", () => {
    if (length.validity.valid) setObservation(LENGTH_METRIC, length.value === "" ? null : Number(length.value))
    else refreshFooter()
  })
  const lengthHint = element("small", "Measure the same section the same way each time.")
  lengthHint.id = "capture-length-hint"
  length.setAttribute("aria-describedby", lengthHint.id)
  const lengthField = field("Hair length in cm (optional)", length)
  lengthField.append(lengthHint)
  const notesField = field("Notes (optional)", notes)
  notesField.classList.add("capture-notes")
  detailsBody.append(
    field("Hair condition", condition),
    lengthField,
    notesField
  )
  const optional = element("details", "", "capture-optional")
  const optionalFields = element("div", "", "capture-optional-fields")
  function setObservation(metric, value) {
    const observations = (draft.observations ?? []).filter(item => item.metric !== metric || item.view !== "")
    if (validObservationValue(METRIC_BY_ID[metric], value)) observations.push({ metric, view: "", value })
    if (observations.length) draft.observations = observations
    else delete draft.observations
    updateDraft({ delayed: true })
  }

  for (const metric of SELF_REPORTS) {
    const select = selectOptions([["", "Not recorded"], ...metric.labels.map((label, index) => [String(index), label])])
    select.value = String(draft.observations?.find(item => item.metric === metric.id && item.view === "")?.value ?? "")
    select.addEventListener("change", () => setObservation(metric.id, select.value === "" ? null : Number(select.value)))
    optionalFields.append(field(metric.name, select))
  }
  optional.append(element("summary", "Curl, dryness and scalp (optional)"), optionalFields)

  const eventEditor = element("details", "", "capture-optional")
  const eventList = element("div", "", "capture-event-list")
  const addEvent = selectOptions([["", "Choose an event"], ...EVENT_TYPES])
  addEvent.addEventListener("change", () => {
    if (saving || !EVENT_TYPES.some(([type]) => type === addEvent.value)) return
    const index = draft.events?.length ?? 0
    draft.events = [...(draft.events ?? []), { type: addEvent.value, note: "" }]
    addEvent.value = ""
    updateDraft()
    renderEvents(index)
  })
  eventEditor.append(element("summary", "Changes and events (optional)"), eventList, field("Add event", addEvent))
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
        updateDraft({ delayed })
      }
      type.addEventListener("change", () => update())
      day.addEventListener("change", () => update())
      note.addEventListener("input", () => { update(true); note.reportValidity() })
      day.addEventListener("blur", () => { if (!note.validity.valid) note.reportValidity() })
      eventFields.push({ day, note })
      const removeEvent = button("Remove event", () => {
        draft.events = draft.events.filter((_item, at) => at !== index)
        if (!draft.events.length) delete draft.events
        updateDraft()
        renderEvents()
        addEvent.focus()
      }, "quiet")
      row.append(field("Event type", type), field("Event date", day), field("Event note (optional)", note), removeEvent)
      eventList.append(row)
      if (focusIndex === index) day.focus()
    })
  }
  detailsBody.append(optional, eventEditor)
  if (draft.observations?.some(item => item.view === "" && item.metric !== LENGTH_METRIC &&
    METRIC_BY_ID[item.metric]?.source === "self")) optional.open = true
  if (draft.events?.length) eventEditor.open = true
  renderEvents()

  const impact = element("p", "", "hint capture-impact")
  const save = element("button", returnToAI ? "Save and return to AI" :
    original ? "Save changes" : "Save check-in", "primary")
  save.type = "submit"
  const saveReview = button("Save & review with AI", () => finalize(() => saveSession(true)))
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
    button(original ? "Yes, discard changes" : "Yes, discard draft", () => finalize(discardDraft), "danger")
  )
  const discardSummary = element("summary", original ? "Discard changes" : "Discard draft")
  discard.append(discardSummary, discardConfirmation)
  discard.addEventListener("toggle", () => {
    if (discard.open) discardConfirmation.scrollIntoView?.({ block: "center" })
  })
  detailsBody.append(saveReview)
  // Changing your mind must not require opening the length and notes.
  form.append(discard, firstShotHint, footer)
  const keepDetails = selectOptions([])
  const keepField = field("This date already has different details. Which should stay?", keepDetails)
  footer.append(keepField, impact, feedback, retry, save)
  const saveLabel = save.textContent

  function refreshDay() {
    const found = date.validity.valid ? dayCheckIn(ctx.get(), draft, original, selected) : undefined
    const names = views => {
      const text = views.slice(0, 2).map(name).join(", ")
      return views.length > 2 ? text + " + " + (views.length - 2) : text
    }
    addToDayField.hidden = !found?.session
    if (found?.session) addToDayText.textContent = "Add to " +
      (found.ordinal ? "Check-in " + found.ordinal : "this day’s check-in") + " (" + names(Object.keys(found.session.photos)) + ")"
    addToDayInput.checked = addToDay
    day = addToDay ? found?.session : undefined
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

  function working() {
    return active && !events.signal.aborted && !ctx.signal?.aborted
  }

  function preferenceSnapshot() {
    const changes = {}
    if (preferenceRevision > persisted) {
      changes.views = [...preferences.views]
      changes.custom = preferences.custom.map(view => ({ ...view }))
    }
    if (qualityRevision > persisted) changes.quality = preferences.quality
    return changes
  }

  function prepareImport(blob, signal = events.signal) {
    return withDecodedPhoto(blob, (source, width, height) =>
      prepareCapture(source, width, height, preferences.quality, signal), signal)
  }

  async function prepareSingleImport(file) {
    // Browser decoders and canvas encoders can finish long after cancellation.
    // Release the UI immediately and let withDecodedPhoto free any late bitmap.
    const controller = new AbortController()
    const canceled = new Promise(resolve => {
      cancelImport = () => {
        resolve(null)
        controller.abort()
      }
    })
    updateShotActions()
    importPhoto.focus({ preventScroll: true })
    try {
      return await Promise.race([prepareImport(file, controller.signal), canceled])
    } finally {
      cancelImport = undefined
      if (working()) updateShotActions()
    }
  }

  function prepareForReview(file, signal) {
    return withDecodedPhoto(file, async (source, width, height) => {
      const photo = await prepareCapture(source, width, height, preferences.quality, signal)
      signal.throwIfAborted()
      const canvas = element("canvas")
      try {
        resizeFrame(canvas, source, width, height, 320)
        return { ...photo, thumbnail: await canvasJpeg(canvas, 0.82, signal) }
      } finally {
        releaseCanvas(canvas)
      }
    }, signal)
  }

  function draftMessage(message, allowRetry = false) {
    feedback.textContent = message
    footer.hidden = false
    if (allowRetry) retry.textContent = draftRevision > persisted ? "Retry draft save" :
      preferenceRevision > persisted ? "Retry saving angles" : "Retry saving photo quality"
    retry.hidden = !allowRetry
  }

  function persistDraft() {
    clearTimeout(writeTimer)
    writeTimer = undefined
    const version = revision
    const snapshot = draftRevision > persisted ? copySession(draft) : undefined
    const changes = preferenceSnapshot()
    const templateChanged = preferenceRevision > persisted
    if (working()) draftMessage(snapshot ? "Saving draft…" :
      templateChanged ? "Saving angles…" : "Saving photo quality…")
    const promise = (async () => {
      try {
        await ctx.update(
          nextJournal => {
            if (snapshot) saveCaptureDraft(nextJournal, snapshot, original, changes)
            else writePreferences(nextJournal, changes)
          },
          { finishOnNavigation: true }
        )
        persisted = Math.max(persisted, version)
        // A later notes or settings write can save a previously failed
        // photo too. Retire only the warning covered by this snapshot.
        if (pendingShot && snapshot?.photos[pendingShot.view]?.id === pendingShot.id) {
          if (working() && shotStatus.textContent === pendingShot.warning) shotStatus.textContent = ""
          pendingShot = undefined
        }
        if (working() && version === revision && !saving) {
          draftMessage(snapshot ? (ctx.demo ? "Draft saved for this demo." : "Draft saved on this device.") :
            templateChanged ? "Angles saved." : "Photo quality saved.")
        }
        return true
      } catch (error) {
        if (working() && version === revision && !saving) {
          const fallback = snapshot ? "Draft could not be saved. Retry before leaving." :
            templateChanged ? "Angles could not be saved. Retry before leaving." : "Photo quality could not be saved. Retry before leaving."
          draftMessage(errorText(error, fallback), true)
        }
        return false
      }
    })()
    draftWrite = { version, promise }
    return promise
  }

  async function beforeLeave({ locking = false, stale = false } = {}) {
    cancelCountdown?.()
    if (stale) {
      if (locking || finished) return true
      if (revision <= persisted && !processing && !saving) return validateDetails()
      clearTimeout(writeTimer)
      writeTimer = undefined
      draftMessage("Another tab changed this journal. Copy your unsaved notes before locking and reopening. Unsaved photos will be lost.")
      feedback.tabIndex = -1
      feedback.focus()
      return false
    }
    const initialPicker = filePicker
    const initialCamera = cameraVersion
    // Keep editing available while a write drains. Recheck every guard
    // after each await, including work that has not changed the draft yet.
    while (working() && !finished) {
      if (importDialog.open || (filePicker && filePicker !== initialPicker)) return false
      if (viewfinder.open && initialCamera !== cameraVersion) return false
      if (finalization) {
        departureWaitingForFinalization = true
        try {
          if (!await finalization) return false
        } finally {
          departureWaitingForFinalization = false
        }
        continue
      }
      if (photoTask) {
        if (!await photoTask) return false
        continue
      }
      // Invalid fields stay in the form. Only the last valid values can be
      // written, so check the live inputs again after pending writes settle.
      // Locking takes priority once the valid parts of the draft are safe.
      if (persisted >= revision) return locking || validateDetails()
      const version = revision
      await (writeTimer || draftWrite?.version !== version ? persistDraft() : draftWrite.promise)
      if (version === revision && persisted < version) {
        if (working()) {
          if (retry.hidden) draftMessage("Draft could not be saved. Retry before leaving.", true)
          retry.focus()
        }
        return false
      }
    }
    return true
  }

  function updateDraft({ delayed = false } = {}) {
    revision += 1
    draftRevision = revision
    clearTimeout(writeTimer)
    if (delayed) {
      draftMessage("Draft has unsaved changes.")
      writeTimer = setTimeout(() => void persistDraft(), 250)
    }
    refreshFooter()
    if (!delayed) return persistDraft()
  }

  function refreshFooter() {
    const count = Object.keys(draft.photos).length
    refreshDay()
    const affected = new Set([
      ...original ? obsoleteReports(ctx.get(), original, draft) : [],
      ...day ? obsoleteReports(ctx.get(), day, joinCheckIns(day, draft, keepDetails.value)) : [],
      // Joining another day's check-in retires this one, with every review of it.
      ...day && original ? ctx.get().reports.filter(report => report.sessionIds.includes(original.id)) : []
    ]).size
    const source = original ?? journal.draft
    const observations = photoObservations(source).filter(({ view }) =>
      source.photos[view]?.id !== draft.photos[view]?.id).length
    const hasDetails = draft.notes || draft.condition !== "unknown" || draft.events?.length ||
      draft.observations?.some(item => item.view === "")
    // Details alone stay in the draft. Say so where the save action belongs.
    const needsPhoto = !count && Boolean(hasDetails || detailsPanel.open || original)
    const warnings = []
    if (needsPhoto) warnings.push("Add a photo to save this check-in. Until then, your details stay in this draft.")
    const removed = removedViews().length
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
      (affected === 1 ? " report" : " reports") + " affected by photo removal or a change to the date or hair condition.")
    if (observations) warnings.push("Saving these changes clears " + observations +
      (observations === 1 ? " manual observation for a changed photo." : " manual observations for changed photos."))
    impact.textContent = warnings.join(" ")
    impact.hidden = !impact.textContent
    detailsLabel.textContent = hasDetails || original ? "Edit details" : "Add length or notes"
    saveReview.disabled = save.disabled = saving || processing || !count ||
      Boolean(dayConflicts.length && !keepDetails.value)
    saveReview.hidden = !count || !!returnToAI
    save.hidden = !count && !needsPhoto
    firstShotHint.hidden = !camera.hidden || count > 0 || needsPhoto
    footer.hidden = !count && !feedback.textContent && !warnings.length
    discard.hidden = !original && draftRevision === 0 && !journal.draft && date.validity.valid && length.validity.valid
  }

  function blockedControls() {
    for (const panel of [detailsPanel, discard]) {
      for (const control of panel.querySelectorAll("button, input, select, textarea")) control.disabled = saving
    }
    date.disabled = addToDayInput.disabled = keepDetails.disabled = saving
    const busy = processing || saving
    retry.disabled = busy
    quality.disabled = busy
    for (const control of restoreActions.querySelectorAll("button")) control.disabled = busy
    for (const control of angleList.querySelectorAll("button")) control.disabled = busy
    for (const control of anglePanel.querySelectorAll("button, input, select")) control.disabled = busy
    if (!busy) renderTemplateEditor()
    updateShotActions()
    refreshFooter()
  }

  function focusTemplateControl(label) {
    const controls = templateContent.querySelectorAll("button")
    const control = [...controls].find(item => item.getAttribute("aria-label") === label)
    control?.focus()
  }

  function setViews(views, focusLabel) {
    if (processing || saving) return
    cancelCountdown?.()
    preferences.views = views
    const known = views.filter(view => angleOrder.includes(view))
    angleOrder = angleOrder.map(view => views.includes(view) ? known.shift() : view)
    views.forEach((view, index) => {
      if (!angleOrder.includes(view)) angleOrder.splice(angleOrder.indexOf(views[index - 1]) + 1, 0, view)
    })
    if (!allAngles().includes(selected)) {
      stopCamera()
      selected = allAngles()[0]
    }
    preferenceRevision = ++revision
    void persistDraft()
    refresh()
    if (focusLabel) focusTemplateControl(focusLabel)
  }

  function angleCatalog() {
    return Object.keys(labels({ prefs: preferences }))
  }

  function explainChoice(message) {
    choiceStatus.textContent = message
    choiceStatus.scrollIntoView?.({ block: "nearest" })
  }

  function toggleAngle(view, input) {
    if (processing || saving) return
    const chosen = preferences.views
    choiceStatus.textContent = ""
    if (!input.checked) {
      if (chosen.length === 1) {
        input.checked = true
        explainChoice("Keep at least one angle.")
        return
      }
      if (draft.photos[view]) {
        explainChoice(name(view) + " stays in this check-in because it has a photo.")
      }
      setViews(chosen.filter(item => item !== view))
      return
    }
    if (allAngles().length >= MAX_VIEWS && !draft.photos[view]) {
      input.checked = false
      explainChoice("You can have up to " + MAX_VIEWS + " angles. Clear one or remove a photo first.")
      return
    }
    // Return an angle to its last place, or its usual one, without disturbing the order.
    const order = angleOrder.includes(view) ? angleOrder : angleCatalog()
    const following = chosen.findIndex(item => order.indexOf(item) > order.indexOf(view))
    setViews(following < 0 ? [...chosen, view] : chosen.toSpliced(following, 0, view))
  }

  // Keep the inputs in place so selecting one never moves keyboard focus.
  function refreshChoices() {
    for (const view of angleCatalog()) {
      if (!choices.has(view)) {
        const input = element("input")
        input.type = "checkbox"
        input.addEventListener("change", () => toggleAngle(view, input))
        const title = element("span")
        const text = element("span")
        text.append(title, element("small", AREAS[view] ?? "Your own angle"))
        const label = element("label", "", "capture-choice")
        label.append(input, text)
        choiceList.append(label)
        choices.set(view, { input, title })
      }
      const { input, title } = choices.get(view)
      input.checked = preferences.views.includes(view)
      title.textContent = name(view)
    }
  }

  function refreshQuality() {
    qualitySummary.textContent = "Photo quality · " + PHOTO_QUALITY[preferences.quality].label
  }

  function renderTemplateEditor() {
    const list = element("ol", "", "capture-template-list")
    preferences.views.forEach((view, index) => {
      const line = element("li")
      const description = element("span", name(view), "capture-view-name")
      const controls = element("div", "", "capture-template-controls")
      function move(offset) {
        const views = [...preferences.views]
        const target = index + offset
        views[index] = views[target]
        views[target] = view
        const action = offset < 0 && target > 0 ? "Move up " :
          offset > 0 && target < views.length - 1 ? "Move down " :
            offset < 0 ? "Move down " : "Move up "
        setViews(views, action + name(view))
      }
      const up = button("Up", () => move(-1), "quiet")
      const down = button("Down", () => move(1), "quiet")
      up.setAttribute("aria-label", "Move up " + name(view))
      down.setAttribute("aria-label", "Move down " + name(view))
      up.disabled = index === 0
      down.disabled = index === preferences.views.length - 1
      controls.append(up, down)
      if (view.startsWith("custom-")) {
        const rename = button("Rename", () => {
          nameInput.value = labels({ prefs: preferences })[view]
          nameInput.dataset.rename = view
          nameInputLabel.textContent = "Angle name"
          problem.textContent = ""
          addCustom.textContent = "Save name"
          cancelRename.hidden = false
          nameInput.focus()
        }, "quiet")
        rename.setAttribute("aria-label", "Rename " + name(view))
        controls.append(rename)
      }
      line.append(description, controls)
      list.append(line)
    })

    const nameInput = element("input")
    nameInput.type = "text"
    nameInput.maxLength = 40
    const customField = field("New angle name", nameInput)
    const nameInputLabel = customField.firstElementChild
    const problem = element("p", "", "capture-status")
    problem.setAttribute("role", "status")
    const addCustom = button("Create angle", saveCustom)
    const cancelRename = button("Cancel", () => {
      const view = nameInput.dataset.rename
      renderTemplateEditor()
      focusTemplateControl("Rename " + name(view))
    }, "quiet")
    cancelRename.hidden = true
    function saveCustom() {
      if (processing || saving) return
      const label = nameInput.value.trim()
      if (!label) {
        problem.textContent = "Enter an angle name."
        nameInput.focus()
        return
      }
      const existing = nameInput.dataset.rename
      if (Object.entries(labels({ prefs: preferences })).some(([id, title]) =>
        id !== existing && title.toLowerCase() === label.toLowerCase())) {
        problem.textContent = "An angle already has that name."
        nameInput.focus()
        return
      }
      if (existing) {
        preferences.custom = preferences.custom.map(view => view.id === existing ? { ...view, label } : view)
        displayNames = angleNames({ prefs: preferences })
        setViews(preferences.views, "Rename " + name(existing))
      } else if (allAngles().length < MAX_VIEWS) {
        const view = { id: "custom-" + uid(), label }
        preferences.custom.push(view)
        displayNames = angleNames({ prefs: preferences })
        setViews([...preferences.views, view.id], "Rename " + name(view.id))
      } else {
        problem.textContent = "Remove an angle from this check-in before adding another."
      }
    }
    nameInput.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault()
        saveCustom()
      }
    })
    const customRow = element("div", "", "capture-config-row")
    customRow.append(customField, addCustom, cancelRename)
    templateContent.replaceChildren(customRow, problem, list)
  }

  function refreshAngles() {
    angleList.replaceChildren()
    const angles = allAngles()
    const compact = angles.every(view => STANDARD_VIEWS.includes(view))
    angleList.dataset.compact = String(compact)
    let current
    for (const view of angles) {
      const item = element("li")
      if (view === selected) current = item
      const control = button(name(view), () => chooseAngle(view, true))
      control.dataset.view = view
      control.setAttribute("aria-pressed", String(view === selected))
      control.disabled = processing || saving
      if (cameraSource && ctx.demo && !sampleFor(view)) control.disabled = true
      if (draft.photos[view]) {
        control.classList.add("capture-angle-filled")
        control.setAttribute("aria-label", name(view) + ", photo added")
      }
      item.append(control)
      angleList.append(item)
    }
    if (current && cameraSource) {
      angleList.scrollLeft = current.offsetLeft - (angleList.clientWidth - current.offsetWidth) / 2
    }
  }

  function sampleFor(view) {
    return newestFirst(journal).find(session => session.photos[view])?.photos[view]
  }

  function nextUnfilledAngle() {
    const angles = allAngles()
    const index = angles.indexOf(selected)
    const otherAngles = [...angles.slice(index + 1), ...angles.slice(0, index)]
    const empty = otherAngles.filter(view => !draft.photos[view] && (!ctx.demo || sampleFor(view)))
    // Offer the angles this day still lacks before any it already has.
    const saved = addToDay ? dayCheckIn(ctx.get(), draft, original)?.session : undefined
    return empty.find(view => !saved?.photos[view]) ?? empty[0]
  }

  function previewReady() {
    return ctx.demo || (!waitingForVideo && !video.paused && video.readyState >= 2 &&
      video.videoWidth > 0 && video.videoHeight > 0 &&
      stream.getVideoTracks().some(track => !track.muted && track.readyState !== "ended"))
  }

  function updateShotActions() {
    const sampleMissing = ctx.demo && !sampleFor(selected)
    const busy = saving || processing
    openCamera.disabled = busy || sampleMissing
    // The sample has one picture per angle, so adding it again changes nothing.
    importPhoto.hidden = ctx.demo && Boolean(draft.photos[selected])
    importPhoto.disabled = !cancelImport && (busy || sampleMissing)
    undo.disabled = busy
    const toDelete = deletionTarget()
    // Delete removes a new single shot. Undo would do the same to an angle out of view.
    undo.hidden = !lastPhotoChange || (!lastPhotoChange.imported && !lastPhotoChange.previous)
    undo.textContent = lastPhotoChange?.imported ? "Undo import" :
      lastPhotoChange && lastPhotoChange.view !== selected ? "Undo change to " + name(lastPhotoChange.view) : "Undo"
    if (lastPhotoChange) undo.setAttribute("aria-label", lastPhotoChange.imported ?
      "Undo import of " + lastPhotoChange.imported.length + (lastPhotoChange.imported.length === 1 ? " photo" : " photos") :
      "Undo change to " + name(lastPhotoChange.view))
    review.disabled = busy
    // Outside the camera, the angle buttons already open every photo.
    review.hidden = !cameraSource || !lastPhotoChange || selected === lastPhotoChange.view || !draft.photos[lastPhotoChange.view] ||
      Boolean(draft.photos[selected])
    if (!review.hidden) review.textContent = "Review " + name(lastPhotoChange.view)
    retake.hidden = review.hidden
    retake.disabled = busy
    if (!retake.hidden) retake.textContent = "Retake " + name(lastPhotoChange.view)
    remove.disabled = busy
    remove.hidden = !toDelete
    remove.textContent = cameraSource && toDelete ? "Delete " + name(toDelete) : "Delete photo"
    const shot = draft.photos[selected]
    move.hidden = Boolean(cameraSource) || !shot || Boolean(shot.remote)
    move.disabled = busy
    if (!move.hidden && active) {
      const empty = angleCatalog().filter(view => !draft.photos[view] && (!original?.photos[view] ||
        (isMoved(view) && original.photos[view].blob.size === shot.blob.size)))
      move.replaceChildren(...selectOptions([["", "Move to…"], ...empty.map(view => [view, name(view)])]).children)
      move.value = ""
    }
    recovery.hidden = undo.hidden && review.hidden && remove.hidden
    if (cameraCapture) cameraCapture.disabled = busy || (!cancelCountdown && !previewReady())
    openCamera.hidden = !camera.hidden
    openCamera.textContent = !camera.hidden ? "" : ctx.demo ? "Try camera" :
      draft.photos[selected] ? "Retake with camera" : "Take photo"
    // Once any photo is present, saving becomes the primary action.
    openCamera.className = !camera.hidden || Object.keys(draft.photos).length ? "capture-take" : "capture-take primary"
    fileInput.multiple = !ctx.demo && !draft.photos[selected] && Boolean(nextUnfilledAngle())
    importPhoto.textContent = cancelImport ? "Cancel import" : ctx.demo ? "Add sample photo" :
      draft.photos[selected] ? "Replace from library" : fileInput.multiple ? "Choose photos" : "Choose photo"
    if (cameraAngle) {
      cameraAngle.textContent = (draft.photos[selected] ? "Retake " : "") + name(selected)
      const count = Object.keys(draft.photos).length
      cameraCount.textContent = count ? count + (count === 1 ? " photo" : " photos") : ""
      cameraDone.disabled = busy || !Object.keys(draft.photos).length
      cameraSkip.hidden = !nextUnfilledAngle()
      cameraSkip.disabled = busy
      cameraLibrary.disabled = busy
      flip.disabled = busy
    }
  }

  function refreshInstructions() {
    const builtIn = Object.hasOwn(VIEWS, selected)
    const text = directions[selected] ?? "Try to repeat the same framing and light at your next check-in."
    const missingSample = ctx.demo && !sampleFor(selected)
    const asset = builtIn ? new URL("./capture-guides/" + selected + ".svg", import.meta.url).href : ""
    instruction.hidden = Boolean(cameraSource || draft.photos[selected])
    examples.hidden = !STANDARD_VIEWS.includes(selected)
    if (!examples.hidden) {
      examples.dataset.angle = selected
      examples.setAttribute("aria-label", name(selected) + " examples with long and short hair")
    }
    diagram.hidden = !builtIn || !examples.hidden || instruction.hidden
    if (!diagram.hidden) diagram.src = asset
    directionsText.textContent = text + (missingSample ? " Choose another angle to use a sample photo." : "")
    if (cameraSource) {
      liveGuideSummary.textContent = "Guide"
      liveGuideSummary.setAttribute("aria-label", name(selected) + " guide")
      liveDiagram.hidden = !builtIn
      if (builtIn) liveDiagram.src = asset
      liveDirections.textContent = text
    }
  }

  function releasePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = undefined
  }

  function refreshShot() {
    releasePreview()
    preview.replaceChildren()
    const photo = draft.photos[selected]
    if (photo && camera.hidden) {
      const image = element("img")
      previewUrl = URL.createObjectURL(photo.blob)
      image.src = previewUrl
      image.alt = name(selected) + " photo"
      preview.append(image)
    }
    preview.hidden = !photo || !camera.hidden
    observationNotice.hidden = !photo || !photoObservations(draft, selected).length
    refreshInstructions()
    updateShotActions()
  }

  function refresh() {
    angleChoices.hidden = focusedCapture
    templateEditor.hidden = focusedCapture
    otherAngles.hidden = !focusedCapture
    continueToPhotos.hidden = focusedCapture
    refreshChoices()
    refreshQuality()
    renderTemplateEditor()
    refreshAngles()
    refreshShot()
    refreshRestores()
    refreshFooter()
  }

  function chooseAngle(view, focus) {
    if (processing || saving || selected === view) return
    if (cameraSource && ctx.demo && !sampleFor(view)) return
    cancelCountdown?.()
    selected = view
    shotStatus.textContent = ""
    if (cameraSource) {
      if (ctx.demo) setSamplePreview(cameraSource)
      showReference()
    }
    refreshAngles()
    refreshShot()
    refreshFooter()
    if (focus && cameraCapture) cameraCapture.focus({ preventScroll: true })
    else if (focus) focusReview()
  }

  function closeCamera(reviewSet = false) {
    stopCamera()
    if (reviewSet && lastPhotoChange && draft.photos[lastPhotoChange.view]) {
      chooseAngle(lastPhotoChange.view)
    }
    focusReview()
  }

  function focusReview() {
    const current = [...angleList.querySelectorAll("button")].find(node => node.dataset.view === selected)
    current?.focus({ preventScroll: true })
    // Leave the page alone when the angles are already in view.
    const box = angleSlot.getBoundingClientRect?.()
    if (!box || box.top < 0 || box.bottom > innerHeight / 2) shotPanel.scrollIntoView?.({ block: "start" })
  }

  function releaseReference() {
    if (referenceUrl) URL.revokeObjectURL(referenceUrl)
    referenceUrl = undefined
  }

  function stopCamera(switching = false) {
    cancelCountdown?.()
    if (shotStatus.textContent === CAMERA_PAUSED) shotStatus.textContent = ""
    clearTimeout(noticeTimer)
    cameraVersion += 1
    cameraEvents?.abort()
    cameraEvents = undefined
    if (video) {
      video.pause()
      video.srcObject = null
      video = undefined
    }
    stopTracks(stream)
    stream = undefined
    waitingForVideo = false
    releaseReference()
    if (sampleUrl) URL.revokeObjectURL(sampleUrl)
    sampleUrl = undefined
    cameraSource = cameraCapture = cameraAngle = referenceLayer = referenceControls = undefined
    camera.replaceChildren()
    liveGuide.ontoggle = null
    overlayTool = undefined
    camera.hidden = !switching
    if (!switching && viewfinder.open) {
      viewfinder.close()
      angleSlot.replaceChildren(angleList)
      if (working()) {
        refreshAngles()
        refreshShot()
      }
    }
    // Hiding the page also ends up here. Moving a focused button would lose keyboard focus.
    if (![shotStatus, recovery].every(node => shotFeedback.contains(node))) {
      shotFeedback.replaceChildren(shotStatus, recovery)
    }
    liveGuide.open = false
    preview.hidden = !draft.photos[selected]
    refreshInstructions()
    updateShotActions()
  }

  function setSamplePreview(image) {
    if (sampleUrl) URL.revokeObjectURL(sampleUrl)
    sampleUrl = URL.createObjectURL(sampleFor(selected).blob)
    image.src = sampleUrl
  }

  function showReference(opacityPercent = 0) {
    referenceOpacity = opacityPercent
    releaseReference()
    referenceLayer.replaceChildren()
    referenceControls.replaceChildren()
    const references = captureReferences(ctx.get(), draft, selected)
    if (draft.photos[selected]) references.unshift({ label: "Photo being replaced", session: draft })
    overlayTool.hidden = referenceControls.hidden = !references.length
    if (!references.length) {
      overlayTool.open = false
      return
    }
    const overlay = element("img")
    overlay.alt = ""
    const view = selected
    const chosen = Math.max(0, references.findIndex(ref =>
      ref.session.photos[view].id === chosenReferences.get(view)))
    overlay.className = "capture-reference"
    overlay.setAttribute("aria-hidden", "true")
    const options = selectOptions(references.map((reference, index) =>
      [String(index), reference.label + " · " + reference.session.date]))
    options.value = String(chosen)
    const opacity = element("input")
    opacity.type = "range"
    opacity.min = "0"
    opacity.max = "100"
    opacity.value = String(referenceOpacity)
    function renderOverlay() {
      opacity.setAttribute("aria-valuetext", referenceOpacity + "%")
      if (!referenceOpacity) {
        referenceLayer.replaceChildren()
        releaseReference()
        return
      }
      if (!referenceUrl) {
        const photo = references[Number(options.value)].session.photos[view]
        referenceUrl = URL.createObjectURL(photo.blob)
        overlay.src = referenceUrl
        referenceLayer.append(overlay)
      }
      overlay.style.opacity = String(referenceOpacity / 100)
    }
    options.addEventListener("change", () => {
      chosenReferences.set(view, references[Number(options.value)].session.photos[view].id)
      releaseReference()
      renderOverlay()
    })
    opacity.addEventListener("input", () => {
      referenceOpacity = Number(opacity.value)
      renderOverlay()
    })
    renderOverlay()
    referenceControls.append(field("Reference photo", options), field("Overlay opacity", opacity))
  }

  function showCameraControls(source) {
    cameraSource = source
    const frame = element("div", "", "capture-frame")
    referenceLayer = element("div", "", "capture-reference-layer")
    referenceControls = element("div", "", "capture-reference-controls")
    const guide = element("div", "", "capture-guide")
    guide.setAttribute("aria-hidden", "true")
    const imageArea = element("div", "", "capture-image-area")
    imageArea.append(guide)
    function fitGuide() {
      const width = source.videoWidth || source.naturalWidth
      const height = source.videoHeight || source.naturalHeight
      if (width && height) imageArea.style.setProperty("--ratio", String(width / height))
    }
    source.addEventListener(ctx.demo ? "load" : "resize", fitGuide)
    fitGuide()
    cameraAngle = element("strong")
    cameraAngle.setAttribute("aria-live", "polite")
    const countdown = element("div", "", "capture-countdown")
    countdown.setAttribute("role", "status")
    countdown.setAttribute("aria-atomic", "true")
    frame.dataset.lens = ctx.demo ? "sample" : facing
    frame.append(source, referenceLayer, imageArea, countdown, shotStatus)
    const timer = selectOptions([["0", "Off"], ["3", "3 seconds"], ["5", "5 seconds"], ["10", "10 seconds"]])
    timer.value = delay
    timer.dataset.delay = delay
    const lines = selectOptions([["outline", "Outline"], ["grid", "Grid"], ["none", "Off"]])
    lines.value = framing
    guide.dataset.framing = framing
    lines.addEventListener("change", () => {
      framing = lines.value
      guide.dataset.framing = framing
    })
    const take = () => {
      if (processing || saving || !working() || source !== cameraSource || document.visibilityState === "hidden") return
      if (!previewReady()) {
        shotStatus.textContent = CAMERA_PAUSED
        updateShotActions()
        return
      }
      void startPhoto(() => ctx.demo ? prepareImport(sampleFor(selected).blob) :
        prepareCapture(source, source.videoWidth, source.videoHeight, preferences.quality, events.signal))
    }
    const shutterLabel = () => delay === "0" ? "Take photo" : "Take in " + delay + "s"
    timer.addEventListener("change", () => {
      cancelCountdown?.()
      delay = timer.value
      timer.dataset.delay = delay
      capture.textContent = shutterLabel()
    })
    const capture = button(shutterLabel(), () => {
      liveGuide.open = overlayTool.open = false
      if (cancelCountdown) return cancelCountdown()
      if (processing || saving || !working() || source !== cameraSource) return
      let seconds = Number(delay)
      if (!seconds) return take()
      const interval = setInterval(tick, 1000)
      function reset() {
        clearInterval(interval)
        cancelCountdown = undefined
        countdown.textContent = ""
        capture.textContent = shutterLabel()
        capture.dataset.timing = "false"
      }
      function cancel() {
        reset()
        shotStatus.textContent = "Timer canceled."
      }
      function tick() {
        if (cancelCountdown !== cancel) return
        if (!working() || document.visibilityState === "hidden") return cancel()
        if (!seconds) {
          reset()
          take()
          return
        }
        countdown.textContent = seconds + "s"
        seconds--
      }
      cancelCountdown = cancel
      capture.textContent = "Cancel timer"
      capture.dataset.timing = "true"
      shotStatus.textContent = ""
      tick()
    }, "primary")
    cameraCapture = capture
    const close = button("Close camera", () => {
      stopCamera()
      openCamera.focus()
    }, "camera-close")
    close.setAttribute("aria-label", "Close camera")
    cameraCount = element("span")
    const heading = element("div", "", "camera-title")
    heading.append(cameraAngle, cameraCount)
    cameraDone = button("Done", () => closeCamera(true), "camera-done")
    const header = element("div", "", "camera-header")
    header.append(close, heading, cameraDone)

    cameraLibrary = button("Library", () => importPhoto.click(), "camera-library")
    // In the sample, the shutter already adds the sample picture.
    cameraLibrary.hidden = ctx.demo
    flip = button("Flip", () => void startCamera(facing), "camera-flip")
    flip.setAttribute("aria-label", "Switch camera")
    flip.hidden = ctx.demo
    const libraryIcon = element("span")
    libraryIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 5"/></svg>'
    const switchIcon = element("span")
    switchIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 0 1 16-5l1 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-1-2m0 5v-5h5"/><circle cx="12" cy="12" r="3"/></svg>'
    cameraLibrary.append(libraryIcon)
    flip.append(switchIcon)
    cameraSkip = button("Skip", () => {
      const nextAngle = nextUnfilledAngle()
      if (nextAngle) chooseAngle(nextAngle, true)
    }, "camera-skip")
    cameraSkip.setAttribute("aria-label", "Skip angle")
    const rail = element("div", "", "camera-rail")
    angleSlot.replaceChildren()
    rail.append(angleList, cameraSkip)
    const controls = element("div", "", "capture-camera-controls")
    capture.className = "camera-shutter"
    controls.append(cameraLibrary, capture, flip)
    const tools = element("div", "", "capture-camera-tools")
    overlayTool = element("details", "", "camera-overlay")
    overlayTool.append(element("summary", "Overlay"), referenceControls)
    for (const [tool, other] of [[liveGuide, overlayTool], [overlayTool, liveGuide]]) {
      tool.ontoggle = () => {
        if (tool.open) {
          cancelCountdown?.()
          other.open = false
        }
      }
    }
    tools.append(field("Timer", timer), field("Framing", lines), liveGuide, overlayTool)
    shotFeedback.replaceChildren()
    camera.append(header, frame, tools, rail, recovery, controls)
    showReference(referenceOpacity)
    refreshInstructions()
    refreshAngles()
    updateShotActions()
    if (!ctx.demo) {
      // Initial buffering should not hide a notice about a failed camera switch.
      let started = previewReady()
      const refreshVideo = event => {
        if (source !== cameraSource) return
        if (event.type === "waiting") waitingForVideo = true
        if (event.type === "playing" || event.type === "canplay") waitingForVideo = false
        const ready = previewReady()
        if (!ready || event.type === "mute" || event.type === "pause") cancelCountdown?.()
        if (ready) {
          started = true
          if (shotStatus.textContent === CAMERA_PAUSED) shotStatus.textContent = ""
        } else if (started && !processing) shotStatus.textContent = CAMERA_PAUSED
        updateShotActions()
        if (!capture.disabled && document.activeElement === close) capture.focus()
      }
      for (const event of ["loadeddata", "playing", "canplay", "waiting", "pause", "resize"]) {
        source.addEventListener(event, refreshVideo, { signal: cameraEvents.signal })
      }
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("mute", refreshVideo, { signal: cameraEvents.signal })
        track.addEventListener("unmute", refreshVideo, { signal: cameraEvents.signal })
      }
    }
    if (capture.disabled) close.focus()
    else capture.focus()
  }

  async function startCamera(previous, restore = false) {
    if (processing || saving || !working() || (!previous && !camera.hidden)) return
    if (!previous) referenceOpacity = 0
    stopCamera(true)
    const version = cameraVersion
    const current = () => working() && version === cameraVersion && document.visibilityState !== "hidden"
    preview.hidden = true
    diagram.hidden = true
    shotStatus.textContent = ""
    updateShotActions()
    if (!viewfinder.open) viewfinder.showModal()
    if (ctx.demo) {
      if (sampleFor(selected)) {
        const image = element("img")
        image.alt = "Sample camera preview"
        setSamplePreview(image)
        showCameraControls(image)
      } else stopCamera()
      return
    }
    const opening = element("p", previous ? "Switching camera…" : "Waiting for camera access…", "camera-opening")
    opening.setAttribute("role", "status")
    const cancel = button("Cancel", () => closeCamera(), "camera-cancel")
    camera.append(opening, cancel)
    cancel.focus()
    try {
      const result = await openLens({ edge: PHOTO_QUALITY[preferences.quality].edge, previous, current, restore })
      if (!result) return
      if (!current()) return stopTracks(result.stream)
      stream = result.stream
      facing = result.facing
      cameraEvents = new AbortController()
      const source = element("video")
      video = source
      source.muted = true
      source.playsInline = true
      source.autoplay = true
      source.setAttribute("aria-label", facing === "user" ? "Front camera preview, mirrored" : "Rear camera preview")
      source.srcObject = stream
      camera.replaceChildren()
      showCameraControls(source)
      shotStatus.textContent = result.notice
      const stopped = () => {
        if (!current()) return
        stopCamera()
        shotStatus.textContent = "The camera stopped. Reopen it or choose a photo."
        importPhoto.focus()
      }
      const once = { signal: cameraEvents.signal, once: true }
      source.addEventListener("error", stopped, once)
      for (const track of stream.getVideoTracks()) track.addEventListener("ended", stopped, once)
      try {
        await source.play()
      } catch (error) {
        // Some devices grant the new stream but cannot start playback.
        if (current() && previous && facing !== previous && !restore && !permissionDenied(error)) {
          return startCamera(previous, true)
        }
        throw error
      }
      if (current()) rememberLens(facing)
    } catch (error) {
      if (!current()) return
      stopCamera()
      shotStatus.textContent = lensError(error)
      importPhoto.focus()
    }
  }

  function startPhoto(prepare) {
    if (processing || saving || !working()) return Promise.resolve(false)
    const task = addPhoto(prepare)
    photoTask = task
    void task.finally(() => { if (photoTask === task) photoTask = undefined })
    return task
  }

  function editingDetails() {
    return document.activeElement === date || detailsPanel.contains(document.activeElement)
  }

  function finishShot(shot) {
    if (selected === shot.view && draft.photos[shot.view]?.id === shot.id) {
      const following = nextUnfilledAngle()
      // Keep a single imported photo in view for review. A batch has
      // already been reviewed, so it can advance like the camera.
      if ((cameraSource || shot.imported) && following && !focusedCapture) {
        selected = following
        if (cameraSource) {
          if (ctx.demo) setSamplePreview(cameraSource)
          showReference()
        }
      } else {
        stopCamera()
      }
      refresh()
      if (cameraCapture) cameraCapture.focus({ preventScroll: true })
      else if (!editingDetails()) focusReview()
    }
    const notice = shot.imported ?
      "Added to draft · " + shot.imported.map(name).join(", ") + "." :
      (cameraSource ? name(shot.view) + " photo saved to draft. " : "") + (shot.hint ?? "")
    shotStatus.textContent = notice
    clearTimeout(noticeTimer)
    if (cameraSource) noticeTimer = setTimeout(() => {
      if (shotStatus.textContent === notice) shotStatus.textContent = ""
    }, 3600)
  }

  function takePhotoObservations(view) {
    const observations = photoObservations(draft, view)
    if (observations.length) {
      draft.observations = draft.observations.filter(item => !observations.includes(item))
      if (!draft.observations.length) delete draft.observations
    }
    return observations
  }

  async function addPhoto(prepare) {
    const view = selected
    if (!draft.photos[view] && Object.keys(draft.photos).length >= MAX_VIEWS) {
      shotStatus.textContent = "Remove a photo before adding another angle."
      return false
    }
    processing = true
    blockedControls()
    shotStatus.textContent = "Preparing photo…"
    let shot
    let saved = false
    try {
      const prepared = await prepare()
      if (!working()) return false
      if (!prepared) {
        shotStatus.textContent = "Import canceled."
        return false
      }
      const { blob, hint, batch, batchDate } = prepared
      if (batch) {
        const imported = batch.map(item => item.view)
        const available = allAngles().filter(angle => !draft.photos[angle])
        if (new Set(imported).size !== imported.length || imported.some(angle => !available.includes(angle))) {
          shotStatus.textContent = "The available angles changed. Choose the photos again."
          return false
        }
        const additions = batch.map(item => [item.view, { id: uid(), blob: item.blob }])
        Object.assign(draft.photos, Object.fromEntries(additions))
        selected = imported[0]
        lastPhotoChange = { view: selected, imported, previousDate: draft.date, observations: [], hint: batch[0].hint }
        date.value = draft.date = batchDate
        shot = { view: selected, id: draft.photos[selected].id, imported }
        shotStatus.textContent = "Saving selected photos…"
      } else {
        const previous = draft.photos[view]
        const id = uid()
        lastPhotoChange = { view, previous, hint, observations: takePhotoObservations(view) }
        shot = { view, id, hint }
        draft.photos[view] = { id, blob }
        shotStatus.textContent = "Saving " + name(view) + " photo…"
      }
      pendingShot = undefined
      saved = await updateDraft()
      return saved
    } catch (error) {
      if (working()) {
        shotStatus.textContent = error?.code === "PHOTO_TOO_LARGE" ? error.message :
          "Could not prepare this photo. Try a JPEG or PNG from your library."
      }
      return false
    } finally {
      processing = false
      if (working()) {
        blockedControls()
        if (saved) finishShot(shot)
        else if (shot) {
          stopCamera()
          refresh()
          const warning = shot.imported ? "Selected photos are waiting to be saved." :
            name(shot.view) + " photo is waiting to be saved."
          pendingShot = { ...shot, warning }
          shotStatus.textContent = warning
          if (!editingDetails()) retry.focus()
        } else if (!editingDetails()) (cameraCapture ?? importPhoto).focus()
      }
    }
  }

  function finalize(operation) {
    if (saving || processing || !working()) return
    const task = operation()
    finalization = task
    void task.finally(() => { if (finalization === task) finalization = undefined })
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
    const invalid = eventFields.flatMap(({ day, note }) => [day, note]).find(input => !input.validity.valid)
    if (invalid) {
      detailsPanel.open = eventEditor.open = true
      invalid.reportValidity()
      return false
    }
    return true
  }

  async function saveSession(reviewAfterSave = false) {
    cancelCountdown?.()
    if (!validateDetails() || !Object.keys(draft.photos).length) return false
    draft.date = date.value
    clearTimeout(writeTimer)
    stopCamera()
    saving = true
    blockedControls()
    draftMessage(original ? "Saving changes…" : "Saving check-in…")
    const snapshot = copySession(draft)
    if (snapshot.events) snapshot.events = snapshot.events.map(event => eventFor(event, snapshot))
    const changes = preferenceSnapshot()
    // Hold the check-in and choice the person saw while the write runs.
    const joining = day && copySession(day)
    const keep = keepDetails.value
    const savedId = joining?.id ?? draft.id
    try {
      await ctx.update(nextJournal => joining ? commitToDay(nextJournal, snapshot, original, changes, joining, keep) :
        commitCapture(nextJournal, snapshot, original, changes))
      persisted = revision
      finished = true
      if (working()) {
        if (!departureWaitingForFinalization && !returnToAI && !reviewAfterSave) {
          ctx.go("journal", { savedId })
          return true
        }
        ctx.notify(ctx.demo ? "Sample check-in saved." : original ? "Changes saved." : "Check-in saved.")
        if (!departureWaitingForFinalization) {
          if (returnToAI) {
            const sessionIds = [...new Set([...(returnToAI.sessionIds ?? []), savedId])]
            const saved = ctx.get().sessions
            if (sessionIds.every(id => saved.some(row => row.id === id && row.photos[target]))) {
              ctx.go("ai", { ...returnToAI, sessionIds })
            } else {
              ctx.notify("Check-in saved. Choose matching photos again to start an AI review.")
              ctx.go("journal", { sessionId: savedId })
            }
          } else {
            ctx.go("ai", { sessionIds: [savedId], views: Object.keys(draft.photos) })
          }
        }
      }
      return true
    } catch (error) {
      if (working()) draftMessage(errorText(error, "Could not save. Your draft is still open."), persisted < revision)
      return false
    } finally {
      saving = false
      if (working()) blockedControls()
    }
  }

  async function discardDraft() {
    clearTimeout(writeTimer)
    stopCamera()
    saving = true
    blockedControls()
    const changes = preferenceSnapshot()
    try {
      await ctx.update(nextJournal => {
        if (nextJournal.draft?.id === draft.id) nextJournal.draft = null
        writePreferences(nextJournal, changes)
      })
      persisted = revision
      finished = true
      if (working()) {
        ctx.notify(original ? "Changes discarded." : "Draft discarded.")
        if (!departureWaitingForFinalization) ctx.go("journal")
      }
      return true
    } catch (error) {
      if (working()) draftMessage(errorText(error, "Could not discard the draft. Try again."), persisted < revision)
      return false
    } finally {
      saving = false
      if (working()) blockedControls()
    }
  }

  const listenerOptions = { signal: events.signal }
  fileInput.addEventListener("cancel", () => { filePicker = undefined }, listenerOptions)
  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files ?? [])
    fileInput.value = ""
    // Assistive tools can set files without opening the picker first.
    const view = filePicker?.view ?? selected
    filePicker = undefined
    if (ctx.demo || !working() || processing || saving || !files.length || view !== selected) return
    if (files.length === 1) {
      void startPhoto(() => prepareSingleImport(files[0]))
      return
    }
    if (!fileInput.multiple || files.length > MAX_VIEWS) {
      shotStatus.textContent = fileInput.multiple ? "Choose up to " + MAX_VIEWS + " photos at a time." :
        "Choose one photo for this angle."
      importPhoto.focus()
      return
    }
    reviewImports({
      dialog: importDialog, files, date: date.value,
      angles: new Map(allAngles().filter(view => !draft.photos[view]).map(view => [view, name(view)])),
      existing: Object.entries(draft.photos).map(([view, photo]) => ({ label: name(view), blob: photo.blob })),
      prepare: prepareForReview, signal: events.signal,
      accept: (batch, batchDate) => void startPhoto(() => ({ batch, batchDate }))
    })
  }, listenerOptions)
  quality.addEventListener("change", () => {
    if (processing || saving || !working() || !Object.hasOwn(PHOTO_QUALITY, quality.value)) return
    if (quality.value === preferences.quality) return
    preferences.quality = quality.value
    refreshQuality()
    qualityRevision = ++revision
    void persistDraft()
  }, listenerOptions)
  function updateDate(event) {
    if (lastPhotoChange?.imported) delete lastPhotoChange.previousDate
    if (!date.validity.valid || draft.date === date.value) {
      refreshFooter()
      if (event.type === "change" && writeTimer) void persistDraft()
      return
    }
    draft.date = date.value
    // Events without their own date follow the check-in.
    eventFields.forEach(({ day }, index) => {
      if (draft.date > day.max) day.max = draft.date
      if (draft.date < day.min) day.min = draft.date
      if (!hasOwnDate(draft.events[index])) day.value = draft.date
    })
    if (cameraSource) showReference()
    updateDraft({ delayed: event.type === "input" })
  }
  date.addEventListener("input", updateDate, listenerOptions)
  addToDayInput.addEventListener("change", () => {
    addToDay = addToDayInput.checked
    refreshFooter()
  }, listenerOptions)
  keepDetails.addEventListener("change", refreshFooter, listenerOptions)
  date.addEventListener("change", updateDate, listenerOptions)
  condition.addEventListener("change", () => {
    draft.condition = condition.value
    updateDraft()
  }, listenerOptions)
  notes.addEventListener("input", () => {
    draft.notes = notes.value
    updateDraft({ delayed: true })
  }, listenerOptions)
  notes.addEventListener("change", () => {
    if (writeTimer) void persistDraft()
  }, listenerOptions)
  detailsPanel.addEventListener("toggle", () => {
    refreshFooter()
    // The save bar can cover the fields that were just opened.
    const crowded = detailsPanel.getBoundingClientRect?.().top > innerHeight / 2
    // Wait out a double tap so the second one cannot land on a save button.
    if (detailsPanel.open && crowded) setTimeout(() => {
      if (working() && detailsPanel.open && !detailsBody.contains(document.activeElement)) {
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
    finalize(() => saveSession())
  }, listenerOptions)
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && cancelImport) {
      event.preventDefault()
      cancelImport()
    } else if (event.key === "Escape" && cancelCountdown) {
      event.preventDefault()
      cancelCountdown()
      cameraCapture.focus()
    }
  }, listenerOptions)
  document.addEventListener("focusin", event => {
    if (cancelCountdown && !camera.contains(event.target)) cancelCountdown()
  }, listenerOptions)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      stopCamera()
      if (writeTimer) void persistDraft()
    }
  }, listenerOptions)

  stopCamera()
  refresh()
  if (journal.draft) draftMessage("Draft restored.")
  const unregister = ctx.beforeLeave?.(beforeLeave)

  return () => {
    if (!active) return
    active = false
    if (typeof unregister === "function") unregister()
    if (!finished && writeTimer && revision > persisted && !saving) void persistDraft()
    clearTimeout(writeTimer)
    events.abort()
    cancelImport?.()
    stopCamera()
    releasePreview()
    root.classList.remove("capture")
    root.replaceChildren()
  }
}
