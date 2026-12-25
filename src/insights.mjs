import { METRICS, METRIC_BY_ID, validObservationValue, measuredPercent, validMeasure, GRID_FEATURE, DISTANCE_FEATURE } from './metrics.mjs'
import { evidenceJournal } from './compare.mjs'
import { openSelection, selectionSource } from './compare-selection.mjs'
import { today, removeHistoryPhoto } from './shared.mjs'
import { directionFor, metricApplies } from './ai-observations.mjs'
import {
  EVENT_NAMES, contextBetween, insightsData, startOfRange,
  latestLengthInterval, manualDifference, monthlyReview, reading,
} from './insights-data.mjs'

import { HISTORY_INPUTS, chartIds, windowData } from './trends.mjs'
import { node, button, selectField, control, trendCard, customizeCharts, dateToolbar } from './trends-ui.mjs'

const groups = [...new Set(METRICS.map(({ group }) => group))]
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const countLabel = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const dateLabel = date => dateFormat.format(new Date(date + 'T00:00:00Z'))
const createdLabel = created => {
  const date = new Date(created)
  return Number.isFinite(date.valueOf()) ? dateFormat.format(date) : 'Date unavailable'
}
const conditions = { dry: 'Dry hair', damp: 'Damp hair', wet: 'Wet hair', unknown: 'Condition unrecorded' }
const comparabilityLabels = { matched: 'Matched photos', limited: 'Limited comparison', unusable: 'Cannot compare', single: 'Single photo' }
const issues = {
  lighting: 'Different lighting or glare', framing: 'Different framing, scale or tilt',
  styling: 'Different styling or hair position', focus: 'Blurry or low-detail image',
  hidden: 'Area hidden or outside frame', condition: 'Different hair conditions', unclear: 'Unclear appearance',
}
const hasValue = item => item.value !== null
const clarificationLabel = entry => 'Hair condition clarified for this review · ' + conditions[entry.clarifiedCondition]
const sameEvent = (a, b) => a?.type === b?.type && a?.note === b?.note

function details(title, ...children) {
  const el = node('details', undefined, 'panel hm-insights-disclosure')
  el.append(node('summary', title), ...children)
  return el
}

function heading(text, level = 'h2') {
  const el = node(level, text)
  el.tabIndex = -1
  return el
}

function list(items) {
  const el = node('ul', undefined, 'hm-insights-list')
  for (const item of items) {
    const li = node('li')
    li.append(item)
    el.append(li)
  }
  return el
}

function readingSource(entry) {
  return [entry.source, entry.report?.model].filter(Boolean).join(' · ')
}

function sourceName(metric) {
  if (metric.kind === 'length') return 'Measurement'
  return metric.source === 'self' ? 'Self-report' : 'Manual photo observation'
}

function matchingTopics(metric) {
  return HISTORY_INPUTS[metric.id] ?? []
}

export function mountInsights(root, ctx) {
  root.className = 'stack hm-insights'
  const body = node('div', undefined, 'stack hm-insights-body')
  const dialog = node('dialog', undefined, 'hm-insights-dialog')
  dialog.setAttribute('aria-labelledby', 'insights-dialog-title')
  root.append(body, dialog)
  const dialogUrls = new Set()
  let dialogTrigger
  let dialogGeneration = 0
  let data, range, journal, viewNames, sessionNames, rendered
  const choices = new Map()
  let start, end, max, ids
  const initial = ctx.options?.metric
  if (METRIC_BY_ID[initial]) choices.set(initial, { view: ctx.options.view })
  let months = initial ? 0 : 12
  let reviewMonth
  let group = groups[0]
  let metricId, detailGroup
  let view
  let visible = 6
  let saving = false

  function reload() {
    journal = ctx.get()
    data = insightsData(journal)
    max = ctx.demo && data.sessions.length ? data.sessions.at(-1).date : today()
    end ??= max
    start ??= months ? startOfRange(end, months) : data.sessions[0]?.date ?? end
    range = windowData(data, start, end)
    ids = chartIds(journal, data)
    rendered = selectionSource(journal)
    viewNames = rendered.viewNames
    sessionNames = rendered.sessionNames
  }

  const viewName = id => id ? viewNames[id] ?? id : 'Overall'
  const sessionName = session => sessionNames.get(session.id) ?? dateLabel(session.date)
  const frameName = frame => frame.archived ? dateLabel(frame.date) + ' · Earlier version' :
    sessionNames.get(frame.sessionId) ?? dateLabel(frame.date)
  const pointCaption = entry => entry.frames.length === 2 ? entry.frames.map(frameName).join(' → ') : sessionName(entry.session)
  const evidenceFor = report => report.photoIds.map(id => data.photos.get(id)).filter(Boolean)

  function focusKey(key) {
    const target = [...root.querySelectorAll('[data-insights-focus]')].find(el => el.dataset.insightsFocus === key)
    const focus = target ?? body.querySelector('h1')
    focus.focus({ preventScroll: true })
    return focus
  }

  function resetDialog() {
    for (const url of dialogUrls) URL.revokeObjectURL(url)
    dialogUrls.clear()
    dialog.replaceChildren()
    dialog.classList.remove('hm-insights-dialog-wide')
  }

  dialog.addEventListener('close', () => {
    if (dialog.open) return
    resetDialog()
    dialogTrigger?.focus({ preventScroll: true })
  })

  function popup(title, content, wide = false) {
    if (!dialog.open) dialogTrigger = document.activeElement
    const generation = ++dialogGeneration
    resetDialog()
    dialog.classList.toggle('hm-insights-dialog-wide', wide)
    const titleEl = heading(title)
    titleEl.id = 'insights-dialog-title'
    const close = button('Close', () => dialog.close(), 'quiet')
    dialog.append(node('div', undefined, 'hm-insights-dialog-head'))
    dialog.firstChild.append(titleEl, close)
    dialog.append(content)
    if (!dialog.open) dialog.showModal()
    titleEl.focus({ preventScroll: true })
    return generation
  }

  async function save(mutator, message, key, onError, generation = dialogGeneration) {
    if (saving) return
    saving = true
    try {
      await ctx.update(mutator)
      if (ctx.signal.aborted) return
      if (dialog.open && dialogGeneration === generation) dialog.close()
      ctx.notify(message)
      render(key)
    } catch (failure) {
      if (!ctx.signal.aborted) {
        const error = failure.code === 'VIEW_STALE' || failure.code === 'OPEN_CAPTURE'
          ? failure.message : 'Could not save this change. Reopen the entry and try again.'
        if (onError) onError(error)
        else ctx.notify(error)
      }
    } finally {
      saving = false
    }
  }

  function sourceSelection(frames, report) {
    const photoIds = frames.map(frame => frame.photo.id)
    const selection = {
      sessionIds: [...new Set(frames.map(frame => frame.sessionId))],
      views: [...new Set(frames.map(frame => frame.view))],
      photoIds,
    }
    // Keep only the finding's IDs. Its P numbers refer to the whole saved report.
    if (report) selection.photoNumbers = Object.fromEntries(photoIds.map(id => [id, report.photoIds.indexOf(id) + 1]))
    return selection
  }

  function photoFigure(frame, report) {
    const figure = node('figure', undefined, 'hm-insights-photo')
    const caption = node('figcaption')
    const number = report ? report.photoIds.indexOf(frame.photo.id) + 1 : 0
    const prefix = number ? 'P' + number + ' · ' : ''
    caption.append(node('strong', prefix + viewName(frame.view) + ' · ' + frameName(frame)),
      node('small', conditions[frame.condition] + (frame.photo.remote?.preview ? ' · Local preview' : '')))
    const img = node('img')
    img.alt = prefix + viewName(frame.view) + ' on ' + frameName(frame)
    img.loading = 'lazy'
    img.decoding = 'async'
    const url = URL.createObjectURL(frame.photo.blob)
    dialogUrls.add(url)
    img.src = url
    figure.append(img, caption)
    return figure
  }

  function evidenceButton(label, frames, report) {
    const selection = sourceSelection(frames, report)
    const original = evidenceJournal(journal, selection)
    const source = selectionSource(original, journal)
    const saved = report && JSON.stringify(report)
    // Both evidence lookups omit missing photos. Never accept the surviving subset.
    const complete = (!report || report.photoIds.every(id => data.photos.has(id))) &&
      frames.every(frame => original.sessions.some(row =>
        row.sourceSessionId === frame.sessionId && row.photos[frame.view] === frame.photo))

    return button(label, () => {
      if (ctx.signal.aborted) return
      const current = ctx.get()
      const reviewMatches = !report || current.reports.some(item => item.id === report.id && JSON.stringify(item) === saved)
      if (!complete || !reviewMatches ||
          !source.matches(evidenceJournal(current, selection), original.sessions, selection.views, current)) {
        dialog.close()
        ctx.notify('The review or source photos changed. Refresh Trends and check your selection.')
        return
      }
      ctx.go('compare', selection)
    })
  }

  function evidenceActions(frames, report) {
    const actions = node('div', undefined, 'row')
    if (frames.length) {
      actions.append(evidenceButton(frames.length > 1 ? 'Open in Compare' : 'Open source photo', frames, report))
    }
    return actions
  }

  function showEvidence(frames, title) {
    const content = node('div', undefined, 'stack')
    if (frames.length) content.append(node('div', undefined, 'hm-insights-photos'), evidenceActions(frames))
    else content.append(node('p', 'No source photo is available.'))
    popup(title, content, true)
    if (frames.length) content.firstChild.append(...frames.map(frame => photoFigure(frame)))
  }

  function showEntry(entry) {
    const metric = METRIC_BY_ID[entry.metric]
    if (entry.before) {
      const content = node('div', undefined, 'stack')
      for (const item of [entry.before, entry.after]) {
        const value = entry.unit === 'pp' ? measuredPercent(item.metric, item.measure) + '%' :
          (item.value + 1) + '/5 · ' + reading(item)
        content.append(button(sessionName(item.session) + ' · ' + value, () => showEntry(item)))
      }
      content.append(node('div', undefined, 'hm-insights-photos'), evidenceActions(entry.frames))
      popup(metric.name, content, true)
      content.querySelector('.hm-insights-photos').append(...entry.frames.map(frame => photoFigure(frame)))
      return
    }
    const paired = entry.frames.length === 2
    const content = node('div', undefined, 'stack')
    content.append(node('p', pointCaption(entry) + ' · ' + viewName(entry.view)),
      node('strong', reading(entry, paired)), node('p', entry.source +
        (paired && metric.source === 'photo' && hasValue(entry) ? ' · ' + directionFor(metric.id) : ''), 'hint'))
    if (entry.measure) {
      const { points, span, reference } = entry.measure
      content.append(node('p', measuredPercent(metric.id, entry.measure) + '% · ' + (points
        ? points.length + ' of 25 points on ' + GRID_FEATURE[metric.id]
        : span + ' / ' + reference + ' · ' + DISTANCE_FEATURE[metric.id].join(' / '))))
    }
    if (entry.report) {
      const quality = [comparabilityLabels[entry.comparability], entry.uncertainty + ' uncertainty',
        ...entry.issues.map(issue => issues[issue] ?? issue)]
      content.append(node('p', quality.filter(Boolean).join(' · '), 'hint'))
      if (entry.clarifiedCondition) content.append(node('p', clarificationLabel(entry), 'hint'))
      if (entry.report.model) content.append(node('p', entry.report.model, 'hint'))
    }
    if (entry.frames.length) content.append(node('div', undefined, 'hm-insights-photos'))
    const actions = evidenceActions(entry.frames, entry.report)
    if (!entry.frames.length && !entry.report) {
      actions.append(button('View check-in photos', () =>
        openSelection(ctx, rendered, 'compare', [entry.session], Object.keys(entry.session.photos))))
    }
    if (entry.report) actions.append(button('Read saved review', () => showReport(entry.report)))
    else actions.append(button('Edit entry', () => editObservation(metric, entry.view, { fixedSession: entry.session })))
    content.append(actions)
    popup(metric.name, content, entry.frames.length > 0)
    content.querySelector('.hm-insights-photos')?.append(...entry.frames.map(frame => photoFigure(frame, entry.report)))
  }

  function confirm(title, explanation, label, action) {
    const content = node('div', undefined, 'stack')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    const remove = button(label, async () => {
      remove.disabled = true
      await action(text => { error.textContent = text })
      remove.disabled = false
    }, 'danger')
    content.append(node('p', explanation), error, node('div', undefined, 'row'))
    content.lastChild.append(remove, button('Cancel', () => dialog.close()))
    popup(title, content)
  }

  function showReport(report) {
    const content = node('div', undefined, 'stack')
    const frames = evidenceFor(report)
    content.append(node('p', createdLabel(report.created) + (report.model ? ' · ' + report.model : ''), 'hint'))
    if (frames.some(frame => frame.archived)) {
      content.append(node('p', 'This review uses earlier photo versions. Their original dates and conditions are shown with the source photos.'))
    }
    content.append(node('p', report.text, 'hm-text'))
    const actions = node('div', undefined, 'row')
    if (frames.length) {
      actions.append(evidenceButton(frames.length > 1 ? 'Compare source photos' : 'View source photo', frames, report))
    }
    actions.append(button('Delete review', () => confirm('Delete this review?',
      'This permanently deletes the review from this journal. Its source photos stay in the journal.',
      'Delete review', onError => save(next => {
        next.reports = next.reports.filter(item => item.id !== report.id)
      }, 'Review deleted.', 'saved-reviews', onError)), 'danger'))
    content.append(actions)
    popup('Saved review', content)
  }

  function showHistory(frame) {
    const content = node('div', undefined, 'stack')
    const current = data.sessions.find(session => session.id === frame.sessionId)
    content.append(node('p', 'Earlier versions stay linked to the reviews that used them.'), node('div', undefined, 'hm-insights-photos'))
    const actions = node('div', undefined, 'row')
    if (!journal.draft) actions.append(button('Capture a new check-in', () => ctx.go('capture', { view: frame.view })))
    actions.append(button('Remove earlier photo', () => {
      const count = data.reports.filter(report => report.photoIds.includes(frame.photo.id)).length
      const impact = count ? ' It also deletes ' + count + (count === 1 ? ' saved review' : ' saved reviews') + ' that used it.' : ''
      confirm('Remove earlier photo?', 'This permanently removes this photo from the journal.' + impact,
        'Remove photo', onError => save(next => {
          if (!removeHistoryPhoto(next, frame.sessionId, frame.photo.id)) throw Error('Earlier photo changed.')
        }, 'Earlier photo removed.', 'photo-history', onError))
    }, 'danger'))
    content.append(actions)
    popup(viewName(frame.view) + ' · Earlier photo', content, true)
    const photos = content.querySelector('.hm-insights-photos')
    photos.append(photoFigure(frame))
    if (current?.photos[frame.view]) photos.append(photoFigure(data.photos.get(current.photos[frame.view].id)))
  }

  function openCaptureConflict() {
    return Object.assign(Error('This entry has changes in Capture. Resume the check-in to finish editing.'), { code: 'OPEN_CAPTURE' })
  }

  function canRecord(metric, angle, session) {
    if (metric.source === 'photo') return metric.views.includes(angle) && !!session.photos[angle]
    return (metric.kind === 'length' || metric.source === 'self') && (angle === '' || metric.views.includes(angle))
  }

  function editObservation(metric, chosenView, { fixedSession, condition, requireMeasure } = {}) {
    const eligible = fixedSession ? [fixedSession] : range.sessions.toReversed().filter(session =>
      canRecord(metric, chosenView, session))
    if (!eligible.length) return
    const content = node('form', undefined, 'stack')
    const preferred = eligible.find(session => session.condition === condition) ?? eligible[0]
    const options = eligible.map(session => [session.id, sessionName(session) +
      (metric.source === 'photo' ? ' · ' + conditions[session.condition] : '')])
    const date = selectField('Check-in', options, preferred.id)
    const inputLabel = node('label', undefined, 'hm-insights-field')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    const submit = node('button', 'Save entry', 'primary')
    submit.type = 'submit'
    const returnKey = metricId === metric.id ? 'add-reading' : 'chart-' + metric.id
    const remove = button('Remove entry', () => {
      const message = node('p', 'Remove this reading from ' + sessionName(session) + '?' +
        (original.measure ? ' This also removes its measurement.' : ''))
      const cancel = button('Cancel', () => {
        date.select.disabled = !!fixedSession
        input.disabled = measurement.inert = false
        actions.replaceChildren(submit, remove)
        remove.focus()
      })
      const confirmRemoval = button('Remove entry', async () => {
        confirmRemoval.disabled = cancel.disabled = true
        await save(changeObservation(null), 'Entry removed.', returnKey, text => { error.textContent = text })
        confirmRemoval.disabled = cancel.disabled = false
      }, 'danger')
      date.select.disabled = input.disabled = measurement.inert = true
      actions.replaceChildren(message, confirmRemoval, cancel)
      cancel.focus()
    }, 'danger')
    let session, original, input, photoURL, readMeasure
    const measurement = node('div', undefined, 'tr-measure')
    measurement.hidden = metric.source !== 'photo'
    date.select.disabled = !!fixedSession
    const actions = node('div', undefined, 'row')
    actions.append(submit, remove)
    content.append(node('p', sourceName(metric) + ' · ' + viewName(chosenView), 'hint'),
      control(date), inputLabel, measurement, error, actions)

    // Keep the source in view while classifying or measuring it. The photo
    // belongs only to the selected check-in and angle, including on a retake.
    function showMeasure() {
      measurement.replaceChildren()
      if (photoURL) {
        URL.revokeObjectURL(photoURL)
        dialogUrls.delete(photoURL)
        photoURL = undefined
      }
      readMeasure = () => undefined
      if (metric.source !== 'photo') return
      const id = metric.id
      const grid = GRID_FEATURE[id]
      const distances = DISTANCE_FEATURE[id]
      const picture = node('div', undefined, 'tr-measure-photo')
      const img = node('img')
      img.alt = viewName(chosenView) + ' · ' + sessionName(session)
      photoURL = URL.createObjectURL(session.photos[chosenView].blob)
      dialogUrls.add(photoURL)
      img.src = photoURL
      picture.append(img)
      measurement.append(picture)
      if (!grid && !distances) return

      const label = node('label')
      const enable = node('input')
      enable.type = 'checkbox'
      enable.checked = !!original?.measure
      const method = grid ? 'Measure with a 25-point grid' : 'Add a landmark ratio'
      label.append(enable, node('span', method + (requireMeasure ? ' (required)' : '')))
      const details = node('div', undefined, 'stack')
      const results = node('strong')
      results.setAttribute('role', 'status')
      const help = node('p', grid
        ? 'Center crop at 2×. Tap every dot on ' + grid + '. Each dot represents 4% of this sample. Leave all unmarked only if none qualify. Skip if the center is unclear.'
        : 'Measure both distances on this photo with the same ruler or pixel scale. Use the same landmarks each time. Skip if either landmark is hidden.', 'hint')
      details.append(help)
      if (!ctx.demo) details.append(node('p', 'Update all devices to Hair Stills 0.2 or later before saving a grid or ratio.', 'hint'))
      let overlay, current
      function recalculate() {
        const value = measuredPercent(id, current())
        results.textContent = value === null ? 'Enter both distances.' :
          value + '% · ' + (grid ? current().points.length + ' of 25 points' : 'Relative to reference')
      }
      if (grid) {
        const selected = new Set(original?.measure?.points)
        overlay = node('div', undefined, 'tr-grid')
        for (let i = 0; i < 25; i++) {
          const toggle = button('', () => {
            if (selected.has(i)) selected.delete(i)
            else selected.add(i)
            toggle.setAttribute('aria-pressed', String(selected.has(i)))
            recalculate()
          })
          toggle.setAttribute('aria-label', grid + ' · row ' + (Math.floor(i / 5) + 1) + ', column ' + (i % 5 + 1))
          toggle.setAttribute('aria-pressed', String(selected.has(i)))
          overlay.append(toggle)
        }
        current = () => ({ points: [...selected].sort((a, b) => a - b) })
        picture.append(overlay)
      } else {
        const [span, reference] = distances.map((title, index) => {
          const field = node('label', undefined, 'hm-insights-field')
          const input = node('input')
          Object.assign(input, { type: 'number', min: index ? '0.01' : '0', max: '100000', step: 'any', inputMode: 'decimal',
            value: original?.measure?.[index ? 'reference' : 'span'] ?? '' })
          field.append(node('span', title), input)
          input.addEventListener('input', recalculate)
          details.append(field)
          return input
        })
        current = () => ({ span: span.value === '' ? NaN : Number(span.value), reference: Number(reference.value) })
      }
      details.append(results)
      function refresh() {
        details.hidden = !enable.checked
        for (const input of details.querySelectorAll('input')) input.disabled = !enable.checked
        if (overlay) {
          overlay.hidden = !enable.checked
          picture.classList.toggle('tr-zoom', enable.checked)
        }
        recalculate()
      }
      enable.addEventListener('change', refresh)
      readMeasure = () => enable.checked ? current() : undefined
      measurement.append(label, details)
      refresh()
    }

    function fillValue() {
      session = eligible.find(item => item.id === date.select.value)
      original = session.observations?.find(item => item.metric === metric.id && item.view === chosenView)
      if (metric.kind === 'length') {
        input = node('input')
        Object.assign(input, { type: 'number', min: '0', step: 'any', inputMode: 'decimal', value: original?.value ?? '' })
      } else {
        input = selectField('Observation', metric.labels.map((label, i) => [String(i),
          metric.kind === 'ordinal' ? (i + 1) + '/5 · ' + label : label]),
          original ? String(original.value) : '', 'Choose a description').select
      }
      input.required = true
      inputLabel.replaceChildren(node('span', metric.kind === 'length' ? 'Length in centimeters' : metric.name), input)
      showMeasure()
      remove.hidden = !original
      error.textContent = ''
    }

    function changeObservation(value, measure) {
      return next => {
        const target = next.sessions.find(item => item.id === session.id)
        if (!target || target.date !== session.date || target.condition !== session.condition ||
            target.photos[chosenView]?.id !== session.photos[chosenView]?.id) throw Error('Check-in changed.')
        const draft = next.draft?.id === target.id ? next.draft : null
        const matches = item => item.metric === metric.id && item.view === chosenView
        const same = item => item?.value === original?.value &&
          JSON.stringify(item?.measure) === JSON.stringify(original?.measure)
        if (!same(target.observations?.find(matches))) throw Error('Entry changed.')
        if (draft && (draft.date !== target.date || !same(draft.observations?.find(matches)) ||
            metric.source === 'photo' && (draft.condition !== target.condition ||
              draft.photos[chosenView]?.id !== target.photos[chosenView]?.id))) {
          throw openCaptureConflict()
        }
        for (const checkIn of draft ? [target, draft] : [target]) {
          checkIn.observations = (checkIn.observations ?? []).filter(item => !matches(item))
          if (value !== null) checkIn.observations.push({
            metric: metric.id, view: chosenView, value, ...(measure ? { measure } : {}),
          })
        }
      }
    }

    date.select.addEventListener('change', fillValue)
    content.addEventListener('submit', async event => {
      event.preventDefault()
      if (input.disabled) return
      const value = input.value === '' ? NaN : Number(input.value)
      if (!validObservationValue(metric, value)) {
        error.textContent = 'Enter a valid observation.'
        return
      }
      const measure = readMeasure()
      if (requireMeasure && !measure) {
        error.textContent = GRID_FEATURE[metric.id] ? 'Turn on the grid to add this sample.' : 'Turn on the landmark ratio and enter both distances.'
        return
      }
      if (measure && !validMeasure(metric.id, measure)) {
        error.textContent = 'Check both distances. The reference must be positive and the part cannot be wider than the head.'
        return
      }
      for (const field of [date.select, input, submit, remove]) field.disabled = true
      measurement.inert = true
      await save(changeObservation(value, measure), 'Entry saved.', returnKey, text => { error.textContent = text })
      measurement.inert = false
      date.select.disabled = !!fixedSession
      input.disabled = submit.disabled = remove.disabled = false
    })
    popup(metric.name, content)
    fillValue()
  }

  function editEvent(existing, preferredType = '', monthSessions) {
    const eligible = monthSessions ?? range.sessions
    const focus = monthSessions ? 'month' : 'context-events'
    if (!eligible.length) return
    const content = node('form', undefined, 'stack')
    const date = selectField('Check-in', [...eligible].reverse().map(session => [session.id, sessionName(session)]),
      existing?.session.id ?? eligible.at(-1).id)
    date.select.disabled = !!existing
    const type = selectField('Event', Object.entries(EVENT_NAMES), existing?.type ?? preferredType, 'Choose an event')
    type.select.required = true
    const note = node('textarea')
    Object.assign(note, { maxLength: 200, rows: 3, value: existing?.note ?? '' })
    const noteField = node('label', undefined, 'hm-insights-field')
    noteField.append(node('span', 'Note (optional)'), note)
    const submit = node('button', 'Save event', 'primary')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    const actions = node('div', undefined, 'row')
    actions.append(submit)
    if (existing) actions.append(button('Remove event', () => confirm('Remove this event?',
      'This removes the event and its note from the check-in.', 'Remove event',
      onError => save(changeEvent(null), 'Event removed.', focus, onError)), 'danger'))
    content.append(control(date), control(type), noteField, error, actions)

    function changeEvent(event) {
      const snapshot = data.sessions.find(item => item.id === date.select.value)
      return next => {
        const session = next.sessions.find(({ id }) => id === snapshot.id)
        if (!session || session.date !== snapshot.date) throw Error('Check-in changed.')
        const draft = next.draft?.id === session.id ? next.draft : null
        if (existing && !sameEvent(session.events?.[existing.index], existing)) throw Error('Event changed.')
        if (draft && (draft.date !== session.date || existing && !sameEvent(draft.events?.[existing.index], existing))) throw openCaptureConflict()
        for (const checkIn of draft ? [session, draft] : [session]) {
          checkIn.events ??= []
          if (!existing) checkIn.events.push(event)
          else if (event) checkIn.events.splice(existing.index, 1, event)
          else checkIn.events.splice(existing.index, 1)
        }
      }
    }

    content.addEventListener('submit', async event => {
      event.preventDefault()
      if (!Object.hasOwn(EVENT_NAMES, type.select.value)) return
      submit.disabled = type.select.disabled = date.select.disabled = note.disabled = true
      const value = { type: type.select.value, note: note.value.trim() }
      await save(changeEvent(value), 'Event saved.', focus, text => { error.textContent = text })
      submit.disabled = type.select.disabled = note.disabled = false
      date.select.disabled = !!existing
    })
    popup(existing ? 'Edit event' : 'Add event', content)
  }

  function pairReview(metric, fixedView) {
    const routine = metric.id === '33'
    const section = node('section', undefined, 'hm-insights-pair-review')
    section.append(heading(routine ? 'Before and after a routine' : 'Review matching dates', 'h3'))
    const routines = range.events.filter(event => event.type === 'routine')
    if (routine && !routines.length) {
      section.append(node('p', 'Add a routine event to mark a point between two matching check-ins.'))
      if (range.sessions.length) section.append(button('Add routine event', () => editEvent(null, 'routine')))
      return section
    }

    const eventField = routine ? selectField('Routine event', routines.map((event, i) =>
      [String(i), sessionName(event.session) + (event.note ? ' · ' + event.note : '')]), '', 'Choose an event') : null
    const metrics = routine ? METRICS.filter(item => item.source === 'photo')
      : matchingTopics(metric).map(id => METRIC_BY_ID[id]).filter(item => metricApplies(item, fixedView))
    if (!metrics.length) {
      section.append(node('p', 'Choose an angle with matching coverage, hairline or gray-hair evidence.'))
      return section
    }
    const selected = detailGroup?.view === fixedView ? detailGroup : undefined
    const latestPair = selected?.points.findLast(point => point.value !== null)?.entry
    const eventIndex = routines.findIndex(event => event.session.id === selected?.event?.session.id &&
      event.index === selected?.event?.index)
    if (eventField && eventIndex >= 0) eventField.select.value = String(eventIndex)
    const topicId = metrics.find(item => item.id === latestPair?.metric)?.id ??
      metrics.find(item => fixedView && metricApplies(item, fixedView))?.id ?? metrics[0].id
    const topic = selectField('Evidence topic', metrics.map(item => [item.id, item.name]), topicId)
    const angle = routine ? selectField('Matching angle', []) : null
    const before = selectField('Earlier check-in', [], '', 'Choose an earlier date')
    const after = selectField('Later check-in', [], '', 'Choose a later date')
    const controls = node('div', undefined, 'hm-insights-fields')
    const result = node('div', undefined, 'stack hm-insights-pair-result')
    result.setAttribute('aria-live', 'polite')
    if (eventField) controls.append(control(eventField))
    controls.append(control(topic))
    if (angle) controls.append(control(angle))
    controls.append(control(before), control(after))
    section.append(node('p', routine
      ? 'Choose photos from opposite sides of the event date. The comparison can show a visible difference around that date.'
      : 'Choose the same angle on two dates to inspect the photos and any saved observations.', 'hint'), controls, result)

    function currentEvent() {
      return eventField?.select.value ? routines[Number(eventField.select.value)] : null
    }

    let initialSelection = true
    function resetDates() {
      const selected = angle?.select.value ?? fixedView
      const event = currentEvent()
      const candidates = range.sessions.filter(session => session.photos[selected] && (!routine || event))
      for (const [field, isEarlier] of [[before, true], [after, false]]) {
        const dates = candidates.filter(session => !event ||
          (isEarlier ? session.date < event.session.date : session.date > event.session.date))
        const previous = initialSelection && latestPair?.metric === topicId
          ? latestPair.frames[isEarlier ? 0 : 1]?.sessionId : field.select.value
        const available = dates.map(session => [session.id, sessionName(session)])
        const chosen = available.some(([id]) => id === previous) ? previous : ''
        const next = selectField(field.name, available, chosen, dates.length ? 'Choose a date' : 'No matching photos')
        field.select.replaceChildren(...next.select.options)
        field.select.value = chosen
        field.select.disabled = !dates.length
      }
      initialSelection = false
      renderResult()
    }

    function renderResult() {
      result.replaceChildren()
      const first = data.sessions.find(({ id }) => id === before.select.value)
      const second = data.sessions.find(({ id }) => id === after.select.value)
      const selectedView = angle?.select.value ?? fixedView
      const topicId = topic.select.value
      if (!first || !second) {
        if (routine && !currentEvent()) result.append(node('p', 'Select the routine event to find the available dates.', 'hint'))
        else if (before.select.disabled || after.select.disabled) {
          result.append(node('p', 'There is a gap in the matching photos in this date range.', 'hint'))
          result.append(button(journal.draft ? 'Resume check-in' : 'Capture this angle',
            () => ctx.go('capture', journal.draft ? {} : { view: selectedView })))
        }
        return
      }
      if (first.date >= second.date) {
        result.append(node('p', 'Choose different dates in chronological order.', 'problem'))
        return
      }
      const ids = [first.photos[selectedView].id, second.photos[selectedView].id]
      const frames = ids.map(id => data.photos.get(id))
      const comparable = first.condition === second.condition && first.condition !== 'unknown'
      const manual = manualDifference(topicId, selectedView, first, second, range.entries)
      const matchesPair = item => item.photoIds.every((id, index) => id === ids[index])
      const estimates = range.changes.filter(item =>
        (item.metric === topicId || routine && item.metric === '33') && matchesPair(item))
      const context = contextBetween(data.events, first.date, second.date, ['cut', 'color', 'routine', 'other'])
      if (!comparable) result.append(node('p',
        'Recorded hair conditions differ or are missing. Check the photos before interpreting a difference.', 'hint'))
      if (manual) {
        const { first, second } = manual
        const ordered = METRIC_BY_ID[topicId].kind === 'ordinal'
        const percent = [first, second].map(item => measuredPercent(item.metric, item.measure))
        const difference = ordered ? ' · ' + (second.value - first.value) + ' levels' : ''
        result.append(node('p', 'Manual observations · ' + reading(first) + ' → ' + reading(second) + difference))
        if (!percent.includes(null)) result.append(node('p', percent.join('% → ') + '%'))
      }
      for (const estimate of estimates) {
        const label = estimate.metric === '33' ? 'Saved routine estimate' : estimate.source
        const description = [label, estimate.report.model, reading(estimate, true),
          estimate.comparability === 'limited' && 'Limited comparison',
          estimate.clarifiedCondition && clarificationLabel(estimate)].filter(Boolean).join(' · ')
        result.append(button(description, () => showEntry(estimate)))
      }
      if (!manual && !estimates.length && comparable) result.append(node('p', 'These photos have no saved assessment for this topic.', 'hint'))
      if (context.length) result.append(node('p', 'Events in this interval · ' +
        context.map(event => EVENT_NAMES[event.type] + ' (' + dateLabel(event.session.date) + ')').join(', '), 'hint'))
      if (routine) result.append(node('p', 'Other changes may have happened in the same interval. The photos alone cannot establish a cause.', 'hint'))
      const actions = node('div', undefined, 'row')
      actions.append(button('Compare source photos', () => showEvidence(frames, 'Source photos')),
        button('Prepare AI review', () => openSelection(ctx, rendered, 'ai', [first, second], [selectedView],
          { metrics: [topicId], baselineId: first.id })))
      actions.append(button('Ask in chat', () =>
        openSelection(ctx, rendered, 'chat', [first, second], [selectedView])))
      result.append(actions)
    }

    function resetAngle() {
      if (angle) {
        const options = availableViews(METRIC_BY_ID[topic.select.value])
        const previous = initialSelection ? fixedView : angle.select.value
        const selected = options.includes(previous) ? previous : options[0]
        const next = selectField(angle.name, options.map(id => [id, viewName(id)]), selected)
        angle.select.replaceChildren(...next.select.options)
        angle.select.value = selected
      }
      resetDates()
    }

    eventField?.select.addEventListener('change', resetDates)
    angle?.select.addEventListener('change', resetDates)
    topic.select.addEventListener('change', resetAngle)
    before.select.addEventListener('change', renderResult)
    after.select.addEventListener('change', renderResult)
    resetAngle()
    return section
  }

  function trendRows(metric, points, paired = false, scale = 0) {
    const el = node('ul', undefined, 'hm-insights-trend')
    for (const entry of points) {
      const row = node('li')
      const topic = METRIC_BY_ID[entry.metric]
      const title = node('span', pointCaption(entry), 'hm-insights-point-date')
      const description = node('span', reading(entry, paired), 'hm-insights-point-value')
      const condition = !paired && topic.source === 'photo' && entry.frames[0] ? ' · ' + conditions[entry.frames[0].condition] : ''
      const direction = paired && topic.source === 'photo' && hasValue(entry) ? ' · ' + directionFor(topic.id) : ''
      const clarification = entry.clarifiedCondition ? ' · ' + conditions[entry.clarifiedCondition] + ' clarified' : ''
      const measurement = entry.measure ? ' · ' + measuredPercent(entry.metric, entry.measure) + '%' : ''
      const quality = paired && entry.comparability === 'limited' ? ' · Limited comparison' : ''
      const source = node('span', readingSource(entry) + measurement + condition + direction + clarification + quality, 'hm-insights-point-source')
      const tile = button('', () => showEntry(entry), 'hm-insights-point')
      tile.append(title, description, source)
      if (hasValue(entry) && !paired && (metric.kind === 'ordinal' || metric.kind === 'length')) {
        const track = node('span', undefined, 'hm-insights-track')
        track.setAttribute('aria-hidden', 'true')
        if (metric.kind === 'length') {
          track.classList.add('hm-insights-length-track')
          const marker = node('span', undefined, 'hm-insights-length-fill')
          marker.style.setProperty('--length', (scale ? entry.value / scale * 100 : 0) + '%')
          track.append(marker)
        } else {
          for (let step = 0; step < 5; step++) {
            const tick = node('span', undefined, 'hm-insights-tick')
            if (step === entry.value) tick.classList.add(entry.report ? 'hm-insights-ai-dot' : 'hm-insights-manual-dot')
            track.append(tick)
          }
        }
        tile.append(track)
      }
      row.append(tile)
      el.append(row)
    }
    return el
  }

  function observationsPanel(metric, selectedView) {
    const paired = metric.kind === 'change'
    const allChanges = range.changes.filter(item => item.metric === metric.id ||
      paired && matchingTopics(metric).includes(item.metric))
    const points = (paired ? allChanges : range.entries.filter(item => item.metric === metric.id))
      .filter(item => item.view === selectedView).reverse()
    const chosen = points.slice(0, visible)
    const scale = metric.kind === 'length' ? points.reduce((max, item) => Math.max(max, item.value), 0) : 0
    const section = node('section', undefined, 'hm-insights-series')
    if (points.length) {
      section.append(heading(paired ? 'Saved comparisons' : 'Recorded observations', 'h3'))
      if (metric.kind === 'ordinal' || paired) {
        section.append(node('p', paired
          ? 'Each row compares two exact photos for its named topic.'
          : 'Dots mark descriptive levels. Select a row to see what was recorded.', 'hint'))
      }
      if (metric.kind === 'length' && scale > 0) {
        section.append(node('p', 'Measurement bars start at 0 cm and share the same scale.', 'hint'))
      }
      section.append(trendRows(metric, chosen, paired, scale))
      if (chosen.length < points.length) section.append(button('Show older entries', () => {
        const firstNew = visible
        visible += 6
        render()
        const next = body.querySelectorAll('.hm-insights-point')[firstNew]
        next?.focus()
      }))
    } else section.append(node('p', paired
      ? 'No saved comparisons for this angle in the selected period.'
      : 'No observations recorded for this selection.'))

    if (!paired) {
      const photoCount = selectedView ? range.sessions.filter(session => session.photos[selectedView]).length : 0
      const recorded = new Set(points.filter(hasValue).map(point => point.session.id)).size
      const dateCount = new Set(points.filter(hasValue).map(point => point.session.date)).size
      const usablePairs = allChanges.filter(item => item.view === selectedView)
      const coverage = [recorded + ' of ' + range.sessions.length + ' check-ins with an observation']
      if (metric.source === 'photo') coverage.push(photoCount + ' with this angle')
      if (dateCount < 2) coverage.push('Record on two different dates to see a trend')
      section.append(node('p', coverage.join(' · '), 'hint'))
      if (usablePairs.length) {
        section.append(details('Saved AI comparisons (' + usablePairs.length + ')',
          trendRows(metric, [...usablePairs].reverse(), true)))
      }
    }
    if (metric.kind === 'length') {
      const interval = latestLengthInterval(range.entries, data.events, selectedView)
      const settings = 'Use the same section of hair and measuring method across dates.'
      section.append(node('p', settings, 'hint'))
      if (interval) {
        const { first, second, difference, cuts } = interval
        const dateSpan = dateLabel(first.session.date) + ' → ' + dateLabel(second.session.date)
        const change = (difference > 0 ? '+' : '') + difference.toLocaleString('en', { maximumSignificantDigits: 12 }) + ' cm'
        section.append(node('p', dateSpan + ' · ' + change + ' in measured length' +
          (cuts.length ? ' · Haircut recorded in this interval' : '')))
      }
    }
    return section
  }

  function availableViews(metric) {
    if (metric.source === 'self' || metric.kind === 'length') return ['', ...metric.views]
    if (metric.id === '33') return [...new Set(range.sessions.flatMap(session => Object.keys(session.photos)))]
    const custom = Object.keys(viewNames).filter(id => id.startsWith('custom-'))
    const history = matchingTopics(metric).flatMap(id => METRIC_BY_ID[id].views)
    return [...new Set([...metric.views, ...history, ...custom])]
  }

  function detailPanel(metric, charted) {
    const section = node('section', undefined, 'panel stack hm-insights-detail')
    const header = node('div', undefined, 'hm-insights-heading')
    const title = heading(metric.name)
    title.dataset.insightsFocus = 'metric-detail'
    const toggleChart = button(charted ? 'Remove chart' : 'Add chart', async () => {
      if (saving) return
      toggleChart.disabled = true
      await save(next => {
        next.prefs.favorites = charted ? ids.filter(id => id !== metric.id) : [...ids, metric.id]
      }, charted ? 'Chart removed.' : 'Chart added.', 'toggle-chart')
      toggleChart.disabled = false
    }, undefined, 'toggle-chart')
    toggleChart.disabled = charted && ids.length === 1
    header.append(title, toggleChart)
    if (charted) header.append(button('Back to chart', () => focusKey('chart-' + metric.id).scrollIntoView({ block: 'start' }), 'quiet'))
    section.append(header)

    if (metric.id === '33') {
      section.append(pairReview(metric, view))
      return section
    }

    const views = availableViews(metric)
    if (!views.includes(view)) {
      const evidence = [...range.entries, ...range.changes]
        .filter(item => views.includes(item.view) && (item.metric === metric.id || matchingTopics(metric).includes(item.metric)))
      const first = evidence.find(hasValue) ?? evidence[0]
      view = first?.view ?? (views.includes('') ? '' : views.find(id => range.sessions.some(session => session.photos[id])) ?? views[0])
    }
    if (views.length > 1) {
      const field = selectField(metric.kind === 'length' ? 'Measurement area' : 'Angle',
        views.map(id => [id, viewName(id)]), view)
      field.select.dataset.insightsFocus = 'view'
      field.select.addEventListener('change', () => {
        view = field.select.value
        visible = 6
        render('view')
      })
      section.append(control(field))
    }

    section.append(observationsPanel(metric, view))
    if (metric.kind === 'change') {
      section.append(pairReview(metric, view))
    } else {
      const actions = node('div', undefined, 'row hm-insights-detail-actions')
      const manualAvailable = range.sessions.some(session => canRecord(metric, view, session))
      if (manualAvailable) actions.append(button('Add entry', () => editObservation(metric, view), 'primary', 'add-reading'))
      if (metric.source === 'photo') {
        const withAngle = range.sessions.filter(session => session.photos[view])
        if (withAngle.length) {
          const latest = withAngle.at(-1)
          actions.append(button('Review ' + sessionName(latest) + ' with AI', () =>
            openSelection(ctx, rendered, 'ai', [latest], [view], { metrics: [metric.id] })))
          if (!journal.draft && latest.date === today()) {
            actions.append(button('Retake ' + viewName(view), () => ctx.go('capture',
              latest.date === today() ? { editId: latest.id, view } : { view }), 'quiet'))
          }
        }
      }
      if (!manualAvailable || metric.source === 'photo') {
        const focused = metric.source === 'photo' && !journal.draft
        const label = journal.draft ? 'Resume check-in' :
          focused ? 'Capture ' + viewName(view) + ' in a new check-in' : 'Capture a check-in'
        actions.append(button(label, () => ctx.go('capture', focused ? { view } : {})))
      }
      section.append(actions)
    }
    return section
  }

  function selectTopic(id, angle, selected) {
    detailGroup = selected
    metricId = id
    group = METRIC_BY_ID[id].group
    view = angle
    visible = 6
    render('metric-detail', true)
  }

  function monthlyPanel() {
    const section = node('section', undefined, 'panel hm-insights-summary hm-insights-month')
    const header = node('div', undefined, 'hm-insights-heading')
    header.append(heading('Monthly review'))
    section.append(header)
    if (!data.sessions.length) {
      section.append(node('p', 'Save a check-in to review your photos and events here.'),
        button('New check-in', () => ctx.go('capture'), 'primary'))
      return section
    }
    const available = [...new Set(data.sessions.map(session => session.date.slice(0, 7)))].reverse()
    if (!available.includes(reviewMonth)) reviewMonth = available[0]
    const picker = selectField('Month', available.map(key =>
      [key, monthFormat.format(new Date(key + '-01T00:00:00Z'))]), reviewMonth)
    picker.select.dataset.insightsFocus = 'month'
    picker.select.setAttribute('aria-label', picker.name)
    const content = node('div', undefined, 'hm-insights-summary')
    picker.select.addEventListener('change', () => {
      reviewMonth = picker.select.value
      renderMonth(content)
    })
    header.append(picker.select)
    section.append(content)
    renderMonth(content)
    return section
  }

  function renderMonth(section) {
    const { sessions, days, angles, photoCount, events, entries, changes } = monthlyReview(data, reviewMonth)
    const views = [...angles.keys()]
    const summary = [countLabel(sessions.length, 'check-in'), countLabel(days, 'day'),
      countLabel(photoCount, 'photo'), countLabel(events.length, 'event')]
    const activity = node('p', summary.join(' · '))
    activity.setAttribute('role', 'status')
    section.replaceChildren(activity)
    if (days === 1) section.append(node('p', 'One date recorded. A trend needs photos or entries from different dates.', 'hint'))
    const actions = node('div', undefined, 'row')
    actions.append(button(sessions.length > 1 ? 'Compare month' : 'View photos',
      () => openSelection(ctx, rendered, 'compare', sessions, views)),
      button('Add event', () => editEvent(null, '', sessions)))
    section.append(actions)

    const sources = details('Check-ins and angles')
    sources.firstChild.dataset.insightsFocus = 'month-sources'
    sources.append(list(sessions.toReversed().map(session => {
      const selected = Object.keys(session.photos)
      const open = button('', () => openSelection(ctx, rendered, 'compare', [session], selected), 'hm-insights-link')
      open.append(node('strong', sessionName(session)), node('small', conditions[session.condition] + ' · ' +
        selected.map(viewName).join(', ')))
      return open
    })))
    sources.append(heading('Check-ins with each angle', 'h3'), list(views.map(id =>
      button(viewName(id) + ' · ' + angles.get(id) + ' of ' + sessions.length,
        () => openSelection(ctx, rendered, 'compare', sessions, [id]), 'hm-insights-link'))))
    section.append(sources)

    if (events.length) {
      const context = details('Events · ' + [...new Set(events.map(event => EVENT_NAMES[event.type]))].join(', '))
      context.firstChild.dataset.insightsFocus = 'month-events'
      context.append(list(events.toReversed().map(event => {
        const row = node('div', undefined, 'hm-insights-heading')
        const selected = event.session
        const edit = button('', () => editEvent(event, '', sessions), 'hm-insights-link')
        edit.append(node('strong', EVENT_NAMES[event.type] + ' · ' + sessionName(selected)))
        if (event.note) edit.append(node('small', event.note))
        row.append(edit, button('View photos', () =>
          openSelection(ctx, rendered, 'compare', [selected], Object.keys(selected.photos))))
        return row
      })))
      context.append(node('p', 'Events show timing. Photos alone cannot establish a cause.', 'hint'))
      section.append(context)
    }

    if (entries.length || changes.length) {
      const observations = details('Observations and comparisons (' + (entries.length + changes.length) + ')')
      observations.firstChild.dataset.insightsFocus = 'month-observations'
      observations.append(list([...entries, ...changes].sort((a, b) => b.session.date.localeCompare(a.session.date)).map(item => {
        const link = button('', () => showEntry(item), 'hm-insights-link')
        link.append(node('strong', METRIC_BY_ID[item.metric].name + ' · ' + reading(item, item.frames.length === 2)),
          node('small', pointCaption(item) + ' · ' + viewName(item.view) + ' · ' + readingSource(item)))
        return link
      })))
      section.append(observations)
    }
  }

  function setDates(span, from, to) {
    detailGroup = undefined
    months = span
    start = from
    end = to
    visible = 6
    render('range-' + span)
  }

  const moveDate = (date, amount) => new Date(Date.parse(date) + amount * 86400000).toISOString().slice(0, 10)
  function shift(amount) {
    if (!months || amount < 0 && start <= '0001-01-01' || amount > 0 && end >= max) return
    detailGroup = undefined
    end = moveDate(end, amount)
    start = months > 0 ? startOfRange(end, months) : moveDate(start, amount)
    visible = 6
    render(amount < 0 ? 'prev-day' : 'next-day')
  }

  function customize() {
    customizeCharts({ ids, demo: ctx.demo, popup,
      save: (order, error) => save(next => { next.prefs.favorites = order }, 'Charts saved.', 'customize', error),
    })
  }

  function charts() {
    const offsets = new Map([...body.querySelectorAll('.tr-bars')].map(plot => [plot.dataset.series, plot.scrollLeft]))
    const actions = {
      offsets, start, end,
      viewName, sessionName, frameName, dateLabel, detail: selectTopic, showEntry, refresh: render,
      views: availableViews, event: editEvent, draft: !!journal.draft, edit: editObservation,
      all(id) {
        setDates(0)
        focusKey('chart-' + id).scrollIntoView({ block: 'start' })
      },
      capture: angle => ctx.go('capture', journal.draft || !angle ? {} : { view: angle }),
      canRecord,
      openCategory(label, matches) {
        popup(label, list(matches.toReversed().map(point =>
          button(sessionName(point.entry.session), () => showEntry(point.entry), 'hm-insights-link'))))
      },
      replace(oldId, newId) {
        if (!METRIC_BY_ID[newId] || ids.includes(newId)) return
        const replacement = ids.map(item => item === oldId ? newId : item)
        save(next => { next.prefs.favorites = replacement }, 'Chart updated.', 'pick-' + newId)
      },
    }
    const toolbar = dateToolbar({ start, end, max, months, shift, customize, popup, close: () => dialog.close(), setDates })
    const instruction = node('p', 'Swipe or drag long charts. Select a reading for details. A dash marks a gap.', 'hint')
    return [toolbar, instruction, ...ids.map(id => trendCard({ id, ids, data, range, choices, actions }))]
  }

  function topicBrowser() {
    const browser = node('section', undefined, 'panel hm-insights-topics')
    const title = heading('Browse topics')
    const controls = node('div', undefined, 'row hm-insights-groups')
    controls.setAttribute('aria-label', 'Observation groups')
    controls.setAttribute('role', 'group')
    for (const name of groups) {
      const tab = button(name, () => {
        group = name
        metricId = undefined
        render('group-' + name)
      }, undefined, 'group-' + name)
      tab.setAttribute('aria-pressed', String(group === name))
      controls.append(tab)
    }
    const topics = list(METRICS.filter(metric => metric.group === group).map(metric => {
      const link = button(metric.name, () => selectTopic(metric.id), 'hm-insights-link')
      if (metricId === metric.id) link.setAttribute('aria-current', 'true')
      return link
    }))
    topics.classList.add('hm-insights-topic-list')
    browser.append(title, controls, topics)
    return browser
  }

  function journalExtras() {
    const extras = node('div', undefined, 'stack')
    const events = details('Context events' + (range.events.length ? ' (' + range.events.length + ')' : ''))
    const reports = details('Saved reviews' + (data.reports.length ? ' (' + data.reports.length + ')' : ''))
    const history = details('Earlier photos' + (data.history.length ? ' (' + data.history.length + ')' : ''))
    events.firstChild.dataset.insightsFocus = 'context-events'
    reports.firstChild.dataset.insightsFocus = 'saved-reviews'
    history.firstChild.dataset.insightsFocus = 'photo-history'
    if (range.events.length) events.append(list([...range.events].reverse().map(event => {
      const link = button('', () => editEvent(event), 'hm-insights-link')
      link.append(node('strong', EVENT_NAMES[event.type] + ' · ' + sessionName(event.session)))
      if (event.note) link.append(node('small', event.note))
      return link
    })))
    else events.append(node('p', 'No events in this date range.'))
    events.append(range.sessions.length ? button('Add event', () => editEvent(null))
      : data.sessions.length ? button('Show all dates', () => setDates(0))
      : button('Capture a check-in', () => ctx.go('capture')))
    if (data.reports.length) reports.append(list(data.reports.map(report => {
      const link = button('', () => showReport(report), 'hm-insights-link')
      link.append(node('strong', 'Review saved ' + createdLabel(report.created)),
        node('small', report.photoIds.length + (report.photoIds.length === 1 ? ' photo' : ' photos') +
          (evidenceFor(report).some(frame => frame.archived) ? ' · Earlier photo versions' : '')))
      return link
    })))
    else reports.append(node('p', 'No saved reviews yet.'))
    if (data.history.length) history.append(list(data.history.map(frame =>
      button(viewName(frame.view) + ' · ' + dateLabel(frame.date), () => showHistory(frame), 'hm-insights-link'))))
    else history.append(node('p', 'No earlier photo versions.'))
    extras.append(events, reports, history)
    return extras
  }

  function render(key, scroll = false) {
    const opened = [...body.querySelectorAll('.hm-insights-disclosure[open] > summary[data-insights-focus]')]
      .map(el => el.dataset.insightsFocus)
    reload()
    body.replaceChildren(...charts())
    if (metricId) body.append(detailPanel(METRIC_BY_ID[metricId], ids.includes(metricId)))
    const tools = node('div', undefined, 'row')
    tools.append(button('New AI review', () => ctx.go('ai')))
    if (range.sessions.length) tools.append(button('Add event', () => editEvent(null)))
    body.append(tools, monthlyPanel(), topicBrowser(), journalExtras())
    for (const el of body.querySelectorAll('summary[data-insights-focus]')) {
      if (opened.includes(el.dataset.insightsFocus) || key === el.dataset.insightsFocus) el.parentElement.open = true
    }
    if (key) focusKey(key)
    if (scroll) body.querySelector('.hm-insights-detail')?.scrollIntoView({ block: 'start' })
  }

  render()
  if (ctx.options?.customize) customize()
  else if (initial && ids.includes(initial)) {
    const first = [...body.querySelectorAll('[data-insights-focus]')].find(el => el.dataset.insightsFocus === 'chart-' + initial)
    first?.scrollIntoView({ block: 'start' })
  }
  return () => {
    dialogTrigger = undefined
    if (dialog.open) dialog.close()
    resetDialog()
  }
}
