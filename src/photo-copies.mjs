// What this journal still holds of a photo whose JPEG disappeared from Drive.
// The photo ID says it, so the answer travels with every version and backup
// without a new field that earlier app versions would refuse. App photo IDs
// are random (version 4). The two derived kinds use the unassigned versions.
const SMALLER = '8'
const MISSING = '9'
const VERSION = 14
const variant = (id, version) => id.slice(0, VERSION) + version + id.slice(VERSION + 1)

export const smallerId = id => variant(id, SMALLER)
export const missingId = id => variant(id, MISSING)
export const fullId = id => variant(id, '4')
export const photoIdentity = photo => photo.remote?.sourceId ?? photo.id
export const isSmallerId = id => id[VERSION] === SMALLER
export const isMissing = photo => Boolean(photo) && photo.id[VERSION] === MISSING
// A marker picture is not evidence. Reviews treat that angle as absent.
export const usablePhoto = photo => isMissing(photo) ? undefined : photo
export const onlySmaller = photo => Boolean(photo) && !isMissing(photo) && isSmallerId(photoIdentity(photo))
// Photos whose files someone deleted in Drive. The sync of the open journal
// fills this list, so no label promises a photo that is gone.
const deleted = new Set()
export function setDeletedInDrive(ids) {
  deleted.clear()
  for (const id of ids) deleted.add(id)
}
export const deletedInDrive = id => deleted.has(id)
const isDeleted = photo => Boolean(photo) && deleted.has(photoIdentity(photo))
// The full photo is in Drive and this device shows a smaller one.
export const hasFullInDrive = photo => Boolean(photo?.remote?.preview) && !isMissing(photo) && !onlySmaller(photo) && !isDeleted(photo)

export function copyNote(photo) {
  if (isMissing(photo)) return 'This photo is missing in Google Drive. If it is in Drive Trash, put it back there and it returns here.'
  if (isDeleted(photo)) return 'You deleted this photo in Google Drive. ' + (photo.remote?.preview ? 'This device has a smaller version.' : 'It is still on this device.')
  if (onlySmaller(photo)) return 'Only a smaller version of this photo is left.'
  return hasFullInDrive(photo) ? 'Shown smaller here to save space. The full photo is in your Google Drive.' : ''
}

export function copyLabel(photo) {
  if (isMissing(photo)) return 'Photo missing'
  if (isDeleted(photo)) return 'Deleted in Drive'
  // A photo with its full version in Drive is the normal case and needs no label.
  return onlySmaller(photo) ? 'Smaller version only' : ''
}

const LABELS = / · (?:Local preview|Smaller copy only|Smaller copy|Smaller version only|Deleted in Drive|Photo missing)$/
export const withoutCopyLabel = text => text.replace(LABELS, '')

const picture = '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'
let missing
export function missingPicture() {
  return missing ??= new Blob([Uint8Array.from(atob(picture), char => char.charCodeAt(0))], { type: 'image/jpeg' })
}
