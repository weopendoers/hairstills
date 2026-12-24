import { VIEWS, TEMPLATES, labels, sorted, today, uid } from "./shared.mjs"

const MAX_VIEWS = 16
const MAX_JPEG_BYTES = 4 * 1024 * 1024
const MIN_CAPTURE_EDGE = 1600
const PREVIEW_EDGE = 1024
const PHOTO_QUALITY = {
  compact: { label: "Compact", edge: 1600, jpeg: 0.86 },
  balanced: { label: "Balanced", edge: 2560, jpeg: 0.9 },
  detail: { label: "Detail", edge: 3200, jpeg: 0.92 }
}

function captureQuality(value) {
  return Object.hasOwn(PHOTO_QUALITY, value) ? value : "balanced"
}

const directions = {
  front: "Face the camera and hold your hair gently away from your hairline.",
  top: "Aim straight down at the top of your head.",
  crown: "Aim down from behind so your crown and natural whorl are visible.",
  back: "Hold the camera level with the back of your head.",
  "left-temple": "Frame the left corner of your hairline from your own left side.",
  "right-temple": "Frame the right corner of your hairline from your own right side.",
  "left-side": "Photograph your left profile, including the hair above your ear.",
  "right-side": "Photograph your right profile, including the hair above your ear.",
  part: "Make the same part as your last check-in and photograph it from above.",
  scalp: "Frame the same area of scalp in similar light.",
  ends: "Frame a small section of your hair ends in even light."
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
  return { ...session, photos: { ...session.photos } }
}

function assertDraftOwner(journal, session, editSource) {
  if (journal.draft && journal.draft.id !== session.id) {
    throw new Error("Another draft is open. Return to Capture to resume it.")
  }
  if (!editSource) return -1
  const index = journal.sessions.findIndex(item => item.id === session.id)
  if (index === -1) throw new Error("This check-in was deleted. The edit could not be saved.")
  const latest = journal.sessions[index]
  if (latest.id !== editSource.id || latest.created !== editSource.created ||
      sessionDetailsChanged(latest, editSource) ||
      Object.keys(latest.photos).length !== Object.keys(editSource.photos).length ||
      Object.entries(latest.photos).some(([view, photo]) => editSource.photos[view]?.id !== photo.id)) {
    throw new Error("This check-in changed. Reopen it before editing.")
  }
  return index
}

function sessionDetailsChanged(first, second) {
  return first.date !== second.date ||
    first.condition !== second.condition ||
    first.notes !== second.notes
}

function writePreferences(journal, preferences) {
  if (preferences) Object.assign(journal.prefs, preferences)
}

function copyWithCurrentPhotos(journal, session, index) {
  const copy = copySession(session)
  const savedPhotos = journal.sessions[index]?.photos
  const draftPhotos = journal.draft?.id === session.id ? journal.draft.photos : undefined
  for (const [view, photo] of Object.entries(copy.photos)) {
    const current = savedPhotos?.[view]?.id === photo.id ? savedPhotos[view] : draftPhotos?.[view]
    if (current?.id === photo.id) copy.photos[view] = current
  }
  return copy
}

export function saveCaptureDraft(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  journal.draft = copyWithCurrentPhotos(journal, session, index)
  writePreferences(journal, preferences)
}

function obsoleteReports(journal, original, updated) {
  const replacedIds = new Set(Object.entries(original.photos)
    .filter(([view, photo]) => updated.photos[view]?.id !== photo.id)
    .map(([, photo]) => photo.id))
  const detailsChanged = original.date !== updated.date || original.condition !== updated.condition
  return journal.reports.filter(report =>
    (detailsChanged && report.sessionIds.includes(original.id)) ||
    report.photoIds.some(id => replacedIds.has(id)))
}

export function commitCapture(journal, session, editSource, preferences) {
  const index = assertDraftOwner(journal, session, editSource)
  if (!Object.keys(session.photos).length) throw new Error("Add a photo before saving.")
  if (index < 0) {
    if (journal.sessions.some(item => item.id === session.id)) {
      throw new Error("This check-in was already saved.")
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

export function captureReferences(journal, session, view) {
  const earlier = sorted(journal).find(item =>
    item.id !== session.id && item.photos[view] &&
    (item.date < session.date || (item.date === session.date && item.created < session.created)))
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

async function canvasJpeg(canvas, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality))
  if (blob?.type !== "image/jpeg" || !blob.size) throw new Error("This photo could not be saved as a JPEG.")
  return blob
}

function releaseCanvas(canvas) {
  canvas.width = 0
  canvas.height = 0
}

export async function encodeCaptureJpeg(source, width, height, choice = "balanced") {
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
      const blob = await canvasJpeg(frame, quality)
      if (blob.size <= MAX_JPEG_BYTES) return blob
    }
    for (let next = edge; next > floor;) {
      next = Math.max(floor, Math.floor(next * 0.85))
      smaller ??= element("canvas")
      resizeFrame(smaller, frame, frame.width, frame.height, next)
      const blob = await canvasJpeg(smaller, 0.82)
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

export function makePreview(blob) {
  return withDecodedPhoto(blob, async (source, width, height) => {
    if (Math.max(width, height) <= PREVIEW_EDGE) return blob
    const canvas = element("canvas")
    try {
      resizeFrame(canvas, source, width, height, PREVIEW_EDGE)
      return await canvasJpeg(canvas, 0.84)
    } finally {
      releaseCanvas(canvas)
    }
  })
}

async function prepareCapture(source, width, height, quality) {
  const blob = await encodeCaptureJpeg(source, width, height, quality)
  return { blob, small: Math.max(width, height) < MIN_CAPTURE_EDGE }
}

function errorText(error, fallback) {
  return error?.code === "CONFLICT" ? "This journal changed in another tab. Reopen the journal and try again." :
    error instanceof Error && error.name === "Error" && error.message ? error.message : fallback
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop())
}

function mountUnavailableEdit(root, ctx, lockedByDraft) {
  const panel = element("section", "", "panel stack capture")
  root.append(element("h1", "Edit check-in"), panel)
  if (lockedByDraft) {
    panel.append(
      element("p", "Finish your current draft before editing this check-in."),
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
  const original = journal.sessions.find(session => session.id === (requestedId ?? journal.draft?.id))
  if (requestedId && (!original || (journal.draft && journal.draft.id !== requestedId))) {
    return mountUnavailableEdit(root, ctx, Boolean(original))
  }
  const draft = journal.draft ? copySession(journal.draft) : original ? copySession(original) : {
    id: uid(), date: today(), created: Date.now(), notes: "", condition: "unknown", photos: {}
  }
  const preferences = {
    views: (journal.prefs.views.length ? journal.prefs.views : TEMPLATES.Standard).slice(0, MAX_VIEWS),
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
  let cameraEvents
  let cameraVersion = 0
  let countdown
  let previewUrl
  const cameraUrls = new Set()
  let timerSeconds = 3
  let referenceOpacity = 35
  let customMode = false

  const name = view => labels({ prefs: preferences })[view] ?? view
  function allAngles() {
    const photographed = Object.keys(draft.photos)
    const available = preferences.views.filter(view => !draft.photos[view])
      .slice(0, MAX_VIEWS - photographed.length)
    const visible = new Set([...photographed, ...available])
    return [...new Set([...preferences.views.filter(view => visible.has(view)), ...photographed])]
  }
  let selected = allAngles().find(view => !draft.photos[view]) ?? allAngles()[0]

  root.classList.add("capture")
  const title = element("h1", original ? "Edit check-in" : "New check-in")
  const form = element("form", "", "capture-layout")
  form.noValidate = true
  const anglePanel = element("section", "", "panel capture-angles")
  const shotPanel = element("section", "", "panel capture-shot")
  const detailsPanel = element("section", "", "panel capture-details")
  const footer = element("div", "", "capture-footer")
  const feedback = element("p", "", "capture-status")
  feedback.setAttribute("role", "status")
  const retry = button("Retry draft save", () => void persistDraft(), "quiet")
  retry.hidden = true
  root.append(title)
  if (ctx.demo) root.append(element("p", "Try a check-in with sample photos.", "hint capture-demo"))
  root.append(form)
  form.append(anglePanel, shotPanel, detailsPanel, footer)

  const angleHeading = element("h2", "Angles")
  const template = selectOptions([
    ...Object.entries(TEMPLATES).map(([key, views]) => [key, key + " · " + views.length + " angles"]),
    ["Custom", "Custom"]
  ])
  const templateEditor = element("details", "", "capture-template-editor")
  const templateContent = element("div", "", "capture-template-content")
  const angleList = element("ul", "", "capture-angle-list")
  const progress = element("p", "", "hint capture-progress")
  templateEditor.append(element("summary", "Customize angles"), templateContent)
  anglePanel.append(angleHeading, field("Template", template), templateEditor, angleList, progress)

  const shotHeading = element("h2")
  shotHeading.tabIndex = -1
  const directionsText = element("p", "", "hint")
  const preview = element("div", "", "capture-preview")
  const camera = element("div", "", "capture-camera")
  const actions = element("div", "", "capture-actions")
  const shotStatus = element("p", "", "capture-status")
  shotStatus.setAttribute("role", "status")
  const quality = selectOptions(Object.entries(PHOTO_QUALITY).map(([id, preset]) =>
    [id, preset.label + " · up to " + preset.edge.toLocaleString("en-US") + " px"]))
  quality.value = preferences.quality
  const qualityHint = element("p",
    "Applies only to photos you add or retake. The long edge can be smaller because of the source photo or the 4 MiB limit.",
    "hint")
  qualityHint.id = "capture-quality-hint"
  quality.setAttribute("aria-describedby", qualityHint.id)
  const qualityOptions = element("details", "", "capture-quality")
  const qualityFields = element("div", "", "capture-quality-fields")
  qualityFields.append(field("Size for new photos", quality), qualityHint)
  qualityOptions.append(element("summary", "Photo quality"), qualityFields)
  const fileInput = element("input")
  fileInput.type = "file"
  fileInput.accept = "image/*"
  fileInput.hidden = true
  const openCamera = button(ctx.demo ? "Try camera" : "Use camera", () => void startCamera(), "primary")
  const importPhoto = button(ctx.demo ? "Add sample photo" : "Choose photo", () => {
    if (processing || saving) return
    if (ctx.demo) {
      const sample = sampleFor(selected)
      if (sample) void startPhoto(() => prepareImport(sample.blob))
      return
    }
    fileInput.click()
  })
  const remove = button("Remove photo", () => {
    if (processing || saving || !draft.photos[selected]) return
    stopCamera()
    delete draft.photos[selected]
    if (!allAngles().includes(selected)) selected = allAngles()[0]
    updateDraft()
    refresh()
    shotStatus.textContent = "Photo removed from draft."
    (openCamera.disabled ? importPhoto : openCamera).focus()
  }, "quiet")
  const next = button("Skip angle", () => {
    const nextAngle = nextUnfilledAngle()
    if (nextAngle) chooseAngle(nextAngle, true)
    else date.focus()
  }, "quiet")
  actions.append(openCamera, importPhoto, remove, next)
  shotPanel.append(shotHeading, directionsText, preview, camera, actions, shotStatus, qualityOptions)
  if (!ctx.demo) shotPanel.append(fileInput)

  const date = element("input")
  date.type = "date"
  date.required = true
  date.min = "0001-01-01"
  date.max = "9999-12-31"
  date.value = draft.date
  const condition = selectOptions([
    ["unknown", "Not recorded"], ["dry", "Dry"], ["damp", "Damp"], ["wet", "Wet"]
  ])
  condition.value = draft.condition
  const notes = element("textarea")
  notes.rows = 3
  notes.maxLength = 2000
  notes.value = draft.notes
  detailsPanel.append(
    element("h2", "Check-in details"),
    field("Date", date),
    field("Hair condition", condition),
    field("Notes (optional)", notes)
  )

  const impact = element("p", "", "hint capture-impact")
  const save = element("button", original ? "Save changes" : "Save check-in", "primary")
  save.type = "submit"
  const discard = element("details", "", "capture-discard")
  const discardConfirmation = element("div", "", "capture-discard-confirmation")
  discardConfirmation.append(
    element("p", original ? "Your saved check-in will stay as it is." : "Photos and notes in this draft will be deleted."),
    button(original ? "Discard changes" : "Discard draft", () => finalize(discardDraft), "danger")
  )
  discard.append(element("summary", original ? "Discard changes" : "Discard draft"), discardConfirmation)
  footer.append(impact, feedback, retry, save, discard)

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

  function prepareImport(blob) {
    return withDecodedPhoto(blob, (source, width, height) =>
      prepareCapture(source, width, height, preferences.quality), events.signal)
  }

  function draftMessage(message, allowRetry = false) {
    feedback.textContent = message
    retry.hidden = !allowRetry
  }

  function persistDraft() {
    clearTimeout(writeTimer)
    writeTimer = undefined
    const version = revision
    const snapshot = draftRevision > persisted ? copySession(draft) : undefined
    const changes = preferenceSnapshot()
    retry.textContent = snapshot ? "Retry draft save" : "Retry saving photo quality"
    if (working()) draftMessage(snapshot ? "Saving draft…" : "Saving photo quality…")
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
        if (working() && version === revision && !saving) {
          draftMessage(snapshot ? (ctx.demo ? "Draft saved for this demo." : "Draft saved on this device.") :
            "Photo quality saved.")
        }
      } catch (error) {
        if (working() && version === revision && !saving) {
          const fallback = snapshot ? "Draft could not be saved. Retry before leaving." :
            "Photo quality could not be saved. Retry before leaving."
          draftMessage(errorText(error, fallback), true)
        }
      }
    })()
    draftWrite = { version, promise }
    return promise
  }

  async function beforeLeave() {
    if (finished || !working()) return true
    if (finalization) {
      departureWaitingForFinalization = true
      try {
        if (!await finalization) return false
      } finally {
        departureWaitingForFinalization = false
      }
    }
    if (photoTask && !await photoTask) return false
    while (working() && !finished && persisted < revision) {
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

  function updateDraft({ delayed = false, changedPreferences = false } = {}) {
    revision += 1
    draftRevision = revision
    if (changedPreferences) preferenceRevision = revision
    clearTimeout(writeTimer)
    if (delayed) {
      draftMessage("Draft has unsaved changes.")
      writeTimer = setTimeout(() => void persistDraft(), 250)
    } else {
      void persistDraft()
    }
    refreshFooter()
  }

  function refreshFooter() {
    const count = Object.keys(draft.photos).length
    const affected = original ? obsoleteReports(ctx.get(), original, draft).length : 0
    impact.textContent = count === 0 ? "Add at least one photo to save your check-in." :
      affected === 1 ? "Saving these changes will remove 1 saved report that used the earlier check-in." :
        affected > 1 ? "Saving these changes will remove " + affected + " saved reports that used the earlier check-in." : ""
    impact.hidden = !impact.textContent
    save.disabled = saving || processing || !count
    discard.hidden = !original && draftRevision === 0 && !journal.draft
  }

  function blockedControls() {
    template.disabled = saving || processing
    date.disabled = saving
    condition.disabled = saving
    notes.disabled = saving
    const busy = processing || saving
    quality.disabled = busy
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
    preferences.views = views
    if (!allAngles().includes(selected)) {
      stopCamera()
      selected = allAngles()[0]
    }
    updateDraft({ changedPreferences: true })
    refresh()
    if (focusLabel) focusTemplateControl(focusLabel)
  }

  function renderTemplateEditor() {
    const matching = Object.entries(TEMPLATES).find(([, views]) =>
      views.length === preferences.views.length &&
      views.every((view, index) => view === preferences.views[index]))
    template.value = customMode ? "Custom" : matching?.[0] ?? "Custom"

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
      const detach = button("Remove", () => {
        setViews(preferences.views.filter(item => item !== view))
        templateEditor.querySelector("summary").focus()
      }, "quiet")
      up.setAttribute("aria-label", "Move up " + name(view))
      down.setAttribute("aria-label", "Move down " + name(view))
      detach.setAttribute("aria-label", "Remove " + name(view) + " from template")
      up.disabled = index === 0
      down.disabled = index === preferences.views.length - 1
      detach.disabled = preferences.views.length === 1
      controls.append(up, down)
      if (view.startsWith("custom-")) {
        const rename = button("Rename", () => {
          nameInput.value = name(view)
          nameInput.dataset.rename = view
          nameInputLabel.textContent = "Angle name"
          addCustom.textContent = "Save name"
          cancelRename.hidden = false
          nameInput.focus()
        }, "quiet")
        rename.setAttribute("aria-label", "Rename " + name(view))
        controls.append(rename)
      }
      controls.append(detach)
      line.append(description, controls)
      list.append(line)
    })

    const addable = Object.keys(labels({ prefs: preferences })).filter(view => !preferences.views.includes(view))
    const addList = selectOptions([["", "Choose an angle"], ...addable.map(view => [view, name(view)])])
    const addExisting = button("Add angle", () => {
      if (!addList.value || allAngles().length >= MAX_VIEWS && !draft.photos[addList.value]) return
      setViews([...preferences.views, addList.value])
      templateContent.querySelector("select")?.focus()
    })
    addExisting.disabled = true
    addList.addEventListener("change", () => {
      addExisting.disabled = !addList.value || allAngles().length >= MAX_VIEWS && !draft.photos[addList.value]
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
        setViews(preferences.views, "Rename " + label)
      } else if (allAngles().length < MAX_VIEWS) {
        const view = { id: "custom-" + uid(), label }
        preferences.custom.push(view)
        setViews([...preferences.views, view.id], "Rename " + label)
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
    const addRow = element("div", "", "capture-config-row")
    addRow.append(field("Available angles", addList), addExisting)
    const customRow = element("div", "", "capture-config-row")
    customRow.append(customField, addCustom, cancelRename)
    templateContent.replaceChildren(list, addRow, customRow, problem)
  }

  function refreshAngles() {
    angleList.replaceChildren()
    for (const view of allAngles()) {
      const item = element("li")
      const control = button(name(view), () => chooseAngle(view, true))
      control.dataset.view = view
      control.setAttribute("aria-pressed", String(view === selected))
      control.disabled = processing || saving
      if (draft.photos[view]) {
        control.classList.add("capture-angle-filled")
        control.setAttribute("aria-label", name(view) + ", photo added")
      }
      item.append(control)
      angleList.append(item)
    }
    const count = Object.keys(draft.photos).length
    progress.textContent = count + " of " + allAngles().length + " angles photographed"
  }

  function sampleFor(view) {
    return sorted(journal).find(session => session.photos[view])?.photos[view]
  }

  function nextUnfilledAngle() {
    const angles = allAngles()
    const index = angles.indexOf(selected)
    const otherAngles = [...angles.slice(index + 1), ...angles.slice(0, index)]
    return otherAngles.find(view => !draft.photos[view])
  }

  function updateShotActions() {
    const sampleMissing = ctx.demo && !sampleFor(selected)
    const busy = saving || processing
    openCamera.disabled = busy || sampleMissing
    importPhoto.disabled = busy || sampleMissing
    openCamera.hidden = !camera.hidden
    openCamera.textContent = ctx.demo ? "Try camera" :
      draft.photos[selected] ? "Retake with camera" : "Use camera"
    importPhoto.textContent = ctx.demo ? "Add sample photo" :
      draft.photos[selected] ? "Replace from library" : "Choose photo"
    remove.disabled = busy
    remove.hidden = !draft.photos[selected]
    next.disabled = busy
    next.textContent = !nextUnfilledAngle() ? "Check-in details" :
      draft.photos[selected] ? "Next angle" : "Skip angle"
    shotHeading.textContent = name(selected)
  }

  function refreshShot() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = undefined
    preview.replaceChildren()
    const photo = draft.photos[selected]
    if (photo) {
      previewUrl = URL.createObjectURL(photo.blob)
      const image = element("img")
      image.src = previewUrl
      image.alt = name(selected) + " photo"
      preview.append(image)
    }
    preview.hidden = !photo || !camera.hidden
    directionsText.textContent = ctx.demo && !sampleFor(selected) ? "Choose another angle to see a sample photo." :
      directions[selected] ?? "Try to repeat the same framing and light at your next check-in."
    updateShotActions()
  }

  function refresh() {
    renderTemplateEditor()
    refreshAngles()
    refreshShot()
    refreshFooter()
  }

  function chooseAngle(view, focus) {
    if (processing || saving || selected === view) return
    stopCamera()
    selected = view
    shotStatus.textContent = ""
    refreshAngles()
    refreshShot()
    if (focus) shotHeading.focus()
  }

  function stopCamera() {
    cameraVersion += 1
    cameraEvents?.abort()
    cameraEvents = undefined
    clearInterval(countdown)
    countdown = undefined
    if (video) {
      video.pause()
      video.srcObject = null
      video = undefined
    }
    stopTracks(stream)
    stream = undefined
    for (const url of cameraUrls) URL.revokeObjectURL(url)
    cameraUrls.clear()
    camera.replaceChildren()
    camera.hidden = true
    preview.hidden = !draft.photos[selected]
    updateShotActions()
  }

  function cameraImage(blob, alt) {
    const image = element("img")
    const url = URL.createObjectURL(blob)
    cameraUrls.add(url)
    image.alt = alt
    image.src = url
    return image
  }

  function showReference(frame) {
    const references = captureReferences(ctx.get(), draft, selected)
    if (!references.length) return
    const overlay = cameraImage(references[0].session.photos[selected].blob, "")
    overlay.className = "capture-reference"
    overlay.setAttribute("aria-hidden", "true")
    const options = selectOptions(references.map((reference, index) =>
      [String(index), reference.label + " · " + reference.session.date]))
    const opacity = element("input")
    opacity.type = "range"
    opacity.min = "0"
    opacity.max = "100"
    opacity.value = String(referenceOpacity)
    opacity.setAttribute("aria-valuetext", referenceOpacity + "%")
    overlay.style.opacity = String(referenceOpacity / 100)
    options.addEventListener("change", () => {
      const reference = references[Number(options.value)]
      const previous = overlay.src
      const url = URL.createObjectURL(reference.session.photos[selected].blob)
      overlay.src = url
      cameraUrls.add(url)
      cameraUrls.delete(previous)
      URL.revokeObjectURL(previous)
    })
    opacity.addEventListener("input", () => {
      referenceOpacity = Number(opacity.value)
      opacity.setAttribute("aria-valuetext", referenceOpacity + "%")
      overlay.style.opacity = String(referenceOpacity / 100)
    })
    frame.append(overlay)
    const controls = element("div", "", "capture-reference-controls")
    controls.append(field("Reference photo", options), field("Overlay opacity", opacity))
    camera.append(controls)
  }

  function showCameraControls(source) {
    const frame = element("div", "", "capture-frame")
    const timerDisplay = element("p", "", "capture-countdown")
    timerDisplay.setAttribute("role", "status")
    timerDisplay.hidden = true
    frame.append(source, element("div", "", "capture-guide"))
    camera.append(frame)
    showReference(frame)
    frame.append(timerDisplay)

    const timer = selectOptions([["0", "Off"], ["3", "3 seconds"], ["5", "5 seconds"]])
    timer.value = String(timerSeconds)
    timer.addEventListener("change", () => { timerSeconds = Number(timer.value) })
    const capture = button("Take photo", () => {
      if (processing || saving || (!ctx.demo && source.readyState < 2)) return
      if (countdown !== undefined) {
        clearInterval(countdown)
        countdown = undefined
        timerDisplay.hidden = true
        capture.textContent = "Take photo"
        return
      }
      function take() {
        clearInterval(countdown)
        countdown = undefined
        timerDisplay.hidden = true
        capture.textContent = "Take photo"
        capture.disabled = true
        void startPhoto(() => ctx.demo ? prepareImport(sampleFor(selected).blob) :
          prepareCapture(source, source.videoWidth, source.videoHeight, preferences.quality)).finally(() => {
          capture.disabled = false
        })
      }
      if (!timerSeconds) {
        take()
        return
      }
      const end = Date.now() + timerSeconds * 1000
      timerDisplay.textContent = String(timerSeconds)
      timerDisplay.hidden = false
      capture.textContent = "Cancel timer"
      countdown = setInterval(() => {
        const seconds = Math.ceil((end - Date.now()) / 1000)
        if (seconds <= 0) take()
        else if (timerDisplay.textContent !== String(seconds)) timerDisplay.textContent = String(seconds)
      }, 100)
    }, "primary")
    const close = button("Close camera", () => {
      stopCamera()
      openCamera.focus()
    }, "quiet")
    const controls = element("div", "", "capture-camera-controls")
    controls.append(field("Timer", timer), capture, close)
    camera.append(controls)
    if (!ctx.demo && source.readyState < 2) {
      capture.disabled = true
      source.addEventListener("loadeddata", () => { capture.disabled = false }, {
        signal: cameraEvents.signal, once: true
      })
    }
    capture.focus()
  }

  async function startCamera() {
    if (processing || saving || !working() || !camera.hidden) return
    stopCamera()
    const version = cameraVersion
    camera.hidden = false
    preview.hidden = true
    shotStatus.textContent = ""
    updateShotActions()
    if (ctx.demo) {
      const sample = sampleFor(selected)
      if (sample) showCameraControls(cameraImage(sample.blob, "Sample camera preview"))
      else stopCamera()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      stopCamera()
      shotStatus.textContent = "The camera is unavailable here. Choose a photo to continue."
      importPhoto.focus()
      return
    }
    const opening = element("p", "Waiting for camera access…", "hint")
    opening.setAttribute("role", "status")
    const cancel = button("Cancel", () => {
      stopCamera()
      openCamera.focus()
    }, "quiet")
    camera.append(opening, cancel)
    cancel.focus()
    try {
      const edge = PHOTO_QUALITY[preferences.quality].edge
      const opened = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: edge },
          height: { ideal: Math.round(edge * 0.75) }
        },
        audio: false
      })
      if (!working() || version !== cameraVersion) {
        stopTracks(opened)
        return
      }
      stream = opened
      cameraEvents = new AbortController()
      const source = element("video")
      video = source
      source.muted = true
      source.playsInline = true
      source.autoplay = true
      source.srcObject = opened
      camera.replaceChildren()
      showCameraControls(source)
      for (const track of opened.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (!working() || version !== cameraVersion) return
          stopCamera()
          shotStatus.textContent = "The camera stopped. Reopen it or choose a photo."
        }, { signal: cameraEvents.signal, once: true })
      }
      await source.play()
    } catch {
      if (!working() || version !== cameraVersion) return
      stopCamera()
      shotStatus.textContent = "Camera access is unavailable. Choose a photo to continue."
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

  async function addPhoto(prepare) {
    const view = selected
    if (!draft.photos[view] && Object.keys(draft.photos).length >= MAX_VIEWS) {
      shotStatus.textContent = "Remove a photo before adding another angle."
      return false
    }
    processing = true
    blockedControls()
    shotStatus.textContent = "Preparing photo…"
    let focus = importPhoto
    try {
      const prepared = prepare()
      stopCamera()
      const { blob, small } = await prepared
      if (!working()) return false
      draft.photos[view] = { id: uid(), blob }
      updateDraft()
      refreshShot()
      refreshAngles()
      shotStatus.textContent = small ? "Photo added to draft. The original is small and may show less detail." :
        "Photo added to draft."
      focus = next
      return true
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
        focus.focus()
      }
    }
  }

  function finalize(operation) {
    if (saving || processing || !working()) return
    const task = operation()
    finalization = task
    void task.finally(() => { if (finalization === task) finalization = undefined })
  }

  async function saveSession() {
    if (!date.reportValidity() || !Object.keys(draft.photos).length) return false
    draft.date = date.value
    clearTimeout(writeTimer)
    stopCamera()
    saving = true
    blockedControls()
    draftMessage(original ? "Saving changes…" : "Saving check-in…")
    const snapshot = copySession(draft)
    const changes = preferenceSnapshot()
    try {
      await ctx.update(nextJournal => commitCapture(nextJournal, snapshot, original, changes))
      persisted = revision
      finished = true
      if (working()) {
        ctx.notify(ctx.demo ? "Sample check-in saved." : original ? "Changes saved." : "Check-in saved.")
        if (!departureWaitingForFinalization) ctx.go("journal")
      }
      return true
    } catch (error) {
      if (working()) draftMessage(errorText(error, "Could not save. Your draft is still open."))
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
      if (working()) draftMessage(errorText(error, "Could not discard the draft. Try again."))
      return false
    } finally {
      saving = false
      if (working()) blockedControls()
    }
  }

  const listenerOptions = { signal: events.signal }
  template.addEventListener("change", () => {
    if (template.value === "Custom") {
      customMode = true
      templateEditor.open = true
      templateEditor.querySelector("summary").focus()
      renderTemplateEditor()
      return
    }
    const views = TEMPLATES[template.value]
    if (!views) return
    if (new Set([...views, ...Object.keys(draft.photos)]).size > MAX_VIEWS) {
      renderTemplateEditor()
      shotStatus.textContent = "Remove a photo before switching to this template."
      return
    }
    customMode = false
    setViews([...views])
  }, listenerOptions)
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0]
    fileInput.value = ""
    if (!ctx.demo && file) void startPhoto(() => prepareImport(file))
  }, listenerOptions)
  quality.addEventListener("change", () => {
    if (processing || saving || !working() || !Object.hasOwn(PHOTO_QUALITY, quality.value)) return
    if (quality.value === preferences.quality) return
    preferences.quality = quality.value
    qualityRevision = ++revision
    void persistDraft()
  }, listenerOptions)
  date.addEventListener("change", () => {
    if (!date.validity.valid || draft.date === date.value) return
    draft.date = date.value
    updateDraft()
  }, listenerOptions)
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
  form.addEventListener("submit", event => {
    event.preventDefault()
    finalize(saveSession)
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
    stopCamera()
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = undefined
    root.classList.remove("capture")
    root.replaceChildren()
  }
}
