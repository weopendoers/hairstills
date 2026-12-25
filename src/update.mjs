export const APP_VERSION = '0.1.0'

export const RELEASE_NOTES = [
  'Verify offline files and choose when to switch to a new build in Settings.',
  'Track observations and events alongside your check-ins in Insights.',
  'Keep earlier photos when you retake an angle and revisit the photos behind saved reviews.',
  'Connect Google Drive to sync an encrypted journal across devices.',
]

const CHECK_INTERVAL = 60 * 60 * 1000
const ACTIVATION_TIMEOUT = 12_000

export function updateBlock({ page, draft, saving, signingIn, dialogOpen, syncing, demo, entering, chatDraft, chatBusy, activeTask }) {
  if (chatBusy) return 'Wait for the chat reply or stop the request before updating.'
  if (chatDraft) return 'Finish your chat draft before updating.'
  if (page === 'chat') return 'Finish your chat and return to Journal or Settings.'
  if (activeTask) return 'Finish the current task before updating.'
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

const DAY = 24 * CHECK_INTERVAL
const validBuild = build => /^[a-f0-9]{64}$/.test(build?.id) && /^0\.\d+\.\d+$/.test(build.version)

function inspect(worker, repair) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = setTimeout(fail, ACTIVATION_TIMEOUT)
    function close() {
      clearTimeout(timer)
      channel.port1.close()
    }
    function fail() {
      close()
      reject(new Error('Offline files unavailable'))
    }
    channel.port1.onmessage = ({ data }) => {
      if (!validBuild(data?.current) || !validBuild(data?.offered)) return fail()
      close()
      resolve(data)
    }
    try { worker.postMessage({ type: repair ? 'hair-stills-verify' : 'hair-stills-status' }, [channel.port2]) }
    catch { fail() }
  })
}

export function createAppUpdates({ workers, blocked, publish, reload, now = Date.now, storage }) {
  let registration, setup, check, checkedAt = -Infinity, applying, status = ''
  let reloading = false, offlineReady = false, current, previous, pending, candidate, choice
  let revision = 0
  const watched = new WeakSet()
  const key = () => 'hair-stills-update:' + registration.scope

  function report() {
    const hidden = pending && pending.id === choice?.id && (choice.skip || choice.until > now())
    publish({
      supported: !!workers, offlineReady, current, previous, pending,
      ready: !!pending, visible: !!pending && !hidden, skipped: !!hidden && !!choice.skip,
      checking: !!check, applying: !!applying || reloading, status,
    })
  }

  function remember(value) {
    choice = value
    try {
      const local = storage ?? globalThis.localStorage
      if (value) local.setItem(key(), JSON.stringify(value))
      else local.removeItem(key())
    } catch { /* The choice still applies to this window. */ }
  }

  function finish(text) {
    applying?.cancel()
    applying = null
    status = text
    report()
  }

  function completed(worker) {
    if (applying?.worker !== worker || reloading) return
    const reason = blocked()
    if (reason) return finish(reason)
    applying.cancel()
    applying = null
    reloading = true
    reload()
  }

  async function refresh(repair = false) {
    const worker = registration.waiting ?? registration.active
    const request = ++revision
    if (!worker) return
    try {
      const info = await inspect(worker, repair)
      if (request !== revision || applying || reloading || worker !== (registration.waiting ?? registration.active)) return
      current = info.current
      previous = validBuild(info.previous) ? info.previous : undefined
      offlineReady = info.offlineReady === true
      candidate = worker
      pending = current.id !== info.offered.id ? info.offered : undefined
      if (!offlineReady) status = 'Offline files need repair. Connect to the internet and verify again.'
      else if (info.updateReady === false) status = 'This app is ready offline. Reconnect to repair the update.'
      else if (info.recovered && !repair) status = 'The previous build opened because offline files were damaged. Check for updates.'
      else if (repair) status = 'Offline files verified.'
      else if (pending) status = 'An update is ready.'
      else if (registration.installing) status = 'Preparing an update…'
      else status = 'Hair Stills is up to date.'
    } catch {
      if (request !== revision || applying || reloading) return
      offlineReady = false
      pending = previous = undefined
      status = 'Could not verify offline files. Check available storage and try again.'
    }
    report()
  }

  function track(worker) {
    if (!worker || watched.has(worker)) return
    watched.add(worker)
    worker.addEventListener('statechange', () => {
      if (worker.state === 'redundant') {
        if (candidate === worker) pending = undefined
        if (applying?.worker === worker) finish('A different update is available. Check again when you are ready.')
        else if (!registration.waiting && !applying) {
          status = 'Could not prepare this update. Keep your backup and check again later.'
          report()
        }
      }
      if (worker.state === 'installed' && registration.active && !applying) void refresh()
      if (worker.state === 'activated' && registration.active === worker) {
        if (applying?.worker === worker) {
          if (!applying.hadController) completed(worker)
        } else if (!applying && !reloading) void refresh()
      }
    })
  }

  workers?.addEventListener('controllerchange', () => {
    const controller = workers.controller
    if (!controller || reloading) return
    if (applying?.worker === controller) completed(controller)
    else if (registration && !applying) void refresh()
  })

  async function start() {
    if (!workers) return report()
    setup ??= Promise.resolve().then(async () => {
      try {
        registration = await workers.register('./sw.js', { updateViaCache: 'none' })
        try { choice = JSON.parse((storage ?? globalThis.localStorage).getItem(key())) } catch {}
        registration.addEventListener('updatefound', () => track(registration.installing))
        track(registration.installing)
        track(registration.waiting)
        track(registration.active)
        await refresh()
      } catch {
        setup = null
        status = 'Could not set up updates. Connect to the internet and try again.'
      }
      report()
    })
    return setup
  }

  async function checkForUpdate({ manual = false, repair = false } = {}) {
    if (!workers) return report()
    if (applying || reloading) return
    await start()
    if (!registration || applying || reloading) return
    if (check) return check
    if (manual) remember(null)
    if (!manual && !repair && now() - checkedAt < CHECK_INTERVAL) return report()
    if (!repair) checkedAt = now()
    check = Promise.resolve().then(async () => {
      try {
        if (!repair && !registration.installing) {
          let timer
          try {
            await Promise.race([registration.update(), new Promise((_, reject) => {
              timer = setTimeout(reject, ACTIVATION_TIMEOUT)
            })])
          } finally { clearTimeout(timer) }
        }
        track(registration.installing)
        track(registration.waiting)
        if (registration.active || registration.waiting) await refresh(repair)
        else status = 'Preparing Hair Stills for offline use…'
      } catch {
        checkedAt = -Infinity
        status = 'Could not check for updates. Check your connection and try again.'
      } finally {
        check = null
        report()
      }
    })
    status = repair ? 'Verifying offline files…' : 'Checking for updates…'
    report()
    return check
  }

  function switchBuild(rollback) {
    if (applying || reloading) return
    if (check) return finish('Wait for the current check to finish.')
    const target = rollback ? previous : pending
    const worker = rollback ? registration?.active : candidate
    if (!target || !worker) return
    const reason = blocked()
    if (reason) return finish(reason)
    if (worker !== registration.waiting && worker !== registration.active) return finish('Check for updates again.')

    const channel = new MessageChannel()
    const timer = setTimeout(() => finish('Could not finish the update. Check for updates and try again.'), ACTIVATION_TIMEOUT)
    applying = { worker, hadController: !!workers.controller, cancel() {
      clearTimeout(timer)
      channel.port1.close()
    } }
    channel.port1.onmessage = ({ data }) => {
      if (applying?.worker !== worker) return
      if (data === 'reload') completed(worker)
      else if (data === 'other-tabs') finish('Close other Hair Stills tabs or windows, then try again.')
      else if (data === 'damaged') finish('Those files are damaged. Connect and verify offline files or check for a newer build.')
      else if (data !== 'activating') finish('Could not activate this update. Check again and retry.')
    }
    status = rollback ? 'Opening the previous build…' : 'Applying update…'
    report()
    const type = rollback ? 'hair-stills-rollback' : 'hair-stills-activate'
    try { worker.postMessage({ type, id: target.id }, [channel.port2]) }
    catch { finish('Could not start this update. Check again and retry.') }
  }

  function defer(skip) {
    if (!pending || applying || reloading) return
    remember({ id: pending.id, skip, until: now() + DAY })
    status = skip ? 'Skipped this build. Check manually to see it again.' : 'We’ll remind you in a day.'
    report()
  }

  return {
    start, check: checkForUpdate, updateNow: () => switchBuild(false), later: () => defer(false),
    skip: () => defer(true), verify: () => checkForUpdate({ repair: true }), rollback: () => switchBuild(true),
  }
}
