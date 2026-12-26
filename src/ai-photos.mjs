import { dateText } from './trends.mjs'
import { PhotoWaiting, photoBytes } from './photo-loader.mjs'
import { button, element, selectField } from './ai-ui.mjs'

const MAX_SIDE = 1024
export const MAX_JPEG_CHARS = 700_000
export const PHOTO_URL = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/
export function sessionTitles(sessions) {
  const dates = new Map()
  for (const session of sessions) {
    if (!dates.has(session.date)) dates.set(session.date, [])
    dates.get(session.date).push(session)
  }
  const titles = new Map()
  for (const [date, sameDate] of dates) {
    sameDate.sort((a, b) => a.created - b.created)
    sameDate.forEach(({ id }, index) => titles.set(id, sameDate.length === 1 ? dateText(date) : dateText(date) + ' (check-in ' + (index + 1) + ')'))
  }
  return titles
}

export function redactionGeometry(width, height, mode, values) {
  if (mode === 'crop') {
    const x = Math.floor(width * values.left / 100)
    const y = Math.floor(height * values.top / 100)
    return { source: [x, y, width - x - Math.floor(width * values.right / 100),
      height - y - Math.floor(height * values.bottom / 100)], mask: null }
  }
  const source = [0, 0, width, height]
  if (mode !== 'cover') return { source, mask: null }
  const maskWidth = Math.ceil(width * values.width / 100)
  const maskHeight = Math.ceil(height * values.height / 100)
  const left = Math.round(width * values.x / 100 - maskWidth / 2)
  const top = Math.round(height * values.y / 100 - maskHeight / 2)
  const x = Math.max(0, Math.min(width - maskWidth, left))
  const y = Math.max(0, Math.min(height - maskHeight, top))
  return { source, mask: [x, y, maskWidth, maskHeight] }
}

class CropRequired extends Error {}

async function encodePhoto(blob, mode, values, signal) {
  signal.throwIfAborted()
  const image = await createImageBitmap(blob)
  try {
    signal.throwIfAborted()
    const { source, mask } = redactionGeometry(image.width, image.height, mode, values)
    const [, , width, height] = source
    if (mode === 'crop' && width === image.width && height === image.height && values.requireCrop) throw new CropRequired()
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    context.drawImage(image, ...source, 0, 0, canvas.width, canvas.height)
    if (mask) {
      const [x, y, w, h] = mask
      const left = Math.floor(x * canvas.width / width)
      const top = Math.floor(y * canvas.height / height)
      context.fillStyle = '#000'
      context.fillRect(left, top, Math.ceil((x + w) * canvas.width / width) - left,
        Math.ceil((y + h) * canvas.height / height) - top)
    }
    let copy = canvas.toDataURL('image/jpeg', 0.78)
    if (copy.length > MAX_JPEG_CHARS) copy = canvas.toDataURL('image/jpeg', 0.55)
    if (copy.length > MAX_JPEG_CHARS || !PHOTO_URL.test(copy)) throw Error('Could not prepare this photo.')
    return copy
  } finally {
    image.close()
  }
}

export function photoCaption(photo) {
  return photo.ref.toUpperCase() + ' · ' + photo.title + ' · ' + photo.viewName + (photo.condition ? ' · ' + photo.condition : '')
}

const cropControls = [
  ['top', 'Trim top', 0, 45, 0], ['bottom', 'Trim bottom', 0, 45, 25],
  ['left', 'Trim left', 0, 45, 0], ['right', 'Trim right', 0, 45, 0],
]
const coverControls = [
  ['x', 'Cover center left to right', 0, 100, 50], ['y', 'Cover center top to bottom', 0, 100, 76],
  ['width', 'Cover width', 5, 100, 62], ['height', 'Cover height', 5, 100, 48],
]

// Chat always trims an edge. A face can show at the bottom of most angles, but
// at the back that is where the hair ends.
const keepsEnds = new Set(['back', 'ends'])

function photoEditor(photo, enqueue, framing, initialCopy, cropOnly) {
  const initial = { ...Object.fromEntries([...cropControls, ...coverControls].map(([name, , , , value]) => [name, value])),
    ...(cropOnly && keepsEnds.has(photo.view) ? { top: 2, bottom: 0 } : {}) }
  const settings = framing.get(photo.id) ?? { mode: cropOnly ? 'crop' : 'keep', values: { ...initial }, initial }
  framing.set(photo.id, settings)
  const { values } = settings
  const figure = element('figure', '', 'ai-photo')
  figure.tabIndex = -1
  const retry = button('Prepare again', () => {
    figure.focus()
    refresh()
  })
  retry.hidden = true
  const frame = element('div', '', 'ai-frame')
  const image = element('img')
  image.alt = 'Prepared photo for ' + photo.title + ' · ' + photo.viewName
  const message = element('p', 'Preparing photo…', 'hint ai-frame-message')
  message.setAttribute('role', 'status')
  image.hidden = true
  frame.append(message, image)
  const edits = element('details', '', 'ai-edits')
  const sliders = element('div', '', 'ai-sliders')
  const { label } = selectField('Photo framing', [
    ['keep', 'Keep full frame'], ['crop', 'Crop edges'], ['cover', 'Cover an area'],
  ], settings.mode, value => {
    settings.mode = value
    renderSliders()
    refresh()
  })
  if (cropOnly) edits.append(element('summary', 'Adjust crop'), sliders)
  else edits.append(element('summary', 'Crop or cover an area'), label, sliders)
  figure.append(frame, element('figcaption', photoCaption(photo)), retry, edits)
  renderSliders()
  if (initialCopy) displayCopy(initialCopy)

  function displayCopy(copy, needsCrop, waiting) {
    if (!copy) {
      message.textContent = waiting ? waiting : needsCrop ? 'Adjust the crop to trim at least one edge or remove this photo.'
        : 'Could not prepare this photo. Try again or change your selection.'
      retry.hidden = needsCrop
      if (needsCrop) edits.open = true
      return
    }
    image.src = copy
    image.hidden = false
    message.hidden = true
  }

  function renderSliders() {
    sliders.replaceChildren()
    const controls = settings.mode === 'crop' ? cropControls : settings.mode === 'cover' ? coverControls : []
    for (const [name, text, min, max] of controls) {
      const field = element('label', '', 'ai-field')
      const current = element('span', values[name] + '%', 'hint')
      const heading = element('span', '', 'ai-slider-heading')
      heading.append(element('span', text), current)
      const input = element('input')
      Object.assign(input, { type: 'range', min, max, value: values[name] })
      input.setAttribute('aria-label', text)
      input.addEventListener('input', () => {
        values[name] = Number(input.value)
        current.textContent = input.value + '%'
        refresh()
      })
      field.append(heading, input)
      sliders.append(field)
    }
  }

  function refresh() {
    retry.hidden = true
    image.hidden = true
    image.removeAttribute('src')
    message.hidden = false
    message.textContent = 'Preparing photo…'
    enqueue(photo, settings.mode, { ...values, requireCrop: cropOnly }, displayCopy, figure)
  }

  return { figure, refresh }
}

export function photoReview(review, current, refreshReview) {
  review.copies = new Map()
  const versions = new Map()
  const failures = new Map()
  const jump = review.photoIssue = button('', () => failures.values().next().value?.focus())
  jump.hidden = true
  function updateIssue() {
    const ref = failures.keys().next().value
    jump.hidden = !ref
    jump.textContent = ref ? 'Check photo ' + ref.toUpperCase() : ''
  }
  let queue = Promise.resolve()
  function enqueue(photo, mode, values, display, figure) {
    const version = (versions.get(photo.ref) ?? 0) + 1
    versions.set(photo.ref, version)
    if (failures.delete(photo.ref)) updateIssue()
    review.copies.delete(photo.ref)
    refreshReview(true)
    const latest = () => current() && versions.get(photo.ref) === version
    review.ready = queue = queue.then(async () => {
      if (!latest()) return
      let copy
      try { copy = await encodePhoto(await photoBytes(photo, review.controller.signal), mode, values, review.controller.signal) } catch (error) {
        if (!latest()) return
        display(null, error instanceof CropRequired, error instanceof PhotoWaiting && error.message)
        failures.set(photo.ref, figure)
        updateIssue()
        return
      }
      if (!latest()) return
      review.copies.set(photo.ref, copy)
      display(copy)
      refreshReview(false)
    })
  }

  return (photo, framing, initialCopy, cropOnly) => {
    const editor = photoEditor(photo, enqueue, framing, initialCopy, cropOnly)
    if (initialCopy) review.copies.set(photo.ref, initialCopy)
    else editor.refresh()
    return editor.figure
  }
}
