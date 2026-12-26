import { sha256 } from './cloud.mjs'
import { usablePhoto } from './photo-copies.mjs'

// Two check-ins can hold one picture under two photo IDs, for example after
// importing a file twice. Only the bytes tell. A picture cropped in another way
// counts as a different one.
const digests = new WeakMap()
function digest(blob) {
  if (!digests.has(blob)) digests.set(blob, sha256(blob).catch(() => {
    digests.delete(blob)
    return null
  }))
  return digests.get(blob)
}

// Takes [{ photo, view, name, title }] and returns the sets that show one picture.
export async function samePhotos(items) {
  const views = Map.groupBy(items.filter(({ photo }) => usablePhoto(photo)), item => item.view)
  const groups = []
  for (const row of views.values()) {
    // Reading a full photo takes time. A size nobody shares already answers it,
    // unless this device holds only a smaller version of some photo.
    const reduced = row.some(({ photo }) => photo.remote?.preview)
    const sizes = Map.groupBy(row, ({ photo }) => photo.blob.size)
    const marks = await Promise.all(row.map(({ photo }) => photo.remote?.sha256 ??
      (reduced || sizes.get(photo.blob.size).length > 1 ? digest(photo.blob) : null)))
    const same = Map.groupBy(row, item => marks[row.indexOf(item)])
    for (const [mark, group] of same) if (mark && group.length > 1) groups.push(group)
  }
  return groups
}

export const listText = words => words.length < 3 ? words.join(' and ')
  : words.slice(0, -1).join(', ') + ' and ' + words.at(-1)

export function samePhotoTexts(groups) {
  const dates = Map.groupBy(groups, group => listText(group.map(item => item.title)))
  return [...dates].map(([titles, rows]) =>
    titles + ' show the same photo · ' + listText(rows.map(([item]) => item.name)) + '.')
}
