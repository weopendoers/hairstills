import { GOOGLE_CLIENT_ID } from './config.mjs'
import { APP_VERSION } from './update.mjs'
import { today } from './shared.mjs'
import { estimateStorage } from './storage-estimate.mjs'
import { readableFile } from './portability.mjs'
import { deleteReviewed, describe, inventory, storageMode, verifyBackup } from './privacy-center.mjs'

function node(tag, text = '', className = '', id = '') {
  const element = document.createElement(tag)
  element.textContent = text
  if (className) element.className = className
  if (id) element.id = id
  return element
}

function button(text, action, className, id) {
  const control = node('button', text, className, id)
  control.type = 'button'
  control.onclick = action
  return control
}

const hint = text => node('p', text, 'hint')
function group(className, ...children) {
  const box = node('div', '', className)
  box.append(...children)
  return box
}
const row = (...children) => group('row', ...children)
const block = (title, ...children) => group('stack hs-setting-block', node('h3', title), ...children)
function disclosure(title, ...children) {
  const details = node('details')
  details.append(node('summary', title), group('stack', ...children))
  return details
}
function status(id) {
  const p = node('p', '', 'hint hs-setting-status', id)
  p.setAttribute('role', 'status')
  return p
}

function size(bytes) {
  if (bytes === 1) return '1 byte'
  if (bytes < 1024) return bytes + ' bytes'
  if (bytes < 1024 ** 2) return Math.round(bytes / 1024) + ' KiB'
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB'
  return (bytes / 1024 ** 3).toFixed(1) + ' GiB'
}

// Unlocked-session receipts only. Never retain a filename, account, journal
// content or raw exception. The vault object changes even on same-journal unlock.
const receipts = new WeakMap()
const working = new WeakSet()
export const settingsBusy = vault => working.has(vault)

function receipt(vault, kind, text, ok = true) {
  const log = receipts.get(vault) ?? new Map()
  const message = new Date().toLocaleString() + ' · ' + text
  log.set(kind, { message, ok })
  receipts.set(vault, log)
  return message
}

function journalSize(journal, { counts, photos, backup, gauge, summary, advice }) {
  let estimate
  try {
    estimate = estimateStorage(journal)
    const local = inventory(journal)
    counts.textContent = describe(local)
    photos.textContent = size(local.bytes) + ' in saved photo data, including draft and earlier photos.'
  } catch {
    counts.textContent = photos.textContent = ''
    gauge.hidden = true
    advice.hidden = false
    advice.className = 'hint'
    summary.textContent = 'Could not estimate the encrypted journal size.'
    advice.textContent = 'Keep a verified backup before adding more photos.'
    backup.textContent = ''
    return
  }
  const { snapshotBytes, backupBytes, limitBytes, remainingBytes, averageCheckInBytes, nextMayExceed, level } = estimate
  backup.textContent = 'Estimated encrypted backup · ' + size(backupBytes) + (journal.draft ? ' including your draft' : '')
  const limit = limitBytes / 1024 ** 2 + ' MiB'
  const balance = remainingBytes === 0 ? 'at the limit' :
    size(Math.abs(remainingBytes)) + (remainingBytes < 0 ? ' over' : ' left')
  // Near the byte boundary both sides can round to the same displayed size.
  summary.textContent = Math.abs(remainingBytes) < 1024 ** 2 / 20 ?
    'Estimated size · ' + balance + ' (' + limit + ' per version)' :
    'Estimated ' + size(snapshotBytes) + ' of ' + limit + ' per version · ' + balance
  gauge.hidden = false
  gauge.max = limitBytes
  gauge.value = Math.min(snapshotBytes, limitBytes)
  gauge.setAttribute('aria-valuetext', summary.textContent)
  advice.className = level === 'normal' ? 'hint' : 'problem'
  if (level === 'over') {
    advice.textContent = 'This version is too large to sync. Download and verify an encrypted backup. You can keep working locally while space allows.'
  } else if (level === 'at') {
    advice.textContent = 'This version just fits. Adding data can stop sync. Download and verify an encrypted backup now.'
  } else {
    const growth = averageCheckInBytes ? 'Your saved check-ins average ' + size(averageCheckInBytes) + ' each. ' : ''
    const warning = nextMayExceed ? 'Another check-in of that size would exceed the sync limit. ' :
      level === 'near' ? 'You’re close to the sync limit. ' : ''
    advice.textContent = growth + warning + (warning ? 'Download and verify an encrypted backup before adding photos.' : '')
  }
  advice.hidden = !advice.textContent
}

function storageDetails(root, ctx, show, signal) {
  const counts = node('p'), photos = hint(''), backup = hint('')
  const gauge = node('meter', '', 'hs-setting-meter')
  gauge.setAttribute('aria-label', 'Estimated size of one encrypted Drive version')
  const summary = node('p'), advice = node('p')
  advice.setAttribute('role', 'status')
  let snapshot
  const mode = node('strong', '', '', 'storage-mode')
  const state = node('div', '', '', 'sync-status')
  const cloud = button('Manage Drive sync', () => ctx.go('sync'), 'primary', 'cloud')
  const google = !!GOOGLE_CLIENT_ID && !!ctx.sync
  function refresh() {
    const journal = ctx.get()
    if (journal !== snapshot) {
      snapshot = journal
      journalSize(journal, { counts, photos, backup, gauge, summary, advice })
    }
    mode.textContent = storageMode(ctx)
    if (!google) return
    const { enabled, result, stale } = ctx.sync.read()
    cloud.disabled = stale || result.kind === 'loading'
    cloud.textContent = result.kind === 'error' ? 'Review Drive sync' : !enabled ? 'Set up Drive sync' :
      ctx.drive?.connection ? 'Manage Drive sync' : 'Reconnect Google Drive'
  }
  root.append(mode)
  if (google) {
    root.append(state, node('p', 'Use Google Drive to sync encrypted check-ins and photos across devices. You can keep working offline.'), row(cloud))
    ctx.sync.mountStatus(state, signal)
  } else {
    root.append(hint('Google Drive is unavailable in this build. You can keep using this browser and transfer an encrypted backup.'))
  }
  ctx.sync?.subscribe(refresh, signal)
  refresh()

  const capacity = status(), persistence = status()
  let storage
  try { storage = globalThis.navigator?.storage } catch { /* Storage APIs can be restricted. */ }
  const keep = button('Request persistent storage', async () => {
    keep.disabled = true
    persistence.textContent = 'Asking this browser…'
    try {
      const granted = await storage.persist()
      if (!signal.aborted) showPersistence(granted)
    } catch {
      if (!signal.aborted) persistence.textContent = 'Could not request persistence. Keep an encrypted backup.'
    } finally { keep.disabled = false }
  })
  keep.hidden = true
  function showPersistence(granted) {
    keep.hidden = granted || !storage?.persist
    persistence.textContent = granted ? 'Persistent storage granted. Clearing site data still erases this copy.' :
      'This browser may reclaim space. Keep a backup even if you request persistent storage.'
  }
  root.append(
    block('Drive sync limit', summary, gauge, advice,
      hint('Each version includes all saved check-ins, earlier photos and reviews. Drafts stay local.'),
      button('Backups & export', () => show('backups'))),
    block('This browser', counts, photos, backup, capacity, persistence, keep),
  )
  async function estimate() {
    try {
      const { usage, quota } = await storage.estimate()
      if (!Number.isFinite(usage) || usage < 0 || !Number.isFinite(quota) || quota <= 0) throw new Error()
      if (signal.aborted) return
      const low = usage >= .9 * quota
      capacity.className = low ? 'problem' : 'hint'
      capacity.textContent = (low ? 'Space is running low. Back up before adding photos. ' : '') +
        'Estimated site usage including app files · ' + size(usage) + ' of ' + size(quota)
    } catch {
      if (!signal.aborted) capacity.textContent = 'This browser could not estimate the available space.'
    }
  }
  async function checkPersistence() {
    try {
      const granted = await storage?.persisted?.()
      if (!signal.aborted) showPersistence(granted)
    } catch {
      if (!signal.aborted) showPersistence(false)
    }
  }
  void estimate()
  void checkPersistence()
}

function download(file, extension, signal) {
  signal.throwIfAborted()
  const link = node('a')
  link.href = URL.createObjectURL(file)
  link.download = 'Hair-Stills-' + today() + '.' + extension
  const release = () => {
    clearTimeout(timer)
    URL.revokeObjectURL(link.href)
    signal.removeEventListener('abort', release)
  }
  const timer = setTimeout(release, 60000)
  signal.addEventListener('abort', release, { once: true })
  link.click()
}

function backupDetails(root, ctx, signal, summaries) {
  const { vault } = ctx
  const snapshot = ctx.get(), counts = inventory(snapshot)
  const progress = status('backup-status'), verified = status(), readable = status()
  const previous = receipts.get(vault)
  verified.textContent = previous?.get('verification')?.message ?? ''
  progress.textContent = previous?.get('backup')?.message ?? ''
  readable.textContent = previous?.get('readable')?.message ?? ''
  const file = node('input')
  file.type = 'file'
  file.accept = '.enc,application/octet-stream'
  const picker = node('label', 'Verify a downloaded backup', 'hs-setting-picker')
  picker.append(file)
  file.onchange = () => {
    const selected = file.files[0]
    file.value = ''
    if (!selected) return
    return run(verified, 'Checking the file and every photo…', async () => {
      receipts.get(vault)?.delete('verification')
      summaries()
      const summary = await verifyBackup(vault, selected)
      signal.throwIfAborted()
      return receipt(vault, 'verification', 'File verified · ' + describe(summary) + '. Nothing was restored.')
    })
  }

  const text = node('input')
  text.type = 'checkbox'
  const include = node('label', '', 'hs-setting-choice')
  include.append(text, node('span', 'Include notes, event descriptions, custom angle names and review text'))
  const encrypted = button('Download encrypted backup', () => prepare('enc'), 'primary', 'download')
  const json = button('Download JSON', () => prepare('json'))
  const csv = button('Download CSV', () => prepare('csv'))
  const controls = [file, text, encrypted, json, csv]

  async function run(output, pending, action) {
    if (signal.aborted) return
    if (working.has(vault)) {
      output.textContent = 'Wait for the previous operation to finish, then try again.'
      return
    }
    working.add(vault)
    for (const control of controls) control.disabled = true
    output.textContent = pending
    try {
      const message = await action()
      if (!signal.aborted) {
        output.textContent = message
        summaries()
      }
    } catch (error) {
      if (signal.aborted) return
      if (output === verified) {
        const reason = error?.code === 'DIFFERENT_JOURNAL' ?
          'Choose a file made from this journal.' :
          'Check that the download is complete and uses this journal’s key.'
        output.textContent = receipt(vault, 'verification', 'Could not verify this file. ' + reason + ' Nothing was restored.', false)
        summaries()
      } else {
        output.textContent = ['CONFLICT', 'VIEW_STALE'].includes(error?.code) ?
          'The journal changed. Reopen Settings and review the latest copy before downloading.' :
          'Could not prepare the download. Check local storage and try again.'
      }
    } finally {
      working.delete(vault)
      for (const control of controls) control.disabled = false
    }
  }

  async function checkSnapshot() {
    signal.throwIfAborted()
    await ctx.assertCurrent()
    signal.throwIfAborted()
    if (snapshot !== ctx.get()) throw Object.assign(new Error(), { code: 'VIEW_STALE' })
  }

  function prepare(format) {
    const backup = format === 'enc'
    const includeText = text.checked
    return run(backup ? progress : readable, 'Preparing download…', async () => {
      await ctx.settled()
      await checkSnapshot()
      const data = backup ? await vault.backup() : readableFile(snapshot, format, includeText)
      await checkSnapshot()
      download(data, format, signal)
      void ctx.privateData?.record(backup ? 'backup' : 'export')
      const scope = backup ? 'Encrypted backup' : format.toUpperCase() + (includeText ? ' with text' : ' without notes or review text')
      return receipt(vault, backup ? 'backup' : 'readable', scope + ' · ' + size(data.size) +
        ' · Download requested. Check your saved file.')
    })
  }

  root.append(block('Encrypted backup', node('p', describe(counts)),
    hint('Includes earlier photos, drafts, notes and saved reviews at the quality available here. Keep the original password separately.'),
    ...(counts.previews ? [node('p', 'Some photos have only previews here. Get HD in Drive sync before backing up if you need the full saved photos.', 'problem')] : []),
    encrypted, progress, picker, hint('Choose a file from this journal. Verification checks its contents locally without replacing anything.'), verified,
    disclosure('Restore on another device', node('p', 'Use a fresh browser profile or device. Choose Restore an encrypted backup and enter the original password. Check your photos and notes before removing the old copy.'))),
  block('Readable copies', node('p', 'Anyone with these files can read them. Choose a private destination.'),
    disclosure('Export readable data', hint('JSON and CSV include all saved dates, observations, events, review findings and photo references. They omit images, drafts and settings. They cannot restore your journal.'),
      include, row(json, csv), readable),
    button('Export photos', () => ctx.go('drive'), '', 'drive'),
    hint('Choose dates and review JPEGs before saving them separately.')))
}

function privacyDetails(root, ctx, show, signal, summaries) {
  const mode = status()
  const refresh = () => { mode.textContent = storageMode(ctx) }
  refresh()
  ctx.sync?.subscribe(refresh, signal)
  const recent = group('stack')
  function refreshReceipts() {
    const log = receipts.get(ctx.vault)
    recent.replaceChildren(...(log?.size ? [...log.values()].map(entry => hint(entry.message)) : [hint('No Settings activity to show.')]))
  }
  refreshReceipts()
  const policy = node('a', 'Privacy policy')
  policy.href = './privacy.html'
  policy.target = '_blank'
  policy.rel = 'noopener'
  const management = group('stack')
  root.append(node('p', 'Anyone using this unlocked browser can see your journal. Lock it when you finish.'),
    row(button('Journal access', () => show('access')), button('Backups & export', () => show('backups'))),
    disclosure('Where your data goes',
      block('This browser', hint('Your encrypted journal includes photos, earlier versions, saved reviews and any draft. Clearing site data can erase it. The host receives web requests when you load or update the app.')),
      block('Google Drive', mode, hint('Sync sends encrypted saved data, including photos. Google can see file sizes, identifiers and upload times. Older versions can retain deleted entries. Drafts stay here until saved or discarded.'),
        button('Storage & sync', () => show('storage'))),
      block('Exports', hint('Exported JPEGs, JSON and CSV are readable outside the journal. Anyone with access to the destination can open them.')),
      block('Optional AI', hint('Review the recipient, selected copies, context and possible charges before sending. Provider retention may apply. Manual use needs no AI account.'),
        button('Review AI settings', () => show('ai'))), policy),
    disclosure('Recent Settings activity', hint('Latest download requests, verification and deletion in this unlocked session only.'), recent),
    block('Manage your data', hint('Delete individual check-ins in Journal. Review earlier photo versions in Trends.'), management,
      disclosure('Remove copies when leaving Hair Stills',
        node('p', 'Keep and verify a backup first if you need one. Pause sync on each device. Lock the journal and clear site data for this address in every browser profile.'),
        node('p', 'Remove Drive files and empty their Trash separately. Check readable exports, downloaded backups and any shared copies. Revoke access in your Google Account connections. Deleting here cannot recall data already sent to a provider.'))))
  const result = status()
  function choices() {
    const snapshot = ctx.get()
    const counts = inventory(snapshot)
    const reviews = button('Delete saved reviews…', () => review('reviews', reviews), 'danger')
    const entries = button('Delete all entries…', () => review('entries', entries), 'danger')
    reviews.disabled = !counts.reviews
    entries.disabled = !(counts.sessions || counts.reviews || counts.draft)
    const options = row(reviews, entries)
    const confirmation = group('stack hs-setting-confirm')
    confirmation.hidden = true
    management.replaceChildren(node('p', describe(counts)), options, confirmation, result)
    function review(scope, trigger) {
      const all = scope === 'entries'
      const cancel = button('Cancel', () => {
        confirmation.hidden = true
        options.hidden = false
        trigger.focus()
      })
      const accept = button(all ? 'Delete all entries' : 'Delete saved reviews', async () => {
        if (accept.disabled || signal.aborted) return
        accept.disabled = cancel.disabled = true
        result.textContent = 'Deleting…'
        try {
          await deleteReviewed({ ...ctx, signal }, snapshot, scope)
          const text = receipt(ctx.vault, 'deletion', (all ? 'Entries' : 'Saved reviews') +
            ' deleted here. Check sync status for other devices.')
          if (signal.aborted) return
          result.textContent = text
          refreshReceipts()
          summaries()
        } catch (error) {
          if (signal.aborted) return
          result.textContent = ['VIEW_STALE', 'CONFLICT'].includes(error?.code) ?
            'Journal changed. Reopen Settings and review the current entries before trying again.' :
            'Could not delete. Check storage and reopen your journal.'
        }
        choices()
        result.tabIndex = -1
        result.focus()
      }, 'danger')
      confirmation.replaceChildren(node('strong', all ? 'Delete every entry in this journal?' : 'Delete every saved review?'),
        node('p', all ? 'This removes check-ins, all photo versions, notes, events, observations, reviews and any draft. Your settings, custom angles and journal access remain.' :
          'Your photos, check-ins, observations and draft will stay.'),
        node('p', 'You cannot undo this. Deletions can sync to other devices. Older Drive versions, backups, exports and provider copies remain.'),
        row(cancel, accept))
      confirmation.onkeydown = event => {
        if (event.key === 'Escape' && !cancel.disabled) {
          event.stopPropagation()
          event.preventDefault()
          cancel.click()
        }
      }
      confirmation.hidden = false
      options.hidden = true
      cancel.focus()
    }
  }
  choices()
}

function extension(root, mount) {
  if (!mount) return
  const target = group('stack')
  root.append(target)
  return mount(target)
}

function accessDetails(root, ctx, show) {
  const actions = row()
  if (ctx.logOut) actions.append(button('Log out', () => ctx.logOut()))
  if (ctx.switchAccount) actions.append(button('Switch account', () => ctx.switchAccount()))
  root.append(hint('Lock your journal before sharing this device.'))
  const cleanup = extension(root, ctx.openAccess)
  if (!ctx.openAccess) root.append(node('p', 'Your password encrypts the journal here. Keep it separately. You need it to unlock a backup.'),
    button('Backups & export', () => show('backups')))
  if (ctx.logOut || ctx.switchAccount) root.append(actions)
  return cleanup
}

function updateDetails(root, ctx) {
  const snapshot = ctx.getUpdates()
  const offline = node('p', '', '', 'offline')
  const check = button('Check for updates', () => ctx.checkUpdate(), '', 'update-check')
  const now = button('Update now', () => ctx.updateNow(), 'primary', 'settings-update-now')
  now.hidden = !snapshot.ready
  check.disabled = !!(snapshot.checking || snapshot.applying)
  root.append(node('strong', 'Hair Stills ' + APP_VERSION), offline,
    row(check, now, button('What’s new', () => ctx.whatsNew(), 'quiet', 'settings-whats-new')),
    row(button('Verify offline files', () => {}, '', 'verify-offline'),
      button('Skip this build', () => {}, '', 'skip-build'),
      button('Use previous build', () => {}, '', 'rollback')),
    node('small', '', 'hint', 'build-choices'), status('update-settings-status'),
    hint('Finish active work and close other Hair Stills tabs before updating. Keep a recent backup.'),
    block('Install Hair Stills',
      node('p', 'On your phone, open Share or the browser menu and choose Add to Home Screen. On a computer, look for Install in the address bar or browser menu.'),
      hint('Install options depend on your browser. An installed app may have separate storage. Check your journal and offline readiness there before clearing anything.')))
  ctx.refreshUpdates()
}

const sections = [
  ['Journal', 'storage', 'Storage & sync'],
  ['Journal', 'backups', 'Backups & export'],
  ['Journal', 'access', 'Journal access'],
  ['Journal', 'privacy', 'Privacy center'],
  ['AI', 'ai', 'AI settings'],
  ['App', 'updates', 'Install & updates'],
]

export function mountSettings(root, ctx) {
  const phone = matchMedia('(max-width: 800px)')
  const lifetime = new AbortController()
  const { signal } = lifetime
  const index = node('nav', '', 'stack hs-setting-index')
  index.setAttribute('aria-label', 'Settings categories')
  const search = node('input', '', 'hs-setting-search', 'find-setting')
  search.type = 'search'
  search.placeholder = 'Search settings'
  search.setAttribute('aria-label', search.placeholder)
  const empty = hint('No matching settings. Try another word.')
  empty.hidden = true
  index.append(search, empty)
  const rows = new Map()
  const groups = new Map()
  const title = node('h2', '', '', 'hs-setting-title')
  title.tabIndex = -1
  const content = group('stack')
  const panel = node('section', '', 'panel stack hs-setting-panel', 'hs-setting-detail')
  panel.setAttribute('aria-labelledby', title.id)
  const back = button('‹ Back to Settings', () => show(''), 'quiet hs-setting-back')
  panel.append(back, title, content)
  let selected = '', controller, cleanup, groupName, list
  const sample = ctx.demo || !ctx.vault

  for (const [category, id, name] of sections) {
    if (groupName !== category) {
      groupName = category
      list = group('hs-setting-list')
      const section = group('hs-setting-group', node('h2', category, 'hm-eyebrow'), list)
      groups.set(category, section)
      index.append(section)
    }
    const action = button('', () => id === selected ? title.focus() : show(id), 'hs-setting-link')
    action.setAttribute('aria-controls', panel.id)
    const summary = node('small')
    const chevron = node('span', '›', 'hs-setting-chevron')
    chevron.setAttribute('aria-hidden', 'true')
    action.append(group('hs-setting-label', node('span', name), summary), chevron)
    rows.set(id, { action, name, summary, category })
    list.append(action)
  }
  const lock = button(sample ? 'Exit sample' : 'Lock journal', () => ctx.lock(), '', 'settings-lock')
  root.className = 'stack hs-settings'
  root.append(group('hm-heading', node('h1', 'Settings'), lock), group('hs-setting-layout', index, panel))

  function summaries() {
    const updates = ctx.getUpdates()
    const reportCount = sample ? 0 : ctx.get().reports.length
    const verification = sample ? null : receipts.get(ctx.vault)?.get('verification')
    const labels = {
      storage: sample ? 'Sample in memory' : storageMode(ctx),
      backups: sample ? 'Fictional photos' : !verification ? 'Backup, verify or download' :
        verification.ok ? 'File checked this session' : 'Verification failed',
      access: sample ? 'Exit to open your journal' : 'Unlocked here',
      privacy: sample ? 'Sample only' : 'Data use & deletion',
      ai: sample ? 'Unavailable in sample' : reportCount + (reportCount === 1 ? ' saved review' : ' saved reviews'),
      updates: updates.ready ? 'Update available' : APP_VERSION + (updates.offlineReady ? ' · Offline ready' : ''),
    }
    for (const [id, { summary }] of rows) summary.textContent = labels[id]
  }

  function disposePanel() {
    controller?.abort()
    cleanup?.()
    cleanup = undefined
    content.replaceChildren()
  }

  function show(id, focus = true) {
    if (signal.aborted) return
    const previous = selected
    disposePanel()
    selected = id
    index.hidden = phone.matches && !!id
    panel.hidden = !id
    back.hidden = !phone.matches
    for (const [key, { action }] of rows) {
      if (id === key) action.setAttribute('aria-current', 'page')
      else action.removeAttribute('aria-current')
    }
    summaries()
    if (!id) {
      if (focus) rows.get(previous)?.action.focus()
      return
    }
    title.textContent = rows.get(id).name
    controller = new AbortController()
    const detail = controller.signal
    if (id === 'updates') {
      updateDetails(content, ctx)
    } else if (sample) {
      content.append(node('p', 'This sample uses fictional check-ins in memory. Changes disappear when you exit. Personal storage, Google Drive and AI are unavailable.'))
      if (id === 'backups') content.append(button('Export sample photos', () => ctx.go('drive')))
    } else if (id === 'storage') {
      storageDetails(content, ctx, show, detail)
    } else if (id === 'backups') {
      backupDetails(content, ctx, detail, summaries)
      cleanup = extension(content, ctx.openBackupImport)
    } else if (id === 'privacy') {
      privacyDetails(content, ctx, show, detail, summaries)
      cleanup = extension(content, ctx.openPrivateData)
    } else if (id === 'access') {
      cleanup = accessDetails(content, ctx, show)
    } else if (id === 'ai') {
      if (ctx.openAISettings) cleanup = ctx.openAISettings(content)
      else content.append(node('p', 'Manual check-ins and comparisons work without AI. For an optional review, choose the photos and check the recipient, privacy terms and cost before sending.'),
        button('Open AI review', () => ctx.go('ai')))
    }
    if (focus) title.focus()
  }

  const terms = {
    access: 'password unlock face id touch id passkey logout sign out switch accounts lock',
    storage: 'google drive reconnect storage cloud sync photos space',
    privacy: 'delete activity chat data usage history consent clear',
    backups: 'download import verify restore photos zip encrypted files',
    ai: 'provider openai model key api billing cost review',
    updates: 'offline version update install release rollback',
  }
  function filter() {
    const words = search.value.trim().toLowerCase().split(/\s+/)
    const found = new Set()
    for (const [id, { action, name, summary, category }] of rows) {
      const text = [category, name, summary.textContent, terms[id]].join(' ').toLowerCase()
      action.hidden = !words.every(word => text.includes(word))
      if (!action.hidden) found.add(category)
    }
    for (const [key, section] of groups) section.hidden = !found.has(key)
    empty.hidden = !!found.size
  }
  search.addEventListener('input', filter, { signal })
  index.addEventListener('keydown', event => {
    const actions = [...rows.values()].map(entry => entry.action).filter(action => !action.hidden)
    if (event.target === search && event.key === 'ArrowDown' && actions.length) {
      event.preventDefault()
      actions[0].focus()
      return
    }
    const i = actions.indexOf(event.target)
    if (i < 0 || event.altKey || event.ctrlKey || event.metaKey) return
    const last = actions.length - 1
    const key = { ArrowUp: i ? i - 1 : last, ArrowDown: i === last ? 0 : i + 1, Home: 0, End: last }[event.key]
    if (Number.isInteger(key)) {
      event.preventDefault()
      actions[key].focus()
    }
  }, { signal })
  root.addEventListener('keydown', event => {
    if (!selected || event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    if (phone.matches) show('')
    else if (rows.get(selected).action.hidden) search.focus()
    else rows.get(selected).action.focus()
  }, { signal })
  phone.addEventListener('change', () => {
    if (!phone.matches && !selected) return show('storage', false)
    if (phone.matches && index.contains(document.activeElement) && selected) title.focus()
    if (!phone.matches && document.activeElement === back) title.focus()
    index.hidden = phone.matches && !!selected
    back.hidden = !phone.matches
  }, { signal })
  if (!sample) ctx.sync?.subscribe(summaries, signal)
  const section = ctx.options?.section
  show(rows.has(section) ? section : phone.matches ? '' : 'storage', false)
  if (rows.has(section)) queueMicrotask(() => {
    if (!signal.aborted && selected === section) title.focus({ preventScroll: true })
  })

  function unmount() {
    if (signal.aborted) return
    lifetime.abort()
    disposePanel()
    root.replaceChildren()
    ctx.signal.removeEventListener('abort', unmount)
  }
  ctx.signal.addEventListener('abort', unmount, { once: true })
  return unmount
}
