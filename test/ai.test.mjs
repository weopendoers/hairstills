import { reviewChoice } from '../src/ai-review.mjs'
import { all, mountScreen, reviewStorage, tick, withText } from './ai-fixture.mjs'
import { sessionFor, clearAISession, mountAIUsage, mountAISettings } from '../src/ai-settings.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OPENAI_ENDPOINT, makeReport, mountAI, planAnalysis, prepareRequest, readAnalysis, redactionGeometry, requestAnalysis, retakeOptions,
} from '../src/ai.mjs'
import { groupFindings, savedReview, summarize } from '../src/ai-findings.mjs'
import { emptyJournal, VIEWS } from '../src/shared.mjs'
import { comparisonBlocker, followUpPlan } from '../src/ai-clarifications.mjs'
import { lengthChanges, topicCoverage } from '../src/ai-observations.mjs'
import { METRIC_BY_ID } from '../src/metrics.mjs'
import { REVIEW_METRICS, TOPICS, topicName, topicOf } from '../src/topics.mjs'
import { insightsData, reading } from '../src/insights-data.mjs'
import { validate } from '../src/vault.mjs'

const key = 'sk-mock-key-never-network-123'
const model = 'gpt-6.2-sol'
const custom = 'custom-10000000-0000-4000-8000-000000000001'
const jpeg = marker => 'data:image/jpeg;base64,/9j/' + Buffer.from(marker).toString('base64')
const selection = { sessionIds: ['JAN', 'APR', 'JUL'], views: ['crown'], metrics: ['10'] }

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
const defaultOutcome = plan => plan.mode === 'baseline' ? 'level_0' : 'similar'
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
  assert.deepEqual(plan.missing, ['Apr 10, 2026 · Crown', 'Apr 10, 2026 · CUSTOM_LABEL_EXCLUDED'])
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
  assert.deepEqual(plan.photos.map(photo => photo.title), ['Jan 10, 2026', 'Jul 12, 2026 (check-in 1)'])
  assert.deepEqual(plan.missing, ['Jul 12, 2026 (check-in 2) · Crown'])
  assert.throws(() => planAnalysis(journal, { ...selection, sessionIds: ['APR', 'JUL'] }), /at least two/)
  assert.throws(() => planAnalysis(journal, { ...selection, views: ['front'] }), /matching topic/)
  assert.throws(() => planAnalysis(journal, { ...selection, views: [] }), /at least one angle/)
  assert.throws(() => planAnalysis(journal, { ...selection, sessionIds: ['missing'] }), /Choose the check-ins/)
})

test('nonconsecutive same-angle pairs name the earliest available evidence and restrict each observation', () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, {
    sessionIds: ['JUL', 'UNSELECTED_ID', 'APR', 'JAN'], views: ['crown', 'front'], metrics: ['10', '08'],
  })
  assert.deepEqual(plan.checks.map(check => [check.metric, check.evidence, check.differentConditions]), [
    ['10', ['p1', 'p2'], true], ['10', ['p1', 'p3'], false], ['08', ['p4', 'p5'], true],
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
    { outcome: 'more' }, { outcome: '76%' }, { outcome: 'androgenetic alopecia' }, { outcome: ['level_0'] }, { outcome: 'level_5' },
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

function mountFixture(t, options) {
  return mountScreen(t, mountAI, {
    initial: journalFixture(), options: { sessionIds: ['JAN'], views: ['crown'] }, ...options,
  })
}

function preview(root) {
  withText(root, 'button', 'Prepare photo preview').click()
  return tick()
}

function allowRetry(root) {
  const label = all(root, node => node.tag === 'label' &&
    node.children.some(child => child.textContent.startsWith('I agree to another request')))[0]
  const checkbox = label.children[0]
  assert.equal(label.hidden, false)
  checkbox.checked = true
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

test('real AI entry point previews the modified copy, waits for edits, saves once and keeps keys out of reports', async t => {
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
  assert.equal(send.disabled, false)
  const framing = all(root, node => node.tag === 'select' && node.children.some(option => option.value === 'cover'))[0]
  framing.value = 'cover'
  framing.dispatchEvent(new Event('change'))
  assert.equal(send.disabled, true)
  send.click()
  await tick()
  assert.equal(send.disabled, false)
  assert.ok(drawing.some(shape => shape.length === 4))
  assert.equal(all(root, node => node.tag === 'img')[0].src, jpeg('COVERED_COPY'))
  assert.equal(requests.length, 0)

  withText(root, 'button', 'Edit selection').click()
  assert.equal(input.value, '')
  await preview(root)
  assert.equal(all(root, node => node.tag === 'img')[0].src, jpeg('COVERED_COPY'))
  const currentKey = enterKey(root)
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
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  requests[0].resolve(Response.json(envelope({ findings: [] })))
  await tick()
  assert.ok(!withText(root, 'button', 'Save report'))
  assert.equal(withText(root, 'button', 'Send for analysis').disabled, true)

  enterKey(root)
  assert.equal(withText(root, 'button', 'Send for analysis').disabled, true)
  allowRetry(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  withText(root, 'button', 'Stop waiting').click()
  assert.equal(requests[1].options.signal.aborted, true)
  requests[1].resolve(Response.json(providerResult(requests[1].payload)))
  await tick()
  assert.ok(!withText(root, 'button', 'Save report'))

  enterKey(root)
  assert.equal(withText(root, 'button', 'Send for analysis').disabled, true)
  allowRetry(root)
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

test('fixed April baseline leaves its crown missing, while a fixed July baseline keeps earlier pairs chronological', () => {
  const journal = journalFixture()
  const fixed = { ...selection, views: ['front', 'crown'], metrics: ['08', '10'] }
  const april = planAnalysis(journal, { ...fixed, baselineId: 'APR' })
  assert.deepEqual(april.checks.map(check => check.metric), ['08'])
  assert.deepEqual(april.photos.map(photo => photo.sessionId), ['APR', 'JUL'])
  assert.ok(april.gaps.some(gap => gap.isBaseline && gap.view === 'crown' && gap.sessionId === 'APR'))
  assert.throws(() => planAnalysis(journal, { ...selection, baselineId: 'APR' }), /starting photo has no photo/)
  assert.throws(() => planAnalysis(journal, { ...fixed, baselineId: 'UNSELECTED_ID' }), /Include your starting photo/)

  const july = planAnalysis(journal, { ...fixed, baselineId: 'JUL' })
  const crown = july.checks.find(check => check.metric === '10')
  const refs = new Map(july.photos.map(photo => [photo.ref, photo.sessionId]))
  assert.deepEqual(crown.evidence.map(ref => refs.get(ref)), ['JAN', 'JUL'])
  assert.equal(refs.get(crown.baseline), 'JUL')
  const payload = prepareRequest(july, copiesFor(july), model, 'medium')
  assert.equal(JSON.parse(payload.contextText).checks.find(check => check.metric === '10').baseline, crown.evidence[1])
})

test('every photo metric fits one complete baseline and saves schema-compatible version IDs and zero-valued findings', () => {
  const journal = emptyJournal()
  const id = '10000000-0000-4000-8000-000000000001'
  const views = Object.keys(VIEWS)
  journal.sessions.push({
    id, date: '2026-01-10', created: 1, condition: 'dry', notes: 'NOTES_MARKER_EXCLUDED',
    observations: [{ metric: '21', view: '', value: 0 }],
    events: [{ type: 'routine', note: 'EVENT_NOTE_EXCLUDED' }],
    photos: Object.fromEntries(views.map((view, index) => [view, {
      id: '20000000-0000-4000-8000-' + String(index).padStart(12, '0'),
      blob: new Blob([view], { type: 'image/jpeg' }),
    }])),
  })
  const allMetricIds = Array.from({ length: 33 }, (_, i) => String(i + 1).padStart(2, '0'))
  const plan = planAnalysis(journal, { sessionIds: [id], views, metrics: allMetricIds })
  const reviewed = prepareRequest(plan, copiesFor(plan), model, 'high')
  const context = JSON.parse(reviewed.contextText)
  assert.deepEqual(Object.keys(context.observations).sort(), REVIEW_METRICS.map(metric => metric.id))
  assert.equal(plan.photos.length, views.length)
  assert.ok(plan.checks.length > 8 && plan.checks.length <= 64)
  // One topic never rates the same photo twice.
  assert.equal(new Set(plan.checks.map(check => check.view + ':' + topicOf(check.metric).id)).size, plan.checks.length)
  assert.ok(!reviewed.body.includes('EXCLUDED'))
  const findings = readAnalysis(envelope(result(plan)), plan, reviewed)
  const report = makeReport(plan, findings, model, 'high', '')
  assert.equal(report.findings.length, plan.checks.length)
  assert.ok(report.findings.every(finding => finding.value === 0 && finding.photoIds.length === 1))
  assert.deepEqual(report.photoIds, plan.photos.map(photo => photo.id))
  assert.equal(report.model, model)
  assert.ok(report.text.length <= 12_000)
  journal.reports.push(report)
  validate(journal)
  const coverage = topicCoverage(journal, plan, findings)
  assert.deepEqual(coverage.map(row => row.name), TOPICS.map(topic => topic.name))
  assert.equal(coverage.find(row => row.id === '21').covered, false, 'only the person can tell')
  assert.match(coverage.find(row => row.id === '32').detail, /does not measure/)
  assert.deepEqual(coverage.filter(row => !row.covered).map(row => row.id), ['32', '21'])
})

test('selection and prepared request enforce photo, finding and model bounds without sending', () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, selection)
  assert.throws(() => prepareRequest(plan, copiesFor(plan), 'unknown-model', 'medium'), /model and reasoning/)
  assert.throws(() => prepareRequest(plan, copiesFor(plan), model, 'maximum'), /model and reasoning/)
  assert.throws(() => prepareRequest(plan, new Map(), model, 'medium'), /every selected photo/)
  const excess = { ...plan, checks: Array.from({ length: 65 }, () => plan.checks[0]) }
  assert.throws(() => prepareRequest(excess, copiesFor(plan), model, 'medium'), /64 findings/)
})

test('guided capture returns only the affected angle, observations and comparator for each date case', () => {
  const plan = { baselineId: 'JAN' }
  const angle = { sessionId: 'JUL', date: '2026-07-12', view: 'crown', metrics: ['10'], peerId: 'JAN' }
  assert.deepEqual(retakeOptions(plan, angle, '2026-07-12'), {
    editId: 'JUL', view: 'crown',
    returnToAI: { sessionIds: ['JAN', 'JUL'], views: ['crown'], metrics: ['10'], baselineId: 'JAN' },
  })
  assert.deepEqual(retakeOptions(plan, angle, '2026-08-10'), {
    view: 'crown',
    returnToAI: { sessionIds: ['JAN'], views: ['crown'], metrics: ['10'], baselineId: 'JAN' },
  })
  const pastBaseline = { ...angle, sessionId: 'JAN', date: '2026-01-10', peerId: undefined }
  assert.deepEqual(retakeOptions(plan, pastBaseline, '2026-08-10'), {
    view: 'crown', returnToAI: { sessionIds: [], views: ['crown'], metrics: ['10'] },
  })
})

test('fictional damp comparison offers a scoped retake before and after the preset result', async t => {
  const navigation = []
  const options = { sessionIds: ['JAN', 'APR', 'JUL'], views: ['crown', 'front'], metrics: ['08', '10'], baselineId: 'APR' }
  const { root } = mountFixture(t, { demo: true, options, go: (...args) => navigation.push(args) })
  const sent = () => withText(root, 'button', 'Send for analysis')
  assert.equal(withText(root, 'summary', 'Missing photos (2)').parentNode.open, true)
  await preview(root)
  assert.ok(withText(root, 'summary', 'Hair was not equally dry in 1 pair'))
  assert.ok(!sent())
  withText(root, 'button', 'View sample report').click()
  assert.ok(withText(root, 'p', 'Cannot assess from these photos.'))
  assert.ok(withText(root, 'summary', 'Questions before a retake'))
  withText(root, 'button', 'Capture Front in a new check-in').click()
  assert.deepEqual(navigation, [['capture', {
    view: 'front',
    returnToAI: { sessionIds: ['JUL'], views: ['front'], metrics: ['08'] },
  }]])
  assert.ok(!sent())
})

function choose(root, question, value) {
  const label = all(root, item => item.tag === 'label' && item.children[0]?.textContent === question)[0]
  assert.ok(label, question)
  const input = label.children[1]
  input.value = value
  input.dispatchEvent(new Event('change'))
}

test('follow-up sends only answered choices and the original reviewed copies for one finding with fresh consent', async t => {
  const requests = []
  const { root, journal } = mountFixture(t, {
    options: { ...selection, views: ['crown', custom] },
    fetchMock: async (url, options) => {
      assert.equal(url, OPENAI_ENDPOINT)
      const payload = JSON.parse(options.body)
      requests.push(payload)
      const { checks } = JSON.parse(payload.input[0].content[0].text)
      return Response.json(envelope({ findings: checks.map(({ ref, evidence }, index) => ({
        check: ref, evidence, outcome: 'similar', uncertainty: 'moderate',
        comparability: requests.length === 1 && index === 0 ? 'limited' : 'matched',
        issues: requests.length === 1 && index === 0 ? ['lighting'] : [],
      })) }))
    },
  })
  await preview(root)
  choose(root, 'Photo framing', 'cover')
  await tick()
  enterKey(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(requests.length, 1)
  withText(root, 'button', 'Save report').click()
  await tick()
  const first = structuredClone(journal().reports[0])
  const question = 'Was the light or glare similar in both photos?'
  choose(root, question, 'similar')
  withText(root, 'button', 'Skip questions').click()
  assert.equal(withText(root, 'button', 'Prepare follow-up preview').disabled, true)
  assert.equal(requests.length, 1)
  choose(root, question, 'similar')
  withText(root, 'button', 'Prepare follow-up preview').click()
  assert.ok(withText(root, 'h1', 'Review follow-up'))
  assert.ok(withText(root, 'li', question + ' Similar light'))
  assert.deepEqual(all(root, node => node.tag === 'img').map(node => node.src), [
    jpeg('COVERED_COPY'), jpeg('CLEAR_COPY'),
  ])
  assert.equal(requests.length, 1)
  const outgoing = withText(root, 'button', 'Send follow-up for analysis')
  assert.equal(outgoing.disabled, true)
  outgoing.click()
  assert.equal(requests.length, 1)
  enterKey(root)
  outgoing.click()
  outgoing.click()
  await tick()
  assert.equal(requests.length, 2)
  const [context, ...images] = requests[1].input[0].content
  const decoded = JSON.parse(context.text)
  assert.deepEqual(decoded.clarificationAnswers, [{ question: 'lighting', answer: 'similar' }])
  assert.deepEqual(decoded.checks.map(check => [check.ref, check.metric]), [['c1', '10']])
  assert.deepEqual(images, requests[0].input[0].content.slice(1, 5))
  assert.ok(!context.text.includes('EXCLUDED'))
  assert.equal(journal().reports.length, 1)
  assert.deepEqual(journal().reports[0], first)
  withText(root, 'button', 'Save report').click()
  await tick()
  assert.equal(journal().reports.length, 2)
  assert.match(journal().reports[1].text, /Your answer · Lighting · similar/)
  assert.deepEqual(journal().reports[0], first)
  withText(root, 'button', 'Back to earlier report').click()
  assert.ok(withText(root, 'h1', 'AI review report'))
  assert.equal(withText(root, 'button', 'Save report').hidden, true)
})

test('a missing hair condition is recorded in place', async t => {
  const initial = journalFixture()
  initial.sessions.find(session => session.id === 'JUL').condition = 'unknown'
  const { root, journal } = mountFixture(t, { initial, options: { ...selection } })
  choose(root, 'Hair on Jul 12, 2026', 'dry')
  await tick()
  assert.equal(journal().sessions.find(session => session.id === 'JUL').condition, 'dry')
  assert.equal(withText(root, 'h2', 'Was your hair dry or wet?'), undefined)
})

test('a check-in used by a saved report keeps its hair condition until it is edited', t => {
  const initial = journalFixture()
  initial.sessions.find(session => session.id === 'JUL').condition = 'unknown'
  initial.reports = [{ id: 'R', sessionIds: ['JUL'], photoIds: [], text: '', findings: [] }]
  const { root } = mountFixture(t, { initial, options: { ...selection } })
  assert.ok(withText(root, 'button', 'Add for Jul 12, 2026'))
  assert.equal(all(root, node => node.tag === 'label' && node.children[0]?.textContent === 'Hair on Jul 12, 2026').length, 0)
})

test('unrecorded moisture stays unassessed locally until matching answers are confirmed', async t => {
  const initial = journalFixture()
  initial.sessions.find(session => session.id === 'JUL').condition = 'unknown'
  const { root } = mountFixture(t, { initial, options: selection })
  await preview(root)
  assert.equal(all(root, node => node.type === 'password').length, 0)
  withText(root, 'button', 'See comparison limits').click()
  assert.ok(withText(root, 'h1', 'Comparison limits'))
  const next = withText(root, 'button', 'Prepare follow-up preview')
  assert.ok(next.disabled)
  const title = 'Was the hair dry, damp or wet in P2 · Jul 12, 2026?'
  choose(root, title, 'wet')
  assert.ok(next.disabled)
  choose(root, title, 'dry')
  assert.equal(next.disabled, false)
  next.click()
  const previewText = all(root, node => node.tag === 'pre')[0].textContent
  assert.match(previewText, /"clarificationAnswers":\[{"question":"condition","photo":"p2","answer":"dry"}\]/)
  assert.equal(withText(root, 'button', 'Send follow-up for analysis').disabled, true)
  withText(root, 'button', 'Back to report').click()
  assert.ok(withText(root, 'p', 'Cannot assess from these photos.'))
  assert.equal(withText(root, 'button', 'Prepare follow-up preview').disabled, false)
})

test('adverse style, color, lighting and unknown conditions require abstention even if a model claims a match', () => {
  const plan = planAnalysis(journalFixture(), selection)
  const check = plan.checks[0]
  for (const [type, value, issue] of [
    ['lighting', 'different', 'lighting'], ['styling', 'changed', 'styling'], ['color', 'changed', 'styling'],
  ]) {
    const targeted = followUpPlan(plan, check, ['lighting'], new Map([[type, value]]))
    assert.equal(comparisonBlocker(targeted, check), issue)
    const prepared = prepareRequest(targeted, copiesFor(targeted), model, 'medium')
    assert.throws(() => readAnalysis(envelope(result(targeted)), targeted, prepared), /unsupported result/)
    const findings = result(targeted).findings.map(finding => ({
      ...finding, outcome: 'cannot_assess', comparability: 'unusable', uncertainty: 'high', issues: [issue],
    }))
    assert.deepEqual(readAnalysis(envelope({ findings }), targeted, prepared), findings)
  }
  const bad = { ...plan, answers: [{ question: 'color', answer: 'PRIVATE_ARBITRARY_TEXT' }] }
  assert.throws(() => prepareRequest(bad, copiesFor(bad), model, 'medium'), /answer from the review options/)
  const unknown = journalFixture()
  unknown.sessions.find(session => session.id === 'JUL').condition = 'unknown'
  const unrecorded = planAnalysis(unknown, selection)
  const prepared = prepareRequest(unrecorded, copiesFor(unrecorded), model, 'medium')
  assert.throws(() => readAnalysis(envelope(result(unrecorded)), unrecorded, prepared), /unsupported result/)
})

test('default scope includes every matching topic when it fits and respects a focused starting selection', async t => {
  const expected = REVIEW_METRICS.filter(metric => metric.views.includes('crown'))
  await t.test('without favorite or focus', async sub => {
    const { root } = mountFixture(sub, { options: { sessionIds: ['JAN'], views: ['crown'] } })
    await preview(root)
    const protocol = all(root, node => node.tag === 'pre')[0].textContent
    for (const metric of expected) assert.match(protocol, new RegExp(metric.name))
    assert.ok(withText(root, 'li', 'Crown · ' + expected.map(metric => topicName(metric.id)).join(', ') + ' · P1'))
  })
  await t.test('with explicit focus and optional expansion', async sub => {
    const { root } = mountFixture(sub, { options: { sessionIds: ['JAN'], views: ['crown'], metrics: ['10'] } })
    await preview(root)
    assert.ok(withText(root, 'li', 'Crown · P1'))
    withText(root, 'button', 'Edit selection').click()
    for (const label of all(root, node => node.tag === 'label' && TOPICS.some(({ name }) => all(node, item => item.textContent === name).length))) {
      const [box] = all(label, node => node.type === 'checkbox')
      if (!box || box.checked || label.hidden) continue
      box.checked = true
      box.dispatchEvent(new Event('change'))
    }
    await preview(root)
    assert.ok(withText(root, 'li', 'Crown · ' + expected.map(metric => topicName(metric.id)).join(', ') + ' · P1'))
  })
})

test('a saved dry clarification keeps the same finding in the report, Insights and coverage', async t => {
  const initial = journalFixture()
  const april = initial.sessions.find(session => session.id === 'APR')
  april.events = [{ type: 'routine', note: 'Kept local' }]
  initial.sessions.find(session => session.id === 'JUL').condition = 'unknown'
  const ids = new Map()
  for (const [index, session] of initial.sessions.entries()) {
    const suffix = String(index + 1).padStart(12, '0')
    const id = '10000000-0000-4000-8000-' + suffix
    ids.set(session.id, id)
    session.id = id
    for (const [photoIndex, photo] of Object.values(session.photos).entries())
      photo.id = '2000000' + photoIndex + '-0000-4000-8000-' + suffix
  }
  const options = { ...selection, sessionIds: selection.sessionIds.map(id => ids.get(id)) }
  const requests = []
  const { root, journal } = mountFixture(t, {
    initial, options,
    fetchMock: async (_url, options) => {
      const payload = JSON.parse(options.body)
      const context = JSON.parse(payload.input[0].content[0].text)
      requests.push(context)
      const [{ ref, evidence }] = context.checks
      return Response.json(envelope({ findings: [{
        check: ref, evidence, outcome: 'more', comparability: 'matched', uncertainty: 'low', issues: [],
      }] }))
    },
  })
  await preview(root)
  choose(root, 'Photo framing', 'cover')
  await tick()
  withText(root, 'button', 'See comparison limits').click()
  choose(root, 'Was the hair dry, damp or wet in P2 · Jul 12, 2026?', 'dry')
  withText(root, 'button', 'Prepare follow-up preview').click()
  enterKey(root)
  withText(root, 'button', 'Send follow-up for analysis').click()
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].photos[1].condition, 'unknown')
  assert.deepEqual(requests[0].clarificationAnswers, [{ question: 'condition', photo: 'p2', answer: 'dry' }])
  withText(root, 'button', 'Save report').click()
  await tick()
  validate(journal())
  const [report] = journal().reports
  assert.match(report.text, /More visible crown coverage in the later photo/)
  assert.equal(report.findings[0].clarifiedCondition, 'dry')
  assert.equal(report.findings[0].value, 4)
  const insights = insightsData(journal())
  assert.equal(reading(insights.changes[0], true), 'More visible crown coverage')
  assert.deepEqual(insights.changes[0].frames.map(frame => frame.condition), ['dry', 'dry'])
  assert.equal(insights.photos.get(report.findings[0].photoIds[1]).condition, 'unknown')
  assert.equal(journal().sessions.find(session => session.id === ids.get('JUL')).condition, 'unknown')
  const plan = planAnalysis(journal(), options)
  assert.equal(topicCoverage(journal(), plan).find(row => row.id === '10').covered, true)
  const legacy = structuredClone(journal())
  delete legacy.reports[0].findings[0].clarifiedCondition
  validate(legacy)
  assert.equal(insightsData(legacy).changes[0].value, null)
  assert.equal(topicCoverage(legacy, plan).find(row => row.id === '10').covered, false)
})

test('makeReport saves moisture only for usable pairs with matching explicit answers to every unknown', () => {
  const base = journalFixture()
  const known = planAnalysis(base, selection)
  assert.equal(makeReport(known, result(known).findings, model, 'medium', '').findings[0].clarifiedCondition, undefined)
  for (const id of ['JAN', 'JUL']) base.sessions.find(session => session.id === id).condition = 'unknown'
  const original = planAnalysis(base, selection)
  const [check] = original.checks
  const both = followUpPlan(original, check, ['unclear'], new Map([['condition-p1', 'damp'], ['condition-p2', 'damp']]))
  const finding = { ...result(both).findings[0], comparability: 'limited', uncertainty: 'moderate', issues: ['lighting'] }
  assert.equal(makeReport(both, [finding], model, 'medium', '').findings[0].clarifiedCondition, 'damp')
  const unavailable = { ...finding, outcome: 'cannot_assess', comparability: 'unusable', uncertainty: 'high' }
  assert.equal(makeReport(both, [unavailable], model, 'medium', '').findings[0].clarifiedCondition, undefined)
  for (const values of [new Map([['condition-p1', 'damp']]), new Map([['condition-p1', 'damp'], ['condition-p2', 'wet']])]) {
    const unresolved = followUpPlan(original, check, ['unclear'], values)
    assert.equal(comparisonBlocker(unresolved, check), 'unclear')
  }
})

test('session settings share defaults, one revocable credential and content-free usage with analysis', async t => {
  const aiSession = {}
  let requests = 0
  const fetchMock = async (url, options) => {
    requests++
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    const body = JSON.parse(options.body)
    assert.equal(body.model, 'gpt-6-luna')
    assert.equal(body.reasoning.effort, 'low')
    return Response.json({ ...providerResult(body), usage: { input_tokens: 400, output_tokens: 50 } })
  }
  const settings = mountScreen(t, mountAISettings, { aiSession, fetchMock })
  const [modelField, effort] = all(settings.root, node => node.tag === 'select')
  modelField.value = 'gpt-6-luna'
  effort.value = 'low'
  for (const field of [modelField, effort]) field.dispatchEvent(new Event('change'))
  const input = enterKey(settings.root)
  withText(settings.root, 'button', 'Use until lock').click()
  assert.equal(input.value, '')
  assert.equal(JSON.stringify(aiSession), '{}')
  settings.cleanup()
  const analysis = mountFixture(t, { aiSession, fetchMock })
  await preview(analysis.root)
  assert.equal(all(analysis.root, node => node.type === 'password').length, 0)
  withText(analysis.root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(requests, 1)
  assert.ok(withText(analysis.root, 'button', 'Save report'))
  const next = mountScreen(t, mountAISettings, { aiSession, fetchMock })
  const usage = mountScreen(t, mountAIUsage, { aiSession, fetchMock })
  assert.ok(all(usage.root, node => node.textContent.includes('400 tokens sent')).length)
  assert.deepEqual(Object.keys(aiSession.readAI().usage[0]), ['feature', 'model', 'usage'])
  withText(next.root, 'button', 'Clear key').click()
  assert.equal(aiSession.readAI().key, undefined)
  const unkeyed = mountFixture(t, { aiSession, fetchMock })
  await preview(unkeyed.root)
  assert.equal(withText(unkeyed.root, 'button', 'Send for analysis').disabled, true)
  clearAISession(aiSession)
  assert.deepEqual(aiSession, {})
})

test('switching accounts or clearing the session during preflight blocks analysis', async t => {
  for (const action of ['switch', 'clear']) {
    let calls = 0
    const drive = { connection: { accountId: 'fictional-one' } }
    const aiSession = {}
    const { root } = mountFixture(t, {
      drive, aiSession,
      assertCurrent: async () => {
        if (action === 'switch') drive.connection.accountId = 'fictional-two'
        else clearAISession(aiSession)
      },
      fetchMock: () => { calls++ },
    })
    await preview(root)
    enterKey(root)
    withText(root, 'button', 'Send for analysis').click()
    await tick()
    assert.equal(calls, 0)
  }
})

test('Compare and Insights handoffs preserve selected check-ins, exact custom angle, baseline and topic in AI', async t => {
  const initial = journalFixture()
  initial.prefs.custom[0].label = 'Crown'
  initial.prefs.favorites = ['02']
  const options = { sessionIds: ['JAN', 'JUL'], views: [custom], baselineId: 'JUL', metrics: ['10'] }
  const { root } = mountFixture(t, { initial, options })
  await preview(root)
  const captions = all(root, node => node.tag === 'figcaption').map(node => node.textContent)
  assert.deepEqual(captions, [
    'P1 · Jan 10, 2026 · Crown · Custom 1 · dry', 'P2 · Jul 12, 2026 · Crown · Custom 1 · dry',
  ])
  const protocol = all(root, node => node.tag === 'pre')[0].textContent
  const context = JSON.parse(protocol.split('Selected context\n')[1].split('\n\n')[0])
  assert.deepEqual(context.photos.map(({ date, angle }) => [date, angle]), [
    ['2026-01-10', 'custom'], ['2026-07-12', 'custom'],
  ])
  assert.deepEqual(context.checks.map(({ baseline, evidence, metric }) => ({ baseline, evidence, metric })),
    [{ baseline: 'p2', evidence: ['p1', 'p2'], metric: '10' }])
})

test('AI refuses a changed handoff before even preparing a replacement or newly filled gap', async t => {
  for (const edit of [
    sessions => { sessions.find(row => row.id === 'JAN').photos.crown.id = 'RETAKE' },
    sessions => { sessions.find(row => row.id === 'JAN').photos.crown.blob = new Blob(['replacement']) },
    sessions => { sessions.find(row => row.id === 'APR').photos.crown = { id: 'AVAILABLE' } },
  ]) {
    const initial = journalFixture()
    const options = { ...selection, baselineId: 'JAN' }
    const { root } = mountFixture(t, { initial, options })
    edit(initial.sessions)
    await preview(root)
    assert.ok(all(root, node => node.textContent.includes('selected photos changed')).length)
    assert.equal(all(root, node => node.tag === 'img').length, 0)
    const refreshed = mountFixture(t, { initial, options })
    assert.ok(withText(refreshed.root, 'h2', 'Check your selection'))
  }
})

test('analysis save checks account and AI session before queueing and inside the writer', async t => {
  for (const timing of ['before', 'queued']) {
    for (const change of ['account', 'clear']) {
      await t.test(timing + ' · ' + change, async t => {
        const aiSession = {}
        const drive = { connection: { accountId: 'fictional-a' } }
        const invalidate = () => {
          if (change === 'account') drive.connection.accountId = 'fictional-b'
          else clearAISession(aiSession)
        }
        let queued = 0
        const { root, journal, saves } = mountFixture(t, {
          aiSession, drive,
          fetchMock: async (_, options) => Response.json(providerResult(JSON.parse(options.body))),
          beforeUpdate() {
            queued++
            if (timing === 'queued') invalidate()
          },
        })
        await preview(root)
        enterKey(root)
        withText(root, 'button', 'Send for analysis').click()
        await tick()
        if (timing === 'before') invalidate()
        withText(root, 'button', 'Save report').click()
        await tick()
        assert.equal(queued, timing === 'queued' ? 1 : 0)
        assert.equal(journal().reports.length, 0)
        assert.equal(saves(), 0)
      })
    }
  }
})

test('analysis denies contradictory message completion while retaining validated usage for rejected replies', async t => {
  const aiSession = {}
  let calls = 0
  const { root } = mountFixture(t, { aiSession, fetchMock: async (_, options) => {
    const body = providerResult(JSON.parse(options.body))
    body.usage = { input_tokens: 1200, output_tokens: 220, total_tokens: 1420 }
    if (++calls === 1) body.output[0].status = 'incomplete'
    else body.output[0].content[0].text = '{"findings":[]}'
    return Response.json(body)
  } })
  await preview(root)
  for (let index = 1; index <= 2; index++) {
    enterKey(root)
    if (index > 1) allowRetry(root)
    withText(root, 'button', 'Send for analysis').click()
    await tick()
    assert.equal(calls, index)
    assert.equal(withText(root, 'button', 'Save report'), undefined)
    const entries = aiSession.readAI().usage
    assert.equal(entries.length, index)
    assert.match(entries[0].usage, /1,200 input tokens and 220 output tokens/)
  }
})

test('consent must follow preparation and a stopped preflight releases controls before its check settles', async t => {
  const checks = []
  let requests = 0
  const { root } = mountFixture(t, {
    assertCurrent: () => new Promise(resolve => checks.push(resolve)),
    fetchMock: () => { requests++ },
  })
  withText(root, 'button', 'Prepare photo preview').click()
  enterKey(root)
  assert.equal(withText(root, 'button', 'Send for analysis').disabled, true)
  await tick()
  const send = withText(root, 'button', 'Send for analysis')
  const back = withText(root, 'button', 'Edit selection')
  const stop = withText(root, 'button', 'Stop waiting')
  assert.equal(send.disabled, false)
  send.click()
  assert.equal(back.disabled, true)
  stop.click()
  assert.equal(back.disabled, false)
  assert.equal(stop.hidden, true)
  assert.equal(send.disabled, true)
  enterKey(root)
  send.click()
  checks[0]()
  await tick()
  assert.equal(back.disabled, true)
  assert.equal(stop.hidden, false)
  stop.click()
  back.click()
  checks[1]()
  await tick()
  assert.equal(requests, 0)
  assert.ok(withText(root, 'button', 'Prepare photo preview'))
})

test('analysis rejects changed Blob identity and custom labels after preparation even with the same photo ID', async t => {
  for (const change of ['blob', 'label']) {
    const initial = journalFixture()
    let requests = 0
    const { root } = mountFixture(t, {
      initial, options: { sessionIds: ['JAN'], views: [custom], metrics: ['10'] },
      assertCurrent: async () => {
        if (change === 'label') initial.prefs.custom[0].label = 'A different angle'
        else initial.sessions.find(row => row.id === 'JAN').photos[custom].blob = new Blob(['different'])
      },
      fetchMock: () => { requests++ },
    })
    await preview(root)
    enterKey(root)
    withText(root, 'button', 'Send for analysis').click()
    await tick()
    assert.equal(requests, 0)
    assert.ok(all(root, node => node.textContent.includes('photo changed')).length)
  }
})

test('analysis rejects a changed same-day check-in number before preview and before sending', async t => {
  for (const phase of ['preview', 'send']) await t.test(phase, async t => {
    const initial = journalFixture()
    const renumber = () => {
      initial.sessions.push({
        id: 'EARLIER', created: 0, date: '2026-01-10', condition: 'dry',
        photos: { crown: { id: 'OTHER', blob: new Blob(['OTHER']) } },
      })
    }
    let calls = 0
    const { root } = mountFixture(t, {
      initial, assertCurrent: async () => renumber(), fetchMock: () => { calls++ },
    })
    if (phase === 'preview') renumber()
    await preview(root)
    if (phase === 'preview') {
      assert.equal(all(root, item => item.tag === 'img').length, 0)
      assert.ok(all(root, item => item.textContent.includes('selected photos changed')).length)
    } else {
      enterKey(root)
      withText(root, 'button', 'Send for analysis').click()
      await tick()
      assert.equal(calls, 0)
      assert.ok(all(root, item => item.textContent.includes('Nothing sent')).length)
    }
  })
})

test('analysis remembers a sent review only, preserves preview and blocks replaced photos and stale approvals', async t => {
  const { vault, values } = reviewStorage(t)
  const ctx = { vault, aiSession: {}, demo: false, options: { sessionIds: ['JAN'], metrics: ['10'] } }
  sessionFor(ctx).key = key
  const requests = []
  const initial = journalFixture()
  delete initial.sessions.find(item => item.id === 'JAN').photos[custom]
  const run = () => mountFixture(t, { ...ctx, initial: structuredClone(initial), fetchMock: async (_, options) => {
    const payload = JSON.parse(options.body)
    requests.push(payload)
    return Response.json(providerResult(payload))
  } })
  const first = run()
  assert.ok(withText(first.root, 'p', 'The AI looks at Crown in 1 photo.'))
  const remember = root => all(root, node => node.tag === 'label' &&
    node.children.some(child => child.textContent.startsWith('Don’t ask again')))[0].children[0]
  await preview(first.root)
  remember(first.root).checked = true
  withText(first.root, 'button', 'Edit selection').click()
  assert.equal(values.size, 0)
  await preview(first.root)
  assert.equal(remember(first.root).checked, false)
  remember(first.root).checked = true
  withText(first.root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(values.size, 1)
  const next = run()
  const send = withText(next.root, 'button', 'Send for analysis')
  send.click()
  send.click()
  await tick()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0], requests[1])
  assert.ok(withText(next.root, 'button', 'Save report'))
  const changed = run()
  const current = changed.journal().sessions.find(item => item.id === 'JAN')
  current.photos.crown = { id: 'replaced', blob: new Blob(['replaced']) }
  withText(changed.root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(requests.length, 2)
  assert.ok(all(changed.root, node => node.textContent.includes('photo changed')).length)
  const stale = run()
  reviewChoice(ctx, 'analysis').restore()
  withText(stale.root, 'button', 'Send for analysis').click()
  await tick()
  assert.ok(withText(stale.root, 'h1', 'Review photos'))
  assert.equal(requests.length, 2)
  assert.equal(withText(run().root, 'button', 'Send for analysis'), undefined)
})

test('stopping direct analysis during JPEG preparation prevents any late send', async t => {
  const { vault } = reviewStorage(t)
  const ctx = { vault, aiSession: {}, demo: false }
  sessionFor(ctx).key = key
  reviewChoice(ctx, 'analysis').remember()
  let calls = 0
  const { root } = mountFixture(t, { ...ctx, fetchMock: () => { calls++ } })
  withText(root, 'button', 'Send for analysis').click()
  withText(root, 'button', 'Stop waiting').click()
  await tick()
  assert.equal(calls, 0)
  assert.ok(withText(root, 'button', 'Prepare photo preview'))
})

test('a report opens with a summary that never calls a limited comparison a real change', () => {
  const plan = { mode: 'comparison', checks: ['02', '06', '08'].map(metric => ({ metric })) }
  const finding = (outcome, comparability) => ({ outcome, comparability })
  const text = summarize(plan, [finding('possibly_more', 'limited'), finding('similar', 'matched'), finding('cannot_assess', 'unusable')])
  assert.match(text, /^Possibly more visible scalp in the later photo \(Thinning\)\. Light, styling or camera position may explain it/)
  assert.match(text, /No clear difference: [^.]+\./)
  assert.match(text, /Could not be judged: [^.]+\.$/)
  const same = summarize(plan, plan.checks.map(() => finding('similar', 'matched')))
  assert.equal(same, 'No clear difference found.')
})

test('a paid report survives a backup that renames its photos, and links to the new ones', async t => {
  let current
  const { root, journal } = mountFixture(t, {
    options: { sessionIds: ['JAN'], views: ['crown'] },
    fetchMock: async (_, options) => {
      const { photos } = current().sessions.find(row => row.id === 'JAN')
      photos.crown = { id: 'SMALLER_COPY', blob: new Blob(['small'], { type: 'image/jpeg' }),
        remote: { fileId: 'FILE', sha256: 'HASH', sourceId: photos.crown.id, preview: true } }
      const { checks } = JSON.parse(JSON.parse(options.body).input[0].content[0].text)
      return Response.json(envelope({ findings: checks.map(({ ref, evidence }) => ({
        check: ref, evidence, outcome: 'level_0', comparability: 'single', uncertainty: 'low', issues: [] })) }))
    },
  })
  current = journal
  await preview(root)
  enterKey(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  withText(root, 'button', 'Save report').click()
  await tick()
  const [report] = journal().reports
  assert.deepEqual(report.photoIds, ['SMALLER_COPY'])
  assert.ok(report.findings.every(finding => finding.photoIds.join() === 'SMALLER_COPY'))
})

test('a report counts limited findings as assessed and only abstentions as gaps', () => {
  const journal = journalFixture()
  const plan = planAnalysis(journal, { sessionIds: ['JAN', 'JUL'], views: ['crown'], metrics: ['02', '10'] })
  const status = outcome => topicCoverage(journal, plan, plan.checks.map(() => ({ outcome, comparability: 'limited' })))
    .filter(row => ['02', '10'].includes(row.id)).map(row => row.covered)
  assert.deepEqual(status('possibly_more'), [true, true])
  assert.deepEqual(status('cannot_assess'), [false, false])
})

test('two topics with the same sentence about the same photos share one finding', () => {
  const journal = journalFixture()
  // An older report can still hold several scales of one topic.
  const plan = planAnalysis(journal, { ...selection, sessionIds: ['JAN', 'JUL'], metrics: ['10'] })
  plan.checks = ['03', '05', '11'].map((metric, index) => ({ ...plan.checks[0], ref: 'c' + (index + 1), metric }))
  const findings = plan.checks.map(check => ({ check: check.ref, evidence: check.evidence, outcome: 'possibly_less',
    comparability: 'limited', uncertainty: 'moderate', issues: ['lighting'] }))
  const names = id => METRIC_BY_ID[id].name
  const both = names('05') + ', ' + names('11')
  const shared = groupFindings(plan.checks, findings).filter(({ sentence }) => sentence.includes('sparse-looking'))
  assert.equal(shared.length, 1)
  assert.equal(shared[0].topics, both)
  assert.equal(shared[0].details.length, 1)

  const report = makeReport(plan, findings, model, 'low', '')
  assert.equal(report.text.match(/^Possibly less extent of sparse-looking areas/gm).length, 1)
  assert.ok(report.text.includes(both))
  assert.equal(report.findings.length, plan.checks.length, 'each topic is still saved on its own')

  // Different certainty stays visible under the shared sentence.
  findings.at(-1).uncertainty = 'low'
  const apart = groupFindings(plan.checks, findings).find(({ sentence }) => sentence.includes('sparse-looking'))
  assert.deepEqual(apart.details.map(detail => detail.split(': ')[0]), [names('05'), names('11')])
  // Topics that share a reason share its line too.
  const reasons = ['lighting', 'lighting', 'framing']
  const [first] = plan.checks
  const unclear = groupFindings(['03', '05', '11'].map(metric => ({ ...first, metric })), reasons.map(issue =>
    ({ outcome: 'cannot_assess', comparability: 'unusable', uncertainty: 'high', issues: [issue] })))
  assert.equal(unclear.length, 1)
  assert.deepEqual(unclear[0].details.map(detail => detail.split(': ')[0]), [names('03') + ', ' + names('05'), names('11')])

  // A saved review reads the same as the new report did, from its stored findings alone.
  const saved = savedReview(report)
  assert.deepEqual(saved.groups.map(({ sentence, topics }) => [sentence, topics]),
    groupFindings(plan.checks, findings).map(({ sentence, topics }) => [sentence, topics]))
  assert.equal(saved.summary, summarize(plan, findings))
  assert.equal(savedReview({ text: 'An early report without findings' }), undefined)
})

test('a model chosen in a review ends with it, unless it is made the default', async t => {
  const aiSession = {}
  const screen = mountFixture(t, { aiSession })
  const modelField = root => all(root, node => node.tag === 'select' && node.children.some(option => option.value === 'gpt-6-luna'))[0]
  const pick = value => {
    const field = modelField(screen.root)
    field.value = value
    field.dispatchEvent(new Event('change'))
  }
  await preview(screen.root)
  pick('gpt-6-luna')
  assert.equal(aiSession.readAI().model, model)
  assert.ok(withText(screen.root, 'p', 'For this review only. Your default stays GPT 6.2 Sol · Medium.'))
  screen.cleanup()
  const next = mountFixture(t, { aiSession })
  await preview(next.root)
  const field = modelField(next.root)
  assert.equal(field.children.find(option => option.selected).value, model)
  field.value = 'gpt-6-luna'
  field.dispatchEvent(new Event('change'))
  withText(next.root, 'button', 'Make this my default').click()
  assert.equal(aiSession.readAI().model, 'gpt-6-luna')
})

test('Settings returns to the prepared photos with their edits, model and nothing else', async t => {
  const aiSession = {}
  let ctx
  const options = { sessionIds: ['JAN'], views: ['crown'] }
  const mount = (root, value) => mountAI(root, ctx = value)
  const first = mountScreen(t, mount, { initial: journalFixture(), options, aiSession })
  await preview(first.root)
  const framing = all(first.root, node => node.tag === 'select' && node.children.some(option => option.value === 'cover'))[0]
  framing.value = 'cover'
  framing.dispatchEvent(new Event('change'))
  await tick()
  const kept = ctx.snapshot()
  first.cleanup()
  const again = mountScreen(t, mount, { initial: first.journal(), options: kept, aiSession })
  await tick()
  assert.ok(withText(again.root, 'h1', 'Review photos'))
  assert.equal(all(again.root, node => node.tag === 'img')[0].src, jpeg('COVERED_COPY'))
  withText(again.root, 'button', 'Edit selection').click()
  assert.ok(withText(again.root, 'h1', 'AI review'))
  // Another account never sees it.
  const stale = ctx.snapshot()
  stale.resume = kept.resume
  const other = mountScreen(t, mount, { initial: first.journal(), options: stale, aiSession: {} })
  assert.ok(withText(other.root, 'h1', 'AI review'))
})

test('a paid report is stored without photos and warns only when it could not be', async t => {
  const { keepReport, loadReports, losesReport, dropReport } = await import('../src/ai-kept.mjs')
  const { sessionFor } = await import('../src/ai-settings.mjs')
  const journal = journalFixture()
  const plan = planAnalysis(journal, { sessionIds: ['JAN'], views: ['crown'], metrics: ['02'] })
  const result = () => ({ plan, framing: new Map([['PHOTO', { mode: 'crop', values: { top: 10 } }]]), copies: new Map([['p1', jpeg('SECRET_COPY')]]),
    findings: [], usage: '', model, effort: 'medium', report: { id: 'REPORT', photoIds: [], findings: [] } })
  let row = { revision: null, value: null }, broken = false
  const store = { read: async () => structuredClone(row), save: async (_, value) => {
    if (broken) throw Error('Full')
    row = { revision: 'r', value: structuredClone(value) }
  } }
  const context = () => ({ aiSession: {}, get: () => journal, privateData: { unsavedReports: store } })
  const first = context()
  await keepReport(first, sessionFor(first), result())
  assert.equal(losesReport(first.aiSession), false)
  assert.doesNotMatch(JSON.stringify(row), /SECRET_COPY|blob/)
  const later = context()
  await loadReports(later)
  const [returned] = sessionFor(later).unsaved
  assert.equal(returned.plan.photos[0].blob, plan.photos[0].blob)
  assert.equal(returned.framing.get('PHOTO').values.top, 10)
  assert.equal(returned.copies.size, 0)
  dropReport(later, sessionFor(later), returned)
  await new Promise(setImmediate)
  assert.deepEqual(row.value, [])
  broken = true
  const full = context()
  await keepReport(full, sessionFor(full), result())
  assert.equal(losesReport(full.aiSession), true)
})

test('a direct send waits for the check of the photos and never starts by itself', async t => {
  const initial = journalFixture()
  const [january, july] = ['JAN', 'JUL'].map(id => initial.sessions.find(item => item.id === id))
  january.photos.crown.blob = new Blob(['one picture'], { type: 'image/jpeg' })
  july.photos.crown.blob = new Blob(['one picture'], { type: 'image/jpeg' })
  const { vault } = reviewStorage(t)
  const ctx = { vault, aiSession: {}, demo: false }
  sessionFor(ctx).key = key
  const requests = []
  const run = () => mountFixture(t, { ...ctx, initial, options: { ...selection }, fetchMock: async (_, options) => {
    requests.push(options)
    return Response.json(providerResult(JSON.parse(options.body)))
  } })
  const first = run()
  await preview(first.root)
  const remember = all(first.root, node => node.tag === 'label' &&
    node.children.some(child => child.textContent.startsWith('Don’t ask again')))[0].children[0]
  remember.checked = true
  withText(first.root, 'button', 'Send for analysis').click()
  await tick()
  const sent = requests.length
  const next = run()
  const send = withText(next.root, 'button', 'Send for analysis')
  assert.equal(send.disabled, true)
  await tick()
  assert.equal(send.disabled, false)
  assert.notEqual(send.className, 'primary')
  assert.ok(all(next.root, node => node.textContent.includes('show the same photo')).length)
  assert.equal(requests.length, sent)
})

test('a report repeats the length change the person measured, with dates, and never sends it', async t => {
  const initial = journalFixture()
  const length = (id, value, view = '') => {
    (initial.sessions.find(session => session.id === id).observations ??= []).push({ metric: '32', view, value })
  }
  length('JAN', 31.25)
  length('JUL', 34)
  length('JUL', 20, 'back')
  initial.sessions.find(session => session.id === 'APR').events = [{ type: 'cut', note: 'CUT_EXCLUDED' }]
  const ids = new Map(initial.sessions.map((session, index) => [session.id, '30000000-0000-4000-8000-' + String(index).padStart(12, '0')]))
  for (const [index, session] of initial.sessions.entries()) {
    session.id = ids.get(session.id)
    for (const [slot, photo] of Object.values(session.photos).entries())
      photo.id = '4000000' + slot + '-0000-4000-8000-' + String(index).padStart(12, '0')
  }
  const bodies = []
  const { root, journal } = mountFixture(t, {
    initial, options: { sessionIds: [ids.get('JAN'), ids.get('JUL')], views: ['crown'], metrics: ['10'] },
    fetchMock: async (_url, { body }) => {
      bodies.push(body)
      const context = JSON.parse(JSON.parse(body).input[0].content[0].text)
      return Response.json(envelope({ findings: context.checks.map(({ ref, evidence }) => ({
        check: ref, evidence, outcome: 'similar', comparability: 'matched', uncertainty: 'low', issues: [] })) }))
    },
  })
  await preview(root)
  enterKey(root)
  withText(root, 'button', 'Send for analysis').click()
  await tick()
  assert.equal(bodies.length, 1)
  assert.doesNotMatch(bodies[0], /31\.25|2\.75|CUT_EXCLUDED|[Ll]ength/)
  const line = 'Hair length you measured · 31.25 cm on Jan 10, 2026 → 34 cm on Jul 12, 2026 (+2.75 cm). Haircut in between on Apr 10, 2026.'
  assert.ok(withText(root, 'p', line))
  assert.ok(withText(root, 'p', 'Taken from your journal, not from the photos. It was not sent to OpenAI.'))
  withText(root, 'button', 'Save report').click()
  await tick()
  validate(journal())
  const [report] = journal().reports
  assert.ok(report.text.split('\n').includes(line))
  assert.deepEqual(savedReview(report).lengths, [line])
})

test('a length change needs one clear reading for the same area on both dates', () => {
  const journal = journalFixture()
  const [jan, jul] = ['JAN', 'JUL'].map(id => journal.sessions.find(session => session.id === id))
  const changes = () => lengthChanges(journal, [jan, jul]).map(({ view, difference }) => [view, difference])
  jan.observations = [{ metric: '32', view: '', value: 10 }]
  jul.observations = [{ metric: '32', view: 'back', value: 12 }]
  assert.deepEqual(changes(), [])
  jul.observations.push({ metric: '32', view: '', value: 9 })
  assert.deepEqual(changes(), [['', -1]])
  journal.sessions.push({ ...jul, id: 'JUL_LATE', observations: [{ metric: '32', view: '', value: 15 }] })
  assert.deepEqual(lengthChanges(journal, [jan, jul, { id: 'JUL_LATE' }]), [])
})

test('new results use topic names, name the angle when angles disagree, and keep the exact scale', () => {
  const journal = journalFixture()
  const crown = planAnalysis(journal, { ...selection, sessionIds: ['JAN', 'JUL'] })
  const views = [['08', 'front', 'Front'], ['08', 'left-temple', 'Left temple'], ['02', 'back', 'Back']]
  const plan = { ...crown, checks: views.map(([metric, view, viewName], i) => ({ ...crown.checks[0], ref: 'c' + i, metric, view, viewName })) }
  const findings = plan.checks.map((check, i) => ({ check: check.ref, evidence: check.evidence, issues: [],
    outcome: i ? 'similar' : 'less', comparability: 'matched', uncertainty: 'low' }))
  const report = makeReport(plan, findings, model, 'low', '')
  assert.ok(report.text.includes('Front · Hairline\n'))
  assert.ok(report.text.includes('Scale · Temple contour'))
  assert.ok(report.text.includes('Back · Thinning\n'))
  assert.deepEqual(report.findings.map(({ metric }) => metric), ['08', '08', '02'], 'stored scales stay as they are')
  assert.equal(summarize(plan, findings),
    'Less temple indentation in the later photo (Front · Hairline). No clear difference: Hairline (Left temple), Thinning.')
  const names = Object.fromEntries(views.map(([, view, name]) => [view, name]))
  assert.equal(savedReview(report, view => names[view]).summary, summarize(plan, findings))

  // An older report with two scales of one topic for one angle keeps them apart.
  const older = ['02', '05'].map(metric => ({ ...plan.checks[0], metric, view: 'crown', viewName: 'Crown' }))
  assert.deepEqual(groupFindings(older, findings.slice(1)).flatMap(({ topics }) => topics.split(', ')),
    ['Thinning', 'Localized thinning appearance'])
})
