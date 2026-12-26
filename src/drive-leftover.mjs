// A journal that was deleted here while Google Drive could not be reached. This
// holds no email, no note and no key, only which files belong to the journal.
const key = 'hair-stills-drive-leftover'
const valid = item => /^[a-f0-9]{32}$/.test(item?.journalId) && typeof item.accountId === 'string' &&
  Number.isFinite(item.at) && Array.isArray(item.photos) && item.photos.every(photo => typeof photo === 'string')

export function leftovers() {
  try {
    const found = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(found) ? found.filter(valid) : []
  } catch { return [] }
}
// False if this browser cannot remember it. Then nothing may be deleted yet.
export function keepLeftover(item) {
  try {
    localStorage.setItem(key, JSON.stringify([...leftovers().filter(({ journalId }) => journalId !== item.journalId), item]))
    return leftovers().some(({ journalId }) => journalId === item.journalId)
  } catch { return false }
}
export function dropLeftover(id) {
  const rest = leftovers().filter(({ journalId }) => journalId !== id)
  if (rest.length) localStorage.setItem(key, JSON.stringify(rest))
  else localStorage.removeItem(key)
}
