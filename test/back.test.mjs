import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createBack } from '../src/back.mjs'

// A browser history whose moves arrive later, like the real one.
function browser({ before = 1, active = true } = {}) {
  const win = new EventTarget()
  const entries = Array.from({ length: before }, () => 'elsewhere')
  entries.push({ state: null })
  let index = entries.length - 1
  const queue = []
  // Object.assign would read the getters once instead of keeping them.
  Object.defineProperties(win, Object.getOwnPropertyDescriptors({
    navigator: { userActivation: { hasBeenActive: active } },
    left: false,
    history: {
      get state() { return entries[index].state },
      pushState(state) { entries.splice(++index, Infinity, { state }) },
      replaceState(state) { entries[index].state = state },
      go(delta) { queue.push(delta) },
    },
    move(delta) {
      if (!entries[index + delta]) return
      index += delta
      if (entries[index] === 'elsewhere') win.left = true
      else win.dispatchEvent(new Event('popstate'))
    },
    run() { while (queue.length) win.move(queue.shift()) },
    back() { win.move(-1); win.run() },
    forward() { win.move(1); win.run() },
    fire(type, fields = {}) { win.dispatchEvent(Object.assign(new Event(type), fields)); win.run() },
    get depth() { return index - before },
    get length() { return entries.length - before },
    states: () => entries.filter(entry => entry !== 'elsewhere').map(entry => entry.state),
  }))
  return win
}

function app(options) {
  const win = browser(options)
  const view = { page: undefined, layers: [], hints: 0, shown: [], top: 0, guard: null, exit: null, blocked: false }
  const back = createBack({
    layers: () => view.layers.map(key => ({ key, close: () => { if (key !== 'stubborn') view.layers.splice(view.layers.indexOf(key), 1) } })),
    leave: async action => { if (!view.guard || await view.guard()) action() },
    show(entry) { view.page = entry.page; view.top = entry.top; view.layers = []; view.shown.push(entry.page) },
    remember: () => ({ page: view.page, options: { of: view.page }, top: view.top }),
    exit: () => view.exit,
    blocked: () => view.blocked,
    resting: shown => { if (shown) view.hints++; view.hinting = shown },
  }, win)
  return {
    win, view, back,
    visit(page, how) {
      if (view.page) back.remember()
      const earlier = back.visit(page, how)
      Object.assign(view, { page, layers: [], top: 0 })
      back.sync()
      win.run()
      return earlier
    },
    open(name) { view.layers.push(name); back.refresh(); win.run() },
    close(name) { view.layers.splice(view.layers.indexOf(name), 1); back.refresh(); win.run() },
  }
}
const settle = () => new Promise(resolve => setImmediate(resolve))
function opened(...pages) {
  const it = app()
  it.back.gate(null)
  it.back.enter()
  for (const page of pages) it.visit(page)
  return it
}

test('Back closes layers from the top, one at a time, before it leaves the page', async () => {
  const { win, view, open } = opened('overview', 'journal')
  open('menu'); open('photo'); open('question')
  assert.equal(win.depth, 5)
  for (const left of [['menu', 'photo'], ['menu'], []]) {
    win.back()
    assert.deepEqual(view.layers, left)
    assert.equal(view.page, 'journal')
  }
  win.back(); await settle()
  assert.equal(view.page, 'overview')
  assert.equal(win.depth, 1)
})

test('closing a layer in the app leaves nothing behind, however often it opens', () => {
  const { win, view, open, close } = opened('overview')
  for (let i = 0; i < 20; i++) { open('photo'); close('photo') }
  assert.equal(win.depth, 1)
  assert.equal(win.length, 3, 'only one entry remains ahead')
  win.forward()
  assert.equal(win.depth, 1, 'Forward cannot reopen a closed photo')
  assert.deepEqual(view.layers, [])
})

test('one Back closes one layer even if the browser skips entries, and a layer may refuse', () => {
  const { win, view, open } = opened('overview', 'compare')
  open('photo')
  win.move(-2); win.run()
  assert.deepEqual([view.layers, view.page, win.depth], [[], 'compare', 2])
  open('stubborn')
  win.back()
  assert.deepEqual([view.layers, win.depth], [['stubborn'], 3])
})

test('pages come back with their choices and place, and Forward returns', async () => {
  const { win, view, back } = opened('overview', 'journal')
  view.top = 640
  back.visit('compare'); view.page = 'compare'
  back.sync()
  win.back(); await settle()
  assert.equal(view.page, 'journal')
  win.forward(); await settle()
  assert.equal(view.page, 'compare')
  win.back(); await settle()
  win.back(); await settle()
  assert.equal(view.page, 'overview')
  win.move(2); win.run(); await settle()
  assert.equal(view.page, 'compare')
  assert.deepEqual(win.states().map(state => Object.keys(state ?? {})), [[], ['hairStills'], ['hairStills'], ['hairStills']])
  assert.ok(win.states().slice(1).every(state => Number.isInteger(state.hairStills)), 'only positions reach the browser')
})

test('the place on a page is remembered', async () => {
  const it = opened('overview', 'journal')
  it.view.top = 640
  it.visit('compare')
  it.win.back(); await settle()
  assert.equal(it.view.top, 640)
})

test('on the first page Back explains once, and the second Back leaves', () => {
  const { win, view } = opened('overview')
  win.back()
  assert.deepEqual([view.hints, view.page, win.left], [1, 'overview', false])
  // Keys that go back must not renew the protection, or nobody could leave.
  win.fire('keydown', { key: 'Meta', metaKey: true })
  win.fire('keydown', { key: 'ArrowLeft', altKey: true })
  win.fire('touchend')
  win.back()
  assert.equal(win.left, true)
})

test('using the page after the hint protects it again', async () => {
  const { win, view, visit } = opened('overview')
  win.back()
  win.fire('click')
  assert.equal(win.depth, 1)
  assert.equal(view.hinting, false, 'the hint is no longer true')
  win.back()
  assert.equal(view.hints, 2)
  win.fire('click')
  visit('journal')
  win.back(); await settle()
  assert.deepEqual([view.page, win.depth], ['overview', 1])
})

test('quick repeated Back walks every page, then hints, then leaves', async () => {
  const { win, view, open } = opened('overview', 'journal', 'compare')
  open('photo')
  win.back(); win.back(); await settle()
  assert.equal(view.page, 'journal')
  win.back(); win.back(); await settle()
  assert.deepEqual([view.page, view.hints, win.left], ['overview', 1, false])
  win.back()
  assert.equal(win.left, true)
})

test('unsaved work can refuse, and page and history stay in step', async () => {
  const { win, view, open, close } = opened('overview', 'capture')
  let answer
  view.guard = () => new Promise(resolve => { answer = resolve })
  win.back()
  open('question')
  assert.equal(win.depth, 3, 'the question has its own entry')
  close('question')
  answer(false); await settle(); win.run()
  assert.deepEqual([view.page, win.depth], ['capture', 2])
  win.back()
  answer(true); await settle(); win.run()
  assert.deepEqual([view.page, win.depth], ['overview', 1])
})

test('impatient Back while a draft saves ends on the page that was asked for last', async () => {
  const { win, view } = opened('overview', 'journal', 'capture')
  let answer
  view.guard = () => new Promise(resolve => { answer = resolve })
  win.back(); win.back()
  answer(true); await settle(); win.run()
  assert.deepEqual([view.page, win.depth], ['overview', 1])
})

test('a finished check-in and links to the page below add nothing', () => {
  const { win, visit, back } = opened('overview', 'journal', 'capture')
  assert.equal(visit('journal', { own: true }).page, 'journal')
  assert.equal(win.depth, 2)
  visit('capture')
  visit('compare', { own: true })
  assert.deepEqual([win.depth, back.previous().page], [3, 'journal'])
  visit('compare')
  assert.equal(win.depth, 3, 'the same page again is no new step')
})

test('locking goes below every page, and neither Back nor Forward shows them', async () => {
  const { win, view, back, open } = opened('overview', 'journal', 'compare')
  open('photo')
  Object.assign(view, { page: undefined, layers: [], shown: [] })
  back.gate(null)
  win.run()
  assert.equal(win.depth, 0)
  win.forward(); await settle()
  assert.deepEqual([win.depth, view.shown], [0, []])
  win.back()
  assert.equal(win.left, true)
})

test('a setup step goes back to the first screen, and busy work holds it', () => {
  const { win, view, back } = app()
  let steps = 0
  back.gate(null)
  back.gate(() => { steps++; back.gate(null) })
  view.blocked = true
  win.back()
  assert.deepEqual([steps, win.depth], [0, 1])
  view.blocked = false
  win.back()
  assert.deepEqual([steps, win.depth], [1, 0])
})

test('Back on the first page of the sample closes the sample', async () => {
  const it = opened('overview')
  let exits = 0
  it.view.exit = () => { exits++; it.back.gate(null) }
  it.win.back(); await settle()
  assert.deepEqual([exits, it.view.hints, it.win.depth], [1, 0, 0])
})

test('after a refresh the earlier pages are still there', async () => {
  const { win, view, back, visit } = app()
  for (let at = 1; at <= 3; at++) win.history.pushState({ hairStills: at })
  // A new document starts at the entry it was refreshed on.
  back.pause(); back.resume()
  back.enter(['overview', 'journal'])
  visit('compare')
  assert.equal(win.depth, 3)
  win.back(); await settle()
  assert.equal(view.page, 'journal')
})

test('a refresh above an open photo returns to the page itself', () => {
  const { win, back, visit } = app()
  for (let at = 1; at <= 3; at++) win.history.pushState({ hairStills: at })
  back.pause(); back.resume()
  win.run()
  back.enter(['overview'])
  visit('journal')
  assert.equal(win.depth, 2)
})

test('nothing moves while the page unloads', () => {
  const { win, view, back } = opened('overview', 'journal')
  back.pause()
  view.page = undefined
  back.gate(null)
  win.run()
  assert.equal(win.depth, 2)
  back.resume()
  win.run()
  assert.equal(win.depth, 0)
})

test('without a tap the first page waits, because browsers would skip its entry', () => {
  const { win, back, visit } = app({ active: false })
  back.enter()
  visit('overview')
  assert.equal(win.depth, 0)
  win.navigator.userActivation.hasBeenActive = true
  win.fire('click')
  assert.equal(win.depth, 1)
})

test('a very long visit stays within what browsers keep', async () => {
  const { win, view } = opened(...Array.from({ length: 90 }, (_, i) => ['overview', 'journal', 'compare'][i % 3]))
  assert.equal(win.depth, 30)
  assert.equal(win.length, 31)
  win.back(); await settle()
  assert.equal(view.page, 'journal')
})

test('an entry the browser dropped never blocks the app', async t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { win, view, back } = opened('overview', 'journal')
  win.history.go = () => {}
  view.page = undefined
  back.gate(null)
  let free = false
  const { historySettled } = await import('../src/back.mjs')
  const waiting = historySettled().then(() => { free = true })
  await Promise.resolve()
  assert.equal(free, false)
  mock.timers.tick(1000)
  await waiting
  assert.equal(free, true)
  assert.equal(win.history.state.hairStills, 0)
})
