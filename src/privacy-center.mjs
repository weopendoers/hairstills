import { isAbsent } from './photo-copies.mjs'
import { sameJournal } from './linked-photos.mjs'

// A draft can refer to photos already saved in its check-in.
export function inventory(journal) {
  const ids = new Set()
  let bytes = 0, previews = 0, earlier = 0, inDrive = 0
  function count(photo) {
    if (ids.has(photo.id)) return
    ids.add(photo.id)
    if (isAbsent(photo)) return void inDrive++
    bytes += photo.blob.size
    if (photo.remote?.preview) previews++
  }
  for (const session of [...journal.sessions, journal.draft]) {
    if (!session) continue
    for (const photo of Object.values(session.photos)) count(photo)
    for (const entry of session.history ?? []) count(entry.photo)
    if (session !== journal.draft) earlier += session.history?.length ?? 0
  }
  return {
    sessions: journal.sessions.length, reviews: journal.reports.length, draft: !!journal.draft,
    photos: ids.size, earlier, previews, bytes, inDrive,
  }
}

export function describe({ sessions, photos, reviews, draft, previews, inDrive }) {
  return [
    sessions + (sessions === 1 ? ' check-in' : ' check-ins'),
    photos + (photos === 1 ? ' photo' : ' photos'),
    reviews + (reviews === 1 ? ' review' : ' reviews'),
    draft && '1 draft', previews && previews + (previews === 1 ? ' smaller version here' : ' smaller versions here'), inDrive && inDrive + ' only in Google Drive',
  ].filter(Boolean).join(' · ')
}

export function storageMode(ctx, compact = false) {
  if (ctx.demo) return 'Sample in memory'
  const info = ctx.sync?.read()
  if (info?.stale) return compact ? 'Reopen' : 'Reopen this journal before syncing'
  if (info?.result.kind === 'loading') return compact ? 'Checking…' : 'Checking sync…'
  if (info?.result.kind === 'error') return compact ? (info.unsaved ? 'Not backed up' : 'Sync stopped') : 'Drive sync stopped'
  if (info?.erasing) return compact ? 'Not finished' : 'Deleting is not finished'
  if (info?.erased?.unseen) return compact ? 'Not in Drive' : info.apart ? 'Only in this browser' : 'Google Drive no longer shows it'
  if (info?.erased) return compact ? 'Deleted in Drive' : info.apart ? 'Only in this browser. Deleted from Google Drive' : 'Deleted from Google Drive'
  if (info?.paused && !info.enabled) return compact ? 'Paused' : 'Drive sync paused'
  if (!info?.enabled) return compact ? 'Local only' : 'Journal sync off'
  if (info.result.kind === 'offline') return compact ? 'Offline' : 'Drive sync offline'
  if (info.result.kind === 'unanswered') return compact ? 'No answer' : 'Google Drive is not answering'
  if (!ctx.drive?.connection || info.result.kind === 'reconnect') return compact ? 'Reconnect' : 'Reconnect Google Drive'
  if (info.result.kind === 'conflict') return compact ? 'Review changes' : 'Review Drive versions'
  if (info.result.kind === 'draft' || (info.result.kind === 'synced' && info.result.draft)) return compact ? 'Local draft' : 'Local draft · Check sync details'
  if (info.result.kind === 'synced') return info.empty ? 'No check-ins yet' : compact ? 'Synced' : 'Google Drive · Synced'
  return compact ? 'Pending' : 'Google Drive · Sync pending'
}

// Verification authenticates every local photo and the manifest with the
// unlocked journal. Never restore, change sync state or keep a file reference.
export async function verifyBackup(vault, file) {
  return inventory(await vault.readBackup(file))
}

// Compare the exact reviewed snapshot again inside the serialized writer.
// The app replaces the journal object on every successful write or sync.
export async function deleteReviewed(ctx, snapshot, scope) {
  if (ctx.demo || !ctx.vault || !['reviews', 'entries'].includes(scope)) throw new Error('Unavailable')
  await ctx.assertCurrent()
  await ctx.update(next => {
    ctx.signal.throwIfAborted()
    if (!sameJournal(snapshot, ctx.get())) throw Object.assign(new Error('Review changes again.'), { code: 'VIEW_STALE' })
    next.reports = []
    if (scope === 'entries') {
      next.sessions = []
      next.draft = null
      next.prefs.baseline = null
    }
  })
}
