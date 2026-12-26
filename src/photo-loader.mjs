import { fetchPicture, keepsAll, latestPhotos, localEdge, pictures, unavailable } from './linked-photos.mjs'
import { absentId, isAbsent, photoIdentity } from './photo-copies.mjs'

const parallel = 3
const batch = 10
const retryDelays = [15_000, 60_000, 300_000]
// A photo keeps this name when it gets its picture or changes its size.
const nameOf = photo => absentId(photoIdentity(photo))

// For an action that cannot go on without the photo.
export class PhotoWaiting extends Error {
  constructor(reason) {
    super('This photo is only in your Google Drive. ' + (reason === 'gone' ? 'It was not found there. If it is in Drive Trash, restore it there.' : nextStep(reason)))
    this.reason = reason
  }
}
const nextStep = reason => reason === 'offline' ? 'Go online, then try again.' :
  reason === 'connect' ? 'Connect Google Drive, then try again.' : 'Google Drive did not send it. Try again in a moment.'

// Say where the photos are and what happens next, never that they are lost.
export function waitText(reason, count) {
  const one = count === 1, photos = one ? '1 photo is' : count + ' photos are', them = one ? 'It appears' : 'They appear'
  switch (reason) {
    case 'loading': return 'Getting ' + (one ? '1 photo' : count + ' photos') + ' from Google Drive…'
    case 'offline': return photos + ' safe in your Google Drive but not on this device yet. ' + them + ' when you are online again.'
    case 'connect': return photos + ' safe in your Google Drive but not on this device yet. Connect Google Drive to see ' + (one ? 'it.' : 'them.')
    case 'gone': return (one ? '1 photo was' : count + ' photos were') + ' not found in Google Drive. If ' + (one ? 'it is' : 'they are') + ' in Drive Trash, restore ' + (one ? 'it' : 'them') + ' there.'
    default: return 'Could not get ' + (one ? '1 photo' : count + ' photos') + ' from Google Drive. Hair Stills tries again by itself.'
  }
}

// Fetches pictures that are still only in Drive. What is on screen goes first.
// This works beside journal sync, so a sync question never hides a photo.
// commit keeps the pictures on this device. It answers false when it must wait.
export function createPhotoLoader({ store, storageId, signal, account, connect, disconnect, commit, check,
  automatic = () => true, online = () => globalThis.navigator?.onLine !== false, encode, measure }) {
  const fetched = new Map(), queue = new Map(), running = new Set(), failed = new Map(), shown = new Map()
  const listeners = new Set()
  let journal, byName, saving, saveTimer, retryTimer, failures = 0, held = false

  function find(name) {
    if (journal !== store.get()) {
      journal = store.get()
      byName = new Map([...pictures(journal), ...journal.draft ? pictures({ sessions: [journal.draft] }) : []]
        .map(({ photo }) => [nameOf(photo), photo]))
    }
    return byName.get(name)
  }
  // The best picture this device has now, or nothing.
  function picture(photo) {
    const name = nameOf(photo), saved = find(name), found = fetched.get(name)
    if (found && (!saved || isAbsent(saved) || found.remote.keep)) return found.blob
    if (!isAbsent(photo)) return photo.blob
    return saved && !isAbsent(saved) ? saved.blob : undefined
  }
  function emit() {
    if (!signal.aborted) for (const listener of listeners) listener()
  }
  function reason(name) {
    if (failed.get(name) === 'gone') return 'gone'
    if (!online()) return 'offline'
    if (!account()) return 'connect'
    return failed.has(name) ? 'failed' : 'loading'
  }

  function enqueue(photo) {
    const name = nameOf(photo)
    if (!queue.has(name)) queue.set(name, { photo, waiters: [], background: false, images: 0 })
    return queue.get(name)
  }
  function drop(name) {
    const entry = queue.get(name)
    if (entry && !entry.background && !entry.images && !entry.waiters.length) queue.delete(name)
  }
  function next() {
    const ready = [...queue].filter(([name]) => !running.has(name) && !failed.has(name))
    const rank = ([, entry]) => entry.images || entry.waiters.length ? 1 : 0
    return ready.sort((a, b) => rank(b) - rank(a))[0]?.[0]
  }
  function refuse(name) {
    const entry = queue.get(name)
    for (const { reject } of entry?.waiters.splice(0) ?? []) reject(new PhotoWaiting(reason(name)))
    drop(name)
  }
  function pump() {
    if (signal.aborted) return
    if (!online() || !account()) for (const name of [...queue.keys()]) refuse(name)
    else while (running.size < parallel) {
      const name = next()
      if (!name) break
      running.add(name)
      void load(name).finally(() => {
        running.delete(name)
        pump()
        emit()
      })
    }
    if (!running.size) saveSoon()
  }
  async function load(name) {
    // A backup or another version can show a photo that this journal lacks.
    const photo = find(name) ?? queue.get(name).photo, connection = account()
    try {
      let found = isAbsent(photo) ? fetched.get(name) : photo
      if (!found) {
        const api = connect(connection)
        found = await fetchPicture(api, await api.photoRow(photo.remote), { edge: localEdge(storageId), encode, measure })
        if (signal.aborted) return
        fetched.set(name, found)
      }
      failures = 0
      const entry = queue.get(name)
      queue.delete(name)
      for (const { resolve } of entry?.waiters ?? []) resolve(found.blob)
      reveal(name, found.blob)
      if (waiting().length >= batch) saveSoon(0)
    } catch (error) {
      if (signal.aborted) return
      if (error?.reconnect) disconnect(connection)
      // A new connection takes over. Nothing is wrong with this photo.
      if (connection !== account()) return
      failed.set(name, unavailable(error) ? 'gone' : 'failed')
      if (unavailable(error)) check()
      else retry()
      refuse(name)
    }
  }
  function retry() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(tryAgain, retryDelays[Math.min(failures++, retryDelays.length - 1)])
  }
  function tryAgain() {
    clearTimeout(retryTimer)
    failed.clear()
    pump()
    emit()
  }

  // Pictures that this device showed but did not keep yet.
  function waiting() {
    const changes = []
    for (const [name, found] of fetched) {
      const photo = find(name)
      if (photo?.remote?.preview && (isAbsent(photo) || found.remote.keep) && photo.remote.sha256 === found.remote.sha256) changes.push([photoIdentity(photo), found])
    }
    return changes
  }
  async function save() {
    clearTimeout(saveTimer)
    while (saving) await saving
    const changes = new Map(waiting())
    if (!changes.size || held || signal.aborted) return !changes.size
    saving = Promise.resolve(commit(changes, () => !held)).catch(() => false)
    const done = await saving
    saving = null
    if (!done) saveSoon(5000)
    emit()
    return done
  }
  function saveSoon(delay = 400) {
    clearTimeout(saveTimer)
    if (!signal.aborted && !held && waiting().length) saveTimer = setTimeout(() => void save(), delay)
  }

  function reveal(name, blob) {
    for (const item of shown.get(name) ?? []) item(blob)
  }
  // The picture once it is here. A page that needs the bytes waits for this.
  function bytes(photo, pageSignal) {
    const here = picture(photo)
    if (here) return Promise.resolve(here)
    pageSignal?.throwIfAborted()
    const name = nameOf(photo)
    failed.delete(name)
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject }
      enqueue(photo).waiters.push(waiter)
      pageSignal?.addEventListener('abort', () => {
        const waiters = queue.get(name)?.waiters
        if (waiters?.includes(waiter)) waiters.splice(waiters.indexOf(waiter), 1)
        drop(name)
        reject(pageSignal.reason)
      }, { once: true })
      if (reason(name) !== 'loading') refuse(name)
      else pump()
      emit()
    })
  }
  // Tell onPicture about the picture now or when it arrives. ask fetches it.
  function watch(photo, onPicture, pageSignal, ask) {
    if (pageSignal.aborted || signal.aborted) return
    const name = nameOf(photo), here = isAbsent(photo) && picture(photo)
    if (!shown.has(name)) shown.set(name, new Set())
    shown.get(name).add(onPicture)
    if (here) onPicture(here)
    else if (ask) {
      enqueue(photo).images++
      pump()
      emit()
    }
    pageSignal.addEventListener('abort', () => {
      shown.get(name)?.delete(onPicture)
      const entry = queue.get(name)
      if (ask && entry?.images) entry.images--
      drop(name)
    }, { once: true })
  }

  // Everything this device should have without anyone asking for it.
  function refresh() {
    const all = keepsAll(storageId), latest = all || latestPhotos(store.get())
    for (const [name, entry] of queue) {
      entry.background = false
      // Sync can have settled what this photo is meanwhile.
      const saved = find(name)
      if (saved && !isAbsent(saved)) {
        reveal(name, saved.blob)
        queue.delete(name)
      } else drop(name)
    }
    if (account() && automatic()) for (const { photo } of pictures(store.get())) {
      if (isAbsent(photo) && !fetched.has(nameOf(photo)) && (all || latest.has(photoIdentity(photo)))) enqueue(photo).background = true
    }
    pump()
    emit()
  }
  // The person or the browser says that Drive may work again.
  function wake() {
    if (failed.size) return tryAgain()
    refresh()
  }
  const absent = () => [...pictures(store.get())].map(({ photo }) => photo).filter(isAbsent)

  signal.addEventListener('abort', () => {
    clearTimeout(saveTimer)
    clearTimeout(retryTimer)
    listeners.clear()
    shown.clear()
    queue.clear()
  }, { once: true })
  globalThis.addEventListener?.('online', wake, { signal })
  globalThis.addEventListener?.('offline', () => { pump(); emit() }, { signal })

  return {
    picture, bytes, watch,
    // What a photo from an earlier look at the journal is by now.
    now(photo) {
      const saved = find(nameOf(photo))
      return saved && !isAbsent(saved) ? saved : fetched.get(nameOf(photo)) ?? photo
    },
    refresh, wake, tryAgain, save,
    // Capture holds the photos it opened. Keep new pictures afterwards.
    hold(value) {
      held = value
      if (!held) saveSoon()
    },
    missing: () => absent().length,
    // Bring photos to this device and keep them. Returns how many are not here.
    async ensure(photos, pageSignal, progress = () => {}) {
      const needed = (photos ?? absent()).filter(photo => isAbsent(photo) && !picture(photo))
      let done = 0
      if (needed.length) progress(0, needed.length)
      const results = await Promise.allSettled(needed.map(photo => bytes(photo, pageSignal).then(() => progress(++done, needed.length))))
      pageSignal?.throwIfAborted()
      await save()
      pageSignal?.throwIfAborted()
      if (photos) return results.filter(({ status }) => status === 'rejected').length
      return absent().length
    },
    // The full photo in place of the smaller copy, because the person wants it.
    async full(photo) {
      const connection = account(), name = nameOf(photo)
      if (!online()) throw new PhotoWaiting('offline')
      if (!connection) throw new PhotoWaiting('connect')
      const api = connect(connection)
      const found = await fetchPicture(api, await api.photoRow(photo.remote), { keep: true, measure })
      signal.throwIfAborted()
      fetched.set(name, found)
      reveal(name, found.blob)
      emit()
      await save()
    },
    // What the photos on screen wait for. The first obstacle speaks for all.
    status() {
      const names = [...queue].filter(([, entry]) => entry.images).map(([name]) => name)
      const reasons = names.map(reason)
      const kind = ['offline', 'connect', 'failed', 'gone', 'loading'].find(item => reasons.includes(item))
      return kind ? { reason: kind, count: reasons.filter(item => item === kind).length } : null
    },
    reason: photo => picture(photo) ? null : reason(nameOf(photo)),
    subscribe(listener, pageSignal) {
      if (pageSignal?.aborted || signal.aborted) return
      listeners.add(listener)
      listener()
      pageSignal?.addEventListener('abort', () => listeners.delete(listener), { once: true })
    },
  }
}

// The loader of the open journal. Pages only name a photo.
let current
export function setPhotoLoader(loader) { current = loader }

export async function photoBytes(photo, signal) {
  const here = current?.picture(photo)
  if (here || !isAbsent(photo)) return here ?? photo.blob
  if (!current) throw new PhotoWaiting('connect')
  return current.bytes(photo, signal)
}
// The words for one photo on screen. Empty as soon as its picture is here.
export function watchWait(photo, signal, say) {
  if (!isAbsent(photo)) return
  const refresh = () => say(current?.picture(photo) ? '' : waitText(waitReason(photo), 1))
  current?.subscribe(refresh, signal)
  refresh()
}
export const photoNow = photo => isAbsent(photo) && current ? current.now(photo) : photo
// For a tool that needs every one of these photos in view. Runs once, at once
// when they are all here.
export function whenHere(photos, signal, show) {
  const done = new AbortController()
  const check = () => {
    if (done.signal.aborted || signal.aborted || photos.some(waitReason)) return
    done.abort()
    show()
  }
  check()
  if (!done.signal.aborted) current?.subscribe(check, AbortSignal.any([signal, done.signal]))
}
export const waitReason = photo => isAbsent(photo) ? current ? current.reason(photo) : 'connect' : null
// null stands for every photo of the journal. Returns how many are not here.
export const ensurePhotos = async (photos, signal, progress) => current ? current.ensure(photos, signal, progress) : (photos ?? []).filter(isAbsent).length

export const gettingText = (done, total) => 'Getting photos from Google Drive · ' + done + ' of ' + total + '…'
export const leftText = count => (count === 1 ? '1 photo is' : count + ' photos are') + ' only in your Google Drive and could not be fetched. Check your internet and the Google Drive connection, then try again.'

// One tap for the full photo. Without a connection, the Drive page helps.
export async function getFullPhoto(ctx, photo, button, signal = ctx.signal) {
  const loader = current, label = button.textContent
  if (!loader) return ctx.go('sync', { fileId: photo.remote.fileId })
  button.disabled = true
  button.textContent = 'Getting full photo…'
  try {
    await loader.full(photo)
    if (signal.aborted) return
    button.hidden = true
    ctx.notify('The full photo is on this device now.')
    return true
  } catch (error) {
    if (signal.aborted) return
    button.disabled = false
    button.textContent = label
    if (error?.reason === 'connect') return ctx.go('sync', { fileId: photo.remote.fileId })
    ctx.notify(error?.reason === 'offline' ? 'You are offline. The full photo is in your Google Drive.' :
      unavailable(error) ? 'The full photo is not in Google Drive any more. This device still has a smaller version.' : 'Could not get the full photo. Try again in a moment.')
  }
}

// Fetch only what comes near the screen, so a long journal costs nothing.
function whenVisible(image, signal, action) {
  if (typeof IntersectionObserver !== 'function') return action()
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    observer.disconnect()
    if (!signal.aborted) action()
  }, { rootMargin: '300px' })
  observer.observe(image)
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })
}

// Call this for an image that already shows photo.blob. A photo that is not
// here yet starts with its stand-in and turns into the picture by itself.
export function showPhoto(image, photo, signal) {
  const loader = current
  const waits = isAbsent(photo)
  if (!loader || !(waits || photo?.remote?.preview) || signal.aborted) return
  const { alt } = image
  let marked
  function show(blob) {
    const url = URL.createObjectURL(blob)
    const release = () => URL.revokeObjectURL(url)
    image.addEventListener('load', release, { once: true })
    image.addEventListener('error', release, { once: true })
    image.src = url
    if (image.alt === marked) image.alt = alt
  }
  if (waits && !loader.picture(photo)) {
    if (alt) image.alt = marked = alt + ' (in Google Drive, not on this device yet)'
    return whenVisible(image, signal, () => loader.watch(photo, show, signal, true))
  }
  loader.watch(photo, show, signal, false)
}
