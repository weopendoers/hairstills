import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountInsights } from '../src/insights.mjs'
import { isTopic, topicName, topicOf } from '../src/topics.mjs'
import { METRICS, METRIC_BY_ID, comparedFeature } from '../src/metrics.mjs'
import { emptyJournal, today } from '../src/shared.mjs'
import { dateText } from '../src/trends.mjs'

class Element extends EventTarget {
  constructor(tag) {
    super()
    this.tag = tag
    this.children = []
    this.dataset = {}
    this.className = ''
    this.classList = {
      add: name => { this.className += ' ' + name },
      remove: name => { this.className = this.className.split(' ').filter(item => item !== name).join(' ') },
      toggle: (name, show) => show ? this.classList.add(name) : this.classList.remove(name),
    }
    this.style = { setProperty() {} }
  }

  get firstChild() { return this.children[0] }
  get lastChild() { return this.children.at(-1) }
  get options() { return this.children }
  append(...kids) { this.children.push(...kids); for (const child of kids) child.parentElement = this }
  replaceChildren(...kids) { this.children = []; this.append(...kids) }
  setAttribute(name, value) { this[name] = value }
  focus() { document.activeElement = this }
  scrollIntoView() {}
  showModal() { this.open = true }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }

  querySelectorAll(selector) {
    if (selector.startsWith('.hm-insights-disclosure')) {
      return find(this, item => item.tag === 'summary' && item.dataset.insightsFocus && item.parentElement.open)
    }
    if (selector === 'summary[data-insights-focus]') {
      return find(this, item => item.tag === 'summary' && item.dataset.insightsFocus)
    }
    if (selector === '[data-insights-focus]') return find(this, item => item.dataset.insightsFocus)
    if (selector.startsWith('.')) return find(this, item => item.className.split(' ').includes(selector.slice(1)))
    return find(this, item => item.tag === selector)
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] }
}

function find(root, match) {
  return [...(match(root) ? [root] : []), ...root.children.flatMap(child => find(child, match))]
}

const labeled = (root, tag, text) => find(root, item => item.tag === tag && item.textContent === text)[0]
function click(root, text) {
  const match = labeled(root, 'button', text)
  assert.ok(match, 'Expected button ' + text)
  assert.equal(Boolean(match.disabled), false)
  match.dispatchEvent(new Event('click'))
}

function choose(root, label, value) {
  const field = find(root, item => item.tag === 'label' && item.firstChild.textContent === label)[0]
  assert.ok(field, 'Expected field ' + label)
  const select = field.lastChild
  assert.ok(select.options.some(option => option.value === value))
  assert.equal(Boolean(select.disabled), false)
  select.value = value
  select.dispatchEvent(new Event('change'))
}

// A topic is a card with readings, or an entry under More topics.
const card = (root, name) => find(root, item => item['aria-label'] === name && item.tag === 'section')[0]
const openCard = (root, name) => click(card(root, name), card(root, name).querySelectorAll('button').at(-1).textContent)
const openMore = (root, name) => labeled(root, 'span', name).parentElement.dispatchEvent(new Event('click'))
const named = (root, name) => find(root, item => item['aria-label'] === name)[0]

function mountFixture(t, initial, options) {
  const root = new Element('main')
  const controller = new AbortController()
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { createElement: tag => new Element(tag), activeElement: root },
  })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'document', prior)
    else delete globalThis.document
  })
  let journal = initial
  const navigation = []
  const messages = []
  const cleanup = mountInsights(root, {
    demo: true, options, get: () => journal, signal: controller.signal,
    go: (page, options) => navigation.push([page, options]),
    notify: message => messages.push(message),
    async update(mutator) {
      const next = structuredClone(journal)
      mutator(next)
      journal = next
    },
  })
  t.after(() => { controller.abort(); cleanup() })

  return { root, journal: () => journal, navigation, messages }
}

test('Trends edits a sample measurement and scopes a routine review to the exact dates and angle', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32', '33']
  const dates = ['2026-01-08', '2026-04-09', '2026-07-08']
  journal.sessions = dates.map((date, index) => ({
    id: 'date-' + index, date, condition: index === 1 ? 'damp' : 'dry',
    created: Date.parse(date + 'T12:00:00Z'), notes: '',
    photos: { top: { id: 'top-' + index, blob: new Blob(['fictional'], { type: 'image/jpeg' }) } },
    observations: [{ metric: '32', view: '', value: 10 + index }],
    events: index === 1 ? [{ type: 'routine', note: 'Lighter styling' }] : [],
  }))
  journal.draft = structuredClone(journal.sessions[2])
  journal.draft.notes = 'Unsaved note in Capture'
  const { root, journal: current, navigation, messages } = mountFixture(t, journal)
  card(root, 'Hair length').querySelectorAll('.tr-column')[2].dispatchEvent(new Event('click'))
  click(root, 'Edit reading')
  const form = root.querySelector('form')
  assert.equal(form.querySelector('input').value, 12)
  form.querySelector('input').value = '13.5'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(current().sessions[2].observations, [{ metric: '32', view: '', value: 13.5 }])
  assert.deepEqual(current().draft.observations, current().sessions[2].observations)
  assert.equal(current().draft.notes, 'Unsaved note in Capture')
  assert.deepEqual(messages, ['Hair length saved for Jul 8, 2026: 13.5 cm.'])

  find(root, item => item.dataset.insightsFocus === 'open-33')[0].dispatchEvent(new Event('click'))
  choose(root, 'Routine event', '0')
  choose(root, 'Earlier check-in', 'date-0')
  choose(root, 'Later check-in', 'date-2')
  const picker = root.querySelector('.hm-insights-month').querySelector('select')
  picker.value = '2026-01'
  picker.dispatchEvent(new Event('change'))
  click(root, 'Prepare AI review')
  click(root, 'Ask in chat')
  assert.deepEqual(navigation, [['ai', {
    sessionIds: ['date-0', 'date-2'], views: ['top'], metrics: ['02'], baselineId: 'date-0',
  }], ['chat', { sessionIds: ['date-0', 'date-2'], views: ['top'] }]])
})

test('Trends shows custom-angle findings and discloses the moisture clarification', t => {
  const journal = emptyJournal()
  const custom = 'custom-11111111-1111-4111-8111-111111111111'
  const oldDate = new Date()
  oldDate.setDate(oldDate.getDate() - 7)
  const newDate = today()
  const photo = id => ({ id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) })
  journal.prefs.favorites = ['10']
  journal.prefs.custom = [{ id: custom, label: 'Crown detail' }]
  journal.sessions = [
    { id: 'old', date: today(oldDate), created: +oldDate, condition: 'dry', photos: { [custom]: photo('detail') } },
    { id: 'current', date: newDate, created: Date.now(), condition: 'unknown',
      photos: { crown: photo('crown'), [custom]: photo('detail-today') } },
  ]
  journal.reports = [{
    id: 'review', created: +oldDate, text: 'Fictional review', sessionIds: ['old', 'current'], photoIds: ['detail', 'detail-today'],
    findings: [
      { metric: '10', view: custom, value: 0, photoIds: ['detail'], comparability: 'single', uncertainty: 'low', issues: [] },
      { metric: '10', view: custom, value: 4, photoIds: ['detail', 'detail-today'], comparability: 'matched',
        uncertainty: 'low', issues: [], clarifiedCondition: 'dry' },
    ],
  }]
  const { root } = mountFixture(t, journal)
  openCard(root, 'Crown')
  choose(root, 'Angle', custom)
  assert.ok(labeled(root, 'span', 'Broad scalp exposure'))
  const change = labeled(root, 'span', 'More visible crown coverage')
  assert.ok(change)
  change.parentElement.dispatchEvent(new Event('click'))
  assert.ok(labeled(root, 'p', 'You answered for this review · Dry hair'))
})

test('Trends adds a missing angle to today’s check-in and never starts a second one', t => {
  const journal = emptyJournal()
  const custom = 'custom-11111111-1111-4111-8111-111111111111'
  const oldDate = new Date()
  oldDate.setDate(oldDate.getDate() - 7)
  journal.prefs.favorites = ['10']
  journal.prefs.custom = [{ id: custom, label: 'Crown detail' }]
  journal.sessions = [
    { id: 'old', date: today(oldDate), created: +oldDate, condition: 'dry', photos: { [custom]: { id: 'detail' } } },
    { id: 'current', date: today(), created: Date.now(), condition: 'dry', photos: { crown: { id: 'crown' } } },
  ]
  const { root, navigation } = mountFixture(t, journal, { metric: '10' })
  choose(root, 'Angle', custom)
  click(root, 'Add a photo · Crown detail')
  choose(root, 'Angle', 'crown')
  click(root, 'Retake Crown')
  assert.deepEqual(navigation, [
    ['capture', { editId: 'current', view: custom }],
    ['capture', { editId: 'current', view: 'crown' }],
  ])
})

test('monthly review scopes events, observations and missing angles to their original check-ins', async t => {
  const journal = emptyJournal()
  const custom = 'custom-11111111-1111-4111-8111-111111111111'
  journal.prefs.custom = [{ id: custom, label: 'Crown' }]
  const photo = id => ({ id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) })
  journal.sessions = [
    { id: 'first', date: '2026-02-12', created: 1, condition: 'dry', photos: { [custom]: photo('detail') } },
    { id: 'second', date: '2026-02-12', created: 2, condition: 'dry', photos: { crown: photo('crown') },
      events: [{ type: 'cut', note: 'Trim' }], observations: [{ metric: '10', view: 'crown', value: 0 }] },
    { id: 'third', date: '2026-03-03', created: 3, condition: 'wet', photos: { back: photo('back') } },
  ]
  const { root, journal: current, navigation } = mountFixture(t, journal)
  const month = () => root.querySelector('.hm-insights-month')
  const picker = month().querySelector('select')
  assert.equal(picker.value, '2026-03')
  assert.deepEqual(picker.options.map(item => item.value), ['2026-03', '2026-02'])
  picker.value = '2026-02'
  picker.dispatchEvent(new Event('change'))
  assert.ok(labeled(month(), 'p', '2 check-ins · 1 day · 2 photos · 1 event'))
  assert.ok(labeled(month(), 'strong', 'Haircut · Feb 12, 2026'))
  assert.equal(labeled(root, 'button', 'Ask in chat'), undefined)
  click(month(), 'Compare month')
  click(month(), 'Crown · Custom 1 · 1 of 2')
  click(month(), 'View photos')
  labeled(month(), 'strong', 'Crown · Broad scalp exposure').parentElement.dispatchEvent(new Event('click'))
  click(root, 'Open source photo')
  click(root, 'Close')
  const sessionIds = ['first', 'second']
  assert.deepEqual(navigation, [
    ['compare', { sessionIds, views: [custom, 'crown'] }],
    ['compare', { sessionIds, views: [custom] }],
    ['compare', { sessionIds: ['second'], views: ['crown'] }],
    ['compare', { sessionIds: ['second'], views: ['crown'], photoIds: ['crown'], photoSources: ['crown'] }],
  ])
  click(month(), 'Add event')
  const form = root.querySelector('form')
  assert.equal(form.querySelector('input').value, '2026-02-12')
  choose(form, 'Event', 'routine')
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(current().sessions[1].events, [{ type: 'cut', note: 'Trim' }, { type: 'routine', note: '' }])
  assert.ok(labeled(month(), 'p', '2 check-ins · 1 day · 2 photos · 2 events'))
  assert.equal(document.activeElement, month().querySelector('select'))
})

test('an empty journal offers one starting point and no charts, topics or dates', t => {
  const { root, navigation } = mountFixture(t, emptyJournal())
  assert.equal(root.querySelectorAll('section').length, 1)
  for (const name of ['.tr-card', '.tr-toolbar', '.hm-insights-month', '.tr-starters']) {
    assert.equal(root.querySelectorAll(name).length, 0, name)
  }
  assert.equal(root.querySelectorAll('details').length, 0)
  click(root, 'Add a photo')
  assert.deepEqual(navigation, [['capture', undefined]])
})

function findingJournal() {
  const journal = emptyJournal()
  const photo = id => ({ id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) })
  journal.sessions = ['a', 'b'].map((id, i) => ({
    id, date: '2026-06-0' + (i + 1), created: i, condition: 'dry',
    photos: { top: photo(id + '-top'), crown: photo(id + '-crown') },
  }))
  journal.reports = [{
    id: 'report', created: 3, sessionIds: ['a', 'b'], text: 'P3 and P4',
    photoIds: ['a-top', 'b-top', 'a-crown', 'b-crown'],
    findings: [{ metric: '10', view: 'crown', value: 2, comparability: 'matched',
      uncertainty: 'low', issues: [], photoIds: ['a-crown', 'b-crown'] }],
  }]
  return journal
}

function openFinding(root) {
  const month = root.querySelector('.hm-insights-month')
  labeled(month, 'strong', 'No clear difference').parentElement.dispatchEvent(new Event('click'))
}

test('a monthly finding keeps original report numbers without expanding its evidence subset', t => {
  const { root, navigation } = mountFixture(t, findingJournal())
  openFinding(root)
  assert.ok(labeled(root, 'strong', 'P3 · Crown · Jun 1, 2026'))
  assert.ok(labeled(root, 'strong', 'P4 · Crown · Jun 2, 2026'))
  click(root, 'Open in Compare')
  assert.deepEqual(navigation[0], ['compare', {
    sessionIds: ['a', 'b'], views: ['crown'], photoIds: ['a-crown', 'b-crown'],
    photoSources: ['a-crown', 'b-crown'], photoNumbers: { 'a-crown': 3, 'b-crown': 4 },
  }])
  click(root, 'Read saved review')
  click(root, 'Compare source photos')
  assert.deepEqual(navigation[1][1].photoNumbers, { 'a-top': 1, 'b-top': 2, 'a-crown': 3, 'b-crown': 4 })
})

test('a monthly finding cannot open only P4 after sync removes the P3 check-in and review', t => {
  const journal = findingJournal()
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  journal.sessions.shift()
  journal.reports = []
  click(root, 'Open in Compare')
  assert.deepEqual(navigation, [])
  assert.match(messages[0], /Refresh/)
  assert.equal(root.querySelector('dialog').open, false)
})

test('a finding rejects a replaced photo even when its ID and review are unchanged', t => {
  const journal = findingJournal()
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  journal.sessions[0].photos.crown.blob = new Blob(['replacement'])
  click(root, 'Open in Compare')
  assert.deepEqual(navigation, [])
  assert.match(messages[0], /Refresh/)
})

test('a saved review cannot open after deletion even if all photos remain', t => {
  const journal = findingJournal()
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  click(root, 'Read saved review')
  journal.reports = []
  click(root, 'Compare source photos')
  assert.deepEqual(navigation, [])
  assert.match(messages[0], /Refresh/)
})

test('a finding rejects changed P numbers in a same-ID review', t => {
  const journal = findingJournal()
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  journal.reports[0].photoIds.reverse()
  click(root, 'Open in Compare')
  assert.deepEqual(navigation, [])
  assert.match(messages[0], /Refresh/)
})

test('a saved review already missing a source cannot open a partial comparison', t => {
  const journal = findingJournal()
  delete journal.sessions[0].photos.top
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  click(root, 'Read saved review')
  click(root, 'Compare source photos')
  assert.deepEqual(navigation, [])
  assert.match(messages[0], /Refresh/)
})

test('a saved review keeps earlier versions and blocks a missing historical photo', t => {
  const journal = findingJournal()
  const first = journal.sessions[0]
  first.history = [{ view: 'top', photo: first.photos.top, date: first.date, condition: 'wet' }]
  first.photos.top = { id: 'retake', blob: new Blob(['new']) }
  const { root, navigation, messages } = mountFixture(t, journal)
  openFinding(root)
  click(root, 'Read saved review')
  click(root, 'Compare source photos')
  assert.deepEqual(navigation[0][1].photoIds, ['a-top', 'b-top', 'a-crown', 'b-crown'])
  first.history = []
  click(root, 'Compare source photos')
  assert.equal(navigation.length, 1)
  assert.match(messages[0], /Refresh/)
})

test('Trends rejects a renamed custom angle and changed same-ID Blob before handoff', t => {
  const journal = emptyJournal()
  const custom = 'custom-11111111-1111-4111-8111-111111111111'
  journal.prefs.custom = [{ id: custom, label: 'Left detail' }]
  journal.prefs.favorites = ['33']
  journal.sessions = ['first', 'event', 'last'].map((id, i) => ({
    id, date: '2026-05-0' + (i + 1), created: i, condition: 'dry',
    photos: { [custom]: { id: 'frame-' + id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) } },
    events: i === 1 ? [{ type: 'routine', note: '' }] : [],
  }))
  const { root, messages, navigation } = mountFixture(t, journal)
  find(root, item => item.dataset.insightsFocus === 'open-33')[0].dispatchEvent(new Event('click'))
  choose(root, 'Routine event', '0')
  choose(root, 'Matching angle', custom)
  choose(root, 'Earlier check-in', 'first')
  choose(root, 'Later check-in', 'last')
  journal.prefs.custom[0].label = 'Right detail'
  click(root, 'Prepare AI review')
  click(root, 'Ask in chat')
  click(root, 'Compare month')
  journal.prefs.custom[0].label = 'Left detail'
  journal.sessions[0].photos[custom].blob = new Blob(['fictional'], { type: 'image/jpeg' })
  click(root, 'Prepare AI review')
  click(root, 'Ask in chat')
  assert.deepEqual(navigation, [])
  assert.equal(messages.length, 5)
  assert.ok(messages.every(message => message.includes('Refresh')))
})

test('Trends opens exact chart dates, customizes and preserves order, picks custom dates and cancels changes', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32', '21']
  journal.sessions = ['2026-01-02', '2026-06-02', '2026-07-02'].map((date, i) => ({
    id: 'session-' + i, date, created: Date.parse(date), condition: 'dry',
    photos: { top: { id: 'top-' + i, blob: new Blob(['sample']) } },
    observations: [{ metric: '32', view: '', value: 11 + i }, { metric: '21', view: '', value: i }],
  }))
  const { root, journal: current, navigation } = mountFixture(t, journal)
  assert.equal(root.querySelector('h1').textContent, 'Trends')
  const plot = () => root.querySelector('.tr-bars')
  assert.equal(plot().children.length, 3)
  plot().children[0].dispatchEvent(new Event('click'))
  click(root, 'View check-in photos')
  assert.deepEqual(navigation[0], ['compare', { sessionIds: ['session-0'], views: ['top'] }])
  click(root, 'Close')
  click(root, 'Customize')
  const dialog = root.querySelector('dialog')
  const labeledButton = name => find(dialog, e => e['aria-label'] === name)[0]
  labeledButton('Move Dry or frizzy hair up').dispatchEvent(new Event('click'))
  click(root, 'Close')
  assert.deepEqual(current().prefs.favorites, ['32', '21'])
  click(root, 'Customize')
  labeledButton('Move Dry or frizzy hair up').dispatchEvent(new Event('click'))
  const add = labeledButton('Add topic')
  add.value = '16'
  add.dispatchEvent(new Event('change'))
  click(dialog, 'Save topics')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(current().prefs.favorites, ['21', '32', '16'])
  click(root, 'Custom')
  const form = dialog.querySelector('form')
  const [start, end] = form.querySelectorAll('input')
  start.value = '2026-06-02'
  end.value = '2026-01-02'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  assert.ok(dialog.open)
  end.value = '2026-07-02'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  assert.equal(dialog.open, false)
  assert.equal(plot().children.length, 2)
  click(root, 'All')
  assert.equal(plot().children.length, 3)
  click(root, '1M')
  assert.equal(plot().children.length, 2)
  assert.equal(labeled(root, 'button', '‹').disabled, false)
  click(root, '‹')
  // The month before holds no check-in, so the page says so instead of drawing empty charts.
  assert.equal(plot(), undefined)
  assert.ok(labeled(root, 'button', 'May 1, 2026 – Jun 1, 2026'))
  assert.ok(labeled(root, 'p', 'No readings from May 1, 2026 – Jun 1, 2026.'))
})

test('editing a manual grid is reversible and synchronizes only with an unchanged draft', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['02']
  const photo = { id: 'example', blob: new Blob(['fictional'], { type: 'image/jpeg' }) }
  journal.sessions = [{ id: 'session', date: '2026-06-01', created: 1, condition: 'dry', photos: { top: photo },
    observations: [{ metric: '02', view: 'top', value: 0, measure: { points: [] } }] }]
  journal.draft = structuredClone(journal.sessions[0])
  const { root, journal: current } = mountFixture(t, journal)
  root.querySelector('.tr-column').dispatchEvent(new Event('click'))
  click(root, 'Edit reading')
  const dialog = root.querySelector('dialog')
  const grid = dialog.querySelector('.tr-grid')
  assert.equal(grid.children.length, 25)
  assert.equal(grid.hidden, false)
  grid.children[1].dispatchEvent(new Event('click'))
  grid.children[3].dispatchEvent(new Event('click'))
  assert.ok(labeled(dialog, 'strong', '8% · 2 of 25 dots'))
  dialog.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(current().sessions[0].observations[0].measure, { points: [1, 3] })
  assert.deepEqual(current().draft.observations, current().sessions[0].observations)
  current().draft.observations[0].measure = { points: [7] }
  root.querySelector('.tr-column').dispatchEvent(new Event('click'))
  click(root, 'Edit reading')
  dialog.querySelector('.tr-grid').children[3].dispatchEvent(new Event('click'))
  dialog.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(dialog.open, true)
  assert.match(dialog.querySelector('.problem').textContent, /changes in Capture/)
  assert.deepEqual(current().sessions[0].observations[0].measure, { points: [1, 3] })
})

test('Trends respects the selected date window and uses the matching condition, angle and routine topic', t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['29', '33', '06']
  journal.sessions = ['2026-01-02', '2026-02-02', '2026-03-02', '2026-05-02'].map((date, i) => ({
    id: 'session-' + i, date, created: Date.parse(date), condition: i === 3 ? 'wet' : 'dry',
    photos: { front: { id: 'front-' + i, blob: new Blob(['front']) }, top: { id: 'top-' + i, blob: new Blob(['top']) } },
    observations: [{ metric: '06', view: 'front', value: i }],
    events: i === 1 ? [{ type: 'routine', note: 'Sample styling change' }] : [],
  }))
  const { root } = mountFixture(t, journal)
  const detail = () => root.querySelector('.hm-insights-detail')
  const selected = name => find(detail(), el => el.tag === 'label' && el.firstChild.textContent === name)[0].lastChild.value
  openCard(root, 'Change in coverage')
  assert.equal(selected('Angle'), 'front')
  assert.equal(selected('Topic'), '06')
  find(root, item => item.dataset.insightsFocus === 'open-33')[0].dispatchEvent(new Event('click'))
  assert.equal(selected('Routine event'), '0')
  assert.equal(selected('Topic'), '06')
  assert.equal(selected('Matching angle'), 'front')
  assert.equal(selected('Earlier check-in'), 'session-0')
  assert.equal(selected('Later check-in'), 'session-2')
  click(root, '1M')
  const volume = () => card(root, 'Volume')
  assert.ok(labeled(volume(), 'strong', 'Full'))
  click(root, 'Custom')
  const form = root.querySelector('form')
  const [start, end] = form.querySelectorAll('input')
  start.value = '2026-01-02'
  end.value = '2026-02-02'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  assert.ok(labeled(volume(), 'strong', 'A little volume'))
  click(volume(), '+ Add')
  const picker = root.querySelector('form').querySelector('select')
  assert.deepEqual(picker.options.map(opt => opt.value), ['', 'session-3', 'session-2', 'session-1', 'session-0'])
  // The newest photo is already rated, so nothing is preselected for replacement.
  assert.equal(picker.value, '')
})

test('topics move between Trends and More without losing readings, and the last topic stays', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32']
  journal.sessions = [{ id: 'a', date: '2026-02-03', created: 1, condition: 'dry', photos: { top: { id: 'top', blob: new Blob() } },
    observations: [{ metric: '32', view: '', value: 9 }, { metric: '02', view: 'top', value: 1 }] }]
  const { root, journal: current, messages } = mountFixture(t, journal)
  assert.ok(labeled(root, 'summary', 'More topics (9) · 1 with readings'))
  openCard(root, 'Hair length')
  assert.equal(labeled(root, 'button', 'Hide from Trends').disabled, true)
  openMore(root, 'Thinning')
  assert.ok(labeled(root, 'span', 'Small glimpses'))
  click(root, 'Show on Trends')
  await settle()
  assert.deepEqual(current().prefs.favorites, ['32', '02'])
  assert.equal(root.querySelectorAll('.tr-card').length, 2)
  click(root, 'Hide from Trends')
  await settle()
  assert.deepEqual(current().prefs.favorites, ['32'])
  assert.equal(root.querySelectorAll('.tr-card').length, 1)
  assert.equal(current().sessions[0].observations.length, 2)
  assert.deepEqual(messages, ['Topic added to Trends.', 'Topic hidden. Its readings are kept.'])
})

const settle = () => new Promise(resolve => setImmediate(resolve))
const submitForm = async form => {
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
}

test('a manual chart fills only eligible gaps on the exact same-day check-in and shows the corrected sample in history', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['02']
  journal.sessions = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id, date: i ? '2026-02-03' : '2026-01-03', created: i, condition: i === 3 ? 'wet' : 'dry',
    photos: { [i === 2 ? 'crown' : 'top']: { id, blob: new Blob(['sample']) } },
    events: i === 1 ? [{ type: 'cut', note: '' }] : [],
    observations: i === 0 ? [{ metric: '02', view: 'top', value: 2, measure: { points: [3] } }]
      : i === 1 ? [{ metric: '02', view: 'top', value: 0 }] : [],
  }))
  const { root, journal: current } = mountFixture(t, journal)
  const source = root.querySelector('.tr-controls').querySelectorAll('select').at(-1)
  source.value = source.options.find(o => o.textContent.includes('Dot count')).value
  source.dispatchEvent(new Event('change'))
  const columns = root.querySelectorAll('.tr-column')
  assert.equal(columns[1].disabled, false)
  assert.match(columns[1]['aria-label'], /Check-in 1.*Add/)
  assert.equal(columns[1].querySelector('.tr-date-detail').textContent, '#1')
  assert.equal(columns[2].querySelector('.tr-date-detail').textContent, '#2')
  assert.ok(columns[1].querySelector('.tr-mark'))
  assert.equal(columns[2].querySelector('.tr-mark'), undefined)
  assert.ok(columns[2].disabled && columns[3].disabled)
  columns[1].dispatchEvent(new Event('click'))
  const form = root.querySelector('form')
  const [date, level] = form.querySelectorAll('select')
  assert.equal(date.disabled, true)
  assert.equal(date.value, 'b')
  assert.equal(level.value, '0')
  await submitForm(form)
  assert.match(form.querySelector('.problem').textContent, /grid/)
  assert.equal(root.querySelector('dialog').open, true)
  const enable = form.querySelector('input')
  enable.checked = true
  enable.dispatchEvent(new Event('change'))
  form.querySelector('.tr-grid').children[5].dispatchEvent(new Event('click'))
  await submitForm(form)
  assert.deepEqual(current().sessions[1].observations, [{ metric: '02', view: 'top', value: 0, measure: { points: [5] } }])
  assert.deepEqual(current().sessions[0].observations[0].measure.points, [3])
  click(root, 'View readings')
  assert.match(root.querySelector('.hm-insights-point-source').textContent, /4%/)
  click(root, 'Hide readings')
  assert.equal(root.querySelector('.hm-insights-detail'), undefined)
  assert.equal(document.activeElement.dataset.insightsFocus, 'open-02')
})

test('topics without readings are short starting points and photo topics pick a check-in with the angle', t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32', '10', '04']
  journal.sessions = [
    { id: 'a', date: '2024-06-01', created: 1, condition: 'dry', photos: { crown: { id: 'c', blob: new Blob() } } },
    { id: 'b', date: '2026-06-01', created: 2, condition: 'dry', photos: { back: { id: 'b', blob: new Blob() } } },
  ]
  const { root, navigation } = mountFixture(t, journal)
  assert.equal(root.querySelectorAll('.tr-card').length, 0)
  assert.equal(root.querySelectorAll('.tr-starter').length, 3)
  named(root, 'Add a reading · Crown').dispatchEvent(new Event('click'))
  assert.equal(root.querySelector('form').querySelector('select').value, 'a')
  named(root, 'Add a reading · Part line').dispatchEvent(new Event('click'))
  click(root.querySelector('form'), 'Add a photo')
  assert.deepEqual(navigation, [['capture', { view: 'part' }]])
})

test('a reading for today waits in the draft, stays visible and never lands on an older check-in', async t => {
  const journal = findingJournal()
  journal.reports = []
  const { root, journal: current, messages } = mountFixture(t, journal)
  const before = structuredClone(journal.sessions.map(row => row.observations))
  named(root, 'Add a reading · Hair length').dispatchEvent(new Event('click'))
  let form = root.querySelector('form')
  assert.match(find(form, item => item.tag === 'option' && item.value === 'today')[0].textContent, /^Today, /)
  form.querySelector('input').value = '9999'
  await submitForm(form)
  assert.match(form.querySelector('.problem').textContent, /0 to 300 cm/)
  assert.equal(current().draft, null)
  form.querySelector('input').value = '14.5'
  await submitForm(form)
  assert.deepEqual(current().draft.observations, [{ metric: '32', view: '', value: 14.5 }])
  assert.equal(current().draft.date, today())
  assert.deepEqual(current().draft.photos, {})
  assert.deepEqual(current().sessions.map(row => row.observations), before)
  assert.deepEqual(messages, ['Hair length noted for ' + dateText(today()) + ': 14.5 cm.'])
  assert.ok(labeled(root.querySelector('.tr-pending'), 'strong', '14.5 cm'))
  assert.equal(document.activeElement.textContent, 'Noted today')

  named(root, 'Edit · Hair length').dispatchEvent(new Event('click'))
  form = root.querySelector('form')
  assert.equal(form.querySelector('input').value, 14.5)
  click(form, 'Remove reading')
  click(form, 'Remove reading')
  await settle()
  assert.equal(current().draft, null)
  assert.equal(root.querySelector('.tr-pending'), undefined)
})

test('an unfinished check-in from another day blocks today instead of choosing a different date', async t => {
  const journal = findingJournal()
  journal.draft = { id: 'open', date: '2026-06-04', created: 9, notes: 'Keep me', condition: 'dry', photos: {} }
  const { root, journal: current, navigation } = mountFixture(t, journal)
  named(root, 'Add a reading · Hair length').dispatchEvent(new Event('click'))
  const form = root.querySelector('form')
  assert.ok(find(form, item => /unfinished check-in from Jun 4, 2026/.test(item.textContent))[0])
  assert.equal(form.querySelectorAll('select').at(-1).value, '')
  form.querySelector('input').value = '14'
  await submitForm(form)
  assert.deepEqual(current().sessions, journal.sessions)
  assert.deepEqual(current().draft, journal.draft)
  click(form, 'Resume check-in')
  assert.deepEqual(navigation, [['capture', undefined]])
})

test('saving a reading opens the period and topic that show it', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32']
  journal.sessions = ['2024-02-01', '2026-02-01'].map((date, i) => ({ id: 's' + i, date, created: i, condition: 'dry',
    photos: { crown: { id: 'c' + i, blob: new Blob() } }, observations: [{ metric: '32', view: '', value: 8 + i }] }))
  const { root, journal: current } = mountFixture(t, journal)
  assert.equal(root.querySelectorAll('.tr-column').length, 1)
  click(root, 'Add a reading')
  choose(root, 'Topic', '10')
  choose(root, 'Check-in', 's0')
  const form = root.querySelector('form')
  choose(form, 'Description', '3')
  await submitForm(form)
  assert.deepEqual(current().sessions[0].observations.at(-1), { metric: '10', view: 'crown', value: 3 })
  const detail = root.querySelector('.hm-insights-detail')
  assert.ok(labeled(detail, 'span', 'Scalp visible at the whorl'))
  assert.equal(labeled(root, 'button', '›').disabled, false)
})

test('an event keeps the day it happened, moves to the nearest check-in and never saves out of sight', async t => {
  const journal = findingJournal()
  journal.reports = []
  journal.sessions[0].date = '2026-01-10'
  journal.sessions[1].date = '2026-06-02'
  const { root, journal: current, messages } = mountFixture(t, journal)
  const events = () => labeled(root, 'summary', 'Haircuts and other events (1)').parentElement
  const fill = async (day, note) => {
    const form = root.querySelector('form')
    form.querySelector('input').value = day
    choose(form, 'Event', 'routine')
    form.querySelector('textarea').value = note
    await submitForm(form)
  }
  click(labeled(root, 'summary', 'Haircuts and other events').parentElement, 'Add event')
  assert.equal(root.querySelector('form').querySelector('input').value, root.querySelector('form').querySelector('input').max)
  await fill('2026-02-01', 'New shampoo')
  const [{ note }] = current().sessions[0].events
  assert.equal(note, '2026-02-01\u2060 · New shampoo')
  assert.deepEqual(messages, ['Routine or product change saved for Feb 1, 2026.'])

  labeled(events(), 'strong', 'Routine or product change · Feb 1, 2026').parentElement.dispatchEvent(new Event('click'))
  assert.equal(root.querySelector('form').querySelector('textarea').value, 'New shampoo')
  await fill('2026-05-20', 'New shampoo')
  assert.deepEqual(current().sessions[0].events, [])
  assert.equal(current().sessions[1].events.length, 1)

  labeled(events(), 'strong', 'Routine or product change · May 20, 2026').parentElement.dispatchEvent(new Event('click'))
  await fill('2024-03-03', '')
  assert.ok(labeled(events(), 'strong', 'Routine or product change · Mar 3, 2024'))
  click(events(), 'Add event')
  await fill('2999-01-01', '')
  assert.ok(find(root, item => item.role === 'alert' && item.textContent.startsWith('Choose the day it happened')).length)
})

test('history distinguishes models for the same photos, with no manual recording on AI gaps', t => {
  const journal = findingJournal()
  journal.prefs.favorites = ['29', '10']
  const [a] = journal.reports
  a.model = 'A'
  const b = structuredClone(a)
  Object.assign(b, { id: 'second', model: 'B', created: 4 })
  b.findings[0].value = 4
  b.findings.push({ ...b.findings[0], photoIds: ['a-crown'], comparability: 'single' })
  journal.reports.push(b)
  const { root } = mountFixture(t, journal)
  const cards = root.querySelectorAll('.tr-card')
  assert.ok(cards[1].querySelectorAll('.tr-column')[1].disabled)
  openCard(root, 'Change in coverage')
  const detail = root.querySelector('.hm-insights-detail')
  const rows = detail.querySelectorAll('.hm-insights-point-source')
  assert.ok(rows.some(row => row.textContent.includes(' · A')))
  assert.ok(rows.some(row => row.textContent.includes(' · B')))
  click(detail, 'AI estimate · A · No clear difference')
  assert.ok(labeled(root.querySelector('dialog'), 'p', 'A'))
})

test('cancelling removal keeps the correction and a draft moved to another day blocks both writes', async t => {
  const journal = findingJournal()
  journal.prefs.favorites = ['32']
  journal.sessions[1].observations = [{ metric: '32', view: '', value: 10 }]
  journal.draft = structuredClone(journal.sessions[1])
  journal.draft.date = '2026-06-04'
  const { root, journal: current } = mountFixture(t, journal)
  root.querySelectorAll('.tr-column').at(-1).dispatchEvent(new Event('click'))
  click(root, 'Edit reading')
  const dialog = root.querySelector('dialog')
  dialog.querySelector('input').value = '10.5'
  click(dialog, 'Remove reading')
  click(dialog, 'Cancel')
  assert.ok(dialog.open)
  assert.equal(dialog.querySelector('input').value, '10.5')
  await submitForm(dialog.querySelector('form'))
  assert.match(dialog.querySelector('.problem').textContent, /changes in Capture/)
  assert.equal(current().sessions[1].observations[0].value, 10)
  assert.equal(current().draft.observations[0].value, 10)
})

test('history pagination focuses the first newly revealed reading and preserves a scrolled chart', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['32']
  journal.sessions = Array.from({ length: 8 }, (_, i) => ({
    id: 'check-' + i, date: '2026-03-0' + (i + 1), created: i, condition: 'dry',
    photos: { top: { id: 'top-' + i, blob: new Blob() } },
    observations: [{ metric: '32', view: '', value: i }],
  }))
  const { root } = mountFixture(t, journal)
  await settle()
  root.querySelector('.tr-bars').scrollLeft = 42
  click(root, 'View readings')
  await settle()
  click(root, 'Show older entries')
  await settle()
  const entries = root.querySelectorAll('.hm-insights-point')
  assert.equal(entries.length, 8)
  assert.equal(document.activeElement === entries[6], true)
  assert.equal(root.querySelector('.tr-bars').scrollLeft, 42)
})

test('adding a rating picks the newest unrated photo and shows it even under another hair condition', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['10']
  journal.sessions = ['dry', 'dry', 'unknown'].map((condition, i) => ({
    id: 'date-' + i, date: '2026-02-0' + (i + 1), condition, created: i,
    photos: { crown: { id: 'crown-' + i, blob: new Blob() } },
    observations: i === 2 ? [] : [{ metric: '10', view: 'crown', value: i }],
  }))
  const { root, journal: current } = mountFixture(t, journal)
  assert.ok(labeled(root, 'strong', 'Exposure well beyond the whorl'))
  click(root, '+ Add')
  let form = root.querySelector('form')
  const [picker, value] = form.querySelectorAll('select')
  assert.equal(picker.value, 'date-2')
  assert.doesNotMatch(picker.options[0].textContent, /condition/)
  assert.match(picker.options[1].textContent, /Dry hair/)
  assert.equal(labeled(form, 'span', 'Was hair dry or wet in this photo?').parentElement.hidden, false)
  value.value = '4'
  await submitForm(form)
  assert.deepEqual(current().sessions.map(item => item.observations[0].value), [0, 1, 4])
  // The card shows the new rating at once, not the older dry series.
  assert.ok(labeled(card(root, 'Crown'), 'strong', 'Whorl mostly covered'))

  // A second Add never preselects a rated check-in.
  click(root, '+ Add')
  form = root.querySelector('form')
  assert.equal(form.querySelector('select').value, '')
  await submitForm(form)
  assert.deepEqual(current().sessions.map(item => item.observations[0].value), [0, 1, 4])
})

test('hair condition is added to every rating at once, except under a saved review', async t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['02', '29']
  journal.sessions = ['unknown', 'unknown', 'unknown'].map((condition, i) => ({
    id: 'date-' + i, date: '2026-0' + (i + 1) + '-01', condition, created: i, photos: { top: { id: 'top-' + i, blob: new Blob() } },
    observations: [{ metric: '02', view: 'top', value: 3 - i }],
  }))
  journal.reports = [{ id: 'r', created: 1, model: 'm', photoIds: ['top-2'], text: 'Saved', findings: [] }]
  const { root, journal: current } = mountFixture(t, journal)
  click(root, 'Say if hair was dry or wet')
  let form = root.querySelector('form')
  assert.equal(form.querySelectorAll('select').length, 2)
  await submitForm(form)
  assert.deepEqual(current().sessions, journal.sessions)
  for (const select of form.querySelectorAll('select')) select.value = 'dry'
  await submitForm(form)
  assert.deepEqual(current().sessions.map(item => item.condition), ['dry', 'dry', 'unknown'])
  assert.deepEqual(current().sessions.map(item => item.observations), journal.sessions.map(item => item.observations))
  assert.equal(labeled(root, 'button', 'Say if hair was dry or wet'), undefined)
  assert.match(card(root, 'Thinning').textContent + find(card(root, 'Thinning'), item => item.tag === 'span')
    .map(item => item.textContent).join(), /Was “/)

  // The change topic lists the same pair it counts.
  openCard(root, 'Change in coverage')
  const row = root.querySelector('.hm-insights-detail').querySelectorAll('.hm-insights-point')
  assert.equal(row.length, 1)
  assert.equal(row[0].children[1].textContent, 'Thinning · Much scalp visible → Some scalp visible')
})

test('choosing a shorter period stays with the dates being viewed', t => {
  const journal = emptyJournal()
  journal.sessions = ['2025-07-08', '2025-12-08', '2026-07-08'].map((date, i) => ({
    id: 's' + i, date, condition: 'dry', created: i, photos: { top: { id: 't' + i, blob: new Blob() } },
    observations: [{ metric: '32', view: '', value: 10 + i }],
  }))
  const { root } = mountFixture(t, journal)
  click(root, '6M')
  click(root, '‹')
  assert.ok(labeled(root, 'button', 'Jul 7, 2025 – Jan 7, 2026'))
  click(root, '1M')
  assert.ok(labeled(root, 'button', 'Dec 7, 2025 – Jan 7, 2026'))
  click(root, '›')
  assert.ok(labeled(root, 'button', 'Jan 8, 2026 – Feb 8, 2026'))
  click(root, '‹')
  click(root, '1Y')
  // The newest year already holds those dates.
  assert.ok(labeled(root, 'button', 'Jul 8, 2025 – Jul 8, 2026'))
  assert.equal(labeled(root, 'button', '›').disabled, true)
})

test('a card points to a newer reading kept under another hair condition', t => {
  const journal = emptyJournal()
  journal.sessions = ['dry', 'dry', 'wet'].map((condition, i) => ({
    id: 'date-' + i, date: '2026-02-0' + (i + 1), condition, created: i,
    photos: { crown: { id: 'crown-' + i, blob: new Blob() } }, observations: [{ metric: '10', view: 'crown', value: i }],
  }))
  const { root } = mountFixture(t, journal)
  // The wet rating stays in sight, marked as separate.
  assert.ok(find(root, item => /Exposure around the whorl · Wet hair, not compared/.test(item['aria-label']))[0])
  click(root, 'Newer reading: Exposure around the whorl · Feb 3, 2026 · Wet hair')
  assert.ok(labeled(root, 'strong', 'Exposure around the whorl'))
  assert.equal(root.querySelector('.tr-newer'), undefined)
})

test('confirmed removal clears the exact manual reading and keeps other metrics and draft notes', async t => {
  const journal = findingJournal()
  journal.prefs.favorites = ['32']
  const latest = journal.sessions[1]
  latest.observations = [{ metric: '21', view: '', value: 0 }, { metric: '32', view: '', value: 13 }]
  journal.draft = structuredClone(latest)
  journal.draft.notes = 'Fictional draft note'
  const { root, journal: current, messages } = mountFixture(t, journal)
  root.querySelectorAll('.tr-column').at(-1).dispatchEvent(new Event('click'))
  click(root, 'Edit reading')
  click(root, 'Remove reading')
  click(root, 'Remove reading')
  await settle()
  assert.deepEqual(messages, ['Reading removed.'])
  assert.deepEqual(current().sessions[1].observations, [latest.observations[0]])
  assert.deepEqual(current().draft.observations, [latest.observations[0]])
  assert.equal(current().draft.notes, 'Fictional draft note')
})

test('an older journal opens saved readings for all 33 topics and changes nothing by looking', t => {
  const journal = emptyJournal()
  const views = [...new Set(METRICS.flatMap(metric => metric.views))]
  journal.sessions = ['2026-01-02', '2026-02-02', '2026-03-02'].map((date, i) => ({
    id: 's' + i, date, created: i, condition: 'dry',
    photos: Object.fromEntries(views.map(view => [view, { id: view + i, blob: new Blob() }])),
    events: i === 1 ? [{ type: 'routine', note: '' }] : [],
    observations: METRICS.filter(({ kind }) => kind !== 'change').map(metric =>
      ({ metric: metric.id, view: metric.source === 'photo' ? metric.views[0] : '', value: i })),
  }))
  const before = structuredClone(journal)
  const { root, journal: current } = mountFixture(t, journal)
  const cards = root.querySelectorAll('.tr-card').map(item => item['aria-label'])
  assert.equal(cards.length, 5)
  assert.ok(labeled(root, 'summary', 'Earlier topics (7)'))
  for (const { id, kind } of METRICS) {
    const name = topicName(id)
    if (id === '33') {
      click(root, 'Before and after a routine change')
      assert.ok(labeled(root.querySelector('.hm-insights-detail'), 'h3', 'Before and after a routine'))
      continue
    }
    if (kind === 'change') {
      // Comparisons between ratings sit under the topic they belong to.
      const topic = topicOf(id).name
      if (cards.includes(topic)) openCard(root, topic)
      else openMore(root, topic)
      const link = find(root.querySelector('.hm-insights-detail'), item => item.tag === 'button' && item.textContent.startsWith(name + ' · '))[0]
      link.dispatchEvent(new Event('click'))
      assert.ok(labeled(root.querySelector('.hm-insights-detail'), 'h2', name))
      click(root.querySelector('.hm-insights-detail'), 'Close')
      continue
    }
    if (cards.includes(name)) openCard(root, name)
    else openMore(root, name)
    const detail = root.querySelector('.hm-insights-detail')
    assert.equal(detail.querySelectorAll('.hm-insights-point').length, 3, name)
    if (!isTopic(id)) assert.equal(name, METRICS.find(metric => metric.id === id).name)
    detail.querySelector('.hm-insights-point').dispatchEvent(new Event('click'))
    click(root.querySelector('dialog'), 'Edit reading')
    const value = labeled(root.querySelector('form'), 'span', kind === 'length' ? 'Length in centimeters' : 'Description').parentElement.lastChild.value
    assert.equal(String(value), '2', name)
    click(root.querySelector('dialog'), 'Close')
    click(detail, 'Close')
  }
  assert.deepEqual(current(), before)
})

test('a saved review uses the words of a new report and keeps its stored text', t => {
  const journal = findingJournal()
  const stored = structuredClone(journal.reports[0].text)
  const { root } = mountFixture(t, journal)
  openFinding(root)
  assert.ok(labeled(root.querySelector('dialog'), 'strong', 'No clear difference.'))
  click(root, 'Read saved review')
  const dialog = root.querySelector('dialog')
  assert.ok(labeled(dialog, 'p', 'No clear difference.'))
  const original = labeled(dialog, 'summary', 'Report text as saved').parentElement
  assert.ok(labeled(original, 'p', stored))
  assert.equal(journal.reports[0].text, stored)
})

test('an older scale stays apart from its topic and shows its own name, scale and value', t => {
  const journal = emptyJournal()
  journal.sessions = ['2026-01-02', '2026-02-02'].map((date, i) => ({
    id: 's' + i, date, created: i, condition: 'dry', photos: { top: { id: 'top' + i, blob: new Blob() } },
    observations: [{ metric: i ? '02' : '01', view: 'top', value: i ? 3 : 0 }, ...(i ? [] : [{ metric: '06', view: 'front', value: 1 }])],
  }))
  const { root } = mountFixture(t, journal)
  // One entry on each scale is no change.
  assert.equal(find(root, item => /Was “/.test(item.textContent)).length, 0)
  openCard(root, 'Thinning')
  const detail = root.querySelector('.hm-insights-detail')
  assert.equal(detail.querySelectorAll('.hm-insights-point').length, 1)
  const { name, labels } = METRICS.find(({ id }) => id === '01')
  click(detail, name + ' · 1 reading')
  const older = root.querySelector('.hm-insights-detail')
  assert.ok(labeled(older, 'h2', name + ' readings'))
  assert.equal(older.querySelectorAll('.hm-insights-point').length, 1)
  assert.ok(find(older, item => item.textContent === labels[0]).length)
})

test('Earlier topics appears only when it holds something, and a cut topic someone follows keeps its card', t => {
  const journal = emptyJournal()
  journal.prefs.favorites = ['25']
  journal.sessions = [{ id: 'a', date: '2026-02-03', created: 1, condition: 'dry', photos: { top: { id: 'top', blob: new Blob() } },
    observations: [{ metric: '25', view: '', value: 2 }] }]
  const { root } = mountFixture(t, journal)
  assert.equal(find(root, item => item.tag === 'summary' && item.textContent.startsWith('Earlier topics')).length, 0)
  assert.ok(card(root, METRICS.find(({ id }) => id === '25').name))
  click(root, '+ Add')
  assert.equal(root.querySelector('form').querySelectorAll('select')[0].options.length > 0, true)
})

test('an AI finding goes by its topic, and names the exact scale once opened', t => {
  const journal = findingJournal()
  for (const session of journal.sessions) session.photos.front = { id: session.id + '-front', blob: new Blob(['fictional'], { type: 'image/jpeg' }) }
  journal.reports[0].photoIds.push('a-front', 'b-front')
  journal.reports[0].findings.push({ metric: '08', view: 'front', value: 2, comparability: 'matched',
    uncertainty: 'low', issues: [], photoIds: ['a-front', 'b-front'] })
  const before = structuredClone(journal.reports)
  const { root } = mountFixture(t, journal)
  const card = find(root, item => item['aria-label'] === 'Hairline')[0]
  assert.ok(labeled(card, 'h2', 'Hairline'))
  assert.equal(find(root, item => item['aria-label'] === 'Add a reading · Hairline').length, 1, 'only the card offers it')
  find(root.querySelector('.hm-insights-month'), item => item.tag === 'small' && item.textContent.startsWith('Hairline · '))[0].parentElement.dispatchEvent(new Event('click'))
  assert.ok(labeled(root.querySelector('dialog'), 'h2', 'Hairline'))
  assert.ok(labeled(root.querySelector('dialog'), 'p', 'Scale · Temple contour'))
  click(root, 'Read saved review')
  assert.ok(labeled(root.querySelector('dialog'), 'h3', 'Front · Hairline'))
  assert.ok(labeled(root.querySelector('dialog'), 'p', 'Scale · Temple contour'))
  assert.deepEqual(journal.reports, before)
})

test('Trends never shows a bare more or less, or one next to a name that points the other way', t => {
  for (const metric of METRICS.filter(({ source }) => source === 'photo')) {
    for (const value of [0, 1, 3, 4]) {
      const journal = findingJournal()
      const [view] = metric.views
      for (const session of journal.sessions) session.photos = { [view]: { id: session.id + '-photo', blob: new Blob(['fictional'], { type: 'image/jpeg' }) } }
      const photoIds = ['a-photo', 'b-photo']
      const finding = { ...journal.reports[0].findings[0], metric: metric.id, view, value, photoIds }
      journal.reports[0] = { ...journal.reports[0], photoIds, findings: [finding] }
      const { root } = mountFixture(t, journal)
      const words = ['Less', 'Possibly less', '', 'Possibly more', 'More'][value] + ' ' + comparedFeature(metric.id)
      const row = labeled(root.querySelector('.hm-insights-month'), 'strong', words)
      assert.ok(row, metric.id + ' ' + words)
      const opened = [root]
      row.parentElement.dispatchEvent(new Event('click'))
      assert.ok(labeled(root.querySelector('dialog'), 'strong', words + ' in the later photo.'))
      click(root, 'Read saved review')
      for (const node of opened.flatMap(item => find(item, () => true))) {
        for (const text of [node.textContent, node['aria-label']].filter(Boolean)) {
          // The legend of a chart and the names of folds are not readings.
          if (text.startsWith('Each bar') || text.startsWith('More topics')) continue
          assert.doesNotMatch(text, /^(possibly )?(less|more)$/i, metric.id)
          assert.doesNotMatch(text, / · (possibly )?(less|more)$/i, metric.id)
          if (topicOf(metric.id)) assert.doesNotMatch(text, new RegExp(topicOf(metric.id).name + ' · (possibly )?(less|more)', 'i'))
        }
      }
    }
  }
})

test('a chart of coverage is never called Thinning', t => {
  const journal = findingJournal()
  journal.reports[0].findings = [{ ...journal.reports[0].findings[0], metric: '03', value: 1 }]
  const { root } = mountFixture(t, journal)
  const card = find(root, item => item['aria-label'] === METRIC_BY_ID['03'].name && item.tag === 'section')[0]
  assert.ok(labeled(card, 'h2', 'Coverage'))
  assert.ok(labeled(card, 'strong', 'Possibly less visible coverage'))
})
