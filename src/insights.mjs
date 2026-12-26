import { copyLabel } from './photo-copies.mjs'
import { pictureChoice } from './delete-pictures.mjs'
import { showPhoto } from './photo-loader.mjs'
import { TOPICS, isTopic, resultName, reviewScales, scaleName, topicName, topicOf } from './topics.mjs'
import { METRICS, METRIC_BY_ID, metricApplies, validObservationValue, measuredPercent, validMeasure, GRID_FEATURE, DISTANCE_FEATURE, DISTANCE_VIEWS } from './metrics.mjs'
import { EVENT_FIRST_DAY, EVENT_NOTE_LIMIT, fitsNote, nearestCheckIn, savedEvent } from './event-date.mjs'
import { evidenceJournal } from './compare.mjs'
import { currentEvidence, currentPhotoId, evidenceSources, isSamePhoto, openSelection, reportContent, selectionSource } from './compare-selection.mjs'
import { today, removeHistoryPhoto, uid } from './shared.mjs'
import { describeOutcome, findingDetail, findingTitle, ownLength, savedFinding, savedReview } from './ai-findings.mjs'
import {
  EVENT_NAMES, contextBetween, insightsData,
  latestLengthInterval, manualDifference, monthlyReview, reading, usualLengthView,
} from './insights-data.mjs'

import { HISTORY_INPUTS, chartIds, chartSeries, conditions, dateText, hasChart, number, pairedLabel, periodAt, readingCount, windowData } from './trends.mjs'
import {
  node, button, selectField, control, trendCard, customizeCharts, dateToolbar, explain, periodText, starterTopics, purposes,
} from './trends-ui.mjs'

// Catches slips such as a missing decimal point. Longer saved values stay readable.
const MAX_LENGTH = 300
const DRY_OR_FRIZZY = [['21', 'How dry it feels'], ['18', 'Frizz in a photo']]
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const countLabel = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const createdLabel = created => {
  const date = new Date(created)
  return Number.isFinite(date.valueOf()) ? dateText(today(date)) : 'Date unavailable'
}
const hasValue = item => item.value !== null
const clarificationLabel = entry => 'You answered for this review · ' + conditions[entry.clarifiedCondition]
const hasReport = ({ reports }, { photos }) => reports.some(({ photoIds }) =>
  Object.values(photos).some(({ id }) => photoIds.includes(id)))
const hairChoices = [['unknown', 'Not recorded'], ['dry', 'Dry'], ['damp', 'Damp'], ['wet', 'Wet']]
const sameEvent = (saved, event) => saved?.type === event.type && saved.note === event.stored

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

const entryName = ({ metric, report }) => report ? resultName(metric) : topicName(metric)
const sourceNames = { Manual: 'My rating', 'Self-reported': 'My rating', Measured: 'My measurement' }
function readingSource(entry) {
  return [sourceNames[entry.source] ?? entry.source, entry.report?.model].filter(Boolean).join(' · ')
}

// Change topics draw on the ratings they compare. A topic can compare its own
// ratings and those on its older scales, each scale by itself.
function matchingTopics(metric) {
  return HISTORY_INPUTS[metric.id] ?? []
}
const pairTopics = metric => HISTORY_INPUTS[metric.id] ?? [metric.id, ...isTopic(metric.id) ? topicOf(metric.id).also : []]

export function mountInsights(root, ctx) {
  root.className = 'stack hm-insights'
  const body = node('div', undefined, 'stack hm-insights-body')
  const dialog = node('dialog', undefined, 'hm-insights-dialog')
  dialog.setAttribute('aria-labelledby', 'insights-dialog-title')
  root.append(body, dialog)
  const dialogUrls = new Set()
  let dialogTrigger
  let dialogGeneration = 0
  // Rebuilding the page would silence a live region inside it.
  const announcer = node('p', undefined, 'tr-announcer')
  announcer.setAttribute('role', 'status')
  root.append(announcer)
  let data, range, journal, viewNames, sessionNames, rendered
  const choices = new Map()
  let start, end, max, ids, readings
  let steps = 0
  let anchor
  let custom
  const initial = ctx.options?.metric
  if (METRIC_BY_ID[initial]) choices.set(initial, { view: ctx.options.view })
  let months = initial ? 0 : 12
  // A topic someone opened here closes with Back. One from a link belongs to the page.
  let opened = false
  let reviewMonth
  let metricId, detailGroup
  let view
  let visible = 6
  let saving = false

  function reload() {
    journal = ctx.get()
    data = insightsData(journal)
    max = ctx.demo && data.sessions.length ? data.sessions.at(-1).date : today()
    readings = new Map(METRICS.map(({ id }) => [id, readingCount(data, id)]))
    ids = chartIds(journal, data)
    // An older journal should open on its readings, not on an empty year.
    if (start === undefined && data.sessions.length && data.sessions.at(-1).date < periodAt({ months, max }, 0).start) months = 0
    ;({ start, end } = periodFor(steps))
    range = windowData(data, start, end)
    rendered = selectionSource(journal)
    viewNames = rendered.viewNames
    sessionNames = rendered.sessionNames
  }

  function periodFor(step) {
    if (months) return periodAt({ months, max, anchor, ...custom }, step)
    const first = [data.sessions[0]?.date ?? max, data.events[0]?.date ?? max].sort()[0]
    const last = data.sessions.at(-1)?.date ?? max
    return { start: first, end: last > max ? last : max }
  }

  // What Back and Forward bring back. The page keeps it in memory only.
  const kept = ctx.options?.kept
  if (kept) {
    ;({ start, end, months, steps, anchor, custom, reviewMonth, metricId, detailGroup, view, visible } = kept)
    for (const [id, choice] of kept.choices) choices.set(id, choice)
  }
  ctx.snapshot = () => ({ kept: { start, end, months, steps, anchor, custom, reviewMonth, metricId, detailGroup, view, visible,
    choices: [...choices], sections: openSections() } })
  const openSections = () => [...body.querySelectorAll('.hm-insights-disclosure[open] > summary[data-insights-focus]')]
    .map(el => el.dataset.insightsFocus)

  const viewName = id => id ? viewNames[id] ?? id : 'Overall'
  const sessionName = session => sessionNames.get(session.id) ?? dateText(session.date)
  const frameName = frame => frame.archived ? dateText(frame.date) + ' · Earlier version' :
    sessionNames.get(frame.sessionId) ?? dateText(frame.date)
  const pointCaption = entry => entry.frames.length === 2 ? entry.frames.map(frameName).join(' → ') : sessionName(entry.session)
  const evidenceFor = report => report.photoIds.map(id => data.photos.get(id)).filter(Boolean)

  function focusKey(key) {
    const find = name => [...root.querySelectorAll('[data-insights-focus]')]
      .find(el => el.dataset.insightsFocus === name && !el.disabled)
    // An arrow turns off at the last period. Keep focus beside the dates.
    const focus = find(key) ?? (key.endsWith('-period') ? find('pick-dates') : undefined) ?? body.querySelector('h1')
    focus.focus({ preventScroll: true })
    return focus
  }

  let typed = false
  dialog.addEventListener('input', () => { typed = true })
  // Back and Escape slip easily, so typed values need a second word.
  dialog.addEventListener('cancel', event => {
    if (event.target === dialog && typed && !confirmLeave()) event.preventDefault()
  })
  const confirmLeave = () => globalThis.confirm('Leave without saving? What you entered here will be lost.')

  function resetDialog() {
    typed = false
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
    const close = button('Close', () => { if (!typed || confirmLeave()) dialog.close() }, 'quiet')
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
      render(typeof key === 'function' ? key() : key)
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
      photoSources: evidenceSources(frames.map(frame => frame.photo)),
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
      node('small', conditions[frame.condition] + (copyLabel(frame.photo) && ' · ' + copyLabel(frame.photo))))
    const img = node('img')
    img.alt = prefix + viewName(frame.view) + ' on ' + frameName(frame)
    img.loading = 'lazy'
    img.decoding = 'async'
    const url = URL.createObjectURL(frame.photo.blob)
    dialogUrls.add(url)
    img.src = url
    showPhoto(img, frame.photo, ctx.signal)
    figure.append(img, caption)
    return figure
  }

  function evidenceButton(label, frames, report) {
    const selection = sourceSelection(frames, report)
    const original = evidenceJournal(journal, selection)
    const source = selectionSource(original, journal)
    const saved = report && reportContent(journal, report)
    // Both evidence lookups omit missing photos. Never accept the surviving subset.
    const complete = (!report || report.photoIds.every(id => data.photos.has(id))) &&
      frames.every(frame => original.sessions.some(row =>
        row.sourceSessionId === frame.sessionId && row.photos[frame.view] === frame.photo))

    return button(label, () => {
      if (ctx.signal.aborted) return
      const current = ctx.get()
      const reviewMatches = !report || current.reports.some(item => item.id === report.id && reportContent(current, item) === saved)
      if (!complete || !reviewMatches ||
          !source.matches(evidenceJournal(current, currentEvidence(current, selection)), original.sessions, selection.views, current)) {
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
          'Level ' + (item.value + 1) + ' of 5 · ' + reading(item)
        content.append(button(sessionName(item.session) + ' · ' + value, () => showEntry(item)))
      }
      content.append(node('div', undefined, 'hm-insights-photos'), evidenceActions(entry.frames))
      popup(topicName(metric.id), content, true)
      content.querySelector('.hm-insights-photos').append(...entry.frames.map(frame => photoFigure(frame)))
      return
    }
    const paired = entry.frames.length === 2
    const saved = entry.report && metric.source === 'photo' && savedFinding(entry)
    const content = node('div', undefined, 'stack')
    content.append(node('p', pointCaption(entry) + ' · ' + viewName(entry.view)),
      node('strong', saved ? describeOutcome(saved, saved) : reading(entry, paired)),
      node('p', sourceNames[entry.source] ?? entry.source, 'hint'))
    const name = entryName(entry)
    if (scaleName(metric.id, name)) content.append(node('p', 'Scale · ' + scaleName(metric.id, name), 'hint'))
    if (entry.measure) {
      const { points, span, reference } = entry.measure
      content.append(node('p', measuredPercent(metric.id, entry.measure) + '% · ' + (points
        ? points.length + ' of 25 dots on ' + GRID_FEATURE[metric.id]
        : span + ' / ' + reference + ' · ' + DISTANCE_FEATURE[metric.id].join(' / '))))
    }
    if (entry.report) {
      content.append(node('p', findingDetail(entry), 'hint'))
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
    else actions.append(button('Edit reading', () => editObservation(metric, entry.view, { fixedSession: entry.session })))
    content.append(actions)
    popup(name, content, entry.frames.length > 0)
    content.querySelector('.hm-insights-photos')?.append(...entry.frames.map(frame => photoFigure(frame, entry.report)))
  }

  function confirm(title, explanation, label, action, extra) {
    const content = node('div', undefined, 'stack')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    const remove = button(label, async () => {
      remove.disabled = true
      await action(text => { error.textContent = text })
      remove.disabled = false
    }, 'danger')
    content.append(node('p', explanation), ...extra ? [extra] : [], error, node('div', undefined, 'row'))
    content.lastChild.append(remove, button('Cancel', () => dialog.close()))
    popup(title, content)
  }

  // Names a saved review by what it compared, since several can share a day.
  function reportTitle(report) {
    const frames = evidenceFor(report)
    const dates = [...new Set(frames.map(frame => frame.date))].sort()
    if (!dates.length) return 'Review saved ' + createdLabel(report.created)
    return (dates.length > 1 ? dateText(dates[0]) + ' → ' + dateText(dates.at(-1)) : dateText(dates[0])) +
      ' · ' + [...new Set(frames.map(frame => viewName(frame.view)))].join(', ')
  }

  function showReport(report) {
    const content = node('div', undefined, 'stack')
    const frames = evidenceFor(report)
    content.append(node('p', reportTitle(report)), node('p', 'Saved ' + createdLabel(report.created) + (report.model ? ' · ' + report.model : ''), 'hint'))
    if (frames.some(frame => frame.archived)) {
      content.append(node('p', 'This review uses earlier photo versions. Their original dates are shown with the source photos.'))
    }
    const review = savedReview(report, viewName)
    if (review) {
      content.append(node('p', review.summary))
      if (review.lengths.length) content.append(ownLength(review.lengths))
      for (const { sentence, topics, scales, details: notes, rows: [{ check }] } of review.groups) {
        const dates = check.photoIds.map(id => data.photos.get(id)).filter(Boolean).map(frameName).join(' → ')
        const finding = node('article')
        finding.append(node('h3', findingTitle(viewName(check.view), topics)), node('p', sentence),
          ...(scales ? [node('p', 'Scale · ' + scales, 'hint')] : []),
          ...notes.map(note => node('p', [dates, note].filter(Boolean).join(' · '), 'hint')))
        content.append(finding)
      }
      // The saved text also holds answers and usage. It stays exactly as it was.
      const original = node('details')
      original.append(node('summary', 'Report text as saved'), node('p', report.text, 'hm-text'))
      content.append(original)
    } else content.append(node('p', report.text, 'hm-text'))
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
      const pictures = pictureChoice(ctx, next => removeHistoryPhoto(next, frame.sessionId, currentPhotoId(next, frame.photo)))
      confirm('Remove earlier photo?', 'This permanently removes this photo from the journal.' + impact,
        'Remove photo', async onError => {
          try { await pictures?.save() } catch { return onError('Could not save your choice. Try again.') }
          return save(next => {
            if (!removeHistoryPhoto(next, frame.sessionId, currentPhotoId(next, frame.photo))) throw Error('Earlier photo changed.')
          }, 'Earlier photo removed.' + (pictures?.text() ?? ''), 'photo-history', onError)
        }, pictures?.root)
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

  // The saved format needs a photo in every check-in. Until today's has one,
  // a personal reading waits in the same draft that Capture opens.
  function unsavedDraft() {
    const { draft, sessions } = journal
    return draft && !sessions.some(session => session.id === draft.id) ? draft : undefined
  }

  // A missing angle belongs in today's check-in, not in a second one for the day.
  function captureOptions(angle) {
    if (journal.draft) return {}
    const current = data.sessions.findLast(({ date }) => date === today())
    return current && !current.photos[angle] ? { editId: current.id, view: angle } : { view: angle }
  }

  function recordViews(metric) {
    if (metric.source !== 'photo') return ['', ...metric.views]
    return metric.views.filter(view => data.sessions.some(session => session.photos[view]))
  }

  // After saving, show the period that holds the new reading.
  function reveal(id, angle, { id: sessionId, date }) {
    const before = date < start
    if (before || date > end) {
      anchor = undefined
      if (months < 0) months = steps = 0
      else {
        steps = 0
        while (months && date < periodFor(steps).start) steps++
      }
    }
    const next = ctx.get()
    const latest = insightsData(next)
    // Ratings under another hair condition have their own series. Open the one just
    // used, unless a later reading exists. An older one must not lead as the result.
    const own = chartSeries(latest, id).filter(item => item.view === angle && !item.about.model)
    const newest = own.map(item => item.latestDate).sort().at(-1)
    const series = own.filter(item => item.latestDate === newest &&
      item.points.some(({ entry, value }) => value !== null && !entry.report && entry.session.id === sessionId))
    const key = (series.find(item => item.kind !== 'percent') ?? series[0])?.key
    choices.set(id, { view: angle, key })
    if (chartIds(next, latest).includes(id) && hasChart(latest, id)) return 'chart-' + id
    metricId = id
    view = angle
    return 'metric-detail'
  }

  // Choosing another area or topic redraws the form. kept carries what the person
  // entered so far: the check-in, a value per topic, and per photo its hair
  // condition and measurement.
  function editObservation(metric, chosenView, { fixedSession, requireMeasure, pick, update,
    kept = { sessionId: undefined, values: new Map(), hair: new Map(), measures: new Map() } } = {}) {
    const personal = metric.source !== 'photo'
    const angles = recordViews(metric)
    if (!fixedSession && !angles.includes(chosenView)) {
      const latest = data.sessions.findLast(session => angles.some(angle => session.photos[angle]))
      chosenView = metric.kind === 'length' ? usualLengthView(journal) : personal ? '' : angles.find(angle => latest?.photos[angle]) ?? metric.views[0]
    }
    const date = today()
    const unsaved = unsavedDraft()
    const eligible = fixedSession ? [fixedSession] : data.sessions.toReversed().filter(session =>
      canRecord(metric, chosenView, session))
    const missingToday = !fixedSession && personal && !data.sessions.some(session => session.date === date)
    const startsToday = missingToday && (!journal.draft || unsaved?.date === date)
    const newCheckIn = startsToday ? unsaved ?? { id: 'today', date, condition: 'unknown', photos: {} } : undefined
    if (newCheckIn) eligible.unshift(newCheckIn)
    // Never let another date stand in for today while an older draft is open.
    const blocked = missingToday && !startsToday

    const content = node('form', undefined, 'stack')
    const reopen = (nextMetric, angle, focus) => {
      const unsaved = typed
      editObservation(nextMetric, angle, { pick, kept })
      typed = unsaved
      ;[...dialog.querySelectorAll('[data-insights-focus]')].find(el => el.dataset.insightsFocus === focus)?.focus()
    }
    if (pick) {
      // The ten topics, and any other that this journal already follows.
      const order = [...new Set([...ids, ...TOPICS.map(({ id }) => id)])].filter(id => METRIC_BY_ID[id].kind !== 'change')
      const topic = selectField('Topic', order.map(id => [id, topicName(id)]), order.includes(metric.id) ? metric.id : topicOf(metric.id).id)
      topic.select.dataset.insightsFocus = 'form-topic'
      topic.select.addEventListener('change', () => reopen(METRIC_BY_ID[topic.select.value], undefined, 'form-topic'))
      content.append(control(topic))
    }
    // One topic, two questions. Each keeps its own scale and chart.
    if (!fixedSession && !update && DRY_OR_FRIZZY.some(([id]) => id === metric.id)) {
      const kind = selectField('What do you want to note?', DRY_OR_FRIZZY, metric.id)
      kind.select.dataset.insightsFocus = 'form-kind'
      kind.select.addEventListener('change', () => reopen(METRIC_BY_ID[kind.select.value], undefined, 'form-kind'))
      content.append(control(kind))
    }
    if (!fixedSession && angles.length > 1) {
      const area = selectField(personal ? 'Area' : 'Angle', angles.map(id => [id, viewName(id)]), chosenView)
      area.select.dataset.insightsFocus = 'form-view'
      area.select.addEventListener('change', () => reopen(metric, area.select.value, 'form-view'))
      content.append(control(area))
    }
    const title = pick ? 'Add a reading' : topicName(metric.id)
    if (blocked) {
      content.append(node('p', 'Your unfinished check-in from ' + dateText(journal.draft.date) +
        ' is still open. Save or discard it before you add a reading for today.'),
        button('Resume check-in', () => ctx.go('capture')))
    }
    if (!eligible.length) {
      if (!blocked) {
        content.append(node('p', 'This rating uses a ' + viewName(metric.views[0]) + ' photo, and you have none yet. Hair length works without one.' +
          (data.sessions.length ? ' If another photo already shows this area clearly, you can add that picture again as ' + viewName(metric.views[0]) + '.' : '')),
          button(journal.draft ? 'Resume check-in' : 'Add a photo', () =>
            ctx.go('capture', captureOptions(metric.views[0])), 'primary'))
      }
      popup(title, content)
      return
    }
    // Adding must not open an existing reading by default, or it could be replaced by mistake.
    const rated = !fixedSession && !update && !blocked && kept.sessionId === undefined &&
      eligible[0].observations?.some(item => item.metric === metric.id && item.view === chosenView)
    if (rated && personal) content.append(node('p', 'Today already has this reading. Choose a check-in to add or change one.'))
    else if (rated) {
      content.append(node('p', 'Your latest ' + viewName(chosenView).toLowerCase() + ' photo already has this rating. Add a new photo, or choose a check-in to rate or change.'),
        button(journal.draft ? 'Resume check-in' : 'Add a photo', () =>
          ctx.go('capture', captureOptions(chosenView))))
    }
    // A date chosen here, or the one a typed value belongs to, never changes by itself.
    const same = eligible.find(session => session.id === kept.sessionId)
    const lost = kept.sessionId !== undefined && !same
    if (lost) content.append(node('p', 'The check-in you chose has no ' + viewName(chosenView) + ' photo. Choose another check-in or go back to the angle before.'))
    const choose = !same && (blocked || rated || lost)
    const options = eligible.map(session => [session.id, (session.date === date ? 'Today, ' : '') +
      (session === newCheckIn ? dateText(date) : sessionName(session)) +
      (personal || session.condition === 'unknown' ? '' : ' · ' + conditions[session.condition])])
    const checkIn = selectField('Check-in', options, choose ? '' : (same ?? eligible[0]).id, choose ? 'Choose a check-in' : undefined)
    checkIn.select.required = true
    const inputLabel = node('label', undefined, 'hm-insights-field')
    const photoNote = node('p', 'Today has no photo yet. Your reading is kept here as a note and joins your charts once you add one.', 'hint')
    const existing = node('p', '', 'hint')
    existing.setAttribute('role', 'status')
    const hair = selectField('Was hair dry or wet in this photo?', hairChoices)
    const conditionField = control(hair)
    const conditionNote = node('p', '', 'hint')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    const submit = node('button', 'Save reading', 'primary')
    submit.type = 'submit'
    const returnKey = () => session === newCheckIn ? 'pending' : reveal(metric.id, chosenView, session)
    const remove = button('Remove reading', () => {
      const message = node('p', 'Remove this reading from ' + (session === newCheckIn ? 'today' : sessionName(session)) + '?' +
        (original.measure ? ' This also removes its measurement.' : ''))
      const cancel = button('Cancel', () => {
        checkIn.select.disabled = !!fixedSession
        input.disabled = measurement.inert = false
        actions.replaceChildren(submit, remove)
        remove.focus()
      })
      const confirmRemoval = button('Remove reading', async () => {
        confirmRemoval.disabled = cancel.disabled = true
        await save(changeObservation(null), 'Reading removed.', returnKey, text => { error.textContent = text })
        confirmRemoval.disabled = cancel.disabled = false
      }, 'danger')
      checkIn.select.disabled = input.disabled = measurement.inert = true
      actions.replaceChildren(message, confirmRemoval, cancel)
      cancel.focus()
    }, 'danger')
    let session, original, input, photoURL, readMeasure
    const measurement = node('div', undefined, 'tr-measure')
    measurement.hidden = metric.source !== 'photo'
    checkIn.select.disabled = !!fixedSession
    const actions = node('div', undefined, 'row')
    actions.append(submit, remove)
    if (fixedSession && chosenView) content.append(node('p', viewName(chosenView), 'hint'))
    content.append(control(checkIn), photoNote, existing, inputLabel)
    if (metric.id === '10') content.append(node('p', 'The whorl is the spiral at your crown where hair grows outward.', 'hint'))
    if (!personal) content.append(conditionField, conditionNote)
    content.append(measurement, error, actions)
    if (personal && !fixedSession && !blocked) {
      content.append(node('p', 'For a date that is not listed, first save a check-in with a photo from that day and change its date from today. Then add the reading here.', 'hint'),
        button(journal.draft ? 'Resume check-in' : 'New check-in', () => ctx.go('capture'), 'quiet'))
    }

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
      if (metric.source !== 'photo' || !session) return
      const id = metric.id
      const place = id + '/' + session.photos[chosenView].id
      const entered = kept.measures.get(place)
      const grid = GRID_FEATURE[id]
      const distances = DISTANCE_VIEWS[id]?.includes(chosenView) && DISTANCE_FEATURE[id]
      const picture = node('div', undefined, 'tr-measure-photo')
      const img = node('img')
      img.alt = viewName(chosenView) + ' · ' + sessionName(session)
      photoURL = URL.createObjectURL(session.photos[chosenView].blob)
      dialogUrls.add(photoURL)
      img.src = photoURL
      showPhoto(img, session.photos[chosenView], ctx.signal)
      picture.append(img)
      if (!grid && !distances) return measurement.append(picture)

      const label = node('label')
      const enable = node('input')
      enable.type = 'checkbox'
      enable.checked = entered?.on ?? !!original?.measure
      const method = grid ? 'Measure with a 25-point grid' : 'Add a landmark ratio'
      label.append(enable, node('span', method + (requireMeasure ? ' (required)' : '')))
      const details = node('div', undefined, 'stack')
      const results = node('strong')
      results.setAttribute('role', 'status')
      const help = node('p', grid
        ? 'Tap each white dot that sits on ' + grid + '. Judge the dot itself, not the square around it. Each dot counts for 4%. Turn this off if the center is unclear or a narrow line runs between the dots.'
        : 'Measure both distances on this photo with the same ruler or pixel scale. Use the same landmarks each time. Skip if either landmark is hidden.', 'hint')
      let overlay, current, distancesNow
      function recalculate() {
        kept.measures.set(place, { on: enable.checked, ...(grid ? { points: current().points } : { distances: distancesNow() }) })
        const value = measuredPercent(id, current())
        results.textContent = value === null ? 'Enter both distances.' :
          grid && !value ? '0% · No dots marked. If ' + grid + ' shows between the dots, turn the grid off.' :
          value + '% · ' + (grid ? current().points.length + ' of 25 dots' : 'Relative to reference')
      }
      if (grid) {
        const selected = new Set(entered?.points ?? original?.measure?.points)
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
            value: entered?.distances[index] ?? original?.measure?.[index ? 'reference' : 'span'] ?? '' })
          field.append(node('span', title), input)
          input.addEventListener('input', recalculate)
          details.append(field)
          return input
        })
        distancesNow = () => [span.value, reference.value]
        current = () => ({ span: span.value === '' ? NaN : Number(span.value), reference: Number(reference.value) })
      }
      details.append(results)
      function refresh() {
        details.hidden = help.hidden = !enable.checked
        for (const input of details.querySelectorAll('input')) input.disabled = !enable.checked
        if (overlay) {
          overlay.hidden = !enable.checked
          picture.classList.toggle('tr-zoom', enable.checked)
        }
        recalculate()
      }
      enable.addEventListener('change', refresh)
      readMeasure = () => enable.checked ? current() : undefined
      measurement.append(label, help, picture, details)
      refresh()
    }

    function fillValue() {
      session = eligible.find(item => item.id === checkIn.select.value)
      original = session?.observations?.find(item => item.metric === metric.id && item.view === chosenView)
      if (metric.kind === 'length') {
        input = node('input')
        Object.assign(input, { type: 'number', min: '0', max: String(MAX_LENGTH), step: 'any', inputMode: 'decimal', value: original?.value ?? '' })
      } else {
        input = selectField('Description', metric.labels.map((label, i) => [String(i),
          metric.kind === 'ordinal' ? (i + 1) + ' · ' + label : label]),
          original ? String(original.value) : '', 'Choose a description').select
      }
      const saved = input.value
      input.value = kept.values.get(metric.id) ?? saved
      for (const type of ['input', 'change']) input.addEventListener(type, () => {
        if (input.value === '') kept.values.delete(metric.id)
        else kept.values.set(metric.id, input.value)
        kept.sessionId = session?.id
      })
      input.required = true
      inputLabel.replaceChildren(node('span', metric.kind === 'length' ? 'Length in centimeters' : 'Description'), input)
      photoNote.hidden = !session || session !== newCheckIn || !!Object.keys(session.photos).length
      showMeasure()
      remove.hidden = !original
      submit.textContent = original ? 'Update reading' : photoNote.hidden ? 'Save reading' : 'Keep in draft'
      existing.hidden = !original || !!fixedSession
      existing.textContent = original ? (session.date === date ? 'Today' : 'This check-in') + ' already has ' +
        (metric.kind === 'length' ? number(original.value) + ' cm' : '“' + reading(original) + '”') +
        (metric.kind === 'length' && angles.length > 1 ? ' for ' + viewName(chosenView) : '') + '. Saving replaces it.' : ''
      const unrecorded = !personal && session?.condition === 'unknown'
      conditionField.hidden = !unrecorded || hasReport(data, session)
      conditionNote.hidden = !unrecorded
      conditionNote.textContent = conditionField.hidden
        ? 'It was not recorded whether hair was dry, damp or wet here, and a saved review uses this photo. This rating gets its own chart.'
        : 'Hair looks different when wet, so changes are shown only between photos taken in the same condition.'
      hair.select.value = kept.hair.get(session?.id) ?? 'unknown'
      input.disabled = !session
      error.textContent = ''
    }

    function changeObservation(value, measure, condition = 'unknown') {
      const matches = item => item.metric === metric.id && item.view === chosenView
      const same = item => item?.value === original?.value &&
        JSON.stringify(item?.measure) === JSON.stringify(original?.measure)
      const reading = { metric: metric.id, view: chosenView, value, ...(measure ? { measure } : {}) }
      if (session === newCheckIn) return next => {
        const { draft } = next
        if (draft?.id !== unsaved?.id || draft && draft.date !== date || next.sessions.some(item => item.date === date) ||
            !same(draft?.observations?.find(matches))) throw openCaptureConflict()
        const target = draft ?? { id: uid(), date, created: Date.now(), notes: '', condition: 'unknown', photos: {} }
        target.observations = (target.observations ?? []).filter(item => !matches(item))
        if (value !== null) target.observations.push(reading)
        if (!target.observations.length) delete target.observations
        // Removing the only reading should not leave an empty draft to resume.
        const empty = !Object.keys(target.photos).length && !target.observations && !target.notes &&
          !target.events?.length && target.condition === 'unknown'
        next.draft = empty ? null : target
      }
      return next => {
        const target = next.sessions.find(item => item.id === session.id)
        if (!target || target.date !== session.date || target.condition !== session.condition ||
            !isSamePhoto(target.photos[chosenView], session.photos[chosenView])) throw Error('Check-in changed.')
        const draft = next.draft?.id === target.id ? next.draft : null
        if (!same(target.observations?.find(matches))) throw Error('Entry changed.')
        if (draft && (draft.date !== target.date || !same(draft.observations?.find(matches)) ||
            metric.source === 'photo' && (draft.condition !== target.condition ||
              draft.photos[chosenView]?.id !== target.photos[chosenView]?.id))) {
          throw openCaptureConflict()
        }
        // A saved review was made without this detail. Never change it underneath one.
        if (condition !== 'unknown' && hasReport(next, target)) throw Error('A review now uses this check-in.')
        for (const checkIn of draft ? [target, draft] : [target]) {
          if (condition !== 'unknown') checkIn.condition = condition
          checkIn.observations = (checkIn.observations ?? []).filter(item => !matches(item))
          if (value !== null) checkIn.observations.push({ ...reading })
        }
      }
    }

    checkIn.select.addEventListener('change', () => {
      kept.sessionId = checkIn.select.value || undefined
      fillValue()
    })
    hair.select.addEventListener('change', () => kept.hair.set(session.id, hair.select.value))
    content.addEventListener('submit', async event => {
      event.preventDefault()
      if (input.disabled || !session) return
      const value = input.value === '' ? NaN : Number(input.value)
      if (!validObservationValue(metric, value) || metric.kind === 'length' && value > MAX_LENGTH) {
        error.textContent = metric.kind === 'length' ? 'Enter a length from 0 to ' + MAX_LENGTH + ' cm.' : 'Choose a description.'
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
      for (const field of [checkIn.select, hair.select, input, submit, remove]) field.disabled = true
      measurement.inert = true
      const saved = metric.kind === 'length' ? number(value) + ' cm' : metric.labels[value]
      await save(changeObservation(value, measure, conditionField.hidden ? undefined : hair.select.value), topicName(metric.id) + (session === newCheckIn ? ' noted for ' : ' saved for ') + dateText(session.date) + ': ' + saved + '.', returnKey, text => { error.textContent = text })
      measurement.inert = false
      checkIn.select.disabled = !!fixedSession
      input.disabled = hair.select.disabled = submit.disabled = remove.disabled = false
    })
    popup(title, content)
    fillValue()
  }

  // Manual ratings that cannot join a chart yet. A saved review locks its check-in.
  const unrecordedSessions = (id, angle) => data.entries.filter(entry => entry.metric === id && entry.view === angle &&
    !entry.report && METRIC_BY_ID[id].source === 'photo' && entry.session.condition === 'unknown' && !hasReport(data, entry.session))
    .map(entry => entry.session)

  // Fix every rating at once. One at a time would split them into separate charts.
  function editConditions(metric, angle) {
    const sessions = unrecordedSessions(metric.id, angle)
    const content = node('form', undefined, 'stack')
    const error = node('p', '', 'problem')
    error.setAttribute('role', 'alert')
    content.append(node('p', 'Hair looks different when wet, so changes are shown only between photos taken in the same condition.'))
    const rows = sessions.map(session => {
      const field = selectField(sessionName(session), hairChoices, 'unknown')
      const img = node('img', undefined, 'tr-condition-photo')
      img.alt = ''
      const row = node('div', undefined, 'tr-condition')
      row.append(img, control(field))
      content.append(row)
      return { session, img, select: field.select }
    })
    const submit = node('button', 'Save', 'primary')
    submit.type = 'submit'
    content.append(error, submit)
    content.addEventListener('submit', async event => {
      event.preventDefault()
      const chosen = rows.filter(({ select }) => select.value !== 'unknown')
        .map(({ session, select }) => ({ session, condition: select.value }))
      if (!chosen.length) {
        error.textContent = 'Choose dry, damp or wet for at least one photo.'
        return
      }
      submit.disabled = true
      await save(next => {
        for (const { session, condition } of chosen) {
          const target = next.sessions.find(({ id }) => id === session.id)
          if (!target || target.date !== session.date || target.condition !== 'unknown' || hasReport(next, target) ||
              !isSamePhoto(target.photos[angle], session.photos[angle])) throw Error('Check-in changed.')
          const draft = next.draft?.id === target.id ? next.draft : null
          if (draft && draft.condition !== 'unknown') throw openCaptureConflict()
          for (const checkIn of draft ? [target, draft] : [target]) checkIn.condition = condition
        }
      }, 'Dry or wet hair saved.', () => reveal(metric.id, angle, chosen.at(-1).session), text => { error.textContent = text })
      submit.disabled = false
    })
    popup('Was your hair dry or wet?', content)
    for (const { session, img } of rows) {
      const url = URL.createObjectURL(session.photos[angle].blob)
      dialogUrls.add(url)
      img.src = url
      showPhoto(img, session.photos[angle], ctx.signal)
    }
  }

  // An event keeps its real date. The nearest check-in only carries it.
  function editEvent(existing, preferredType = '', month) {
    const focus = month ? 'month' : 'context-events'
    if (!data.sessions.length) return
    const content = node('form', undefined, 'stack')
    const date = node('input')
    Object.assign(date, { type: 'date', max, min: [EVENT_FIRST_DAY, existing?.date ?? max].sort()[0], required: true,
      value: existing?.date ?? (month && !max.startsWith(month) ? data.sessions.findLast(session => session.date.startsWith(month))?.date ?? month + '-01' : max) })
    const dateField = node('label', undefined, 'hm-insights-field')
    dateField.append(node('span', 'Date'), date)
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
      EVENT_NAMES[existing.type] + ' on ' + dateText(existing.date) + (existing.note ? ' and its note' : '') + ' will be removed.', 'Remove event',
      onError => save(changeEvent(null), 'Event removed.', focus, onError)), 'danger'))
    content.append(dateField, node('p', 'Use the day it happened. No photo is needed for that day.', 'hint'),
      control(type), noteField, node('p', 'For wash day, shedding or an itchy scalp, choose Other event and write it in the note.', 'hint'), error, actions)

    const carrier = day => existing?.date === day ? existing.session : nearestCheckIn(data.sessions, day)

    function changeEvent(value) {
      const target = value && carrier(value.date)
      return next => {
        const copies = snapshot => {
          const session = next.sessions.find(({ id }) => id === snapshot.id)
          if (!session || session.date !== snapshot.date) throw Error('Check-in changed.')
          const draft = next.draft?.id === session.id ? next.draft : null
          if (draft && draft.date !== session.date) throw openCaptureConflict()
          return draft ? [session, draft] : [session]
        }
        const from = existing ? copies(existing.session) : []
        const to = target ? copies(target) : []
        from.forEach((checkIn, index) => {
          if (sameEvent(checkIn.events?.[existing.index], existing)) return
          throw index ? openCaptureConflict() : Error('Event changed.')
        })
        const stays = existing && target?.id === existing.session.id
        for (const checkIn of from) checkIn.events.splice(existing.index, 1, ...(stays ? [savedEvent(value, target)] : []))
        if (!stays) for (const checkIn of to) (checkIn.events ??= []).push(savedEvent(value, target))
      }
    }

    content.addEventListener('submit', async event => {
      event.preventDefault()
      if (!Object.hasOwn(EVENT_NAMES, type.select.value)) return
      const value = { type: type.select.value, note: note.value.trim(), date: date.value }
      if (!value.date || value.date > max) {
        error.textContent = 'Choose the day it happened, up to ' + dateText(max) + '.'
        return
      }
      if (!fitsNote(value.note, value.date, carrier(value.date))) {
        error.textContent = 'Shorten the note to ' + EVENT_NOTE_LIMIT + ' characters to use this date.'
        return
      }
      const fields = [submit, type.select, date, note]
      for (const field of fields) field.disabled = true
      await save(changeEvent(value), EVENT_NAMES[value.type] + ' saved for ' + dateText(value.date) + '.', () => {
        // Never save an event out of sight.
        if (month) reviewMonth = value.date.slice(0, 7)
        else if (value.date < start || value.date > end) {
          months = steps = 0
          anchor = undefined
        }
        return focus
      }, text => { error.textContent = text })
      for (const field of fields) field.disabled = false
    })
    popup(existing ? 'Edit event' : 'Add event', content)
  }

  function pairReview(metric, fixedView) {
    const routine = metric.id === '33'
    const section = node('section', undefined, 'hm-insights-pair-review')
    section.append(...(routine || metric.kind === 'change' ? [heading(routine ? 'Before and after a routine' : 'Review matching dates', 'h3')] : []))
    const routines = range.events.filter(event => event.type === 'routine')
    if (routine && !routines.length) {
      section.append(node('p', 'Add a routine event to mark a point between two matching check-ins.'))
      if (data.sessions.length) section.append(button('Add routine event', () => editEvent(null, 'routine')))
      return section
    }

    const eventField = routine ? selectField('Routine event', routines.map((event, i) =>
      [String(i), dateText(event.date) + (event.note ? ' · ' + event.note : '')]), '', 'Choose an event') : null
    const rated = item => item.source === 'photo' && (item === metric || reviewScales([item.id]).includes(item.id) || readings.get(item.id))
    const metrics = routine ? METRICS.filter(rated)
      : [...new Set(pairTopics(metric))].map(id => METRIC_BY_ID[id]).filter(item => rated(item) && metricApplies(item, fixedView))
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
    const topic = selectField('Topic', metrics.map(item => [item.id, topicName(item.id)]), topicId)
    const angle = routine ? selectField('Matching angle', []) : null
    const before = selectField('Earlier check-in', [], '', 'Choose an earlier date')
    const after = selectField('Later check-in', [], '', 'Choose a later date')
    const controls = node('div', undefined, 'hm-insights-fields')
    const result = node('div', undefined, 'stack hm-insights-pair-result')
    result.setAttribute('aria-live', 'polite')
    if (eventField) controls.append(control(eventField))
    if (metrics.length > 1 || metrics[0] !== metric) controls.append(control(topic))
    if (angle) controls.append(control(angle))
    controls.append(control(before), control(after))
    section.append(node('p', routine
      ? 'Choose photos from opposite sides of the event date. The comparison can show a visible difference around that date.'
      : 'Choose the same angle on two dates to see the photos and any saved readings.', 'hint'), controls, result)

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
          (isEarlier ? session.date < event.date : session.date > event.date))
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
        'Hair was not equally dry, or it was not noted. Look at the photos before you trust a difference.', 'hint'))
      if (manual) {
        const { first, second } = manual
        const ordered = METRIC_BY_ID[topicId].kind === 'ordinal'
        const percent = [first, second].map(item => measuredPercent(item.metric, item.measure))
        const difference = ordered ? ' · ' + (second.value - first.value) + ' levels' : ''
        result.append(node('p', 'Your readings · ' + reading(first) + ' → ' + reading(second) + difference))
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
        context.map(event => EVENT_NAMES[event.type] + ' (' + dateText(event.date) + ')').join(', '), 'hint'))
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

  function trendRows(metric, points, paired = false, scale = 0, labels = new Map()) {
    const el = node('ul', undefined, 'hm-insights-trend')
    for (const entry of points) {
      const row = node('li')
      const topic = METRIC_BY_ID[entry.metric]
      const title = node('span', pointCaption(entry), 'hm-insights-point-date')
      const description = node('span', labels.get(entry) ?? reading(entry, paired), 'hm-insights-point-value')
      const condition = !paired && topic.source === 'photo' && entry.frames[0] ? ' · ' + conditions[entry.frames[0].condition] : ''
      const clarification = entry.clarifiedCondition ? ' · ' + conditions[entry.clarifiedCondition] + ' (your answer)' : ''
      const measurement = entry.measure && !entry.unit ? ' · ' + measuredPercent(entry.metric, entry.measure) + '%' : ''
      const quality = paired && entry.comparability === 'limited' ? ' · Limited comparison' : ''
      const source = node('span', (entry.unit === 'pp' ? GRID_FEATURE[entry.metric] ? 'My dot count' : 'My size ratio' : readingSource(entry)) + measurement + condition + clarification + quality, 'hm-insights-point-source')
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
    // Differences between two personal ratings count as comparisons too.
    const comparisons = new Map(paired ? chartSeries(range, metric.id).flatMap(({ points }) =>
      points.map(({ entry, value }) => [entry, entry.unit ? pairedLabel(entry, value) : reading(entry, true)])) : [])
    const points = (paired ? [...comparisons.keys()].sort((a, b) => a.session.date.localeCompare(b.session.date))
      : range.entries.filter(item => item.metric === metric.id))
      .filter(item => item.view === selectedView).reverse()
    const chosen = points.slice(0, visible)
    const scale = metric.kind === 'length' ? points.reduce((max, item) => Math.max(max, item.value), 0) : 0
    const section = node('section', undefined, 'hm-insights-series')
    if (points.length) {
      section.append(heading(paired ? 'Comparisons' : 'Readings', 'h3'))
      if (metric.kind === 'ordinal' || paired) {
        section.append(node('p', paired
          ? 'Each row compares two photos. Select one to see them.'
          : 'The highlighted mark shows the level from 1 to 5. Select a row for details.', 'hint'))
      }
      if (metric.kind === 'length' && scale > 0) {
        section.append(node('p', 'Measurement bars start at 0 cm and share the same scale.', 'hint'))
      }
      section.append(trendRows(metric, chosen, paired, scale, comparisons))
      if (chosen.length < points.length) section.append(button('Show older entries', () => {
        const firstNew = visible
        visible += 6
        render()
        const next = body.querySelectorAll('.hm-insights-point')[firstNew]
        next?.focus()
      }))
    } else section.append(node('p', paired
      ? 'No comparisons for this angle in the selected period.'
      : allChanges.some(item => item.view === selectedView) ? 'No ratings of single photos yet. Your saved AI comparisons are below.'
        : 'No readings for this selection.'))

    if (!paired) {
      const photoCount = selectedView ? range.sessions.filter(session => session.photos[selectedView]).length : 0
      const recorded = new Set(points.filter(hasValue).map(point => point.session.id)).size
      const dateCount = new Set(points.filter(hasValue).map(point => point.session.date)).size
      const usablePairs = allChanges.filter(item => item.view === selectedView)
      const coverage = [recorded + ' of ' + range.sessions.length + ' check-ins with a reading']
      if (metric.source === 'photo') coverage.push(photoCount + ' with this angle')
      if (dateCount < 2) coverage.push('Record on two different dates to see a trend')
      section.append(node('p', coverage.join(' · '), 'hint'))
      if (usablePairs.length) {
        const saved = details('Saved AI comparisons (' + usablePairs.length + ')',
          trendRows(metric, [...usablePairs].reverse(), true))
        saved.open = !points.length
        section.append(saved)
      }
    }
    if (metric.kind === 'length') {
      const interval = latestLengthInterval(range.entries, data.events, selectedView)
      const settings = 'Use the same section of hair and measuring method across dates.'
      section.append(node('p', settings, 'hint'))
      if (interval) {
        const { first, second, difference, cuts, monthly } = interval
        const signed = value => (value > 0 ? '+' : '') + number(value)
        section.append(node('p', 'Last interval · ' + dateText(first.session.date) + ' → ' + dateText(second.session.date) +
          ' · ' + signed(difference) + ' cm' + (monthly === null ? '' : ', about ' + signed(monthly) + ' cm a month') +
          (cuts.length ? ' · Haircut in between' : '')))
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
    const title = heading(charted ? topicName(metric.id) + ' readings' : topicName(metric.id))
    title.dataset.insightsFocus = 'metric-detail'
    const tracked = ids.includes(metric.id)
    const toggle = button(tracked ? 'Hide from Trends' : 'Show on Trends', async () => {
      if (saving) return
      toggle.disabled = true
      await save(next => {
        next.prefs.favorites = tracked ? ids.filter(id => id !== metric.id) : [...ids, metric.id]
      }, tracked ? 'Topic hidden. Its readings are kept.' : 'Topic added to Trends.', 'toggle-topic')
      toggle.disabled = false
    }, 'quiet', 'toggle-topic')
    toggle.disabled = tracked && ids.length === 1
    header.append(title, toggle, button('Close', () => closeDetail(metric.id), 'quiet'))
    section.append(header)

    if (metric.id === '33') {
      section.append(pairReview(metric, view))
      return section
    }

    const views = availableViews(metric)
    if (!views.includes(view)) {
      const evidence = [...range.entries, ...range.changes]
        .filter(item => views.includes(item.view) && (item.metric === metric.id || matchingTopics(metric).includes(item.metric)))
      const first = metric.kind === 'change' && chartSeries(range, metric.id).find(item => views.includes(item.view)) ||
        (evidence.find(hasValue) ?? evidence[0])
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
    const earlier = (isTopic(metric.id) ? topicOf(metric.id).also : []).filter(id => readings.get(id) || recordedCount(id))
    if (earlier.length) {
      const scales = node('div', undefined, 'hm-insights-series')
      scales.append(heading('Also recorded', 'h3'),
        node('p', 'These entries keep their own name and scale, so they are not joined with the ones above.', 'hint'),
        list(earlier.map(id => button(topicName(id) + ' · ' + countLabel(readings.get(id) || recordedCount(id), METRIC_BY_ID[id].kind === 'change' ? 'comparison' : 'reading'),
          () => openTopic(id), 'hm-insights-link'))))
      section.append(scales)
    }
    const outside = readings.get(metric.id) && !readingCount(range, metric.id)
    if (outside && months) section.append(button('Show all dates', () => {
      months = steps = 0
      render('metric-detail')
    }))
    const shown = chartSeries(range, metric.id).find(item => item.usable && item.view === view)
    if (shown && charted) {
      const help = details('How to read this chart')
      help.append(node('p', explain(detailGroup?.id === metric.id && detailGroup.view === view ? detailGroup : shown), 'hint'))
      if (shown.kind !== 'category') help.append(node('p', 'Swipe or drag long charts. Select a reading for details.', 'hint'))
      section.append(help)
    }
    if (metric.kind === 'change') {
      section.append(pairReview(metric, view))
    } else {
      // A scale that is no longer offered only takes new entries where it is followed.
      const offered = isTopic(metric.id) || tracked
      const reviewed = reviewScales([metric.id]).length > 0
      const actions = node('div', undefined, 'row hm-insights-detail-actions')
      const manualAvailable = metric.source !== 'photo' || data.sessions.some(session => canRecord(metric, view, session))
      // A charted topic already has its Add button on the card above.
      if (manualAvailable && offered && !charted) actions.append(button('Add a reading', () => editObservation(metric, view), 'primary'))
      if (metric.source === 'photo') {
        const withAngle = range.sessions.filter(session => session.photos[view])
        if (withAngle.length && offered) {
          const latest = withAngle.at(-1)
          if (reviewed) actions.append(button('Review ' + sessionName(latest) + ' with AI', () =>
            openSelection(ctx, rendered, 'ai', [latest], [view], { metrics: [metric.id] })))
          if (!journal.draft && latest.date === today()) {
            actions.append(button('Retake ' + viewName(view), () => ctx.go('capture',
              latest.date === today() ? { editId: latest.id, view } : { view }), 'quiet'))
          }
        }
      }
      if (metric.source === 'photo' && offered) {
        const label = journal.draft ? 'Resume check-in' : 'Add a photo · ' + viewName(view)
        actions.append(button(label, () => ctx.go('capture', captureOptions(view))))
      }
      section.append(actions)
      if (metric.source === 'photo' && range.sessions.filter(session => session.photos[view]).length > 1) {
        const pair = details('Compare two dates')
        pair.firstChild.dataset.insightsFocus = 'pair-review'
        pair.append(pairReview(metric, view))
        section.append(pair)
      }
    }
    return section
  }

  function openTopic(id, angle, selected) {
    opened = true
    detailGroup = selected
    metricId = id
    view = angle
    visible = 6
    render('metric-detail', true)
  }

  function closeDetail(id) {
    metricId = detailGroup = undefined
    render(body.querySelectorAll('.tr-card').length && ids.includes(id) ? 'open-' + id :
      isTopic(id) || topicOf(id) ? 'more-topics' : 'earlier-topics')
  }

  function monthlyPanel() {
    const section = details('Month by month')
    section.classList.add('hm-insights-month')
    section.firstChild.dataset.insightsFocus = 'monthly-review'
    const header = node('div', undefined, 'hm-insights-heading')
    const available = [...new Set([...data.sessions, ...data.events].map(({ date }) => date.slice(0, 7)))].sort().reverse()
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
    section.append(header, content)
    renderMonth(content)
    return section
  }

  function renderMonth(section) {
    const { sessions, days, angles, photoCount, events, entries, changes } = monthlyReview(data, reviewMonth)
    const views = [...angles.keys()]
    const summary = [...(sessions.length ? [countLabel(sessions.length, 'check-in'), countLabel(days, 'day'),
      countLabel(photoCount, 'photo')] : []), countLabel(events.length, 'event')]
    const activity = node('p', summary.join(' · '))
    activity.setAttribute('role', 'status')
    section.replaceChildren(activity)
    if (days === 1) section.append(node('p', 'One date recorded. A trend needs photos or entries from different dates.', 'hint'))
    const actions = node('div', undefined, 'row')
    if (sessions.length) actions.append(button(sessions.length > 1 ? 'Compare month' : 'View photos',
      () => openSelection(ctx, rendered, 'compare', sessions, views)))
    actions.append(button('Add event', () => editEvent(null, '', reviewMonth)))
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
    if (sessions.length) section.append(sources)

    if (events.length) {
      const context = details('Events · ' + [...new Set(events.map(event => EVENT_NAMES[event.type]))].join(', '))
      context.firstChild.dataset.insightsFocus = 'month-events'
      context.append(list(events.toReversed().map(event => {
        const row = node('div', undefined, 'hm-insights-heading')
        const selected = event.session
        const edit = button('', () => editEvent(event, '', reviewMonth), 'hm-insights-link')
        edit.append(node('strong', EVENT_NAMES[event.type] + ' · ' + dateText(event.date)))
        if (event.note) edit.append(node('small', event.note))
        row.append(edit)
        if (event.date === selected.date) row.append(button('View photos', () =>
          openSelection(ctx, rendered, 'compare', [selected], Object.keys(selected.photos))))
        return row
      })))
      context.append(node('p', 'Events show timing. Photos alone cannot establish a cause.', 'hint'))
      section.append(context)
    }

    if (entries.length || changes.length) {
      const observations = details('Readings and comparisons (' + (entries.length + changes.length) + ')')
      observations.firstChild.dataset.insightsFocus = 'month-observations'
      observations.append(list([...entries, ...changes].sort((a, b) => b.session.date.localeCompare(a.session.date)).map(item => {
        const link = button('', () => showEntry(item), 'hm-insights-link')
        // For a change the topic comes second, so "less" is never read as less of the topic.
        const paired = item.frames.length === 2
        link.append(node('strong', (paired ? '' : entryName(item) + ' · ') + reading(item, paired)),
          node('small', (paired ? entryName(item) + ' · ' : '') + pointCaption(item) + ' · ' + viewName(item.view) + ' · ' + readingSource(item)))
        return link
      })))
      section.append(observations)
    }
  }

  function setDates(span, from, to) {
    detailGroup = undefined
    // Keep the newest period if it holds all dates being viewed. Otherwise a
    // new length ends where they end.
    const oldest = data.sessions[0]?.date ?? max
    const viewed = end < oldest ? oldest : end
    const newest = span > 0 && periodAt({ months: span, max }, 0)
    months = span
    steps = 0
    custom = span < 0 ? { from, to } : undefined
    anchor = newest && viewed < max && start < newest.start ? viewed : undefined
    visible = 6
    render('range-' + span)
  }

  const hasOlder = () => [...data.sessions, ...data.events].some(({ date }) => date < start)
  const hasNewer = () => steps > 0 || [...data.sessions, ...data.events].some(({ date }) => date > end)
  function shift(amount) {
    if (!months || !(amount > 0 ? hasOlder() : hasNewer())) return
    detailGroup = undefined
    steps += amount
    visible = 6
    render(amount > 0 ? 'prev-period' : 'next-period')
    const count = range.sessions.length
    announcer.textContent = periodText(start, end) + ' · ' + countLabel(count, 'check-in')
  }

  function customize() {
    customizeCharts({ ids, offered: [...new Set([...TOPICS.map(({ id }) => id), ...ids, ...older().map(({ id }) => id)])], demo: ctx.demo, popup,
      save: (order, error) => save(next => { next.prefs.favorites = order }, 'Topics saved.', 'customize', error),
    })
  }

  function cards(charted) {
    const offsets = new Map([...body.querySelectorAll('.tr-bars')].map(plot => [plot.dataset.series, plot.scrollLeft]))
    const actions = {
      offsets, start, end, viewNames, viewName, sessionName, frameName, canRecord,
      detail: openTopic, close: closeDetail,
      // Only a reading that this chart could compare makes a longer period worth choosing.
      more: (id, group) => (chartSeries(data, id).find(item => item.view === group.view && item.key === group.key)?.points.length ?? 0) > group.points.length,
      showEntry, refresh: render, add: editObservation, edit: editObservation,
      unrecorded: (id, angle) => unrecordedSessions(id, angle).length, conditions: editConditions,
      openCategory(label, matches) {
        popup(label, list(matches.toReversed().map(point =>
          button(sessionName(point.entry.session), () => showEntry(point.entry), 'hm-insights-link'))))
      },
    }
    return charted.flatMap(id => {
      const opened = id === metricId
      const card = trendCard({ id, range, choices, opened, actions })
      return opened ? [card, detailPanel(METRIC_BY_ID[id], true)] : [card]
    })
  }

  function pendingPanel() {
    const draft = unsavedDraft()
    const waiting = draft?.observations?.filter(item => METRIC_BY_ID[item.metric].source !== 'photo') ?? []
    if (!waiting.length) return
    const section = node('section', undefined, 'panel tr-pending')
    const title = heading('Noted ' + (draft.date === today() ? 'today' : dateText(draft.date)))
    title.dataset.insightsFocus = 'pending'
    section.append(title)
    for (const item of waiting) {
      const metric = METRIC_BY_ID[item.metric]
      const row = node('div', undefined, 'hm-insights-heading')
      row.append(node('p', topicName(metric.id) + (item.view ? ' · ' + viewName(item.view) : '')), node('strong', reading(item)))
      // An older draft belongs to Capture, where its date can change too.
      if (draft.date === today() && !data.sessions.some(({ date }) => date === draft.date)) {
        const edit = button('Edit', () => editObservation(metric, item.view, { update: true }), 'quiet')
        edit.setAttribute('aria-label', 'Edit · ' + topicName(metric.id))
        row.append(edit)
      }
      section.append(row)
    }
    section.append(node('p', 'Kept in your draft check-in. Add a photo and save to put it in your charts.', 'hint'),
      button(Object.keys(draft.photos).length ? 'Finish check-in' : 'Add a photo', () => ctx.go('capture'), 'primary'))
    return section
  }

  // Offer a topic that today's draft does not hold yet.
  function nextNote() {
    const noted = new Set(unsavedDraft()?.observations?.map(item => item.metric))
    return METRIC_BY_ID[['32', '21', '23'].find(id => !noted.has(id)) ?? '32']
  }

  function firstSteps(pending) {
    const section = node('section', undefined, 'panel tr-first')
    section.append(heading('See how your hair changes'),
      node('p', 'Your charts start with your first photo. Add one from the same angle every few weeks.'),
      node('p', 'After that, you can add haircuts, new products and other events on their real dates, even without a photo that day.', 'hint'))
    const actions = node('div', undefined, 'row')
    if (!pending) actions.append(button(journal.draft ? 'Resume check-in' : 'Add a photo', () => ctx.go('capture'), 'primary'))
    actions.append(button(pending ? 'Add another reading' : 'Note today’s length', () =>
      editObservation(nextNote(), '', { pick: !!pending }), undefined, 'add-reading'))
    section.append(actions)
    return section
  }

  // Topics with readings that are not on the page, so nothing recorded gets lost.
  const older = () => METRICS.filter(({ id }) => !isTopic(id) && !ids.includes(id) && recordedCount(id))
  // Change topics are results. They count only where a saved review holds one.
  function recordedCount(id) {
    if (METRIC_BY_ID[id].kind !== 'change') return readings.get(id)
    return [...data.entries, ...data.changes].filter(item => item.metric === id).length
  }

  // What a topic is about, and which photo a first entry needs.
  function purpose(id) {
    const metric = METRIC_BY_ID[id]
    const missing = metric.source === 'photo' && !data.sessions.some(({ photos }) => metric.views.some(view => photos[view]))
    return [purposes[id], missing && 'Needs a ' + viewName(metric.views[0]) + ' photo.'].filter(Boolean).join(' ')
  }

  function topicBrowser() {
    const row = (id, note) => {
      const link = button('', () => openTopic(id), 'hm-insights-link', 'topic-' + id)
      const count = recordedCount(id)
      link.append(node('span', topicName(id)))
      if (count) link.append(node('small', countLabel(count, METRIC_BY_ID[id].kind === 'change' ? 'comparison' : 'reading') + (note ? ' · ' + note : '')))
      else if (purpose(id)) link.append(node('small', purpose(id)))
      if (metricId === id) link.setAttribute('aria-current', 'true')
      return link
    }
    const section = (title, key, links) => {
      const browser = details(title)
      browser.firstChild.dataset.insightsFocus = key
      const topics = list(links)
      topics.classList.add('hm-insights-topic-list')
      browser.append(topics)
      return browser
    }
    const others = TOPICS.filter(({ id }) => !ids.includes(id))
    const merged = older().filter(({ id }) => topicOf(id))
    const cut = older().filter(({ id }) => !topicOf(id))
    const more = [...others.map(({ id }) => row(id)), ...merged.map(({ id }) => row(id, 'now part of ' + topicOf(id).name))]
    const recorded = others.filter(({ id }) => readings.get(id)).length + merged.length
    return [
      ...(more.length ? [section('More topics (' + more.length + ')' + (recorded ? ' · ' + recorded + ' with readings' : ''), 'more-topics', more)] : []),
      ...(cut.length ? [section('Earlier topics (' + cut.length + ')', 'earlier-topics', cut.map(({ id }) => row(id)))] : []),
    ]
  }

  function journalExtras() {
    const events = details('Haircuts and other events' + (range.events.length ? ' (' + range.events.length + ')' : ''))
    const reports = details('Saved AI reviews' + (data.reports.length ? ' (' + data.reports.length + ')' : ''))
    events.firstChild.dataset.insightsFocus = 'context-events'
    reports.firstChild.dataset.insightsFocus = 'saved-reviews'
    if (range.events.length) events.append(list([...range.events].reverse().map(event => {
      const link = button('', () => editEvent(event), 'hm-insights-link')
      link.append(node('strong', EVENT_NAMES[event.type] + ' · ' + dateText(event.date)))
      if (event.note) link.append(node('small', event.note))
      return link
    })))
    else events.append(node('p', 'No events in this date range.'))
    events.append(button('Add event', () => editEvent(null)))
    if (data.events.some(event => event.type === 'routine')) events.append(button('Before and after a routine change', () => openTopic('33')))
    if (data.reports.length) reports.append(list(data.reports.map(report => {
      const link = button('', () => showReport(report), 'hm-insights-link')
      link.append(node('strong', reportTitle(report)),
        node('small', 'Saved ' + createdLabel(report.created) + ' · ' + report.photoIds.length + (report.photoIds.length === 1 ? ' photo' : ' photos') +
          (evidenceFor(report).some(frame => frame.archived) ? ' · Earlier photo versions' : '')))
      return link
    })))
    else reports.append(node('p', 'No saved reviews yet.'))
    reports.append(button('New AI review', () => ctx.go('ai')))
    const extras = [events, reports]
    if (data.history.length) {
      const history = details('Earlier photos (' + data.history.length + ')')
      history.firstChild.dataset.insightsFocus = 'photo-history'
      history.append(list(data.history.map(frame =>
        button(viewName(frame.view) + ' · ' + dateText(frame.date), () => showHistory(frame), 'hm-insights-link'))))
      extras.push(history)
    }
    return extras
  }

  function render(key, scroll = false) {
    const sections = rendered ? openSections() : kept?.sections ?? []
    ctx.onBack?.(opened && metricId ? () => closeDetail(metricId) : null)
    reload()
    const pending = pendingPanel()
    const recorded = [...readings.values()].some(Boolean)
    const charted = ids.filter(id => hasChart(range, id))
    const elsewhere = ids.filter(id => !charted.includes(id) && hasChart(data, id))
    // A review of flakes has a card under that name already.
    const started = new Set([...charted, ...elsewhere].filter(id => resultName(id) !== topicName(id)).map(id => topicOf(id).id))
    const unstarted = ids.filter(id => !hasChart(data, id) && !started.has(id))

    const title = node('div', undefined, 'tr-title')
    title.append(heading('Trends', 'h1'))
    if (data.sessions.length) {
      title.append(button('Customize', customize, 'tr-custom', 'customize'),
        button('Add a reading', () => editObservation(METRIC_BY_ID[ids.find(id => METRIC_BY_ID[id].kind !== 'change') ?? '32'],
          undefined, { pick: true }), 'primary', 'add-reading'))
    }
    const parts = [title]
    if (recorded) parts.push(dateToolbar({ start, end, max, months, older: hasOlder(), newer: hasNewer(),
      shift, popup, close: () => dialog.close(), setDates }))
    if (pending) parts.push(pending)
    if (!data.sessions.length) parts.push(firstSteps(pending))
    parts.push(...cards(charted))
    if (elsewhere.length) {
      const empty = node('section', undefined, 'panel tr-elsewhere')
      empty.append(node('p', charted.length ? 'No readings in this period for ' + elsewhere.map(id => topicName(id)).join(', ') + '.'
        : 'No readings from ' + periodText(start, end) + '.'), button('Show all dates', () => setDates(0)))
      parts.push(empty)
    }
    if (data.sessions.length) {
      if (unstarted.length) parts.push(starterTopics({ ids: unstarted, purpose, first: !recorded, chosen: !!journal.prefs.favorites?.length, detail: openTopic,
        add: metric => editObservation(metric) }))
      parts.push(...topicBrowser())
      if (metricId && !charted.includes(metricId)) parts.push(detailPanel(METRIC_BY_ID[metricId], false))
      parts.push(monthlyPanel(), ...journalExtras())
    }
    body.replaceChildren(...parts)
    for (const el of body.querySelectorAll('summary[data-insights-focus]')) {
      if (sections.includes(el.dataset.insightsFocus) || key === el.dataset.insightsFocus) el.parentElement.open = true
    }
    const focused = key && focusKey(key)
    if (scroll) body.querySelector('.hm-insights-detail')?.scrollIntoView({ block: 'start' })
    else if (key) focused.scrollIntoView({ block: key.startsWith('chart-') ? 'start' : 'nearest' })
  }

  render()
  if (ctx.options?.customize && data.sessions.length) customize()
  else if (!kept && METRIC_BY_ID[initial]) {
    const first = [...body.querySelectorAll('[data-insights-focus]')].find(el => el.dataset.insightsFocus === 'chart-' + initial)
    if (first) first.scrollIntoView({ block: 'start' })
    else {
      openTopic(initial, ctx.options.view)
      opened = false
      ctx.onBack?.(null)
    }
  }
  return () => {
    dialogTrigger = undefined
    if (dialog.open) dialog.close()
    resetDialog()
  }
}
