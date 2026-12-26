import { MIN_CAPTURE_EDGE, captureQualityHint } from "./capture-guidance.mjs"
import { element } from "./ui.mjs"

// Decoding and JPEG encoding, all on this device.
const MAX_JPEG_BYTES = 4 * 1024 * 1024
const PREVIEW_EDGE = 1024
export const PHOTO_QUALITY = {
  compact: { label: "Compact", edge: 1600, jpeg: 0.86 },
  balanced: { label: "Balanced", edge: 2560, jpeg: 0.9 },
  detail: { label: "Detail", edge: 3200, jpeg: 0.92 }
}

export function captureQuality(value) {
  return Object.hasOwn(PHOTO_QUALITY, value) ? value : "balanced"
}

function resizeFrame(canvas, source, width, height, edge) {
  const scale = Math.min(1, edge / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d", { alpha: false })
  if (!context) throw new Error("Photo processing is unavailable in this browser.")
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
}

async function canvasJpeg(canvas, quality, signal) {
  signal?.throwIfAborted()
  let abort
  try {
    const blob = await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal?.addEventListener("abort", abort, { once: true })
      canvas.toBlob(resolve, "image/jpeg", quality)
    })
    signal?.throwIfAborted()
    if (blob?.type !== "image/jpeg" || !blob.size) throw new Error("This photo could not be saved as a JPEG.")
    return blob
  } finally {
    signal?.removeEventListener("abort", abort)
  }
}

function releaseCanvas(canvas) {
  canvas.width = 0
  canvas.height = 0
}

export async function encodeCaptureJpeg(source, width, height, choice = "balanced", signal) {
  signal?.throwIfAborted()
  if (!(width > 0 && height > 0)) throw new Error("The image is empty.")
  const preset = PHOTO_QUALITY[captureQuality(choice)]
  const edge = Math.min(preset.edge, Math.max(width, height))
  const floor = Math.min(MIN_CAPTURE_EDGE, edge)
  const frame = element("canvas")
  let smaller
  try {
    // Hold the first frame so the camera can stop before asynchronous JPEG encoding finishes.
    resizeFrame(frame, source, width, height, edge)
    for (const quality of [preset.jpeg, ...[0.86, 0.82].filter(value => value < preset.jpeg)]) {
      const blob = await canvasJpeg(frame, quality, signal)
      if (blob.size <= MAX_JPEG_BYTES) return blob
    }
    for (let next = edge; next > floor;) {
      next = Math.max(floor, Math.floor(next * 0.85))
      smaller ??= element("canvas")
      resizeFrame(smaller, frame, frame.width, frame.height, next)
      const blob = await canvasJpeg(smaller, 0.82, signal)
      if (blob.size <= MAX_JPEG_BYTES) return blob
    }
    throw Object.assign(new Error("This photo could not fit the 4 MiB limit. Try another photo."), {
      code: "PHOTO_TOO_LARGE"
    })
  } finally {
    releaseCanvas(frame)
    if (smaller) releaseCanvas(smaller)
  }
}

async function withDecodedPhoto(file, usePhoto, signal) {
  signal?.throwIfAborted()
  if (typeof createImageBitmap === "function") {
    let bitmap
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      // A browser's image element may support formats that ImageBitmap cannot decode.
    }
    if (bitmap) {
      try {
        signal?.throwIfAborted()
        return await usePhoto(bitmap, bitmap.width, bitmap.height)
      } finally {
        bitmap.close()
      }
    }
  }

  signal?.throwIfAborted()
  const url = URL.createObjectURL(file)
  const image = element("img")
  const abort = () => image.removeAttribute("src")
  signal?.addEventListener("abort", abort, { once: true })
  try {
    image.src = url
    await image.decode()
    signal?.throwIfAborted()
    return await usePhoto(image, image.naturalWidth, image.naturalHeight)
  } finally {
    signal?.removeEventListener("abort", abort)
    image.removeAttribute("src")
    URL.revokeObjectURL(url)
  }
}

export async function photoEdge(blob) {
  return withDecodedPhoto(blob, (_source, width, height) => Math.max(width, height))
}

export function makePreview(blob, edge = PREVIEW_EDGE) {
  return withDecodedPhoto(blob, async (source, width, height) => {
    if (Math.max(width, height) <= edge) return blob
    const canvas = element("canvas")
    try {
      resizeFrame(canvas, source, width, height, edge)
      return await canvasJpeg(canvas, 0.84)
    } finally {
      releaseCanvas(canvas)
    }
  })
}

export async function prepareCapture(source, width, height, quality, signal) {
  const hint = captureQualityHint(source, width, height)
  const blob = await encodeCaptureJpeg(source, width, height, quality, signal)
  return { blob, hint }
}

export function prepareFile(file, readQuality, signal) {
  return withDecodedPhoto(file, (source, width, height) =>
    prepareCapture(source, width, height, readQuality(), signal), signal)
}

// Adds a small thumbnail for the review of several files.
export function prepareWithThumbnail(file, readQuality, signal) {
  return withDecodedPhoto(file, async (source, width, height) => {
    const photo = await prepareCapture(source, width, height, readQuality(), signal)
    signal.throwIfAborted()
    const canvas = element("canvas")
    try {
      resizeFrame(canvas, source, width, height, 320)
      return { ...photo, thumbnail: await canvasJpeg(canvas, 0.82, signal) }
    } finally {
      releaseCanvas(canvas)
    }
  }, signal)
}
