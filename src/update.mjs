export const APP_VERSION = '0.1.0'

export const RELEASE_NOTES = [
  'Hair Stills by OpenDoers has a new header and app icon.',
  'Track observations and events alongside your check-ins in Insights.',
  'Keep earlier photos when you retake an angle and revisit the photos behind saved reviews.',
  'Connect Google Drive to sync an encrypted journal across devices.',
]

const CHECK_INTERVAL = 60 * 60 * 1000
const ACTIVATION_TIMEOUT = 12_000

export function updateBlock({ page, draft, saving, signingIn, dialogOpen, syncing, demo, entering }) {
  if (saving) return 'Wait for the current save or backup to finish.'
  if (syncing) return 'Wait for journal sync to finish.'
  if (signingIn || entering) return 'Finish opening your journal or go back.'
  if (draft) return 'Finish or discard your draft before updating.'
  if (page === 'capture') return 'Leave Capture when you are ready to update.'
  if (page === 'ai') return 'Finish your AI review and return to Journal or Settings.'
  if (page === 'drive' || page === 'sync') return 'Finish your Drive or photo transfers and return to Journal or Settings.'
  if (dialogOpen) return 'Close the open dialog before updating.'
  if (demo) return 'Exit the sample journal before updating.'
  if (page && page !== 'journal' && page !== 'settings') return 'Go to Journal or Settings when you are ready to update.'
  return ''
}

export function createAppUpdates({ workers, blocked, publish, reload, now = Date.now }) {
  let registration, setup, check, checkedAt = -Infinity, dismissed, applying, status = ''
  let reloadWorker, reloading = false
  let controlledBy = workers?.controller
  let activeWorker = controlledBy
  const watched = new WeakSet()
  function report() {
    const candidate = registration?.waiting || reloadWorker
    publish({
      supported: !!workers, offlineReady: !!registration?.active,
      ready: !!candidate, visible: !!candidate && candidate !== dismissed,
      checking: !!check, applying: !!applying || reloading, status,
    })
  }

  function finish(text) {
    const attempt = applying
    applying = null
    attempt?.cancel()
    status = text
    report()
  }

  function completed(worker) {
    const reason = blocked()
    if (reason) {
      reloadWorker = worker
      dismissed = null
      finish(reason)
    } else {
      applying?.cancel()
      applying = null
      reloading = true
      reload()
    }
  }

  function externalActivation(worker) {
    if (reloadWorker === worker || reloading) return
    reloadWorker = worker
    dismissed = null
    finish('An update is ready. Reload when you finish your work.')
  }

  function track(worker) {
    if (!worker || watched.has(worker)) return
    watched.add(worker)
    worker.addEventListener('statechange', () => {
      if (worker.state === 'redundant' && applying?.worker === worker) {
        finish('A different update is available. Check again when you are ready.')
        return
      }
      if (worker.state === 'redundant' && !registration?.waiting && !applying) {
        status = 'Could not prepare the update. Check again when you are online.'
      }
      if (worker.state === 'installed' && registration?.active && !applying) status = 'An update is ready.'
      if (worker.state === 'activated' && registration.active === worker) {
        const previous = activeWorker
        activeWorker = worker
        if (applying?.worker === worker) {
          if (!applying.hadController) completed(worker)
        } else if (previous && previous !== worker && controlledBy !== worker) externalActivation(worker)
        else if (!previous && !registration.waiting) status = 'Hair Stills is up to date.'
      }
      report()
    })
  }

  workers?.addEventListener('controllerchange', () => {
    const controller = workers.controller
    const previous = controlledBy
    if (!controller || controller === previous) return
    controlledBy = controller
    activeWorker = controller
    if (applying?.worker === controller) completed(controller)
    else if (previous) externalActivation(controller)
    else report()
  })

  async function start() {
    if (!workers) return report()
    setup ??= Promise.resolve().then(async () => {
      try {
        const registered = await workers.register('./sw.js', { updateViaCache: 'none' })
        registration = registered
        activeWorker ??= registered.active
        registration.addEventListener('updatefound', () => track(registration.installing))
        track(registration.installing)
        track(registration.waiting)
        track(registration.active)
        if (registration.waiting) status = 'An update is ready.'
      } catch {
        setup = null
        status = 'Could not set up updates. Connect to the internet and try again.'
      }
      report()
    })
    return setup
  }

  async function checkForUpdate({ manual = false } = {}) {
    if (!workers) return report()
    if (applying || reloading) return
    await start()
    if (!registration || applying || reloading) return
    if (manual) dismissed = null
    if (registration.waiting || reloadWorker) {
      if (manual) status = 'An update is ready.'
      report()
      return
    }
    if (!manual && now() - checkedAt < CHECK_INTERVAL) return
    if (registration.installing) {
      status = 'Preparing the app for offline use or an update…'
      report()
      return
    }
    if (check) return check
    checkedAt = now()
    check = Promise.resolve().then(async () => {
      try {
        await registration.update()
        track(registration.installing)
        track(registration.waiting)
        if (registration.waiting) status = 'An update is ready.'
        else if (registration.installing) status = 'Preparing the app for offline use or an update…'
        else status = registration.active ? 'Hair Stills is up to date.' : 'Preparing Hair Stills for offline use…'
      } catch {
        checkedAt = -Infinity
        status = 'Could not check for updates. Check your connection and try again.'
      } finally {
        check = null
        report()
      }
    })
    status = 'Checking for updates…'
    report()
    return check
  }

  function updateNow() {
    if (applying || reloading) return
    const worker = registration?.waiting
    if (!worker && !reloadWorker) return
    const reason = blocked()
    if (reason) return finish(reason)
    if (!worker) return completed(reloadWorker)

    const channel = new MessageChannel()
    const timer = setTimeout(() => finish('Could not finish the update. Check for updates and try again.'), ACTIVATION_TIMEOUT)
    applying = { worker, hadController: !!workers.controller, cancel() {
      clearTimeout(timer)
      channel.port1.close()
    } }
    channel.port1.onmessage = event => {
      if (applying?.worker !== worker) return
      if (event.data === 'other-tabs') finish('Close other Hair Stills tabs or windows, then try again.')
      if (event.data === 'unavailable') finish('Could not activate this update. Check again and retry.')
    }
    status = 'Applying update…'
    report()
    try { worker.postMessage({ type: 'hair-stills-activate' }, [channel.port2]) }
    catch { finish('Could not start this update. Check again and retry.') }
  }

  function later() {
    if (applying || reloading) return
    dismissed = registration?.waiting || reloadWorker
    status = ''
    report()
  }

  return { start, check: checkForUpdate, updateNow, later }
}
