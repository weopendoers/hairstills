// Compare only the JPEGs already prepared for this check-in. No filenames,
// source metadata or fingerprints need to be kept with the journal.
async function duplicateOf(blob, candidates) {
  let bytes
  for (const candidate of candidates) {
    if (candidate.blob.size !== blob.size) continue
    bytes ??= new Uint8Array(await blob.arrayBuffer())
    const other = new Uint8Array(await candidate.blob.arrayBuffer())
    if (bytes.every((value, index) => other[index] === value)) return candidate.label
  }
}

export function reviewImports({ dialog, files, angles, existing, date, prepare, signal, accept }) {
  const session = new AbortController()
  const options = { signal: session.signal }
  const urls = []
  const rows = []
  let ready = false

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
  help.textContent = "Choose a different empty angle for each photo you want to keep. Skip the rest. Check the date before saving."
  const list = document.createElement("div")
  list.className = "capture-import-list"
  const status = document.createElement("p")
  status.setAttribute("role", "status")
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
  dialog.replaceChildren(title, help, list, status, actions)
  dialog.showModal()
  title.focus()
  signal.addEventListener("abort", close, { once: true })
  dialog.addEventListener("cancel", event => {
    event.preventDefault()
    close()
  }, options)

  function selection() {
    if (!ready) return []
    const chosen = []
    const used = new Set()
    for (const { select, blob, hint } of rows) {
      const view = select.value
      if (!view) continue
      if (!angles.has(view) || used.has(view)) {
        add.disabled = true
        status.textContent = "Choose each empty angle only once."
        return []
      }
      chosen.push({ view, blob, hint })
      used.add(view)
    }
    add.disabled = !chosen.length
    status.textContent = chosen.length + " of " + files.length + " selected for " + date + "."
    return chosen
  }

  add.addEventListener("click", () => {
    const chosen = selection()
    if (!chosen.length) return
    close()
    accept(chosen)
  }, options)

  function appendRow(index, { thumbnail, blob, hint }, duplicate) {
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
    for (const [value, name] of [["", "Skip"], ...angles]) {
      const option = document.createElement("option")
      option.value = value
      option.textContent = name
      select.append(option)
    }
    select.value = ""
    select.addEventListener("change", selection, options)
    label.append(caption, select)
    row.append(image, label)
    if (duplicate || hint) {
      const warning = document.createElement("small")
      warning.id = "capture-import-warning-" + index
      warning.textContent = ((duplicate ? "Duplicate of " + duplicate + ". " : "") + hint).trim()
      select.setAttribute("aria-describedby", warning.id)
      row.append(warning)
    }
    rows.push({ select, blob, hint })
    list.append(row)
  }

  async function load() {
    const candidates = [...existing]
    for (const [offset, file] of files.entries()) {
      const index = offset + 1
      status.textContent = "Preparing photo " + index + " of " + files.length + "…"
      try {
        const prepared = await prepare(file, session.signal)
        if (session.signal.aborted) return
        const duplicate = await duplicateOf(prepared.blob, candidates)
        if (session.signal.aborted) return
        appendRow(index, prepared, duplicate)
        candidates.push({ blob: prepared.blob, label: "photo " + index })
      } catch {
        if (session.signal.aborted) return
        const failure = document.createElement("p")
        failure.textContent = "Photo " + index + " could not be prepared. Try a JPEG or PNG separately."
        list.append(failure)
      }
    }
    ready = true
    selection()
  }
  void load()
}
