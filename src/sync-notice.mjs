import { angleNames } from './shared.mjs'
import { hasFullInDrive, isAbsent, isMissing, photoIdentity } from './photo-copies.mjs'
import { waitText } from './photo-loader.mjs'
import { pictures } from './linked-photos.mjs'
import { dateText } from './trends.mjs'

const sizeText = bytes => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB'
const checkIns = count => count === 1 ? '1 check-in' : count + ' check-ins'

function missingPhotos(journal) {
  const names = angleNames(journal)
  const lost = [...pictures(journal)].filter(({ photo }) => isMissing(photo)).map(({ view, date }) => dateText(date) + ', ' + names[view])
  if (!lost.length) return ''
  return (lost.length === 1 ? '1 photo is' : lost.length + ' photos are') + ' missing in Google Drive: ' + lost.slice(0, 3).join('; ') +
    (lost.length > 3 ? '; …' : '') + '. Everything else is here. If Drive Trash still has ' + (lost.length === 1 ? 'it' : 'them') +
    ', restore ' + (lost.length === 1 ? 'it' : 'them') + ' there.'
}

// Names up to three photos by date and angle.
function named(journal, ids) {
  const wanted = new Set(ids), names = angleNames(journal)
  const found = [...pictures(journal)].filter(({ photo }) => wanted.has(photoIdentity(photo)))
  return { found, text: found.slice(0, 3).map(({ view, date }) => dateText(date) + ', ' + names[view]).join('; ') + (found.length > 3 ? '; …' : '') }
}

function smallerPhotos(journal, ids) {
  const { found: { length }, text } = named(journal, ids)
  if (!length) return ''
  return length === 1 ? 'The full photo of ' + text + ' is no longer in Google Drive. A smaller version is safe and saved there now. If the full one is in Drive Trash, you can restore it there.' :
    length + ' full photos (' + text + ') are no longer in Google Drive. Smaller versions are safe and saved there now. If the full ones are in Drive Trash, you can restore them there.'
}

function deletedPhotos(journal, ids) {
  const { found, text } = named(journal, ids), { length } = found
  if (!length) return ''
  return (length === 1 ? 'The photo of ' + text + ' was' : length + ' photos (' + text + ') were') + ' deleted in Google Drive. ' +
    (length === 1 ? 'You still have it' : 'You still have them') + ' on this device, and ' + (length === 1 ? 'it stays' : 'they stay') + ' here either way. Save ' + (length === 1 ? 'it' : 'them') +
    ' to Google Drive again? The full ' + (length === 1 ? 'photo comes' : 'photos come') + ' back if still in Drive Trash.' +
    (found.some(({ photo }) => photo.remote?.preview) ? ' Otherwise this device saves its smaller version.' : '')
}

// The same words before a first upload, for the one-time question and on the
// Drive sync page.
const visible = 'Google and anyone who has access to your Drive can see them, also without Hair Stills. Folder and file names show the date and angle. Your notes and measurements stay encrypted. To save space, your devices keep smaller encrypted versions of the photos. You can change that in Settings.'
export const ordinaryPhotos = 'Your photos are saved in your Google Drive as ordinary pictures. ' + visible

function noticeText({ kind, photos }, journal) {
  const count = journal.sessions.length
  if (kind === 'folder') return 'Hair Stills could no longer find its folder in your Google Drive. It made a new one' +
    (count ? ' and saved your ' + checkIns(count) + ' there again.' : '.') + ' You do not need to do anything.'
  if (kind === 'deleted') return 'You deleted all check-ins on another device. They were removed here too.'
  if (kind === 'empty') return count ? '' : 'This copy has no check-ins. Did you expect some? Open Hair Stills on your other device and leave this page open. They appear here by themselves. Or check that you chose the right Google account.'
  if (kind === 'ordinary') return 'You chose ordinary pictures on another device. ' + ordinaryPhotos
  if (kind === 'missing') return missingPhotos(journal)
  if (kind === 'smaller') return smallerPhotos(journal, photos ?? [])
  return ''
}

// One quiet line on every page for what a person should know or decide about
// the copy in Drive. Everything else stays on the Drive sync page.
export function mountSyncNotice(root, { sync, get, signal, review, reconnecting = () => false }) {
  if (!sync?.read) return
  const box = document.createElement('aside')
  box.id = 'sync-notice'
  box.className = 'hm-journal-change hm-heading'
  box.hidden = true
  const text = document.createElement('p')
  text.setAttribute('role', 'status')
  const action = document.createElement('button')
  const other = document.createElement('button')
  const actions = document.createElement('div')
  actions.className = 'row'
  actions.append(action, other)
  box.append(text, actions)
  root.append(box)
  function show(message, label, run, disabled = false, second) {
    box.hidden = !message
    if (text.textContent !== message) text.textContent = message
    if (action.textContent !== label) action.textContent = label
    action.disabled = disabled
    action.onclick = run
    other.hidden = !second
    other.disabled = disabled
    if (second && other.textContent !== second.label) other.textContent = second.label
    other.onclick = second?.run
  }
  sync.subscribe(() => {
    if (signal.aborted) return
    const { result, notices = [], putting, question, unsaved, stuck, stale, gone = [], asksPhotos, readable, inventory, keepsOld, moving } = sync.read()
    // Another tab went on with this journal and says how sync is going.
    if (stale) return show('')
    if (result.kind === 'trashed') {
      const journal = get(), all = [...pictures(journal)]
      const full = all.filter(({ photo }) => hasFullInDrive(photo)).length, absent = all.filter(({ photo }) => isAbsent(photo)).length
      const choice = journal.sessions.length ? 'You can also leave it there and make a new copy from this device.' +
        (full ? ' That copy would have only smaller versions of ' + full + (full === 1 ? ' photo.' : ' photos. To keep the full ones, put the folder back.') : '') +
        (absent ? ' ' + (absent === 1 ? '1 photo is' : absent + ' photos are') + ' only in that folder and would be missing from the new copy. To keep ' + (absent === 1 ? 'it' : 'them') + ', put the folder back.' : '') :
        'You can also leave it there and start with a new folder.'
      return show(putting ? 'Putting the folder back…' : result.text + ' ' + choice, 'Put it back', () => sync.putBack(), putting,
        { label: journal.sessions.length ? 'Make a new copy from this device' : 'Use a new folder', run: () => sync.newCopy() })
    }
    if (question && review) {
      const { length } = question.checkIns
      return show((length === 1 ? 'A check-in was' : length + ' check-ins were') +
        ' changed on two devices. Nothing is lost. Choose what to keep.', 'Choose', review)
    }
    if (review && unsaved && (stuck || (result.kind === 'reconnect' && !reconnecting()))) {
      return show('Your newest changes are not backed up yet. They are safe on this device.', 'See why', review)
    }
    const deleted = deletedPhotos(get(), gone)
    if (deleted) {
      return show(putting ? 'Saving to Google Drive…' : deleted, 'Save again', () => sync.restoreDeleted(), putting,
        { label: 'Leave deleted', run: () => sync.leaveDeleted() })
    }
    const told = notices.map(item => noticeText(item, get())).filter(Boolean)
    // News first, then what the person may decide.
    if (asksPhotos && !told.length && result.kind === 'synced') {
      return show('Your photos are encrypted in Google Drive now. Would you rather have them there as ordinary pictures, each saved once? ' + visible.replace('Google and', 'Then Google and') + ' Update Hair Stills on your other devices too.',
        'Use ordinary pictures', () => sync.useOrdinaryPhotos(), false, { label: 'Keep encrypted', run: () => sync.keepEncryptedPhotos() })
    }
    const { count = 0, bytes = 0 } = inventory?.old ?? {}
    const absent = [...pictures(get())].filter(({ photo }) => isAbsent(photo)).length
    if (moving || (!told.length && readable && !keepsOld && count && result.kind === 'synced')) {
      return show(moving || 'Your photos are now ordinary pictures in Google Drive. ' + (count === 1 ? '1 older encrypted copy' : count + ' older encrypted copies') + ' of your journal still ' +
        (count === 1 ? 'uses ' : 'use ') + sizeText(bytes) + ' there. Everything in your journal is safe without ' + (count === 1 ? 'it. It' : 'them. They') + ' can still hold check-ins you deleted.' +
        (absent ? ' ' + (absent === 1 ? '1 photo is' : absent + ' photos are') + ' only in Google Drive, not on this device. Hair Stills checks there first that no photo is missing.' : ''),
      'Move to Drive Trash', () => { void sync.moveOld().catch(() => {}) }, Boolean(moving), { label: 'Keep', run: () => sync.keepOldCopies() })
    }
    show(told.join(' '), 'OK', () => sync.dismissNotices())
  }, signal)
}

// One line for photos on this page that are not on this device yet. Wait a
// moment before saying that they load, because most of them arrive first.
export function mountPhotoNotice(root, { photos, sync, signal, connect, reconnecting = () => false, delay = 1200 }) {
  if (!photos) return
  const box = document.createElement('aside')
  box.id = 'photo-notice'
  box.className = 'hm-journal-change hm-heading'
  box.hidden = true
  const text = document.createElement('p')
  text.setAttribute('role', 'status')
  const action = document.createElement('button')
  box.append(text, action)
  root.append(box)
  let timer
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  function render(slow) {
    if (signal.aborted) return
    const found = sync.read().stale ? null : photos.status()
    const reason = found?.reason === 'connect' && (reconnecting() || sync.read().result.kind === 'loading') ? 'loading' : found?.reason
    if (reason !== 'loading') {
      clearTimeout(timer)
      timer = undefined
    } else if (slow !== true && box.hidden) {
      timer ??= setTimeout(render, delay, true)
      return
    }
    box.hidden = !found
    if (!found) return
    const message = waitText(reason, found.count)
    if (text.textContent !== message) text.textContent = message
    action.hidden = !(reason === 'failed' || reason === 'gone' || (reason === 'connect' && connect))
    action.textContent = reason === 'connect' ? 'Connect Google Drive' : 'Try again'
    action.onclick = reason === 'connect' ? connect : () => photos.tryAgain()
  }
  photos.subscribe(render, signal)
  sync.subscribe(render, signal)
}
