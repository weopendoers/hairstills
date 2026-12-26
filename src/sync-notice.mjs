import { angleNames } from './shared.mjs'
import { isMissing, photoIdentity } from './photo-copies.mjs'
import { pictures } from './linked-photos.mjs'
import { dateText } from './trends.mjs'

const checkIns = count => count === 1 ? '1 check-in' : count + ' check-ins'

function missingPhotos(journal) {
  const names = angleNames(journal)
  const lost = [...pictures(journal)].filter(({ photo }) => isMissing(photo)).map(({ view, date }) => dateText(date) + ', ' + names[view])
  if (!lost.length) return ''
  return (lost.length === 1 ? '1 photo is' : lost.length + ' photos are') + ' missing in Google Drive: ' + lost.slice(0, 3).join('; ') +
    (lost.length > 3 ? '; …' : '') + '. Everything else is here. If Drive Trash still has ' + (lost.length === 1 ? 'it' : 'them') +
    ', restore ' + (lost.length === 1 ? 'it' : 'them') + ' there.'
}

function smallerPhotos(journal, ids) {
  const wanted = new Set(ids), names = angleNames(journal)
  const lost = [...pictures(journal)].filter(({ photo }) => wanted.has(photoIdentity(photo)))
    .map(({ view, date }) => dateText(date) + ', ' + names[view])
  if (!lost.length) return ''
  return (lost.length === 1 ? 'The full photo of ' + lost[0] + ' is' : lost.length + ' full photos (' + lost.slice(0, 3).join('; ') +
    (lost.length > 3 ? '; …' : '') + ') are') + ' no longer in Google Drive. ' +
    (lost.length === 1 ? 'The smaller copy is safe and saved there now.' : 'The smaller copies are safe and saved there now.')
}

function noticeText({ kind, photos }, journal) {
  const count = journal.sessions.length
  if (kind === 'folder') return 'Hair Stills could no longer find its folder in your Google Drive. It made a new one' +
    (count ? ' and saved your ' + checkIns(count) + ' there again.' : '.') + ' You do not need to do anything.'
  if (kind === 'deleted') return 'You deleted all check-ins on another device. They were removed here too.'
  if (kind === 'empty') return count ? '' : 'This copy has no check-ins. Did you expect some? Open Hair Stills on your other device, or check that you chose the right Google account.'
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
  box.append(text, action)
  root.append(box)
  function show(message, label, run, disabled = false) {
    box.hidden = !message
    if (text.textContent !== message) text.textContent = message
    if (action.textContent !== label) action.textContent = label
    action.disabled = disabled
    action.onclick = run
  }
  sync.subscribe(() => {
    if (signal.aborted) return
    const { result, notices = [], putting, question, unsaved, stuck, stale } = sync.read()
    // Another tab went on with this journal and says how sync is going.
    if (stale) return show('')
    if (result.kind === 'trashed') {
      return show(putting ? 'Putting the folder back…' : result.text, 'Put it back', () => sync.putBack(), putting)
    }
    if (question && review) {
      const { length } = question.checkIns
      return show((length === 1 ? 'A check-in was' : length + ' check-ins were') +
        ' changed on two devices. Nothing is lost. Choose what to keep.', 'Choose', review)
    }
    if (review && unsaved && (stuck || (result.kind === 'reconnect' && !reconnecting()))) {
      return show('Your newest changes are not backed up yet. They are safe on this device.', 'See why', review)
    }
    const told = notices.map(item => noticeText(item, get())).filter(Boolean)
    show(told.join(' '), 'OK', () => sync.dismissNotices())
  }, signal)
}
