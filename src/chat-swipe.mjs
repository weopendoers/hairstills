// A drawer at the left edge. Buttons and fingers move it through the same steps,
// so it can only come to rest open or closed.
const EDGE = 24 // Phones use the edges to go back, in a browser tab and in the installed app.
const SLOP = 8 // Less than this is a tap.
const FLICK = 0.3 // Pixels per millisecond.
const RECENT = 80 // Older movement says nothing about the speed at release.
const TYPING = 'textarea,select,input:not([type=checkbox]),[contenteditable],.chat-compose'

// Rightward speed at release. trail holds [time, x] pairs, oldest first.
export function speed(trail, end) {
  const [time, x] = trail.at(-1)
  if (end - time > RECENT) return 0
  const [since, from] = trail.find(([at]) => time - at <= RECENT)
  return (x - from) / Math.max(16, time - since)
}

// part is the share of the drawer in view, from 0 to 1.
export function landsOpen({ wasOpen, part, width, velocity }) {
  const share = wasOpen ? 1 - part : part
  if (Math.abs(velocity) >= FLICK && share * width >= EDGE) return velocity > 0
  return share >= 0.3 ? !wasOpen : wasOpen
}

// load() fills the drawer each time before it shows.
export function sideDrawer(dialog, load) {
  // While moving by itself: 'open' or 'closed'. Empty at rest and under a finger.
  let heading = '', then = null, slides = 0
  const reveal = part => dialog.style.setProperty('--reveal', part)

  // Takes the drawer from where it is, even on its way open. Returns the share in view.
  function hold() {
    const { right, width } = dialog.getBoundingClientRect()
    const part = Math.min(1, right / width)
    heading = ''
    reveal(part)
    dialog.dataset.dragging = ''
    return part
  }

  function rest() {
    heading = ''
    delete dialog.dataset.dragging
    delete dialog.dataset.closing
    dialog.style.removeProperty('--reveal')
  }
  function settle(open, next) {
    if (!dialog.open || heading === 'closed') return
    heading = open ? 'open' : 'closed'
    then = next
    // Apply the current position first, so the transition starts there.
    void dialog.offsetWidth
    delete dialog.dataset.dragging
    // From here on it counts as closed, also for the browser's Back.
    if (!open) dialog.dataset.closing = ''
    reveal(open ? 1 : 0)
    const slide = ++slides
    const finish = () => {
      if (!heading || slide !== slides) return
      if (open) rest()
      else dialog.close()
    }
    // Reduced motion has no transition. Removing the page cancels one.
    const motion = dialog.getAnimations().find(item => item.transitionProperty === 'transform')
    if (motion) motion.finished.then(finish, finish)
    else finish()
  }
  function show() {
    if (dialog.open) return
    dialog.dataset.dragging = ''
    reveal(0)
    load()
    dialog.showModal()
  }

  // The browser can also close a dialog by itself, for example on a second Escape.
  dialog.addEventListener('close', () => {
    const next = then
    then = null
    rest()
    next?.()
  })
  dialog.addEventListener('cancel', event => {
    // A file or select inside the drawer has its own cancel event.
    if (event.target !== dialog) return
    event.preventDefault()
    settle(false)
  })
  dialog.addEventListener('click', event => {
    if (event.target === dialog && getSelection()?.isCollapsed !== false &&
      event.clientX >= dialog.getBoundingClientRect().right) settle(false)
  })
  return {
    dialog, show, hold, reveal, settle,
    get closing() { return heading === 'closed' },
    open() {
      show()
      settle(true)
    },
    // next() runs once the drawer is out of the way.
    close(next) { settle(false, next) },
  }
}

// current() returns the page's drawer, or nothing while History is unavailable.
export function followSwipe(page, current, signal) {
  let drag = null

  const selecting = () => getSelection()?.isCollapsed === false
  // A code block that scrolls sideways keeps its own swipe.
  function scrolls(node) {
    for (; node && node !== page; node = node.parentElement)
      if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX)) return true
    return false
  }
  function drop() {
    const held = drag
    drag = null
    held?.listening.abort()
    return held
  }
  function cancel() {
    const held = drop()
    if (held?.width) held.drawer.settle(held.wasOpen)
  }

  function start(event) {
    // A second finger ends the drag.
    if (event.touches.length !== 1) return cancel()
    drop()
    const drawer = current()
    if (!drawer || drawer.closing || selecting() || visualViewport?.scale > 1.01) return
    const { target } = event
    const wasOpen = drawer.dialog.open
    // The margins around the page count too. The header and navigation do not.
    if (!page.contains(target) && !target.contains(page)) return
    if (target.closest('dialog') !== (wasOpen ? drawer.dialog : null)) return
    if (target.closest(TYPING) || scrolls(target)) return
    const { clientX: x, clientY: y } = event.touches[0]
    if (x < EDGE || x > innerWidth - EDGE) return
    const listening = new AbortController()
    drag = { drawer, wasOpen, from: 0, x, y, trail: [[event.timeStamp, x]], listening }
    // Listen on the element itself. If a refresh removes it from the page, its
    // touches stop bubbling, and the page would never hear the finger lift.
    const options = { passive: false, signal: listening.signal }
    target.addEventListener('touchmove', move, options)
    target.addEventListener('touchend', end, options)
    target.addEventListener('touchcancel', cancel, options)
  }

  function move(event) {
    const { drawer, wasOpen } = drag
    if (event.touches.length !== 1 || !event.cancelable || selecting()) return cancel()
    const { clientX, clientY } = event.touches[0]
    drag.trail.push([event.timeStamp, clientX])
    const way = wasOpen ? -1 : 1
    if (!drag.width) {
      const along = (clientX - drag.x) * way
      const across = Math.abs(clientY - drag.y)
      if (Math.max(Math.abs(along), across) < SLOP) return
      // Something may have opened, closed or started since the finger landed.
      if (along < across * 1.5 || drawer.dialog.open !== wasOpen || current() !== drawer) return void drop()
      if (wasOpen) drag.from = drawer.hold()
      else drawer.show()
      drag.width = drawer.dialog.offsetWidth
      // Start from rest instead of jumping by the distance that made this a swipe.
      drag.x += SLOP * way
    }
    // Escape or the Back button can close the drawer under the finger.
    if (!drawer.dialog.open || drawer.closing) return void drop()
    event.preventDefault()
    drag.part = Math.max(0, Math.min(1, (clientX - drag.x) / drag.width + drag.from))
    drawer.reveal(drag.part)
  }

  function end(event) {
    const held = drop()
    if (!held.width) return
    // The drag must not also press what it started on.
    if (event.cancelable) event.preventDefault()
    held.drawer.settle(landsOpen({ ...held, velocity: speed(held.trail, event.timeStamp) }))
  }

  document.addEventListener('touchstart', start, { passive: true, signal })
  // Safari only lets move() stop scrolling if such a listener exists beforehand.
  document.addEventListener('touchmove', () => {}, { passive: false, signal })
}
