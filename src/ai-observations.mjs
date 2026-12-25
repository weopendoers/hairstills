import { comparisonBlocker, matchingMoisture } from './ai-clarifications.mjs'
import { eventDate } from './event-date.mjs'
import { contextBetween, insightsData, latestLengthInterval } from './insights-data.mjs'
import { METRICS, METRIC_BY_ID } from './metrics.mjs'
import { VIEWS } from './shared.mjs'

export const PHOTO_METRICS = METRICS.filter(metric => metric.source === 'photo')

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

export const metricApplies = (metric, view) => metric.views.includes(view) || view.startsWith('custom-')
export const directionFor = id => interpretation[id][0]
export const outcomeCodes = metric => Object.fromEntries(metric.labels.map((label, index) => ['level_' + index, label]))

export function requestObservation(id, mode) {
  const metric = METRIC_BY_ID[id]
  const [direction, guidance] = interpretation[id]
  return mode === 'baseline'
    ? { name: metric.name, kind: metric.kind, outcomes: outcomeCodes(metric), guidance }
    : { name: metric.name, direction, guidance }
}

const historyInputs = {
  '29': { metrics: ['01', '02', '03', '04', '05', '06', '10'], hint: 'Review matching coverage comparisons.' },
  '30': { metrics: ['07', '08', '09'], hint: 'Review matching front or temple comparisons.' },
  '31': { metrics: ['16'], hint: 'Review matching gray-hair comparisons and check any cut or color events.' },
}

function comparableHistory(journal, sessions) {
  const { changes, entries } = insightsData({ ...journal, sessions })
  const clarified = new Set()
  const pairs = changes.flatMap(entry => {
    const [before, after] = entry.frames
    if (entry.value === null || !matchingMoisture(before.condition, after.condition)) return []
    if (entry.clarifiedCondition && ['matched', 'limited'].includes(entry.comparability))
      clarified.add([entry.metric, entry.view, ...entry.photoIds].join(':'))
    return entry.comparability === 'matched' ? [{ metric: entry.metric, before: before.date, after: after.date }] : []
  })
  const earlier = new Map()
  for (const { metric, view, session, source } of entries) {
    if (source !== 'Manual' || session.condition === 'unknown') continue
    const key = [metric, view, session.condition].join(':')
    const first = earlier.get(key)
    if (first && first.date < session.date) pairs.push({ metric, before: first.date, after: session.date })
    else if (!first) earlier.set(key, session)
  }
  const events = journal.sessions.flatMap(session => (session.events ?? []).map(event => ({ ...event, session })))
  return { pairs, events, entries, clarified }
}

export function metricCoverage(journal, plan, findings) {
  const checks = plan?.checks ?? []
  const sessions = journal.sessions.filter(session => plan?.dates.some(date => date.id === session.id))
  const { pairs, events, entries, clarified } = comparableHistory(journal, sessions)
  const photoIds = new Map(plan?.photos?.map(photo => [photo.ref, photo.id]))
  const hasClarifiedEvidence = check => clarified.has([check.metric, check.view,
    ...check.evidence.map(ref => photoIds.get(ref))].join(':'))
  return METRICS.map(metric => {
    const { id, source } = metric
    if (source === 'photo') {
      const rows = checks.flatMap((check, index) => check.metric === id ? [{ check, finding: findings?.[index] }] : [])
      if (!rows.length) {
        const matching = plan?.views?.some(view => metricApplies(metric, view))
        return {
          metric, status: 'gap',
          detail: matching ? 'Select this observation and check its photo slots.' : 'Use ' + metric.views.map(view => VIEWS[view]).join(', ') + ' photos.',
        }
      }
      const usable = rows.filter(({ check, finding }) =>
        !comparisonBlocker(plan, check) && (!finding || finding.outcome !== 'cannot_assess' &&
          (plan.mode === 'baseline' || finding.comparability === 'matched'))).length
      const hasSavedEvidence = !findings && rows.some(({ check }) => hasClarifiedEvidence(check))
      return {
        metric, status: usable || hasSavedEvidence ? 'available' : 'gap',
        detail: usable
          ? usable + ' of ' + rows.length + (findings ? ' assessed' : ' photo checks ready')
          : hasSavedEvidence ? 'A saved review clarified the matching hair conditions for this pair.'
            : rows.some(({ check }) => comparisonBlocker(plan, check) === 'unclear')
            ? 'Both hair conditions need to be known and match.'
            : 'A matching photo or more consistent conditions may help.',
      }
    }
    if (source === 'self') {
      const count = sessions.filter(session => session.observations?.some(entry => entry.metric === id)).length
      return {
        metric, status: count ? 'available' : 'gap',
        detail: count ? 'Recorded on ' + count + (count === 1 ? ' selected check-in.' : ' selected check-ins.')
          : 'Add a personal observation.',
      }
    }
    if (id === '32') {
      const views = new Set(entries.filter(entry => entry.metric === id).map(entry => entry.view))
      const repeated = [...views].some(view => latestLengthInterval(entries, events, view))
      return {
        metric, status: repeated ? 'available' : 'gap',
        detail: repeated ? 'Repeat measurements are available. Check for cuts between dates.'
          : 'Record length in centimeters for the same area on at least two dates.',
      }
    }
    if (id === '33') {
      const routines = events.filter(event => event.type === 'routine')
      const spansEvent = pairs.some(({ before, after }) =>
        routines.some(event => before < eventDate(event) && eventDate(event) < after))
      return {
        metric, status: spansEvent ? 'available' : 'gap',
        detail: spansEvent ? 'Comparable evidence is available before and after a routine event.'
          : routines.length ? 'Add comparable evidence from both sides of a routine event.'
            : 'Add a routine event and compare matching photos from before and after it.',
      }
    }
    const { metrics, hint } = historyInputs[id]
    const hasPairs = pairs.some(pair => metrics.includes(pair.metric) &&
      (id !== '31' || !contextBetween(events, pair.before, pair.after, ['color']).length))
    return { metric, status: hasPairs ? 'available' : 'gap', detail: hint }
  })
}
