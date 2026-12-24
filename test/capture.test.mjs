import assert from "node:assert/strict"
import test from "node:test"
import { captureReferences, commitCapture, encodeCaptureJpeg, makePreview, photoEdge, saveCaptureDraft } from "../src/capture.mjs"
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

test("draft edits and commits keep the current Drive reference on an unchanged photo", () => {
  const journal = emptyJournal()
  const original = checkIn({ photos: { front: fictitiousPhoto(), top: fictitiousPhoto() } })
  const remote = { fileId: "fictional", sha256: "a".repeat(64), sourceId: uid(), preview: true }
  const saved = {
    ...original, photos: { ...original.photos, front: { ...original.photos.front, remote } }
  }
  journal.sessions.push(saved)
  journal.prefs.quality = "detail"
  const edited = { ...original, photos: { ...original.photos, top: fictitiousPhoto() } }
  saveCaptureDraft(journal, edited, original, { quality: "compact" })
  validate(journal)
  assert.deepEqual(journal.draft.photos.front.remote, remote)
  assert.equal(journal.prefs.quality, "compact")
  assert.equal(Object.hasOwn(journal.draft.photos.top, "remote"), false)
  commitCapture(journal, edited, original)
  validate(journal)
  assert.deepEqual(journal.sessions[0].photos.front.remote, remote)
  assert.equal(journal.sessions[0].photos.front.blob, saved.photos.front.blob)
})

const encoded = new Blob(["encoded pixels"], { type: "image/jpeg" })
const tooLarge = new Blob([new Uint8Array(4 * 1024 * 1024 + 1)], { type: "image/jpeg" })

function mockCanvases(test, output = () => encoded) {
  const calls = []
  const canvases = []
  const previous = globalThis.document
  globalThis.document = { createElement: tag => {
    assert.equal(tag, "canvas")
    const canvas = {
      getContext(type, options) {
        assert.equal(type, "2d")
        assert.deepEqual(options, { alpha: false })
        return {
          fillRect() {},
          drawImage(source, ...bounds) { calls.push(["draw", source, ...bounds]) }
        }
      },
      toBlob(callback, type, quality) {
        assert.equal(type, "image/jpeg")
        calls.push(["encode", this.width, this.height, quality])
        callback(output(this.width, quality))
      }
    }
    canvases.push(canvas)
    return canvas
  } }
  test.after(() => {
    if (previous) globalThis.document = previous
    else delete globalThis.document
  })
  return { calls, canvases }
}

test("capture presets preserve aspect ratio, default to Balanced, and never enlarge originals", async context => {
  const source = { type: "image/png", metadata: "fictional source metadata" }
  const { calls, canvases } = mockCanvases(context)
  for (const [choice, width, height, edge, short, quality] of [
    ["compact", 6000, 4000, 1600, 1067, 0.86],
    [undefined, 6000, 4000, 2560, 1707, 0.9],
    ["detail", 6000, 4000, 3200, 2133, 0.92],
    ["detail", 800, 600, 800, 600, 0.92]
  ]) {
    assert.equal(await encodeCaptureJpeg(source, width, height, choice), encoded)
    assert.deepEqual(calls.splice(0), [
      ["draw", source, 0, 0, edge, short], ["encode", edge, short, quality]
    ])
  }
  assert.ok(canvases.every(canvas => canvas.width === 0 && canvas.height === 0))
})

test("oversized JPEGs lower quality first, then scale from the captured frame down to the floor", async context => {
  const source = {}
  const { calls, canvases } = mockCanvases(context, width => width <= 1600 ? encoded : tooLarge)
  assert.equal(await encodeCaptureJpeg(source, 4000, 2000, "balanced"), encoded)
  const encodes = calls.filter(call => call[0] === "encode")
  assert.deepEqual(encodes.map(call => [call[1], call[3]]), [
    [2560, 0.9], [2560, 0.86], [2560, 0.82], [2176, 0.82], [1849, 0.82], [1600, 0.82]
  ])
  assert.equal(calls.filter(call => call[0] === "draw" && call[1] === source).length, 1)
  assert.ok(canvases.every(canvas => canvas.width === 0 && canvas.height === 0))
})

test("capture rejects files that cannot fit without falling below the permitted size or quality", async context => {
  const { calls } = mockCanvases(context, () => tooLarge)
  for (const width of [5000, 900]) {
    await assert.rejects(encodeCaptureJpeg({}, width, 500, "compact"), { code: "PHOTO_TOO_LARGE" })
    assert.deepEqual(calls.splice(0).filter(call => call[0] === "encode")
      .map(call => [call[1], call[3]]), [
      [Math.min(width, 1600), 0.86], [Math.min(width, 1600), 0.82]
    ])
  }
})

test("photoEdge reads decoded dimensions and makePreview leaves small originals byte-for-byte", async context => {
  const small = fictitiousPhoto().blob
  const large = fictitiousPhoto().blob
  let closed = 0
  const previous = globalThis.createImageBitmap
  globalThis.createImageBitmap = async blob => ({
    width: 800, height: blob === small ? 1024 : 1600,
    close() { closed += 1 }
  })
  context.after(() => {
    if (previous) globalThis.createImageBitmap = previous
    else delete globalThis.createImageBitmap
  })
  const { calls } = mockCanvases(context)
  assert.equal(await photoEdge(large), 1600)
  assert.equal(await makePreview(small), small)
  assert.deepEqual(calls, [])
  assert.equal(await makePreview(large), encoded)
  assert.deepEqual(calls.filter(call => call[0] === "encode"), [["encode", 512, 1024, 0.84]])
  assert.equal(closed, 3)
})
