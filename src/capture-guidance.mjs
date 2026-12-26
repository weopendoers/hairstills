import { element } from './ui.mjs'

export const MIN_CAPTURE_EDGE = 1600

export { angleNames } from './shared.mjs'

export const directions = {
  front: "Hold the phone at your hairline. Brush your hair back.",
  top: "Hold the phone directly above your head. Aim straight down.",
  crown: "Aim down from behind to center the swirl.",
  back: "Hold the phone behind you at ear height.",
  "left-temple": "Bring the phone just in front of your own left temple. Gently move your hair so the hairline corner is visible.",
  "right-temple": "Bring the phone just in front of your own right temple. Gently move your hair so the hairline corner is visible.",
  "left-side": "Hold the phone level with your own left ear. Aim across at your profile and include the hair above your ear.",
  "right-side": "Hold the phone level with your own right ear. Aim across at your profile and include the hair above your ear.",
  part: "Make the same part each time. Hold the phone overhead and frame the exposed line from end to end.",
  scalp: "Move the phone close to the same exposed area of scalp in similar light. Move back a little if the lens cannot focus.",
  ends: "Hold a small section of hair against a plain background. Aim the phone at the tips in even light."
}

export function placementDiagram() {
  const image = element("img", "", "capture-diagram")
  image.alt = ""
  image.width = 286
  image.height = 150
  return image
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
  return longEdge < MIN_CAPTURE_EDGE ? "This photo is small, so fine detail may be hard to see. You can still use it." : ""
}
