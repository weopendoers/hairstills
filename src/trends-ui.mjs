import { METRIC_BY_ID, comparedFeature, GRID_FEATURE, DISTANCE_FEATURE } from './metrics.mjs'
import { chartSeries, conditions, chartSummary, changeLabel, dateText, number, pairedLabel, readingLabel } from './trends.mjs'
import { EVENT_NAMES, reading } from './insights-data.mjs'
import { topicName } from './topics.mjs'
import { button as plainButton, element as node } from './ui.mjs'

export { node }

export function button(text, onClick, classes, key) {
  const el = plainButton(text, onClick, classes)
  if (key) el.dataset.insightsFocus = key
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
const ranges = [[1, '1M', '1 month'], [3, '3M', '3 months'], [6, '6M', '6 months'], [12, '1Y', '1 year'],
  [0, 'All', 'All dates'], [-1, 'Custom', 'Custom dates']]

function labeledButton(label, icon, action, key) {
  const control = button(icon, action, 'quiet', key)
  control.setAttribute('aria-label', label)
  control.title = label
  return control
}

export const periodText = (start, end) => start === end ? dateText(end) : dateText(start) + ' – ' + dateText(end)

export function dateToolbar({ start, end, max, months, older, newer, popup, close, setDates, shift }) {
  const bar = node('div', undefined, 'tr-toolbar')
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
        warning.textContent = 'Choose a start date on or before the end date, up to ' + dateText(max) + '.'
        return
      }
      close()
      setDates(-1, from.value, to.value)
    })
    popup('Date range', form)
  }

  const span = months > 0 ? ranges.find(([value]) => value === months)[2].replace(/^1 /, '') : 'period'
  if (months) {
    const previous = labeledButton('Previous ' + span, '‹', () => shift(1), 'prev-period')
    previous.disabled = !older
    dates.append(previous)
  }
  dates.append(button(periodText(start, end), chooseDates, 'quiet', 'pick-dates'))
  if (months) {
    const next = labeledButton('Next ' + span, '›', () => shift(-1), 'next-period')
    next.disabled = !newer
    dates.append(next)
  }
  for (const [value, label, name] of ranges) {
    const filter = button(label, value === -1 ? chooseDates : () => setDates(value), 'quiet', 'range-' + value)
    filter.setAttribute('aria-pressed', String(months === value))
    filter.title = name
    buttons.append(filter)
  }
  bar.append(dates, buttons)
  return bar
}

export function customizeCharts({ ids, offered, demo, popup, save }) {
  const order = [...ids]
  const content = node('div', undefined, 'stack')
  const rows = node('div', undefined, 'tr-order')
  const warning = node('p', '', 'problem')
  warning.setAttribute('role', 'alert')
  const apply = button('Save topics', async () => {
    apply.disabled = true
    await save([...order], text => { warning.textContent = text })
    apply.disabled = false
  }, 'primary')
  content.append(node('p', 'Choose the topics to follow on Trends and Overview. Readings for other topics are kept.' +
    (demo ? ' Sample changes last until you exit.' : '')), rows, warning, apply)
  function rebuild(focus, direction) {
    rows.replaceChildren()
    let target
    order.forEach((id, index) => {
      const line = node('div', undefined, 'tr-order-row')
      const name = topicName(id)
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
    const add = selectField('Add topic', offered.filter(id => !order.includes(id)).map(id => [id, topicName(id)]), '', '+ Add topic')
    add.select.disabled = offered.every(id => order.includes(id))
    add.select.setAttribute('aria-label', 'Add topic')
    add.select.addEventListener('change', () => {
      if (!add.select.value || order.includes(add.select.value)) return
      order.push(add.select.value)
      rebuild(order.at(-1), -1)
    })
    rows.append(add.select)
    if (focus) (target?.disabled ? add.select : target).focus()
  }
  rebuild()
  popup('Customize topics', content)
}

const placeText = ({ value, name }) => number(value) + ' cm under ' + name

// `others` holds my ratings of the same angle under another hair condition.
// They stay visible in a lighter tone, so a saved rating never seems lost.
// `elsewhere` holds what a date has for this topic under another area.
function graph(series, range, actions, others, elsewhere) {
  const { points, kind, id } = series
  const chart = node('div', undefined, 'tr-plot')
  chart.setAttribute('role', 'group')
  chart.setAttribute('aria-label', topicName(id) + ' chart')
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
    // Multiples of four keep the axis in whole centimeters.
    kind === 'percent' ? 100 : Math.max(4, Math.ceil(Math.max(...points.map(p => p.value ?? 0)) / 4) * 4)
  const axis = node('div', undefined, 'tr-axis')
  const middle = kind === 'ordinal' ? [5, 4, 3, 2, 1, 0] : paired ? ['+' + top, '+' + top / 2, '0', '−' + top / 2, '−' + top] : [top, top * .75, top / 2, top * .25, 0]
  for (const label of middle) axis.append(node('small', String(label)))
  const plot = node('div', undefined, 'tr-bars')
  const bySession = new Map(points.map(point => [point.entry.session.id, point]))
  const slots = paired ? points.map(p => [p.entry.session, p]) :
    range.sessions.map(s => [s, bySession.get(s.id)])
  // Up to nine check-ins fit side by side on a phone, so nothing hides off screen.
  if (slots.length <= 9) plot.classList.add('tr-fit')
  const crossesYears = range.sessions[0]?.date.slice(0, 4) !== range.sessions.at(-1)?.date.slice(0, 4)
  // Each event day without a check-in gets its own line between its neighbors.
  const eventSessions = new Set()
  const eventsBefore = new Map()
  const eventsAfter = new Set()
  if (!paired) for (const { date, session } of range.events) {
    const sameDate = session.date === date && slots.some(([{ id }]) => id === session.id) ? session
      : range.sessions.find(item => item.date === date)
    const next = range.sessions.find(item => item.date > date)
    if (sameDate) eventSessions.add(sameDate.id)
    else if (next) eventsBefore.set(next.id, (eventsBefore.get(next.id) ?? new Set()).add(date))
    else eventsAfter.add(date)
  }
  const sameDay = new Map()
  let ordinal = 1
  range.sessions.forEach((session, i) => {
    ordinal = range.sessions[i - 1]?.date === session.date ? ordinal + 1 : 1
    if (ordinal > 1 || range.sessions[i + 1]?.date === session.date) sameDay.set(session.id, ordinal)
  })
  // Slots are evenly spaced. Within the gap between two bars, a line follows its date.
  // Before the first bar and after the last one, only the order is known.
  function eventLines(column, days, before, after) {
    const dates = [...days]
    dates.forEach((date, index) => {
      const share = before && after ? (Date.parse(date) - Date.parse(before)) / (Date.parse(after) - Date.parse(before))
        : (index + 1) / (dates.length + 1)
      const line = node('span', undefined, 'tr-event-line')
      line.style.setProperty('--at', (!before ? share * 22 : !after ? 78 + share * 22 : (share - 0.5) * 44) + '%')
      column.append(line)
    })
  }
  let previous
  for (const [session, point] of slots) {
    const other = point ? undefined : others.get(session.id)
    const { entry, value } = point ?? other ?? {}
    const valid = value != null
    // An empty place always says why, so it never looks like a missing reading.
    const noPhoto = !entry && metric.source === 'photo' && !session.photos[series.view]
    const gap = entry ? 'Unclear' : noPhoto ? 'No photo' : 'Not rated'
    const label = !valid ? gap : (paired && value > 0 ? '+' : '') + number(value) +
      (kind === 'percent' ? '%' : '')
    const canFill = !entry && manual && (kind === 'ordinal' || !series.condition || series.condition === session.condition) &&
      actions.canRecord(metric, series.view, session)
    const placed = canFill ? elsewhere.get(session.id) : undefined
    const action = button('', () => {
      if (entry) actions.showEntry(entry)
      else if (canFill) actions.edit(metric, series.view, { fixedSession: session, requireMeasure: kind === 'percent' })
    }, 'tr-column')
    action.disabled = !entry && !canFill
    const description = valid ? paired ? pairedLabel(entry, value) : kind === 'length' ? label + ' cm' :
      kind === 'percent' ? label + (GRID_FEATURE[id] ? ' of the dots' : ' size ratio') : 'Level ' + value + ' of 5 · ' + reading(entry) : entry ? 'Insufficient evidence' : canFill ? 'Add reading' + (placed ? ' · ' + placed.map(placeText).join(', ') : '') : noPhoto ? 'No ' + actions.viewName(series.view) + ' photo on this date' : 'No reading'
    const separate = other ? ' · ' + conditions[session.condition] + ', not compared' : ''
    const dates = paired ? entry.frames.map(actions.frameName).join(' to ') : actions.sessionName(session)
    action.setAttribute('aria-label', dates + ' · ' + description + separate)
    const area = node('span', undefined, 'tr-area')
    const height = !valid ? 0 : Math.abs(value) / top * (paired ? 50 : 100)
    const base = paired ? value < 0 ? 50 - height : 50 : 0
    const bar = node('span', undefined, 'tr-bar')
    if (other) action.classList.add('tr-other')
    if (valid) {
      bar.style.setProperty('--height', height + '%')
      bar.style.setProperty('--base', base + '%')
      if (value < 0) bar.classList.add('tr-negative')
      area.append(bar)
    }
    const text = node('strong', placed ? 'Other area' : canFill ? '+ Add' : label, canFill ? 'tr-add' : valid ? '' : 'tr-gap')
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
    if (eventsBefore.has(session.id)) eventLines(action, eventsBefore.get(session.id), previous?.date, session.date)
    if (session === slots.at(-1)[0]) eventLines(action, eventsAfter, session.date)
    previous = session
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
  // Says how many dates are out of sight on either side, and brings them in.
  const reach = node('div', undefined, 'tr-reach')
  const step = direction => () => plot.scrollBy({ left: direction * plot.clientWidth,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  const earlier = button('', step(-1), 'quiet'), later = button('', step(1), 'quiet')
  reach.hidden = true
  reach.append(earlier, later)
  const dates = n => n + (n === 1 ? ' date' : ' dates')
  function count() {
    const hidden = plot.scrollWidth - plot.clientWidth
    reach.hidden = !(hidden > 4)
    if (reach.hidden) return
    const width = plot.scrollWidth / slots.length
    const before = Math.round(plot.scrollLeft / width), after = Math.round((hidden - plot.scrollLeft) / width)
    earlier.textContent = before ? '‹ ' + dates(before) + ' earlier' : 'First date'
    later.textContent = after ? dates(after) + ' later ›' : 'Latest date'
    earlier.disabled = !before
    later.disabled = !after
  }
  plot.addEventListener('scroll', count)
  if (globalThis.ResizeObserver) new ResizeObserver(count).observe(plot)
  // Start at the newest reading. Newer dates without one would look like an empty chart.
  const newest = plot.children[slots.findLastIndex(([session, point]) => point?.value != null || others.has(session.id))]
  queueMicrotask(() => {
    plot.scrollLeft = offset ?? (newest ? newest.offsetLeft - plot.offsetLeft + newest.offsetWidth - plot.clientWidth : plot.scrollWidth)
    count()
  })
  return [reach, chart]
}

export function explain(series) {
  const { kind, id, condition } = series
  if (condition === 'unknown' && !['change', 'category'].includes(kind))
    return 'No change is shown because it was not recorded whether hair was dry, damp or wet.'
  if (kind === 'percent') return (GRID_FEATURE[id] ? 'Marked dots out of 25 in the center of each photo.' :
    DISTANCE_FEATURE[id].join(' divided by ') + ', as a percentage.') + ' Match framing across dates.'
  if (kind === 'length') return 'Measure the same section each time. Cuts and styling can affect length.'
  if (series.unit) return 'Each bar shows the difference between two of your readings, in ' +
    (series.unit === 'pp' ? 'percentage points.' : 'steps on a scale of 1 to 5.') +
    ' A bar above the line means more ' + comparedFeature(series.points[0].entry.metric) + '.' +
    (id === '33' ? ' It compares the nearest dates on either side of the routine change. Timing alone cannot establish cause.' : '')
  if (kind === 'change') return 'Each bar compares ' + comparedFeature(series.points[0].entry.metric) + ' in two photos. −2 less, −1 possibly less, 0 similar, +1 possibly more, +2 more. Only matched pairs with adequate evidence receive scores.'
  if (kind === 'category') return 'How often you chose each description. Select one to see its dates.'
  return 'A scale from 1 to 5. ' + METRIC_BY_ID[id].labels.map((label, i) => (i + 1) + ' · ' + label).join(' / ')
}

// A card always has readings to show. Topics without any are offered as
// starting points instead of empty charts.
export function trendCard({ id, range, choices, opened, actions }) {
  const metric = METRIC_BY_ID[id]
  const series = chartSeries(range, id).filter(item => item.usable)
  const selected = choices.get(id) ?? {}
  const views = [...new Set(series.map(item => item.view))]
  const view = views.includes(selected.view) ? selected.view : series[0].view
  const available = series.filter(item => item.view === view)
  const group = available.find(item => item.key === selected.key) ?? available[0]
  const summary = chartSummary(group)
  const card = node('section', undefined, 'panel tr-card')
  const { name } = summary
  card.setAttribute('aria-label', name === topicName(id) ? name : name + ' · ' + topicName(id))
  const header = node('div', undefined, 'tr-card-head')
  const title = node('h2', name)
  title.tabIndex = -1
  title.dataset.insightsFocus = 'chart-' + id
  header.append(title)
  if (metric.kind !== 'change') {
    const add = button('+ Add', () => actions.add(metric, view), 'quiet', 'add-' + id)
    add.setAttribute('aria-label', 'Add a reading · ' + topicName(metric.id))
    header.append(add)
  }
  const headline = node('div', undefined, 'tr-headline')
  headline.append(node('strong', summary.latest))
  const change = changeLabel(summary)
  if (change) headline.append(node('span', change))
  card.append(header, headline, node('p', readingLabel(summary, actions.viewNames), 'tr-caption'))
  const missing = group.kind === 'change' ? 0 : actions.unrecorded(id, view)
  if (group.kind !== 'change' && (!change || missing)) card.append(node('p', group.condition === 'unknown'
    ? missing === 1 && group.points.length === 1 && !actions.more(id, group) ? 'Record whether hair was dry, damp or wet, so a later photo can be compared.' : 'No change is shown because it was not recorded whether hair was dry, damp or wet.' :
    missing ? 'Ratings that do not say if hair was dry or wet have their own chart.' :
    actions.more(id, group) ? 'One comparable reading in this period. Choose a longer period to see a change.' : 'Add this reading to a check-in on another date to see a change.', 'hint'))

  if (missing) card.append(button('Say if hair was dry or wet', () => actions.conditions(metric, view), 'tr-newer', 'condition-' + id))

  const controls = node('div', undefined, 'tr-controls')
  function pick(name, key, options, value, choose) {
    const picker = selectField(name + ' for ' + topicName(metric.id), options, value)
    picker.select.setAttribute('aria-label', picker.name)
    picker.select.dataset.insightsFocus = key + '-' + id
    picker.select.addEventListener('change', () => {
      choices.set(id, choose(picker.select.value))
      actions.refresh(key + '-' + id)
    })
    controls.append(picker.select)
  }
  if (views.length > 1) pick(metric.kind === 'length' ? 'Area' : 'Angle', 'angle',
    views.map(item => [item, actions.viewName(item)]), view, value => ({ view: value }))
  if (available.length > 1) pick('Readings', 'source',
    available.map(item => [item.key, item.source]), group.key, value => ({ view, key: value }))
  if (controls.children.length) card.append(controls)
  // The fullest series leads. Point out a later reading kept in another one.
  const newer = available.filter(item => item.kind !== 'change' && item.latestDate > group.latestDate)
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate))[0]
  // The lighter bar and the hint above already cover a missing condition.
  if (newer && group.kind !== 'change' && !(missing && newer.condition === 'unknown')) {
    const latest = chartSummary(newer)
    card.append(button('Newer reading: ' + latest.latest + ' · ' + dateText(latest.date) + ' · ' + newer.source, () => {
      choices.set(id, { view, key: newer.key })
      actions.refresh('chart-' + id)
    }, 'tr-newer'))
  }

  const others = new Map(group.kind !== 'ordinal' || group.about.model ? [] : available
    .filter(item => item !== group && item.kind === 'ordinal' && !item.points[0].entry.report)
    .flatMap(item => item.points.filter(point => point.value !== null).map(point => [point.entry.session.id, point])))
  for (const { entry } of group.points) others.delete(entry.session.id)

  // A length belongs to one area. Say where a date has one instead of only offering to add it.
  const elsewhere = new Map()
  if (group.kind === 'length') {
    const here = new Set(group.points.map(({ entry }) => entry.session.id))
    for (const { metric: topic, view: area, value, session } of range.entries) {
      if (topic !== id || area === view || value === null || here.has(session.id)) continue
      elsewhere.set(session.id, [...elsewhere.get(session.id) ?? [], { value, name: actions.viewName(area) }])
    }
  }

  // One comparison is already stated in full above. A lone bar adds nothing.
  if (group.kind !== 'change' || group.points.length > 1) card.append(...[graph(group, range, actions, others, elsewhere)].flat())
  if (elsewhere.size) {
    const dates = range.sessions.filter(session => elsewhere.has(session.id))
    card.append(node('p', dates.length > 2 ? 'Some dates have a length for another area. Choose it under Area to see it.' :
      dates.map(session => shortDate(session.date) + ' has ' + elsewhere.get(session.id).map(placeText).join(' and ') + '.').join(' ') +
      ' Lengths of different areas are not compared.', 'tr-legend tr-legend-plain'))
  }
  const marked = group.kind === 'category' || group.kind === 'change' ? [] : range.events
  if (marked.length) {
    const days = [...new Set(marked.map(event => event.date))]
    card.append(node('p', days.length > 2 ? 'Dots mark events. Open Haircuts and other events for their dates.' : days.map(date =>
      shortDate(date) + ': ' + marked.filter(event => event.date === date).map(event => EVENT_NAMES[event.type].toLowerCase()).join(', ')).join(' · '), 'tr-legend'))
  }
  if (marked.length && group.kind === 'length') card.append(node('p', 'Bars are evenly spaced, so gaps do not show how much time passed.', 'tr-legend tr-legend-plain'))
  if (others.size) card.append(node('p', 'Lighter bars are from drier or wetter hair, or do not say, and are not part of the change.', 'tr-legend tr-legend-plain'))
  const open = button(opened ? 'Hide readings' : metric.kind === 'change' ? 'Compare dates' : 'View readings',
    () => opened ? actions.close(id) : actions.detail(id, view, group), 'quiet tr-open', 'open-' + id)
  open.setAttribute('aria-expanded', String(opened))
  card.append(open)
  return card
}

export const purposes = {
  '32': 'Measure the same section each time.',
  '02': 'How much scalp shows through from above.',
  '04': 'How wide the line of scalp at your part looks.',
  '10': 'How well hair covers the crown.',
  '08': 'How far the hairline sets back at each temple.',
  '16': 'How many gray or white strands show.',
  '19': 'How many split tips show in a close-up.',
  '21': 'How dry your hair feels, or how much frizz shows.',
  '23': 'How much flakes bother you.',
  '24': 'How much redness shows on the scalp.',
}

export function starterTopics({ ids, purpose, first, chosen, add, detail }) {
  const section = node('section', undefined, 'panel tr-starters')
  section.append(node('h2', first ? 'Start with one topic' : chosen ? 'Your topics without a chart yet' : 'Also worth tracking'))
  const rows = node('ul', undefined, 'hm-insights-list')
  for (const id of ids) {
    const metric = METRIC_BY_ID[id]
    const row = node('li', undefined, 'tr-starter')
    const text = node('div')
    text.append(node('strong', topicName(metric.id)))
    if (purpose(id)) text.append(node('small', purpose(id)))
    const start = metric.kind === 'change' ? button('Compare', () => detail(id), 'quiet', 'open-' + id)
      : button('+ Add', () => add(metric), 'quiet', 'add-' + id)
    start.setAttribute('aria-label', start.textContent.replace('+ Add', 'Add a reading') + ' · ' + topicName(metric.id))
    row.append(text, start)
    rows.append(row)
  }
  section.append(rows)
  return section
}
