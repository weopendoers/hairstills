// Keeps the browser's history in step with what is on screen. The app decides
// what is open. Each page and each layer above it, such as a photo, a sheet or
// a menu, takes one history entry. Closing it any other way takes the entry out
// of the path again. Entries hold only their position, never journal content.
const KEY = 'hairStills'
// Browsers keep 50 entries or more per tab. Stay well below, so the first one survives.
const LIMIT = 30
const LOST = 1000
const HINT = 4200
const MENUS = '.hm-record-tools[open],.hm-journal-tools[open],.chat-row-menu[open]'
const NO_GESTURE = ['Escape', 'Alt', 'Control', 'Meta', 'Shift', 'BrowserBack', 'BrowserForward', 'GoBack']

const position = win => {
  const at = win.history.state?.[KEY]
  return Number.isInteger(at) && at > 0 ? at : 0
}

// host.leave(action) asks before unsaved work is left, then runs action.
// host.show(entry) opens a page again. host.resting(true) explains that the next
// Back leaves, host.resting(false) that it no longer does. host.layers() lists open layers as { key, close }, lowest first.
// host.exit() is set where leaving the first page is harmless, as in the sample.
let settled = () => Promise.resolve()
// Going to another address must wait until the browser has finished moving.
export const historySettled = () => settled()

export function createBack(host, win = globalThis) {
  // Position 0 lies below the first page. pages[1] is the first one.
  let pages = [], current = 0, step = null
  let open = [], at = position(win), reach = at
  let moving = null, timer, leaving = null, resting = 0, paused = false
  let waiting = []

  const depth = () => current + open.length
  function idle() {
    if (moving !== null) return
    for (const done of waiting.splice(0)) done()
  }

  // Something new opened above `level`, so entries beyond it no longer count.
  function cut(level) {
    reach = Math.min(reach, level)
    pages.length = Math.min(pages.length, current + 1)
  }

  function travel(delta) {
    moving = at + delta
    win.history.go(delta)
    clearTimeout(timer)
    // The entry is gone, for example after the browser dropped old ones.
    timer = setTimeout(() => {
      if (moving === null) return
      moving = null
      win.history.replaceState({ ...win.history.state, [KEY]: depth() }, '')
      at = reach = depth()
      idle()
    }, LOST)
  }

  // Browsers skip entries that a page adds before anyone touches it.
  const allowed = () => !resting && (win.navigator?.userActivation?.hasBeenActive ?? true)

  function sync() {
    if (paused || moving !== null) return
    const target = depth()
    if (at > target) return travel(target - at)
    while (at < target) {
      if (at < reach) return travel(Math.min(reach, target) - at)
      if (!allowed()) break
      at = reach = at + 1
      win.history.pushState({ [KEY]: at }, '')
    }
    idle()
  }

  // Keep the order in which things opened.
  function refresh() {
    const found = host.layers()
    const kept = open.flatMap(old => found.find(item => item.key === old.key) ?? [])
    const added = found.filter(item => !kept.some(old => old.key === item.key))
    if (!added.length && kept.length === open.length) return void (open = kept)
    if (added.length) cut(current + kept.length)
    open = [...kept, ...added]
    // A question about unsaved work can open while a Back waits for its answer.
    if (!leaving || added.length) sync()
  }

  async function depart(action) {
    if (leaving) return void (leaving.action = action)
    const request = leaving = { action }
    try {
      await host.leave(() => {
        const { action: latest } = request
        leaving = null
        latest()
      })
    } finally {
      if (leaving === request) leaving = null
      sync()
    }
  }

  function reopen(to) {
    if (pages[current]) pages[current] = host.remember()
    current = to
    open = []
    host.show(pages[to])
  }

  function rest() {
    resting = Date.now()
    host.resting(true)
  }
  function resume() {
    if (resting) host.resting(false)
    resting = 0
  }

  // The person used Back or Forward in the browser, on the phone or by swiping.
  function moved(to) {
    if (to === depth()) {
      resume()
      return sync()
    }
    if (host.blocked()) return sync()
    if (to < depth()) {
      // One Back closes one layer, even if the browser skipped entries.
      if (open.length) {
        open.at(-1).close()
        refresh()
        return sync()
      }
      if (step) {
        step()
        return sync()
      }
      if (to === 0) {
        const exit = host.exit()
        if (exit) return void depart(exit)
        if (current === 1) return rest()
        return void depart(() => {
          reopen(1)
          rest()
        })
      }
      return void depart(() => reopen(to))
    }
    if (!open.length && pages[to]) return void depart(() => reopen(to))
    sync()
  }

  win.addEventListener('popstate', () => {
    const to = position(win)
    const expected = moving
    moving = null
    clearTimeout(timer)
    at = to
    if (to === expected) sync()
    else moved(to)
    idle()
  })

  // After the hint, any use of the page brings the protection back. Going Back
  // again must leave, so keys and swipes that can mean Back do not count.
  const touched = () => {
    if (at >= depth()) return
    resume()
    sync()
  }
  win.addEventListener('click', touched, true)
  win.addEventListener('keydown', event => {
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !NO_GESTURE.includes(event.key)) touched()
  }, true)
  win.addEventListener('touchend', () => {
    if (Date.now() - resting > HINT) touched()
  }, true)

  settled = () => moving === null ? Promise.resolve() : new Promise(done => waiting.push(done))

  return {
    refresh,
    // An unlock or setup screen. goBack is its own way back, if it has one.
    gate(goBack) {
      pages = []
      open = []
      step = goBack ?? null
      current = goBack ? 1 : 0
      resting = 0
      cut(goBack ? 0 : reach)
      sync()
    },
    // A journal opened. trail names the pages before this one, after a refresh.
    enter(trail = []) {
      pages = [undefined, ...trail.slice(-LIMIT + 1).map(page => ({ page }))]
      open = []
      step = null
      current = pages.length - 1
      // A refresh left its own entries behind. Anything else starts at the first page.
      if (!trail.length) cut(1)
    },
    remember() {
      if (pages[current]) pages[current] = host.remember()
    },
    // Where a page belongs. Returns the entry to restore when it is an earlier one.
    visit(page, { own = false, replace = false } = {}) {
      open = []
      if (replace && current || pages[current]?.page === page) {
        pages[current] = { page }
      } else if (own && pages[current - 1]?.page === page) {
        // A link to the page just below is the same as Back.
        current--
        return pages[current]
      } else if (own && pages[current]?.page === 'capture') {
        // A finished check-in is not a place to return to.
        pages[current] = { page }
      } else {
        cut(current)
        if (current >= LIMIT) pages.splice(1, 1)
        else current++
        pages[current] = { page }
      }
      resting = 0
    },
    sync,
    previous: () => pages[current - 1],
    // The app's own Close and Back buttons take the same path as the browser.
    back: () => host.leave(() => {
      reopen(current - 1)
      sync()
    }),
    trail: () => pages.slice(1, current).map(({ page }) => page),
    // No history changes while the page unloads or rests in the browser's cache.
    pause() { paused = true },
    resume() {
      if (!paused) return
      paused = false
      clearTimeout(timer)
      moving = null
      at = reach = position(win)
      sync()
    },
  }
}

function closeDialog(dialog) {
  // The same event Escape sends, so each dialog keeps its own way of closing.
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true })) && dialog.open) dialog.close()
}
function closeMenu(menu) {
  menu.open = false
  menu.querySelector('summary')?.focus({ preventScroll: true })
}

// Finds open dialogs and menus in the page, so no feature has to report its own.
export function watchLayers(changed, doc = document) {
  const seen = new Set()
  let part = null, still = new Set()
  const menus = () => [...doc.querySelectorAll(MENUS)]
  function layers() {
    const opened = menus()
    for (const menu of still) if (!opened.includes(menu)) still.delete(menu)
    // A drawer under a finger is neither open nor closed yet.
    const dialogs = [...doc.querySelectorAll('dialog[open]')].filter(dialog =>
      !('closing' in dialog.dataset) && (seen.has(dialog) || !('dragging' in dialog.dataset)))
    seen.clear()
    for (const dialog of dialogs) seen.add(dialog)
    return [
      ...part ? [{ key: 'part', close: part }] : [],
      ...opened.filter(menu => !still.has(menu)).map(menu => ({ key: menu, close: () => closeMenu(menu) })),
      ...dialogs.map(dialog => ({ key: dialog, close: () => closeDialog(dialog) })),
    ]
  }
  new MutationObserver(changed).observe(doc.documentElement, {
    subtree: true, childList: true, attributeFilter: ['open', 'data-closing', 'data-dragging'],
  })
  // Escape closes a menu too, before anything below it.
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || doc.querySelector('dialog[open]')) return
    const menu = menus().at(-1)
    if (!menu) return
    event.preventDefault()
    event.stopPropagation()
    closeMenu(menu)
  }, true)
  return {
    layers,
    // A part of the current page with its own way back, such as a Settings section.
    setPart(close) {
      if (!part && !close) return
      part = close
      changed()
    },
    // Menus a page opens by itself belong to the page.
    clear() { part = null },
    settle() { still = new Set(menus()) },
  }
}

// Photos and charts can arrive after the page, so try again until it is tall enough.
export function restoreScroll(top, signal, win = window) {
  if (!Number.isFinite(top)) return
  const stop = new AbortController()
  const done = AbortSignal.any([signal, stop.signal])
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
    win.addEventListener(type, () => stop.abort(), { signal: done, passive: true, capture: true })
  const until = Date.now() + 1500
  let steady = 0
  const place = () => {
    if (done.aborted) return
    steady = Math.abs(win.scrollY - top) < 2 ? steady + 1 : 0
    if (!steady) win.scrollTo({ top, behavior: 'instant' })
    if (steady < 4 && Date.now() < until) win.requestAnimationFrame(place)
    else stop.abort()
  }
  place()
}
