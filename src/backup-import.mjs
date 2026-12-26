import { eventDate, eventNote } from './event-date.mjs'
import { EVENT_NAMES } from './insights-data.mjs'
import { dateText } from './trends.mjs'
import { readingFields } from './portability.mjs'
import { previewBackup } from './backup-import-plan.mjs'
import { showPhoto } from './photo-loader.mjs'
import { element } from './ui.mjs'

function button(text, className) {
  const control = element('button', text, className)
  control.type = 'button'
  return control
}

const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')

function reading(entry) {
  const { topic, label, direction, value, unit, percent, method, points, span, reference } =
    readingFields(entry, entry.photoIds?.length === 2)
  // "Less" next to a name such as "Shine" or "Thinning" would leave open less of what.
  const parts = [topic, direction && label && ![2, null].includes(value) ? label + ' ' + direction : label || (unit === 'cm' ? value + ' cm' : '')]
  if (method) parts.push(percent + '%', method, points ? points.length + ' of 25' : span + ' / ' + reference)
  return parts.join(' · ')
}

function showPhotos(details, session, evidence, urls, signal) {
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
    function show(photo) {
      const caption = evidence.get(photo.id)
      const figure = element('figure')
      figure.style.width = 'min(100%, 12rem)'
      const image = element('img')
      image.alt = caption
      image.width = 112
      image.style.maxWidth = '100%'
      image.loading = 'lazy'
      const url = URL.createObjectURL(photo.blob)
      urls.add(url)
      open.push(url)
      image.onerror = () => {
        if (signal.aborted || !urls.has(url)) return
        image.hidden = true
        figure.append(element('p', 'This photo could not be displayed. Check another copy before adding it.', 'problem'))
      }
      image.src = url
      showPhoto(image, photo, signal)
      figure.append(image, element('p', caption, 'hint'))
      photos.append(figure)
    }
    for (const photo of Object.values(session.photos)) show(photo)
    for (const { photo } of session.history ?? []) show(photo)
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
  const selection = fields => new Set([...fields].filter(([, item]) => item.box.checked).map(([id]) => id))
  const numbers = new Map(sessions.map((session, index) => [session.id, '#' + (index + 1)]))
  function refresh() {
    for (const { report, needs, title } of reports) {
      const { box, setTitle } = reviews.get(report.id)
      const missing = needs.filter(id => !boxes.get(id).box.checked).map(id => numbers.get(id))
      box.disabled = missing.length > 0
      if (box.disabled) box.checked = false
      setTitle(title + (box.disabled ? ' · Select ' + missing.join(', ') + ' first' : ''))
    }
    const size = selection(boxes).size + selection(reviews).size
    confirm.disabled = !size
    confirm.textContent = size ? 'Add ' + count(size, 'selected item') : 'Add selected'
  }

  function item(fields, id, title, disclosure) {
    const row = element('div')
    const label = element('label', '', 'hs-setting-choice')
    label.style.minHeight = '44px'
    const box = element('input')
    box.type = 'checkbox'
    box.autocomplete = 'off'
    box.checked = false
    box.onchange = refresh
    const caption = element('span', '', 'hint')
    label.append(box, caption)
    const details = element('details')
    const summary = element('summary', disclosure)
    function setTitle(text) {
      if (caption.textContent === text) return
      caption.textContent = text
      summary.setAttribute('aria-label', disclosure + ' · ' + text)
    }
    fields.set(id, { box, setTitle })
    setTitle(title)
    details.append(summary)
    row.append(label, details)
    panel.append(row)
    return details
  }

  if (sessions.length) panel.append(element('h3', 'Check-ins'))
  for (const session of sessions) {
    const earlier = session.history?.length ?? 0
    const title = numbers.get(session.id) + ' · ' + session.date + ' · ' + count(Object.keys(session.photos).length, 'photo') +
      (earlier ? ' + ' + count(earlier, 'earlier photo') : '')
    const details = item(boxes, session.id, title, 'Photos and notes')
    details.append(element('p', 'Dry or wet hair · ' + (session.condition === 'unknown' ? 'not noted' : session.condition) + ' · ' +
      count(session.observations?.length ?? 0, 'observation') + ' · ' + count(session.events?.length ?? 0, 'event')))
    if (session.notes) details.append(element('p', session.notes))
    for (const entry of session.observations ?? []) {
      details.append(element('p', [plan.labels[entry.view], reading(entry)].filter(Boolean).join(' · ')))
    }
    for (const event of session.events ?? []) details.append(element('p', [EVENT_NAMES[event.type], dateText(eventDate(event, session)), eventNote(event)].filter(Boolean).join(' · ')))
    showPhotos(details, session, plan.evidence, urls, signal)
  }
  if (reports.length) panel.append(element('h3', 'Saved reviews'))
  for (const { report, title, details: sources } of reports) {
    const details = item(reviews, report.id, title, 'Read review')
    if (sources.length) {
      const list = element('ul', '', 'backup-sources')
      for (const source of sources) list.append(element('li', source))
      details.append(list)
    }
    if (report.text) details.append(element('p', report.text))
    for (const finding of report.findings ?? []) {
      const evidence = finding.photoIds.map(id => plan.evidence.get(id)).join(' → ')
      details.append(element('p', evidence, 'hint'), element('p', [
        reading(finding), finding.comparability, finding.uncertainty + ' uncertainty',
        ...finding.issues, finding.clarifiedCondition && 'Confirmed ' + finding.clarifiedCondition,
      ].filter(Boolean).join(' · ')))
    }
  }

  panel.append(element('p', 'Selected check-ins include notes, readings, events and earlier photos. ' +
    'Photos marked “Only a smaller photo left” stay at the size saved in the backup.', 'hint'))
  const error = element('p', '', 'problem')
  error.setAttribute('role', 'alert')
  confirm.onclick = () => save(selection(boxes), selection(reviews), error, confirm)
  refresh()
  panel.append(error, confirm)
}

function problem(error) {
  switch (error?.code) {
    case 'DIFFERENT_JOURNAL':
      return 'This file may be from another journal or from before a password change. Restore it in an empty browser profile with its original password.'
    case 'INVALID_BACKUP':
      return 'Choose a complete Hair Stills encrypted backup (.enc). Download it again if the file is incomplete.'
    case 'STORAGE':
      return 'Could not check local storage. Reopen the journal and try again.'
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
  const label = element('label', 'Choose an encrypted backup', 'hs-setting-picker')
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
  if (ctx.options?.addBackup) {
    section.scrollIntoView({ block: 'start' })
    choose.focus()
  }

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
          confirm.focus()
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
      if (signal.aborted) return
      reset(problem(error))
      choose.focus()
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
