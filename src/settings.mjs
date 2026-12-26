import { keepsAll, localSizes, localEdge, pictures, sameJournal, setKeepsAll, setLocalEdge } from './linked-photos.mjs'
import { isAbsent } from './photo-copies.mjs'
import { ensurePhotos, gettingText, leftText } from './photo-loader.mjs'
import { GOOGLE_CLIENT_ID } from './config.mjs'
import { nextCheckIn, reminderDays, setReminderDays } from './journal-home.mjs'
import { reviewChoice, reviewGroups } from './ai-review.mjs'
import { aiSummary, mountAIUsage, sessionFor, usageLabel } from './ai-settings.mjs'
import { mountPrivateData } from './private-data.mjs'
import { APP_VERSION } from './update.mjs'
import { today } from './shared.mjs'
import { lockChoice } from './profiles.mjs'
import { estimateStorage } from './storage-estimate.mjs'
import { readableFile } from './portability.mjs'
import { mountDeleteJournal } from './delete-journal.mjs'
import { pictureChoice } from './delete-pictures.mjs'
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
  if (bytes < 1024 ** 2) return Math.round(bytes / 1024) + ' KB'
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB'
  return (bytes / 1024 ** 3).toFixed(1) + ' GB'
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
  const limit = limitBytes / 1024 ** 2 + ' MB'
  const balance = remainingBytes === 0 ? 'at the limit' :
    size(Math.abs(remainingBytes)) + (remainingBytes < 0 ? ' over' : ' left')
  // Near the byte boundary both sides can round to the same displayed size.
  summary.textContent = Math.abs(remainingBytes) < 1024 ** 2 / 20 ?
    'Your journal is close to the ' + limit + ' sync limit · ' + balance :
    'Your journal is about ' + size(snapshotBytes) + '. Up to ' + limit + ' can sync · ' + balance
  gauge.hidden = false
  gauge.max = limitBytes
  gauge.value = Math.min(snapshotBytes, limitBytes)
  gauge.setAttribute('aria-valuetext', summary.textContent)
  advice.className = level === 'normal' ? 'hint' : 'problem'
  if (level === 'over') {
    advice.textContent = 'Your journal is too large to sync. Download and verify an encrypted backup. You can keep working locally while space allows.'
  } else if (level === 'at') {
    advice.textContent = 'Your journal just fits. Adding data can stop sync. Download and verify an encrypted backup now.'
  } else {
    const growth = averageCheckInBytes ? 'Your saved check-ins average ' + size(averageCheckInBytes) + ' each. ' : ''
    const warning = nextMayExceed ? 'Another check-in of that size would exceed the sync limit. ' :
      level === 'near' ? 'You’re close to the sync limit. ' : ''
    advice.textContent = growth + warning + (warning ? 'Download and verify an encrypted backup before adding photos.' : '')
  }
  advice.hidden = !advice.textContent
}

// Local previews and version limits only matter to a journal that can sync.
const usesDrive = ctx => !!ctx.sync && (!!GOOGLE_CLIENT_ID || ctx.sync.read().enabled)

// The size of new photos belongs to Capture, where it is used.
function localCopies(ctx, signal) {
  const id = ctx.vault.storageId ?? ctx.vault.journalId
  const message = status()
  const field = node('label', 'Photo size kept on this device', 'stack')
  const select = node('select')
  for (const edge of localSizes) {
    const option = node('option', edge ? 'Smaller · ' + edge + ' px' : 'Full size')
    option.value = String(edge)
    select.append(option)
  }
  select.value = String(localEdge(id))
  select.onchange = () => {
    if (signal.aborted) return
    try {
      setLocalEdge(id, Number(select.value))
      message.textContent = 'Photo size saved.'
      ctx.sync.changed()
    } catch {
      message.textContent = 'Could not save. Check this browser’s storage and try again.'
    }
    select.value = String(localEdge(id))
  }
  field.append(select)
  return block('Photos on this device', keepAllPhotos(ctx, id, select, signal), field,
    hint('When your photos are ordinary pictures in Google Drive, this device can keep them smaller to save space. They are always encrypted here. This includes older photos. To have one in full size, open it and choose Get full photo.'),
    message)
}

// How much space the photos need that are still only in Drive. Photos already
// here tell their usual size. Without any, use what a picture of that size takes.
const usualBytes = { 768: 120_000, 1024: 200_000, 1600: 450_000, 0: 1_500_000 }
export function missingPhotoBytes(journal, edge) {
  const photos = [...pictures(journal)].map(({ photo }) => photo)
  const alike = photos.filter(photo => !isAbsent(photo) && Boolean(photo.remote?.preview) === (edge > 0))
  const each = alike.length ? alike.reduce((sum, { blob }) => sum + blob.size, 0) / alike.length : usualBytes[edge]
  return Math.round(each * photos.filter(isAbsent).length)
}

function keepAllPhotos(ctx, id, edge, signal) {
  const input = node('input', '', 'hs-switch', 'keep-all-photos')
  input.type = 'checkbox'
  input.setAttribute('role', 'switch')
  input.setAttribute('aria-describedby', 'keep-all-note keep-all-state')
  const label = node('label', '', 'hs-review-row')
  label.append(node('strong', 'Keep all photos on this device'), input)
  const note = hint('Good for looking at every photo without internet, in the size chosen below. New photos from your other devices come here too. When this is off, a device you add gets the photos of the latest 5 check-ins. Older ones load when you open them. Photos already here stay here.')
  note.id = 'keep-all-note'
  const state = status('keep-all-state')
  let free = Infinity, failed = false
  function refresh() {
    if (signal.aborted) return
    const journal = ctx.get(), on = keepsAll(id)
    const total = [...pictures(journal)].length, absent = [...pictures(journal)].filter(({ photo }) => isAbsent(photo)).length
    const bytes = missingPhotoBytes(journal, Number(edge.value))
    input.checked = on
    const need = 'about ' + size(bytes)
    const text = failed ? 'Could not save this choice. Check this browser’s storage and try again.' :
      !absent ? (total === 1 ? 'Your photo is on this device.' : total ? 'All ' + total + ' photos are on this device.' : '') :
      total - absent + ' of ' + total + ' photos are on this device. ' + (absent === 1 ? 'The other one' : 'The other ' + absent) +
        (on ? (ctx.drive?.connection ? ' will follow, ' : ' will follow when Google Drive is connected, ') + need + '.' : (absent === 1 ? ' needs ' : ' need ') + need + '.') +
        (bytes > free ? ' This device may not have enough space for that.' : '')
    if (state.textContent !== text) state.textContent = text
  }
  input.onchange = () => {
    if (signal.aborted) return
    failed = false
    try {
      setKeepsAll(id, input.checked)
      ctx.sync.photos?.refresh()
    } catch { failed = true }
    refresh()
  }
  edge.addEventListener('change', refresh, { signal })
  ctx.sync.subscribe(refresh, signal)
  ctx.sync.photos?.subscribe(refresh, signal)
  void globalThis.navigator?.storage?.estimate?.().then(({ usage, quota }) => {
    if (quota > 0) free = quota - usage
    refresh()
  }, () => {})
  refresh()
  return group('stack', label, note, state)
}

function storageDetails(root, ctx, signal) {
  const counts = node('p'), photos = hint(''), backup = hint('')
  const gauge = node('meter', '', 'hs-setting-meter')
  gauge.setAttribute('aria-label', 'Journal size compared with the sync limit')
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
    const syncs = usesDrive(ctx)
    mode.hidden = copies.hidden = !syncs
    limitBlock.hidden = !syncs || ctx.sync.read().readable
    if (!google) return
    const { enabled, result, stale } = ctx.sync.read()
    cloud.disabled = stale || result.kind === 'loading'
    cloud.textContent = result.kind === 'error' ? 'Review Drive sync' : !enabled ? 'Set up Drive sync' :
      ctx.drive?.connection ? 'Manage Drive sync' : 'Reconnect Google Drive'
  }
  const limitBlock = block('Drive sync limit', summary, gauge, advice,
    hint('Every sync saves a complete copy with all check-ins, earlier photos and reviews. Drafts stay on this device.'))
  const copies = ctx.sync ? localCopies(ctx, signal) : group('stack')
  root.append(mode)
  if (google) {
    root.append(state, node('p', 'Sync your journal across devices through your own Google Drive.'), row(cloud))
    ctx.sync.mountStatus(state, signal)
  } else {
    root.append(node('p', 'Your journal is saved in this browser only. For a spare copy, download an encrypted backup under Backups & export.'))
  }
  ctx.sync?.subscribe(refresh, signal)
  refresh()

  const capacity = status(), persistence = status()
  let storage
  try { storage = globalThis.navigator?.storage } catch { /* Storage APIs can be restricted. */ }
  const keep = button('Ask the browser to keep it', async () => {
    keep.disabled = true
    persistence.textContent = 'Asking this browser…'
    try {
      const granted = await storage.persist()
      if (signal.aborted) return
      showPersistence(granted)
      if (!granted) persistence.textContent = 'The browser did not agree this time. It may once you install Hair Stills or use it more often. Keep a backup.'
    } catch {
      if (!signal.aborted) persistence.textContent = 'The browser could not answer. Keep an encrypted backup.'
    } finally { keep.disabled = false }
  })
  keep.hidden = true
  function showPersistence(granted) {
    keep.hidden = granted || !storage?.persist
    persistence.textContent = granted ? 'The browser agreed to keep your journal when space runs low. Clearing site data still erases it.' :
      'If this device runs low on space, the browser may remove your journal. You can ask it not to. Keep a backup either way.'
  }
  root.append(
    copies, limitBlock,
    block('This browser', counts, hint('Choose the size of new photos in Capture, under Choose angles.'), capacity, persistence, keep,
      disclosure('Photo and backup sizes', photos, backup)),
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

function download(file, extension, signal, name = 'Hair-Stills-' + today()) {
  signal.throwIfAborted()
  const link = node('a')
  link.href = URL.createObjectURL(file)
  link.download = name + '.' + extension
  const release = () => {
    clearTimeout(timer)
    URL.revokeObjectURL(link.href)
    signal.removeEventListener('abort', release)
  }
  const timer = setTimeout(release, 60000)
  signal.addEventListener('abort', release, { once: true })
  link.click()
}

function photoExport(ctx, label) {
  return group('stack', button(label, () => ctx.go('drive'), '', 'drive'),
    hint('Choose dates and review photos before saving them separately.'))
}

function backupDetails(root, ctx, signal, summaries) {
  const { vault } = ctx
  let snapshot = ctx.get()
  const counts = inventory(snapshot)
  const progress = status('backup-status'), verified = status(), readable = status()
  const previous = receipts.get(vault)
  verified.textContent = previous?.get('verification')?.message ?? ''
  progress.textContent = previous?.get('backup')?.message ?? ''
  readable.textContent = previous?.get('readable')?.message ?? ''
  const file = node('input')
  file.type = 'file'
  file.accept = '.enc,application/octet-stream'
  const picker = node('label', 'Backup file', 'hs-setting-picker')
  picker.append(file)
  let chosen = ''
  file.onchange = () => {
    const selected = file.files[0]
    file.value = ''
    if (!selected) return
    chosen = selected.name.toLowerCase()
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
  // Offered only after photos could not be fetched.
  const partly = button('Download without these photos', () => prepare('enc', true))
  partly.hidden = true
  const json = button('Download JSON', () => prepare('json'))
  const csv = button('Download CSV', () => prepare('csv'))
  const controls = [file, text, encrypted, partly, json, csv]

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
        const reason = !chosen.endsWith('.enc') ? 'It is not a Hair Stills backup. Those end in .enc.' :
          error?.code === 'DIFFERENT_JOURNAL' ? 'Choose a file made from this journal.' :
          'Check that the download is complete and uses this journal’s password.'
        output.textContent = receipt(vault, 'verification', 'Could not verify this file. ' + reason + ' Your journal and other backups are not affected.', false)
        summaries()
      } else {
        output.textContent = ['CONFLICT', 'VIEW_STALE'].includes(error?.code) ?
          'The journal changed. Reopen Settings and review the latest copy before downloading.' :
          'Could not prepare the download. Check local storage and try again.'
      }
    } finally {
      working.delete(vault)
      ctx.refreshUpdates()
      for (const control of controls) control.disabled = false
    }
  }

  async function checkSnapshot() {
    signal.throwIfAborted()
    await ctx.assertCurrent()
    signal.throwIfAborted()
    if (!sameJournal(snapshot, ctx.get())) throw Object.assign(new Error(), { code: 'VIEW_STALE' })
    snapshot = ctx.get()
  }

  function prepare(format, incomplete = false) {
    const backup = format === 'enc'
    const includeText = text.checked
    return run(backup ? progress : readable, 'Preparing download…', async () => {
      await ctx.settled()
      await checkSnapshot()
      partly.hidden = true
      let left = 0
      if (backup) {
        left = incomplete ? inventory(snapshot).inDrive :
          await ensurePhotos(null, signal, (done, total) => { progress.textContent = gettingText(done, total) })
        await checkSnapshot()
        if (left && !incomplete) {
          partly.hidden = false
          return leftText(left) + ' Nothing was downloaded yet.'
        }
      }
      const data = backup ? await vault.backup() : readableFile(snapshot, format, includeText)
      await checkSnapshot()
      // The name tells an incomplete backup from a complete one later.
      download(data, format, signal, 'Hair-Stills-' + today() + (left ? '-without-' + left + (left === 1 ? '-photo' : '-photos') : ''))
      void ctx.privateData?.record(backup ? 'backup' : 'export')
      const scope = backup ? 'Encrypted backup' : format.toUpperCase() + (includeText ? ' with text' : ' without notes or review text')
      return receipt(vault, backup ? 'backup' : 'readable', scope + ' · ' + size(data.size) +
        ' · Download requested. Look in your downloads for the file that starts with Hair-Stills.' +
        (left ? ' It does not contain ' + (left === 1 ? '1 photo' : left + ' photos') + ' that ' + (left === 1 ? 'is' : 'are') + ' only in your Google Drive.' : '') +
        (left ? ' Make another one when they can be downloaded.' : backup ? ' Then choose it under Verify a downloaded backup to check that the copy is complete.' : ''))
    })
  }

  const added = group('stack')
  root.append(block('Encrypted backup', node('p', describe(counts)),
    ...(counts.photos ? [] : [node('p', 'There are no photos in your journal yet, so this copy would not contain any.', 'problem')]),
    hint('Keep this file somewhere else too, such as another device, a USB drive or a cloud folder. With the file and your password you can open your journal again if this device is lost.'),
    hint('Includes earlier photos, drafts, notes and saved reviews at the quality available here. Saved chats are not included. Download them under Chat history. Keep the original password separately.'),
    ...(counts.previews ? [node('p', ctx.sync?.read().readable ? 'This download includes smaller versions of photos. For full photos without drafts, choose Download full Drive backup in Drive sync.' : 'Some photos here are smaller versions. To back up the full photos, download them from Drive sync first.', 'problem')] : []),
    ...(counts.inDrive ? [node('p', (counts.inDrive === 1 ? '1 photo is' : counts.inDrive + ' photos are') + ' only in your Google Drive. With internet, the download gets ' + (counts.inDrive === 1 ? 'it' : 'them') + ' first.')] : []),
    encrypted, progress, partly,
    disclosure('Verify a downloaded backup', hint('Choose a file from this journal. Verification checks its contents locally without replacing anything.'), picker),
    verified, added),
  block('Readable copies', node('p', 'Anyone with these files can read them. Choose a private destination.'),
    disclosure('Export readable data', hint('Choose CSV to open the list in a spreadsheet, or JSON for other software. Both include all saved dates, readings, events, review findings and photo references. They omit images, drafts and settings. They cannot restore your journal.'),
      include, row(json, csv), readable),
    photoExport(ctx, 'Export photos')))
  return extension(added, ctx.openBackupImport)
}

function deviceDetails(root, ctx, signal, forgot) {
  const steps = (...items) => {
    const list = node('ol')
    list.append(...items.map(item => node('li', item)))
    return list
  }
  const first = node('li')
  const drive = steps()
  drive.append(first, node('li', 'On the new phone or computer, open Hair Stills and choose Continue with Google Drive.'),
    node('li', 'Pick the same Google account and enter your journal password.'))
  const later = node('li', 'Your latest 5 check-ins come with their photos. Older photos load when you open them. To have them all there, turn on Keep all photos on this device in Settings, under Drive sync & storage.')
  drive.append(later)
  const refresh = () => {
    first.textContent = ctx.sync?.read().enabled ? 'Drive sync is on here. Wait until Drive sync & storage says Synced.'
      : 'On this device, turn on Drive sync under Drive sync & storage. Wait until it says Synced.'
  }
  refresh()
  ctx.sync?.subscribe(refresh, signal)
  root.append(node('p', 'Bring your journal along in one of two ways.'))
  if (ctx.sync) root.append(block('With Google Drive', drive))
  root.append(block('With a backup file', steps('On this device, download an encrypted backup under Backups & export.',
    'Send the file to the new phone or computer.',
    'Open Hair Stills there, choose More ways to open a journal, then Open a backup file, and enter the password you use now.')),
  node('p', 'Both ways need your journal password.'), button('Forgot it?', forgot, 'quiet'),
  block('What does not move', node('p', 'Saved chats stay on this device. You can download them under Chat history.'),
    node('p', 'An unfinished check-in stays here too, unless you use a backup file.')),
  hint('Keep Hair Stills on this device until you have seen your photos and notes on the new one.'))
}

function helpDetails(root, ctx, signal) {
  function render() {
    const { enabled, readable } = ctx.sync?.read() ?? {}
    const parts = []
    if (enabled) {
      parts.push(block('The folder or files in Google Drive were deleted',
        node('p', 'Open Hair Stills on a device that still shows your photos, and keep its data.'),
        node('p', 'If the folder is in Drive Trash, Hair Stills puts it back by itself. Google empties the Trash after 30 days.'),
        node('p', 'This does not happen if you deleted the journal in Hair Stills, under Delete data. It stays deleted.'),
        node('p', 'If it was deleted for good, Hair Stills makes a new folder and saves your journal from this device again. If you signed in to Google again since then, it asks you first.'),
        ...readable ? [node('p', 'Photos that were never on this device cannot come back from here. Open your other devices too, so each one can save what it has.'),
          node('p', 'Photos come back in the size this device keeps, which is usually smaller. Full photos that were deleted for good are gone, unless another device or a backup has them.'),
          node('p', 'If you deleted only some photos, Hair Stills asks before it saves them there again.')] : []))
    }
    parts.push(block('Your phone is lost, or its browser data was cleared',
      ...enabled ? [node('p', 'Open Hair Stills on another device and choose Continue with Google Drive. Pick the same Google account and enter your journal password. Everything up to the last backup comes back. Older photos load when you open them.'),
        node('p', 'Saved chats and an unfinished check-in were only on the lost device.')] :
        [node('p', 'This journal is not in Google Drive. Without a backup file, it is lost together with this device. With a backup file, open Hair Stills on another device and choose More ways to open a journal, then Open a backup file.')],
      node('p', 'Someone who finds the phone needs your journal password, or your phone’s own unlock if you set up Face ID or a passkey.')))
    const forgot = block('You forgot your password',
      node('p', 'Nobody can reset it or recover it, including Google and OpenDoers. Without it, this journal cannot be opened.'),
      node('p', 'If Face ID or a passkey opens this journal, unlock with it and change the password under Journal access.'),
      ...enabled && readable ? [node('p', 'Your photos in Google Drive are ordinary pictures. You can open them there without the password.')] : [],
      node('p', 'Write the password down now and keep it somewhere safe, away from this phone.'))
    forgot.className += ' hs-forgot'
    parts.push(forgot)
    root.replaceChildren(...parts)
  }
  render()
  let last = JSON.stringify([ctx.sync?.read().enabled, ctx.sync?.read().readable])
  ctx.sync?.subscribe(() => {
    const next = JSON.stringify([ctx.sync.read().enabled, ctx.sync.read().readable])
    if (next === last) return
    last = next
    render()
  }, signal)
}

function usageCounts(counts, signal) {
  const scope = hint('Help OpenDoers count visits, referral sources, device and browser types, successful or failed saves and starting photos chosen in Compare. No photos, notes, URLs or account IDs are sent.')
  scope.id = 'counts-scope'
  const retention = hint('Cloudflare sees your IP address. OpenDoers keeps daily totals for 90 days. Basic counts can start on for new journals in parts of the US. Turn them off to stop both counts for all Hair Stills journals in this browser.')
  retention.id = 'counts-retention'
  const details = hint('With basic counts on, you can also count return visits, sessions, first use and installs. This saves activity times and markers here for up to 180 days. Turn this off to clear them.')
  details.id = 'counts-returns'
  const message = status('counts-status')
  function control(title, id, description, save) {
    const input = node('input', '', 'hs-switch', id)
    input.type = 'checkbox'
    input.setAttribute('role', 'switch')
    input.setAttribute('aria-describedby', description + ' counts-retention counts-status')
    const label = node('label', '', 'hs-review-row')
    label.append(node('strong', title), input)
    input.onchange = () => {
      if (signal.aborted) return
      const on = input.checked
      const saved = save(on)
      refresh()
      if (on && !saved) message.textContent = 'Could not turn on sharing. Check browser storage and privacy settings.'
    }
    return { input, label }
  }
  const basic = control('Basic usage counts', 'counts-basic', 'counts-scope', counts.setBasic)
  const returns = control('Return visits', 'counts-enabled', 'counts-returns', counts.setEnabled)
  const decline = button('Keep counts off', () => {
    if (signal.aborted) return
    counts.clear()
    refresh()
  }, '', 'counts-decline')
  function refresh() {
    basic.input.checked = counts.basic()
    returns.input.checked = counts.optedIn()
    const available = !counts.clearFailed() && counts.canEnable()
    decline.hidden = !counts.canDecline()
    const checking = counts.pending() && available && !decline.hidden
    basic.input.disabled = checking || !basic.input.checked && !available
    returns.input.disabled = !returns.input.checked && (!basic.input.checked || !available)
    message.textContent = counts.clearFailed() ? 'Sharing paused here. Check browser storage and turn this off again.' :
      checking ? 'Checking whether basic counts apply here…' :
      returns.input.checked && !basic.input.checked ? 'Return visits paused here. You can still turn them off.' :
      !basic.input.checked && decline.hidden ? 'Off in this browser.' :
      available ? '' : basic.input.checked ? 'Paused here. You can still turn off sharing for this browser.' :
      'Sharing is unavailable on this page or with your browser settings.'
  }
  globalThis.addEventListener?.('storage', refresh, { signal })
  globalThis.addEventListener?.('counts-update', refresh, { signal })
  refresh()
  return block('Usage counts', scope, retention, basic.label, details, returns.label, message, decline)
}

function privacyDetails(root, ctx, signal) {
  const mode = node('p', '', '', 'privacy-drive'), drive = hint('')
  const google = block('Google Drive', mode, drive, hint('Older Drive versions can still hold entries you deleted.'))
  const signIn = hint('If you connect Google Drive, our sign-in service handles the connection, not your journal.')
  function refresh() {
    const { enabled, paused, readable } = ctx.sync?.read() ?? {}
    google.hidden = signIn.hidden = !usesDrive(ctx)
    mode.textContent = !enabled && !paused ? 'Off. No journal copy is syncing.' : storageMode(ctx)
    drive.textContent = readable ?
      'Your photos are ordinary pictures in your Google Drive. Google and anyone with access to those files can see current and earlier photos. Your notes and measurements are encrypted.' :
      'With sync on, Google stores encrypted copies it cannot open. It can see file sizes, identifiers and upload times.'
  }
  refresh()
  ctx.sync?.subscribe(refresh, signal)
  const policy = node('a', 'Privacy policy')
  policy.href = './privacy.html'
  policy.target = '_blank'
  policy.rel = 'noopener noreferrer'
  root.append(node('p', 'These are all the places your photos and notes can be, and who can see them there.'),
    block('This device', node('p', 'Anyone who can unlock this journal, or who picks up the device while it is open.'),
      hint('Photos, earlier versions, notes, drafts and any chats you save are encrypted here with your password. Saved chats stay on this device.')),
    google,
    block('Files you save', node('p', 'Anyone who has the file.'),
      hint('Exported photos, JSON and CSV open without a password. An encrypted backup needs yours.')),
    block('OpenAI', node('p', 'Only what you send from Chat or for an AI review.'),
      hint('Nothing goes there unless you add a key and send. OpenAI may keep requests under its own policies.')),
    block('OpenDoers', node('p', 'We never receive your photos, notes or password.'),
      hint('The hosting service receives normal web requests when you load or update the app.'), signIn))
  if (ctx.counts) root.append(usageCounts(ctx.counts, signal))
  root.append(policy)
}

function deleteDetails(root, ctx, signal, summaries, stepBack, backup) {
  const management = group('stack'), drive = usesDrive(ctx)
  const parts = group('stack'), whole = group('stack')
  parts.append(node('p', 'To remove one check-in, use the menu beside its date in Journal.'), management,
    node('p', 'Saved chats, the activity log and AI usage are kept separately. Delete them in Chat history, Activity log and Usage & cost.', 'hint'))
  root.append(parts, block('The whole journal', whole,
    node('p', 'Deleting cannot recall data already sent to OpenAI.', 'hint')))
  mountDeleteJournal(whole, ctx, signal, { backup, stepBack, only: value => { parts.hidden = value } })
  const result = status()
  result.textContent = receipts.get(ctx.vault)?.get('deletion')?.message ?? ''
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
      const pictures = all ? pictureChoice(ctx, next => { next.sessions = []; next.draft = null }) : null
      const cancel = button('Cancel', () => {
        stepBack()
        confirmation.hidden = true
        options.hidden = false
        trigger.focus()
      })
      const accept = button(all ? 'Delete all entries' : 'Delete saved reviews', async () => {
        if (accept.disabled || signal.aborted) return
        accept.disabled = cancel.disabled = true
        result.textContent = 'Deleting…'
        try {
          await pictures?.save()
          await deleteReviewed({ ...ctx, signal }, snapshot, scope)
          if (all) ctx.counts?.clear()
          const text = receipt(ctx.vault, 'deletion', (all ? 'Entries' : 'Saved reviews') +
            ' deleted here.' + (pictures?.text() ?? '') + (drive ? ' Check sync status for other devices.' : '') +
            (all && ctx.counts?.clearFailed?.() ? ' Sharing paused here. Check browser storage and turn off Basic usage counts again.' : ''))
          if (signal.aborted) return
          result.textContent = text
          summaries()
        } catch (error) {
          if (signal.aborted) return
          result.textContent = ['VIEW_STALE', 'CONFLICT'].includes(error?.code) ?
            'Journal changed. Reopen Settings and review the current entries before trying again.' :
            'Could not delete. Check storage and reopen your journal.'
        }
        stepBack()
        choices()
        result.tabIndex = -1
        result.focus()
      }, 'danger')
      confirmation.replaceChildren(node('strong', all ? 'Delete every entry in this journal?' : 'Delete every saved review?'),
        node('p', all ? 'This removes check-ins, all photo versions, notes, events, readings, reviews and any draft. Usage counts turn off for this browser. Your other settings, custom angles and journal access remain.' :
          'Your photos, check-ins, readings and draft will stay.'),
        ...pictures ? [pictures.root] : [],
        node('p', 'You cannot undo this. ' + (drive ? 'Your other devices delete them too. A small note in your Google Drive makes sure they do not come back. Older Drive versions remain. ' : '') +
          'Backups, exported files and anything sent to OpenAI remain.'),
        row(cancel, accept))
      confirmation.onkeydown = event => {
        if (event.key === 'Escape' && !cancel.disabled) {
          event.stopPropagation()
          event.preventDefault()
          cancel.click()
        }
      }
      stepBack(() => cancel.click())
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

function accessDetails(root, ctx) {
  const actions = row(button('Lock journal', () => ctx.lock()), button('Log out', () => ctx.logOut()))
  if (ctx.switchAccount) actions.append(button('Switch account', () => ctx.switchAccount()))
  const panel = group('stack')
  const summary = node('p')
  root.append(summary, panel, actions)
  return ctx.openAccess(panel, () => {
    const { never, minutes } = lockChoice()
    summary.textContent = never ? 'Your journal does not lock by itself. Use Lock journal before you step away or share this device.' :
      'Your journal locks by itself after ' + minutes + (minutes === 1 ? ' minute' : ' minutes') +
        ' without use. Use Lock journal to close it right away before you step away or share this device.'
  })
}

function appDetails(root, ctx) {
  const snapshot = ctx.getUpdates()
  const offline = node('p', '', '', 'offline')
  const check = button('Check for updates', () => ctx.checkUpdate(), '', 'update-check')
  const now = button('Update now', () => ctx.updateNow(), 'primary', 'settings-update-now')
  now.hidden = !snapshot.ready
  check.disabled = !!(snapshot.checking || snapshot.applying)
  const credit = node('a', 'by OpenDoers', 'hm-byline')
  credit.href = 'https://weopendoers.org/'
  credit.target = '_blank'
  credit.rel = 'noopener noreferrer'
  root.append(row(node('strong', 'Hair Stills ' + APP_VERSION), credit), offline,
    row(check, now, button('What’s new', () => ctx.whatsNew(), 'quiet', 'settings-whats-new')),
    status('update-settings-status'),
    hint('Finish active work and close other Hair Stills tabs before updating. Keep a recent backup.'),
    disclosure('Offline files and versions', row(button('Verify offline files', () => {}, '', 'verify-offline'),
      button('Skip this build', () => {}, '', 'skip-build'),
      button('Use previous build', () => {}, '', 'rollback')),
    node('small', '', 'hint', 'build-choices')),
    block('Install Hair Stills',
      node('p', 'On your phone, open Share or the browser menu and choose Add to Home Screen. On a computer, look for Install in the address bar or browser menu.'),
      hint('Install options depend on your browser. An installed app may have separate storage. Check your journal and offline readiness there before clearing anything.')))
  ctx.refreshUpdates()
}

const intervals = new Map([
  [0, 'Off'], [7, 'Weekly'], [14, 'Every 2 weeks'], [30, 'Every 30 days'], [90, 'Every 90 days'],
])

const repeats = { 7: 'WEEKLY', 14: 'WEEKLY;INTERVAL=2', 30: 'DAILY;INTERVAL=30', 90: 'DAILY;INTERVAL=90' }

// Calendars can sync and show events on a lock screen. Name neither hair nor
// this app. A time without a zone means 9 in the morning wherever the user is.
function reminderFile(date, days, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '')
  return new Blob([[
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OpenDoers//Check-in//EN', 'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID(), 'DTSTAMP:' + stamp, 'DTSTART:' + date.replaceAll('-', '') + 'T090000', 'DURATION:PT15M',
    'RRULE:FREQ=' + repeats[days], 'SUMMARY:Photo check-in', 'BEGIN:VALARM', 'ACTION:DISPLAY',
    'DESCRIPTION:Photo check-in', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')], { type: 'text/calendar' })
}

function reminderDetails(root, ctx, signal, summaries) {
  const field = node('label', 'How often', 'hs-setting-picker')
  const select = node('select', '', '', 'reminder-days')
  for (const [days, label] of intervals) {
    const option = node('option', label)
    option.value = String(days)
    select.append(option)
  }
  const next = node('strong', '', '', 'reminder-next')
  const alert = node('p', '', '', 'reminder-alert')
  const result = status()
  const show = date => new Date(date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'medium' })
  let first = ''
  const add = button('Add to calendar', () => {
    if (signal.aborted || !first) return
    download(reminderFile(first, reminderDays(ctx)), 'ics', signal, 'photo-check-in')
    result.textContent = 'Look in your downloads and open photo-check-in.ics to add the reminder. The first alert is on ' + show(first) + '.'
  }, 'primary', 'reminder-calendar')
  const calendar = block('Get an alert', hint('Hair Stills cannot alert you while it is closed. Your calendar can. This saves a repeating event called “Photo check-in” at 9:00 in the morning. To stop or change it later, edit the event in your calendar.'), alert, add)
  function refresh() {
    const days = reminderDays(ctx)
    select.value = String(days)
    next.hidden = calendar.hidden = !days
    const latest = ctx.get().sessions.map(session => session.date).sort().at(-1)
    const due = nextCheckIn(latest ?? today(), days)
    const overdue = !!due && due <= today()
    first = overdue ? nextCheckIn(today(), days) : due
    alert.textContent = first ? 'First calendar alert: ' + show(first) + (overdue ? ', ' + days + ' days from today' : '') + '. Then every ' + days + ' days.' : ''
    next.textContent = !due ? '' : overdue ? 'Your last check-in was ' + show(latest) + ', so the next one is due now.' : 'Next check-in: ' + show(due)
  }
  select.onchange = () => {
    if (signal.aborted) return
    const saved = setReminderDays(ctx, Number(select.value))
    refresh()
    result.textContent = saved ? 'Saved in this browser.' : 'Could not save this reminder. Check browser storage.'
    summaries()
  }
  refresh()
  field.append(select)
  root.append(node('p', 'Choose how often to take photos. The next date appears each time you open Hair Stills, counted from your latest check-in. You can also add an alert to your calendar.'),
    field, next, result, calendar)
}

const reviewContents = {
  text: 'Your question and the earlier messages you allow.',
  photos: 'Your question, the earlier messages you allow and the photos you choose, with their dates and angles. Dry or wet hair, length and notes only if you turn that on.',
  analysis: 'The photos you choose, their dates and what to look for.',
}

const reviewIds = Object.keys(reviewGroups)
function reviewSummary(ctx) {
  const skipped = reviewIds.filter(id => reviewChoice(ctx, id).skip).length
  return !skipped ? 'Ask first' : skipped === reviewIds.length ? 'Off' : 'Custom'
}

// The choice in a review dialog writes the same record. A change here only
// stores the preference. Every request still starts with a tap on Send.
function reviewDetails(root, ctx, signal, summaries) {
  const message = status('review-status')
  const list = group('hs-setting-list')
  function render() {
    list.replaceChildren(...reviewIds.map(id => {
      const choice = reviewChoice(ctx, id)
      const name = choice.label
      const input = node('input', '', 'hs-switch', 'review-' + id)
      input.type = 'checkbox'
      input.setAttribute('role', 'switch')
      input.checked = !choice.skip
      input.disabled = !choice.available
      const state = hint('')
      const describeState = () => { state.textContent = input.checked ? 'Ask every time' : 'Send without review' }
      describeState()
      input.onchange = () => {
        if (signal.aborted) return
        const ask = input.checked
        let saved = ask ? choice.restore() : true
        if (!ask) try { choice.remember() } catch { saved = false }
        if (!saved) input.checked = !ask
        describeState()
        message.textContent = !saved ? 'Could not change review for ' + name.toLowerCase() + '. Check browser storage and try again.' :
          ask ? name + ': you’ll check each request before it is sent.' :
            name + ': tapping Send now goes straight to OpenAI without a review and may cost money. Nothing has been sent.'
        summaries()
      }
      const field = node('label', '', 'hs-review-row')
      field.append(group('', node('strong', name), hint('Sends: ' + reviewContents[id]), state), input)
      return field
    }))
  }
  render()
  globalThis.addEventListener?.('storage', event => {
    if (event.key && !event.key.startsWith('hair-stills-review-')) return
    render()
    summaries()
  }, { signal })
  root.append(node('p', 'When this is on, you see exactly what will go to OpenAI and what it may cost before you send. Turn it off to send with one tap.'),
    list, message,
    hint('“Don’t ask again” in a review changes the same setting. Sending without review needs a key saved here or kept until lock. With a one-time key you still see the review. You can always preview a request.'))
}

const paths = {
  storage: 'M6 18a5 5 0 0 1-.4-9.7A7 7 0 0 1 19 9a4 4 0 0 1 2 7M9 17l3 3 6-6',
  access: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  privacy: 'M12 2 4 5v7c0 5 4 8 8 10 4-2 8-5 8-10V5ZM9 12l2 2 4-4',
  backups: 'M12 3v12m-5-5 5 5 5-5M3 16v3q0 2 2 2h14q2 0 2-2v-3',
  reminders: 'M4 17h16c-2-2-2-4-2-7a6 6 0 0 0-12 0c0 3 0 5-2 7M10 20q2 3 4 0M12 2v2',
  ai: 'M10 4c1 7 2 8 9 9-7 1-8 2-9 9-1-7-2-8-9-9 7-1 8-2 9-9ZM19 2v6m-3-3h6',
  usage: 'M3 3v18h18M8 16v-5m5 5V6m5 10V9',
  device: 'M7 2h10v20H7ZM11 18h2',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.5 9.2a2.6 2.6 0 1 1 3.6 2.4c-.8.4-1.1.9-1.1 1.7M12 16.8v.1',
  delete: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6',
  activity: 'M4 6h.1M4 12h.1M4 18h.1M9 6h11M9 12h11M9 18h11',
  chats: 'M4 4h16v12H10l-5 4v-4H4ZM8 8h8M8 12h5',
  review: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l3 3 5-6',
  updates: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.4',
  next: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  close: 'M6 6l12 12M6 18 18 6',
}

function symbol(name) {
  const icon = node('span', '', 'hs-setting-symbol')
  icon.setAttribute('aria-hidden', 'true')
  icon.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24"><path d="' + paths[name] + '"/></svg>'
  return icon
}

const sections = [
  ['Data & backup', 'storage', 'Drive sync & storage'],
  ['Data & backup', 'backups', 'Backups & export'],
  ['Data & backup', 'device', 'Set up a new phone'],
  ['Data & backup', 'help', 'If something goes wrong'],
  ['Data & backup', 'delete', 'Delete data'],
  ['Access & privacy', 'access', 'Journal access'],
  ['Access & privacy', 'privacy', 'Who can see your data'],
  ['Access & privacy', 'activity', 'Activity log'],
  ['AI', 'ai', 'AI key & model'],
  ['AI', 'review', 'Review before sending'],
  ['AI', 'usage', 'Usage & cost'],
  ['AI', 'chats', 'Chat history'],
  ['App', 'reminders', 'Check-in reminders'],
  ['App', 'updates', 'About & updates'],
]

// The sample lives in memory. List only what a visitor can change or use there.
const sampleSections = [
  ['Data & backup', 'backups', 'Export photos'],
  ['App', 'updates', 'About & updates'],
]

export function mountSettings(root, ctx) {
  const phone = matchMedia('(max-width: 780px)')
  const lifetime = new AbortController()
  const { signal } = lifetime
  const index = node('nav', '', 'hs-setting-index')
  index.setAttribute('aria-label', 'Settings categories')
  const rows = new Map()
  const heading = node('h1', 'Settings')
  const title = node('h2', '', '', 'hs-setting-title')
  title.tabIndex = -1
  const content = group('stack')
  const panel = node('section', '', 'hs-setting-panel', 'hs-setting-detail')
  panel.setAttribute('aria-labelledby', title.id)
  panel.tabIndex = -1
  const back = button('', () => show(''), 'quiet', 'settings-back')
  back.setAttribute('aria-label', 'Back to Settings')
  back.append(symbol('back'))
  const close = button('', () => ctx.closeSettings(), 'quiet', 'settings-close')
  close.setAttribute('aria-label', 'Close settings')
  close.append(symbol('close'))
  panel.append(content)
  let selected = '', controller, cleanup, groupName, list, scroll = 0
  const sample = ctx.demo || !ctx.vault
  const available = sample ? sampleSections : sections
  let usage = ''

  if (sample) index.append(group('hs-setting-sample', node('p', 'You’re in the example, so only a few settings apply. Your own journal has more, including backups, reminders and a password.'),
    button('Exit sample', () => ctx.lock(), '', 'settings-lock')))
  for (const [category, id, name] of available) {
    if (groupName !== category) {
      groupName = category
      list = group('hs-setting-list')
      index.append(group('hs-setting-group', node('h2', category), list))
    }
    const action = button('', () => id === selected ? title.focus() : show(id), 'hs-setting-link')
    action.setAttribute('aria-controls', panel.id)
    const summary = node('small')
    action.append(symbol(id), node('span', name), summary, symbol('next'))
    rows.set(id, { action, name, summary })
    list.append(action)
  }
  root.className = 'hs-settings'
  root.append(group('hs-setting-head', heading, back, title, close), index, panel)

  function summaries() {
    const updates = ctx.getUpdates()
    const verification = sample ? null : receipts.get(ctx.vault)?.get('verification')
    const ai = sample ? null : aiSummary(ctx)
    if (ai) rows.get('ai').action.title = ai.model + ' · ' + ai.status
    const labels = {
      storage: sample ? '' : storageMode(ctx, true),
      // A failed check describes one chosen file, not the backups as a whole.
      backups: verification?.ok ? 'Verified' : '',
      reminders: sample ? '' : intervals.get(reminderDays(ctx)),
      ai: sample ? '' : ai.status,
      usage,
      review: sample ? '' : reviewSummary(ctx),
      updates: updates.ready ? 'Update available' : APP_VERSION,
    }
    for (const [id, { summary }] of rows) summary.textContent = labels[id] ?? ''
  }

  if (!sample) {
    sessionFor(ctx).events.addEventListener('change', summaries, { signal })
    const log = ctx.privateData?.usage
    const refreshUsage = () => log.read().then(usageLabel, () => '').then(label => {
      if (signal.aborted) return
      usage = label
      summaries()
    })
    log?.watch(refreshUsage, signal)
    if (log) void refreshUsage()
  }
  function disposePanel() {
    controller?.abort()
    cleanup?.()
    cleanup = undefined
    content.replaceChildren()
  }

  function focusPanel() {
    // Skip the desktop index in the tab order after choosing a row.
    const target = phone.matches ? title : panel
    target.focus({ preventScroll: true })
  }

  function layout() {
    const detail = phone.matches && !!selected
    index.hidden = heading.hidden = detail
    back.hidden = !detail
    panel.hidden = title.hidden = !selected
    stepBack()
  }

  // What Back does first here: an open question, then the section on a phone.
  function stepBack(question) {
    ctx.onBack?.(question ?? (phone.matches && selected ? () => show('') : null))
  }

  ctx.snapshot = () => ({ section: selected, returnSync: ctx.options?.returnSync })

  function show(id, focus = true) {
    if (signal.aborted) return
    const previous = selected
    if (!index.hidden) scroll = index.scrollTop
    disposePanel()
    selected = id
    layout()
    for (const [key, { action }] of rows) {
      if (id === key) action.setAttribute('aria-current', 'page')
      else action.removeAttribute('aria-current')
    }
    summaries()
    if (!id) {
      index.scrollTop = scroll
      if (focus) rows.get(previous)?.action.focus({ preventScroll: true })
      return
    }
    title.textContent = rows.get(id).name
    panel.scrollTop = 0
    controller = new AbortController()
    const detail = controller.signal
    if (id === 'updates') {
      appDetails(content, ctx)
    } else if (sample) {
      content.append(photoExport(ctx, 'Export sample photos'))
    } else if (id === 'storage') {
      storageDetails(content, ctx, detail)
    } else if (id === 'backups') {
      cleanup = backupDetails(content, ctx, detail, summaries)
    } else if (id === 'device') {
      deviceDetails(content, ctx, detail, () => {
        show('help')
        content.querySelector('.hs-forgot')?.scrollIntoView({ block: 'nearest' })
      })
    } else if (id === 'help') {
      helpDetails(content, ctx, detail)
    } else if (id === 'delete') {
      deleteDetails(content, ctx, detail, summaries, stepBack, () => show('backups'))
    } else if (id === 'privacy') {
      privacyDetails(content, ctx, detail)
    } else if (id === 'activity' || id === 'chats') {
      cleanup = mountPrivateData(content, ctx, id)
    } else if (id === 'access') {
      cleanup = accessDetails(content, ctx)
    } else if (id === 'reminders') {
      reminderDetails(content, ctx, detail, summaries)
    } else if (id === 'ai') {
      cleanup = ctx.openAISettings(content)
    } else if (id === 'review') {
      reviewDetails(content, ctx, detail, summaries)
    } else if (id === 'usage') {
      cleanup = mountAIUsage(content, ctx)
    }
    if (focus) focusPanel()
  }

  index.addEventListener('keydown', event => {
    const actions = [...rows.values()].map(entry => entry.action)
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
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    if (phone.matches && selected) show('')
    else ctx.closeSettings()
  }, { signal })
  phone.addEventListener('change', () => {
    if (!phone.matches && !selected) return show(available[0][1], false)
    if (!index.hidden) scroll = index.scrollTop
    const focusDetail = selected && (phone.matches ? index.contains(document.activeElement) : document.activeElement === back)
    layout()
    if (focusDetail) focusPanel()
    if (!index.hidden) index.scrollTop = scroll
  }, { signal })
  if (!sample) ctx.sync?.subscribe(summaries, signal)
  const section = ctx.options?.section === 'about' ? 'updates' : ctx.options?.section
  show(rows.has(section) ? section : phone.matches ? '' : available[0][1], false)
  // Extensions capture entry actions during mount. Revisiting a section or
  // refreshing the view with these options must not repeat the action.
  delete ctx.options?.recoverPassword
  delete ctx.options?.addBackup
  queueMicrotask(() => {
    if (signal.aborted || (document.activeElement && root.contains(document.activeElement))) return
    if (rows.has(section) && selected === section) focusPanel()
    else close.focus({ preventScroll: true })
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
