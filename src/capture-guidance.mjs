import { METRICS } from "./metrics.mjs"
import { VIEWS } from "./shared.mjs"

export const MIN_CAPTURE_EDGE = 1600

// Restored labels can repeat or even match a picker action. Keep the saved
// labels and IDs intact. Number customs by journal order, as in Compare.
export function angleNames(journal) {
  const names = { ...VIEWS }
  const clean = value => value.trim().replace(/\s+/g, " ")
  const used = new Set([...Object.values(names), "Skip", "Choose an angle"].map(value => value.toLowerCase()))
  const counts = new Map()
  for (const { label } of journal.prefs.custom) {
    const key = clean(label).toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  journal.prefs.custom.forEach(({ id, label }, index) => {
    const suffix = " · Custom " + (index + 1)
    let display = clean(label) || "Custom angle " + (index + 1)
    if (counts.get(display.toLowerCase()) > 1) display += suffix
    // A literal label can also match a generated display name.
    while (used.has(display.toLowerCase())) display += suffix
    names[id] = display
    used.add(display.toLowerCase())
  })
  return names
}

export const CAPTURE_TARGETS = METRICS.filter(metric =>
  metric.source !== "self" && metric.kind !== "length" && metric.views.length > 0)

export function recommendedAngles(metricIds) {
  const targets = new Set(metricIds)
  const views = new Set(CAPTURE_TARGETS.filter(metric => targets.has(metric.id))
    .flatMap(metric => metric.views))
  return Object.keys(VIEWS).filter(view => views.has(view))
}

export function qualityHintForPixels({ data, width, height }) {
  if (width < 24 || height < 24) return ""
  const pixels = new Float32Array(width * height)
  let dark = 0
  let light = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const p = i * 4
      pixels[i] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]
      if (pixels[i] <= 9) dark++
      if (pixels[i] >= 248) light++
    }
  }
  if (dark > pixels.length * 0.85) return "This frame is very dark. Try brighter, even light."
  if (light > pixels.length * 0.85) return "This frame is very bright. Try moving away from direct light."

  let gradualEdges = 0
  let sharpEdges = 0
  // Only suggest a focus check when there are many broad transitions and
  // almost no sharp detail. Flat, low-contrast frames are inconclusive.
  for (let y = 3; y < height - 3; y++) {
    for (let x = 3; x < width - 3; x++) {
      const i = y * width + x
      const gradient = Math.max(
        Math.abs(pixels[i + 3] - pixels[i - 3]),
        Math.abs(pixels[i + width * 3] - pixels[i - width * 3])
      )
      const immediate = Math.max(
        Math.abs(pixels[i + 1] - pixels[i - 1]),
        Math.abs(pixels[i + width] - pixels[i - width])
      )
      if (gradient > 24) gradualEdges++
      if (immediate > 18) sharpEdges++
    }
  }
  const interior = (width - 6) * (height - 6)
  if (gradualEdges > interior * 0.15 && sharpEdges < gradualEdges * 0.06) {
    return "Fine detail looks soft. Hold the phone steady and check focus before a retake."
  }
  return ""
}

export function captureQualityHint(source, width, height) {
  const shortEdge = Math.min(width, height)
  const longEdge = Math.max(width, height)
  if (shortEdge / longEdge < 0.43) {
    return "This frame is unusually narrow. Check that the whole target area is visible."
  }

  const canvas = document.createElement("canvas")
  // Evaluate the center to avoid flagging bright windows or dark borders.
  // Keep this check separate from JPEG encoding so it can fail independently.
  try {
    canvas.width = Math.round(128 * width / longEdge)
    canvas.height = Math.round(128 * height / longEdge)
    const context = canvas.getContext("2d", { willReadFrequently: true })
    context?.drawImage(source, width * 0.2, height * 0.2, width * 0.6, height * 0.6,
      0, 0, canvas.width, canvas.height)
    if (typeof context?.getImageData === "function") {
      const hint = qualityHintForPixels(context.getImageData(0, 0, canvas.width, canvas.height))
      if (hint) return hint
    }
  } catch {
    // Pixel access is optional for a capture or import.
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
  return longEdge < MIN_CAPTURE_EDGE ? "The original is small and may show less detail." : ""
}
