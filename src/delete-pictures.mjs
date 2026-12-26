import { cloneJournal } from './shared.mjs'
import { photoKeys } from './drive-erase.mjs'
import { element } from './ui.mjs'

const family = key => key.split(' ')[0]
const photosText = (count, one = 'photo') => count + ' ' + one + (count === 1 ? '' : 's')

// The question that belongs to every deletion of photos: should their pictures
// in Google Drive go too? remove makes the change on a copy of the journal, so
// this counts exactly the photos that no check-in uses afterwards.
export function pictureChoice(ctx, remove) {
  const { saved, erased, enabled, readable } = ctx.sync?.read() ?? {}
  // Encrypted photos are inside the saved versions, not files of their own.
  if (!saved || erased || !readable) return null
  const before = ctx.get(), after = cloneJournal(before)
  remove(after)
  const kept = new Set([...photoKeys(after)].map(family))
  const ids = [...new Set([...photoKeys(before)].map(family))].filter(id => !kept.has(id))
  if (!ids.length) return null
  const root = element('div', '', 'stack')
  const label = element('label', '', 'hs-delete-pictures')
  const input = element('input')
  input.type = 'checkbox'
  input.checked = true
  label.append(input, element('span', 'Also delete ' + photosText(ids.length) + ' from Google Drive'))
  root.append(label, element('p', (enabled ? '' : 'This happens when Drive sync is on again. ') +
    (ids.length === 1 ? 'It goes' : 'They go') + ' to Google Drive Trash. Google keeps ' + (ids.length === 1 ? 'it' : 'them') + ' there for up to 30 days.', 'hint'))
  return {
    root,
    // Before the deletion itself, so sync already knows the answer.
    save: () => ctx.sync.keepPictures(ids, !input.checked),
    text: () => !input.checked ? ' The pictures stay in Google Drive.' : ' ' +
      (ids.length === 1 ? 'Its picture goes' : 'The pictures go') + ' to Google Drive Trash with the next sync.',
  }
}
