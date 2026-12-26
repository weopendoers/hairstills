import { METRIC_BY_ID } from './metrics.mjs'
import { EVENT_NAMES } from './insights-data.mjs'
import { angleNames } from './shared.mjs'
import { equivalent } from './journal-sync-merge.mjs'
import { dateText } from './trends.mjs'

function node(tag, text = '', className = '') {
  const item = document.createElement(tag)
  item.textContent = text
  item.className = className
  return item
}

const count = (number, word) => number + ' ' + word + (number === 1 ? '' : 's')

// Only what differs. Equal parts would hide the point of the question.
function differences(row, other, names) {
  const lines = []
  if (row.date !== other.date) lines.push('Date: ' + dateText(row.date))
  if (row.condition !== other.condition) lines.push('Hair: ' + row.condition)
  if (row.notes !== other.notes) lines.push(row.notes ? 'Notes: ' + row.notes : 'No notes')
  for (const item of row.observations ?? []) {
    if (other.observations?.some(entry => equivalent(entry, item))) continue
    const metric = METRIC_BY_ID[item.metric]
    lines.push(metric.name + ': ' + (metric.kind === 'length' ? item.value + ' cm' : metric.labels?.[item.value] ?? item.value))
  }
  for (const item of row.events ?? []) {
    if (!other.events?.some(entry => equivalent(entry, item))) lines.push('Event: ' + [EVENT_NAMES[item.type], item.note].filter(Boolean).join(', '))
  }
  const same = (view, photo) => other.photos[view]?.id === photo.id
  const photos = Object.entries(row.photos).filter(([view, photo]) => !same(view, photo))
  const gone = Object.keys(other.photos).filter(view => !row.photos[view])
  if (gone.length) lines.push('No photo: ' + gone.map(view => names[view]).join(', '))
  return { lines, photos }
}

// Asks about check-ins that changed on two devices. Keeping both is chosen
// from the start, so the quickest answer loses nothing.
export function mountCheckInChoice(root, { sync, get, signal }) {
  let shown, save, urls = []
  const clear = () => {
    for (const url of urls) URL.revokeObjectURL(url)
    urls = []
    shown = save = null
    root.replaceChildren()
  }
  signal?.addEventListener('abort', clear, { once: true })

  function version(title, row, other, names) {
    const box = node('div', '', 'panel stack')
    box.append(node('strong', title))
    if (!row) {
      box.append(node('p', 'Deleted'))
      return box
    }
    const { lines, photos } = other ? differences(row, other, names) :
      { lines: [row.notes && 'Notes: ' + row.notes, count(Object.keys(row.photos).length, 'photo')].filter(Boolean), photos: Object.entries(row.photos) }
    for (const line of lines) box.append(node('p', line))
    if (photos.length) {
      const strip = node('div', '', 'hm-sync-choice-photos')
      for (const [view, { blob }] of photos) {
        const picture = node('img')
        picture.src = URL.createObjectURL(blob)
        picture.alt = names[view] ?? 'Photo'
        urls.push(picture.src)
        strip.append(picture)
      }
      box.append(strip)
    }
    return box
  }

  return function show(question, busy) {
    if (question === shown || (!question && busy && !shown)) {
      if (save) save.disabled = busy
      return
    }
    // Keep answers that are still about the same two versions.
    const answered = shown?.checkIns ?? []
    const earlier = item => answered.find(old => old.id === item.id && equivalent(old.left, item.left) &&
      equivalent(old.right, item.right))?.answer
    clear()
    if (!question) return
    shown = { ...question, checkIns: question.checkIns.map(item => ({ ...item })) }
    const names = angleNames(get())
    root.append(node('h3', 'Changed on two devices'),
      node('p', 'Nothing is lost. ' + (question.checkIns.length === 1 ? 'One check-in was' : count(question.checkIns.length, 'check-in') + ' were') +
        ' changed on this device and on another one before they could sync.', 'hint'))
    for (const item of shown.checkIns) {
      const { left, right } = item
      const deleted = !left || !right
      const group = node('fieldset', '', 'stack hm-sync-choice')
      group.append(node('legend', 'Check-in of ' + dateText((left ?? right).date)))
      const both = node('div', '', 'hm-sync-choice-versions')
      both.append(version('On this device', left, right, names), version('On your other device', right, left, names))
      group.append(both)
      const options = deleted ? [['Keep it', left ? 'left' : 'right'], ['Delete it', left ? 'right' : 'left']] :
        [['Keep both', 'both'], ['Keep the one on this device', 'left'], ['Keep the one on your other device', 'right']]
      const preset = earlier(item) ?? options[0][1]
      item.answer = preset
      for (const [text, value] of options) {
        const label = node('label', '', 'hm-journal-sync-choice')
        const input = node('input')
        input.type = 'radio'
        input.name = 'keep-' + item.id
        input.value = value
        input.checked = value === preset
        input.onchange = () => { if (input.checked) item.answer = value }
        label.append(input, node('span', text))
        group.append(label)
      }
      root.append(group)
    }
    save = node('button', 'Save', 'primary')
    save.disabled = busy
    const { revision, versions, parent } = question
    save.onclick = () => {
      if (!shown || save.disabled) return
      save.disabled = true
      return sync.run({ revision, versions, parent, choices: Object.fromEntries(shown.checkIns.map(item => [item.id, item.answer])) })
    }
    root.append(save)
  }
}
