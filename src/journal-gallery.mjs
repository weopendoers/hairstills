import { copyNote, hasFullInDrive } from './photo-copies.mjs'
import { getFullPhoto, photoNow, showPhoto, watchWait } from './photo-loader.mjs'
import { photoZoom } from './compare-zoom.mjs'

// The journal owns the thumbnail URLs. The viewer borrows them only while
// the originating record is on screen and never loads a remote original.
export function showGallery(root, ctx, title, photos, start) {
  if (ctx.signal.aborted || !photos[start]) return
  const dialog = document.createElement('dialog')
  dialog.className = 'hm-gallery'
  dialog.setAttribute('aria-labelledby','gallery-title')
  dialog.innerHTML = `
    <div class="hm-heading"><h2 id="gallery-title"></h2><button autofocus>Close</button></div>
    <div class="gallery-stage"></div>
    <div class="gallery-nav">
      <button aria-label="Previous photo">‹</button>
      <div role="status"></div>
      <button aria-label="Next photo">›</button>
    </div>
    <p class="gallery-ratings hint" hidden></p>
    <div class="gallery-preview"><p></p><button>Get full photo</button></div>`
  const find = selector => dialog.querySelector(selector)
  find('h2').textContent = title
  const stage = find('.gallery-stage'), caption = find('[role=status]')
  const previous = find('.gallery-nav button'), next = find('.gallery-nav button:last-child')
  const ratings = find('.gallery-ratings')
  const preview = find('.gallery-preview')
  const close = () => dialog.close()
  find('button').onclick = close
  dialog.onclose = () => {
    ctx.signal.removeEventListener('abort', close)
    life.abort()
    dialog.remove()
  }
  ctx.signal.addEventListener('abort', close, {once:true})
  const life = new AbortController()
  const zoom = photoZoom(stage, {
    frameOf: () => stage.querySelector('img') && stage,
    swipe: step => show(index + step),
    wheel: true,
    signal: life.signal,
  })
  stage.after(zoom.bar)
  let index
  function describe(photo, text) {
    find('.gallery-preview p').textContent = text
    preview.hidden = !text
    const full = find('.gallery-preview button')
    full.hidden = !hasFullInDrive(photo)
    // Say how it went in here. The page's own messages are behind this photo.
    const notify = message => {
      find('.gallery-preview p').textContent = message
      preview.hidden = false
    }
    full.onclick = full.hidden ? null : () => getFullPhoto({ ...ctx, notify }, photo, full, life.signal)
  }
  function show(i) {
    if (!photos[i] || ctx.signal.aborted) return
    index = i
    const {url, name, photo, notes = []} = photos[i]
    const image = document.createElement('img')
    image.alt = name
    image.draggable = false
    image.onerror = () => {
      if (image.parentNode !== stage) return
      stage.textContent = 'Could not display this photo. Check your backup.'
      zoom.bar.hidden = true
    }
    image.src = url
    if (photo) showPhoto(image, photo, life.signal)
    stage.replaceChildren(image)
    zoom.bar.hidden = false
    zoom.reset()
    caption.textContent = name + (photos.length > 1 ? ' · '+(i+1)+' of '+photos.length : '')
    ratings.textContent = notes.join(' · ')
    ratings.hidden = !notes.length
    previous.hidden = next.hidden = photos.length === 1
    previous.disabled = i === 0
    next.disabled = i === photos.length-1
    const full = find('.gallery-preview button')
    full.disabled = false
    full.textContent = 'Get full photo'
    describe(photo, copyNote(photo))
    watchWait(photo, life.signal, text => {
      if (photos[index].photo !== photo) return
      describe(photoNow(photo), text || copyNote(photoNow(photo)))
    })
  }
  previous.onclick = () => show(index-1)
  next.onclick = () => show(index+1)
  dialog.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || !zoom.bar.hidden && zoom.key(event)) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      show(index + (event.key === 'ArrowLeft' ? -1 : 1))
    }
  }
  show(start)
  root.append(dialog)
  dialog.showModal()
}
