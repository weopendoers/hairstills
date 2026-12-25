import { METRIC_BY_ID } from './metrics.mjs'
import { previewBackup } from './backup-import-plan.mjs'

function element(tag, text = '', className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function button(text, className) {
  const control = element('button', text, className)
  control.type = 'button'
  return control
}

const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')

function showPhotos(details, session, labels, urls, signal) {
  const photos = element('div', '', 'row')
  details.append(photos)
  let open = []
  details.ontoggle = () => {
    for (const url of open) {
      URL.revokeObjectURL(url)
      urls.delete(url)
    }
    open = []
    photos.replaceChildren()
    if (!details.open || signal.aborted) return
    function show(view, photo, date) {
      const caption = labels[view] + (date ? ' · Earlier · ' + date : '') + (photo.remote?.preview ? ' · Preview' : '')
      const figure = element('figure')
      figure.style.maxWidth = '100%'
      const image = element('img')
      image.alt = caption
      image.width = 112
      image.style.maxWidth = '100%'
      image.loading = 'lazy'
      const url = URL.createObjectURL(photo.blob)
      urls.add(url)
      open.push(url)
      image.src = url
      figure.append(image, element('p', caption, 'hint'))
      photos.append(figure)
    }
    for (const [view, photo] of Object.entries(session.photos)) show(view, photo)
    for (const { view, photo, date } of session.history ?? []) show(view, photo, date)
  }
}

function renderPlan(panel, plan, save, urls, signal) {
  const { sessions, reports, conflicts, unchanged } = plan
  const summary = element('p', unchanged + ' already here · ' + count(conflicts.length, 'conflict') + ' skipped. ' +
    'Your settings and draft stay as they are.' + (plan.hasDraft ? ' The backup draft stays in the file.' : ''))
  panel.append(summary)
  if (conflicts.length) {
    const skipped = element('details')
    skipped.append(element('summary', 'Why some items were skipped'))
    for (const reason of conflicts) skipped.append(element('p', reason))
    panel.append(skipped)
  }
  if (!sessions.length && !reports.length) return

  panel.append(element('p', 'Older backups may contain items you deleted. Choose only what you want to bring back. ' +
    'If journal sync is on, additions will also sync to Google Drive and your other devices.'))
  const boxes = new Map(), reviews = new Map()
  const confirm = button('Add selected', 'primary')
  const selection = fields => new Set([...fields].filter(([, box]) => box.checked).map(([id]) => id))
  function refresh() {
    for (const { report, needs } of reports) {
      const box = reviews.get(report.id)
      box.disabled = needs.some(id => !boxes.get(id).checked)
      if (box.disabled) box.checked = false
    }
    const size = selection(boxes).size + selection(reviews).size
    confirm.disabled = !size
    confirm.textContent = size ? 'Add ' + count(size, 'selected item') : 'Add selected'
  }

  function item(fields, id, title, disclosure) {
    const row = element('div')
    const label = element('label', '', 'row')
    label.style.minHeight = '44px'
    const box = element('input')
    box.type = 'checkbox'
    box.autocomplete = 'off'
    box.checked = false
    box.onchange = refresh
    fields.set(id, box)
    label.append(box, element('span', title, 'hint'))
    const details = element('details')
    const summary = element('summary', disclosure)
    summary.setAttribute('aria-label', disclosure + ' · ' + title)
    details.append(summary)
    row.append(label, details)
    panel.append(row)
    return details
  }

  if (sessions.length) panel.append(element('h3', 'Check-ins'))
  for (const [index, session] of sessions.entries()) {
    const earlier = session.history?.length ?? 0
    const title = '#' + (index + 1) + ' · ' + session.date + ' · ' + count(Object.keys(session.photos).length, 'photo') +
      (earlier ? ' + ' + count(earlier, 'earlier photo') : '')
    const details = item(boxes, session.id, title, 'Photos and notes')
    details.append(element('p', 'Hair condition · ' + session.condition + ' · ' +
      count(session.observations?.length ?? 0, 'observation') + ' · ' + count(session.events?.length ?? 0, 'event')))
    if (session.notes) details.append(element('p', session.notes))
    for (const { metric, value, view } of session.observations ?? []) {
      const topic = METRIC_BY_ID[metric]
      const description = topic.kind === 'length' ? value + ' cm' : topic.labels[value]
      details.append(element('p', [plan.labels[view], topic.name, description].filter(Boolean).join(' · ')))
    }
    for (const event of session.events ?? []) details.append(element('p', event.type + ' · ' + event.note))
    showPhotos(details, session, plan.labels, urls, signal)
  }
  if (reports.length) panel.append(element('h3', 'Saved reviews'))
  const numbers = new Map(sessions.map((session, index) => [session.id, '#' + (index + 1)]))
  for (const { report, title, needs } of reports) {
    const required = needs.length ? ' · Select ' + needs.map(id => numbers.get(id)).join(', ') + ' first' : ''
    const details = item(reviews, report.id, title + required, 'Read review')
    details.append(element('p', report.text))
  }

  panel.append(element('p', 'Selected check-ins include notes, observations, events and earlier photos. ' +
    'Photos marked Preview stay at the smaller size saved in the backup.', 'hint'))
  const error = element('p', '', 'problem')
  error.setAttribute('role', 'alert')
  confirm.onclick = () => save(selection(boxes), selection(reviews), error, confirm)
  refresh()
  panel.append(error, confirm)
}

function problem(error) {
  switch (error?.code) {
    case 'DIFFERENT_JOURNAL':
      return 'This backup belongs to another journal. Restore it in a separate browser profile with its original password.'
    case 'AUTH':
      return 'This journal’s password could not verify the backup. Check the file or try another copy.'
    case 'CONFLICT':
    case 'VIEW_STALE':
    case 'CLOSED':
      return 'The journal changed or locked. Reopen it and choose the backup again.'
    default:
      return 'Could not verify the complete backup. Choose a saved Hair Stills backup or try another copy.'
  }
}

export function mountBackupImport(root, ctx) {
  if (ctx.demo || !ctx.vault?.readBackup || ctx.signal.aborted) return () => {}
  const section = element('section', '', 'panel stack')
  const choose = element('input')
  choose.type = 'file'
  const label = element('label', 'Choose an encrypted backup', 'stack')
  label.append(choose)
  const status = element('p')
  status.setAttribute('role', 'status')
  status.hidden = true
  const panel = element('fieldset', '', 'stack')
  Object.assign(panel.style, { border: '0', margin: '0', padding: '0', minWidth: '0' })
  panel.setAttribute('aria-label', 'Backup contents')
  panel.hidden = true
  const cancel = button('Cancel', 'quiet')
  cancel.hidden = true
  section.append(element('h2', 'Add from a backup'),
    element('p', 'Use a backup of this journal made with your current password. Check it on this device before adding anything.'),
    label, status, cancel, panel)
  root.append(section)

  const urls = new Set()
  let operation
  function reset(message = '', clearFile = true) {
    operation?.abort()
    operation = undefined
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
    panel.replaceChildren()
    panel.hidden = cancel.hidden = true
    panel.disabled = cancel.disabled = choose.disabled = false
    if (clearFile) choose.value = ''
    cancel.textContent = 'Cancel'
    status.textContent = message
    status.hidden = !message
  }
  cancel.onclick = () => {
    if (cancel.disabled) return
    reset()
    choose.focus()
  }
  choose.onchange = async () => {
    const file = choose.files?.[0]
    if (choose.disabled || ctx.signal.aborted) return
    if (!file) return reset()
    reset('Checking the backup and all photos…', false)
    operation = new AbortController()
    const { signal } = operation
    choose.disabled = true
    cancel.hidden = false
    try {
      const plan = await previewBackup(ctx, file, signal)
      if (signal.aborted) return
      status.textContent = 'Backup verified. ' + (plan.sessions.length || plan.reports.length ?
        count(plan.sessions.length, 'check-in') + ' and ' + count(plan.reports.length, 'review') + ' available.' :
        'Nothing to add.')
      panel.hidden = false
      renderPlan(panel, plan, save, urls, signal)
      choose.disabled = false
      cancel.textContent = plan.sessions.length || plan.reports.length ? 'Cancel' : 'Close preview'

      async function save(sessions, reports, errorText, confirm) {
        if (signal.aborted || panel.disabled || confirm.disabled) return
        panel.disabled = cancel.disabled = choose.disabled = true
        errorText.textContent = ''
        confirm.textContent = 'Saving…'
        try {
          await plan.add(sessions, reports)
        } catch (error) {
          if (signal.aborted) return
          if (['CONFLICT', 'VIEW_STALE', 'CLOSED'].includes(error?.code)) {
            reset(problem(error))
            choose.focus()
            return
          }
          panel.disabled = cancel.disabled = choose.disabled = false
          confirm.textContent = 'Retry adding ' + count(sessions.size + reports.size, 'selected item')
          errorText.textContent = 'Could not confirm the save. Check browser storage or choose fewer items and retry.'
          return
        }
        if (signal.aborted) return
        const message = 'Saved ' + count(sessions.size, 'check-in') + ' and ' + count(reports.size, 'review') + ' in this browser.'
        reset(message)
        ctx.notify(message)
        if (!ctx.go) choose.focus()
        ctx.go?.('settings', { section: 'backups' })
      }
    } catch (error) {
      if (!signal.aborted) reset(problem(error))
    }
  }

  function cleanup() {
    ctx.signal.removeEventListener('abort', cleanup)
    choose.onchange = cancel.onclick = null
    reset()
    section.remove()
  }
  ctx.signal.addEventListener('abort', cleanup, { once: true })
  return cleanup
}
