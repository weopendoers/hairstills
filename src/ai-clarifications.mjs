const conditionChoices = [['dry', 'Dry'], ['damp', 'Damp'], ['wet', 'Wet']]

const pairQuestions = {
  lighting: ['Was the light or glare similar in both photos?', [['similar', 'Similar light'], ['different', 'Different light or glare']]],
  framing: ['Was the same area photographed from a similar distance and angle?', [['similar', 'Similar framing'], ['different', 'Different framing']]],
  styling: ['Was this area parted and styled the same way?', [['similar', 'Similar styling'], ['changed', 'Part or styling changed']]],
  color: ['Did hair color in this area change between the photos?', [['unchanged', 'No color change'], ['changed', 'Color changed']]],
  focus: ['Is the area sharp enough to inspect in the preview?', [['clear', 'Area looks sharp'], ['obscured', 'Details are blurred']]],
  hidden: ['Can you see the area in the preview?', [['clear', 'Area is visible'], ['obscured', 'Area is hidden']]],
}

const singleQuestions = {
  lighting: ['Is this area evenly lit in the preview?', [['even', 'Even light'], ['different', 'Glare or shadow hides the area']]],
  framing: ['Is the whole area visible in the preview?', [['similar', 'Whole area visible'], ['different', 'Area is cut off']]],
  styling: ['Is this area clear of styling or product that could hide it?', [['clear', 'Area looks clear'], ['changed', 'Styling or product obscures it']]],
  focus: pairQuestions.focus,
  hidden: pairQuestions.hidden,
}

const adverseIssues = {
  lighting: { different: 'lighting' }, framing: { different: 'framing' },
  styling: { changed: 'styling' }, color: { changed: 'styling' },
  focus: { obscured: 'focus' }, hidden: { obscured: 'hidden' },
}

function referencedPhotos(plan, check) {
  return check.evidence.map(ref => plan.photos.find(photo => photo.ref === ref))
}

export function clarificationQuestions(plan, check, issues) {
  const pair = plan.mode === 'comparison'
  const questions = pair ? referencedPhotos(plan, check).filter(photo => photo.condition === 'unknown').map(photo => ({
    id: 'condition-' + photo.ref, type: 'condition', photo: photo.ref,
    title: 'Was the hair dry, damp or wet in ' + photo.ref.toUpperCase() + ' · ' + photo.title + '?',
    choices: conditionChoices,
  })) : []
  const types = new Set(issues.filter(issue => Object.hasOwn(pairQuestions, issue)))
  if (pair && (types.has('styling') || types.has('lighting') || ['15', '16'].includes(check.metric) && issues.includes('unclear'))) {
    types.add('styling')
    types.add('color')
    types.add('lighting')
  }
  if (issues.includes('unclear') && !types.size && !questions.length) types.add('hidden')
  for (const type of types) {
    const definition = (pair ? pairQuestions : singleQuestions)[type]
    if (definition) {
      const [title, choices] = definition
      questions.push({ id: type, type, title, choices })
    }
  }
  return questions
}

export function requestAnswers(plan) {
  if (!plan.answers?.length) return []
  if (plan.checks.length !== 1) throw Error('Review the answer for one finding at a time.')
  const possible = clarificationQuestions(plan, plan.checks[0],
    ['lighting', 'framing', 'styling', 'focus', 'hidden', 'unclear'])
  const seen = new Set()
  return plan.answers.map(({ question, photo, answer }) => {
    const match = possible.find(item => item.type === question && item.photo === photo)
    if (!match || seen.has(match.id) || !match.choices.some(([code]) => code === answer))
      throw Error('Choose an answer from the review options.')
    seen.add(match.id)
    return { question, ...(photo ? { photo } : {}), answer }
  })
}

export function comparisonBlocker(plan, check) {
  if (check.differentConditions) return 'condition'
  const answers = plan.answers ?? []
  if (plan.mode === 'comparison') {
    const conditions = referencedPhotos(plan, check).map(photo => photo.condition === 'unknown'
      ? answers.find(answer => answer.question === 'condition' && answer.photo === photo.ref)?.answer : photo.condition)
    if (conditions.some(condition => !condition) || new Set(conditions).size !== 1) return 'unclear'
  }
  return answers.map(({ question, answer }) => adverseIssues[question]?.[answer]).find(Boolean)
}

export function followUpPlan(plan, check, issues, values) {
  const questions = clarificationQuestions(plan, check, issues)
  const answers = questions.flatMap(({ id, type, photo, choices }) => {
    const answer = values.get(id)
    if (!answer) return []
    if (!choices.some(([code]) => code === answer)) throw Error('Choose an answer from the review options.')
    return [{ question: type, ...(photo ? { photo } : {}), answer }]
  })
  if (!answers.length) return null
  const photos = referencedPhotos(plan, check)
  const ids = new Set(photos.map(photo => photo.sessionId))
  return {
    mode: plan.mode, baselineId: ids.has(plan.baselineId) ? plan.baselineId : undefined,
    dates: plan.dates.filter(date => ids.has(date.id)), photos, checks: [check], answers,
    slots: plan.slots.filter(slot => ids.has(slot.sessionId) && slot.view === check.view),
    views: [check.view], missing: [], skipped: [], gaps: [],
  }
}
