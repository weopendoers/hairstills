import { copyNote, hasFullInDrive } from './photo-copies.mjs'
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
    stage.replaceChildren(image)
    zoom.bar.hidden = false
    zoom.reset()
    caption.textContent = name + (photos.length > 1 ? ' · '+(i+1)+' of '+photos.length : '')
    ratings.textContent = notes.join(' · ')
    ratings.hidden = !notes.length
    previous.hidden = next.hidden = photos.length === 1
    previous.disabled = i === 0
    next.disabled = i === photos.length-1
    const note = copyNote(photo), full = find('.gallery-preview button')
    find('.gallery-preview p').textContent = note
    preview.hidden = !note
    full.hidden = !hasFullInDrive(photo)
    full.onclick = full.hidden ? null : () => {
      close()
      ctx.go('sync',{fileId:photo.remote.fileId})
    }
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
