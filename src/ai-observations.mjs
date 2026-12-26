import { comparisonBlocker, matchingMoisture } from './ai-clarifications.mjs'
import { contextBetween, insightsData } from './insights-data.mjs'
import { METRIC_BY_ID } from './metrics.mjs'
import { TOPICS, reviewScale } from './topics.mjs'
import { VIEWS } from './shared.mjs'

export const CHANGE_CODES = ['less', 'possibly_less', 'similar', 'possibly_more', 'more']

// Pair directions also apply to metrics whose single-photo labels are unordered.
const interpretation = {
  '01': ['apparent fullness', 'Judge qualitative fullness in the visible region.'],
  '02': ['visible scalp', 'Account for glare, clumping and hair–scalp contrast.'],
  '03': ['visible coverage', 'Judge how continuously hair covers the comparable region.'],
  '04': ['part width', 'Use the same deliberate part. Abstain if the part changes or is hidden.'],
  '05': ['extent of sparse-looking areas', 'Judge only the visibly sparse region within the shared frame.'],
  '06': ['volume', 'Compare hair silhouette and lift with similar length and styling.'],
  '07': ['setback of the visible frontal edge', 'Match framing, head tilt and hair tension. Single-photo categories describe shape only.'],
  '08': ['temple indentation', 'Keep left and right separate. Match head tilt and hair tension.'],
  '09': ['difference between the two sides', 'Use a straight-on view with both sides visible.'],
  '10': ['visible crown coverage', 'Distinguish the natural whorl from exposure beyond the whorl.'],
  '11': ['extent of sparse-looking areas', 'Describe the visible distribution without assigning a cause.'],
  '13': ['apparent strand thickness', 'Abstain when individual strands are unresolved. Estimate no physical diameter.'],
  '14': ['surface roughness', 'Describe the visible surface independently of strand thickness or curl.'],
  '15': ['lightness of the visible color', 'Compare lightness under similar lighting and white balance. Abstain from direction for hue-only changes.'],
  '16': ['visible gray or white strands', 'Use the same area under similar light. Avoid estimating a whole-head percentage.'],
  '17': ['shine', 'Match light direction and exposure. Reflections alone cannot establish strength or health.'],
  '18': ['visible frizz', 'Judge strands outside the main silhouette in similarly positioned hair.'],
  '19': ['visible split tips', 'Require sharp, clearly resolved hair tips.'],
  '20': ['visible snapped or frayed ends', 'Require sharp close-up evidence. Short strands alone are insufficient.'],
  '22': ['visible rough or frayed areas', 'Require sharp close-up evidence. Do not infer strength or cause.'],
  '24': ['visible scalp redness', 'Require visible scalp and account for lighting or color cast.'],
  '27': ['visible scales or flakes', 'Require a sharp scalp close-up. Describe only visible flakes or scales.'],
  '28': ['extent of other visible features', 'Only describe visible features such as bumps or crusts without identifying a cause.'],
}

export const directionFor = id => interpretation[id][0]
export const outcomeCodes = metric => Object.fromEntries(metric.labels.map((label, index) => ['level_' + index, label]))

export function requestObservation(id, mode) {
  const metric = METRIC_BY_ID[id]
  const [direction, guidance] = interpretation[id]
  return mode === 'baseline'
    ? { name: metric.name, kind: metric.kind, outcomes: outcomeCodes(metric), guidance }
    : { name: metric.name, direction, guidance }
}

// Saved comparisons whose hair conditions the person clarified.
function clarifiedPairs({ changes }) {
  return new Set(changes.filter(entry => {
    const [before, after] = entry.frames
    return entry.value !== null && entry.clarifiedCondition && matchingMoisture(before.condition, after.condition) &&
      ['matched', 'limited'].includes(entry.comparability)
  }).map(entry => [entry.metric, entry.view, ...entry.photoIds].join(':')))
}

// What the selected check-ins hold for each topic people see.
export function topicCoverage(journal, plan, findings) {
  const checks = plan?.checks ?? []
  const sessions = journal.sessions.filter(session => plan?.dates.some(date => date.id === session.id))
  const data = insightsData({ ...journal, sessions })
  const clarified = clarifiedPairs(data)
  const photoIds = new Map(plan?.photos?.map(photo => [photo.ref, photo.id]))
  const hasClarifiedEvidence = check => clarified.has([check.metric, check.view,
    ...check.evidence.map(ref => photoIds.get(ref))].join(':'))
  return TOPICS.map(topic => {
    const { id, name, review } = topic
    const result = (status, detail) => ({ id, name, status, detail })
    const rows = checks.flatMap((check, index) => review.includes(check.metric) ? [{ check, finding: findings?.[index] }] : [])
    if (rows.length) {
      const usable = rows.filter(({ check, finding }) =>
        !comparisonBlocker(plan, check) && (!finding || finding.outcome !== 'cannot_assess')).length
      if (usable) return result('available', usable + ' of ' + rows.length + (findings ? ' assessed' : ' photo checks ready'))
      if (!findings && rows.some(({ check }) => hasClarifiedEvidence(check)))
        return result('available', 'A saved review clarified the matching hair conditions for this pair.')
      return result('gap', rows.some(({ check }) => comparisonBlocker(plan, check) === 'unclear')
        ? 'Both hair conditions need to be known and match.' : 'A matching photo or more consistent conditions may help.')
    }
    if (id === '32') {
      return lengthChanges(journal, sessions).length ? result('available', 'Measured on two dates.')
        : result('gap', 'Record length in centimeters for the same area on at least two dates.')
    }
    if (METRIC_BY_ID[id].source === 'self') {
      const count = sessions.filter(session => session.observations?.some(entry => entry.metric === id)).length
      if (count) return result('available', 'Recorded on ' + count + (count === 1 ? ' selected check-in.' : ' selected check-ins.'))
      return result('gap', 'Add how it feels or looks to you in Trends.')
    }
    return result('gap', plan?.views?.some(view => reviewScale(topic, view)) ? 'Choose this topic and check its photo slots.'
      : 'Use ' + topicViews(topic).map(view => VIEWS[view]).join(', ') + ' photos.')
  })
}

export const topicViews = topic => [...new Set(topic.review.flatMap(id => METRIC_BY_ID[id].views))]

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
