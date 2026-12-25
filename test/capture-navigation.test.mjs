import assert from "node:assert/strict"
import test from "node:test"
import { mountCapture } from "../src/capture.mjs"
import { emptyJournal, uid } from "../src/shared.mjs"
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
    this.style = {}
    this.validity = { valid: true }
    this.hidden = false
    this.textContent = ""
  }

  get firstElementChild() { return this.children[0] }

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  setAttribute(name, value) { this.attributes.set(name, value) }
  getAttribute(name) { return this.attributes.get(name) }
  focus() { document.focused = this }
  click() { this.dispatchEvent(new Event("click")) }
  reportValidity() { return true }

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
  const destinations = []
  const navigation = []
  const root = new TestNode("root")
  const document = new TestNode("document")
  document.createElement = tag => new TestNode(tag)
  const previous = globalThis.document
  globalThis.document = document
  const cleanup = mountCapture(root, {
    demo,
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
    updates, destinations, navigation, root, document,
    journal: () => journal,
    leave: () => beforeLeave(),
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
      assert.equal(control.value, "balanced")
      control.value = "detail"
      control.dispatchEvent(new Event("change"))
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
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob(callback, type, quality) {
      encodes.push([this.width, this.height, quality])
      callback(new Blob(["re-encoded fictional photo"], { type }))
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
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("original is small")))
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

  app.button("Choose photo").click()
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
        app.button("Discard draft").click()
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
    })
  }
})

test("the shutter saves immediately, waits before advancing, and can undo and retake the last angle", async context => {
  const journal = emptyJournal()
  journal.sessions.push(checkIn())
  const app = fixture(context, journal, true)
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))

  app.button("Try camera").click()
  const shutter = app.button("Take photo")
  assert.equal(app.document.focused, shutter)
  const guide = app.root.querySelectorAll("details").find(item => item.firstElementChild.textContent === "Front guide")
  assert.ok(guide)
  const camera = app.root.querySelectorAll("div").find(node => node.children.includes(guide))
  const controls = camera.children.find(node => node.children.includes(shutter))
  assert.ok(controls)
  assert.ok(camera.children.indexOf(controls) < camera.children.indexOf(guide))
  assert.match(guide.querySelector("img").src, /front\.svg$/)
  guide.open = true
  shutter.click()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.equal(guide.firstElementChild.textContent, "Front guide")
  assert.equal(app.updates.length, 1)
  app.updates[0].commit()
  await tick()
  assert.equal(app.activeAngle(), "top")
  assert.equal(app.button("Take photo"), shutter)
  assert.equal(guide.open, true)
  assert.equal(guide.firstElementChild.textContent, "Top guide")
  assert.match(guide.querySelector("img").src, /top\.svg$/)
  assert.match(guide.querySelector("p").textContent, /directly above/)
  assert.equal(app.document.focused, shutter)

  app.button("Review Front").click()
  assert.equal(app.activeAngle(), "front")
  assert.ok(app.button("Add sample photo"))
  assert.ok(!app.root.querySelectorAll("details").includes(guide))
  app.button("Undo").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.activeAngle(), "front")
  assert.deepEqual(app.journal().draft.photos, {})
})

test("failed shot persistence keeps the current angle until a successful retry", async context => {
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
  assert.equal(app.activeAngle(), "top")
  assert.ok(app.journal().draft.photos.front)
})

test("guided capture applies the angles for the selected local metrics", async context => {
  const app = fixture(context)
  const goals = app.root.querySelectorAll("input").filter(input => input.type === "checkbox")
  for (const id of ["04", "08"]) {
    const goal = goals.find(input => input.value === id)
    goal.checked = true
    goal.dispatchEvent(new Event("change"))
  }
  app.button("Use angles as a template").click()
  assert.equal(app.activeAngle(), "left-temple")
  app.updates[0].commit()
  assert.equal(await app.leave(), true)
  assert.deepEqual(app.journal().prefs.views, ["left-temple", "right-temple", "part"])
  assert.deepEqual(app.journal().draft.photos, {})
})

test("optional observations and events use the journal format and survive an interrupted capture", async context => {
  const app = fixture(context)
  const curl = app.root.querySelectorAll("label").find(label => label.firstElementChild.textContent === "Curl pattern")
  const curlControl = curl.querySelector("select")
  curlControl.value = "0"
  curlControl.dispatchEvent(new Event("change"))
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
    { metric: "12", view: "", value: 0 },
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

test("the retake notice explains manual observation removal and undo restores the exact reading", async context => {
  const journal = emptyJournal()
  const original = checkIn()
  original.observations = [
    { metric: "01", view: "top", value: 0 },
    { metric: "12", view: "", value: 3 }
  ]
  journal.sessions.push(original)
  const app = fixture(context, journal, true, { editId: original.id, view: "top" })
  mockLibraryCodec(context, app, async () => ({ width: 720, height: 540, close() {} }))

  const notice = app.root.querySelectorAll("p").find(node => node.textContent.includes("clears its manual observations"))
  assert.equal(notice?.hidden, false)
  app.button("Add sample photo").click()
  await tick()
  app.updates[0].commit()
  await tick()
  const persisted = app.journal()
  assert.notEqual(persisted.draft.photos.top.id, original.photos.top.id)
  assert.deepEqual(persisted.draft.observations, [original.observations[1]])
  assert.deepEqual(persisted.sessions[0].observations, original.observations)
  assert.ok(app.root.querySelectorAll("p").some(node => node.textContent.includes("clears 1 manual observation")))

  app.button("Undo").click()
  app.updates[1].commit()
  await tick()
  assert.equal(app.journal().draft.photos.top.id, original.photos.top.id)
  assert.deepEqual(app.journal().draft.observations, [...original.observations].reverse())
  assert.equal(notice.hidden, false)
})
