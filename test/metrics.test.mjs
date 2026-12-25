import assert from 'node:assert/strict'
import { test } from 'node:test'
import { METRICS, METRIC_BY_ID, validObservationValue } from '../src/metrics.mjs'
import { VIEWS } from '../src/shared.mjs'

test('catalog has stable IDs, six groups and recognized evidence views', () => {
  assert.deepEqual(METRICS.map(metric => metric.id),
    Array.from({ length: 33 }, (_, index) => String(index + 1).padStart(2, '0')))
  const groups = new Map()
  for (const metric of METRICS) {
    assert.equal(METRIC_BY_ID[metric.id], metric)
    assert.ok(metric.name)
    assert.ok(metric.views.every(view => Object.hasOwn(VIEWS, view)))
    assert.equal(new Set(metric.labels).size, metric.labels.length)
    if (metric.kind === 'ordinal' || metric.kind === 'change') assert.equal(metric.labels.length, 5)
    if (metric.kind === 'category') assert.ok(metric.labels.length > 1)
    groups.set(metric.group, (groups.get(metric.group) ?? 0) + 1)
  }
  assert.deepEqual([...groups.values()], [6, 5, 5, 6, 6, 5])
  assert.deepEqual(METRICS.filter(metric => metric.source === 'self').map(metric => metric.id),
    ['12', '21', '23', '25', '26'])
  assert.deepEqual(METRICS.filter(metric => metric.source === 'history').map(metric => metric.id),
    ['29', '30', '31', '32', '33'])
})

test('manual values distinguish zero, categorical boundaries, centimeters and missing data', () => {
  const scalp = METRIC_BY_ID['02']
  const color = METRIC_BY_ID['15']
  const length = METRIC_BY_ID['32']
  assert.equal(validObservationValue(scalp, 0), true)
  assert.equal(validObservationValue(scalp, 4), true)
  assert.equal(validObservationValue(scalp, 5), false)
  assert.equal(validObservationValue(color, color.labels.length - 1), true)
  assert.equal(validObservationValue(color, color.labels.length), false)
  assert.equal(validObservationValue(length, 0), true)
  assert.equal(validObservationValue(length, 13.25), true)
  assert.deepEqual(length.labels, [])
  for (const value of [null, undefined, -1, Infinity, NaN, '0']) {
    assert.equal(validObservationValue(scalp, value), false)
    assert.equal(validObservationValue(length, value), false)
  }
  assert.equal(validObservationValue(scalp, 3.5), false)
})
