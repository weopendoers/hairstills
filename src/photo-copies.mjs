// What this journal still holds of a photo whose JPEG disappeared from Drive.
// The photo ID says it, so the answer travels with every version and backup
// without a new field that earlier app versions would refuse. App photo IDs
// are random (version 4). The derived kinds use the unassigned versions.
const SMALLER = '8'
const MISSING = '9'
// Only on this device: the full photo is in Drive and was not fetched yet.
// Drive versions always name the photo itself, never this stand-in.
const ABSENT = 'a'
// The same for a smaller version. One check-in can hold both forms of a photo.
const ABSENT_SMALLER = 'b'
const VERSION = 14
const variant = (id, version) => id.slice(0, VERSION) + version + id.slice(VERSION + 1)

export const smallerId = id => variant(id, SMALLER)
// The last digit keeps a lost smaller version apart from its full photo.
export const missingId = id => {
  const smaller = [SMALLER, ABSENT_SMALLER].includes(id[VERSION])
  return variant(smaller ? id.slice(0, -1) + (parseInt(id.at(-1), 16) ^ 8).toString(16) : id, MISSING)
}
export const fullId = id => variant(id, '4')
// The names of one photo's JPEGs in Drive: the full one and a smaller version.
export const driveIds = photo => {
  const id = photoIdentity(photo)
  // A missing photo no longer says which of the two it was.
  const names = id[VERSION] === MISSING ? [id, id.slice(0, -1) + (parseInt(id.at(-1), 16) ^ 8).toString(16)] : [id]
  return names.map(fullId)
}
export const absentId = id => variant(id, isSmallerId(id) ? ABSENT_SMALLER : ABSENT)
export const photoIdentity = photo => photo.remote?.sourceId ?? photo.id
export const isSmallerId = id => id[VERSION] === SMALLER
export const isMissing = photo => Boolean(photo) && photo.id[VERSION] === MISSING
export const isAbsent = photo => Boolean(photo) && [ABSENT, ABSENT_SMALLER].includes(photo.id[VERSION])
// What the journal keeps for a photo until its picture is fetched.
export const absentPhoto = ({ fileId, sha256, photoId }) => ({ id: absentId(photoId), blob: absentPicture(),
  remote: { fileId, sha256, sourceId: photoId, preview: true } })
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
export const hasFullInDrive = photo => Boolean(photo?.remote?.preview) && !isMissing(photo) && !isAbsent(photo) && !onlySmaller(photo) && !isDeleted(photo)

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
  return onlySmaller(photo) ? 'Only a smaller photo left' : ''
}

const LABELS = / · (?:Local preview|Smaller copy only|Smaller copy|Smaller version only|Only a smaller photo left|Deleted in Drive|Photo missing)$/
export const withoutCopyLabel = text => text.replace(LABELS, '')

const picture = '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'
const waiting = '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'
const jpeg = text => new Blob([Uint8Array.from(atob(text), char => char.charCodeAt(0))], { type: 'image/jpeg' })
let missing, absent
export const missingPicture = () => missing ??= jpeg(picture)
export const absentPicture = () => absent ??= jpeg(waiting)
