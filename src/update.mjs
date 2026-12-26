export const APP_VERSION = '0.21.1'

export const RELEASE_NOTES = [
  'After you take a photo, you now see it before the camera moves on. Look closer, then choose “Use photo” or “Retake”. Your photo is kept even if a call comes in or the journal locks. A new journal starts with Front and Top, the two angles that are easiest to take by yourself. The others are under “Choose angles”, and existing journals keep their own.',
  'In Chat, find photos by date or by angle, such as all your Front photos. Photos you send now appear in the conversation, and a tap opens them larger. They still go along with your next questions until you tap “Leave out”. If a question fails, it returns to the box with its photos. Temporary chat is now the speech bubble at the top right.',
  'Saved chats now have one place: History in Chat. Open, download or delete a chat there, and choose under Options how many to keep. They are no longer listed in Settings. Settings and Overview also repeat themselves less.',
  'Deleting now reaches Google Drive. When you delete a check-in, its photos can go to Drive Trash with it. In Settings, Delete data can remove a whole journal, only on this device or here and in Google Drive, or your account with all journals and the app’s access to Google. Your other devices ask before they delete their copy. Update them too.',
  'Hair Stills now sets up its Google Drive folder by itself, in My Drive under OpenDoers / Hair Stills. You no longer choose a folder. The folder “HairStills” you may already have gets the new name, and your journal and photos stay in it. Update your other devices too.',
  'The first screen is simpler: continue with Google Drive, or use only this browser. Backup files and other journals saved here are together under “More ways to open a journal”, each with a clear name.',
  'Your ratings now appear under their check-in in Journal, and search finds them by topic. Long charts open on your newest reading and say how many earlier dates there are. A Front photo can be rated for Hairline and a Back photo for Thinning, and an AI review follows the same rule and says what it looks at before you pay. Capture and Compare stand out in the menu, and every built-in angle shows an example photo of a woman and of a man.',
  'Trends could show “Thinning · Possibly less” when a review had found less hair coverage, which is the opposite. Every change now says what there is more or less of, such as “Possibly less visible coverage”, and so does the first line of an AI report. Your saved reviews and readings were correct and stay as they are.',
  'New photos in Google Drive have names you can read, such as “Back” in the folder of the day. Photos already there keep their names.',
  'If you delete a check-in or undo a change on one device while another device asks you what to keep, it now stays that way after you answer.',
  'A new device opens your journal faster. All dates and notes are there at once, with the photos of your latest 5 check-ins. Older photos load when you open them.',
  'Going offline? Turn on “Keep all photos on this device” in Settings, under Drive sync & storage. It shows how much space the photos need.',
  'One tap on “Get full photo” in Compare now loads the full photo. If you leave a photo deleted in Google Drive, your other devices no longer ask about it.',
  'If you use three devices and change the same check-in on more than one, Hair Stills now asks you what to keep. Before, sync could stay busy without asking. “Keep both” no longer repeats lines in a note, and it also works when both devices took new photos.',
  'Simpler words everywhere, such as “Starting photo” and “Was your hair dry or wet?”. AI results use the same topic names as Trends. Chat leaves more room to read on a phone, and AI review pages are shorter. Prices and what is sent are still shown before you send.',
  'Trends, Capture and AI review now show ten topics in everyday words instead of 33. Everything you recorded is kept, under its own name and scale. An AI review also repeats the length change you measured yourself.',
  'Compare shows the photos first, with the older one on the left. Line them up by dragging the photo itself, and write down what you see. It is saved in the note of the newer check-in.',
  'In Capture, the page no longer moves under your finger after you open the length and notes fields, so a tap lands on the button you meant.',
  'AI review is shorter to set up. It tells you before you pay when two dates show the same photo or cannot be compared, and offers a better choice.',
  'A paid AI report you have not saved yet comes back after a lock or a refresh, until you save or discard it.',
  'Photos in Google Drive are now ordinary pictures that you can open without Hair Stills, each saved once. Your notes stay encrypted. Journals with encrypted photos ask you first.',
  'If you delete a photo in Google Drive, Hair Stills asks before it saves the photo there again.',
  'A new page in Settings, “If something goes wrong”, says what to do about a deleted Drive folder, a lost phone or a forgotten password.',
  'What you type stays put. A new reading in Trends keeps its value and date when you change the area, and a saved chat keeps your unfinished question.',
  'Drive sync now keeps going when files or the whole folder were deleted in Google Drive, and it tries again by itself after an outage.',
  'When two devices change the same check-in, Hair Stills asks only about that one, and you can keep both.',
  'A new device tells you if a newer copy of your journal is missing, and the status says when your last backup was.',
  'Your phone’s or browser’s Back now closes an open photo or menu first, then returns to the page before. On the first page it asks before leaving, so your journal no longer locks by accident.',
  'Your journal now locks after 2 minutes without use unless you chose another time. In Settings, Journal access lets you type your own minutes or turn on Never lock.',
  'Basic usage counts can start on for new journals in parts of the US. Skip them at setup. Existing journals with sharing off stay off. Return visits need permission. Review both in Settings → Who can see your data.',
  'In Chat, swipe right to open History and swipe left to close it.',
  'After an update, pages show their new design right away.',
  'In Compare, the date stays on the part of the photo you can see, and Align says which photo you are moving.',
  'A new page in Settings, “Set up a new phone”, lists the steps and says what stays on this device.',
  'After you save a check-in, Journal shows it together with its photo.',
  'The length chart tells you when a date has a length for another area, and Journal names every area.',
  'Chat starts with a direct answer and can use general facts, such as how fast hair usually grows.',
  'AI reports no longer repeat a sentence for two topics, and saved reviews use the same words as new ones.',
  'The pages about Drive sync and who can see your data are shorter and more exact.',
  'Refreshing the page keeps your journal open and Google Drive connected. Closing the page still locks it.',
  'Chat and AI review keep working while Google Drive backs up your photos.',
  'A hair length noted in Capture now says where you measured, so it joins the right chart.',
  'Dates stay visible on compared photos, report photos open large, and events stand at their own day in the journal.',
  'Photos you lined up in Compare stay lined up after you free up space.',
  'AI reports start with a short summary and name real dates. Saved reviews show which dates they compare.',
  'Chat can use the hair lengths, haircuts and product changes you recorded, and no longer cuts the ends off back photos.',
  'Setting up Google Drive is one step shorter: Hair Stills creates its private OpenDoers folder for you.',
  'Chat is back as a real conversation. Ask follow-up questions, stop a reply, and choose whether to save chats on this device.',
  'Before a question goes to OpenAI, check its photos, the earlier messages it includes and its cost limit.',
  'AI review asks for a missing hair condition right where you choose photos.',
  'Straighten a tilted photo when you line up a comparison, and see the date of your first calendar alert.',
  'Clearer words and dates: “Routine or product change” for events, readable dates in AI pages and Cancel beside each choice.',
]

const CHECK_INTERVAL = 60 * 60 * 1000
const ACTIVATION_TIMEOUT = 12_000

export function updateBlock({ page, draft, saving, signingIn, dialogOpen, syncing, demo, entering, chatDraft, chatBusy, unsavedReport, activeTask }) {
  if (chatBusy) return 'Wait for the chat reply or stop the request before updating.'
  if (unsavedReport) return 'Save or discard your AI report before updating.'
  if (chatDraft) return 'Send or clear your question, and save or close your temporary chat, before updating.'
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
  if (page && page !== 'journal' && page !== 'overview' && page !== 'settings') return 'Go to Journal or Settings when you are ready to update.'
  return ''
}

const DAY = 24 * CHECK_INTERVAL
const validBuild = build => /^[a-f0-9]{64}$/.test(build?.id) && /^\d+\.\d+\.\d+$/.test(build.version)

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
    try { worker.postMessage({ type: repair ? 'hair-stills-verify' : 'hair-stills-status', anyVersion: true }, [channel.port2]) }
    catch { fail() }
  })
}

// Keep the shell's reload callback. Only the final, unblocked reload carries the attempt ID.
function markNavigation(page, attempt) {
  if (!page.location) return
  const url = new URL(page.location.href)
  if (attempt) url.searchParams.set('hs-switch', attempt)
  else {
    if (!url.searchParams.has('hs-switch') && !url.searchParams.has('recover')) return
    url.searchParams.delete('hs-switch')
    url.searchParams.delete('recover')
  }
  page.history.replaceState(page.history.state, '', url)
}

export function createAppUpdates({ workers, blocked, publish, reload, now = Date.now, storage, page = globalThis }) {
  try { markNavigation(page) } catch {}
  let registration, setup, check, checkedAt = -Infinity, applying, status = ''
  let reloading = false, offlineReady = false, current, previous, pending, candidate, choice
  let revision = 0
  const watched = new WeakSet()
  const key = () => 'hair-stills-update:' + registration.scope

  // An active task can temporarily explain why a switch is blocked. Keep
  // that message separate from the worker's last result and never auto-retry.
  let taskReason = ''
  function refreshBlock() {
    if (!taskReason) return
    const reason = blocked()
    if (reason !== taskReason) report(reason)
  }

  function report(reason = '') {
    taskReason = reason
    const hidden = pending && pending.id === choice?.id && (choice.skip || choice.until > now())
    publish({
      supported: !!workers, offlineReady, current, previous, pending,
      ready: !!pending, visible: !!pending && !hidden, skipped: !!hidden && !!choice.skip,
      checking: !!check, applying: !!applying || reloading, status: reason || status,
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

  function finish(text, reason) {
    applying?.cancel()
    applying = null
    status = text
    report(reason)
  }

  function completed(worker) {
    if (applying?.worker !== worker || reloading) return
    const reason = blocked()
    if (reason) return finish(pending ? 'An update is ready.' : 'Switch canceled.', reason)
    try {
      markNavigation(page, applying.attempt)
      applying.close()
      reloading = true
      reload()
      applying = null
    } catch {
      reloading = false
      try { markNavigation(page) } catch {}
      finish('Could not reopen Hair Stills. Try updating again.')
    }
  }

  async function refresh(repair = false) {
    const worker = registration.waiting ?? registration.active
    const request = ++revision
    if (!worker) return
    try {
      const info = await inspect(worker, repair)
      if (request !== revision || applying || reloading || worker !== (registration.waiting ?? registration.active)) return
      current = info.current
      previous = info.previousReady !== false && validBuild(info.previous) ? info.previous : undefined
      offlineReady = info.offlineReady === true
      candidate = worker
      pending = info.updateReady !== false && current.id !== info.offered.id ? info.offered : undefined
      if (pending && pending.id === previous?.id) previous = undefined
      if (!offlineReady) status = 'Offline files need repair. Connect to the internet and verify again.'
      else if (info.recovered && !repair) status = 'The previous build opened because offline files were damaged. Reconnect and verify files.'
      else if (info.updateReady === false) status = 'This app is ready offline. Reconnect and verify files to repair the update.'
      else if (info.previousReady === false) status = 'The previous build is unavailable. Reconnect and verify files to try repairing it.'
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
        status = 'Could not set up offline use and updates in this browser. Check your connection or try another browser.'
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
    if (reason) return report(reason)
    if (worker !== registration.waiting && worker !== registration.active) return finish('Check for updates again.')

    const channel = new MessageChannel()
    const timer = setTimeout(() => finish('Could not finish the update. Check for updates and try again.'), ACTIVATION_TIMEOUT)
    const attempt = crypto.randomUUID()
    applying = {
      worker, attempt, hadController: !!workers.controller,
      close() {
        clearTimeout(timer)
        channel.port1.close()
      },
      cancel() {
        this.close()
        try { worker.postMessage({ type: 'hair-stills-cancel', attempt }) } catch {}
      },
    }
    channel.port1.onmessage = ({ data }) => {
      if (applying?.attempt !== attempt) return
      if (data === 'reload') completed(worker)
      else if (data === 'other-tabs') finish('Close other Hair Stills tabs or windows, then try again.')
      else if (data === 'damaged') {
        if (rollback) previous = undefined
        else pending = undefined
        finish('Those files are damaged. Connect and verify offline files or check for a newer build.')
      } else if (data !== 'activating') finish('Could not activate this update. Check again and retry.')
    }
    status = rollback ? 'Opening the previous build…' : 'Applying update…'
    report()
    const type = rollback ? 'hair-stills-rollback' : 'hair-stills-activate'
    try { worker.postMessage({ type, id: target.id, attempt }, [channel.port2]) }
    catch { finish('Could not start this update. Check again and retry.') }
  }

  function defer(skip) {
    if (!pending || reloading) return
    applying?.cancel()
    applying = null
    remember({ id: pending.id, skip, until: now() + DAY })
    status = skip ? 'Skipped this build. Check manually to see it again.' : 'We’ll remind you in a day.'
    report()
  }

  return {
    start, refreshBlock, check: checkForUpdate, updateNow: () => switchBuild(false), later: () => defer(false),
    skip: () => defer(true), verify: () => checkForUpdate({ repair: true }), rollback: () => switchBuild(true),
  }
}
