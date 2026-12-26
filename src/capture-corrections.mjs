import { uid } from "./shared.mjs"
import { selectOptions } from "./capture-fields.mjs"
import { photoObservations } from "./capture-journal.mjs"
import { MAX_VIEWS } from "./capture-state.mjs"
import { button, element } from "./ui.mjs"

// Delete, undo, restore, move, review and retake for photos already in the draft.
export function createCorrections(state, { camera, recovery, shotStatus }, page) {
  const { ctx, draft, original } = state

  function deletionTarget() {
    if (draft.photos[state.selected]) return state.selected
    const last = state.lastPhotoChange?.view
    if (camera.live && draft.photos[last]) return last
  }

  function refreshAfterCorrection(preferred) {
    page.clearAngleStatus()
    const angles = state.allAngles()
    const nextView = camera.live && angles.includes(state.selected) ? state.selected :
      angles.includes(preferred) ? preferred : angles[0]
    const changed = state.selected !== nextView
    state.selected = nextView
    if (camera.live && ctx.demo && !state.sampleFor(state.selected)) camera.stop()
    camera.followAngle(changed)
    page.refresh()
  }

  const remove = button("Delete photo", () => {
    const view = deletionTarget()
    if (state.busy || !view) return
    camera.cancelTimer()
    state.pendingShot = undefined
    state.lastPhotoChange = { view, previous: draft.photos[view], observations: state.takePhotoObservations(view) }
    delete draft.photos[view]
    refreshAfterCorrection(state.selected)
    shotStatus.textContent = state.name(view) + " photo removed from draft."
    undo.focus()
    void page.saveCorrection()
  }, "quiet danger")
  function undoChange(change) {
    if (state.busy || !change) return
    const { view, previous, observations, imported, previousDate } = change
    state.pendingShot = undefined
    state.lastPhotoChange = undefined
    const undoDeletion = previous && !draft.photos[view]
    if (undoDeletion) camera.cancelTimer()
    else camera.stop()
    if (imported) {
      for (const angle of imported) delete draft.photos[angle]
      if (previousDate) page.setDate(previousDate)
    } else if (previous) draft.photos[view] = previous
    else delete draft.photos[view]
    if (observations.length) draft.observations = [...(draft.observations ?? []), ...observations]
    refreshAfterCorrection(view)
    shotStatus.textContent = imported ? "Import undone." :
      previous ? state.name(view) + " photo restored in draft." : "Photo removed from draft."
    if (camera.live) camera.focusShutter()
    else page.focusReview()
    void page.saveCorrection()
  }
  const undo = button("Undo", () => undoChange(state.lastPhotoChange), "quiet")
  const restoreActions = element("div", "", "capture-actions")

  function refreshRestores() {
    restoreActions.replaceChildren()
    for (const view of state.removedViews()) {
      const previous = original.photos[view]
      // Undo may bring back a retake instead. Offer the saved version only
      // when that exact photo cannot already be recovered with Undo.
      if (state.lastPhotoChange?.previous?.id === previous.id) continue
      const restore = button("Restore saved " + state.name(view), () => {
        if (draft.photos[view] || state.busy) return
        if (Object.keys(draft.photos).length >= MAX_VIEWS) {
          shotStatus.textContent = "Remove a photo to make room for the saved photo."
          return
        }
        // Older drafts can still have a reading for an empty angle.
        state.takePhotoObservations(view)
        undoChange({ view, previous, observations: photoObservations(original, view) })
      }, "quiet")
      restoreActions.append(restore)
    }
    restoreActions.hidden = !restoreActions.firstElementChild
  }
  const review = button("Review last photo", () => {
    if (!state.lastPhotoChange || state.busy) return
    const { view, hint } = state.lastPhotoChange
    camera.stop()
    page.chooseAngle(view, true)
    shotStatus.textContent = hint ?? ""
  }, "quiet")
  const retake = button("Retake", () => {
    if (state.busy || !camera.live || !state.lastPhotoChange || !draft.photos[state.lastPhotoChange.view]) return
    camera.cancelTimer()
    state.selected = state.lastPhotoChange.view
    camera.followAngle()
    shotStatus.textContent = ""
    page.refresh()
    camera.focusShutter()
  })
  const move = selectOptions([])
  move.className = "capture-move"
  move.setAttribute("aria-label", "Move photo to another angle")
  move.addEventListener("change", () => {
    const view = move.value
    const photo = draft.photos[state.selected]
    if (state.busy || !photo || !state.name(view) || draft.photos[view]) return
    const from = state.name(state.selected)
    // Readings describe the angle, so they cannot follow the photo.
    state.takePhotoObservations(state.selected)
    const back = state.isMoved(view) && original.photos[view].blob.size === photo.blob.size
    delete draft.photos[state.selected]
    // A saved photo ID always means one angle. Moving back restores it with its readings.
    draft.photos[view] = back ? original.photos[view] : { ...photo, id: uid() }
    if (back) {
      const readings = photoObservations(original, view)
      if (readings.length) draft.observations = [...(draft.observations ?? []), ...readings]
    }
    state.lastPhotoChange = state.pendingShot = undefined
    state.selected = view
    page.refresh()
    page.focusReview()
    shotStatus.textContent = "Moved from " + from + " to " + state.name(view) + "."
    void page.saveCorrection()
  }, { signal: state.signal })
  recovery.append(review, retake, move, remove, undo)

  function refreshActions() {
    const { busy, selected, lastPhotoChange } = state
    undo.disabled = busy
    const toDelete = deletionTarget()
    // Delete removes a new single shot. Undo would do the same to an angle out of view.
    undo.hidden = !lastPhotoChange || (!lastPhotoChange.imported && !lastPhotoChange.previous)
    undo.textContent = lastPhotoChange?.imported ? "Undo import" :
      lastPhotoChange && lastPhotoChange.view !== selected ? "Undo change to " + state.name(lastPhotoChange.view) : "Undo"
    if (lastPhotoChange) undo.setAttribute("aria-label", lastPhotoChange.imported ?
      "Undo import of " + lastPhotoChange.imported.length + (lastPhotoChange.imported.length === 1 ? " photo" : " photos") :
      "Undo change to " + state.name(lastPhotoChange.view))
    review.disabled = busy
    // Outside the camera, the angle buttons already open every photo.
    review.hidden = !camera.live || !lastPhotoChange || selected === lastPhotoChange.view || !draft.photos[lastPhotoChange.view] ||
      Boolean(draft.photos[selected])
    if (!review.hidden) review.textContent = "Review " + state.name(lastPhotoChange.view)
    retake.hidden = review.hidden
    retake.disabled = busy
    if (!retake.hidden) retake.textContent = "Retake " + state.name(lastPhotoChange.view)
    remove.disabled = busy
    remove.hidden = !toDelete
    remove.textContent = camera.live && toDelete ? "Delete " + state.name(toDelete) : "Delete photo"
    const shot = draft.photos[selected]
    move.hidden = camera.live || !shot || Boolean(shot.remote)
    move.disabled = busy
    if (!move.hidden && state.active) {
      const empty = Object.keys(state.angleLabels()).filter(view => !draft.photos[view] && (!original?.photos[view] ||
        (state.isMoved(view) && original.photos[view].blob.size === shot.blob.size)))
      move.replaceChildren(...selectOptions([["", "Move to…"], ...empty.map(view => [view, state.name(view)])]).children)
      move.value = ""
    }
    recovery.hidden = undo.hidden && review.hidden && remove.hidden
  }

  return {
    restoreActions,
    refreshRestores,
    refreshActions,
    refreshBusy() {
      for (const control of restoreActions.querySelectorAll("button")) control.disabled = state.busy
    }
  }
}
