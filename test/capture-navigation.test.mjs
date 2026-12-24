import assert from "node:assert/strict"
import test from "node:test"
import { mountCapture } from "../src/capture.mjs"
import { emptyJournal, uid } from "../src/shared.mjs"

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
  const photo = { id: uid(), blob: new Blob(["fictional"], { type: "image/jpeg" }) }
  return {
    id: uid(), date: "2026-04-12", created: 1, condition: "unknown",
    notes: "", photos: { front: photo, top: photo }
  }
}

function fixture(context, initial = emptyJournal(), demo = false) {
  let journal = initial
  let beforeLeave
  const updates = []
  const destinations = []
  const root = new TestNode("root")
  const document = new TestNode("document")
  document.createElement = tag => new TestNode(tag)
  const previous = globalThis.document
  globalThis.document = document
  const cleanup = mountCapture(root, {
    demo,
    get: () => journal,
    beforeLeave: handler => { beforeLeave = handler },
    go: async page => {
      if (await beforeLeave()) destinations.push(page)
    },
    notify: () => {},
    update: (mutate, options) => new Promise((resolve, reject) => {
      updates.push({
        options,
        reject,
        commit() {
          const next = structuredClone(journal)
          mutate(next)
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
    updates, destinations, root, document,
    journal: () => journal,
    leave: () => beforeLeave(),
    enterNotes(value) {
      const notes = root.querySelector("textarea")
      notes.value = value
      notes.dispatchEvent(new Event("input"))
    },
    button: label => root.querySelectorAll("button").find(button => button.textContent === label)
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
