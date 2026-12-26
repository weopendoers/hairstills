import { coversText } from '../src/ai.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyJournal } from '../src/shared.mjs'
import { METRICS, METRIC_BY_ID, changeText, comparedFeature } from '../src/metrics.mjs'
import { TOPICS, resultName, topicName, topicOf } from '../src/topics.mjs'
import { describeOutcome, groupFindings, savedReview, summarize } from '../src/ai-findings.mjs'
import { CHANGE_CODES, requestObservation } from '../src/ai-observations.mjs'
import { reading } from '../src/insights-data.mjs'
import { readableFile } from '../src/portability.mjs'
import { trendSummaries } from '../src/trends.mjs'

// Written by hand on purpose. What a person reads as "more" of a topic, and
// whether more on each of its scales means more (1) or less (-1) of it. Names
// that are only a place, such as Crown, have no direction (0).
const TOPIC_DIRECTION = {
  '32': { '32': 1 },
  '08': { '08': 0, '07': 0, '09': 0, '30': 0 },
  '04': { '04': 0 },
  '10': { '10': 0 },
  '02': { '02': 1, '01': -1, '03': -1, '05': 1, '11': 1, '29': -1 },
  '16': { '16': 1, '31': 1 },
  '19': { '19': 1, '20': 1, '22': 1 },
  '21': { '21': 1, '14': 1, '17': -1, '18': 1 },
  '23': { '23': 1, '27': 1 },
  '24': { '24': 1 },
}
// The exact words. "More" always means more of this.
const FEATURE = {
  '01': 'apparent fullness', '02': 'visible scalp', '03': 'visible coverage', '04': 'part width',
  '05': 'extent of sparse-looking areas', '06': 'volume', '07': 'setback of the visible frontal edge',
  '08': 'temple indentation', '09': 'difference between the two sides', '10': 'visible crown coverage',
  '11': 'extent of sparse-looking areas', '12': 'curl', '13': 'apparent strand thickness', '14': 'surface roughness',
  '15': 'lightness of the visible color', '16': 'visible gray or white strands', '17': 'shine', '18': 'visible frizz',
  '19': 'visible split tips', '20': 'visible snapped or frayed ends', '21': 'hair dryness', '22': 'visible rough or frayed areas',
  '23': 'dandruff concern', '24': 'visible scalp redness', '25': 'scalp oiliness', '26': 'scalp dryness',
  '27': 'visible scales or flakes', '28': 'extent of other visible features', '29': 'visible coverage',
  '30': 'hairline indentation', '31': 'visible gray or white strands', '32': 'hair length', '33': 'visible change',
}
const WORDS = ['Less', 'Possibly less', 'No clear difference', 'Possibly more', 'More']

test('every scale has a checked direction, so a new scale or topic cannot slip in without one', () => {
  assert.deepEqual(Object.keys(TOPIC_DIRECTION).sort(), TOPICS.map(({ id }) => id).sort())
  for (const { id, also } of TOPICS) assert.deepEqual(Object.keys(TOPIC_DIRECTION[id]).sort(), [id, ...also].sort())
  assert.deepEqual(METRICS.map(({ id }) => id).sort(), Object.keys(FEATURE).sort())
})

test('all scales say what there is more or less of, in both directions, on every surface', async () => {
  for (const metric of METRICS) {
    const { id } = metric
    assert.equal(comparedFeature(id), FEATURE[id])
    for (const [value, word] of WORDS.entries()) {
      const text = value === 2 ? word : word + ' ' + FEATURE[id]
      assert.equal(changeText(id, value), text)
      if (metric.kind !== 'length') assert.equal(reading({ metric: id, value }, true), text)
      if (metric.source !== 'photo') continue
      assert.equal(requestObservation(id, 'comparison').direction, FEATURE[id], 'the AI answers the same question')
      const finding = { outcome: CHANGE_CODES[value], comparability: 'matched', uncertainty: 'low', issues: [] }
      const check = { metric: id, view: metric.views[0], viewName: 'Angle', evidence: ['p1', 'p2'] }
      const sentence = value === 2 ? 'No clear difference.' : text + ' in the later photo.'
      assert.equal(describeOutcome(finding, check), sentence)
      assert.equal(groupFindings([check], [finding])[0].sentence, sentence)
      const headline = value === 2 ? 'No clear difference found.' : sentence.slice(0, -1) + ' (' + resultName(id) + ').'
      assert.equal(summarize({ mode: 'comparison', checks: [check] }, [finding]), headline)

      const photo = photoId => ({ id: photoId, blob: new Blob(['fictional'], { type: 'image/jpeg' }) })
      const journal = emptyJournal()
      journal.sessions = ['a', 'b'].map((sessionId, i) => ({ id: sessionId, date: '2026-06-0' + (i + 1), created: i,
        condition: 'dry', notes: '', photos: { [check.view]: photo('p' + (i + 1)) } }))
      const saved = { metric: id, view: check.view, value, photoIds: ['p1', 'p2'], comparability: 'matched', uncertainty: 'low', issues: [] }
      journal.reports = [{ id: 'r', created: 3, sessionIds: ['a', 'b'], photoIds: ['p1', 'p2'], model: 'Sample', text: 'As it was', findings: [saved] }]
      const stored = structuredClone(journal.reports)
      assert.equal(savedReview(journal.reports[0]).summary, headline)
      const { records } = JSON.parse(await readableFile(journal, 'json').text())
      const row = records.find(({ type }) => type === 'finding')
      assert.deepEqual([row.topic, row.label, row.direction], [metric.name, word, FEATURE[id]])
      // Overview and the card in Trends use the same summary.
      journal.prefs.favorites = [id]
      const [shown] = trendSummaries(journal)
      assert.equal(shown.latest, text)
      assert.equal(shown.name, resultName(id))
      assert.deepEqual(journal.reports, stored)
    }
  }
})

test('a chart never carries a topic name that its levels contradict', () => {
  for (const scales of Object.values(TOPIC_DIRECTION)) for (const [id, direction] of Object.entries(scales)) {
    if (direction >= 0) continue
    assert.notEqual(resultName(id), topicOf(id).name, id)
    assert.notEqual(topicName(id), topicOf(id).name, id)
    assert.equal(resultName(id), METRIC_BY_ID[id].name)
  }
})

test('the headline of good news says it is more coverage, and opposite angles stay apart', () => {
  const finding = outcome => ({ outcome, comparability: 'matched', uncertainty: 'low', issues: [] })
  const checks = [['02', 'crown', 'Crown'], ['03', 'back', 'Back']].map(([metric, view, viewName]) => ({ metric, view, viewName }))
  assert.equal(summarize({ mode: 'comparison', checks: checks.slice(1) }, [finding('possibly_more')]),
    'Possibly more visible coverage in the later photo (Coverage).', 'an older report')
  assert.equal(summarize({ mode: 'comparison', checks }, [finding('more'), finding('more')]),
    'More visible scalp in the later photo (Thinning). More visible coverage in the later photo (Coverage).')
})

test('a topic takes the same photos in Trends and in an AI review, and names itself in both', () => {
  for (const { id, name, review } of TOPICS) {
    if (!review) { assert.notEqual(METRIC_BY_ID[id].source, 'photo'); continue }
    assert.equal(resultName(review), name)
    // Flakes asks how much they bother the person, which no photo shows.
    if (id !== '23') assert.equal(review, id)
  }
})

test('one sentence says which topics, angles and photos a review covers', () => {
  const check = (metric, viewName) => ({ metric, viewName })
  const cover = (checks, photos) => coversText({ checks, photos: Array(photos).fill({}) })
  assert.equal(cover([check('02', 'Top'), check('02', 'Back'), check('02', 'Top'), check('08', 'Front')], 6),
    'The AI looks at Thinning (Top, Back) and Hairline (Front) in 6 photos.')
  assert.equal(cover([check('10', 'Crown')], 1), 'The AI looks at Crown in 1 photo.')
  assert.equal(cover([], 0), '')
})
