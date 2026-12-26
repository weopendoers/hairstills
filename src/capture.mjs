import { STANDARD_VIEWS, VIEWS, labels, today, uid } from "./shared.mjs"
import { createAnglePicker } from "./capture-angles.mjs"
import { createCamera } from "./capture-camera.mjs"
import { createCorrections } from "./capture-corrections.mjs"
import { createDraftWriter } from "./capture-draft.mjs"
import { createCaptureForm } from "./capture-form.mjs"
import { directions, placementDiagram } from "./capture-guidance.mjs"
import { createLibrary } from "./capture-import.mjs"
import { copySession, photoObservations } from "./capture-journal.mjs"
import { MAX_VIEWS, createCaptureState } from "./capture-state.mjs"
import { showPhoto } from "./photo-loader.mjs"
import { button, element } from "./ui.mjs"

// Full names let the build add each picture's content digest.
const guides = {
  "front": "./capture-guides/front.svg",
  "top": "./capture-guides/top.svg",
  "back": "./capture-guides/back.svg",
  "crown": "./capture-guides/crown.svg",
  "part": "./capture-guides/part.svg",
  "left-side": "./capture-guides/left-side.svg",
  "right-side": "./capture-guides/right-side.svg",
  "left-temple": "./capture-guides/left-temple.svg",
  "right-temple": "./capture-guides/right-temple.svg",
  "scalp": "./capture-guides/scalp.svg",
  "ends": "./capture-guides/ends.svg",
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

// Builds the Capture page and connects its parts. The parts share `state` and
// reach each other only through the functions passed to them here.
export function mountCapture(root, ctx) {
  const journal = ctx.get()
  const requestedId = ctx.options?.editId
  const requestedView = ctx.options?.view
  const target = Object.hasOwn(labels(journal), requestedView) ? requestedView : undefined
  const original = journal.sessions.find(session => session.id === (requestedId ?? journal.draft?.id))
  if (requestedId && !original) return mountUnavailableEdit(root, ctx, false)
  if (journal.draft && ((requestedId && journal.draft.id !== requestedId) || (target && !requestedId))) {
    return mountUnavailableEdit(root, ctx, true)
  }
  const draft = journal.draft ? copySession(journal.draft) : original ? copySession(original) : {
    id: uid(), date: today(), created: Date.now(), notes: "", condition: "unknown", photos: {}
  }
  const events = new AbortController()
  const state = createCaptureState({ ctx, journal, original, draft, target, signal: events.signal })
  let previewUrl

  root.classList.add("capture")
  const shotPanel = element("section", "", "panel capture-shot")
  const shotStatus = element("p", "", "capture-status")
  shotStatus.setAttribute("role", "status")
  const shotFeedback = element("div", "", "capture-shot-feedback")
  const recovery = element("div", "", "capture-actions")
  const angleList = element("ul", "", "capture-angle-list")
  angleList.setAttribute("aria-label", "Angles")
  const angleSlot = element("div", "", "capture-angle-slot")
  angleSlot.append(angleList)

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
  const preview = element("div", "", "capture-preview")
  const observationNotice = element("p",
    "Replacing or removing this photo clears its manual observations when you save.", "hint")

  const openCamera = button("", () => void camera.start(), "capture-take")
  const importPhoto = button("", () => {
    if (library.canceling) return library.canceling()
    if (state.busy) return
    camera.stop()
    if (ctx.demo) {
      const sample = state.sampleFor(state.selected)
      if (sample) void startPhoto(() => library.prepare(sample.blob))
      return
    }
    if (!form.validateDate()) return
    library.pick()
  }, "quiet capture-library")
  const actions = element("div", "", "capture-actions")
  actions.append(openCamera, importPhoto)

  const library = createLibrary(state, { importButton: importPhoto, shotStatus }, {
    startPhoto, refreshActions,
    readDate: () => form.date.value
  })
  const camera = createCamera(state, { shotStatus, shotFeedback, recovery, angleSlot, angleList }, {
    startPhoto, chooseAngle, focusReview,
    refreshAngles, refreshShot, refreshInstructions, refreshActions,
    prepareSample: () => library.prepare(state.sampleFor(state.selected).blob),
    openLibrary: () => importPhoto.click(),
    focusLibrary: () => importPhoto.focus(),
    focusOpener: () => openCamera.focus(),
    showReview() { preview.hidden = !draft.photos[state.selected] },
    hideReview() { preview.hidden = diagram.hidden = true }
  })
  const corrections = createCorrections(state, { camera, recovery, shotStatus }, {
    chooseAngle, focusReview, refresh,
    clearAngleStatus: () => anglePicker.clearStatus(),
    setDate: value => form.setDate(value),
    saveCorrection: () => writer.updateCorrection()
  })
  const form = createCaptureForm(state, {
    updateDraft: options => writer.update(options),
    persistPending: () => writer.persistPending(),
    save: reviewAfterSave => writer.save(reviewAfterSave),
    discard: () => writer.discard(),
    draftEdited: () => writer.edited,
    hasMessage: () => Boolean(writer.feedback.textContent),
    cameraCovers: () => camera.covering,
    dateChanged: () => camera.followAngle(false)
  })
  const anglePicker = createAnglePicker(state, {
    focusReview, refresh,
    cancelTimer: () => camera.cancelTimer(),
    stopCamera: () => camera.stop(),
    saveAngles: () => writer.saveAngles(),
    saveQuality: () => writer.saveQuality()
  })
  const writer = createDraftWriter(state, { camera, library, form, shotStatus, finishShot, refreshBusy })

  const header = element("div", "", "capture-heading")
  header.append(element("h1", original ? "Edit check-in" : "New check-in"), anglePicker.panel)
  // One date covers every photo, so it stays in view above them.
  shotPanel.append(angleSlot, form.dateRow, instruction, preview, observationNotice,
    actions, shotFeedback, corrections.restoreActions)
  if (!ctx.demo) shotPanel.append(library.fileInput)
  form.assemble({ header, shotPanel, feedback: writer.feedback, retry: writer.retry })
  root.append(form.form)
  if (!ctx.demo) root.append(library.dialog)
  root.append(camera.viewfinder)

  function refreshBusy() {
    form.refreshBusy()
    writer.retry.disabled = state.busy
    corrections.refreshBusy()
    for (const control of angleList.querySelectorAll("button")) control.disabled = state.busy
    anglePicker.refreshBusy()
    refreshActions()
    form.refresh()
  }

  function refreshAngles() {
    angleList.replaceChildren()
    const angles = state.allAngles()
    const compact = angles.every(view => STANDARD_VIEWS.includes(view))
    angleList.dataset.compact = String(compact)
    let current
    for (const view of angles) {
      const item = element("li")
      if (view === state.selected) current = item
      const control = button(state.name(view), () => chooseAngle(view, true))
      control.dataset.view = view
      control.setAttribute("aria-pressed", String(view === state.selected))
      control.disabled = state.busy
      if (camera.live && ctx.demo && !state.sampleFor(view)) control.disabled = true
      if (draft.photos[view]) {
        control.classList.add("capture-angle-filled")
        control.setAttribute("aria-label", state.name(view) + ", photo added")
      }
      item.append(control)
      angleList.append(item)
    }
    if (current && camera.live) {
      angleList.scrollLeft = current.offsetLeft - (angleList.clientWidth - current.offsetWidth) / 2
    }
  }

  function refreshActions() {
    const { busy, selected } = state
    const { canceling, fileInput } = library
    const photographed = Boolean(draft.photos[selected])
    const sampleMissing = ctx.demo && !state.sampleFor(selected)
    openCamera.disabled = busy || sampleMissing
    // The sample has one picture per angle, so adding it again changes nothing.
    importPhoto.hidden = ctx.demo && photographed
    importPhoto.disabled = !canceling && (busy || sampleMissing)
    corrections.refreshActions()
    openCamera.hidden = camera.covering
    openCamera.textContent = camera.covering ? "" : ctx.demo ? "Try camera" :
      photographed ? "Retake with camera" : "Take photo"
    // Once any photo is present, saving becomes the primary action.
    openCamera.className = camera.covering || Object.keys(draft.photos).length ? "capture-take" : "capture-take primary"
    fileInput.multiple = !ctx.demo && !photographed && Boolean(state.nextUnfilledAngle())
    importPhoto.textContent = canceling ? "Cancel import" : ctx.demo ? "Add sample photo" :
      photographed ? "Replace from library" : fileInput.multiple ? "Choose photos" : "Choose photo"
    camera.refreshControls()
  }

  function refreshInstructions() {
    const { selected } = state
    const builtIn = Object.hasOwn(VIEWS, selected)
    const text = directions[selected] ?? "Try to repeat the same framing and light at your next check-in."
    const missingSample = ctx.demo && !state.sampleFor(selected)
    const asset = builtIn ? new URL(guides[selected], import.meta.url).href : ""
    instruction.hidden = camera.live || Boolean(draft.photos[selected])
    examples.hidden = !STANDARD_VIEWS.includes(selected)
    if (!examples.hidden) {
      examples.dataset.angle = selected
      examples.setAttribute("aria-label", state.name(selected) + " examples with long and short hair")
    }
    diagram.hidden = !builtIn || !examples.hidden || instruction.hidden
    if (!diagram.hidden) diagram.src = asset
    directionsText.textContent = text + (missingSample ? " Choose another angle to use a sample photo." : "")
    if (camera.live) camera.showGuide(asset, text)
  }

  function releasePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = undefined
  }

  function refreshShot() {
    releasePreview()
    preview.replaceChildren()
    const photo = draft.photos[state.selected]
    if (photo && !camera.covering) {
      const image = element("img")
      previewUrl = URL.createObjectURL(photo.blob)
      image.src = previewUrl
      image.alt = state.name(state.selected) + " photo"
      showPhoto(image, photo, state.signal)
      preview.append(image)
    }
    preview.hidden = !photo || camera.covering
    observationNotice.hidden = !photo || !photoObservations(draft, state.selected).length
    refreshInstructions()
    refreshActions()
  }

  function refresh() {
    anglePicker.refresh()
    refreshAngles()
    refreshShot()
    corrections.refreshRestores()
    form.refresh()
  }

  function chooseAngle(view, focus) {
    if (state.busy || state.selected === view) return
    if (camera.live && ctx.demo && !state.sampleFor(view)) return
    camera.cancelTimer()
    state.selected = view
    shotStatus.textContent = ""
    camera.followAngle()
    refreshAngles()
    refreshShot()
    form.refresh()
    if (focus && camera.live) camera.focusShutter({ preventScroll: true })
    else if (focus) focusReview()
  }

  function focusReview() {
    const current = [...angleList.querySelectorAll("button")].find(node => node.dataset.view === state.selected)
    current?.focus({ preventScroll: true })
    // Leave the page alone when the angles are already in view.
    const box = angleSlot.getBoundingClientRect?.()
    if (!box || box.top < 0 || box.bottom > innerHeight / 2) shotPanel.scrollIntoView?.({ block: "start" })
  }

  function startPhoto(prepare) {
    if (state.busy || !state.working()) return Promise.resolve(false)
    const task = addPhoto(prepare)
    writer.trackPhoto(task)
    return task
  }

  function finishShot(shot) {
    if (state.selected === shot.view && draft.photos[shot.view]?.id === shot.id) {
      const following = state.nextUnfilledAngle()
      // Keep a single imported photo in view for review. A batch has
      // already been reviewed, so it can advance like the camera.
      if ((camera.live || shot.imported) && following && !state.focused) {
        state.selected = following
        camera.followAngle()
      } else {
        camera.stop()
      }
      refresh()
      if (camera.live) camera.focusShutter({ preventScroll: true })
      else if (!form.editing()) focusReview()
    }
    camera.announce(shot.imported ?
      "Added to draft · " + shot.imported.map(state.name).join(", ") + "." :
      (camera.live ? state.name(shot.view) + " photo saved to draft. " : "") + (shot.hint ?? ""))
  }

  async function addPhoto(prepare) {
    const view = state.selected
    if (!draft.photos[view] && Object.keys(draft.photos).length >= MAX_VIEWS) {
      shotStatus.textContent = "Remove a photo before adding another angle."
      return false
    }
    state.processing = true
    refreshBusy()
    shotStatus.textContent = "Preparing photo…"
    let shot
    let saved = false
    try {
      const prepared = await prepare()
      if (!state.working()) return false
      if (!prepared) {
        shotStatus.textContent = "Import canceled."
        return false
      }
      const { blob, hint, batch, batchDate } = prepared
      if (batch) {
        const imported = batch.map(item => item.view)
        const available = state.allAngles().filter(angle => !draft.photos[angle])
        if (new Set(imported).size !== imported.length || imported.some(angle => !available.includes(angle))) {
          shotStatus.textContent = "The available angles changed. Choose the photos again."
          return false
        }
        const additions = batch.map(item => [item.view, { id: uid(), blob: item.blob }])
        Object.assign(draft.photos, Object.fromEntries(additions))
        const [first] = imported
        state.selected = first
        state.lastPhotoChange = { view: first, imported, previousDate: draft.date, observations: [], hint: batch[0].hint }
        form.setDate(batchDate)
        shot = { view: first, id: draft.photos[first].id, imported }
        shotStatus.textContent = "Saving selected photos…"
      } else {
        const previous = draft.photos[view]
        const id = uid()
        state.lastPhotoChange = { view, previous, hint, observations: state.takePhotoObservations(view) }
        shot = { view, id, hint }
        draft.photos[view] = { id, blob }
        shotStatus.textContent = "Saving " + state.name(view) + " photo…"
      }
      state.pendingShot = undefined
      saved = await writer.update()
      return saved
    } catch (error) {
      if (state.working()) {
        shotStatus.textContent = error?.code === "PHOTO_TOO_LARGE" ? error.message :
          "Could not prepare this photo. Try a JPEG or PNG from your library."
      }
      return false
    } finally {
      state.processing = false
      if (state.working()) {
        refreshBusy()
        if (saved) finishShot(shot)
        else if (shot) {
          camera.stop()
          refresh()
          const warning = shot.imported ? "Selected photos are waiting to be saved." :
            state.name(shot.view) + " photo is waiting to be saved."
          state.pendingShot = { ...shot, warning }
          shotStatus.textContent = warning
          if (!form.editing()) writer.retry.focus()
        } else if (!form.editing()) {
          if (camera.live) camera.focusShutter()
          else importPhoto.focus()
        }
      }
    }
  }

  const listenerOptions = { signal: events.signal }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && library.canceling) {
      event.preventDefault()
      library.canceling()
    } else if (event.key === "Escape" && camera.timing) {
      event.preventDefault()
      camera.cancelTimer()
      camera.focusShutter()
    }
  }, listenerOptions)
  document.addEventListener("focusin", event => {
    if (camera.timing && !camera.contains(event.target)) camera.cancelTimer()
  }, listenerOptions)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      camera.stop()
      writer.persistPending()
    }
  }, listenerOptions)

  camera.stop()
  refresh()
  if (journal.draft) writer.message("Draft restored.")
  const unregister = ctx.beforeLeave?.(writer.beforeLeave)

  return () => {
    if (!state.active) return
    state.active = false
    if (typeof unregister === "function") unregister()
    writer.close()
    events.abort()
    library.canceling?.()
    camera.stop()
    releasePreview()
    root.classList.remove("capture")
    root.replaceChildren()
  }
}
