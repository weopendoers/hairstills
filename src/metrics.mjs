const sides = ['left-side', 'right-side']
const temples = ['left-temple', 'right-temple']
const coverageViews = ['top', 'crown', 'part']
const hairlineViews = ['front', ...temples]
const appearanceViews = ['front', ...sides, 'back']
const grayViews = [...sides, ...temples, 'part']
const changeLabels = ['Less', 'Possibly less', 'No clear difference', 'Possibly more', 'More']

function metric(id, name, views, kind, labels, source = 'photo') {
  return Object.freeze({
    id, name, views: Object.freeze([...views]), kind, labels: Object.freeze([...labels]), source,
  })
}

// Every scale a journal can hold. topics.mjs says which of them people see.
// `views` are the photos a scale can be used on, by a person or an AI review alike.
export const METRICS = Object.freeze([
  metric('01', 'Apparent density', ['top', 'crown'], 'ordinal',
    ['Very sparse-looking', 'Sparse-looking', 'Moderately full', 'Full-looking', 'Very full-looking']),
  metric('02', 'Scalp visibility', [...coverageViews, 'scalp', 'back'], 'ordinal',
    ['Scalp hidden', 'Small glimpses', 'Some scalp visible', 'Much scalp visible', 'Scalp dominates the area']),
  metric('03', 'Coverage', ['top', 'crown', 'back'], 'ordinal',
    ['Little visible coverage', 'Coverage in patches', 'Partial coverage', 'Mostly covered', 'Evenly covered']),
  metric('04', 'Part width', ['part', 'top'], 'ordinal',
    ['Hair nearly meets', 'Narrow scalp line', 'Distinct scalp band', 'Broad scalp band', 'Very broad scalp band']),
  metric('05', 'Localized thinning appearance', ['top', 'crown', 'back', 'scalp'], 'ordinal',
    ['No visibly sparse area', 'Small sparse spot', 'Distinct sparse area', 'Broad sparse area', 'Most of the region looks sparse']),
  metric('06', 'Volume', appearanceViews, 'ordinal',
    ['Lies flat', 'A little volume', 'Some volume', 'Full', 'Very full']),

  metric('07', 'Frontal hairline', ['front'], 'category',
    ['Mostly straight', 'Rounded', 'Center peak', 'Corners set back', 'Mixed outline']),
  metric('08', 'Temple contour', hairlineViews, 'ordinal',
    ['Smooth contour', 'Shallow indentation', 'Distinct indentation', 'Deep indentation', 'Very deep indentation']),
  metric('09', 'Hairline symmetry', ['front'], 'ordinal',
    ['Similar sides', 'Slight difference', 'Noticeable difference', 'Clear difference', 'Strong difference']),
  metric('10', 'Crown coverage', ['crown'], 'ordinal',
    ['Broad scalp exposure', 'Exposure well beyond the whorl', 'Exposure around the whorl', 'Scalp visible at the whorl', 'Whorl mostly covered']),
  metric('11', 'Distribution and pattern', ['front', ...coverageViews, 'back', ...temples], 'category',
    ['Even-looking', 'Diffuse sparse appearance', 'One localized area', 'Multiple localized areas', 'Mixed appearance']),

  metric('12', 'Curl pattern', [...sides, 'back'], 'category',
    ['Straight', 'Wavy', 'Curly', 'Coily', 'Mixed patterns'], 'self'),
  metric('13', 'Apparent strand thickness', ['ends', 'scalp'], 'ordinal',
    ['Very fine-looking', 'Fine-looking', 'Medium-looking', 'Thick-looking', 'Very thick-looking']),
  metric('14', 'Surface texture', ['ends', ...sides, 'back'], 'category',
    ['Smooth-looking', 'Uneven-looking', 'Rough-looking', 'Mixed appearance']),
  metric('15', 'Visible color', appearanceViews, 'category',
    ['Black', 'Brown', 'Blond', 'Red or auburn', 'Gray or white', 'Mixed or other color']),
  metric('16', 'Visible gray hair', grayViews, 'ordinal',
    ['None visible', 'A few visible strands', 'Scattered strands', 'Many visible strands', 'Gray or white dominates']),

  metric('17', 'Shine', appearanceViews, 'ordinal',
    ['Matte appearance', 'Faint highlights', 'Some highlights', 'Clear highlights', 'Strong highlights']),
  metric('18', 'Frizz', [...sides, 'back'], 'ordinal',
    ['No stray hairs', 'A few stray hairs', 'Stray hairs in places', 'Stray hairs all around', 'Many stray hairs all around']),
  metric('19', 'Visible split ends', ['ends'], 'ordinal',
    ['None among visible tips', 'Isolated split tips', 'Scattered split tips', 'Many split tips', 'Splits dominate visible tips']),
  metric('20', 'Visible breakage cues', ['ends', 'scalp'], 'ordinal',
    ['No visible snapped or frayed ends', 'Isolated snapped or frayed ends', 'Scattered snapped or frayed ends', 'Many snapped or frayed ends', 'Snapped or frayed ends throughout the area']),
  metric('21', 'Hair dryness', [], 'ordinal',
    ['Does not feel dry', 'Slightly dry', 'Somewhat dry', 'Very dry', 'Extremely dry'], 'self'),
  metric('22', 'Visible damage cues', ['ends'], 'ordinal',
    ['No visible rough or frayed areas', 'Isolated rough or frayed areas', 'Scattered rough or frayed areas', 'Many rough or frayed areas', 'Rough or frayed areas throughout']),

  metric('23', 'Dandruff concern', ['scalp'], 'ordinal',
    ['Not bothered', 'Slightly bothered', 'Somewhat bothered', 'Very bothered', 'Extremely bothered'], 'self'),
  metric('24', 'Visible scalp redness', ['scalp'], 'ordinal',
    ['No visible redness', 'Faint redness', 'Noticeable redness', 'Clear redness', 'Prominent redness']),
  metric('25', 'Scalp oiliness', [], 'ordinal',
    ['Does not feel oily', 'Slightly oily', 'Somewhat oily', 'Very oily', 'Extremely oily'], 'self'),
  metric('26', 'Scalp dryness', [], 'ordinal',
    ['Does not feel dry', 'Slightly dry', 'Somewhat dry', 'Very dry', 'Extremely dry'], 'self'),
  metric('27', 'Visible scaling or flakes', ['scalp'], 'ordinal',
    ['None visible', 'A few isolated flakes or scales', 'Scattered flakes or scales', 'Many flakes or scales', 'Flakes or scales throughout the area']),
  metric('28', 'Other visible changes', ['scalp'], 'category',
    ['None visible', 'Bump-like area', 'Crust-like area', 'Other visible area', 'Several visible features']),

  metric('29', 'Change in coverage', [...coverageViews, 'back'], 'change', changeLabels, 'history'),
  metric('30', 'Change in hairline indentation', hairlineViews, 'change', changeLabels, 'history'),
  metric('31', 'Change in visible gray hair', grayViews, 'change', changeLabels, 'history'),
  metric('32', 'Hair length', ['ends', ...sides, 'back'], 'length', [], 'history'),
  metric('33', 'Visible change around a routine', [], 'change', changeLabels, 'history'),
])

export const METRIC_BY_ID = Object.freeze(Object.fromEntries(METRICS.map(item => [item.id, item])))
// What "more" and "less" count when two photos are compared. The name of a scale
// or topic can point the other way: more visible coverage is less thinning. So a
// change is always written with these words and never as a bare "More" or "Less".
const compared = {
  '01': 'apparent fullness',
  '02': 'visible scalp',
  '03': 'visible coverage',
  '04': 'part width',
  '05': 'extent of sparse-looking areas',
  '06': 'volume',
  '07': 'setback of the visible frontal edge',
  '08': 'temple indentation',
  '09': 'difference between the two sides',
  '10': 'visible crown coverage',
  '11': 'extent of sparse-looking areas',
  '12': 'curl',
  '13': 'apparent strand thickness',
  '14': 'surface roughness',
  '15': 'lightness of the visible color',
  '16': 'visible gray or white strands',
  '17': 'shine',
  '18': 'visible frizz',
  '19': 'visible split tips',
  '20': 'visible snapped or frayed ends',
  '21': 'hair dryness',
  '22': 'visible rough or frayed areas',
  '23': 'dandruff concern',
  '24': 'visible scalp redness',
  '25': 'scalp oiliness',
  '26': 'scalp dryness',
  '27': 'visible scales or flakes',
  '28': 'extent of other visible features',
  '29': 'visible coverage',
  '30': 'hairline indentation',
  '31': 'visible gray or white strands',
  '32': 'hair length',
  '33': 'visible change',
}
export const comparedFeature = id => compared[id]
export function changeText(id, value) {
  const label = changeLabels[value]
  return value === 2 ? label : label + ' ' + compared[id]
}

export const metricApplies = (metric, view) => metric.views.includes(view) || view.startsWith('custom-')

export function validObservationValue(metric, value) {
  if (!metric || !Number.isFinite(value)) return false
  if (metric.kind === 'length') return value >= 0
  return Number.isInteger(value) && value >= 0 && value < metric.labels.length
}

// Optional manual measurements are stored alongside, never inferred from, a rating.
// A 5×5 point count samples only the central half of the frame in each dimension.
export const GRID_FEATURE = Object.freeze({
  '02': 'visible scalp', '03': 'covering hair', '05': 'a sparse-looking area',
  '10': 'covering hair', '16': 'gray or white hair', '24': 'visible redness',
})
export const DISTANCE_FEATURE = Object.freeze({
  '04': ['Part width at the frame center', 'Head width through the same line'],
  '07': ['Brow midpoint to center hairline', 'Distance between pupil centers'],
  '08': ['Outer brow tip to temple edge directly above', 'Visible eye width on this side'],
})

// Both landmarks are clear only on these photos.
export const DISTANCE_VIEWS = Object.freeze({ '04': ['part'], '07': ['front'], '08': temples })

export function validMeasure(id, measure) {
  if (!measure || typeof measure !== 'object' || Array.isArray(measure)) return false
  const keys = Object.keys(measure)
  if (Object.hasOwn(GRID_FEATURE, id)) {
    const { points } = measure
    return keys.length === 1 && keys[0] === 'points' && Array.isArray(points) && points.length <= 25 &&
      new Set(points).size === points.length && [...points].every(n => Number.isInteger(n) && n >= 0 && n < 25)
  }
  if (!Object.hasOwn(DISTANCE_FEATURE, id) || keys.length !== 2 || !keys.includes('span') || !keys.includes('reference')) return false
  return [measure.span, measure.reference].every(n => Number.isFinite(n) && n >= 0 && n <= 100000) &&
    measure.reference >= .01 && (id !== '04' || measure.span <= measure.reference)
}

export function measuredPercent(id, measure) {
  if (!validMeasure(id, measure)) return null
  return measure.points ? measure.points.length * 4 : Math.round(1000 * measure.span / measure.reference) / 10
}
