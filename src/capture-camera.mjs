import { captureReferences } from "./capture-journal.mjs"
import { field, selectOptions } from "./capture-fields.mjs"
import { showExamples } from "./angle-photos.mjs"
import { lensError, openLens, permissionDenied, rememberLens, stopTracks } from "./capture-lens.mjs"
import { PHOTO_QUALITY, prepareCapture } from "./capture-photo.mjs"
import { createShotReview } from "./capture-review.mjs"
import { showPhoto } from "./photo-loader.mjs"
import { button, element } from "./ui.mjs"

const CAMERA_PAUSED = "Camera paused. Wait for the preview or choose Library."
// Long enough to look closely. After that the camera light and battery matter more.
const STANDBY = 30_000

// The viewfinder: camera stream, timer, framing guide, reference overlay and
// the check of each photo.
// The elements in the second argument move between the page and the viewfinder.
// `page` holds what the camera asks of the page around it.
export function createCamera(state, { shotStatus, shotFeedback, recovery, angleSlot, angleList }, page) {
  const { ctx, draft, preferences } = state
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
  let standby

  const review = createShotReview({
    isBusy: () => state.busy,
    use: () => page.useShot(),
    retake: () => page.retakeShot()
  })
  const liveGuide = element("details", "", "capture-live-guide")
  const liveGuideSummary = element("summary")
  const liveExamples = element("div", "", "camera-examples")
  const liveDirections = element("p", "", "hint")
  const guideContent = element("div", "", "camera-help")
  guideContent.append(liveExamples, liveDirections)
  liveGuide.append(liveGuideSummary, guideContent)
  const viewfinder = element("dialog", "", "capture-viewfinder")
  viewfinder.setAttribute("aria-label", "Take photos")
  const camera = element("div", "", "capture-camera")
  viewfinder.append(camera)
  viewfinder.addEventListener("cancel", event => {
    event.preventDefault()
    if (cancelCountdown) cancelCountdown()
    else closeAndReview()
  })
  viewfinder.addEventListener("keydown", event => {
    // Holding Enter on the shutter must not accept the photo as well.
    if (event.repeat && event.key === "Enter") event.preventDefault()
  })

  function previewReady() {
    return ctx.demo || (Boolean(stream) && !waitingForVideo && !video.paused && video.readyState >= 2 &&
      video.videoWidth > 0 && video.videoHeight > 0 &&
      stream.getVideoTracks().some(track => !track.muted && track.readyState !== "ended"))
  }

  function closeAndReview(reviewSet = false) {
    stop()
    if (reviewSet && state.lastPhotoChange && draft.photos[state.lastPhotoChange.view]) {
      page.chooseAngle(state.lastPhotoChange.view)
    }
    page.focusReview()
  }

  function refreshControls() {
    if (!cameraSource) return
    cameraCapture.disabled = state.busy || (!cancelCountdown && !previewReady())
    cameraAngle.textContent = (draft.photos[state.selected] && !review.active ? "Retake " : "") + state.name(state.selected)
    const count = Object.keys(draft.photos).length
    cameraCount.textContent = count ? count + (count === 1 ? " photo" : " photos") : ""
    cameraDone.disabled = state.busy || !count
    cameraSkip.hidden = !state.nextUnfilledAngle()
    cameraSkip.disabled = state.busy
    cameraLibrary.disabled = state.busy
    flip.disabled = state.busy
    review.refresh()
  }

  function showGuide(text) {
    liveGuideSummary.textContent = "Guide"
    liveGuideSummary.setAttribute("aria-label", state.name(state.selected) + " guide")
    showExamples(liveExamples, state.selected)
    liveDirections.textContent = text
  }

  // Follow the selected angle while the viewfinder is open.
  function followAngle(changed = true) {
    if (!cameraSource) return
    if (ctx.demo && changed) setSamplePreview(cameraSource)
    showReference()
  }

  function announce(notice) {
    shotStatus.textContent = notice
    clearTimeout(noticeTimer)
    if (cameraSource) noticeTimer = setTimeout(() => {
      if (shotStatus.textContent === notice) shotStatus.textContent = ""
    }, 3600)
  }

  function releaseReference() {
    if (referenceUrl) URL.revokeObjectURL(referenceUrl)
    referenceUrl = undefined
  }

  function releaseLens() {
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
  }

  function endReview() {
    clearTimeout(standby)
    review.close()
    delete camera.dataset.review
  }

  function stop(switching = false) {
    // The photo is in the draft since the shutter, however the check ends.
    const unanswered = review.active && !switching ? state.lastPhotoChange : undefined
    endReview()
    cancelCountdown?.()
    if (shotStatus.textContent === CAMERA_PAUSED) shotStatus.textContent = ""
    clearTimeout(noticeTimer)
    cameraVersion += 1
    releaseLens()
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
      if (state.working()) {
        page.refreshAngles()
        page.refreshShot()
      }
    }
    // Hiding the page also ends up here. Moving a focused button would lose keyboard focus.
    if (![shotStatus, recovery].every(node => shotFeedback.contains(node))) {
      shotFeedback.replaceChildren(shotStatus, recovery)
    }
    liveGuide.open = false
    page.showReview()
    page.refreshInstructions()
    page.refreshActions()
    if (unanswered && state.working() && draft.photos[unanswered.view]) {
      shotStatus.textContent = [state.name(unanswered.view) + " photo is in your draft.",
        unanswered.previous && "Undo brings back the earlier one.", unanswered.hint].filter(Boolean).join(" ")
    }
  }

  // Hold the new photo over the camera. The camera stays ready for a retake.
  function showShot(blob) {
    if (!cameraSource) return
    liveGuide.open = overlayTool.open = false
    review.open({ blob, name: state.name(state.selected) })
    camera.dataset.review = "true"
    clearTimeout(standby)
    standby = setTimeout(releaseLens, STANDBY)
    refreshControls()
  }

  // Back to the live camera, for a retake or the next angle.
  function resume() {
    endReview()
    if (!ctx.demo && !stream) return void start(facing, true)
    followAngle()
    refreshControls()
    if (!previewReady()) shotStatus.textContent = CAMERA_PAUSED
    cameraCapture.focus({ preventScroll: true })
  }

  function setSamplePreview(image) {
    if (sampleUrl) URL.revokeObjectURL(sampleUrl)
    sampleUrl = URL.createObjectURL(state.sampleFor(state.selected).blob)
    image.src = sampleUrl
  }

  function showReference(opacityPercent = 0) {
    referenceOpacity = opacityPercent
    releaseReference()
    referenceLayer.replaceChildren()
    referenceControls.replaceChildren()
    const references = captureReferences(ctx.get(), draft, state.selected)
    if (draft.photos[state.selected]) references.unshift({ label: "Photo being replaced", session: draft })
    overlayTool.hidden = referenceControls.hidden = !references.length
    if (!references.length) {
      overlayTool.open = false
      return
    }
    const overlay = element("img")
    overlay.alt = ""
    const view = state.selected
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
        showPhoto(overlay, photo, state.signal)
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
    frame.append(source, referenceLayer, imageArea, review.still, countdown, shotStatus)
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
      if (state.busy || !state.working() || source !== cameraSource || document.visibilityState === "hidden") return
      if (!previewReady()) {
        shotStatus.textContent = CAMERA_PAUSED
        page.refreshActions()
        return
      }
      void page.startPhoto(() => ctx.demo ? page.prepareSample() :
        prepareCapture(source, source.videoWidth, source.videoHeight, preferences.quality, state.signal))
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
      if (state.busy || !state.working() || source !== cameraSource) return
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
        if (!state.working() || document.visibilityState === "hidden") return cancel()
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
      stop()
      page.focusOpener()
    }, "camera-close")
    close.setAttribute("aria-label", "Close camera")
    cameraCount = element("span")
    const heading = element("div", "", "camera-title")
    heading.append(cameraAngle, cameraCount)
    cameraDone = button("Done", () => closeAndReview(true), "camera-done")
    const header = element("div", "", "camera-header")
    header.append(close, heading, cameraDone)

    cameraLibrary = button("Library", () => page.openLibrary(), "camera-library")
    // In the sample, the shutter already adds the sample picture.
    cameraLibrary.hidden = ctx.demo
    flip = button("Flip", () => void start(facing), "camera-flip")
    flip.setAttribute("aria-label", "Switch camera")
    flip.hidden = ctx.demo
    const libraryIcon = element("span")
    libraryIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 5"/></svg>'
    const switchIcon = element("span")
    switchIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 0 1 16-5l1 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-1-2m0 5v-5h5"/><circle cx="12" cy="12" r="3"/></svg>'
    cameraLibrary.append(libraryIcon)
    flip.append(switchIcon)
    cameraSkip = button("Skip", () => {
      const nextAngle = state.nextUnfilledAngle()
      if (nextAngle) page.chooseAngle(nextAngle, true)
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
    camera.append(header, frame, tools, rail, recovery, controls, review.panel)
    showReference(referenceOpacity)
    page.refreshInstructions()
    page.refreshAngles()
    page.refreshActions()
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
        } else if (started && !state.processing && !review.active) shotStatus.textContent = CAMERA_PAUSED
        page.refreshActions()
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

  async function start(previous, restore = false) {
    if (state.busy || !state.working() || (!previous && !camera.hidden)) return
    if (!previous) referenceOpacity = 0
    stop(true)
    const version = cameraVersion
    const current = () => state.working() && version === cameraVersion && document.visibilityState !== "hidden"
    page.hideReview()
    shotStatus.textContent = ""
    page.refreshActions()
    if (!viewfinder.open) viewfinder.showModal()
    if (ctx.demo) {
      if (state.sampleFor(state.selected)) {
        const image = element("img")
        image.alt = "Sample camera preview"
        setSamplePreview(image)
        showCameraControls(image)
      } else stop()
      return
    }
    const opening = element("p", restore ? "Opening camera…" : previous ? "Switching camera…" : "Waiting for camera access…", "camera-opening")
    opening.setAttribute("role", "status")
    const cancel = button("Cancel", () => closeAndReview(), "camera-cancel")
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
        // The photo waiting for an answer does not need the camera.
        if (review.active) return releaseLens()
        stop()
        shotStatus.textContent = "The camera stopped. Reopen it or choose a photo."
        page.focusLibrary()
      }
      const once = { signal: cameraEvents.signal, once: true }
      source.addEventListener("error", stopped, once)
      for (const track of stream.getVideoTracks()) track.addEventListener("ended", stopped, once)
      try {
        await source.play()
      } catch (error) {
        // Some devices grant the new stream but cannot start playback.
        if (current() && previous && facing !== previous && !restore && !permissionDenied(error)) {
          return start(previous, true)
        }
        throw error
      }
      if (current()) rememberLens(facing)
    } catch (error) {
      if (!current()) return
      stop()
      shotStatus.textContent = lensError(error)
      page.focusLibrary()
    }
  }

  return {
    viewfinder,
    start,
    stop,
    followAngle,
    refreshControls,
    showGuide,
    announce,
    showShot,
    askAboutShot: review.ask,
    resume,
    get reviewing() { return review.active },
    // Changes whenever the camera opens, switches or closes.
    get version() { return cameraVersion },
    // A picture is in the viewfinder.
    get live() { return Boolean(cameraSource) },
    // The viewfinder covers the page, also while the camera is opening.
    get covering() { return !camera.hidden },
    get timing() { return Boolean(cancelCountdown) },
    cancelTimer: () => cancelCountdown?.(),
    focusShutter: options => cameraCapture.focus(options),
    contains: node => camera.contains(node)
  }
}
