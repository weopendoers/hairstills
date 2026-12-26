// History follows a finger: right opens it, left closes it. Touch events keep
// their first target, so one drag survives the dialog opening under it.
const EDGE = 24
const BLOCKED = 'textarea,select,input:not([type=checkbox]),.chat-compose'

// sheet() returns the current {dialog, ready, show}, or null while there is none.
export function historySwipe(page, sheet) {
  let drag = null, settling = false

  const selecting = () => getSelection()?.isCollapsed === false
  // A code block or table that scrolls sideways keeps its own swipe.
  function scrolls(node) {
    for (; node && node !== page; node = node.parentElement)
      if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX)) return true
    return false
  }
  function settle({ dialog }, open) {
    settling = true
    delete dialog.dataset.dragging
    dialog.style.setProperty('--reveal', open ? 1 : 0)
    const slide = dialog.getAnimations().find(item => item.transitionProperty === 'transform')
    const finish = () => {
      settling = false
      if (!open) dialog.close()
      dialog.style.removeProperty('--reveal')
    }
    if (slide) slide.finished.then(finish, finish)
    else finish()
  }
  function cancel() {
    const held = drag
    drag = null
    if (held?.width && held.dialog.open) settle(held, held.closing)
  }

  page.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) return cancel()
    const now = sheet()
    if (!now || settling || selecting()) return
    const { dialog } = now
    const inside = event.target.closest('dialog')
    if (dialog.open ? inside !== dialog : inside || !now.ready()) return
    if (event.target.closest(BLOCKED) || scrolls(event.target)) return
    const { clientX: x, clientY: y } = event.touches[0]
    // A browser tab uses its edges to go back. An installed app does not.
    if (!matchMedia('(display-mode: standalone)').matches && (x < EDGE || x > innerWidth - EDGE)) return
    drag = { ...now, closing: dialog.open, x, y, time: event.timeStamp }
  }, { passive: true })

  page.addEventListener('touchmove', event => {
    if (!drag) return
    if (event.touches.length !== 1 || !event.cancelable || selecting()) return cancel()
    const { clientX, clientY } = event.touches[0]
    const moved = (clientX - drag.x) * (drag.closing ? -1 : 1)
    if (!drag.width) {
      const up = Math.abs(clientY - drag.y)
      if (Math.max(Math.abs(moved), up) < 8) return
      // Something may have opened, closed or started since the finger landed.
      if (moved < up * 1.5 || drag.dialog.open !== drag.closing || !drag.closing && !drag.ready()) return void (drag = null)
      drag.dialog.dataset.dragging = ''
      if (!drag.closing) drag.show()
      drag.width = drag.dialog.offsetWidth
    }
    event.preventDefault()
    drag.distance = Math.max(0, Math.min(drag.width, moved))
    const part = drag.distance / drag.width
    drag.dialog.style.setProperty('--reveal', drag.closing ? 1 - part : part)
  }, { passive: false })

  page.addEventListener('touchcancel', cancel)
  page.addEventListener('touchend', event => {
    const held = drag
    drag = null
    if (!held?.width || !held.dialog.open) return
    const quick = held.distance >= 40 && event.timeStamp - held.time <= 250
    const far = quick || held.distance >= held.width * .3
    settle(held, held.closing ? !far : far)
  })
}
