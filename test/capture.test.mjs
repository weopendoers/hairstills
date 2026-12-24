import assert from "node:assert/strict"
import test from "node:test"
import { captureReferences, commitCapture, encodeCaptureJpeg, saveCaptureDraft } from "../src/capture.mjs"
import { emptyJournal, removeSession, uid } from "../src/shared.mjs"
import { validate } from "../src/vault.mjs"

const fictitiousPhoto = () => ({ id: uid(), blob: new Blob(["sample"], { type: "image/jpeg" }) })

function checkIn({ date = "2026-04-12", created = 42, photos = {} } = {}) {
  return { id: uid(), date, created, condition: "unknown", notes: "", photos }
}

function report(session, view) {
  return {
    id: uid(),
    sessionIds: [session.id],
    photoIds: [session.photos[view].id],
    created: 99,
    text: "Fictional observations."
  }
}

test("saves an empty draft, restores ordered custom angles, and commits a single photo", () => {
  const journal = emptyJournal()
  const draft = checkIn()
  const view = { id: "custom-" + uid(), label: "Left part close-up" }
  const preferences = { views: [view.id, "front"], custom: [view] }

  saveCaptureDraft(journal, draft, undefined, preferences)
  validate(journal)
  const restored = structuredClone(journal)
  assert.deepEqual(restored.prefs.views, [view.id, "front"])
  assert.deepEqual(restored.prefs.custom, [view])
  assert.deepEqual(restored.draft, draft)
  assert.throws(() => commitCapture(restored, draft), /Add a photo/)
  assert.equal(restored.draft.id, draft.id)

  const edited = {
    ...restored.draft,
    date: "2026-04-03",
    condition: "damp",
    notes: "Fictional check-in.",
    photos: { [view.id]: fictitiousPhoto() }
  }
  saveCaptureDraft(restored, edited)
  validate(restored)
  assert.equal(restored.sessions.length, 0)
  assert.equal(restored.draft.photos[view.id].id, edited.photos[view.id].id)
  commitCapture(restored, restored.draft)
  validate(restored)
  assert.equal(restored.draft, null)
  assert.deepEqual(restored.sessions, [edited])
})

test("a draft retake preserves the original and reports until the edit is committed", () => {
  const journal = emptyJournal()
  const original = checkIn({ photos: {
    front: fictitiousPhoto(), crown: fictitiousPhoto(), top: fictitiousPhoto()
  } })
  const other = checkIn({ photos: { front: fictitiousPhoto() } })
  journal.sessions.push(original, other)
  const reports = [report(original, "front"), report(original, "crown"), report(original, "top"), report(other, "front")]
  journal.reports.push(...reports)

  const edited = {
    ...original,
    photos: { front: fictitiousPhoto(), top: original.photos.top }
  }
  saveCaptureDraft(journal, edited, original)
  validate(journal)
  assert.equal(journal.sessions[0].photos.front.id, original.photos.front.id)
  assert.equal(journal.reports.length, 4)

  const reopened = structuredClone(journal)
  commitCapture(reopened, reopened.draft, reopened.sessions[0])
  validate(reopened)
  assert.equal(reopened.draft, null)
  assert.equal(reopened.sessions[0].photos.front.id, edited.photos.front.id)
  assert.deepEqual(reopened.reports.map(item => item.id), reports.slice(2).map(item => item.id))
})

test("changed dates and hair conditions invalidate their reports while notes are independent", () => {
  const journal = emptyJournal()
  const first = checkIn({ photos: { front: fictitiousPhoto() } })
  const second = checkIn({ photos: { front: fictitiousPhoto() } })
  journal.sessions.push(first, second)
  const firstReport = report(first, "front")
  const secondReport = report(second, "front")
  journal.reports.push(firstReport, secondReport)

  commitCapture(journal, { ...first, notes: "Evening light." }, first)
  assert.deepEqual(journal.reports, [firstReport, secondReport])
  commitCapture(journal, { ...journal.sessions[0], date: "2026-04-13" }, journal.sessions[0])
  assert.deepEqual(journal.reports, [secondReport])
  commitCapture(journal, { ...second, condition: "wet" }, second)
  validate(journal)
  assert.deepEqual(journal.reports, [])
})

test("rejects competing drafts and stale edits without recreating a deleted check-in", () => {
  const journal = emptyJournal()
  const original = checkIn({ photos: { front: fictitiousPhoto() } })
  const edit = { ...original, notes: "New fictional note." }
  const newDraft = checkIn()
  journal.sessions.push(original)
  saveCaptureDraft(journal, newDraft)
  assert.throws(() => saveCaptureDraft(journal, edit, original), /Another draft/)
  assert.equal(journal.draft.id, newDraft.id)

  journal.draft = null
  journal.sessions[0] = { ...original, notes: "An intervening edit." }
  assert.throws(() => commitCapture(journal, edit, original), /changed/)
  assert.equal(journal.sessions[0].notes, "An intervening edit.")

  saveCaptureDraft(journal, edit, journal.sessions[0])
  removeSession(journal, original.id)
  assert.throws(() => saveCaptureDraft(journal, edit, original), /deleted/)
  assert.throws(() => commitCapture(journal, edit, original), /deleted/)
  assert.deepEqual(journal.sessions, [])
  assert.equal(journal.draft, null)
})

test("camera references use the exact angle, capture order, and an optional pinned session", () => {
  const journal = emptyJournal()
  const earlier = checkIn({ created: 12, photos: { front: fictitiousPhoto() } })
  const missing = checkIn({ created: 22, photos: { top: fictitiousPhoto() } })
  const editing = checkIn({ created: 32, photos: { front: fictitiousPhoto() } })
  const future = checkIn({ created: 42, photos: { front: fictitiousPhoto() } })
  journal.sessions.push(earlier, missing, editing, future)
  journal.prefs.baseline = future.id
  assert.deepEqual(captureReferences(journal, editing, "front"), [
    { label: "Previous check-in", session: earlier }, { label: "Pinned baseline", session: future }
  ])
  assert.deepEqual(captureReferences(journal, editing, "top"), [{ label: "Previous check-in", session: missing }])
  assert.deepEqual(captureReferences(journal, editing, "crown"), [])
  journal.prefs.baseline = earlier.id
  assert.deepEqual(captureReferences(journal, editing, "front"), [{ label: "Previous check-in", session: earlier }])
})

test("JPEG encoding redraws pixels at preserved aspect ratio and retries large output", async () => {
  const source = { type: "image/png", metadata: "fictional source metadata" }
  const calls = []
  const rendering = {
    fillRect: (...values) => calls.push(["background", ...values]),
    drawImage: (...values) => calls.push(["draw", ...values])
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: (type, options) => {
      assert.equal(type, "2d")
      assert.deepEqual(options, { alpha: false })
      return rendering
    },
    toBlob(callback, type, quality) {
      calls.push(["encode", type, quality])
      callback(new Blob([quality === 0.9 ? new Uint8Array(4 * 1024 * 1024 + 1) : "encoded pixels"], { type }))
    }
  }
  const previousDocument = globalThis.document
  globalThis.document = { createElement: tag => {
    assert.equal(tag, "canvas")
    return canvas
  } }
  try {
    const output = await encodeCaptureJpeg(source, 6000, 4000)
    assert.equal(output.type, "image/jpeg")
    assert.equal(await output.text(), "encoded pixels")
    assert.deepEqual(calls, [
      ["background", 0, 0, 2048, 1365], ["draw", source, 0, 0, 2048, 1365],
      ["encode", "image/jpeg", 0.9], ["encode", "image/jpeg", 0.74]
    ])
    assert.equal(canvas.width, 0)
    assert.equal(canvas.height, 0)

    canvas.toBlob = callback => callback(new Blob(["unsupported"], { type: "image/png" }))
    await assert.rejects(encodeCaptureJpeg(source, 10, 10), /saved as a JPEG/)
    assert.equal(canvas.width, 0)
    assert.equal(canvas.height, 0)
  } finally {
    if (previousDocument) globalThis.document = previousDocument
    else delete globalThis.document
  }
})
