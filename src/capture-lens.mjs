const preference = "hair-stills-camera-facing"
const valid = facing => facing === "user" || facing === "environment"

function preferredLens() {
  try {
    const facing = localStorage.getItem(preference)
    if (valid(facing)) return facing
  } catch { /* Camera access works without browser storage. */ }
  return "environment"
}

// Call only after the preview starts. Never store hardware IDs or camera labels.
export function rememberLens(facing) {
  if (!valid(facing)) return
  try { localStorage.setItem(preference, facing) } catch { /* Optional preference. */ }
}

export function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop())
}

export function permissionDenied(error) {
  return error?.name === "NotAllowedError" || error?.name === "SecurityError"
}

export function lensError(error) {
  if (permissionDenied(error)) return "Allow camera access for this site in your browser settings, or choose a photo."
  if (error?.name === "NotSupportedError") return "Camera access is unavailable in this browser. Choose a photo from your library."
  if (error?.name === "NotFoundError") return "No camera was found. Connect a camera or choose a photo from your library."
  if (error?.name === "NotReadableError" || error?.name === "AbortError") {
    return "Close other apps using the camera and try again, or choose a photo."
  }
  return "Could not open the camera. Try again or choose a photo."
}

// The caller releases the previous stream first. Some phones cannot run both at once.
export async function openLens({ edge, previous, current, restore = false }) {
  if (!current()) return null
  const switching = valid(previous)
  const requested = switching ? (previous === "user" ? "environment" : "user") : preferredLens()
  const media = navigator.mediaDevices
  if (typeof media?.getUserMedia !== "function") throw new DOMException("", "NotSupportedError")
  const constraints = media.getSupportedConstraints?.()
  // A browser that ignores facingMode cannot confirm a flip. Keep the preview usable.
  const attemptSwitch = switching && !restore && (!constraints || constraints.facingMode)
  const choices = attemptSwitch ? [requested, previous] : [switching ? previous : requested]
  for (const facing of choices) {
    const exact = attemptSwitch && facing === requested
    let stream
    try {
      stream = await media.getUserMedia({
        video: {
          facingMode: exact ? { exact: facing } : { ideal: facing },
          width: { ideal: edge },
          height: { ideal: Math.round(edge * 0.75) }
        },
        audio: false
      })
      if (!current()) {
        stopTracks(stream)
        return null
      }
      const track = stream.getVideoTracks()[0]
      if (!track || track.readyState === "ended") throw new DOMException("", "NotReadableError")
      const actual = track.getSettings?.()?.facingMode
      const direction = valid(actual) ? actual : facing
      return {
        stream,
        facing: direction,
        notice: switching && direction !== requested ? "Couldn’t switch cameras. Your previous camera is still in use." : ""
      }
    } catch (error) {
      stopTracks(stream)
      if (!current()) return null
      // Recover once if the other camera is missing or busy. Never repeat a denied request.
      if (!exact || permissionDenied(error)) throw error
    }
  }
}
