import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountInsights } from '../src/insights.mjs'
import { emptyJournal, today } from '../src/shared.mjs'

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

function mountFixture(t, initial, chatAvailable = false) {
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
    demo: true, chatAvailable, get: () => journal, signal: controller.signal,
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

test('Insights edits a sample measurement and scopes a routine review to the exact dates and angle', async t => {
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
  const { root, journal: current, navigation, messages } = mountFixture(t, journal, true)
  click(root, 'Measured hair length')
  click(root, 'Add entry')
  const form = root.querySelector('form')
  assert.equal(form.querySelector('input').value, 12)
  form.querySelector('input').value = '13.5'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(current().sessions[2].observations, [{ metric: '32', view: '', value: 13.5 }])
  assert.deepEqual(current().draft.observations, current().sessions[2].observations)
  assert.equal(current().draft.notes, 'Unsaved note in Capture')
  assert.deepEqual(messages, ['Entry saved.'])

  click(root, 'Visible change around a routine')
  choose(root, 'Routine event', '0')
  choose(root, 'Earlier check-in', 'date-0')
  choose(root, 'Later check-in', 'date-2')
  const picker = root.querySelector('.hm-insights-month').querySelector('select')
  picker.value = '2026-01'
  picker.dispatchEvent(new Event('change'))
  click(root, 'Prepare AI review')
  click(root, 'Ask in chat')
  assert.deepEqual(navigation, [['ai', {
    sessionIds: ['date-0', 'date-2'], views: ['top'], metrics: ['01'], baselineId: 'date-0',
  }], ['chat', { sessionIds: ['date-0', 'date-2'], views: ['top'] }]])
})

test('Insights shows custom-angle findings and discloses the moisture clarification', t => {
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
  click(root, 'Crown coverage')
  choose(root, 'Angle', custom)
  assert.ok(labeled(root, 'span', 'Broad scalp exposure'))
  const change = labeled(root, 'span', 'More')
  assert.ok(change)
  change.parentElement.dispatchEvent(new Event('click'))
  assert.ok(labeled(root, 'p', 'Hair condition clarified for this review · Dry hair'))
})

test('Insights uses new Capture for a historical photo and edit Capture for today', t => {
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
  const { root, navigation } = mountFixture(t, journal)
  click(root, 'Crown coverage')
  choose(root, 'Angle', custom)
  click(root, 'Capture Crown detail in a new check-in')
  choose(root, 'Angle', 'crown')
  click(root, 'Retake Crown')
  assert.deepEqual(navigation, [
    ['capture', { view: custom }],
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
  assert.ok(labeled(month(), 'strong', 'Feb 12, 2026 · Check-in 2'))
  assert.equal(labeled(root, 'button', 'Ask in chat'), undefined)
  click(month(), 'Compare month')
  click(month(), 'Crown · Custom 1 · 1 of 2')
  click(month(), 'View photos')
  labeled(month(), 'strong', 'Crown coverage · Broad scalp exposure').parentElement.dispatchEvent(new Event('click'))
  click(root, 'Open source photo')
  click(root, 'Close')
  const sessionIds = ['first', 'second']
  assert.deepEqual(navigation, [
    ['compare', { sessionIds, views: [custom, 'crown'] }],
    ['compare', { sessionIds, views: [custom] }],
    ['compare', { sessionIds: ['second'], views: ['crown'] }],
    ['compare', { sessionIds: ['second'], views: ['crown'], photoIds: ['crown'] }],
  ])
  click(month(), 'Add event')
  const form = root.querySelector('form')
  assert.deepEqual(form.querySelector('select').options.map(item => item.value), ['second', 'first'])
  choose(form, 'Check-in', 'first')
  choose(form, 'Event', 'routine')
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(current().sessions[0].events[0].type, 'routine')
  assert.ok(labeled(month(), 'p', '2 check-ins · 1 day · 2 photos · 2 events'))
  assert.equal(document.activeElement, month().querySelector('select'))
})

test('empty monthly review leads to a manual check-in', t => {
  const { root, navigation } = mountFixture(t, emptyJournal())
  click(root.querySelector('.hm-insights-month'), 'New check-in')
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
  labeled(month, 'strong', 'Crown coverage · No clear difference').parentElement.dispatchEvent(new Event('click'))
}

test('a monthly finding keeps original report numbers without expanding its evidence subset', t => {
  const { root, navigation } = mountFixture(t, findingJournal())
  openFinding(root)
  assert.ok(labeled(root, 'strong', 'P3 · Crown · Jun 1, 2026'))
  assert.ok(labeled(root, 'strong', 'P4 · Crown · Jun 2, 2026'))
  click(root, 'Open in Compare')
  assert.deepEqual(navigation[0], ['compare', {
    sessionIds: ['a', 'b'], views: ['crown'], photoIds: ['a-crown', 'b-crown'],
    photoNumbers: { 'a-crown': 3, 'b-crown': 4 },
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

test('Insights rejects a renamed custom angle and changed same-ID Blob before handoff', t => {
  const journal = emptyJournal()
  const custom = 'custom-11111111-1111-4111-8111-111111111111'
  journal.prefs.custom = [{ id: custom, label: 'Left detail' }]
  journal.prefs.favorites = ['33']
  journal.sessions = ['first', 'event', 'last'].map((id, i) => ({
    id, date: '2026-05-0' + (i + 1), created: i, condition: 'dry',
    photos: { [custom]: { id: 'frame-' + id, blob: new Blob(['fictional'], { type: 'image/jpeg' }) } },
    events: i === 1 ? [{ type: 'routine', note: '' }] : [],
  }))
  const { root, messages, navigation } = mountFixture(t, journal, true)
  click(root, 'Visible change around a routine')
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
