import { METRICS, METRIC_BY_ID, metricApplies } from './metrics.mjs'

// The topics people see. The catalog in metrics.mjs keeps every scale that a
// journal can hold. `id` is the scale a new entry uses. `also` names older scales
// for the same question. They keep their own name, values and chart. `review`
// lists the scales an AI review uses, the preferred one first. A topic without
// it cannot be judged from a photo.
const topic = (id, name, also = [], review = []) => Object.freeze({ id, name, also: Object.freeze(also), review: Object.freeze(review) })

export const TOPICS = Object.freeze([
  topic('32', 'Hair length'),
  topic('08', 'Hairline', ['07', '09', '30'], ['08', '07']),
  topic('04', 'Part line', [], ['04']),
  topic('10', 'Crown', [], ['10']),
  topic('02', 'Thinning', ['01', '03', '05', '11', '29'], ['02', '03']),
  topic('16', 'Gray hair', ['31'], ['16']),
  topic('19', 'Split ends and breakage', ['20', '22'], ['19']),
  topic('21', 'Dry or frizzy hair', ['14', '17', '18']),
  topic('23', 'Flakes', ['27'], ['27']),
  topic('24', 'Red scalp', [], ['24']),
])

const byId = new Map(TOPICS.map(item => [item.id, item]))
const byScale = new Map(TOPICS.flatMap(item => [item.id, ...item.also].map(id => [id, item])))

export const isTopic = id => byId.has(id)
// The topic a scale belongs to now, or nothing for one that is no longer offered.
export const topicOf = id => byScale.get(id)
// An older scale keeps the name it was recorded under.
export const topicName = id => byId.get(id)?.name ?? METRIC_BY_ID[id].name
// An AI review can use a second scale of a topic for some angles. Its result is
// about the same thing, so it goes by the name of the topic.
export const resultName = id => byScale.get(id)?.review.includes(id) ? byScale.get(id).name : topicName(id)
// A chart shows levels and bars under its title. High levels of these scales mean
// the opposite of their topic, so a chart of one keeps the name of the scale.
const AGAINST_TOPIC = ['01', '03', '17']
export const chartName = id => AGAINST_TOPIC.includes(id) ? topicName(id) : resultName(id)
// What a scale is called in the catalog, when the name shown is another one.
export const scaleName = (id, shown = topicName(id)) => shown === METRIC_BY_ID[id].name ? '' : METRIC_BY_ID[id].name

export const REVIEW_METRICS = Object.freeze(METRICS.filter(({ id }) => TOPICS.some(item => item.review.includes(id))))
// Each topic uses one scale per angle, so one photo is never rated twice for it.
export const reviewScale = (item, view) => item.review.find(id => metricApplies(METRIC_BY_ID[id], view))
export const reviewApplies = ({ id }, view) => {
  const item = TOPICS.find(entry => entry.review.includes(id))
  return !!item && reviewScale(item, view) === id
}
export const reviewScales = ids => [...new Set(ids.flatMap(id => topicOf(id)?.review ?? []))]
