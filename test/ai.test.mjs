import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OPENAI_ENDPOINT, mountAI, planAnalysis, prepareRequest, readAnalysis, redactionGeometry, requestAnalysis,
} from '../src/ai.mjs'
import { emptyJournal } from '../src/shared.mjs'

const key = 'sk-mock-key-never-network-123'
const model = 'gpt-6.2-sol'
const custom = 'custom-10000000-0000-4000-8000-000000000001'
const jpeg = marker => 'data:image/jpeg;base64,/9j/' + Buffer.from(marker).toString('base64')
const selection = { sessionIds: ['JAN', 'APR', 'JUL'], views: ['crown'], metrics: ['crown'] }

function journalFixture() {
  const journal = emptyJournal()
  journal.prefs.custom = [{ id: custom, label: 'CUSTOM_LABEL_EXCLUDED' }]
  const make = (id, date, condition, views) => ({
    id, date, condition, created: Date.parse(date), notes: 'NOTES_EXCLUDED_' + id,
    photos: Object.fromEntries(views.map(view => [view, {
      id: 'PHOTO_ID_EXCLUDED_' + id + '_' + view,
      blob: new Blob(['ORIGINAL_BYTES_EXCLUDED_' + id + '_' + view], { type: 'image/jpeg' }),
    }])),
  })
  journal.sessions = [
    make('APR', '2026-04-10', 'damp', ['front']),
    make('JUL', '2026-07-12', 'dry', ['front', 'crown', custom]),
    make('UNSELECTED_ID', '2026-05-11', 'wet', ['crown']),
    make('JAN', '2026-01-10', 'dry', ['crown', custom]),
  ]
  return journal
}

const copiesFor = plan => new Map(plan.photos.map(({ ref }) => [ref, jpeg('prepared_' + ref)]))
const defaultOutcome = plan => plan.mode === 'baseline' ? 'even' : 'similar'
function result(plan) {
  return { findings: plan.checks.map(check => ({
    check: check.ref, evidence: [...check.evidence], outcome: defaultOutcome(plan),
    comparability: plan.mode === 'baseline' ? 'single' : 'matched', uncertainty: 'low', issues: [],
  })) }
}
function envelope(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] }
}

test('request preview and the captured OpenAI hop use exactly the same prepared bytes and scoped context', async () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, { ...selection, views: ['crown', custom] })
  assert.deepEqual(plan.missing, ['2026-04-10 · Crown', '2026-04-10 · CUSTOM_LABEL_EXCLUDED'])
  assert.deepEqual(plan.checks.map(check => check.evidence), [['p1', 'p2'], ['p3', 'p4']])
  const copies = copiesFor(plan)
  const reviewed = prepareRequest(plan, copies, model, 'high')
  const mock = async (url, options) => {
    assert.equal(url, OPENAI_ENDPOINT)
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.deepEqual(options.headers, { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' })
    assert.equal(options.body, reviewed.body)
    const payload = JSON.parse(options.body)
    assert.deepEqual(Object.keys(payload).sort(), ['input', 'instructions', 'max_output_tokens', 'model', 'reasoning', 'store', 'text'])
    assert.equal(payload.store, false)
    assert.deepEqual(payload.reasoning, { effort: 'high' })
    assert.equal(payload.text.format.strict, true)
    const [context, ...photos] = payload.input[0].content
    assert.equal(context.text, reviewed.contextText)
    const decoded = JSON.parse(context.text)
    assert.deepEqual(decoded.photos, [
      { ref: 'p1', date: '2026-01-10', angle: 'crown', condition: 'dry' },
      { ref: 'p2', date: '2026-07-12', angle: 'crown', condition: 'dry' },
      { ref: 'p3', date: '2026-01-10', angle: 'custom', condition: 'dry' },
      { ref: 'p4', date: '2026-07-12', angle: 'custom', condition: 'dry' },
    ])
    assert.deepEqual(photos, [...copies].flatMap(([ref, image_url]) => [
      { type: 'input_text', text: ref }, { type: 'input_image', image_url, detail: 'high' },
    ]))
    for (const marker of [key, 'EXCLUDED', custom, '2026-05-11', '2026-04-10', 'front']) {
      // The general instructions include “photo”, but the selected context
      // must omit every unapproved identifier, angle, date and category.
      assert.ok(!context.text.includes(marker))
    }
    assert.ok(!options.body.includes(key))
    assert.equal(options.signal.aborted, false)
    return Response.json({ ...envelope(result(plan)), usage: { input_tokens: 625, output_tokens: 104, total_tokens: 729 } })
  }
  const response = await requestAnalysis(reviewed, plan, key, new AbortController().signal, mock)
  assert.equal(response.findings.length, 2)
  assert.match(response.usage, /625 input tokens and 104 output tokens · estimated \$0\.0023 USD/)
})

test('selection keeps same-day check-ins separate and never fills missing slots with nearby dates or different angles', () => {
  const journal = journalFixture()
  const july = journal.sessions.find(session => session.id === 'JUL')
  journal.sessions.push({ ...july, id: 'JUL_LATE', created: july.created + 60, photos: { front: july.photos.front } })
  const plan = planAnalysis(journal, { ...selection, sessionIds: ['JUL_LATE', 'JUL', 'JAN'] })
  assert.deepEqual(plan.photos.map(photo => photo.title), ['2026-01-10', '2026-07-12 (check-in 1)'])
  assert.deepEqual(plan.missing, ['2026-07-12 (check-in 2) · Crown'])
  assert.throws(() => planAnalysis(journal, { ...selection, sessionIds: ['APR', 'JUL'] }), /at least two/)
  assert.throws(() => planAnalysis(journal, { ...selection, views: ['front'] }), /matching observation/)
  assert.throws(() => planAnalysis(journal, { ...selection, views: [] }), /at least one angle/)
  assert.throws(() => planAnalysis(journal, { ...selection, sessionIds: ['missing'] }), /Choose the check-ins/)
})

test('nonconsecutive same-angle pairs name the earliest available evidence and restrict each observation', () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, {
    sessionIds: ['JUL', 'UNSELECTED_ID', 'APR', 'JAN'], views: ['crown', 'front'], metrics: ['crown', 'front'],
  })
  assert.deepEqual(plan.checks.map(check => [check.metric, check.evidence, check.differentConditions]), [
    ['crown', ['p1', 'p2'], true], ['crown', ['p1', 'p3'], false], ['front', ['p4', 'p5'], true],
  ])
  assert.deepEqual(plan.photos.map(photo => photo.sessionId), ['JAN', 'UNSELECTED_ID', 'JUL', 'APR', 'JUL'])
})

test('redaction geometry keeps visible pixels for a crop and clamps a solid cover to the frame', () => {
  assert.deepEqual(redactionGeometry(1200, 900, 'crop', { left: 30, right: 20, top: 10, bottom: 45 }),
    { source: [360, 90, 600, 405], mask: null })
  assert.deepEqual(redactionGeometry(1200, 900, 'cover', { x: 99, y: 0, width: 25, height: 50 }),
    { source: [0, 0, 1200, 900], mask: [900, 0, 300, 450] })
  assert.deepEqual(redactionGeometry(1200, 900, 'keep', {}), { source: [0, 0, 1200, 900], mask: null })
})

test('baseline accepts qualitative observations and rejects comparisons, measurements and raw prose', () => {
  const plan = planAnalysis(journalFixture(), { ...selection, sessionIds: ['JAN'] })
  const reviewed = prepareRequest(plan, copiesFor(plan), model, 'medium')
  const valid = result(plan)
  assert.deepEqual(readAnalysis(envelope(valid), plan, reviewed), valid.findings)
  const changes = [
    { outcome: 'more' }, { outcome: '76%' }, { outcome: 'androgenetic alopecia' }, { outcome: ['even'] },
    { comparability: 'matched' }, { evidence: [] }, { issues: [['lighting']] }, { uncertainty: 0 },
    { newField: 'visible' }, { outcome: 'cannot_assess' },
  ]
  for (const change of changes) {
    const modified = { findings: [{ ...valid.findings[0], ...change }] }
    assert.throws(() => readAnalysis(envelope(modified), plan, reviewed), /unsupported result/)
  }
  const abstention = { ...valid.findings[0], outcome: 'cannot_assess', uncertainty: 'high', issues: ['focus'] }
  assert.deepEqual(readAnalysis(envelope({ findings: [abstention] }), plan, reviewed), [abstention])
})

test('comparisons reject cross-angle evidence, reversed chronology, conflicting statuses and duplicate JSON keys', () => {
  const plan = planAnalysis(journalFixture(), { ...selection, views: ['crown', custom] })
  const reviewed = prepareRequest(plan, copiesFor(plan), model, 'low')
  const valid = result(plan)
  const changes = [
    { check: 'c2' }, { evidence: ['p1', 'p3'] }, { evidence: ['p2', 'p1'] }, { evidence: ['p1', 'p2', 'p3'] },
    { uncertainty: 'high' }, { comparability: 'limited' }, { comparability: 'unusable' }, { issues: ['condition'] },
    { uncertainty: 'moderate', outcome: 'more' },
    { comparability: 'limited', issues: ['focus', 'focus'] },
  ]
  for (const change of changes) {
    assert.throws(() => readAnalysis(envelope({ findings: [{ ...valid.findings[0], ...change }, valid.findings[1]] }),
      plan, reviewed), /unsupported result/)
  }
  const text = JSON.stringify(valid)
  for (const raw of [
    text.replace('"outcome":"similar"', '"outcome":"less","outcome":"similar"'),
    text.replace('"outcome":"similar"', '"outcome":"less","outcom\\u0065":"similar"'),
    text.slice(0, -1),
    'Private raw marker ' + text,
    '{}',
  ]) assert.throws(() => readAnalysis(envelope(raw), plan, reviewed), /unsupported result/)
  assert.deepEqual(readAnalysis(envelope(valid), plan, reviewed), valid.findings)
})

test('different hair conditions and identical images suppress directional comparisons', () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, { ...selection, sessionIds: ['JAN', 'UNSELECTED_ID'] })
  const valid = result(plan)
  const prepared = prepareRequest(plan, copiesFor(plan), model, 'high')
  assert.throws(() => readAnalysis(envelope(valid), plan, prepared), /unsupported result/)
  const abstention = {
    ...valid.findings[0], outcome: 'cannot_assess', comparability: 'unusable', uncertainty: 'high', issues: ['condition'],
  }
  assert.deepEqual(readAnalysis(envelope({ findings: [abstention] }), plan, prepared), [abstention])
  const same = planAnalysis(journal, selection)
  const samePrepared = prepareRequest(same, new Map([['p1', jpeg('same')], ['p2', jpeg('same')]]), model, 'high')
  assert.throws(() => readAnalysis(envelope({ findings: [{ ...result(same).findings[0], outcome: 'more' }] }),
    same, samePrepared), /unsupported result/)
  assert.deepEqual(readAnalysis(envelope(result(same)), same, samePrepared), result(same).findings)
})

test('invalid or aborted requests never retry, expose raw provider errors or accept late replies', async () => {
  const plan = planAnalysis(journalFixture(), selection)
  const reviewed = prepareRequest(plan, copiesFor(plan), model, 'low')
  const aborted = new AbortController()
  let sends = 0
  const pending = requestAnalysis(reviewed, plan, key, aborted.signal, async () => {
    sends++
    aborted.abort()
    return Response.json(envelope(result(plan)))
  })
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(sends, 1)
  await assert.rejects(requestAnalysis(reviewed, plan, 'bad', undefined, () => {
    assert.fail('invalid key sent')
  }), /dedicated OpenAI project key/)
  await assert.rejects(requestAnalysis(reviewed, plan, key, undefined, () =>
    Response.json({ error: { message: 'RAW_PROVIDER_MARKER' } }, { status: 401 })), /Check your OpenAI project key/)
  await assert.rejects(requestAnalysis(reviewed, plan, key, undefined, () =>
    Response.json({ status: 'incomplete' })), /unsupported result/)
  await assert.rejects(requestAnalysis(reviewed, plan, key, undefined, () => Response.json({
    status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'RAW_PROVIDER_MARKER' }] }],
  })), /model declined/)
})

class TestNode extends EventTarget {
  constructor(tag) {
    super()
    this.tag = tag
    this.children = []
    this.textContent = ''
    this.value = ''
    this.classList = { toggle() {} }
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this
      this.children.push(node)
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...nodes)
  }

  contains(node) {
    return this === node || this.children.some(child => child.contains(node))
  }

  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this)
    this.parentNode = null
  }

  setAttribute(name, value) { this[name] = value }
  removeAttribute(name) { delete this[name] }
  focus() { document.activeElement = this }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'))
  }
}

const all = (node, predicate) => [...(predicate(node) ? [node] : []),
  ...node.children.flatMap(child => all(child, predicate))]
const withText = (node, tag, text) => all(node, item => item.tag === tag && item.textContent === text)[0]
const tick = () => new Promise(resolve => setImmediate(resolve))

function mountFixture(t, { demo = false, fetchMock, assertCurrent = async () => {} } = {}) {
  let journal = journalFixture()
  let saves = 0
  const root = new TestNode('main')
  const controller = new AbortController()
  const drawing = []
  const document = {
    activeElement: null,
    createElement(tag) {
      const node = new TestNode(tag)
      if (tag === 'canvas') {
        let covered = false
        node.getContext = () => ({
          drawImage(_source, ...pixels) { drawing.push(pixels) },
          fillRect(...area) { covered = true; drawing.push(area) },
        })
        node.toDataURL = () => jpeg(covered ? 'COVERED_COPY' : 'CLEAR_COPY')
      }
      return node
    },
  }
  const mocks = {
    document,
    createImageBitmap: async () => ({ width: 1000, height: 750, close() {} }),
  }
  for (const [name, mock] of Object.entries(mocks)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value: mock })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  t.mock.method(globalThis, 'fetch', fetchMock ?? (() => assert.fail('External transport called')))
  const cleanup = mountAI(root, {
    get: () => journal, demo, signal: controller.signal, assertCurrent,
    options: { sessionIds: ['JAN'], views: ['crown'] },
    async update(mutator) {
      const next = structuredClone(journal)
      mutator(next)
      journal = next
      saves++
    },
  })
  t.after(cleanup)
  return { root, drawing, controller, journal: () => journal, saves: () => saves }
}

function preview(root) {
  withText(root, 'button', 'Prepare photo preview').click()
  return tick()
}

function consent(root, checked = true) {
  const label = all(root, node => node.tag === 'label' &&
    node.children.some(child => child.textContent.startsWith('I agree to send')))[0]
  const checkbox = label.children[0]
  checkbox.checked = checked
  checkbox.dispatchEvent(new Event('change'))
  return checkbox
}

function enterKey(root) {
  const input = all(root, node => node.type === 'password')[0]
  input.value = key
  input.dispatchEvent(new Event('input'))
  return input
}

function providerResult(payload) {
  const { checks, observations } = JSON.parse(payload.input[0].content[0].text)
  return envelope({ findings: checks.map(({ ref, evidence, metric }) => ({
    check: ref, evidence, outcome: Object.keys(observations[metric].outcomes)[0],
    comparability: 'single', uncertainty: 'low', issues: [],
  })) })
}

test('real AI entry point previews the modified copy, renews consent, saves once and keeps keys out of reports', async t => {
  const requests = []
  const { root, drawing, journal, saves } = mountFixture(t, {
    fetchMock: async (url, options) => {
      assert.equal(url, OPENAI_ENDPOINT)
      const payload = JSON.parse(options.body)
      requests.push(payload)
      assert.equal(payload.input[0].content[2].image_url, jpeg('COVERED_COPY'))
      return Response.json(providerResult(payload))
    },
  })
  await preview(root)
  const send = withText(root, 'button', 'Send for analysis')
  const input = enterKey(root)
  assert.equal(send.disabled, true)
  const agreed = consent(root)
  assert.equal(send.disabled, false)
  const framing = all(root, node => node.tag === 'select' && node.children.some(option => option.value === 'cover'))[0]
  framing.value = 'cover'
  framing.dispatchEvent(new Event('change'))
  await tick()
  assert.equal(agreed.checked, false)
  assert.ok(drawing.some(shape => shape.length === 4))
  assert.equal(all(root, node => node.tag === 'img')[0].src, jpeg('COVERED_COPY'))
  send.click()
  assert.equal(requests.length, 0)

  withText(root, 'button', 'Edit selection').click()
  assert.equal(input.value, '')
  await preview(root)
  assert.equal(all(root, node => node.tag === 'img')[0].src, jpeg('COVERED_COPY'))
  const currentKey = enterKey(root)
  consent(root)
  const reviewedSend = withText(root, 'button', 'Send for analysis')
  reviewedSend.click()
  reviewedSend.click()
  assert.equal(currentKey.value, '')
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(journal().reports.length, 0)
  const save = withText(root, 'button', 'Save report')
  save.click()
  save.click()
  await tick()
  assert.equal(saves(), 1)
  assert.deepEqual(journal().reports[0].sessionIds, ['JAN'])
  assert.deepEqual(journal().reports[0].photoIds, ['PHOTO_ID_EXCLUDED_JAN_crown'])
  assert.ok(!journal().reports[0].text.includes(key))
  assert.ok(!journal().reports[0].text.includes('data:image/'))
})

test('a stale vault cannot send a previously reviewed image', async t => {
  let sent = 0, checks = 0
  const {root} = mountFixture(t, {
    async assertCurrent() { checks++; throw Error('Changed elsewhere') },
    fetchMock: () => { sent++ },
  })
  await preview(root)
  enterKey(root)
  consent(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(sent, 0)
  assert.equal(checks, 1)
})

test('failed, cancelled and stale replies preserve the journal and require fresh confirmation', async t => {
  const requests = []
  const { root, journal, saves, controller } = mountFixture(t, {
    fetchMock: (url, options) => new Promise(resolve => {
      requests.push({ resolve, options, payload: JSON.parse(options.body) })
    }),
  })
  await preview(root)
  enterKey(root)
  consent(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  requests[0].resolve(Response.json(envelope({ findings: [] })))
  await tick()
  assert.ok(!withText(root, 'button', 'Save report'))
  assert.equal(withText(root, 'button', 'Send for analysis').disabled, true)

  enterKey(root)
  consent(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  withText(root, 'button', 'Stop waiting').click()
  assert.equal(requests[1].options.signal.aborted, true)
  requests[1].resolve(Response.json(providerResult(requests[1].payload)))
  await tick()
  assert.ok(!withText(root, 'button', 'Save report'))

  enterKey(root)
  consent(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  requests[2].resolve(Response.json(providerResult(requests[2].payload)))
  await tick()
  journal().sessions.find(session => session.id === 'JAN').photos.crown.id = 'NEW_PHOTO_ID'
  withText(root, 'button', 'Save report').click()
  await tick()
  assert.equal(journal().reports.length, 0)
  assert.equal(saves(), 0)
  controller.abort()
  assert.equal(root.children.length, 0)
})

test('demo can prepare and view a fictional result without offering key entry, a request or a save', async t => {
  const { root, journal } = mountFixture(t, { demo: true })
  await preview(root)
  assert.equal(all(root, node => node.type === 'password').length, 0)
  assert.ok(!withText(root, 'button', 'Send for analysis'))
  withText(root, 'button', 'View sample report').click()
  assert.ok(withText(root, 'h1', 'Sample report'))
  assert.ok(!withText(root, 'button', 'Save report'))
  assert.equal(journal().reports.length, 0)
})
