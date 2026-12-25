import { JOURNAL_LIMIT } from './cloud.mjs'

// HAIRST1 includes a 64-byte header and a nonce and tag on each encrypted
// payload. A placeholder has the same encoded length as the vault's UUID.
const HEADER = 64
const OVERHEAD = 12 + 16
const KEY = '0'.repeat(36)
const encoder = new TextEncoder()
const encodedSize = value => encoder.encode(JSON.stringify(value)).length

// Measure one record at a time. Never read image bytes, build a backup or
// reserve upload space just to show Settings.
export function estimateStorage({ sessions, prefs, reports, draft }) {
  const seen = new Set()
  let photoBytes = 0
  function reference({ id, blob, remote }) {
    const size = blob.size
    if (!Number.isSafeInteger(size) || size < 1) throw new Error('Invalid photo size.')
    if (!seen.has(id)) {
      photoBytes += size + OVERHEAD
      seen.add(id)
    }
    return { id, key: KEY, size, remote }
  }
  function sessionSize(session) {
    const photos = Object.fromEntries(Object.entries(session.photos).map(([view, photo]) => [view, reference(photo)]))
    const history = session.history?.map(entry => ({ ...entry, photo: reference(entry.photo) }))
    return encodedSize({ ...session, photos, history })
  }

  // The empty arrays already include their brackets. Add one comma between
  // adjacent records. Only the manual backup replaces the draft's JSON null.
  let metadata = encodedSize({ sessions: [], prefs, draft: null, reports: [] })
  for (const report of reports) metadata += encodedSize(report)
  metadata += Math.max(0, reports.length - 1)
  let checkIns = Math.max(0, sessions.length - 1)
  for (const session of sessions) checkIns += sessionSize(session)
  const averageCheckInBytes = sessions.length ? Math.ceil((checkIns + photoBytes + 1) / sessions.length) : 0
  metadata += checkIns
  const snapshotBytes = HEADER + OVERHEAD + metadata + photoBytes
  if (draft) metadata += sessionSize(draft) - 4
  const backupBytes = HEADER + OVERHEAD + metadata + photoBytes
  const remainingBytes = JOURNAL_LIMIT - snapshotBytes
  const nextMayExceed = remainingBytes > 0 && averageCheckInBytes > remainingBytes
  const level = remainingBytes < 0 ? 'over' : remainingBytes === 0 ? 'at' :
    snapshotBytes >= JOURNAL_LIMIT * .8 || nextMayExceed ? 'near' : 'normal'
  return { snapshotBytes, backupBytes, limitBytes: JOURNAL_LIMIT, remainingBytes, averageCheckInBytes, nextMayExceed, level }
}
