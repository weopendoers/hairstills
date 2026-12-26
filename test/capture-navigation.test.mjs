import assert from "node:assert/strict"
import test from "node:test"
import { mountCapture } from "../src/capture.mjs"
import { STANDARD_VIEWS, VIEWS, emptyJournal as newJournal, uid } from "../src/shared.mjs"
import { validate } from "../src/vault.mjs"

class TestNode extends EventTarget {
  constructor(tag) {
    super()
    this.tag = tag
    this.children = []
    this.attributes = new Map()
    this.dataset = {}
    this.classList = new Set()
    this.classList.remove = value => this.classList.delete(value)
    this.style = { setProperty(name, value) { this[name] = value } }
    this.validity = { valid: true }
    this.hidden = false
    this.textContent = ""
  }

  get firstElementChild() { return this.children[0] }

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  setAttribute(name, value) { this.attributes.set(name, value) }
  getAttribute(name) { return this.attributes.get(name) }
  focus() { document.activeElement = document.focused = this }
  contains(node) { return this === node || this.children.some(child => child.contains(node)) }
  click() { this.dispatchEvent(new Event("click")) }
  showModal() { this.open = true }
  close() { this.open = false }
  reportValidity() { return true }
  setCustomValidity(message) { this.validity.valid = !message }

  querySelectorAll(selector) {
    const tags = selector.split(",").map(tag => tag.trim())
    return this.children.flatMap(child => [
      ...(tags.includes(child.tag) ? [child] : []),
      ...child.querySelectorAll(selector)
    ])
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0]
  }
}

// Most of these tests need more angles than a new journal starts with.
function emptyJournal() {
  const journal = newJournal()
  journal.prefs.views = [...STANDARD_VIEWS]
  return journal
}

function checkIn() {
  const photo = () => ({ id: uid(), blob: new Blob(["fictional"], { type: "image/jpeg" }) })
  return {
    id: uid(), date: "2026-04-12", created: 1, condition: "unknown",
    notes: "", photos: { front: photo(), top: photo() }
  }
}

function fixture(context, initial = emptyJournal(), demo = false, options = {}) {
  let journal = initial
  let beforeLeave
  const updates = []
  const labels = []
  const destinations = []
  const navigation = []
  const root = new TestNode("root")
  const document = new TestNode("document")
  document.createElement = tag => new TestNode(tag)
  const previous = globalThis.document
  globalThis.document = document
  const cleanup = mountCapture(root, {
    demo,
    counts: demo ? null : { record: (...args) => labels.push(args) },
    options,
    get: () => journal,
    beforeLeave: handler => { beforeLeave = handler },
    go: async (page, options) => {
      if (await beforeLeave()) {
        destinations.push(page)
        navigation.push({ page, options })
      }
    },
    notify: () => {},
    update: (mutate, options) => new Promise((resolve, reject) => {
      updates.push({
        options,
        reject,
        commit() {
          const next = structuredClone(journal)
          mutate(next)
          validate(next)
          journal = next
          resolve()
        }
      })
    })
  })
  context.after(() => {
    cleanup()
    if (previous) globalThis.document = previous
    else delete globalThis.document
  })
  return {
    updates, destinations, navigation, root, document, labels,
    journal: () => journal,
    details: root.querySelectorAll("details").find(node => node.className === "capture-details"),
    detailsLabel: () => root.querySelectorAll("details").find(node => node.className === "capture-details")
      .firstElementChild.querySelector("span").textContent,
    date: () => root.querySelectorAll("input").find(node => node.type === "date").value,
    leave: options => beforeLeave(options),
    enterNotes(value) {
      const notes = root.querySelector("textarea")
      notes.value = value
      notes.dispatchEvent(new Event("input"))
    },
    button: label => root.querySelectorAll("button").find(button => button.textContent === label),
    activeAngle: () => root.querySelectorAll("button").find(button => button.getAttribute("aria-pressed") === "true")?.dataset.view
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

// Answer the check after a camera shot. It opens a moment later, so a double tap cannot answer it.
async function answer(app, label) {
  const control = app.button(label)
  for (let wait = 0; control.disabled && wait < 100; wait++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(control.disabled, false)
  control.click()
  await tick()
}
const shown = (app, text) => app.root.querySelectorAll("p").some(node => node.textContent.includes(text))
const still = app => app.root.querySelectorAll("div").find(node => node.className === "gallery-stage capture-still")
const decision = app => app.root.querySelectorAll("p").find(node => node.className === "capture-decision-summary").children.map(node => node.textContent)

test("navigation flushes note debounce and waits for the draft write", async context => {
  const app = fixture(context)
  app.enterNotes("Fictional notes from a check-in.")
  assert.equal(app.updates.length, 0)

  let left = false
  const leaving = app.leave().then(allowed => { left = allowed })
  assert.equal(app.updates.length, 1)
  assert.deepEqual(app.updates[0].options, { finishOnNavigation: true })
  await tick()
  assert.equal(left, false)

  app.updates[0].commit()
  await leaving
  assert.equal(left, true)
  assert.equal(app.journal().draft.notes, "Fictional notes from a check-in.")
})

test("navigation is cancelled on draft write failure and retry saves the same notes", async context => {
  const app = fixture(context)
  app.enterNotes("Recover my fictional notes.")
  const leaving = app.leave()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  assert.equal(await leaving, false)
  const retry = app.button("Retry draft save")
  assert.equal(retry.hidden, false)
  assert.equal(app.document.focused, retry)
  assert.equal(app.root.querySelector("textarea").value, "Recover my fictional notes.")

  retry.click()
  const leavingAfterRetry = app.leave()
  app.updates[1].commit()
  assert.equal(await leavingAfterRetry, true)
  assert.equal(app.journal().draft.notes, "Recover my fictional notes.")
})

test("both editions persist the photo quality alone and read the saved selection", async context => {
  for (const demo of [true, false]) {
    await context.test(demo ? "demo" : "personal", async child => {
      const journal = emptyJournal()
      const original = checkIn()
      journal.sessions.push(original)
      const app = fixture(child, journal, demo)
      const control = app.root.querySelectorAll("select").find(node => node.getAttribute("aria-describedby") === "capture-quality-hint")
      const options = app.root.querySelector("form").firstElementChild.children[1]
      assert.equal(options.tag, "details")
      assert.equal(options.firstElementChild.querySelector("span").textContent, "Choose angles")
      assert.equal(options.open, false)
      const summary = options.querySelectorAll("summary").find(node => node.textContent.startsWith("Photo quality"))
      assert.equal(summary.textContent, "Photo quality · Balanced")
      assert.equal(control.value, "balanced")
      control.value = "detail"
      control.dispatchEvent(new Event("change"))
      assert.equal(summary.textContent, "Photo quality · Detail")
      const leaving = app.leave()
      app.updates[0].commit()
      assert.equal(await leaving, true)
      assert.equal(app.journal().prefs.quality, "detail")
      assert.equal(app.journal().draft, null)
      assert.deepEqual(app.journal().sessions[0].photos, original.photos)
    })
  }
})

function mockLibraryCodec(context, app, decode, encodes = []) {
  const previous = globalThis.createImageBitmap
  globalThis.createImageBitmap = decode
  context.after(() => {
    if (previous) globalThis.createImageBitmap = previous
    else delete globalThis.createImageBitmap
  })
  const createElement = app.document.createElement
  app.document.createElement = tag => tag === "canvas" ? {
    getContext() { return { fillRect() {}, drawImage: source => { this.encoded = source.encoded } } },
    toBlob(callback, type, quality) {
      encodes.push([this.width, this.height, quality])
      callback(new Blob([this.encoded ?? "re-encoded fictional photo"], { type }))
    }
  } : createElement(tag)
}

test("demo applies the saved quality to a fictional photo and waits until it is in the draft", async context => {
  const journal = emptyJournal()
  journal.prefs.quality = "detail"
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  const encodes = []
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }), encodes)
  const control = app.root.querySelectorAll("select").find(node => node.getAttribute("aria-describedby") === "capture-quality-hint")
  assert.equal(control.value, "detail")
  assert.ok(app.root.querySelectorAll("input").every(input => input.type !== "file"))
  app.button("Add sample photo").click()
  const leaving = app.leave()
  await tick()
  assert.equal(app.updates.length, 1)
  app.updates[0].commit()
  assert.equal(await leaving, true)
  assert.notEqual(app.journal().draft.photos.front.id, journal.sessions[0].photos.front.id)
  assert.deepEqual(encodes, [[720, 540, 0.92]])
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("photo is small")))
})

test("navigation waits for a library photo to finish decoding and saving", async context => {
  const app = fixture(context)
  const file = new Blob(["fictional input"], { type: "image/png" })
  const bitmap = Promise.withResolvers()
  let closed = false
  mockLibraryCodec(context, app, (selected, options) => {
    assert.equal(selected, file)
    assert.equal(options.imageOrientation, "from-image")
    return bitmap.promise
  })

  app.button("Choose photos").click()
  const picker = app.root.querySelectorAll("input").find(input => input.type === "file")
  picker.files = [file]
  picker.dispatchEvent(new Event("change"))
  let left = false
  const leaving = app.leave().then(allowed => { left = allowed })
  await tick()
  assert.equal(app.updates.length, 0)
  assert.equal(left, false)

  bitmap.resolve({ width: 50, height: 40, close() { closed = true } })
  await tick()
  assert.equal(closed, true)
  assert.equal(app.updates.length, 1)
  assert.equal(left, false)
  app.updates[0].commit()
  await leaving
  assert.equal(left, true)
  assert.equal(app.journal().draft.photos.front.blob.type, "image/jpeg")
})

test("a failed check-in reports only its outcome and a retry counts after commit", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  const save = () => app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  save()
  assert.deepEqual(app.labels, [])
  app.updates[0].reject(Error("Fictional storage issue"))
  await tick()
  assert.deepEqual(app.labels, [["workflow_failed"]])
  assert(app.journal().draft)
  save()
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.labels, [["workflow_failed"], ["workflow_complete"]])
  assert.equal(app.journal().sessions.length, 1)
})

test("successful save and discard let the guard leave without resurrecting a draft", async context => {
  for (const action of ["save", "discard"]) {
    await context.test(action, async inner => {
      const journal = emptyJournal()
      journal.draft = checkIn()
      const app = fixture(inner, journal)
      app.enterNotes("Fictional changes still in the notes field.")

      if (action === "save") {
        app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
      } else {
        app.button("Yes, discard draft").click()
      }
      assert.equal(app.updates.length, 1)
      const leaving = action === "discard" ? app.leave() : null
      app.updates[0].commit()
      if (leaving) assert.equal(await leaving, true)
      await tick()
      assert.deepEqual(app.destinations, action === "save" ? ["journal"] : [])
      assert.equal(app.journal().draft, null)
      assert.equal(app.updates.length, 1)
      assert.equal(app.journal().sessions.length, action === "save" ? 1 : 0)
      assert.deepEqual(app.labels, action === "save" ? [["workflow_complete"]] : [])
    })
  }
})

test("the shutter saves immediately, shows the photo and advances only after Use photo", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))

  app.button("Try camera").click()
  const shutter = app.button("Take photo")
  assert.equal(app.document.focused, shutter)
  const guide = app.root.querySelectorAll("details").find(item => item.firstElementChild.getAttribute("aria-label") === "Front guide")
  assert.ok(guide)
  const camera = app.root.querySelector("dialog")
  assert.ok(camera.open)
  assert.ok(camera.querySelectorAll("button").includes(shutter))
  assert.ok(camera.querySelectorAll("details").includes(guide))
  assert.match(guide.querySelectorAll("div").find(node => node.className === "camera-examples").innerHTML, /front-woman\.jpg/)
  guide.open = true
  shutter.click()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.equal(guide.firstElementChild.getAttribute("aria-label"), "Front guide")
  assert.equal(app.updates.length, 1)
  assert.equal(still(app).hidden, false)
  assert.equal(app.button("Use photo").disabled, true)
  app.updates[0].commit()
  await tick()
  // The photo is already in the draft while it waits for an answer.
  assert.ok(app.journal().draft.photos.front)
  assert.equal(app.activeAngle(), "front")
  assert.equal(still(app).firstElementChild.alt, "Front photo")
  assert.deepEqual(decision(app), ["Next: Top", "This photo is small, so fine detail may be hard to see. You can still use it."])
  await answer(app, "Use photo")
  assert.equal(still(app).hidden, true)
  assert.equal(app.updates.length, 1)
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.button("Take photo"), shutter)
  assert.equal(guide.open, false)
  assert.equal(guide.firstElementChild.getAttribute("aria-label"), "Top guide")
  assert.match(guide.querySelectorAll("div").find(node => node.className === "camera-examples").innerHTML, /top-woman\.jpg/)
  assert.match(guide.querySelector("p").textContent, /directly above/)
  assert.equal(app.document.focused, shutter)

  app.button("Front").click()
  app.button("Done").click()
  assert.equal(app.activeAngle(), "front")
  assert.ok(app.button("Add sample photo"))
  assert.ok(!app.root.querySelectorAll("details").includes(guide))
  assert.equal(app.button("Delete photo").hidden, false)
  app.button("Delete photo").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.deepEqual(app.journal().draft.photos, {})
})

test("a failed import stays on its angle and shows the saved preview on retry", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.journal().draft, null)
  const retry = app.button("Retry draft save")
  assert.equal(app.document.focused, retry)
  retry.click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.ok(app.root.querySelectorAll("img").some(image => image.alt === "Front photo"))
  assert.ok(app.journal().draft.photos.front)
})

function angleChoice(app, name) {
  return app.root.querySelectorAll("label").find(label => label.className === "capture-choice" &&
    label.querySelectorAll("span")[1].textContent === name).querySelector("input")
}

function chooseAngle(app, name, checked = true) {
  const input = angleChoice(app, name)
  input.checked = checked
  input.dispatchEvent(new Event("change"))
  return input
}

test("ticking areas sets the angles directly, in a steady order, without a draft", async context => {
  const app = fixture(context)
  assert.ok(!app.root.querySelectorAll("summary").some(node => /\bAI\b/.test(node.textContent)))
  assert.deepEqual(["Front", "Top", "Crown", "Back", "Center part"].map(name => angleChoice(app, name).checked),
    [true, true, true, true, false])
  chooseAngle(app, "Top", false)
  chooseAngle(app, "Back", false)
  chooseAngle(app, "Front", false)
  assert.equal(app.activeAngle(), "crown")
  chooseAngle(app, "Left temple")
  chooseAngle(app, "Front")
  const last = app.updates.at(-1)
  last.commit()
  assert.equal(await app.leave(), true)
  assert.deepEqual(app.journal().prefs.views, ["front", "crown", "left-temple"])
  assert.equal(app.journal().draft, null)
  app.button("Continue to photos").click()
  assert.equal(app.document.focused, app.button("Crown"))
})

test("the last angle stays chosen, and a photographed angle stays in the check-in when unticked", async context => {
  const journal = emptyJournal()
  journal.prefs.views = ["front"]
  journal.draft = checkIn()
  const app = fixture(context, journal)
  const front = chooseAngle(app, "Front", false)
  assert.equal(front.checked, true)
  assert.equal(app.updates.length, 0)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent === "Keep at least one angle."))
  chooseAngle(app, "Crown")
  chooseAngle(app, "Front", false)
  assert.ok(app.button("Front"))
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.startsWith("Front stays in this check-in")))
  app.updates.at(-1).commit()
  assert.equal(await app.leave(), true)
  assert.deepEqual(app.journal().prefs.views, ["crown"])
  assert.deepEqual(Object.keys(app.journal().draft.photos), ["front", "top"])
})

test("saved custom angles and their order load, and an unticked custom angle can return", async context => {
  const journal = emptyJournal()
  const custom = { id: "custom-" + uid(), label: "Scar" }
  journal.prefs.custom = [custom]
  journal.prefs.views = ["back", custom.id, "front"]
  validate(journal)
  const app = fixture(context, journal)
  const tabs = () => app.root.querySelectorAll("button").filter(node => node.dataset.view).map(node => node.textContent)
  assert.deepEqual(tabs(), ["Back", "Scar", "Front"])
  chooseAngle(app, "Scar", false)
  assert.deepEqual(tabs(), ["Back", "Front"])
  chooseAngle(app, "Scar")
  app.updates.at(-1).commit()
  assert.equal(await app.leave(), true)
  assert.deepEqual(app.journal().prefs.views, ["back", custom.id, "front"])
  assert.deepEqual(app.journal().prefs.custom, [custom])
})

test("Undo never removes a new photo from an angle out of view, and names a change elsewhere", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  app.button("Top").click()
  assert.equal(app.button("Undo change to Front").hidden, true)
  app.button("Front").click()
  app.button("Delete photo").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.button("Undo").hidden, false)
  app.button("Top").click()
  app.button("Undo change to Front").click()
  app.updates[2].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.ok(app.journal().draft.photos.front)
})

test("length or notes without a photo explain what is missing beside a disabled save", async context => {
  const app = fixture(context)
  const save = app.button("Save check-in")
  const explains = () => app.root.querySelectorAll("p").some(node =>
    !node.hidden && node.textContent.startsWith("Add a photo to save this check-in."))
  assert.equal(save.hidden, true)
  assert.equal(explains(), false)
  const length = app.details.querySelectorAll("label").find(label =>
    label.firstElementChild.textContent === "Hair length in cm (optional)").querySelector("input")
  length.value = "12"
  length.dispatchEvent(new Event("input"))
  assert.equal(save.hidden, false)
  assert.equal(save.disabled, true)
  assert.equal(explains(), true)
  const asks = () => app.root.querySelectorAll("p").some(node => node.textContent.includes("Check the hair length. 8,000 cm"))
  assert.equal(asks(), false)
  length.value = "8000"
  length.dispatchEvent(new Event("input"))
  assert.equal(asks(), true)
  length.value = "12"
  length.dispatchEvent(new Event("input"))
  assert.equal(asks(), false)
  const leaving = app.leave()
  app.updates[0].commit()
  assert.equal(await leaving, true)
  assert.deepEqual(app.journal().draft.observations, [{ metric: "32", view: "", value: 12 }])
  assert.equal(app.journal().sessions.length, 0)
})

test("optional observations and events use the journal format and survive an interrupted capture", async context => {
  const app = fixture(context)
  const names = app.root.querySelectorAll("label").map(label => label.firstElementChild?.textContent)
  assert.ok(names.includes("Flakes") && !names.includes("Curl pattern") && !names.includes("Oily scalp"))
  const dry = app.root.querySelectorAll("label").find(label => label.firstElementChild.textContent === "Dry or frizzy hair")
  const dryControl = dry.querySelector("select")
  dryControl.value = "0"
  dryControl.dispatchEvent(new Event("change"))
  const length = app.root.querySelectorAll("input").find(input => input.type === "number")
  length.value = "13.75"
  length.dispatchEvent(new Event("input"))
  const eventChoice = app.root.querySelectorAll("label").find(label => label.firstElementChild.textContent === "Add event")
    .querySelector("select")
  eventChoice.value = "cut"
  eventChoice.dispatchEvent(new Event("change"))
  app.updates[0].commit()
  await tick()
  const note = app.root.querySelectorAll("label").find(label => label.firstElementChild.textContent === "Event note (optional)")
    .querySelector("input")
  note.value = "Fictional haircut"
  note.dispatchEvent(new Event("input"))
  const leaving = app.leave()
  app.updates[1].commit()
  assert.equal(await leaving, true)
  assert.deepEqual(app.journal().draft.observations, [
    { metric: "21", view: "", value: 0 },
    { metric: "32", view: "", value: 13.75 }
  ])
  assert.deepEqual(app.journal().draft.events, [{ type: "cut", note: "Fictional haircut" }])
})

test("a targeted capture opens the requested angle and returns to AI with the newly saved check-in", async context => {
  const journal = emptyJournal()
  const previous = checkIn()
  journal.sessions.push(previous)
  const options = {
    view: "top",
    returnToAI: { sessionIds: [previous.id], views: ["top"], metrics: ["01"], baselineId: previous.id }
  }
  const app = fixture(context, journal, true, options)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  assert.equal(app.activeAngle(), "top")
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.equal(app.activeAngle(), "top")
  const id = app.journal().draft.id
  app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft, null)
  assert.deepEqual(app.journal().prefs.views, journal.prefs.views)
  assert.deepEqual(app.navigation, [{
    page: "ai", options: { ...options.returnToAI, sessionIds: [previous.id, id] }
  }])
})

test("the retake notice explains which readings go and undo restores the exact reading", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.observations = [
    { metric: "01", view: "top", value: 0 },
    { metric: "12", view: "", value: 3 }
  ]
  journal.sessions.push(original)
  const app = fixture(context, journal, true, { editId: original.id, view: "top" })
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))

  const notice = app.root.querySelectorAll("p").find(node => node.textContent.includes("clears its readings"))
  assert.equal(notice?.hidden, false)
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const persisted = app.journal()
  assert.notEqual(persisted.draft.photos.top.id, original.photos.top.id)
  assert.deepEqual(persisted.draft.observations, [original.observations[1]])
  assert.deepEqual(persisted.sessions[0].observations, original.observations)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("clears 1 reading")))

  app.button("Undo").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft.photos.top.id, original.photos.top.id)
  assert.deepEqual(app.journal().draft.observations, [...original.observations].reverse())
  assert.equal(notice.hidden, false)
})

function selectField(app, label, value) {
  const input = app.root.querySelectorAll("label")
    .find(node => node.firstElementChild.textContent === label).querySelector("select")
  input.value = value
  input.dispatchEvent(new Event("change"))
  return input
}

test("angle examples are separate from the draft, and custom angles never borrow a sample", context => {
  const journal = emptyJournal()
  const custom = { id: "custom-" + uid(), label: "Other angle" }
  journal.prefs.custom.push(custom)
  journal.prefs.views.push("left-temple", custom.id)
  const app = fixture(context, journal)
  assert.equal(app.root.querySelector("ul").dataset.compact, "false")
  const instruction = app.root.querySelectorAll("div").find(node => node.className === "capture-instruction")
  const [examples] = instruction.children
  // Every built-in angle uses the same pair, with the same label and size.
  const shape = html => html.replaceAll(/src="[^"]+"|data-angle="[^"]+"|aria-label="[^"]+"/g, "")
  let first
  for (const [view, name] of [["front", "Front"], ["top", "Top"], ["crown", "Crown"], ["back", "Back"], ["left-temple", "Left temple"]]) {
    app.button(name).click()
    assert.equal(examples.hidden, false)
    assert.ok(examples.innerHTML.includes('aria-label="' + name + ', example photos of a woman and a man"'))
    assert.match(examples.innerHTML, new RegExp(view + "-woman\\.jpg.*" + view + "-man\\.jpg"))
    assert.equal(examples.innerHTML.split("<span>Example</span>").length, 3)
    first ??= shape(examples.innerHTML)
    assert.equal(shape(examples.innerHTML), first)
  }
  app.button("Other angle").click()
  assert.equal(app.document.focused, app.button("Other angle"))
  assert.equal(examples.hidden, true)
  assert.equal(app.journal().draft, null)
  assert.equal(app.updates.length, 0)
})

test("one shot reveals the primary save action without opening optional settings or details", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  const form = app.root.querySelector("form")
  const [header, shot, details, discard, hint, footer] = form.children
  assert.equal(discard.hidden, true)
  assert.equal(header.querySelector("details").open, false)
  assert.ok(shot.querySelectorAll("button").includes(app.button("Try camera")))
  assert.ok(shot.querySelectorAll("button").includes(app.button("Add sample photo")))
  assert.equal(app.button("Skip angle"), undefined)
  assert.equal(shot.querySelector("ul").dataset.compact, "true")
  assert.equal(hint.textContent, "One photo is enough.")
  assert.equal(hint.hidden, false)
  assert.match(app.button("Try camera").className, /primary/)
  assert.equal(details, app.details)
  assert.equal(Boolean(details.open), false)
  assert.equal(app.detailsLabel(), "Add length or notes")
  assert.ok(shot.querySelectorAll("input").some(input => input.type === "date"))
  assert.equal(details.querySelectorAll("input").some(input => input.type === "date"), false)
  assert.ok(details.contains(app.button("Save & review with AI")))
  const save = app.button("Save check-in")
  assert.ok(footer.querySelectorAll("button").includes(save))
  assert.equal(save.disabled, true)
  assert.equal(save.hidden, true)
  app.button("Add sample photo").click()
  await tick()
  assert.equal(app.button("Front").disabled, true)
  app.updates[0].commit()
  await tick()
  assert.equal(save.disabled, false)
  assert.equal(save.hidden, false)
  assert.equal(save.className, "primary")
  assert.doesNotMatch(app.button("Try camera").className, /primary/)
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.button("Front").getAttribute("aria-label"), "Front, photo added")
  assert.equal(hint.hidden, true)
  assert.equal(Boolean(discard.hidden), false)
  assert.equal(Boolean(details.open), false)
  form.dispatchEvent(new Event("submit", { cancelable: true }))
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.destinations, ["journal"])
  assert.deepEqual(Object.keys(app.journal().sessions.find(row => row.id !== journal.sessions[0].id).photos), ["front"])
})

test("a timed shutter takes one photo, waits for an answer, and a later retake keeps the earlier photo until then", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] })
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Try camera").click()
  const framing = selectField(app, "Framing", "grid")
  const guide = app.root.querySelectorAll("div").find(node => node.className === "capture-guide")
  assert.equal(guide.dataset.framing, "grid")
  const timer = selectField(app, "Timer", "3")
  assert.deepEqual(timer.children.map(node => node.value), ["0", "3", "5", "10"])
  const shutter = app.button("Take in 3s")
  shutter.click()
  assert.equal(app.button("Cancel timer"), shutter)
  const countdown = app.root.querySelectorAll("div").find(node => node.className === "capture-countdown")
  assert.equal(countdown.getAttribute("role"), "status")
  assert.equal(countdown.textContent, "3s")
  context.mock.timers.tick(2000)
  assert.equal(countdown.textContent, "1s")
  assert.equal(app.updates.length, 0)
  context.mock.timers.tick(1000)
  await tick()
  assert.equal(app.updates.length, 1)
  assert.equal(app.activeAngle(), "front")
  app.updates[0].commit()
  await tick()
  const first = app.journal().draft.photos.front.id
  context.mock.timers.tick(60000)
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.updates.length, 1)
  await answer(app, "Use photo")
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.button("Take in 3s"), shutter)
  shutter.click()
  app.button("Front").click()
  context.mock.timers.tick(12000)
  await tick()
  assert.equal(app.updates.length, 1)
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.document.focused, shutter)
  assert.equal(selectField(app, "Framing", "none"), framing)
  assert.equal(guide.dataset.framing, "none")
  assert.ok(app.root.querySelectorAll("option").some(option => option.textContent.startsWith("Photo being replaced")))
  selectField(app, "Timer", "0")
  shutter.click()
  await tick()
  app.updates[1].commit()
  await tick()
  assert.notEqual(app.journal().draft.photos.front.id, first)
  assert.deepEqual(app.journal().draft.history.map(entry => [entry.view, entry.photo.id]), [["front", first]])
  await answer(app, "Use photo")
  app.updates[2].commit()
  await tick()
  assert.equal(app.journal().draft.history, undefined)
  app.button("Undo change to Front").click()
  app.updates[3].commit()
  await tick()
  assert.equal(app.journal().draft.photos.front.id, first)
})

test("retakes start clear even after using the overlay on another angle or reopening the camera", context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  journal.draft = checkIn()
  journal.prefs.views = ["front", "top"]
  const app = fixture(context, journal, true)
  const overlay = () => app.root.querySelectorAll("img").find(node => node.className === "capture-reference")
  const opacity = () => app.root.querySelectorAll("input").find(node => node.type === "range")
  app.button("Try camera").click()
  assert.equal(opacity().value, "0")
  assert.equal(overlay(), undefined)
  opacity().value = "40"
  opacity().dispatchEvent(new Event("input"))
  assert.equal(overlay().style.opacity, "0.4")
  app.button("Top").click()
  assert.equal(overlay(), undefined)
  assert.equal(opacity().value, "0")
  opacity().value = "25"
  opacity().dispatchEvent(new Event("input"))
  assert.ok(overlay())
  app.button("Close camera").click()
  app.button("Try camera").click()
  assert.equal(overlay(), undefined)
})

test("deleting a photo in the camera cancels the timer, keeps shooting available and allows undo", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] })
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Try camera").click()
  const finder = app.root.querySelector("dialog")
  app.button("Take photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const id = app.journal().draft.photos.front.id
  await answer(app, "Use photo")
  assert.equal(app.activeAngle(), "top")
  app.button("Front").click()
  selectField(app, "Timer", "3")
  app.button("Take in 3s").click()
  const remove = finder.querySelectorAll("button").find(node => node.textContent === "Delete Front")
  assert.equal(remove.hidden, false)
  remove.click()
  app.updates[1].commit()
  context.mock.timers.tick(5000)
  await tick()
  assert.equal(app.updates.length, 2)
  assert.deepEqual(app.journal().draft.photos, {})
  assert.equal(finder.open, true)
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.button("Done").disabled, true)
  assert.equal(app.document.focused, app.button("Undo"))
  app.button("Undo").click()
  app.updates[2].commit()
  await tick()
  assert.equal(app.journal().draft.photos.front.id, id)
  assert.equal(finder.open, true)
  assert.equal(app.button("Done").disabled, false)
})

test("undo at the photo limit returns to a visible angle when the temporary empty slot disappears", async context => {
  const journal = emptyJournal()
  journal.prefs.views = ["front"]
  const custom = journal.prefs.custom = Array.from({ length: 16 }, (_, index) =>
    ({ id: "custom-" + uid(), label: "Angle " + index }))
  const photos = () => Object.fromEntries(custom.map(({ id }) => [id, checkIn().photos.top]))
  journal.sessions.push({ ...checkIn(), photos: photos() }, checkIn())
  journal.draft = { ...checkIn(), photos: photos() }
  validate(journal)
  const app = fixture(context, journal, true)
  app.button("Try camera").click()
  app.button("Delete Angle 0").click()
  app.updates[0].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  app.button("Undo change to Angle 0").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.activeAngle(), custom[0].id)
  assert.deepEqual(app.journal().draft.photos, journal.draft.photos)
})

test("deleting a selected retake leaves other angles intact and a failed write can be retried", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  journal.sessions.push(original)
  const app = fixture(context, journal, true, { editId: original.id, view: "top" })
  app.button("Try camera").click()
  app.button("Delete Top").click()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(app.root.querySelector("dialog").open, false)
  assert.equal(app.document.focused, app.button("Retry draft save"))
  app.button("Retry draft save").click()
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.journal().draft.photos, { front: original.photos.front })
  assert.deepEqual(app.journal().sessions[0], original)
  app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  await tick()
  app.updates[2].commit()
  await tick()
  assert.deepEqual(app.journal().sessions[0].photos, { front: original.photos.front })
})

test("canceling a timer cannot leave a delayed shot behind", async context => {
  for (const action of ["cancel", "escape", "change timer", "angle", "close", "hide", "leave"]) {
    await context.test(action, async child => {
      child.mock.timers.enable({ apis: ["setInterval"] })
      const journal = emptyJournal()
      journal.sessions.push(checkIn())
      const app = fixture(child, journal, true)
      let decoded = 0
      mockLibraryCodec(child, app, async () => {
        decoded++
        return { width: 720, height: 540, close() {} }
      })
      app.button("Try camera").click()
      selectField(app, "Timer", "10")
      app.button("Take in 10s").click()
      child.mock.timers.tick(2500)
      if (action === "cancel") app.button("Cancel timer").click()
      if (action === "escape") app.document.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }))
      if (action === "change timer") selectField(app, "Timer", "5")
      if (action === "angle") app.button("Top").click()
      if (action === "close") app.button("Close camera").click()
      if (action === "hide") {
        app.document.visibilityState = "hidden"
        app.document.dispatchEvent(new Event("visibilitychange"))
        app.document.visibilityState = "visible"
      }
      if (action === "leave") assert.equal(await app.leave(), true)
      child.mock.timers.tick(15000)
      await tick()
      assert.equal(decoded, 0)
      assert.equal(app.updates.length, 0)
      assert.equal(app.button("Cancel timer"), undefined)
    })
  }
})

// A resumed draft opens on a photo it has. New photos start from an empty angle.
function nextAngle(app) {
  app.root.querySelectorAll("button").find(node => node.dataset.view && !node.getAttribute("aria-label")?.endsWith(", photo added")).click()
}

function chooseFiles(app, files, button = "Choose photos") {
  app.button(button).click()
  const picker = app.root.querySelectorAll("input").find(input => input.type === "file")
  picker.files = files
  picker.dispatchEvent(new Event("change"))
  return app.root.querySelector("dialog")
}

const file = () => new Blob(["fictional input"], { type: "image/png" })

function confirmDate(app) {
  const check = app.root.querySelector("dialog").querySelectorAll("input").find(node => node.type === "checkbox")
  assert.equal(check.disabled, false)
  check.checked = true
  check.dispatchEvent(new Event("change"))
  return check
}

test("review multiple photos locally, preserve filled angles and undo the group in one write", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  let closed = 0
  const encodes = []
  mockLibraryCodec(context, app, async (_file, options) => {
    assert.equal(options.imageOrientation, "from-image")
    return { width: 2000, height: 4000, close() { closed++ } }
  }, encodes)
  nextAngle(app)
  const dialog = chooseFiles(app, [file(), file(), file()])
  assert.equal(dialog.open, true)
  assert.equal(await app.leave(), false)
  await tick()
  assert.equal(closed, 3)
  assert.equal(app.updates.length, 0)
  assert.equal(dialog.querySelectorAll("img").length, 3)
  assert.deepEqual(encodes.slice(0, 2), [[1280, 2560, 0.9], [160, 320, 0.82]])
  assert.ok(dialog.querySelectorAll("small").some(node => node.textContent.includes("Duplicate of photo 1")))
  const add = app.button("Add to draft")
  assert.equal(add.disabled, true)
  const choices = dialog.querySelectorAll("select")
  assert.deepEqual(choices.map(node => node.value), ["", "", ""])
  assert.deepEqual(choices[0].children.map(node => node.value), ["", "crown", "back",
    ...Object.keys(VIEWS).filter(view => !STANDARD_VIEWS.includes(view)), "skip"])
  selectField(app, "Angle for photo 1", "front")
  add.click()
  assert.equal(app.updates.length, 0)
  selectField(app, "Angle for photo 1", "back")
  const option = (select, value) => select.children.find(item => item.value === value)
  assert.equal(option(choices[0], "back").disabled, false)
  assert.equal(option(choices[1], "back").disabled, true)
  assert.equal(option(choices[1], "skip").disabled, false)
  selectField(app, "Angle for photo 1", "skip")
  assert.equal(option(choices[1], "back").disabled, false)
  selectField(app, "Angle for photo 1", "back")
  // Also reject a duplicate introduced without using the native picker.
  selectField(app, "Angle for photo 2", "back")
  assert.equal(add.disabled, true)
  add.click()
  assert.equal(app.updates.length, 0)
  selectField(app, "Angle for photo 2", "crown")
  assert.equal(add.disabled, true)
  selectField(app, "Angle for photo 3", "skip")
  assert.equal(add.disabled, true)
  confirmDate(app)
  assert.equal(add.disabled, false)
  add.click()
  add.click()
  assert.equal(dialog.open, false)
  assert.deepEqual(dialog.children, [])
  const leaving = app.leave()
  await tick()
  assert.equal(app.updates.length, 1)
  app.updates[0].commit()
  assert.equal(await leaving, true)
  const draft = app.journal().draft
  assert.equal(draft.photos.front.id, journal.draft.photos.front.id)
  assert.equal(draft.photos.top.id, journal.draft.photos.top.id)
  assert.equal(draft.photos.back.blob.type, "image/jpeg")
  assert.notEqual(draft.photos.back.id, draft.photos.crown.id)
  assert.equal(app.activeAngle(), "back")
  app.button("Undo import").click()
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.journal().draft, journal.draft)
})

test("canceling while the first file decodes drops late work and frees the bitmap", async context => {
  const app = fixture(context)
  const bitmap = Promise.withResolvers()
  let closed = false
  let calls = 0
  mockLibraryCodec(context, app, () => {
    calls++
    return bitmap.promise
  })
  const dialog = chooseFiles(app, [file(), file()])
  assert.equal(app.button("Add to draft").disabled, true)
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }))
  bitmap.resolve({ width: 2000, height: 1500, close() { closed = true } })
  await tick()
  assert.equal(closed, true)
  assert.equal(calls, 1)
  assert.equal(dialog.open, false)
  assert.equal(dialog.children.length, 0)
  assert.equal(app.updates.length, 0)
  assert.equal(await app.leave(), true)
})

test("only the explicitly assigned JPEGs enter the draft, even in a different order", async context => {
  const app = fixture(context)
  const files = [file(), file(), file()]
  mockLibraryCodec(context, app, async input => ({
    width: 1500, height: 2100, encoded: "prepared " + files.indexOf(input), close() {}
  }))
  chooseFiles(app, files)
  await tick()
  selectField(app, "Angle for photo 1", "crown")
  selectField(app, "Angle for photo 2", "skip")
  selectField(app, "Angle for photo 3", "front")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const { photos } = app.journal().draft
  assert.equal(await photos.crown.blob.text(), "prepared 0")
  assert.equal(await photos.front.blob.text(), "prepared 2")
  assert.deepEqual(Object.keys(photos).sort(), ["crown", "front"])
  assert.equal(app.activeAngle(), "back")
})

test("a broken file can be skipped and a failed batch write retries without reprocessing", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  journal.draft.photos.front.blob = new Blob(["re-encoded fictional photo"], { type: "image/jpeg" })
  const app = fixture(context, journal)
  const problem = file()
  let calls = 0
  mockLibraryCodec(context, app, async input => {
    calls++
    return { width: input === problem ? 0 : 3000, height: 1800, close() {} }
  })
  nextAngle(app)
  const dialog = chooseFiles(app, [problem, file()])
  await tick()
  assert.ok(dialog.querySelectorAll("p").some(node => node.textContent.includes("Photo 1 could not be prepared")))
  assert.ok(dialog.querySelectorAll("small").some(node => node.textContent.includes("Duplicate of Front")))
  assert.ok(dialog.querySelectorAll("p").some(node => node.textContent.includes("1 unreadable")))
  selectField(app, "Angle for photo 2", "crown")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(await app.leave(), false)
  assert.equal(app.journal().draft.photos.crown, undefined)
  assert.equal(app.activeAngle(), "crown")
  app.button("Retry draft save").click()
  app.updates[1].commit()
  await tick()
  assert.equal(calls, 2)
  assert.equal(app.activeAngle(), "back")
  assert.ok(app.journal().draft.photos.crown)
  assert.equal(app.journal().draft.photos.back, undefined)
})

test("batch review is bounded and unavailable for a single target or a replacement", async context => {
  const app = fixture(context)
  const dialog = chooseFiles(app, Array.from({ length: 17 }, file))
  assert.ok(!dialog.open)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("up to 16 photos")))
  assert.equal(app.updates.length, 0)
  for (const replace of [true, false]) {
    await context.test(replace ? "replacement" : "target", child => {
      const journal = emptyJournal()
      const previous = checkIn()
      journal.sessions.push(previous)
      const options = replace ? { editId: previous.id, view: "front" } : { view: "top" }
      const target = fixture(child, journal, false, options)
      const label = replace ? "Replace from library" : "Choose photo"
      const dialog = chooseFiles(target, [file(), file()], label)
      assert.ok(!dialog.open)
      assert.equal(target.updates.length, 0)
      assert.equal(target.root.querySelectorAll("input").find(node => node.type === "file").multiple, false)
    })
  }
})

test("personal camera keeps portrait dimensions, requests no audio and stops on backgrounding", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] })
  const app = fixture(context)
  const track = new EventTarget()
  let stopped = 0
  track.stop = () => { stopped++ }
  const requests = []
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] }
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { async getUserMedia(options) { requests.push(options); return stream } }
  })
  context.after(() => { delete navigator.mediaDevices })
  const encodes = []
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), encodes)
  const create = app.document.createElement
  app.document.createElement = tag => {
    const node = create(tag)
    if (tag === "video") Object.assign(node, {
      videoWidth: 1080, videoHeight: 1920, readyState: 3, play() {}, pause() {}
    })
    return node
  }
  app.button("Take photo").click()
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].audio, false)
  assert.deepEqual(requests[0].video.facingMode, { ideal: "environment" })
  const video = app.root.querySelector("video")
  const area = app.root.querySelectorAll("div").find(node => node.className === "capture-image-area")
  assert.equal(area.style["--ratio"], String(1080 / 1920))
  selectField(app, "Timer", "5")
  app.button("Take in 5s").click()
  context.mock.timers.tick(5000)
  await tick()
  assert.deepEqual(encodes, [[1080, 1920, 0.9]])
  app.updates[0].commit()
  await answer(app, "Use photo")
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.root.querySelector("video"), video)
  Object.assign(video, { videoWidth: 1920, videoHeight: 1080 })
  video.dispatchEvent(new Event("resize"))
  assert.equal(area.style["--ratio"], String(1920 / 1080))
  app.button("Take in 5s").click()
  app.document.visibilityState = "hidden"
  app.document.dispatchEvent(new Event("visibilitychange"))
  assert.equal(stopped, 1)
  assert.equal(video.srcObject, null)
  context.mock.timers.tick(8000)
  await tick()
  assert.equal(encodes.length, 1)
  assert.equal(app.updates.length, 1)
})

test("a batch retry cannot finish a later photo before its own write succeeds", async context => {
  for (const result of ["success", "failure"]) {
    await context.test(result, async child => {
      const app = fixture(child)
      mockLibraryCodec(child, app, async () => ({ width: 2000, height: 1500, close() {} }))
      chooseFiles(app, [file(), file()])
      await tick()
      selectField(app, "Angle for photo 1", "front")
      selectField(app, "Angle for photo 2", "top")
      confirmDate(app)
      app.button("Add to draft").click()
      await tick()
      app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
      await tick()
      app.button("Retry draft save").click()
      app.button("Back").click()
      chooseFiles(app, [file()])
      await tick()
      assert.equal(app.updates.length, 3)
      app.updates[1].commit()
      await tick()
      assert.deepEqual(Object.keys(app.journal().draft.photos), ["front", "top"])
      assert.equal(app.activeAngle(), "back")
      assert.ok(app.root.querySelectorAll("p").some(node => node.textContent === "Saving Back photo…"))
      if (result === "failure") {
        app.updates[2].reject(new DOMException("Full", "QuotaExceededError"))
        await tick()
        assert.equal(app.activeAngle(), "back")
        assert.equal(app.button("Retry draft save").hidden, false)
        assert.ok(!app.root.querySelectorAll("p").some(node => node.textContent.includes("Back photo saved")))
        app.button("Retry draft save").click()
      }
      app.updates.at(-1).commit()
      await tick()
      assert.ok(app.journal().draft.photos.back)
      assert.equal(app.activeAngle(), "back")
      assert.ok(app.root.querySelectorAll("img").some(image => image.alt === "Back photo"))
      assert.ok(!app.root.querySelectorAll("p").some(node => node.textContent === "Saving Back photo…"))
    })
  }
})

test("leaving rechecks photo work started during a pending note write", async context => {
  for (const action of ["decode", "review"]) {
    await context.test(action, async child => {
      const app = fixture(child)
      const bitmap = Promise.withResolvers()
      mockLibraryCodec(child, app, () => bitmap.promise)
      app.enterNotes("Fictional note")
      let decision
      const leaving = app.leave().then(value => { decision = value })
      const dialog = chooseFiles(app, action === "review" ? [file(), file()] : [file()])
      app.updates[0].commit()
      await tick()
      if (action === "review") {
        assert.equal(decision, false)
        assert.equal(dialog.open, true)
        dialog.querySelectorAll("button").find(button => button.textContent === "Cancel").click()
        bitmap.resolve({ width: 2000, height: 1500, close() {} })
        await tick()
        assert.equal(await app.leave(), true)
        assert.equal(app.updates.length, 1)
      } else {
        assert.equal(decision, undefined)
        bitmap.resolve({ width: 2000, height: 1500, close() {} })
        await tick()
        assert.equal(decision, undefined)
        app.updates[1].commit()
        await leaving
        assert.equal(decision, true)
        assert.ok(app.journal().draft.photos.front)
      }
      assert.equal(app.journal().draft.notes, "Fictional note")
    })
  }
})

test("opening the library during a draft flush cancels departure before the file event", async context => {
  const app = fixture(context)
  app.enterNotes("Fictional note")
  const leaving = app.leave()
  app.button("Choose photos").click()
  app.updates[0].commit()
  assert.equal(await leaving, false)
  const picker = app.root.querySelectorAll("input").find(input => input.type === "file")
  picker.dispatchEvent(new Event("cancel"))
  assert.equal(await app.leave(), true)
})

test("new notes during a photo retry keep focus and retire only the saved photo warning", async context => {
  const app = fixture(context)
  mockLibraryCodec(context, app, async () => ({ width: 2000, height: 1500, close() {} }))
  chooseFiles(app, [file()])
  await tick()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  app.button("Retry draft save").click()
  const notes = app.root.querySelector("textarea")
  notes.focus()
  app.enterNotes("More fictional notes")
  app.updates[1].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.document.focused, notes)
  assert.ok(app.journal().draft.photos.front)
  const messages = app.root.querySelectorAll("p").map(node => node.textContent)
  assert.ok(!messages.some(text => text.includes("waiting to be saved")))
  assert.ok(messages.includes("Draft has unsaved changes."))
  const leaving = app.leave()
  app.updates[2].commit()
  assert.equal(await leaving, true)
  assert.equal(app.journal().draft.notes, notes.value)
})

test("restored duplicate angle labels stay distinct from each other and Skip without changing IDs", async context => {
  const journal = emptyJournal()
  const custom = ["Crown", "  crown ", "Skip", "", "Crown · Custom 1"].map(label => ({ id: "custom-" + uid(), label }))
  journal.prefs.custom = custom
  journal.prefs.views = ["crown", ...custom.map(item => item.id)]
  validate(journal)
  const app = fixture(context, journal)
  mockLibraryCodec(context, app, async () => ({ width: 2000, height: 1500, close() {} }))
  const dialog = chooseFiles(app, [file(), file()])
  await tick()
  const choices = dialog.querySelector("select").children
  const normalized = choices.map(option => option.textContent.trim().toLowerCase())
  assert.equal(new Set(normalized).size, choices.length)
  assert.ok(!normalized.includes(""))
  assert.equal(choices[1].textContent, "Crown")
  assert.equal(choices[2].textContent, "Crown · Custom 1")
  // The angles of this journal come first and have a button. The rest are only offered here.
  for (const option of choices.slice(1, 7)) assert.equal(app.button(option.textContent).dataset.view, option.value)
  selectField(app, "Angle for photo 1", "crown")
  selectField(app, "Angle for photo 2", custom[0].id)
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.deepEqual(Object.keys(app.journal().draft.photos), ["crown", custom[0].id])
  assert.deepEqual(app.journal().prefs.custom, custom)
  const rename = app.root.querySelectorAll("button").find(node =>
    node.getAttribute("aria-label") === "Rename Crown · Custom 1")
  rename.click()
  const editor = app.document.focused
  assert.equal(editor.value, "Crown")
  editor.value = "Whorl detail"
  app.button("Save name").click()
  assert.equal(app.document.focused.getAttribute("aria-label"), "Rename Whorl detail")
  assert.equal(app.button("Whorl detail").dataset.view, custom[0].id)
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().prefs.custom[0].label, "Whorl detail")
})

function reviewDate(dialog, value) {
  const input = dialog.querySelectorAll("input").find(node => node.type === "date")
  input.value = value
  input.dispatchEvent(new Event("input"))
  return input
}

test("every readable file needs a decision and the exact date needs confirmation before a batch write", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  mockLibraryCodec(context, app, async () => ({ width: 1900, height: 1600, close() {} }))
  nextAngle(app)
  const dialog = chooseFiles(app, [file(), file()])
  await tick()
  const [date, check] = dialog.querySelectorAll("input")
  const add = app.button("Add to draft")
  assert.equal(date.value, journal.draft.date)
  assert.equal(check.checked, false)
  selectField(app, "Angle for photo 1", "crown")
  assert.equal(check.disabled, true)
  assert.ok(dialog.querySelectorAll("p").some(node => node.textContent.includes("1 to review")))
  add.click()
  selectField(app, "Angle for photo 2", "skip")
  assert.equal(check.disabled, false)
  assert.ok(dialog.querySelectorAll("p").some(node => node.textContent.includes("1 skipped")))
  add.click()
  assert.equal(app.updates.length, 0)
  for (const invalid of ["", "2025-02-29", "0000-01-01", "2025-13-01"]) {
    reviewDate(dialog, invalid)
    assert.equal(check.disabled, true)
    assert.equal(add.disabled, true)
  }
  reviewDate(dialog, "2024-02-29")
  assert.ok(dialog.querySelectorAll("p").some(node => node.textContent.includes("existing photos")))
  confirmDate(app)
  assert.equal(add.disabled, false)
  selectField(app, "Angle for photo 2", "back")
  assert.equal(check.checked, false)
  assert.equal(add.disabled, true)
  confirmDate(app)
  reviewDate(dialog, "2025-05-01")
  assert.equal(check.checked, false)
  assert.equal(add.disabled, true)
  confirmDate(app)
  date.value = "2025-05-02"
  add.click()
  assert.equal(app.updates.length, 0)
  assert.equal(dialog.open, true)
  reviewDate(dialog, "2024-02-29")
  confirmDate(app)
  add.click()
  await tick()
  assert.equal(app.updates.length, 1)
  assert.equal(app.journal().draft.date, "2026-04-12")
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(await app.leave(), false)
  app.button("Retry draft save").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft.date, "2024-02-29")
  assert.equal(app.date(), "2024-02-29")
  assert.ok(app.journal().draft.photos.crown && app.journal().draft.photos.back)
  app.button("Undo import").click()
  app.updates[2].commit()
  await tick()
  assert.deepEqual(app.journal().draft, journal.draft)
  assert.equal(app.date(), "2026-04-12")
})

test("renamed identical files warn even when their JPEGs differ and both choices are saved", async context => {
  const app = fixture(context)
  const bytes = new Uint8Array(256 * 1024 + 1)
  const original = new File([bytes], "fictional-first.jpg", { lastModified: 3 })
  const copy = new File([bytes], "fictional-second.jpg", { lastModified: 5 })
  bytes[bytes.length - 1] = 1
  const different = new File([bytes], original.name, { lastModified: 3 })
  const files = [original, copy, different]
  mockLibraryCodec(context, app, async input => ({
    width: 2000, height: 1500, encoded: "prepared " + files.indexOf(input), close() {}
  }))
  const dialog = chooseFiles(app, files)
  await context.waitFor(() => assert.equal(dialog.querySelectorAll("select").length, 3), { interval: 5 })
  const warnings = dialog.querySelectorAll("small")
  assert.equal(warnings.length, 1)
  assert.match(warnings[0].textContent, /Duplicate of photo 1/)
  assert.equal(dialog.querySelectorAll("select")[1].getAttribute("aria-describedby"), warnings[0].id)
  assert.ok(!dialog.querySelectorAll("small, span, p").some(node => node.textContent.includes("fictional-")))
  selectField(app, "Angle for photo 1", "front")
  selectField(app, "Angle for photo 2", "top")
  selectField(app, "Angle for photo 3", "crown")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const { photos } = app.journal().draft
  assert.deepEqual(Object.keys(photos), ["front", "top", "crown"])
  assert.equal(new Set(Object.values(photos).map(item => item.id)).size, 3)
  for (const [index, photo] of Object.values(photos).entries()) {
    assert.deepEqual(Object.keys(photo).sort(), ["blob", "id"])
    assert.equal(await photo.blob.text(), "prepared " + index)
    assert.equal(photo.blob.name, undefined)
  }
})

test("a duplicate check failure warns without dropping a readable file or exposing its name", async context => {
  const app = fixture(context)
  const first = file()
  const second = file()
  second.slice = () => { throw new Error("fictional-private-name.jpg") }
  mockLibraryCodec(context, app, async input => ({
    width: 2000, height: 1500, encoded: input === first ? "one" : "two", close() {}
  }))
  const dialog = chooseFiles(app, [first, second])
  await tick()
  assert.equal(dialog.querySelectorAll("select").length, 2)
  const warning = dialog.querySelector("small").textContent
  assert.match(warning, /Could not check/)
  assert.doesNotMatch(warning, /private-name/)
  selectField(app, "Angle for photo 1", "skip")
  selectField(app, "Angle for photo 2", "front")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.equal(await app.journal().draft.photos.front.blob.text(), "two")
})

test("cancel leaves the saved check-in untouched and undo preserves a later manual date correction", async context => {
  const journal = emptyJournal()
  const existing = checkIn()
  journal.sessions.push(existing)
  const app = fixture(context, journal, false, { editId: existing.id })
  mockLibraryCodec(context, app, async () => ({ width: 2000, height: 1500, close() {} }))
  assert.equal(app.activeAngle(), "front")
  app.button("Crown").click()
  for (const cancel of [true, false]) {
    const dialog = chooseFiles(app, [file(), file()])
    await tick()
    reviewDate(dialog, "2025-02-01")
    selectField(app, "Angle for photo 1", "back")
    selectField(app, "Angle for photo 2", "skip")
    confirmDate(app)
    if (cancel) {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }))
      assert.equal(app.updates.length, 0)
      assert.equal(app.detailsLabel(), "Edit details")
      assert.equal(app.date(), "2026-04-12")
      assert.equal(app.journal().draft, null)
    } else {
      app.button("Add to draft").click()
      await tick()
      app.updates[0].commit()
      await tick()
    }
  }
  assert.equal(app.journal().draft.date, "2025-02-01")
  const date = app.root.querySelectorAll("input").find(node => node.type === "date")
  date.value = "2025-02-02"
  date.dispatchEvent(new Event("change"))
  app.updates[1].commit()
  await tick()
  app.button("Undo import").click()
  app.updates[2].commit()
  await tick()
  assert.deepEqual(app.journal().draft, { ...existing, date: "2025-02-02" })
  assert.deepEqual(app.journal().sessions, [existing])
})

test("Save and review opens only the committed draft without sending a request", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const id = journal.draft.id
  const app = fixture(context, journal)
  const review = app.button("Save & review with AI")
  assert.equal(review.type, "button")
  assert.equal(review.hidden, false)
  review.click()
  assert.deepEqual(app.navigation, [])
  app.updates[0].commit()
  await tick()
  assert.equal(app.journal().draft, null)
  assert.deepEqual(app.navigation, [{page:"ai",options:{sessionIds:[id],views:["front","top"]}}])
})

test("changing angles saves only angles and cannot block a later edit", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal)
  chooseAngle(app, "Back", false)
  app.updates[0].commit()
  assert.equal(await app.leave(), true)
  assert.equal(app.journal().draft, null)
  assert.deepEqual(app.journal().prefs.views, ["front", "top", "crown"])
  const edit = fixture(context, app.journal(), false, { editId: journal.sessions[0].id })
  assert.ok(edit.button("Save changes"))
})

test("changing angles during an unsaved note keeps draft and preferences together", async context => {
  const app = fixture(context)
  app.enterNotes("Fictional note")
  chooseAngle(app, "Back", false)
  app.updates[0].commit()
  assert.equal(await app.leave(), true)
  assert.equal(app.journal().draft.notes, "Fictional note")
  assert.equal(app.journal().prefs.views.length, 3)
})

test("flip, skip and retake keep the viewfinder usable without a stale timed exposure", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] })
  const app = fixture(context)
  const calls = []
  const stopped = []
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { async getUserMedia({ video, audio }) {
      assert.equal(audio, false)
      const mode = video.facingMode.exact ?? video.facingMode.ideal
      calls.push(mode)
      const track = Object.assign(new EventTarget(), {
        getSettings: () => ({ facingMode: mode }), stop: () => stopped.push(mode)
      })
      return { getVideoTracks: () => [track], getTracks: () => [track] }
    } }
  })
  context.after(() => { delete navigator.mediaDevices })
  const encodes = []
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), encodes)
  const create = app.document.createElement
  app.document.createElement = tag => {
    const node = create(tag)
    if (tag === "video") Object.assign(node, {
      videoWidth: 720, videoHeight: 1280, readyState: 3, play() {}, pause() {}
    })
    return node
  }
  app.button("Take photo").click()
  await tick()
  const finder = app.root.querySelectorAll("dialog").find(node => node.open)
  selectField(app, "Timer", "3")
  app.button("Take in 3s").click()
  app.button("Flip").click()
  await tick()
  context.mock.timers.tick(5000)
  assert.equal(encodes.length, 0)
  assert.deepEqual(calls, ["environment", "user"])
  assert.deepEqual(stopped, ["environment"])
  assert.ok(finder.open)
  const video = finder.querySelector("video")
  assert.equal(finder.querySelectorAll("div").find(node => node.className === "capture-frame").dataset.lens, "user")
  app.button("Skip").click()
  assert.equal(app.activeAngle(), "top")
  app.button("Crown").click()
  assert.equal(app.activeAngle(), "crown")
  assert.equal(finder.querySelector("video"), video)
  video.readyState = 1
  video.dispatchEvent(new Event("waiting"))
  assert.equal(app.button("Take in 3s").disabled, true)
  video.readyState = 3
  video.dispatchEvent(new Event("playing"))
  assert.equal(app.button("Take in 3s").disabled, false)
  selectField(app, "Timer", "0")
  app.button("Take photo").click()
  await tick()
  app.updates[0].commit()
  await answer(app, "Use photo")
  assert.equal(app.activeAngle(), "back")
  assert.equal(app.journal().draft.photos.crown.blob.type, "image/jpeg")
  app.button("Crown").click()
  assert.equal(app.activeAngle(), "crown")
  assert.equal(finder.querySelector("video"), video)
  app.button("Done").click()
  assert.equal(finder.open, false)
  assert.deepEqual(stopped, ["environment", "user"])
  assert.deepEqual(encodes, [[720, 1280, 0.9]])
  assert.equal(app.button("Save check-in").disabled, false)
})

test("failed camera saves expose retry outside the modal with the photo intact", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Try camera").click()
  app.button("Take photo").click()
  await tick()
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(app.root.querySelector("dialog").open, false)
  assert.equal(app.document.focused, app.button("Retry draft save"))
  app.button("Retry draft save").click()
  app.updates[1].commit()
  await tick()
  assert.ok(app.journal().draft.photos.front)
})

test("a failed flip preview restores the lens once and keeps the selected reference", async context => {
  const journal = emptyJournal()
  const baseline = checkIn()
  baseline.date = "2022-01-01"
  const prior = checkIn()
  prior.date = "2023-01-01"
  journal.sessions.push(baseline, prior)
  journal.prefs.baseline = baseline.id
  const app = fixture(context, journal)
  const requests = []
  const stopped = []
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { async getUserMedia({ video }) {
      const mode = video.facingMode.exact ?? video.facingMode.ideal
      requests.push(mode)
      const track = Object.assign(new EventTarget(), { stop: () => stopped.push(mode) })
      return { getVideoTracks: () => [track], getTracks: () => [track] }
    } }
  })
  context.after(() => { delete navigator.mediaDevices })
  const create = app.document.createElement
  app.document.createElement = tag => {
    const node = create(tag)
    if (tag === "video") Object.assign(node, {
      videoWidth: 720, videoHeight: 1280, readyState: 3, pause() {},
      async play() {
        if (requests.length === 2) throw new DOMException("Unavailable", "NotReadableError")
      }
    })
    return node
  }
  app.button("Take photo").click()
  await tick()
  const options = selectField(app, "Reference photo", "1")
  assert.match(options.children[1].textContent, /Your starting photo/)
  app.button("Flip").click()
  await tick()
  assert.deepEqual(requests, ["environment", "user", "environment"])
  assert.deepEqual(stopped, ["environment", "user"])
  assert.equal(app.root.querySelectorAll("label").find(item =>
    item.firstElementChild.textContent === "Reference photo").querySelector("select").value, "1")
  assert.ok(app.root.querySelectorAll("p").some(p => p.textContent.includes("previous camera")))
  assert.equal(app.button("Take photo").disabled, false)
})

test("canceling one stalled replacement frees navigation and ignores its late bitmap after a new retake", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.observations = [{ metric: "01", view: "top", value: 2 }]
  journal.sessions.push(original)
  const app = fixture(context, journal, false, { editId: original.id, view: "top" })
  const first = Promise.withResolvers()
  const slow = file()
  let closed = 0
  const bitmap = encoded => ({ encoded, width: 1700, height: 1200, close() { closed++ } })
  mockLibraryCodec(context, app, async photo => photo === slow ? first.promise : bitmap("second"))
  chooseFiles(app, [slow], "Replace from library")
  const leaving = app.leave()
  const cancel = app.button("Cancel import")
  assert.equal(cancel?.disabled, false)
  cancel.click()
  assert.equal(await leaving, false)
  assert.equal(await app.leave(), true)
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.document.focused, app.button("Replace from library"))
  assert.ok(app.root.querySelectorAll("p").some(p => p.textContent === "Import canceled."))
  assert.equal(app.updates.length, 0)
  assert.deepEqual(app.journal().sessions[0], original)

  chooseFiles(app, [file()], "Replace from library")
  await tick()
  assert.equal(app.button("Cancel import"), undefined)
  assert.equal(app.button("Replace from library").disabled, true)
  assert.equal(app.updates.length, 1)
  app.updates[0].commit()
  await tick()
  first.resolve(bitmap("late"))
  await tick()
  assert.equal(closed, 2)
  assert.equal(app.updates.length, 1)
  assert.equal(await app.journal().draft.photos.top.blob.text(), "second")
  app.button("Undo").click()
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.journal().draft, original)
})

test("Escape cancels a single import during encoding and preserves the prior draft and undo", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  app.button("Front").click()
  app.button("Delete photo").click()
  app.updates[0].commit()
  await tick()
  let closed = false
  mockLibraryCodec(context, app, async () => ({ width: 1800, height: 1600, close() { closed = true } }))
  let finish
  let encodes = 0
  const create = app.document.createElement
  app.document.createElement = tag => {
    const node = create(tag)
    if (tag === "canvas") node.toBlob = callback => {
      encodes++
      finish = callback
    }
    return node
  }
  chooseFiles(app, [file()])
  await tick()
  const escape = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" })
  app.document.dispatchEvent(escape)
  await tick()
  assert.ok(escape.defaultPrevented)
  assert.ok(closed, "cancel releases the bitmap before the browser returns its JPEG")
  assert.equal(app.button("Choose photos").disabled, false)
  app.button("Undo").click()
  app.updates[1].commit()
  finish({ type: "image/jpeg", size: 4 * 1024 * 1024 + 1 })
  await tick()
  assert.equal(encodes, 1, "canceled imports must not start more encoding attempts")
  assert.equal(app.updates.length, 2)
  assert.deepEqual(app.journal().draft, journal.draft)
})

function mockMedia(context, value) {
  const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices")
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value })
  context.after(() => {
    if (media) Object.defineProperty(navigator, "mediaDevices", media)
    else delete navigator.mediaDevices
  })
}

function mockPreview(context, app) {
  const track = Object.assign(new EventTarget(), { muted: false, stopped: 0, stop() { this.stopped++ } })
  mockMedia(context, { async getUserMedia() { return { getVideoTracks: () => [track], getTracks: () => [track] } } })
  const create = app.document.createElement
  app.document.createElement = tag => {
    const node = create(tag)
    if (tag === "video") Object.assign(node, {
      videoWidth: 720, videoHeight: 1280, readyState: 4, play() {}, pause() {}
    })
    return node
  }
  return track
}

test("an interrupted preview disarms a timed retake even if live video resumes before the deadline", async context => {
  for (const interruption of ["mute", "waiting", "pause"]) {
    await context.test(interruption, async child => {
      child.mock.timers.enable({ apis: ["setInterval"] })
      const journal = emptyJournal()
      journal.draft = checkIn()
      const app = fixture(child, journal)
      const encodes = []
      mockLibraryCodec(child, app, () => assert.fail("Unexpected library decode"), encodes)
      const track = mockPreview(child, app)
      app.button("Front").click()
      app.button("Retake with camera").click()
      await tick()
      const video = app.root.querySelector("video")
      selectField(app, "Timer", "3")
      const shutter = app.button("Take in 3s")
      shutter.click()
      child.mock.timers.tick(1000)
      if (interruption === "mute") {
        track.muted = true
        track.dispatchEvent(new Event("mute"))
      } else if (interruption === "pause") {
        video.paused = true
        video.dispatchEvent(new Event("pause"))
      } else {
        video.readyState = 1
        video.dispatchEvent(new Event("waiting"))
      }
      assert.equal(shutter.disabled, true)
      assert.equal(shutter.textContent, "Take in 3s")
      assert.ok(app.root.querySelectorAll("p").some(p => p.textContent.includes("Camera paused")))
      if (interruption === "mute") {
        track.muted = false
        track.dispatchEvent(new Event("unmute"))
      } else {
        video.paused = false
        video.readyState = 4
        video.dispatchEvent(new Event("playing"))
      }
      assert.equal(shutter.disabled, false)
      child.mock.timers.tick(5000)
      await tick()
      assert.equal(encodes.length, 0)
      assert.equal(app.updates.length, 0)
      assert.deepEqual(app.journal().draft, journal.draft)
      shutter.click()
      child.mock.timers.tick(3000)
      await tick()
      assert.equal(encodes.length, 1)
      app.updates[0].commit()
      await tick()
      assert.notEqual(app.journal().draft.photos.front.id, journal.draft.photos.front.id)
      track.muted = true
      track.dispatchEvent(new Event("mute"))
      app.button("Close camera").click()
      assert.equal(track.stopped, 1)
      assert.ok(!app.root.querySelectorAll("p").some(p => p.textContent.includes("Camera paused")))
    })
  }
})

test("video failure releases the camera and offers import for the same angle", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  const track = mockPreview(context, app)
  app.button("Top").click()
  app.button("Retake with camera").click()
  await tick()
  const video = app.root.querySelector("video")
  video.dispatchEvent(new Event("error"))
  assert.equal(track.stopped, 1)
  assert.equal(video.srcObject, null)
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.document.focused, app.button("Replace from library"))
  assert.equal(app.root.querySelectorAll("dialog").some(dialog => dialog.open), false)
  assert.deepEqual(app.journal().draft, journal.draft)
  mockLibraryCodec(context, app, async () => ({ width: 900, height: 800, close() {} }))
  chooseFiles(app, [file()], "Replace from library")
  await tick()
  app.updates[0].commit()
  await tick()
  assert.notEqual(app.journal().draft.photos.top.id, journal.draft.photos.top.id)
  assert.deepEqual(app.journal().draft.photos.front, journal.draft.photos.front)
})

test("a slow photo write keeps focus and edits in the check-in details", async context => {
  const app = fixture(context)
  mockLibraryCodec(context, app, async () => ({ width: 1800, height: 1400, close() {} }))
  chooseFiles(app, [file()])
  await tick()
  const notes = app.root.querySelector("textarea")
  notes.focus()
  app.enterNotes("Typing while the photo saves")
  app.updates[0].commit()
  await tick()
  assert.equal(app.document.focused, notes)
  assert.equal(app.activeAngle(), "front")
  const leaving = app.leave()
  app.updates[1].commit()
  assert.equal(await leaving, true)
  assert.equal(app.journal().draft.notes, notes.value)
  assert.ok(app.journal().draft.photos.front)
})

test("failed check-in save still offers a local retry for unsaved notes and a retake", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  mockLibraryCodec(context, app, async () => ({ width: 1800, height: 1400, close() {} }))
  app.button("Front").click()
  chooseFiles(app, [file()], "Replace from library")
  await tick()
  app.updates[0].reject(new DOMException("Fictional detail", "QuotaExceededError"))
  await tick()
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("Storage is full")))
  app.enterNotes("Pending notes")
  app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  app.updates[1].reject(new Error("Fictional detail"))
  await tick()
  const retry = app.button("Retry draft save")
  assert.equal(retry.hidden, false)
  assert.equal(retry.disabled, false)
  assert.ok(!app.root.querySelectorAll("p").some(node => node.textContent.includes("Fictional detail")))
  assert.deepEqual(app.journal().draft, journal.draft)
  retry.click()
  app.updates[2].commit()
  await tick()
  assert.equal(await app.leave(), true)
  assert.equal(app.journal().draft.notes, "Pending notes")
  assert.notEqual(app.journal().draft.photos.front.id, journal.draft.photos.front.id)
  assert.equal(app.journal().sessions.length, 0)
})

test("a camera opened during a draft flush stays open after the write", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  app.enterNotes("A fictional note")
  const leaving = app.leave()
  app.button("Try camera").click()
  app.updates[0].commit()
  assert.equal(await leaving, false)
  assert.equal(app.root.querySelector("dialog").open, true)
  app.button("Close camera").click()
  assert.equal(await app.leave(), true)
})

test("camera access failures preserve the retake and let the user switch to the library", async context => {
  for (const [cause, expected] of [
    ["NotAllowedError", /Allow camera access/],
    ["NotFoundError", /No camera/],
    ["unsupported", /unavailable in this browser/]
  ]) {
    await context.test(cause, async child => {
      const journal = emptyJournal()
      journal.draft = checkIn()
      const app = fixture(child, journal)
      let requests = 0
      mockMedia(child, cause === "unsupported" ? undefined : { async getUserMedia() {
        requests++
        throw new DOMException("Fictional device detail", cause)
      } })
      app.button("Top").click()
      app.button("Retake with camera").click()
      await tick()
      const messages = app.root.querySelectorAll("p").map(node => node.textContent).join(" ")
      assert.match(messages, expected)
      assert.doesNotMatch(messages, /Fictional device detail/)
      assert.equal(app.document.focused, app.button("Replace from library"))
      app.button("Replace from library").click()
      app.root.querySelectorAll("input").find(input => input.type === "file").dispatchEvent(new Event("cancel"))
      assert.equal(app.activeAngle(), "top")
      assert.equal(requests, cause === "unsupported" ? 0 : 1)
      assert.equal(app.updates.length, 0)
      assert.deepEqual(app.journal().draft, journal.draft)
    })
  }
})

test("a targeted retake saved at a different angle leaves Capture for the saved record", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true, {
    view: "top", returnToAI: { sessionIds: [], views: ["top"], metrics: ["01"] }
  })
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Show all my angles").click()
  app.button("Front").click()
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const id = app.journal().draft.id
  app.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft, null)
  assert.deepEqual(Object.keys(app.journal().sessions.at(-1).photos), ["front"])
  assert.deepEqual(app.navigation, [{page:"journal", options:{sessionId:id}}])
})

test("saving a backdated draft opens the exact committed record for inline confirmation",async context=>{
  const journal=emptyJournal()
  journal.sessions=Array.from({length:12},()=>checkIn())
  journal.draft={...checkIn(),date:"2023-03-14"}
  const app=fixture(context,journal)
  app.root.querySelector("form").dispatchEvent(new Event("submit",{cancelable:true}))
  assert.deepEqual(app.navigation,[])
  app.updates[0].commit()
  await tick()
  assert.equal(app.journal().draft,null)
  assert.equal(app.journal().sessions.at(-1).date,"2023-03-14")
  assert.deepEqual(app.navigation,[{page:"journal",options:{savedId:journal.draft.id}}])
})

test("a date typed before blur updates report warnings and survives leaving and retry", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  journal.sessions.push(original)
  journal.reports.push({
    id: uid(), sessionIds: [original.id], photoIds: [original.photos.top.id],
    created: 2, text: "Fictional report."
  })
  const app = fixture(context, journal, false, { editId: original.id })
  const date = app.root.querySelectorAll("input").find(node => node.type === "date")
  date.value = "2026-04-11"
  date.dispatchEvent(new Event("input"))
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("removes 1 report")))
  const leaving = app.leave()
  assert.equal(app.updates.length, 1)
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  assert.equal(await leaving, false)
  app.button("Retry draft save").click()
  app.updates[1].commit()
  assert.equal(await app.leave(), true)
  assert.equal(app.journal().draft.date, date.value)
  assert.deepEqual(app.journal().sessions, [original])
  assert.deepEqual(app.journal().reports, journal.reports)
})

test("invalid details entered while notes save keep Capture open until corrected or discarded", async context => {
  for (const type of ["number", "date"]) {
    await context.test(type, async child => {
      const journal = emptyJournal()
      journal.draft = checkIn()
      journal.draft.observations = [{ metric: "32", view: "", value: 13 }]
      const app = fixture(child, journal)
      app.enterNotes("Keep these notes")
      const leaving = app.leave()
      const field = app.root.querySelectorAll("input").find(node => node.type === type)
      field.value = type === "number" ? "-1" : ""
      field.validity.valid = false
      field.reportValidity = () => { field.focus(); return field.validity.valid }
      field.dispatchEvent(new Event("input"))
      app.updates[0].commit()
      assert.equal(await leaving, false)
      // The date is always in view. The length needs its section open.
      assert.equal(Boolean(app.details.open), type === "number")
      assert.equal(app.document.focused, field)
      assert.equal(app.journal().draft.notes, "Keep these notes")
      assert.equal(app.journal().draft.observations[0].value, 13)
      assert.equal(app.journal().draft.date, journal.draft.date)
      if (type === "number") {
        field.value = "0"
        field.validity.valid = true
        field.dispatchEvent(new Event("input"))
        const corrected = app.leave()
        app.updates[1].commit()
        assert.equal(await corrected, true)
        assert.equal(app.journal().draft.observations[0].value, 0)
      } else {
        app.button("Yes, discard draft").click()
        app.updates[1].commit()
        await tick()
        assert.deepEqual(app.destinations, ["journal"])
        assert.equal(app.journal().draft, null)
      }
    })
  }
})

test("a saved photo deletion stays visible and recoverable after leaving the edit", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.observations = [{ metric: "01", view: "top", value: 0 }]
  journal.sessions.push(original)
  journal.prefs.views = ["front"]
  let savedDraft
  await context.test("leave after a deletion and a note edit", async child => {
    const edit = fixture(child, journal, false, { editId: original.id })
    edit.button("Top").click()
    edit.button("Delete photo").click()
    edit.updates[0].commit()
    await tick()
    assert.equal(edit.button("Undo change to Top").hidden, false)
    assert.ok(!edit.button("Restore saved Top"))
    edit.enterNotes("Keep my other edits.")
    const leaving = edit.leave()
    edit.updates[1].commit()
    assert.equal(await leaving, true)
    savedDraft = edit.journal()
    assert.equal(savedDraft.draft.photos.top, undefined)
    assert.deepEqual(savedDraft.sessions, [original])
  })

  const resumed = fixture(context, savedDraft)
  assert.ok(resumed.root.querySelectorAll("p").some(node => node.textContent.includes("delete 1 saved photo")))
  resumed.button("Restore saved Top").click()
  assert.equal(resumed.activeAngle(), "top")
  resumed.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(resumed.document.focused, resumed.button("Retry draft save"))
  resumed.button("Retry draft save").click()
  resumed.updates[1].commit()
  await tick()
  assert.deepEqual(resumed.journal().draft, { ...original, notes: "Keep my other edits." })
  assert.ok(!resumed.root.querySelectorAll("p").some(node => node.textContent.includes("delete 1 saved photo")))
  resumed.root.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }))
  resumed.updates[2].commit()
  await tick()
  assert.deepEqual(resumed.journal().sessions, [{ ...original, notes: "Keep my other edits." }])
  assert.equal(resumed.journal().draft, null)
})

test("deleting a retake warns about losing the saved photo even without reports or readings", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  journal.sessions.push(original)
  const app = fixture(context, journal, true, { editId: original.id, view: "top" })
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const replacement = app.journal().draft.photos.top
  assert.notEqual(replacement.id, original.photos.top.id)
  app.button("Delete photo").click()
  app.updates[1].commit()
  await tick()
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("delete 1 saved photo")))
  assert.ok(app.button("Restore saved Top"))
  app.button("Undo").click()
  app.updates[2].commit()
  await tick()
  assert.deepEqual(app.journal().draft.photos.top, replacement)
  assert.deepEqual(app.journal().draft.history[0].photo, original.photos.top)
  assert.ok(!app.button("Restore saved Top"))
  assert.ok(!app.root.querySelectorAll("p").some(node => node.textContent.includes("delete 1 saved photo")))
})

test("restoring a saved angle respects the photo limit and replaces stale readings on older drafts", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.photos.top.blob = new Blob(["a different fictional photo"], { type: "image/jpeg" })
  original.observations = [{ metric: "01", view: "top", value: 2 }]
  journal.sessions.push(original)
  const custom = journal.prefs.custom = Array.from({ length: 15 }, (_, index) =>
    ({ id: "custom-" + uid(), label: "Angle " + index }))
  journal.draft = {
    ...original,
    photos: { front: original.photos.front, ...Object.fromEntries(custom.map(({ id }) => [id, checkIn().photos.top])) },
    observations: [{ metric: "01", view: "top", value: 0 }]
  }
  validate(journal)
  const app = fixture(context, journal)
  app.button("Restore saved Top").click()
  assert.equal(app.updates.length, 0)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("make room")))
  app.button("Angle 0").click()
  app.button("Delete photo").click()
  app.updates[0].commit()
  await tick()
  app.button("Restore saved Top").click()
  app.updates[1].commit()
  await tick()
  assert.equal(Object.keys(app.journal().draft.photos).length, 16)
  assert.deepEqual(app.journal().draft.photos.top, original.photos.top)
  assert.deepEqual(app.journal().draft.observations, original.observations)
})

test("an invalid optional measurement cannot trap a user trying to lock a saved draft", async context => {
  const journal = emptyJournal()
  journal.draft = checkIn()
  const app = fixture(context, journal)
  app.enterNotes("Keep the valid details")
  const field = app.root.querySelectorAll("input").find(node => node.type === "number")
  field.value = "-1"
  field.validity.valid = false
  field.reportValidity = () => false
  field.dispatchEvent(new Event("input"))
  const locking = app.leave({ locking: true })
  app.updates[0].commit()
  assert.equal(await locking, true)
  assert.equal(app.journal().draft.notes, "Keep the valid details")
  assert.equal(app.journal().draft.observations, undefined)
})

test("an outdated tab retains pending notes without retrying a rejected draft on ordinary navigation", async context => {
  const app = fixture(context)
  app.enterNotes("Keep this note visible")
  const leaving = app.leave()
  app.updates[0].reject(Object.assign(new Error("Changed"), { code: "CONFLICT" }))
  assert.equal(await leaving, false)
  assert.equal(await app.leave({ stale: true }), false)
  assert.equal(app.root.querySelector("textarea").value, "Keep this note visible")
  assert.equal(app.updates.length, 1)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("Copy your unsaved notes")))
  assert.equal(app.button("Retry draft save").hidden, true)
  assert.equal(await app.leave({ stale: true, locking: true }), true)
})

test("moving a saved photo drops its readings and moving it back restores both", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.photos.top.blob = new Blob(["a different fictional photo"], { type: "image/jpeg" })
  original.observations = [{ metric: "01", view: "top", value: 2 }]
  journal.sessions.push(original)
  const app = fixture(context, journal, false, { editId: original.id })
  const move = app.root.querySelectorAll("select").find(node => node.className === "capture-move")
  const to = async view => {
    move.value = view
    move.dispatchEvent(new Event("change"))
    app.updates.at(-1).commit()
    await tick()
    validate(app.journal())
    return app.journal().draft
  }
  app.root.querySelectorAll("button").find(node => node.dataset.view === "top").click()
  const moved = await to("back")
  assert.equal(moved.photos.top, undefined)
  assert.equal(moved.photos.back.blob.size, original.photos.top.blob.size)
  assert.equal(moved.observations, undefined)
  assert.equal(app.button("Restore saved Top"), undefined)
  const returned = await to("top")
  assert.deepEqual(returned.photos, original.photos)
  assert.deepEqual(returned.observations, original.observations)
})

test("a length starts at the area measured last and moves with its area", async context => {
  const journal = emptyJournal()
  journal.sessions.push({ ...checkIn(), observations: [{ metric: "32", view: "back", value: 30 }] })
  const app = fixture(context, journal)
  const area = app.root.querySelectorAll("label").find(label => label.firstElementChild.textContent === "Measured at").querySelector("select")
  const length = app.root.querySelectorAll("input").find(input => input.type === "number")
  assert.equal(area.value, "back")
  length.value = "31.5"
  length.dispatchEvent(new Event("input"))
  area.value = "ends"
  area.dispatchEvent(new Event("change"))
  const leaving = app.leave()
  app.updates[0].commit()
  assert.equal(await leaving, true)
  assert.deepEqual(app.journal().draft.observations, [{ metric: "32", view: "ends", value: 31.5 }])
})

test("a resumed draft opens on an angle that has a photo, and an untouched edit offers nothing to discard", context => {
  const journal = emptyJournal()
  const saved = checkIn()
  journal.draft = { ...saved, photos: { back: saved.photos.front } }
  assert.equal(fixture(context, journal).activeAngle(), "back")

  const unchanged = emptyJournal()
  unchanged.sessions = [checkIn()]
  const edit = fixture(context, unchanged, false, { editId: unchanged.sessions[0].id })
  const discard = edit.root.querySelectorAll("details").find(node => node.className === "capture-discard")
  assert.equal(discard.hidden, true)
})

// Two saved draft photos and a camera that shows its state.
function retakeFront(context, initial) {
  const journal = initial ?? emptyJournal()
  if (!initial) {
    journal.draft = checkIn()
    journal.prefs.views = ["front", "top"]
  }
  const app = fixture(context, journal)
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), [])
  const track = mockPreview(context, app)
  return {
    app, track,
    async shoot() {
      app.button("Front").click()
      app.button("Retake with camera").click()
      await tick()
      app.button("Take photo").click()
      await tick()
      app.updates.at(-1).commit()
      await tick()
    }
  }
}

test("Retake right after a shot brings the earlier photo back with the camera ready", async context => {
  const { app, track, shoot } = retakeFront(context)
  const earlier = app.journal().draft.photos.front
  await shoot()
  assert.notEqual(app.journal().draft.photos.front.id, earlier.id)
  const video = app.root.querySelector("video")
  await answer(app, "Retake")
  app.updates.at(-1).commit()
  await tick()
  assert.deepEqual(app.journal().draft.photos.front, earlier)
  assert.equal(app.journal().draft.history, undefined)
  assert.equal(still(app).hidden, true)
  assert.equal(app.root.querySelector("video"), video)
  assert.equal(track.stopped, 0)
  assert.equal(app.document.focused, app.button("Take photo"))
  app.button("Done").click()
  assert.equal(track.stopped, 1)
})

test("Retake of a new angle leaves it empty until the next shot", async context => {
  const app = fixture(context)
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), [])
  mockPreview(context, app)
  app.button("Take photo").click()
  await tick()
  app.button("Take photo").click()
  await tick()
  app.updates[0].commit()
  await answer(app, "Retake")
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.journal().draft.photos, {})
  assert.equal(app.activeAngle(), "front")
  assert.equal(app.button("Done").disabled, true)
})

test("leaving the check without an answer keeps the new photo and the earlier one", async context => {
  for (const way of ["close", "done", "escape", "hide", "lock"]) {
    await context.test(way, async child => {
      const { app, track, shoot } = retakeFront(child)
      const earlier = app.journal().draft.photos.front
      await shoot()
      const taken = app.journal().draft.photos.front
      if (way === "close") app.button("Close camera").click()
      if (way === "done") app.button("Done").click()
      if (way === "escape") app.root.querySelectorAll("dialog").find(node => node.open)
        .dispatchEvent(new Event("cancel", { cancelable: true }))
      if (way === "hide") {
        app.document.visibilityState = "hidden"
        app.document.dispatchEvent(new Event("visibilitychange"))
      }
      if (way === "lock") assert.equal(await app.leave({ locking: true }), true)
      else {
        assert.equal(track.stopped, 1)
        assert.equal(app.root.querySelectorAll("dialog").some(node => node.open), false)
        assert.equal(app.activeAngle(), "front")
        assert.ok(shown(app, "Front photo is in your draft. Undo brings back the earlier one."))
      }
      const { draft } = app.journal()
      assert.deepEqual(draft.photos.front, taken)
      assert.deepEqual(draft.history.map(entry => entry.photo.id), [earlier.id])
      if (way === "lock") return
      app.button("Undo").click()
      app.updates.at(-1).commit()
      await tick()
      assert.deepEqual(app.journal().draft.photos.front, earlier)
      assert.equal(app.journal().draft.history, undefined)
    })
  }
})

test("a saved check-in keeps its photo until the retake is used, and Retake leaves the edit unchanged", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.observations = [{ metric: "01", view: "top", value: 2 }]
  journal.sessions.push(original)
  const app = fixture(context, journal, false, { editId: original.id })
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), [])
  mockPreview(context, app)
  app.button("Top").click()
  app.button("Retake with camera").click()
  await tick()
  app.button("Take photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.deepEqual(app.journal().draft.history.map(entry => entry.photo.id), [original.photos.top.id])
  assert.equal(app.journal().draft.observations, undefined)
  await answer(app, "Retake")
  app.updates[1].commit()
  await tick()
  assert.deepEqual(app.journal().draft, original)
  assert.deepEqual(app.journal().sessions, [original])
})

test("the last angle returns to the check-in, and the next angle is named before that", async context => {
  const { app, track, shoot } = retakeFront(context)
  await shoot()
  assert.equal(decision(app)[0], "Last angle")
  await answer(app, "Use photo")
  assert.equal(track.stopped, 1)
  assert.equal(app.root.querySelectorAll("dialog").some(node => node.open), false)
  assert.equal(app.activeAngle(), "front")
  assert.equal(shown(app, "is in your draft"), false)
})

test("a long check releases the camera, keeps the photo and reopens the same lens for the next shot", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] })
  const app = fixture(context)
  mockLibraryCodec(context, app, () => assert.fail("Unexpected library decode"), [])
  const track = mockPreview(context, app)
  app.button("Take photo").click()
  await tick()
  app.button("Take photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  context.mock.timers.tick(349)
  assert.equal(app.button("Use photo").disabled, true)
  context.mock.timers.tick(1)
  assert.equal(app.button("Use photo").disabled, false)
  assert.equal(app.document.focused, app.button("Use photo"))
  context.mock.timers.tick(29000)
  assert.equal(track.stopped, 0)
  context.mock.timers.tick(1000)
  assert.equal(track.stopped, 1)
  assert.equal(still(app).hidden, false)
  assert.ok(app.journal().draft.photos.front)
  app.button("Use photo").click()
  await tick()
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.root.querySelectorAll("dialog").some(node => node.open), true)
  assert.equal(app.button("Take photo").disabled, false)
  assert.equal(track.stopped, 1)
})

test("a camera that stops during the check leaves the question open", async context => {
  const { app, track, shoot } = retakeFront(context)
  await shoot()
  track.dispatchEvent(new Event("ended"))
  assert.equal(track.stopped, 1)
  assert.equal(still(app).hidden, false)
  await answer(app, "Retake")
  assert.equal(still(app).hidden, true)
  assert.equal(app.button("Take photo").disabled, false)
})

test("a photo that cannot be saved leaves the check and stays on the page to retry", async context => {
  const { app } = retakeFront(context)
  app.button("Front").click()
  app.button("Retake with camera").click()
  await tick()
  app.button("Take photo").click()
  await tick()
  assert.equal(still(app).hidden, false)
  app.updates[0].reject(new DOMException("Full", "QuotaExceededError"))
  await tick()
  assert.equal(app.root.querySelectorAll("dialog").some(node => node.open), false)
  assert.ok(shown(app, "Front photo is waiting to be saved."))
  app.button("Retry draft save").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft.history.length, 1)
})

test("a new journal starts with Front and Top, and every other angle is one tick away", async context => {
  const app = fixture(context, newJournal())
  const shownAngles = () => app.root.querySelectorAll("button").filter(node => node.dataset.view).map(node => node.dataset.view)
  assert.deepEqual(shownAngles(), ["front", "top"])
  assert.equal(angleChoice(app, "Crown").checked, false)
  chooseAngle(app, "Crown")
  app.updates[0].commit()
  await tick()
  assert.deepEqual(shownAngles(), ["front", "top", "crown"])
  assert.deepEqual(app.journal().prefs.views, ["front", "top", "crown"])
})

test("an existing journal keeps its four angles, with or without photos of them", context => {
  const app = fixture(context, emptyJournal())
  assert.deepEqual(app.root.querySelectorAll("button").filter(node => node.dataset.view).map(node => node.dataset.view),
    ["front", "top", "crown", "back"])
  assert.equal(app.updates.length, 0)
})

test("library photos can go to any angle in a journal that starts with Front and Top", async context => {
  const app = fixture(context, newJournal())
  mockLibraryCodec(context, app, async () => ({ width: 2000, height: 1500, close() {} }))
  const input = app.root.querySelectorAll("input").find(node => node.type === "file")
  assert.equal(input.multiple, true)
  chooseFiles(app, [file(), file(), file()])
  await tick()
  selectField(app, "Angle for photo 1", "front")
  selectField(app, "Angle for photo 2", "crown")
  selectField(app, "Angle for photo 3", "back")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.deepEqual(Object.keys(app.journal().draft.photos), ["front", "crown", "back"])
  // One photo at a time does not decide which angles this person follows.
  assert.deepEqual(app.journal().prefs.views, ["front", "top"])
  app.button("Top").click()
  assert.equal(input.multiple, true, "several photos still fit when Top is the only listed angle left")
})

test("library photos beyond sixteen in a check-in have to be skipped", async context => {
  const journal = newJournal()
  journal.prefs.custom = Array.from({ length: 6 }, (_, index) => ({ id: "custom-" + uid(), label: "Spot " + index }))
  const angles = [...Object.keys(VIEWS), ...journal.prefs.custom.map(item => item.id)]
  const session = checkIn()
  const [photo] = Object.values(session.photos)
  session.photos = Object.fromEntries(angles.slice(0, 14).map(view => [view, { ...photo, id: uid() }]))
  journal.draft = session
  journal.prefs.views = [angles[14]]
  const app = fixture(context, journal)
  mockLibraryCodec(context, app, async () => ({ width: 2000, height: 1500, close() {} }))
  nextAngle(app)
  const dialog = chooseFiles(app, [file(), file(), file()])
  await tick()
  for (const index of [0, 1, 2]) selectField(app, "Angle for photo " + (index + 1), angles[14 + index])
  const confirm = dialog.querySelectorAll("input").find(node => node.type === "checkbox")
  assert.equal(confirm.disabled, true)
  selectField(app, "Angle for photo 3", "skip")
  confirmDate(app)
  app.button("Add to draft").click()
  await tick()
  app.updates[0].commit()
  await tick()
  assert.equal(Object.keys(app.journal().draft.photos).length, 16)
})
