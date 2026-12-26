import assert from 'node:assert/strict'
import test from 'node:test'
import { landsOpen, speed } from '../src/chat-swipe.mjs'

const width = 343

test('a slow drag finishes once it covers about a third of the drawer', () => {
  const slow = { width, velocity: 0 }
  assert.equal(landsOpen({ ...slow, wasOpen: false, part: 0.29 }), false)
  assert.equal(landsOpen({ ...slow, wasOpen: false, part: 0.31 }), true)
  assert.equal(landsOpen({ ...slow, wasOpen: true, part: 0.71 }), true)
  assert.equal(landsOpen({ ...slow, wasOpen: true, part: 0.69 }), false)
})

test('a flick finishes early, its last direction wins, and a tiny slip is no flick', () => {
  assert.equal(landsOpen({ wasOpen: false, part: 0.1, width, velocity: 0.6 }), true)
  assert.equal(landsOpen({ wasOpen: true, part: 0.9, width, velocity: -0.6 }), false)
  assert.equal(landsOpen({ wasOpen: false, part: 0.8, width, velocity: -0.6 }), false)
  assert.equal(landsOpen({ wasOpen: true, part: 0.2, width, velocity: 0.6 }), true)
  assert.equal(landsOpen({ wasOpen: false, part: 0.03, width, velocity: 2 }), false)
  assert.equal(landsOpen({ wasOpen: true, part: 0.97, width, velocity: -2 }), true)
})

test('speed counts only recent movement', () => {
  assert.equal(speed([[0, 100], [50, 150]], 60), 1)
  assert.equal(speed([[0, 100], [50, 50]], 60), -1)
  assert.equal(speed([[0, 100], [50, 150]], 400), 0, 'held still before letting go')
  assert.equal(speed([[0, 0], [500, 200], [540, 190], [560, 180]], 565), -20 / 60, 'turned back at the end')
  assert.equal(speed([[0, 100]], 5), 0)
  assert.equal(speed([[0, 100], [1, 104]], 2), 0.25, 'two events in one instant')
})
