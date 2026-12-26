import { AREAS, uid } from "./shared.mjs"
import { field, selectOptions } from "./capture-fields.mjs"
import { PHOTO_QUALITY } from "./capture-photo.mjs"
import { MAX_VIEWS } from "./capture-state.mjs"
import { button, element } from "./ui.mjs"

// The Choose angles panel: which areas to follow, custom angles, their order
// and the size of new photos.
export function createAnglePicker(state, page) {
  const { preferences } = state
  const anglePanel = element("details", "", "capture-angles")
  const settingsBody = element("div", "", "stack")
  const angleHeading = element("summary")
  angleHeading.title = "Choose angles and photo quality"
  angleHeading.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h3m4 0h11M3 12h10m4 0h4M3 18h5m4 0h9"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></svg>'
  angleHeading.append(element("span", "Choose angles"))
  anglePanel.append(angleHeading, settingsBody)
  anglePanel.open = state.focused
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
    state.focused = false
    if (!state.allAngles().includes(state.selected)) {
      page.stopCamera()
      state.selected = state.allAngles()[0]
    }
    page.refresh()
    choices.get(preferences.views[0]).input.focus()
  }, "quiet")
  const templateEditor = element("details", "", "capture-template-editor")
  const templateContent = element("div", "", "capture-template-content")
  templateEditor.append(element("summary", "Add your own angle or change the order"), templateContent)
  settingsBody.append(angleChoices, templateEditor, otherAngles)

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
    page.focusReview()
  })
  settingsBody.append(qualityOptions, continueToPhotos)

  quality.addEventListener("change", () => {
    if (state.busy || !state.working() || !Object.hasOwn(PHOTO_QUALITY, quality.value)) return
    if (quality.value === preferences.quality) return
    preferences.quality = quality.value
    refreshQuality()
    page.saveQuality()
  }, { signal: state.signal })

  function focusTemplateControl(label) {
    const controls = templateContent.querySelectorAll("button")
    const control = [...controls].find(item => item.getAttribute("aria-label") === label)
    control?.focus()
  }

  function setViews(views, focusLabel) {
    if (state.busy) return
    page.cancelTimer()
    preferences.views = views
    const known = views.filter(view => angleOrder.includes(view))
    angleOrder = angleOrder.map(view => views.includes(view) ? known.shift() : view)
    views.forEach((view, index) => {
      if (!angleOrder.includes(view)) angleOrder.splice(angleOrder.indexOf(views[index - 1]) + 1, 0, view)
    })
    if (!state.allAngles().includes(state.selected)) {
      page.stopCamera()
      state.selected = state.allAngles()[0]
    }
    page.saveAngles()
    page.refresh()
    if (focusLabel) focusTemplateControl(focusLabel)
  }

  function explainChoice(message) {
    choiceStatus.textContent = message
    choiceStatus.scrollIntoView?.({ block: "nearest" })
  }

  function toggleAngle(view, input) {
    if (state.busy) return
    const chosen = preferences.views
    choiceStatus.textContent = ""
    if (!input.checked) {
      if (chosen.length === 1) {
        input.checked = true
        explainChoice("Keep at least one angle.")
        return
      }
      if (state.draft.photos[view]) {
        explainChoice(state.name(view) + " stays in this check-in because it has a photo.")
      }
      setViews(chosen.filter(item => item !== view))
      return
    }
    if (state.allAngles().length >= MAX_VIEWS && !state.draft.photos[view]) {
      input.checked = false
      explainChoice("You can have up to " + MAX_VIEWS + " angles. Clear one or remove a photo first.")
      return
    }
    // Return an angle to its last place, or its usual one, without disturbing the order.
    const order = angleOrder.includes(view) ? angleOrder : Object.keys(state.angleLabels())
    const following = chosen.findIndex(item => order.indexOf(item) > order.indexOf(view))
    setViews(following < 0 ? [...chosen, view] : chosen.toSpliced(following, 0, view))
  }

  // Keep the inputs in place so selecting one never moves keyboard focus.
  function refreshChoices() {
    for (const view of Object.keys(state.angleLabels())) {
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
      title.textContent = state.name(view)
    }
  }

  function refreshQuality() {
    qualitySummary.textContent = "Photo quality · " + PHOTO_QUALITY[preferences.quality].label
  }

  function renderTemplateEditor() {
    const list = element("ol", "", "capture-template-list")
    preferences.views.forEach((view, index) => {
      const line = element("li")
      const description = element("span", state.name(view), "capture-view-name")
      const controls = element("div", "", "capture-template-controls")
      function move(offset) {
        const views = [...preferences.views]
        const target = index + offset
        views[index] = views[target]
        views[target] = view
        const action = offset < 0 && target > 0 ? "Move up " :
          offset > 0 && target < views.length - 1 ? "Move down " :
            offset < 0 ? "Move down " : "Move up "
        setViews(views, action + state.name(view))
      }
      const up = button("Up", () => move(-1), "quiet")
      const down = button("Down", () => move(1), "quiet")
      up.setAttribute("aria-label", "Move up " + state.name(view))
      down.setAttribute("aria-label", "Move down " + state.name(view))
      up.disabled = index === 0
      down.disabled = index === preferences.views.length - 1
      controls.append(up, down)
      if (view.startsWith("custom-")) {
        const rename = button("Rename", () => {
          nameInput.value = state.angleLabels()[view]
          nameInput.dataset.rename = view
          nameInputLabel.textContent = "Angle name"
          problem.textContent = ""
          addCustom.textContent = "Save name"
          cancelRename.hidden = false
          nameInput.focus()
        }, "quiet")
        rename.setAttribute("aria-label", "Rename " + state.name(view))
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
      focusTemplateControl("Rename " + state.name(view))
    }, "quiet")
    cancelRename.hidden = true
    function saveCustom() {
      if (state.busy) return
      const label = nameInput.value.trim()
      if (!label) {
        problem.textContent = "Enter an angle name."
        nameInput.focus()
        return
      }
      const existing = nameInput.dataset.rename
      if (Object.entries(state.angleLabels()).some(([id, title]) =>
        id !== existing && title.toLowerCase() === label.toLowerCase())) {
        problem.textContent = "An angle already has that name."
        nameInput.focus()
        return
      }
      if (existing) {
        preferences.custom = preferences.custom.map(view => view.id === existing ? { ...view, label } : view)
        state.refreshNames()
        setViews(preferences.views, "Rename " + state.name(existing))
      } else if (state.allAngles().length < MAX_VIEWS) {
        const view = { id: "custom-" + uid(), label }
        preferences.custom.push(view)
        state.refreshNames()
        setViews([...preferences.views, view.id], "Rename " + state.name(view.id))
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

  function refresh() {
    angleChoices.hidden = state.focused
    templateEditor.hidden = state.focused
    otherAngles.hidden = !state.focused
    continueToPhotos.hidden = state.focused
    refreshChoices()
    refreshQuality()
    renderTemplateEditor()
  }

  return {
    panel: anglePanel,
    refresh,
    refreshBusy() {
      for (const control of anglePanel.querySelectorAll("button, input, select")) control.disabled = state.busy
      if (!state.busy) renderTemplateEditor()
    },
    clearStatus() { choiceStatus.textContent = "" }
  }
}
