import { eventFor } from "./event-date.mjs"
import {
  CaptureError, commitCapture, commitToDay, copySession, saveCaptureDraft, writePreferences
} from "./capture-journal.mjs"
import { button, element } from "./ui.mjs"

function errorText(error, fallback) {
  if (error?.code === "CONFLICT") return "This journal changed in another tab. Reopen the journal and try again."
  if (error?.name === "QuotaExceededError") {
    return "Storage is full. Free up space without clearing this site’s data, then try again."
  }
  return error instanceof CaptureError ? error.message : fallback
}

// Autosaves the draft, guards departures and performs the final save or discard.
export function createDraftWriter(state, { camera, library, form, shotStatus, finishShot, refreshBusy }) {
  const { ctx, draft, original, preferences } = state
  const returnToAI = ctx.options?.returnToAI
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

  const feedback = element("p", "", "capture-status")
  feedback.setAttribute("role", "status")
  const retry = button("Retry draft save", async () => {
    if (state.busy || retry.hidden || !state.working()) return
    const shot = state.pendingShot
    const version = revision
    const cameraAtRetry = camera.version
    const write = persist()
    if (!await write || !state.working() || !shot || draft.photos[shot.view]?.id !== shot.id) return
    // A new import or camera session can start before this retry resolves.
    if (draftWrite?.promise === write && version === revision && camera.version === cameraAtRetry &&
        !state.busy && !state.finished && !camera.timing && !library.dialog.open) finishShot(shot)
  }, "quiet")
  retry.hidden = true

  function preferenceSnapshot() {
    const changes = {}
    if (preferenceRevision > persisted) {
      changes.views = [...preferences.views]
      changes.custom = preferences.custom.map(view => ({ ...view }))
    }
    if (qualityRevision > persisted) changes.quality = preferences.quality
    return changes
  }

  function message(text, allowRetry = false) {
    feedback.textContent = text
    form.footer.hidden = false
    if (allowRetry) retry.textContent = draftRevision > persisted ? "Retry draft save" :
      preferenceRevision > persisted ? "Retry saving angles" : "Retry saving photo quality"
    retry.hidden = !allowRetry
  }

  function clearWriteTimer() {
    clearTimeout(writeTimer)
    writeTimer = undefined
  }

  function persist() {
    clearWriteTimer()
    const version = revision
    const snapshot = draftRevision > persisted ? copySession(draft) : undefined
    const changes = preferenceSnapshot()
    const templateChanged = preferenceRevision > persisted
    if (state.working()) message(snapshot ? "Saving draft…" :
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
        const { pendingShot } = state
        if (pendingShot && snapshot?.photos[pendingShot.view]?.id === pendingShot.id) {
          if (state.working() && shotStatus.textContent === pendingShot.warning) shotStatus.textContent = ""
          state.pendingShot = undefined
        }
        if (state.working() && version === revision && !state.saving) {
          message(snapshot ? (ctx.demo ? "Draft saved for this demo." : "Draft saved on this device.") :
            templateChanged ? "Angles saved." : "Photo quality saved.")
        }
        return true
      } catch (error) {
        if (state.working() && version === revision && !state.saving) {
          const fallback = snapshot ? "Draft could not be saved. Retry before leaving." :
            templateChanged ? "Angles could not be saved. Retry before leaving." : "Photo quality could not be saved. Retry before leaving."
          message(errorText(error, fallback), true)
        }
        return false
      }
    })()
    draftWrite = { version, promise }
    return promise
  }

  async function beforeLeave({ locking = false, stale = false } = {}) {
    camera.cancelTimer()
    if (stale) {
      if (locking || state.finished) return true
      if (revision <= persisted && !state.busy) return form.validateDetails()
      clearWriteTimer()
      message("Another tab changed this journal. Copy your unsaved notes before locking and reopening. Unsaved photos will be lost.")
      feedback.tabIndex = -1
      feedback.focus()
      return false
    }
    const initialPicker = library.picking
    const initialCamera = camera.version
    // Keep editing available while a write drains. Recheck every guard
    // after each await, including work that has not changed the draft yet.
    while (state.working() && !state.finished) {
      if (library.dialog.open || (library.picking && library.picking !== initialPicker)) return false
      if (camera.viewfinder.open && initialCamera !== camera.version) return false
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
      if (persisted >= revision) return locking || form.validateDetails()
      const version = revision
      await (writeTimer || draftWrite?.version !== version ? persist() : draftWrite.promise)
      if (version === revision && persisted < version) {
        if (state.working()) {
          if (retry.hidden) message("Draft could not be saved. Retry before leaving.", true)
          retry.focus()
        }
        return false
      }
    }
    return true
  }

  function update({ delayed = false } = {}) {
    revision += 1
    draftRevision = revision
    clearTimeout(writeTimer)
    if (delayed) {
      message("Draft has unsaved changes.")
      writeTimer = setTimeout(() => void persist(), 250)
    }
    form.refresh()
    if (!delayed) return persist()
  }

  // Bring a failed correction back to the page, where it can be retried.
  async function updateCorrection() {
    const write = update()
    const version = revision
    if (!await write && state.working() && revision === version && !state.saving) {
      camera.stop()
      retry.focus()
    }
  }

  function finalize(operation) {
    if (state.busy || !state.working()) return
    const task = operation()
    finalization = task
    void task.finally(() => { if (finalization === task) finalization = undefined })
  }

  async function saveSession(reviewAfterSave = false) {
    camera.cancelTimer()
    if (!form.validateDetails() || !Object.keys(draft.photos).length) return false
    draft.date = form.date.value
    clearTimeout(writeTimer)
    camera.stop()
    state.saving = true
    refreshBusy()
    message(original ? "Saving changes…" : "Saving check-in…")
    const snapshot = copySession(draft)
    if (snapshot.events) snapshot.events = snapshot.events.map(event => eventFor(event, snapshot))
    const changes = preferenceSnapshot()
    // Hold the check-in and choice the person saw while the write runs.
    const joining = form.day && copySession(form.day)
    const { keep } = form
    const savedId = joining?.id ?? draft.id
    let committed = false
    try {
      await ctx.update(nextJournal => joining ? commitToDay(nextJournal, snapshot, original, changes, joining, keep) :
        commitCapture(nextJournal, snapshot, original, changes))
      committed = true
      if (state.working()) ctx.counts?.record('workflow_complete')
      persisted = revision
      state.finished = true
      if (state.working()) {
        if (!departureWaitingForFinalization && !returnToAI && !reviewAfterSave) {
          ctx.go("journal", { savedId })
          return true
        }
        ctx.notify(ctx.demo ? "Sample check-in saved." : original ? "Changes saved." : "Check-in saved.")
        if (!departureWaitingForFinalization) {
          if (returnToAI) {
            const sessionIds = [...new Set([...(returnToAI.sessionIds ?? []), savedId])]
            const saved = ctx.get().sessions
            if (sessionIds.every(id => saved.some(row => row.id === id && row.photos[state.target]))) {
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
      if (!committed && state.working()) ctx.counts?.record('workflow_failed')
      if (state.working()) message(errorText(error, "Could not save. Your draft is still open."), persisted < revision)
      return false
    } finally {
      state.saving = false
      if (state.working()) refreshBusy()
    }
  }

  async function discardDraft() {
    clearTimeout(writeTimer)
    camera.stop()
    state.saving = true
    refreshBusy()
    const changes = preferenceSnapshot()
    try {
      await ctx.update(nextJournal => {
        if (nextJournal.draft?.id === draft.id) nextJournal.draft = null
        writePreferences(nextJournal, changes)
      })
      persisted = revision
      state.finished = true
      if (state.working()) {
        ctx.notify(original ? "Changes discarded." : "Draft discarded.")
        if (!departureWaitingForFinalization) ctx.go("journal")
      }
      return true
    } catch (error) {
      if (state.working()) message(errorText(error, "Could not discard the draft. Try again."), persisted < revision)
      return false
    } finally {
      state.saving = false
      if (state.working()) refreshBusy()
    }
  }

  return {
    feedback,
    retry,
    get edited() { return draftRevision > 0 },
    message,
    update,
    updateCorrection,
    beforeLeave,
    save: reviewAfterSave => finalize(() => saveSession(reviewAfterSave)),
    discard: () => finalize(discardDraft),
    saveAngles() {
      preferenceRevision = ++revision
      void persist()
    },
    saveQuality() {
      qualityRevision = ++revision
      void persist()
    },
    persistPending() {
      if (writeTimer) void persist()
    },
    trackPhoto(task) {
      photoTask = task
      void task.finally(() => { if (photoTask === task) photoTask = undefined })
    },
    close() {
      if (!state.finished && writeTimer && revision > persisted && !state.saving) void persist()
      clearTimeout(writeTimer)
    }
  }
}
