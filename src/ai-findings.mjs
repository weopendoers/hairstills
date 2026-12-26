// Words for AI findings. A new report, its saved text and a saved review all
// use these, so the same finding never reads two ways.
import { CHANGE_CODES, directionFor, outcomeCodes } from './ai-observations.mjs'
import { METRIC_BY_ID } from './metrics.mjs'
import { element } from './ui.mjs'
import { topicName } from './topics.mjs'

// Starts each line of a report that repeats the person's own measurements.
export const OWN_LENGTH = 'Hair length you measured · '
export const lengthLines = text => text.split('\n').filter(line => line.startsWith(OWN_LENGTH))
export function ownLength(lines) {
  const node = element('div', '', 'ai-own-length')
  node.append(...lines.map(line => element('p', line)),
    element('p', 'Taken from your journal, not from the photos. It was not sent to OpenAI.', 'hint'))
  return node
}

export const ABSTAIN = 'cannot_assess'
export const ISSUES = {
  lighting: 'Different lighting or glare',
  framing: 'Different framing, scale or tilt',
  styling: 'Different hair position or styling',
  focus: 'Blurry or low-detail image',
  hidden: 'Area hidden or outside the frame',
  condition: 'Different recorded hair conditions',
  unclear: 'Appearance is unclear',
}

export function describeOutcome(finding, { metric: id }) {
  if (finding.outcome === ABSTAIN) return 'Cannot assess from these photos.'
  const metric = METRIC_BY_ID[id]
  if (finding.comparability === 'single') return outcomeCodes(metric)[finding.outcome] + '.'
  if (finding.outcome === 'similar') return 'No clear difference.'
  const direction = finding.outcome.endsWith('more') ? 'More ' : 'Less '
  return (finding.outcome.startsWith('possibly_') ? 'Possibly ' + direction.toLowerCase() : direction) +
    directionFor(id) + ' in the later photo.'
}

// The Crown topic on a Crown photo needs its name only once.
export const findingTitle = (view, topics) => view === topics ? topics : view + ' · ' + topics

export function findingDetail(finding) {
  const comparisons = { matched: 'Photos comparable', limited: 'Photos only partly comparable', unusable: 'Photos not comparable' }
  const certainty = { low: 'Fairly certain', moderate: 'Not certain', high: 'Very uncertain' }
  return [comparisons[finding.comparability], certainty[finding.uncertainty],
    ...finding.issues.map(issue => ISSUES[issue])].filter(Boolean).join(' · ')
}

// Two topics can reach the same sentence about the same photos. Say it once.
// Each row is {check, finding}. A check names its metric, view and photos.
export function groupFindings(checks, findings) {
  const groups = new Map()
  for (const [index, check] of checks.entries()) {
    const finding = findings[index]
    const sentence = describeOutcome(finding, check)
    const key = JSON.stringify([check.view, check.evidence ?? check.photoIds, sentence])
    if (!groups.has(key)) groups.set(key, { sentence, rows: [] })
    groups.get(key).rows.push({ check, finding })
  }
  return [...groups.values()].map(({ sentence, rows }) => {
    const name = ({ check }) => topicName(check.metric)
    const details = Map.groupBy(rows, ({ finding }) => findingDetail(finding))
    return { sentence, rows, topics: rows.map(name).join(', '),
      details: [...details].map(([detail, shared]) =>
        details.size === 1 ? detail : shared.map(name).join(', ') + ': ' + detail) }
  })
}

// The first thing to read. It repeats the findings and adds no judgment.
export function summarize({ mode, checks }, findings) {
  const groups = { changed: new Set(), same: new Set(), unknown: new Set() }
  let limited = false
  for (const [index, check] of checks.entries()) {
    const { outcome, comparability } = findings[index]
    const group = outcome === ABSTAIN ? 'unknown' : outcome === 'similar' ? 'same' : 'changed'
    groups[group].add(topicName(check.metric))
    if (group === 'changed' && comparability === 'limited') limited = true
  }
  const names = set => [...set].join(', ')
  if (mode === 'baseline') return [
    groups.changed.size && 'Described: ' + names(groups.changed) + '.',
    groups.unknown.size && 'Could not be judged: ' + names(groups.unknown) + '.',
  ].filter(Boolean).join(' ')
  return [
    groups.changed.size ? 'Possible difference: ' + names(groups.changed) + '.' : groups.same.size ? 'No clear difference found.' : '',
    limited && 'Light, styling or camera position may explain it, so this does not show that your hair changed.',
    groups.changed.size && groups.same.size && 'No clear difference: ' + names(groups.same) + '.',
    groups.unknown.size && 'Could not be judged: ' + names(groups.unknown) + '.',
  ].filter(Boolean).join(' ')
}

// A saved finding keeps a number for its outcome. Read it back, never rewrite it.
export function savedFinding(finding) {
  const { value, comparability } = finding
  return { ...finding, outcome: value === null ? ABSTAIN : comparability === 'single' ? 'level_' + value : CHANGE_CODES[value] }
}

// Reports from before findings were stored, or with a topic that has no
// wording here, return nothing. Their saved text is all there is to show.
export function savedReview({ findings, text = '' }) {
  if (!findings?.length || findings.some(({ metric }) => METRIC_BY_ID[metric]?.source !== 'photo')) return
  const outcomes = findings.map(savedFinding)
  const mode = findings.every(({ comparability }) => comparability === 'single') ? 'baseline' : 'comparison'
  return { summary: summarize({ mode, checks: findings }, outcomes), lengths: lengthLines(text), groups: groupFindings(findings, outcomes) }
}
