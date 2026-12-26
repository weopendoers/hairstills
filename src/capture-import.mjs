import { prepareFile, prepareWithThumbnail } from "./capture-photo.mjs"
import { MAX_VIEWS } from "./capture-state.mjs"
import { element } from "./ui.mjs"

// Compare original files in bounded chunks, independently of the JPEG
// encoder. Names, timestamps and fingerprints never enter the journal.
async function sameBytes(first, second, signal) {
  if (first.size !== second.size) return false
  const chunk = 256 * 1024
  for (let start = 0; start < first.size; start += chunk) {
    signal.throwIfAborted()
    const a = new Uint8Array(await first.slice(start, start + chunk).arrayBuffer())
    signal.throwIfAborted()
    const b = new Uint8Array(await second.slice(start, start + chunk).arrayBuffer())
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  }
  return true
}

async function duplicateOf(blob, candidates, signal) {
  let incomplete = false
  for (const candidate of candidates) {
    try {
      if (await sameBytes(blob, candidate.blob, signal)) return { label: candidate.label }
    } catch {
      if (signal.aborted) break
      incomplete = true
    }
  }
  return { incomplete }
}

function duplicateWarning(original, jpeg = {}) {
  const warnings = []
  if (original.label) warnings.push("Duplicate of " + original.label + " (identical file).")
  if (jpeg.label && jpeg.label !== original.label) warnings.push("Duplicate of " + jpeg.label + " (matching JPEG).")
  if (original.incomplete || jpeg.incomplete) warnings.push("Could not check all duplicates.")
  return warnings.join(" ")
}

function validDate(input) {
  if (!input.validity.valid || !/^\d{4}-\d{2}-\d{2}$/.test(input.value) || input.value < input.min) return false
  const time = Date.parse(input.value + "T00:00:00Z")
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === input.value
}

function reviewImports({ dialog, files, angles, existing, date, prepare, signal, accept }) {
  const session = new AbortController()
  const options = { signal: session.signal }
  const urls = []
  const rows = []
  let ready = false
  let confirmedDate
  let touched = false

  function close() {
    signal.removeEventListener("abort", close)
    session.abort()
    dialog.close()
    dialog.replaceChildren()
    for (const url of urls) URL.revokeObjectURL(url)
  }

  const title = document.createElement("h2")
  title.id = "capture-import-title"
  title.textContent = "Match photos to angles"
  title.tabIndex = -1
  dialog.setAttribute("aria-labelledby", title.id)
  const help = document.createElement("p")
  help.textContent = "Choose an empty angle or Skip for each photo. Use a separate check-in for each date."
  const list = document.createElement("div")
  list.className = "capture-import-list"
  const review = document.createElement("div")
  review.className = "capture-import-review"
  const status = document.createElement("p")
  status.setAttribute("role", "status")
  const dateField = document.createElement("label")
  const caption = document.createElement("span")
  caption.textContent = "Check-in date"
  const localDate = document.createElement("input")
  localDate.type = "date"
  localDate.min = "0001-01-01"
  localDate.max = "9999-12-31"
  localDate.required = true
  localDate.value = date
  dateField.append(caption, localDate)
  const impact = document.createElement("p")
  impact.className = "hint"
  impact.setAttribute("role", "status")
  const confirmation = document.createElement("label")
  const confirm = document.createElement("input")
  confirm.type = "checkbox"
  confirm.checked = false
  confirm.disabled = true
  const statement = document.createElement("span")
  statement.textContent = "I confirm this date for the whole check-in."
  confirmation.append(confirm, statement)
  review.append(status, dateField, impact, confirmation)
  const actions = document.createElement("div")
  actions.className = "capture-actions"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.textContent = "Cancel"
  cancel.addEventListener("click", close, options)
  const add = document.createElement("button")
  add.type = "button"
  add.className = "primary"
  add.textContent = "Add to draft"
  add.disabled = true
  actions.append(cancel, add)
  dialog.replaceChildren(title, help, list, review, actions)
  dialog.showModal()
  title.focus()
  signal.addEventListener("abort", close, { once: true })
  dialog.addEventListener("change", () => { touched = true }, options)
  // Back and Escape slip easily. Cancel is a clear choice and does not ask.
  dialog.addEventListener("cancel", event => {
    event.preventDefault()
    if (touched && !globalThis.confirm("Stop adding these photos? Your angle and date choices here will be lost.")) return
    close()
  }, options)

  function updateChoices() {
    const assigned = new Set(rows.map(({ select }) => select.value))
    for (const { select } of rows) {
      for (const option of select.children) {
        option.disabled = angles.has(option.value) && option.value !== select.value && assigned.has(option.value)
      }
    }
  }

  function selection() {
    const valid = validDate(localDate)
    impact.textContent = !valid ? "Enter a valid date." :
      existing.length && localDate.value !== date ?
        "This changes the date for existing photos too. Saving changes can remove linked reports." : ""
    if (!ready) return []
    const chosen = []
    const used = new Set()
    let skipped = 0
    let conflict = false
    for (const { select, blob, hint } of rows) {
      const view = select.value
      if (!view) continue
      if (view === "skip") {
        skipped++
        continue
      }
      if (!angles.has(view) || used.has(view)) {
        conflict = true
        break
      }
      chosen.push({ view, blob, hint })
      used.add(view)
    }
    const remaining = rows.length - chosen.length - skipped
    const failed = files.length - rows.length
    const full = existing.length + chosen.length > MAX_VIEWS
    const summary = [chosen.length + " selected", skipped + " skipped"]
    if (failed) summary.push(failed + " unreadable")
    if (remaining) summary.push(remaining + " to review")
    status.textContent = conflict ? "Choose each empty angle only once." :
      full ? "A check-in holds up to " + MAX_VIEWS + " photos. Skip some." : summary.join(" · ")
    confirm.disabled = !valid || conflict || full || !chosen.length || remaining > 0
    add.disabled = confirm.disabled || !confirm.checked || confirmedDate !== localDate.value
    return add.disabled ? [] : chosen
  }

  function revise() {
    confirm.checked = false
    confirmedDate = undefined
    selection()
  }
  localDate.addEventListener("input", revise, options)
  localDate.addEventListener("change", revise, options)
  confirm.addEventListener("change", () => {
    confirmedDate = confirm.checked && !confirm.disabled ? localDate.value : undefined
    selection()
  }, options)
  add.addEventListener("click", () => {
    const chosen = selection()
    if (!chosen.length) return
    close()
    accept(chosen, confirmedDate)
  }, options)

  function appendRow(index, { thumbnail, blob, hint }, warningText) {
    const row = document.createElement("div")
    row.className = "capture-import-row"
    const image = document.createElement("img")
    image.src = URL.createObjectURL(thumbnail)
    urls.push(image.src)
    image.alt = "Photo " + index
    const label = document.createElement("label")
    label.className = "capture-field"
    const caption = document.createElement("span")
    caption.textContent = "Angle for photo " + index
    const select = document.createElement("select")
    for (const [value, name] of [["", "Choose an angle"], ...angles, ["skip", "Skip"]]) {
      const option = document.createElement("option")
      option.value = value
      option.textContent = name
      select.append(option)
    }
    select.value = ""
    select.addEventListener("change", () => {
      updateChoices()
      revise()
    }, options)
    label.append(caption, select)
    row.append(image, label)
    if (warningText || hint) {
      const warning = document.createElement("small")
      if (warningText) warning.className = "capture-import-caution"
      warning.id = "capture-import-warning-" + index
      warning.textContent = [warningText, hint].filter(Boolean).join(" ")
      select.setAttribute("aria-describedby", warning.id)
      row.append(warning)
    }
    rows.push({ select, blob, hint })
    updateChoices()
    list.append(row)
  }

  async function load() {
    const originals = []
    const candidates = [...existing]
    for (const [offset, file] of files.entries()) {
      const index = offset + 1
      const label = "photo " + index
      status.textContent = "Preparing photo " + index + " of " + files.length + "…"
      let prepared
      try {
        prepared = await prepare(file, session.signal)
      } catch {
        // Keep a numbered row even when this file cannot be decoded.
      }
      if (session.signal.aborted) return
      const original = await duplicateOf(file, originals, session.signal)
      if (session.signal.aborted) return
      originals.push({ blob: file, label })
      if (prepared) {
        const jpeg = await duplicateOf(prepared.blob, candidates, session.signal)
        if (session.signal.aborted) return
        try {
          appendRow(index, prepared, duplicateWarning(original, jpeg))
          candidates.push({ blob: prepared.blob, label })
          continue
        } catch {
          // A preview can fail even after a successful decode.
        }
      }
      const failure = document.createElement("p")
      failure.textContent = ("Photo " + index + " could not be prepared. Try a JPEG or PNG separately. " +
        duplicateWarning(original)).trim()
      list.append(failure)
    }
    ready = true
    selection()
  }
  void load()
}

// The photo library picker, for one photo or a reviewed group.
export function createLibrary(state, { importButton, shotStatus }, page) {
  const { ctx, draft } = state
  const readQuality = () => state.preferences.quality
  let picking
  let cancelImport
  const dialog = element("dialog", "", "capture-import")
  const fileInput = element("input")
  fileInput.type = "file"
  fileInput.accept = "image/*"
  fileInput.hidden = true

  function prepare(blob, signal = state.signal) {
    return prepareFile(blob, readQuality, signal)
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
    page.refreshActions()
    importButton.focus({ preventScroll: true })
    try {
      return await Promise.race([prepare(file, controller.signal), canceled])
    } finally {
      cancelImport = undefined
      if (state.working()) page.refreshActions()
    }
  }

  const options = { signal: state.signal }
  fileInput.addEventListener("cancel", () => { picking = undefined }, options)
  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files ?? [])
    fileInput.value = ""
    // Assistive tools can set files without opening the picker first.
    const view = picking?.view ?? state.selected
    picking = undefined
    if (ctx.demo || !state.working() || state.busy || !files.length || view !== state.selected) return
    if (files.length === 1) {
      void page.startPhoto(() => prepareSingleImport(files[0]))
      return
    }
    if (!fileInput.multiple || files.length > MAX_VIEWS) {
      shotStatus.textContent = fileInput.multiple ? "Choose up to " + MAX_VIEWS + " photos at a time." :
        "Choose one photo for this angle."
      importButton.focus()
      return
    }
    reviewImports({
      dialog, files, date: page.readDate(),
      angles: new Map(state.importAngles().map(view => [view, state.name(view)])),
      existing: Object.entries(draft.photos).map(([view, photo]) => ({ label: state.name(view), blob: photo.blob })),
      prepare: (file, signal) => prepareWithThumbnail(file, readQuality, signal), signal: state.signal,
      accept: (batch, batchDate) => void page.startPhoto(() => ({ batch, batchDate }))
    })
  }, options)

  return {
    dialog,
    fileInput,
    prepare,
    // Set from opening the system picker until it returns files or closes.
    get picking() { return picking },
    get canceling() { return cancelImport },
    pick() {
      picking = { view: state.selected }
      fileInput.click()
    }
  }
}
