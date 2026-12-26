import { button, checkbox, element } from './ai-ui.mjs'
import { MAX_IMAGES, photoChoices } from './chat-request.mjs'
import { waitReason, showPhoto } from './photo-loader.mjs'
import { withoutCopyLabel } from './photo-copies.mjs'
import { reviewNames } from './ai-selection.mjs'

const monthText = (date, month) => new Date(date.slice(0, 7) + '-15T12:00:00').toLocaleDateString('en-US', { month, year: 'numeric' })
const nameOf = photo => photo.title + ' · ' + photo.viewName

// A photo that is only in Drive says so until its picture is here.
function picture(photo, url, signal, onWait) {
  const image = element('img')
  Object.assign(image, { loading: 'lazy', decoding: 'async', alt: '', draggable: false, src: url(photo) })
  if (waitReason(photo)) {
    onWait(true)
    image.addEventListener('load', () => { if (!waitReason(photo)) onWait(false) }, { signal })
  }
  showPhoto(image, photo, signal)
  return image
}

// Finds a photo by month or by angle. look keeps the way of looking for the
// visit. get and set read and change the chosen photos.
export function photoPicker({ ctx, dialog, look, url, get, set }) {
  const status = element('p', '', 'hint')
  status.setAttribute('role', 'status')
  const ways = element('div', '', 'chat-ways')
  ways.setAttribute('role', 'group')
  ways.setAttribute('aria-label', 'Look for photos')
  const jump = element('select')
  jump.setAttribute('aria-label', 'Go to month')
  const angles = element('div', '', 'chat-angles')
  angles.setAttribute('role', 'group')
  angles.setAttribute('aria-label', 'Angle')
  const list = element('div', '', 'chat-photos')
  list.setAttribute('role', 'group')
  const tray = element('div', '', 'chat-tray')
  const chosen = element('div', '', 'chat-chosen')
  tray.append(status, chosen)
  const bar = element('div', '', 'chat-find')
  bar.append(ways, jump)
  dialog.classList.add('chat-picker')
  dialog.append(bar, angles, list, tray)

  let photos = [], order = [], sections = [], tiles = [], life = new AbortController(), returning = false
  const byDate = button('By date', () => turn('date'))
  const byAngle = button('By angle', () => turn('angle'))
  ways.append(byDate, byAngle)
  function turn(way) {
    look.way = way
    draw()
    list.scrollTop = look.top = 0
    showAngle()
  }

  function say(text) {
    const { length } = get()
    status.textContent = text || (length ? length + ' of ' + MAX_IMAGES + ' chosen' : 'Choose up to ' + MAX_IMAGES + '. You can crop each copy before it is sent.')
  }
  function choose(photo, on) {
    const now = get()
    if (on && now.length >= MAX_IMAGES) {
      say(MAX_IMAGES + ' photos is the limit. Remove one first.')
      return false
    }
    set(on ? [...now, photo] : now.filter(item => item.source !== photo.source))
    say()
    drawChosen()
    return true
  }
  let trayLife = new AbortController()
  function drawChosen() {
    trayLife.abort()
    trayLife = new AbortController()
    chosen.hidden = !get().length
    chosen.replaceChildren(...get().map((photo, index) => {
      const remove = button('', () => {
        choose(photo, false)
        const tile = tiles.find(item => item.photo.source === photo.source)
        if (tile) tile.input.checked = false
        ;(chosen.children[Math.min(index, chosen.children.length - 1)] ?? byDate).focus()
      }, 'chat-picked')
      remove.setAttribute('aria-label', 'Remove ' + nameOf(photo))
      remove.title = 'Remove ' + nameOf(photo)
      const mark = element('span', '×')
      mark.setAttribute('aria-hidden', 'true')
      remove.append(picture(photo, url, trayLife.signal, () => {}), mark)
      return remove
    }))
  }

  function tile(photo) {
    const field = checkbox('', get().some(item => item.source === photo.source), on => {
      if (!choose(photo, on)) field.input.checked = false
    })
    field.label.className = 'chat-tile'
    field.input.tabIndex = -1
    const inDrive = element('small', 'In Drive', 'chat-in-drive')
    inDrive.hidden = true
    const wait = value => {
      inDrive.hidden = !value
      field.input.setAttribute('aria-label', nameOf(photo) + (value ? ' · still in Google Drive' : ''))
    }
    wait(false)
    const image = picture(photo, url, life.signal, wait)
    const extra = photo.viewName.slice(photo.name.length + 3)
    field.caption.append(element('span', photo.title), ...(look.way === 'date' ? [element('span', photo.viewName)] : extra ? [element('span', extra)] : []))
    field.label.append(image, inDrive)
    tiles.push({ photo, input: field.input })
    return field.label
  }

  // One stop for the Tab key. Arrow keys move between the photos.
  function stop(index, focus) {
    const next = tiles[index]
    if (!next) return
    for (const { input } of tiles) if (input.tabIndex === 0) input.tabIndex = -1
    next.input.tabIndex = 0
    if (focus) next.input.focus()
  }
  list.addEventListener('focusin', event => stop(tiles.findIndex(({ input }) => input === event.target)))
  list.addEventListener('keydown', event => {
    const at = tiles.findIndex(({ input }) => input === event.target)
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return
    const box = tiles.map(({ input }) => input.getBoundingClientRect())
    const vertical = way => {
      const rows = box.map((item, index) => ({ item, index })).filter(({ item }) => way > 0 ? item.top > box[at].top + 5 : item.top < box[at].top - 5)
      const edge = way > 0 ? Math.min(...rows.map(({ item }) => item.top)) : Math.max(...rows.map(({ item }) => item.top))
      return rows.filter(({ item }) => Math.abs(item.top - edge) < 5)
        .sort((a, b) => Math.abs(a.item.left - box[at].left) - Math.abs(b.item.left - box[at].left))[0]?.index
    }
    const to = { ArrowRight: () => at + 1, ArrowLeft: () => at - 1, ArrowDown: () => vertical(1), ArrowUp: () => vertical(-1),
      Home: () => 0, End: () => tiles.length - 1 }[event.key]
    if (!to) return
    event.preventDefault()
    stop(to(), true)
  })

  jump.addEventListener('change', () => {
    const section = sections[jump.selectedIndex]
    list.scrollTop = section.node.offsetTop
    stop(section.first)
  })
  list.addEventListener('scroll', () => {
    // Closing hides the list, which also counts as scrolling to the top.
    if (returning || !dialog.open) return
    look.top = list.scrollTop
    if (look.way !== 'date' || !sections.length) return
    // The last months may be too short to reach the top.
    const end = list.scrollTop + list.clientHeight >= list.scrollHeight - 2
    const top = list.scrollTop + 8
    if (!end) jump.selectedIndex = Math.max(0, sections.findLastIndex(({ node }) => node.offsetTop <= top))
  }, { passive: true })

  function draw() {
    life.abort()
    life = new AbortController()
    tiles = []
    sections = []
    const dated = look.way === 'date'
    for (const [control, on] of [[byDate, dated], [byAngle, !dated]]) control.setAttribute('aria-pressed', String(on))
    ways.hidden = !photos.length
    const groups = Map.groupBy(photos, photo => photo.view)
    const views = new Map(order.filter(view => groups.has(view)).map(view => [view, groups.get(view)]))
    if (!views.has(look.view)) look.view = views.keys().next().value
    angles.hidden = dated || !photos.length
    list.setAttribute('aria-label', (dated ? 'Photos by date' : 'Photos of ' + (views.get(look.view)?.[0].name ?? 'this angle')) + '. Arrow keys move between them.')
    if (dated) {
      for (const [, group] of Map.groupBy(photos, photo => photo.date.slice(0, 7))) {
        const node = element('section')
        const grid = element('div', '', 'chat-grid')
        const first = tiles.length
        grid.append(...group.map(tile))
        node.append(element('h3', monthText(group[0].date, 'long')), grid)
        sections.push({ node, name: monthText(group[0].date, 'short'), first })
      }
      jump.replaceChildren(...sections.map(({ name }) => element('option', name)))
      list.replaceChildren(...sections.map(({ node }) => node))
    } else {
      angles.replaceChildren(...[...views].map(([view, group]) => {
        const control = button(group[0].name, () => {
          look.view = view
          draw()
          list.scrollTop = look.top = 0
          showAngle()?.focus()
        })
        control.dataset.view = view
        control.setAttribute('aria-pressed', String(view === look.view))
        control.setAttribute('aria-label', group[0].name + ', ' + group.length + (group.length === 1 ? ' photo' : ' photos'))
        control.append(element('small', String(group.length)))
        return control
      }))
      const grid = element('div', '', 'chat-grid')
      grid.append(...(views.get(look.view) ?? []).map(tile))
      list.replaceChildren(grid)
    }
    jump.hidden = !dated || sections.length < 2
    if (!photos.length) list.replaceChildren(element('p', 'No photos in your journal yet. Add some in Capture, or ask without photos.', 'hint'))
    stop(0)
  }

  function showAngle() {
    const pressed = [...angles.children].find(node => node.dataset.view === look.view)
    pressed?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    return pressed
  }

  // The last bit of scrolling may not have been reported yet.
  dialog.addEventListener('beforetoggle', event => {
    if (event.target === dialog && event.newState === 'closed') look.top = list.scrollTop
  })
  dialog.addEventListener('close', () => {
    life.abort()
    trayLife.abort()
    list.replaceChildren()
    chosen.replaceChildren()
    tiles = []
  })
  return { dialog, open() {
    const journal = ctx.get()
    const names = reviewNames(journal)
    // The angles keep their usual order, own angles last.
    order = Object.keys(names)
    // Newest first, also for photos that were replaced later.
    photos = photoChoices(journal).map(photo => ({ ...photo, name: names[photo.view] }))
      .sort((a, b) => b.date.localeCompare(a.date))
    // The first time, photos that all show one angle open that angle.
    if (!look.way) {
      const picked = new Set(get().map(photo => photo.view))
      look.way = picked.size === 1 && get().length > 1 ? 'angle' : 'date'
      look.view = [...picked][0]
    }
    returning = true
    draw()
    say()
    drawChosen()
    dialog.showModal()
    list.scrollTop = look.top ?? 0
    showAngle()
    returning = false
  } }
}

// What a message says about a photo, such as "P1 · Jan 8, 2026 · Front".
export const refOf = text => /^P\d+/.exec(text)?.[0] ?? ''
const plain = text => withoutCopyLabel(text.replace(/^P\d+ · /, ''))
// Saved chats keep only that text. The journal still knows its photo, unless
// it was deleted, renamed or moved to another date.
export function photoFinder(journal) {
  let known
  return text => {
    known ??= new Map(photoChoices(journal).map(photo => [plain(nameOf(photo)), photo]))
    return known.get(plain(text))
  }
}

// The photos of one message. Each is a copy that was sent, or a photo from the
// journal when only the text of the message was kept.
export function messagePhotos({ photos, again, sample, url, signal, enlarge }) {
  const node = element('div', '', 'chat-sent')
  const shown = photos.filter(({ copy, photo }) => copy || photo)
  const lost = photos.filter(({ copy, photo }) => !copy && !photo)
  if (shown.length) {
    const grid = element('div', '', 'chat-pictures')
    grid.dataset.count = Math.min(shown.length, 3)
    const kept = shown.some(({ copy }) => !copy) && !sample
    const items = shown.map(({ text, copy, photo }) => ({ name: text, url: copy ?? url(photo), ...(copy ? {} : { photo }),
      notes: sample ? [] : [copy ? 'This is the copy that was sent.' : 'From your journal as it is now. A cropped copy was sent.'] }))
    for (const [index, { text, copy, photo }] of shown.entries()) {
      const figure = element('figure')
      const open = button('', () => enlarge(items, index), 'chat-picture')
      open.setAttribute('aria-label', 'Enlarge ' + text)
      const caption = element('figcaption', text)
      const inDrive = element('span', ' · still in Google Drive')
      inDrive.hidden = true
      if (copy) {
        const image = element('img')
        Object.assign(image, { alt: '', decoding: 'async', draggable: false, src: copy })
        open.append(image)
      } else open.append(picture(photo, url, signal, wait => { inDrive.hidden = !wait }))
      caption.append(inDrive)
      figure.append(open, caption)
      grid.append(figure)
    }
    node.append(grid)
    if (kept) node.append(element('p', 'Shown from your journal. ' + (shown.length === 1 ? 'A cropped copy was' : 'Cropped copies were') + ' sent.', 'hint chat-text'))
  }
  for (const { text } of lost) node.append(element('p', sample ? text : text + ' · not found in your journal', 'hint chat-text'))
  if (again.length) node.append(element('p', 'Sent again: ' + again.join(', '), 'hint chat-text'))
  return node
}
