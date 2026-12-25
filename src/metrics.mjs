const sides = ['left-side', 'right-side']
const temples = ['left-temple', 'right-temple']
const coverageViews = ['top', 'crown', 'part']
const hairlineViews = ['front', ...temples]
const appearanceViews = ['front', ...sides, 'back']
const grayViews = [...sides, ...temples, 'part']
const changeLabels = ['Less', 'Possibly less', 'No clear difference', 'Possibly more', 'More']

function metric(id, name, group, views, kind, labels, source = 'photo') {
  return Object.freeze({
    id, name, group, views: Object.freeze([...views]), kind, labels: Object.freeze([...labels]), source,
  })
}

const density = 'Coverage and density'
const hairline = 'Hairline and loss pattern'
const attributes = 'Hair attributes'
const quality = 'Hair quality'
const scalp = 'Scalp condition'
const change = 'Change over time'

export const METRICS = Object.freeze([
  metric('01', 'Apparent density', density, ['top', 'crown'], 'ordinal',
    ['Very sparse-looking', 'Sparse-looking', 'Moderately full', 'Full-looking', 'Very full-looking']),
  metric('02', 'Scalp visibility', density, [...coverageViews, 'scalp'], 'ordinal',
    ['Scalp hidden', 'Small glimpses', 'Some scalp visible', 'Much scalp visible', 'Scalp dominates the area']),
  metric('03', 'Coverage', density, ['top', 'crown', 'back'], 'ordinal',
    ['Little visible coverage', 'Coverage in patches', 'Partial coverage', 'Mostly covered', 'Evenly covered']),
  metric('04', 'Part width', density, ['part'], 'ordinal',
    ['Hair nearly meets', 'Narrow scalp line', 'Distinct scalp band', 'Broad scalp band', 'Very broad scalp band']),
  metric('05', 'Localized thinning appearance', density, ['top', 'crown', 'back', 'scalp'], 'ordinal',
    ['No visibly sparse area', 'Small sparse spot', 'Distinct sparse area', 'Broad sparse area', 'Most of the region looks sparse']),
  metric('06', 'Volume', density, appearanceViews, 'ordinal',
    ['Lies close to the head', 'Slight lift', 'Moderate lift', 'Full silhouette', 'Very full silhouette']),

  metric('07', 'Frontal hairline', hairline, ['front'], 'category',
    ['Mostly straight', 'Rounded', 'Center peak', 'Corners set back', 'Mixed outline']),
  metric('08', 'Temple contour', hairline, temples, 'ordinal',
    ['Smooth contour', 'Shallow indentation', 'Distinct indentation', 'Deep indentation', 'Very deep indentation']),
  metric('09', 'Hairline symmetry', hairline, ['front'], 'ordinal',
    ['Similar sides', 'Slight difference', 'Noticeable difference', 'Clear difference', 'Strong difference']),
  metric('10', 'Crown coverage', hairline, ['crown'], 'ordinal',
    ['Broad scalp exposure', 'Exposure well beyond the whorl', 'Exposure around the whorl', 'Scalp visible at the whorl', 'Whorl mostly covered']),
  metric('11', 'Distribution and pattern', hairline, ['front', ...coverageViews, 'back', ...temples], 'category',
    ['Even-looking', 'Diffuse sparse appearance', 'One localized area', 'Multiple localized areas', 'Mixed appearance']),

  metric('12', 'Curl pattern', attributes, [...sides, 'back'], 'category',
    ['Straight', 'Wavy', 'Curly', 'Coily', 'Mixed patterns'], 'self'),
  metric('13', 'Apparent strand thickness', attributes, ['ends', 'scalp'], 'ordinal',
    ['Very fine-looking', 'Fine-looking', 'Medium-looking', 'Thick-looking', 'Very thick-looking']),
  metric('14', 'Surface texture', attributes, ['ends', ...sides, 'back'], 'category',
    ['Smooth-looking', 'Uneven-looking', 'Rough-looking', 'Mixed appearance']),
  metric('15', 'Visible color', attributes, appearanceViews, 'category',
    ['Black', 'Brown', 'Blond', 'Red or auburn', 'Gray or white', 'Mixed or other color']),
  metric('16', 'Visible gray hair', attributes, grayViews, 'ordinal',
    ['None visible', 'A few visible strands', 'Scattered strands', 'Many visible strands', 'Gray or white dominates']),

  metric('17', 'Shine', quality, appearanceViews, 'ordinal',
    ['Matte appearance', 'Faint highlights', 'Some highlights', 'Clear highlights', 'Strong highlights']),
  metric('18', 'Frizz', quality, [...sides, 'back'], 'ordinal',
    ['No stray halo', 'A few stray strands', 'Patchy stray halo', 'Continuous stray halo', 'Prominent stray halo']),
  metric('19', 'Visible split ends', quality, ['ends'], 'ordinal',
    ['None among visible tips', 'Isolated split tips', 'Scattered split tips', 'Many split tips', 'Splits dominate visible tips']),
  metric('20', 'Visible breakage cues', quality, ['ends', 'scalp'], 'ordinal',
    ['No visible snapped or frayed ends', 'Isolated snapped or frayed ends', 'Scattered snapped or frayed ends', 'Many snapped or frayed ends', 'Snapped or frayed ends throughout the area']),
  metric('21', 'Hair dryness', quality, [], 'ordinal',
    ['Does not feel dry', 'Slightly dry', 'Somewhat dry', 'Very dry', 'Extremely dry'], 'self'),
  metric('22', 'Visible damage cues', quality, ['ends'], 'ordinal',
    ['No visible rough or frayed areas', 'Isolated rough or frayed areas', 'Scattered rough or frayed areas', 'Many rough or frayed areas', 'Rough or frayed areas throughout']),

  metric('23', 'Dandruff concern', scalp, ['scalp'], 'ordinal',
    ['No concern', 'Slight concern', 'Moderate concern', 'High concern', 'Very high concern'], 'self'),
  metric('24', 'Visible scalp redness', scalp, ['scalp'], 'ordinal',
    ['No visible redness', 'Faint redness', 'Noticeable redness', 'Clear redness', 'Prominent redness']),
  metric('25', 'Scalp oiliness', scalp, [], 'ordinal',
    ['Does not feel oily', 'Slightly oily', 'Somewhat oily', 'Very oily', 'Extremely oily'], 'self'),
  metric('26', 'Scalp dryness', scalp, [], 'ordinal',
    ['Does not feel dry', 'Slightly dry', 'Somewhat dry', 'Very dry', 'Extremely dry'], 'self'),
  metric('27', 'Visible scaling or flakes', scalp, ['scalp'], 'ordinal',
    ['None visible', 'A few isolated flakes or scales', 'Scattered flakes or scales', 'Many flakes or scales', 'Flakes or scales throughout the area']),
  metric('28', 'Other visible changes', scalp, ['scalp'], 'category',
    ['None visible', 'Bump-like area', 'Crust-like area', 'Other visible area', 'Several visible features']),

  metric('29', 'Change in coverage', change, [...coverageViews, 'back'], 'change', changeLabels, 'history'),
  metric('30', 'Change in hairline indentation', change, hairlineViews, 'change', changeLabels, 'history'),
  metric('31', 'Change in visible gray hair', change, grayViews, 'change', changeLabels, 'history'),
  metric('32', 'Hair length', change, ['ends', ...sides, 'back'], 'length', [], 'history'),
  metric('33', 'Visible change around a routine', change, [], 'change', changeLabels, 'history'),
])

export const METRIC_BY_ID = Object.freeze(Object.fromEntries(METRICS.map(item => [item.id, item])))

export function validObservationValue(metric, value) {
  if (!metric || !Number.isFinite(value)) return false
  if (metric.kind === 'length') return value >= 0
  return Number.isInteger(value) && value >= 0 && value < metric.labels.length
}

// A photo from above usually shows the parting too, so a person can rate it there.
// Measurements and reviews keep to metric.views. Older versions reject the rest.
export const ratingViews = metric => metric.id === '04' ? ['part', 'top'] : metric.views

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
