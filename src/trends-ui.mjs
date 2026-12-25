import { METRICS, METRIC_BY_ID, GRID_FEATURE, DISTANCE_FEATURE } from './metrics.mjs'
import { chartSeries, chartSummary, number, pairedLabel } from './trends.mjs'
import { EVENT_NAMES, reading } from './insights-data.mjs'

export function node(tag, text, classes) {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (classes) el.className = classes
  return el
}

export function button(text, onClick, classes, key) {
  const el = node('button', text, classes)
  el.type = 'button'
  if (key) el.dataset.insightsFocus = key
  el.addEventListener('click', onClick)
  return el
}

export function selectField(name, choices, value = '', empty) {
  const select = node('select')
  const options = empty === undefined ? choices : [['', empty], ...choices]
  for (const [id, label] of options) {
    const option = node('option', label)
    option.value = id
    select.append(option)
  }
  select.value = value
  return { select, field: node('label', undefined, 'hm-insights-field'), name }
}

export function control(field) {
  field.field.append(node('span', field.name), field.select)
  return field.field
}

const displayDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const shortDate = date => displayDate.format(Date.parse(date))
const ranges = [[1, '1M'], [3, '3M'], [6, '6M'], [12, '1Y'], [0, 'All'], [-1, 'Custom']]

function labeledButton(label, icon, action, key) {
  const control = button(icon, action, 'quiet', key)
  control.setAttribute('aria-label', label)
  control.title = label
  return control
}

export function dateToolbar({ start, end, max, months, popup, close, setDates, shift, customize }) {
  const bar = node('div', undefined, 'tr-toolbar')
  const title = node('div', undefined, 'row')
  const heading = node('h1', 'Trends')
  heading.tabIndex = -1
  title.append(heading, button('Customize', customize, 'tr-custom', 'customize'))
  const dates = node('div', undefined, 'tr-dates')
  const buttons = node('div', undefined, 'tr-period')
  buttons.setAttribute('role', 'group')
  buttons.setAttribute('aria-label', 'Trend date range')
  function chooseDates() {
    const form = node('form', undefined, 'stack')
    const dateField = (title, value) => {
      const field = node('label', undefined, 'hm-insights-field')
      const input = node('input')
      Object.assign(input, { type: 'date', value, max, required: true, min: '0001-01-01' })
      field.append(node('span', title), input)
      form.append(field)
      return input
    }
    const from = dateField('Start date', start)
    const to = dateField('End date', end)
    const warning = node('p', '', 'problem')
    warning.setAttribute('role', 'alert')
    const apply = node('button', 'Apply dates', 'primary')
    apply.type = 'submit'
    form.append(warning, apply)
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (!from.value || !to.value || from.value > to.value || to.value > max) {
        warning.textContent = 'Choose a start date on or before the end date, up to ' + max + '.'
        return
      }
      close()
      setDates(-1, from.value, to.value)
    })
    popup('Date range', form)
  }

  const previous = labeledButton('One day earlier', '‹', () => shift(-1), 'prev-day')
  const next = labeledButton('One day later', '›', () => shift(1), 'next-day')
  previous.disabled = !months || start <= '0001-01-01'
  next.disabled = !months || end >= max
  const period = start === end ? shortDate(end) + ', ' + end.slice(0, 4) :
    shortDate(start) + (start.slice(0, 4) === end.slice(0, 4) ? '' : ', ' + start.slice(0, 4)) +
      ' – ' + shortDate(end) + ', ' + end.slice(0, 4)
  dates.append(previous, button(period, chooseDates, 'quiet', 'pick-dates'), next)
  for (const [span, label] of ranges) {
    const filter = button(label, span === -1 ? chooseDates : () => setDates(span), 'quiet', 'range-' + span)
    filter.setAttribute('aria-pressed', String(months === span))
    buttons.append(filter)
  }
  bar.append(title, dates, buttons)
  return bar
}

function metricOptions(ids) {
  return METRICS.filter(m => !ids.includes(m.id)).map(m => [m.id, m.name])
}

export function customizeCharts({ ids, demo, popup, save }) {
  const order = [...ids]
  const content = node('div', undefined, 'stack')
  const rows = node('div', undefined, 'tr-order')
  const warning = node('p', '', 'problem')
  warning.setAttribute('role', 'alert')
  const apply = button('Save charts', async () => {
    apply.disabled = true
    await save([...order], text => { warning.textContent = text })
    apply.disabled = false
  }, 'primary')
  content.append(node('p', 'Add and reorder the charts on Trends and Overview.' +
    (demo ? ' Sample changes last until you exit.' : '')), rows, warning, apply)
  function rebuild(focus, direction) {
    rows.replaceChildren()
    let target
    order.forEach((id, index) => {
      const line = node('div', undefined, 'tr-order-row')
      const name = METRIC_BY_ID[id].name
      const move = by => {
        order.splice(index, 1)
        order.splice(index + by, 0, id)
        rebuild(id, by)
      }
      const up = labeledButton('Move ' + name + ' up', '↑', () => move(-1))
      const down = labeledButton('Move ' + name + ' down', '↓', () => move(1))
      const remove = labeledButton('Remove ' + name, '×', () => {
        order.splice(index, 1)
        rebuild(order[index] ?? order.at(-1))
      })
      up.disabled = !index
      down.disabled = index === order.length - 1
      remove.disabled = order.length === 1
      if (id === focus) target = direction < 0 && index > 0 || down.disabled ? up : down
      line.append(node('strong', name), up, down, remove)
      rows.append(line)
    })
    const add = selectField('Add metric', metricOptions(order), '', '+ Add metric')
    add.select.disabled = order.length === METRICS.length
    add.select.setAttribute('aria-label', 'Add metric')
    add.select.addEventListener('change', () => {
      if (!add.select.value || order.includes(add.select.value)) return
      order.push(add.select.value)
      rebuild(order.at(-1), -1)
    })
    rows.append(add.select)
    if (focus) (target?.disabled ? add.select : target).focus()
  }
  rebuild()
  popup('Customize Trends', content)
}

function statistics(summary) {
  const row = node('div', undefined, 'tr-stats')
  const paired = summary.kind === 'change'
  const category = summary.kind === 'category'
  function stat(label, value) {
    const cell = node('div')
    cell.append(node('small', label), node('strong', value))
    row.append(cell)
  }
  stat(paired ? 'Latest pair' : 'Latest', summary.latest)
  stat(category ? 'Frequency' : paired ? 'Direction' : 'Change', summary.change)
  stat(paired ? 'Rated pairs' : 'Check-ins', summary.coverage)
  return row
}

function graph(series, range, actions) {
  const { points, kind, id } = series
  const chart = node('div', undefined, 'tr-plot')
  chart.setAttribute('role', 'group')
  chart.setAttribute('aria-label', METRIC_BY_ID[id].name + ' chart')
  if (kind === 'category') {
    chart.classList.add('tr-categories')
    const valid = points.filter(point => point.value !== null)
    METRIC_BY_ID[id].labels.forEach((label, value) => {
      const matches = valid.filter(point => point.value === value)
      if (!matches.length) return
      const line = button('', () => actions.openCategory(label, matches), 'tr-category')
      const ratio = Math.round(matches.length / valid.length * 100)
      const track = node('span', undefined, 'tr-category-track')
      track.style.setProperty('--share', ratio + '%')
      line.append(node('span', label), track, node('strong', matches.length + ' · ' + ratio + '%'))
      chart.append(line)
    })
    return chart
  }
  const paired = kind === 'change'
  const manual = !paired && !points[0].entry.report
  const metric = METRIC_BY_ID[id]
  const top = kind === 'ordinal' ? 5 : paired ? series.unit === 'levels' ? 4 : series.unit === 'pp'
    ? points.reduce((limit, point) => Math.max(limit, Math.ceil(Math.abs(point.value))), 1) : 2 :
    points.reduce((max, p) => Math.max(max, Math.ceil(p.value ?? 0)), kind === 'percent' ? 100 : 1)
  const axis = node('div', undefined, 'tr-axis')
  const middle = kind === 'ordinal' ? [5, 4, 3, 2, 1, 0] : paired ? ['+' + top, '+' + top / 2, '0', '−' + top / 2, '−' + top] : [top, top * .75, top / 2, top * .25, 0]
  for (const label of middle) axis.append(node('small', String(label)))
  const plot = node('div', undefined, 'tr-bars')
  const bySession = new Map(points.map(point => [point.entry.session.id, point]))
  const slots = paired ? points.map(p => [p.entry.session, p]) :
    range.sessions.map(s => [s, bySession.get(s.id)])
  const crossesYears = range.sessions[0]?.date.slice(0, 4) !== range.sessions.at(-1)?.date.slice(0, 4)
  const eventSessions = new Set(range.events.map(event => event.session.id))
  const sameDay = new Map()
  let ordinal = 1
  range.sessions.forEach((session, i) => {
    ordinal = range.sessions[i - 1]?.date === session.date ? ordinal + 1 : 1
    if (ordinal > 1 || range.sessions[i + 1]?.date === session.date) sameDay.set(session.id, ordinal)
  })
  for (const [session, point] of slots) {
    const { entry, value } = point ?? {}
    const valid = value != null
    const label = !valid ? '—' : (paired && value > 0 ? '+' : '') + number(value) +
      (kind === 'percent' ? '%' : '')
    const canFill = !entry && manual && (!series.condition || series.condition === session.condition) &&
      actions.canRecord(metric, series.view, session)
    const action = button('', () => {
      if (entry) actions.showEntry(entry)
      else if (canFill) actions.edit(metric, series.view, { fixedSession: session, requireMeasure: kind === 'percent' })
    }, 'tr-column')
    action.disabled = !entry && !canFill
    const unit = !valid ? '' : kind === 'length' ? 'cm' : kind === 'percent' ? GRID_FEATURE[id] ? 'grid sample' : 'landmark ratio' :
      paired ? pairedLabel(entry) : reading(entry)
    const description = valid ? label + ' ' + unit : entry ? 'Insufficient evidence' : canFill ? 'Add reading' : 'No reading'
    const dates = paired ? entry.frames.map(actions.frameName).join(' to ') : actions.sessionName(session)
    action.setAttribute('aria-label', dates + ' · ' + description)
    const area = node('span', undefined, 'tr-area')
    const height = !valid ? 0 : Math.abs(value) / top * (paired ? 50 : 100)
    const base = paired ? value < 0 ? 50 - height : 50 : 0
    const bar = node('span', undefined, 'tr-bar')
    if (valid) {
      bar.style.setProperty('--height', height + '%')
      bar.style.setProperty('--base', base + '%')
      if (value < 0) bar.classList.add('tr-negative')
      area.append(bar)
    }
    const text = node('strong', canFill ? '+ Add' : label, canFill ? 'tr-add' : '')
    text.style.setProperty('--position', (base + height) + '%')
    area.append(text)
    const tick = node('span', undefined, 'tr-tick')
    for (const [index, item] of (paired ? entry.frames : [session]).entries()) {
      const line = node('span', (index ? '→ ' : '') + shortDate(item.date))
      const checkIn = sameDay.get(paired ? item.sessionId : item.id)
      const detail = [crossesYears && item.date.slice(0, 4), checkIn && '#' + checkIn].filter(Boolean)
      if (detail.length) line.append(node('span', detail.join(' · '), 'tr-date-detail'))
      tick.append(line)
    }
    if (eventSessions.has(session.id)) tick.classList.add('tr-mark')
    action.append(area, tick)
    plot.append(action)
  }
  chart.style.setProperty('--step', 100 / (middle.length - 1) + '%')
  chart.append(axis, plot)
  // Keep horizontal scrolling local to a long chart. A mouse drag supplements
  // touch or trackpad scrolling. Only suppress the click after a real drag.
  let origin, dragged = false
  plot.addEventListener('pointerdown', event => {
    dragged = false
    if (event.pointerType !== 'mouse' || event.button !== 0 || plot.scrollWidth <= plot.clientWidth) return
    origin = { x: event.clientX, left: plot.scrollLeft }
  })
  plot.addEventListener('pointermove', event => {
    if (!origin || !event.buttons || !dragged && Math.abs(origin.x - event.clientX) < 6) return
    if (!dragged) {
      plot.setPointerCapture(event.pointerId)
      plot.style.scrollSnapType = 'none'
    }
    dragged = true
    plot.scrollLeft = origin.left + origin.x - event.clientX
  })
  function finishDrag() {
    origin = undefined
    if (dragged) plot.style.scrollSnapType = ''
  }
  plot.addEventListener('pointerup', finishDrag)
  plot.addEventListener('pointercancel', finishDrag)
  plot.addEventListener('lostpointercapture', finishDrag)
  plot.addEventListener('click', event => {
    if (dragged && event.detail) event.stopPropagation()
    dragged = false
  }, true)
  // Rebuilding the page after a correction or history navigation should
  // return to the same columns. New series and date ranges start at the end.
  plot.dataset.series = JSON.stringify([id, series.key, actions.start, actions.end])
  const offset = actions.offsets.get(plot.dataset.series)
  queueMicrotask(() => { plot.scrollLeft = offset ?? plot.scrollWidth })
  return chart
}

function explain(series) {
  const { kind, id, condition } = series
  if (condition === 'unknown' && !['change', 'category'].includes(kind))
    return 'Hair condition was not recorded. Readings are shown without a change estimate.'
  if (kind === 'percent') return (GRID_FEATURE[id] ? 'Marked points in a 25-point sample of the center of each photo.' :
    DISTANCE_FEATURE[id].join(' divided by ') + ', as a percentage.') + ' Change is in percentage points (pp). Match framing across dates.'
  if (kind === 'length') return 'Measure the same section each time. Cuts and styling can affect length. Monthly rates use 30.44 days.'
  if (series.unit) return 'Each bar shows the difference between two manual readings, in ' +
    (series.unit === 'pp' ? 'percentage points.' : 'steps on the 1–5 scale.') +
    (id === '33' ? ' It compares the nearest dates on either side of this event. Timing alone cannot establish cause.' : '')
  if (kind === 'change') return 'Each bar compares two photos. −2 less, −1 possibly less, 0 similar, +1 possibly more, +2 more. Only matched pairs with adequate evidence receive scores.'
  if (kind === 'category') return 'Count and share of recorded check-ins in each category. Select a category to inspect the dates.'
  const labels = METRIC_BY_ID[id].labels
  return 'Descriptive scale from 1 (' + labels[0] + ') to 5 (' + labels.at(-1) + '). Change counts steps on this scale.'
}

export function trendCard({ id, ids, data, range, choices, actions }) {
  const metric = METRIC_BY_ID[id]
  const series = chartSeries(data, id)
  const selected = choices.get(id) ?? {}
  const visible = chartSeries(range, id)
  const views = [...new Set([...series.map(item => item.view), ...actions.views(metric)])]
  const fallback = views.includes('') ? '' : views.find(v => range.sessions.some(s => s.photos[v])) ?? views[0]
  const angle = selected.view ?? visible[0]?.view ?? series[0]?.view ?? fallback
  const available = series.filter(s => s.view === angle)
  const chosen = available.find(item => item.key === selected.key) ??
    visible.find(item => item.view === angle) ?? available[0]
  const group = chosen && visible.find(item => item.key === chosen.key)
  const eligible = session => actions.canRecord(metric, angle, session)
  const canEdit = range.sessions.some(eligible)
  const outsideRange = !canEdit && data.sessions.some(eligible)
  const card = node('section', undefined, 'panel tr-card')
  card.setAttribute('aria-label', metric.name)
  const header = node('div', undefined, 'hm-insights-heading')
  const title = node('h2')
  const open = () => actions.detail(id, angle, group)
  const name = button(metric.name, open, 'tr-name', 'chart-' + id)
  title.append(name)
  const change = selectField('Metric', metricOptions(ids), '', 'Change')
  change.select.disabled = ids.length === METRICS.length
  change.select.setAttribute('aria-label', 'Metric for ' + metric.name)
  change.select.dataset.insightsFocus = 'pick-' + id
  change.select.addEventListener('change', () => actions.replace(id, change.select.value))
  if (!change.select.disabled) header.append(title, change.select)
  else header.append(title)
  card.append(header)
  const controls = node('div', undefined, 'tr-controls')
  if (views.length > 1) {
    const picker = selectField('Angle for ' + metric.name, views.map(v => [v, actions.viewName(v)]), angle)
    picker.select.setAttribute('aria-label', picker.name)
    picker.select.dataset.insightsFocus = 'angle-' + id
    picker.select.addEventListener('change', () => {
      choices.set(id, { view: picker.select.value })
      actions.refresh('angle-' + id)
    })
    controls.append(picker.select)
  } else if (angle) controls.append(node('small', actions.viewName(angle)))
  if (available.length > 1) {
    const source = selectField('Source for ' + metric.name, available.map(s => [s.key, s.source]), chosen.key)
    source.select.setAttribute('aria-label', source.name)
    source.select.dataset.insightsFocus = 'source-' + id
    source.select.addEventListener('change', () => {
      choices.set(id, { view: angle, key: source.select.value })
      actions.refresh('source-' + id)
    })
    controls.append(source.select)
  } else if (chosen && chosen.kind !== 'change') controls.append(node('small', chosen.source))
  card.append(controls)
  if (group?.points.length) {
    const summary = chartSummary(group, range)
    card.append(statistics(summary))
    if (summary.date) {
      const label = (summary.previousDate ? actions.dateLabel(summary.previousDate) + ' → ' : '') +
        (group.kind === 'change' ? '' : actions.dateLabel(summary.date) + ' · ') + summary.caption
      card.append(node('p', label, 'tr-caption'))
    }
    if (group.kind === 'change') card.append(node('p', group.source, 'hint'))
    if (group.usable) {
      card.append(graph(group, range, actions))
      const hints = node('details', undefined, 'tr-help')
      hints.append(node('summary', 'How to read this chart'),
        node('p', 'Swipe or drag long charts. Select a reading for details. A dash marks a gap.', 'hint'),
        node('p', explain(group), 'hint'))
      if (group.kind === 'ordinal') {
        hints.append(node('p', metric.labels.map((label, i) => (i + 1) + ' · ' + label).join(' / '), 'hint'))
      }
      card.append(hints)
      if (group.kind !== 'change' && new Set(group.points.filter(p => p.value !== null).map(p => p.entry.session.date)).size < 2) {
        card.append(node('p', 'Add another date for this selection to see a trend.', 'hint'))
      }
    } else card.append(node('p', 'Insufficient evidence. Check the original readings and conditions below.'))
  } else if (chosen || outsideRange) {
    card.append(node('p', outsideRange ? 'Matching check-ins are outside this period.' :
      'No readings for this selection in this period.'), button('Show all dates', () => actions.all(id)))
  } else {
    const message = id === '33' ? 'Choose a routine event between two check-ins with matching photos.' :
      metric.kind === 'change' ? 'Compare matching photos from different dates to see a change.' :
      canEdit ? 'No readings yet. Record a value on a saved check-in.' :
      metric.source === 'photo' && angle?.startsWith('custom-') ? 'Choose a standard angle for manual readings.' :
      metric.source === 'photo' ? 'Save a check-in with a ' + actions.viewName(angle) + ' photo to record a value.' :
      'Save a check-in to record a value.'
    card.append(node('p', message))
  }
  if (range.events.length && group?.usable) {
    const events = node('div', undefined, 'tr-events')
    for (const event of range.events) events.append(button(EVENT_NAMES[event.type] + ' · ' + actions.sessionName(event.session),
      () => actions.event(event), 'quiet'))
    card.append(events)
  }
  const row = node('div', undefined, 'row tr-actions')
  row.append(button(metric.kind === 'change' ? 'Compare dates' : 'View readings', open, 'quiet'))
  if (canEdit) row.append(button('Record value', () => actions.edit(metric, angle, { condition: group?.condition }), 'quiet'))
  else if (metric.kind !== 'change' && !outsideRange && !angle?.startsWith('custom-')) {
    row.append(button(actions.draft ? 'Resume check-in' : 'Capture', () => actions.capture(angle), 'quiet'))
  }
  card.append(row)
  return card
}
