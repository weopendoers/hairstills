import { comparisonBlocker, matchingMoisture } from './ai-clarifications.mjs'
import { contextBetween, insightsData } from './insights-data.mjs'
import { METRIC_BY_ID, comparedFeature, metricApplies } from './metrics.mjs'
import { TOPICS } from './topics.mjs'
import { VIEWS } from './shared.mjs'

export const CHANGE_CODES = ['less', 'possibly_less', 'similar', 'possibly_more', 'more']

const guidanceFor = {
  '01': 'Judge qualitative fullness in the visible region.',
  '02': 'Account for glare, clumping and hair–scalp contrast.',
  '03': 'Judge how continuously hair covers the comparable region.',
  '04': 'Use the same deliberate part. Abstain if the part changes or is hidden.',
  '05': 'Judge only the visibly sparse region within the shared frame.',
  '06': 'Compare hair silhouette and lift with similar length and styling.',
  '07': 'Match framing, head tilt and hair tension. Single-photo categories describe shape only.',
  '08': 'On a temple photo keep left and right separate. On a front photo judge both temples together. Match head tilt and hair tension.',
  '09': 'Use a straight-on view with both sides visible.',
  '10': 'Distinguish the natural whorl from exposure beyond the whorl.',
  '11': 'Describe the visible distribution without assigning a cause.',
  '13': 'Abstain when individual strands are unresolved. Estimate no physical diameter.',
  '14': 'Describe the visible surface independently of strand thickness or curl.',
  '15': 'Compare lightness under similar lighting and white balance. Abstain from direction for hue-only changes.',
  '16': 'Use the same area under similar light. Avoid estimating a whole-head percentage.',
  '17': 'Match light direction and exposure. Reflections alone cannot establish strength or health.',
  '18': 'Judge strands outside the main silhouette in similarly positioned hair.',
  '19': 'Require sharp, clearly resolved hair tips.',
  '20': 'Require sharp close-up evidence. Short strands alone are insufficient.',
  '22': 'Require sharp close-up evidence. Do not infer strength or cause.',
  '24': 'Require visible scalp and account for lighting or color cast.',
  '27': 'Require a sharp scalp close-up. Describe only visible flakes or scales.',
  '28': 'Only describe visible features such as bumps or crusts without identifying a cause.',
}

export const outcomeCodes = metric => Object.fromEntries(metric.labels.map((label, index) => ['level_' + index, label]))

export function requestObservation(id, mode) {
  const metric = METRIC_BY_ID[id]
  const guidance = guidanceFor[id]
  return mode === 'baseline'
    ? { name: metric.name, kind: metric.kind, outcomes: outcomeCodes(metric), guidance }
    : { name: metric.name, direction: comparedFeature(id), guidance }
}

// Saved comparisons whose hair conditions the person clarified.
function clarifiedPairs({ changes }) {
  return new Set(changes.filter(entry => {
    const [before, after] = entry.frames
    return entry.value !== null && entry.clarifiedCondition && matchingMoisture(before.condition, after.condition) &&
      ['matched', 'limited'].includes(entry.comparability)
  }).map(entry => [entry.metric, entry.view, ...entry.photoIds].join(':')))
}

// Which topics a review covers, and in plain words why it leaves the others out.
export function topicCoverage(journal, plan, findings) {
  const checks = plan?.checks ?? []
  const sessions = journal.sessions.filter(session => plan?.dates.some(date => date.id === session.id))
  const clarified = clarifiedPairs(insightsData({ ...journal, sessions }))
  const photoIds = new Map(plan?.photos?.map(photo => [photo.ref, photo.id]))
  const isClarified = check => clarified.has([check.metric, check.view, ...check.evidence.map(ref => photoIds.get(ref))].join(':'))
  return TOPICS.map(({ id, name, review }) => {
    const result = (covered, detail = '') => ({ id, name, covered, detail })
    if (id === '32') return result(false, lengthChanges(journal, sessions).length
      ? 'The report adds the change you measured yourself.' : 'The AI does not measure. Add your own lengths in Trends.')
    if (!review) return result(false, 'Only you can tell. Add it in Trends.')
    const rows = checks.flatMap((check, index) => check.metric === review ? [{ check, finding: findings?.[index] }] : [])
    if (rows.some(({ check, finding }) => (!comparisonBlocker(plan, check) || !finding && isClarified(check)) &&
      finding?.outcome !== 'cannot_assess')) return result(true)
    if (rows.length) return result(false, rows.some(({ check }) => comparisonBlocker(plan, check))
      ? 'Hair needs to be equally dry or wet in both photos.' : 'The AI could not judge it from these photos.')
    const metric = METRIC_BY_ID[review]
    return result(false, plan?.views?.some(view => metricApplies(metric, view))
      ? 'Not chosen, or its photo is missing on one of the dates.'
      : 'Needs a photo of: ' + metric.views.map(view => VIEWS[view]).join(', ') + '.')
  })
}

// The person's own measurements on the first and last chosen date of each area.
// They come from the journal and are never part of a request.
export function lengthChanges(journal, chosen) {
  const { entries, events } = insightsData(journal)
  const ids = new Set(chosen.map(({ id }) => id))
  const areas = Map.groupBy(entries.filter(entry => entry.metric === '32' && ids.has(entry.session.id)), entry => entry.view)
  return [...areas].flatMap(([view, rows]) => {
    const first = rows[0], last = rows.at(-1)
    const only = ({ session }) => rows.filter(row => row.session.date === session.date).length === 1
    if (first.session.date === last.session.date || !only(first) || !only(last)) return []
    const difference = Number((last.value - first.value).toPrecision(12))
    const cuts = contextBetween(events, first.session.date, last.session.date, ['cut']).map(event => event.date)
    return [{ view, first, last, difference, cuts }]
  })
}
