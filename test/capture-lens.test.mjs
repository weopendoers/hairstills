import assert from "node:assert/strict"
import test from "node:test"
import { lensError, openLens, rememberLens, stopTracks } from "../src/capture-lens.mjs"

function fixture(t, ...replies) {
  const requests = []
  const storage = new Map()
  const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices")
  const local = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      async getUserMedia(options) {
        requests.push(options)
        const reply = replies.shift()
        if (reply instanceof Error) throw reply
        assert.ok(reply, "Unexpected camera request")
        return reply
      }
    }
  })
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    }
  })
  t.after(() => {
    if (media) Object.defineProperty(navigator, "mediaDevices", media)
    else delete navigator.mediaDevices
    if (local) Object.defineProperty(globalThis, "localStorage", local)
    else delete globalThis.localStorage
  })
  return {
    requests, storage,
    open: (previous, current = () => true) => openLens({ edge: 2560, previous, current })
  }
}

function video(facingMode) {
  const track = {
    stopped: false,
    stop() { this.stopped = true },
    getSettings: () => ({ facingMode, deviceId: "fictional" })
  }
  return { track, getTracks: () => [track], getVideoTracks: () => [track] }
}

test("open prefers the last working lens, respects the returned direction and never requests audio", async t => {
  const front = video("user")
  const { requests, open, storage } = fixture(t, front, video("user"))
  const first = await open()
  assert.deepEqual(requests[0], {
    audio: false, video: { width: { ideal: 2560 }, height: { ideal: 1920 }, facingMode: { ideal: "environment" } }
  })
  assert.deepEqual(first, { stream: front, facing: "user", notice: "" })
  assert.equal(storage.size, 0)
  rememberLens(first.facing)
  rememberLens("invalid")
  assert.deepEqual([...storage.values()], ["user"])
  stopTracks(first.stream)
  assert.ok(front.track.stopped)
  await open()
  assert.deepEqual(requests[1].video.facingMode, { ideal: "user" })
})

test("switch requests the opposite direction exactly, even when storage is blocked", async t => {
  const { requests, open } = fixture(t, video("environment"), video("user"), video("environment"))
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked") } })
  rememberLens("user")
  const back = await open()
  const front = await open(back.facing)
  const again = await open(front.facing)
  assert.equal(again.facing, "environment")
  assert.deepEqual(requests.map(request => request.video.facingMode), [
    { ideal: "environment" }, { exact: "user" }, { exact: "environment" }
  ])
  assert.ok(requests.every(request => !request.audio))
})

test("a missing camera restores the previous lens once and warns when the direction did not change", async t => {
  const { open, requests } = fixture(t, new DOMException("", "OverconstrainedError"), video("user"), video("user"))
  const result = await open("user")
  assert.equal(result.facing, "user")
  assert.match(result.notice, /previous camera/)
  assert.deepEqual(requests[1].video.facingMode, { ideal: "user" })
  const ignored = await open("user")
  assert.match(ignored.notice, /previous camera/)
  assert.equal(requests.length, 3)
})

test("permission denial never triggers a second request and errors never expose browser details", async t => {
  const denied = new DOMException("fictional device", "NotAllowedError")
  const busy = new DOMException("fictional device", "NotReadableError")
  const { open, requests } = fixture(t, denied, busy, busy)
  await assert.rejects(open("user"), denied)
  assert.equal(requests.length, 1)
  await assert.rejects(open("environment"), busy)
  assert.equal(requests.length, 3)
  assert.match(lensError(denied), /Allow camera access/)
  assert.match(lensError(busy), /Close other apps/)
  for (const error of [denied, busy, Error("fictional device")]) assert.doesNotMatch(lensError(error), /fictional/)
})

test("stale opens release the stream and a canceled switch makes no fallback request", async t => {
  const stream = video("user")
  const { open, requests } = fixture(t, stream, new DOMException("", "NotFoundError"))
  assert.equal(await open(undefined, () => false), null)
  assert.equal(requests.length, 0)
  let active = true
  const late = open(undefined, () => active)
  active = false
  assert.equal(await late, null)
  assert.ok(stream.track.stopped)
  active = true
  const failed = open("user", () => active)
  active = false
  assert.equal(await failed, null)
  assert.equal(requests.length, 2)
})

test("unsupported facing constraints do not simulate a successful switch", async t => {
  const { open, requests } = fixture(t, video(undefined))
  navigator.mediaDevices.getSupportedConstraints = () => ({ width: true })
  const result = await open("environment")
  assert.equal(result.facing, "environment")
  assert.match(result.notice, /previous camera/)
  assert.equal(requests.length, 1)
})

test("an ended track is released before recovery and a late fallback also stops on cancellation", async t => {
  const ended = video("user")
  ended.track.readyState = "ended"
  const fallback = video("environment")
  let resolve
  const { open, requests } = fixture(t, ended, new Promise(done => { resolve = done }))
  let active = true
  const result = open("environment", () => active)
  await new Promise(done => setImmediate(done))
  assert.equal(requests.length, 2)
  assert.ok(ended.track.stopped)
  active = false
  resolve(fallback)
  assert.equal(await result, null)
  assert.ok(fallback.track.stopped)
})
