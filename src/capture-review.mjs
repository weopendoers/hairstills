import { photoZoom } from "./compare-zoom.mjs"
import { button, element } from "./ui.mjs"

// A second tap meant for the shutter must not answer the question that replaces it.
const SETTLE = 350

// The photo just taken, held still over the camera until the person keeps or retakes it.
// It shows the stored JPEG itself, so it is never mirrored or cropped.
export function createShotReview({ isBusy, use, retake }) {
  const still = element("div", "", "gallery-stage capture-still")
  still.hidden = true
  const panel = element("div", "", "capture-decision")
  panel.hidden = true
  const summary = element("p", "", "capture-decision-summary")
  summary.id = "capture-decision-summary"
  const next = element("strong")
  const hint = element("span")
  summary.append(next, hint)
  const retakeButton = button("Retake", () => retake(), "camera-retake")
  const useButton = button("Use photo", () => use(), "camera-use")
  useButton.setAttribute("aria-describedby", summary.id)
  const actions = element("div", "", "capture-decision-actions")
  actions.append(retakeButton, useButton)
  let url
  let life
  let settling
  let saved = false

  function refresh() {
    useButton.disabled = retakeButton.disabled = !saved || Boolean(settling) || isBusy()
  }

  // Both the write and the pause must end before an answer counts.
  function offer() {
    refresh()
    if (life && !useButton.disabled) useButton.focus({ preventScroll: true })
  }

  function close() {
    if (!life) return
    clearTimeout(settling)
    settling = undefined
    life.abort()
    life = undefined
    saved = false
    URL.revokeObjectURL(url)
    still.replaceChildren()
    still.hidden = panel.hidden = true
  }

  return {
    still,
    panel,
    refresh,
    close,
    get active() { return Boolean(life) },
    open({ blob, name }) {
      close()
      life = new AbortController()
      url = URL.createObjectURL(blob)
      const image = element("img")
      image.alt = name + " photo"
      image.draggable = false
      image.src = url
      still.replaceChildren(image)
      const zoom = photoZoom(still, { frameOf: () => still, wheel: true, signal: life.signal })
      panel.onkeydown = event => { zoom.key(event) }
      panel.replaceChildren(zoom.bar, summary, actions)
      next.textContent = hint.textContent = ""
      still.hidden = panel.hidden = false
      settling = setTimeout(() => {
        settling = undefined
        offer()
      }, SETTLE)
      refresh()
    },
    // The photo is in the draft. Ask for the decision.
    ask({ following, advice }) {
      if (!life) return
      saved = true
      next.textContent = following ? "Next: " + following : "Last angle"
      hint.textContent = advice ?? ""
      offer()
    }
  }
}
