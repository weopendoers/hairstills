import { STANDARD_VIEWS, angleNames, labels, newestFirst } from "./shared.mjs"
import { dayCheckIn } from "./capture-day.mjs"
import { photoObservations } from "./capture-journal.mjs"
import { captureQuality } from "./capture-photo.mjs"

export const MAX_VIEWS = 16

// What one open Capture screen knows. Each part of the screen receives this
// object, so nothing is shared through module variables.
export function createCaptureState({ ctx, journal, original, draft, target, signal }) {
  const preferences = {
    views: (journal.prefs.views.length ? journal.prefs.views : STANDARD_VIEWS).slice(0, MAX_VIEWS),
    custom: journal.prefs.custom.map(view => ({ ...view })),
    quality: captureQuality(journal.prefs.quality)
  }
  let displayNames = angleNames({ prefs: preferences })

  const state = {
    ctx,
    // The journal as it was when Capture opened. Use ctx.get() for the current one.
    journal,
    original,
    draft,
    target,
    signal,
    preferences,
    active: true,
    finished: false,
    saving: false,
    processing: false,
    focused: Boolean(target),
    selected: undefined,
    lastPhotoChange: undefined,
    pendingShot: undefined,
    // A forgotten angle belongs with the photos already saved for its date.
    addToDay: true,

    get busy() {
      return state.processing || state.saving
    },

    working() {
      return state.active && !signal.aborted && !ctx.signal?.aborted
    },

    name(view) {
      return displayNames[view] ?? view
    },

    refreshNames() {
      displayNames = angleNames({ prefs: preferences })
    },

    angleLabels() {
      return labels({ prefs: preferences })
    },

    allAngles() {
      const photographed = Object.keys(draft.photos)
      const planned = state.focused ? [target] : preferences.views
      const available = planned.filter(view => !draft.photos[view])
        .slice(0, MAX_VIEWS - photographed.length)
      const visible = new Set([...photographed, ...available])
      return [...new Set([...planned.filter(view => visible.has(view)), ...photographed])]
    },

    // Empty angles for photos from the library. Those this person follows come
    // first, and any other can take a photo too.
    importAngles() {
      const others = state.focused ? [] : Object.keys(state.angleLabels())
      return [...new Set([...state.allAngles(), ...others])].filter(view => !draft.photos[view])
    },

    sampleFor(view) {
      return newestFirst(journal).find(session => session.photos[view])?.photos[view]
    },

    nextUnfilledAngle() {
      const angles = state.allAngles()
      const index = angles.indexOf(state.selected)
      const otherAngles = [...angles.slice(index + 1), ...angles.slice(0, index)]
      const empty = otherAngles.filter(view => !draft.photos[view] && (!ctx.demo || state.sampleFor(view)))
      // Offer the angles this day still lacks before any it already has.
      const saved = state.addToDay ? dayCheckIn(ctx.get(), draft, original)?.session : undefined
      return empty.find(view => !saved?.photos[view]) ?? empty[0]
    },

    // A moved photo has a new ID but the same bytes, also after the draft is reopened.
    isMoved(view) {
      const saved = original?.photos[view]
      return Boolean(saved) && Object.values(draft.photos).some(photo => photo.blob.size === saved.blob.size &&
        !Object.values(original.photos).some(other => other.id === photo.id))
    },

    removedViews() {
      return original ? Object.keys(original.photos).filter(view => !draft.photos[view] && !state.isMoved(view)) : []
    },

    takePhotoObservations(view) {
      const observations = photoObservations(draft, view)
      if (observations.length) {
        draft.observations = draft.observations.filter(item => !observations.includes(item))
        if (!draft.observations.length) delete draft.observations
      }
      return observations
    }
  }
  const angles = state.allAngles()
  // A new check-in starts on an angle the last one has, not always on the first in the list.
  const last = newestFirst(journal)[0]
  state.selected = target ?? angles.find(view => draft.photos[view]) ?? angles.find(view => !original && last?.photos[view]) ?? angles[0]
  return state
}
