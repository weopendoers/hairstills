import { METRICS, METRIC_BY_ID } from './metrics.mjs'

// The topics people see. The catalog in metrics.mjs keeps every scale that a
// journal can hold. `id` is the scale a new entry uses. `also` names other scales
// for the same subject. They keep their own name, values and chart. An AI review
// uses the same scale and photos as a rating. Only Flakes differs: a person says
// how much flakes bother them, and a photo shows how many there are.
const topic = (id, name, also = [], review = METRIC_BY_ID[id].source === 'photo' ? id : undefined) =>
  Object.freeze({ id, name, also: Object.freeze(also), review })

export const TOPICS = Object.freeze([
  topic('32', 'Hair length'),
  topic('08', 'Hairline', ['07', '09', '30']),
  topic('04', 'Part line'),
  topic('10', 'Crown'),
  topic('02', 'Thinning', ['01', '03', '05', '11', '29']),
  topic('16', 'Gray hair', ['31']),
  topic('19', 'Split ends and breakage', ['20', '22']),
  topic('21', 'Dry or frizzy hair', ['14', '17', '18']),
  topic('23', 'Flakes', ['27'], '27'),
  topic('24', 'Red scalp'),
])

const byScale = new Map(TOPICS.flatMap(item => [item.id, ...item.also].map(id => [id, item])))

export const isTopic = id => byScale.get(id)?.id === id
// The topic a scale belongs to now, or nothing for one that is no longer offered.
export const topicOf = id => byScale.get(id)
// Another scale keeps the name it was recorded under, so its levels and its
// "more" and "less" are never read as those of the topic.
export const topicName = id => isTopic(id) ? byScale.get(id).name : METRIC_BY_ID[id].name
// An AI result goes by the topic it was asked about.
export const resultName = id => byScale.get(id)?.review === id ? byScale.get(id).name : topicName(id)
// What a scale is called in the catalog, when the name shown is another one.
export const scaleName = (id, shown = topicName(id)) => shown === METRIC_BY_ID[id].name ? '' : METRIC_BY_ID[id].name

export const REVIEW_METRICS = Object.freeze(METRICS.filter(({ id }) => byScale.get(id)?.review === id))
// The scales a review uses for these topics or scales.
export const reviewScales = ids => [...new Set(ids.map(id => topicOf(id)?.review).filter(Boolean))]
