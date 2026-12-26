import { copyLabel } from './photo-copies.mjs'
import { sameJournal } from './linked-photos.mjs'
import { angleNames, labels, sorted } from './shared.mjs'
import { validate } from './vault.mjs'

const createdTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'medium' })

function stale() {
  return Object.assign(new Error('Check the backup again.'), { code: 'VIEW_STALE' })
}

function metadata(record) {
  return JSON.stringify(record, (_, value) => {
    if (value instanceof Blob) return value.size
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
  })
}

function frames(session) {
  return [
    ...Object.entries(session.photos).map(([view, photo]) => ({ view, photo })),
    ...(session.history ?? []),
  ]
}

async function sameSession(a, b, signal) {
  if (metadata(a) !== metadata(b)) return false
  // Matching IDs and lengths alone cannot establish identical photo evidence.
  const blobs = new Map(frames(a).map(({ photo }) => [photo.id, photo.blob]))
  for (const { photo } of frames(b)) {
    signal.throwIfAborted()
    const left = new Uint8Array(await blobs.get(photo.id).arrayBuffer())
    const right = new Uint8Array(await photo.blob.arrayBuffer())
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  }
  return true
}

// A preview and its full resolution original can have different local IDs.
function identities(photo) {
  const keys = new Set([photo.id])
  if (photo.remote) {
    keys.add(photo.remote.sourceId)
    keys.add('file:' + photo.remote.fileId)
  }
  return keys
}

function photoKeys(sessions) {
  const keys = new Set(), repeated = new Set()
  for (const session of sessions) {
    for (const { photo } of frames(session)) {
      for (const key of identities(photo)) {
        if (keys.has(key)) repeated.add(key)
        keys.add(key)
      }
    }
  }
  return { keys, repeated }
}

export async function compareSavedRecords(current, backup, signal) {
  const saved = new Map(current.sessions.map(item => [item.id, item]))
  const reviews = new Map(current.reports.map(item => [item.id, item]))
  const local = photoKeys(current.draft ? [...current.sessions, current.draft] : current.sessions)
  const incoming = photoKeys(backup.sessions)
  const here = labels(current), there = labels(backup)
  // Compare the original names, but display the destination's unambiguous labels.
  const display = angleNames(current)
  const sessions = [], reports = [], conflicts = []
  const blocked = new Set()
  const evidence = new Map()
  let unchanged = 0

  for (const session of sorted(backup)) {
    signal.throwIfAborted()
    const existing = saved.get(session.id)
    const photos = frames(session)
    // Give each frame one number in this preview. Even a retake on the same
    // day with the same condition and angle must identify a distinct photo.
    for (const { photo, view, date, condition } of photos) {
      const name = here[view] === there[view] ? display[view] : there[view] || 'Unnamed angle'
      const caption = (date ?? session.date) + ' · ' + name + (date ? ' (earlier)' : '') +
        ' · ' + (condition ?? session.condition) + (copyLabel(photo) && ' · ' + copyLabel(photo))
      evidence.set(photo.id, 'Photo ' + (evidence.size + 1) + ' · ' + caption)
    }
    let reason
    if (photos.some(({ view }) => here[view] !== there[view])) {
      reason = 'A custom angle is missing or has a different name here.'
    } else if (existing) {
      if (await sameSession(existing, session, signal)) {
        unchanged++
        continue
      }
      reason = 'This check-in has a different version here.'
    } else if (session.id === current.draft?.id) {
      reason = 'This check-in is a draft here.'
    } else if (photos.some(({ photo }) => [...identities(photo)].some(key =>
      local.keys.has(key) || incoming.repeated.has(key)))) {
      reason = 'A photo is already linked to another record.'
    }
    if (reason) {
      blocked.add(session.id)
      conflicts.push(session.date + ' · ' + reason)
    } else {
      sessions.push(session)
    }
  }

  const dates = new Map(backup.sessions.map(item => [item.id, item.date]))
  for (const [index, report] of backup.reports.entries()) {
    const existing = reviews.get(report.id)
    const created = new Date(report.created)
    const time = Number.isFinite(created.valueOf()) ? 'Created ' + createdTime.format(created) : 'Creation time unavailable'
    const sources = report.photoIds.map(id => evidence.get(id))
    const photos = sources.join(', ')
    const links = photos || report.sessionIds.map(id => dates.get(id)).join(', ') || 'No linked check-ins'
    const heading = 'Review ' + (index + 1) + ' · ' + time
    const title = heading + ' · ' + links
    if (report.sessionIds.some(id => blocked.has(id))) {
      conflicts.push(title + ' · A linked check-in conflicts with this journal.')
    } else if (existing) {
      if (metadata(existing) === metadata(report)) unchanged++
      else conflicts.push(title + ' · This review has a different version here.')
    } else {
      reports.push({
        report, needs: report.sessionIds.filter(id => !saved.has(id)),
        title: sources.length > 2 ? heading + ' · ' + sources.length + ' photos' : title,
        details: sources.length > 2 ? sources : [],
      })
    }
  }
  return { sessions, reports, unchanged, conflicts, labels: display, evidence, hasDraft: Boolean(backup.draft) }
}

// Only the unlocked vault authenticates the file. Keep the exact reviewed
// snapshot and revision together until the serialized writer takes over.
export async function previewBackup(ctx, file, signal) {
  const { vault } = ctx
  signal.throwIfAborted()
  if (ctx.demo || !vault?.revision) throw stale()
  const revision = vault.revision
  const current = ctx.get()
  function check() {
    signal.throwIfAborted()
    ctx.signal.throwIfAborted()
    const now = ctx.get()
    if (vault !== ctx.vault || !sameJournal(current, now) || (now === current && revision !== vault.revision)) throw stale()
  }

  check()
  const backup = await vault.readBackup(file)
  check()
  validate(backup)
  const plan = await compareSavedRecords(current, backup, signal)
  check()
  await ctx.assertCurrent()
  check()

  let saving = false
  async function add(sessionIds, reportIds) {
    check()
    if (saving) throw stale()
    const sessions = plan.sessions.filter(item => sessionIds.has(item.id))
    const reports = plan.reports.filter(({ report }) => reportIds.has(report.id))
    if (sessions.length + reports.length === 0 || sessions.length !== sessionIds.size ||
        reports.length !== reportIds.size || reports.some(row => row.needs.some(id => !sessionIds.has(id)))) {
      throw stale()
    }
    saving = true
    try {
      await ctx.assertCurrent()
      check()
      await ctx.update(next => {
        check()
        for (const item of sessions) next.sessions.push(item)
        for (const { report } of reports) next.reports.push(report)
        validate(next)
      })
    } catch (error) {
      saving = false
      throw error
    }
  }
  // Keep UI references separate from the authenticated records the writer receives.
  return { ...structuredClone(plan), add }
}
