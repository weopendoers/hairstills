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

function mountFixture(t, initial) {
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
    demo: true, get: () => journal, signal: controller.signal,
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
    photos: { top: { id: 'top-' + index } },
    observations: [{ metric: '32', view: '', value: 10 + index }],
    events: index === 1 ? [{ type: 'routine', note: 'Lighter styling' }] : [],
  }))
  journal.draft = structuredClone(journal.sessions[2])
  journal.draft.notes = 'Unsaved note in Capture'
  const { root, journal: current, navigation, messages } = mountFixture(t, journal)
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
  click(root, 'Prepare AI review')
  assert.deepEqual(navigation, [['ai', {
    sessionIds: ['date-0', 'date-2'], views: ['top'], metrics: ['01'], baselineId: 'date-0',
  }]])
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
