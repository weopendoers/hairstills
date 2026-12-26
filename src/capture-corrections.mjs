import { uid } from "./shared.mjs"
import { selectOptions } from "./capture-fields.mjs"
import { photoObservations } from "./capture-journal.mjs"
import { MAX_VIEWS } from "./capture-state.mjs"
import { button, element } from "./ui.mjs"

// Delete, undo, restore, move and retake for photos already in the draft.
export function createCorrections(state, { camera, recovery, shotStatus }, page) {
  const { ctx, draft, original } = state

  let earlier

  // A draft photo that a camera shot replaced, held until the person decides.
  // If they never do, for example after an auto-lock, both photos are still there.
  function keepEarlier(view, photo) {
    earlier = undefined
    if (!photo || original) return
    earlier = { view, id: photo.id }
    draft.history = [...(draft.history ?? []), { view, photo, date: draft.date, condition: draft.condition }]
  }

  function dropEarlier(view) {
    if (earlier?.view !== view) return false
    draft.history = draft.history.filter(entry => entry.photo.id !== earlier.id)
    if (!draft.history.length) delete draft.history
    earlier = undefined
    return true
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
    const view = state.selected
    if (state.busy || !draft.photos[view]) return
    camera.cancelTimer()
    dropEarlier(view)
    state.pendingShot = undefined
    state.lastPhotoChange = { view, previous: draft.photos[view], observations: state.takePhotoObservations(view) }
    delete draft.photos[view]
    refreshAfterCorrection(state.selected)
    shotStatus.textContent = state.name(view) + " photo removed from draft."
    undo.focus()
    void page.saveCorrection()
  }, "quiet danger")
  function revert({ view, previous, observations, imported, previousDate }) {
    dropEarlier(view)
    state.pendingShot = undefined
    state.lastPhotoChange = undefined
    if (imported) {
      for (const angle of imported) delete draft.photos[angle]
      if (previousDate) page.setDate(previousDate)
    } else if (previous) draft.photos[view] = previous
    else delete draft.photos[view]
    if (observations.length) draft.observations = [...(draft.observations ?? []), ...observations]
  }
  // "Retake" right after a shot: that photo goes, an earlier one returns.
  function retakeShot() {
    if (state.busy || !camera.reviewing) return
    revert(state.lastPhotoChange)
    camera.resume()
    page.refresh()
    void page.saveCorrection()
  }
  function undoChange(change) {
    if (state.busy || !change) return
    const { view, previous, imported } = change
    if (previous && !draft.photos[view]) camera.cancelTimer()
    else camera.stop()
    revert(change)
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
  const move = selectOptions([])
  move.className = "capture-move"
  move.setAttribute("aria-label", "Move photo to another angle")
  move.addEventListener("change", () => {
    const view = move.value
    const photo = draft.photos[state.selected]
    if (state.busy || !photo || !state.name(view) || draft.photos[view]) return
    const from = state.name(state.selected)
    dropEarlier(state.selected)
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
  recovery.append(move, remove, undo)

  function refreshActions() {
    const { busy, selected, lastPhotoChange } = state
    undo.disabled = busy
    // Delete removes a new single shot. Undo would do the same to an angle out of view.
    undo.hidden = !lastPhotoChange || (!lastPhotoChange.imported && !lastPhotoChange.previous)
    undo.textContent = lastPhotoChange?.imported ? "Undo import" :
      lastPhotoChange && lastPhotoChange.view !== selected ? "Undo change to " + state.name(lastPhotoChange.view) : "Undo"
    if (lastPhotoChange) undo.setAttribute("aria-label", lastPhotoChange.imported ?
      "Undo import of " + lastPhotoChange.imported.length + (lastPhotoChange.imported.length === 1 ? " photo" : " photos") :
      "Undo change to " + state.name(lastPhotoChange.view))
    const shot = draft.photos[selected]
    remove.disabled = busy
    remove.hidden = !shot
    remove.textContent = camera.live && shot ? "Delete " + state.name(selected) : "Delete photo"
    move.hidden = camera.live || !shot || Boolean(shot.remote)
    move.disabled = busy
    if (!move.hidden && state.active) {
      const empty = Object.keys(state.angleLabels()).filter(view => !draft.photos[view] && (!original?.photos[view] ||
        (state.isMoved(view) && original.photos[view].blob.size === shot.blob.size)))
      move.replaceChildren(...selectOptions([["", "Move to…"], ...empty.map(view => [view, state.name(view)])]).children)
      move.value = ""
    }
    recovery.hidden = undo.hidden && remove.hidden
  }

  return {
    keepEarlier,
    dropEarlier,
    retakeShot,
    restoreActions,
    refreshRestores,
    refreshActions,
    refreshBusy() {
      for (const control of restoreActions.querySelectorAll("button")) control.disabled = state.busy
    }
  }
}
