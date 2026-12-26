import { sessionFor } from './ai-settings.mjs'
import { usablePhoto } from './photo-copies.mjs'
import { photoSource } from './shared.mjs'

// A paid report the person has neither saved nor discarded. It stays encrypted
// on this device, so a lock, a refresh or a crash cannot lose it. Photos are
// left out: the journal has them, and the prepared copies are not needed again.
const pack = ({ plan, framing, findings, usage, model, effort, report }) => JSON.parse(JSON.stringify({
  plan: { ...plan, photos: plan.photos.map(({ blob, ...photo }) => photo) },
  framing: [...framing], findings, usage, model, effort, report,
}))

function unpack(row, journal) {
  const photos = row.plan.photos.map(photo => {
    const session = journal.sessions.find(item => item.id === photo.sessionId)
    const now = usablePhoto(session?.photos[photo.view])
    return { ...photo, blob: now && photoSource(now) === photo.source ? now.blob : undefined }
  })
  return { ...row, plan: { ...row.plan, photos }, framing: new Map(row.framing), copies: new Map(),
    answerDrafts: new Map(), kept: true }
}

const isRow = row => typeof row?.report?.id === 'string' && Array.isArray(row.plan?.photos) &&
  Array.isArray(row.findings) && Array.isArray(row.framing)
const rowsOf = ({ value }) => Array.isArray(value) ? value.filter(isRow) : []

async function change(ctx, edit) {
  const store = ctx.privateData?.unsavedReports
  if (!store) throw Error('No private storage.')
  for (let attempt = 0; ; attempt++) {
    const current = await store.read()
    try {
      return void await store.save(current.revision, edit(rowsOf(current)))
    } catch (error) {
      // Another tab changed the list. Read it again so neither loses a report.
      if (error.code !== 'CHANGED' || attempt > 4) throw error
    }
  }
}

const announce = session => session.events.dispatchEvent(new Event('reports'))

export async function keepReport(ctx, session, result) {
  session.unsaved.push(result)
  const end = ctx.beginTask?.()
  try {
    const row = pack(result)
    await change(ctx, rows => [...rows.filter(item => item.report.id !== row.report.id), row])
    result.kept = true
  } catch { result.kept = false } finally { end?.() }
  announce(session)
}

export function dropReport(ctx, session, result) {
  const index = session.unsaved.indexOf(result)
  if (index < 0) return
  session.unsaved.splice(index, 1)
  announce(session)
  const end = ctx.beginTask?.()
  // One left behind is offered again. Saving it twice changes nothing.
  void change(ctx, rows => rows.filter(row => row.report.id !== result.report.id)).catch(() => {}).then(() => end?.())
}

// Once for each unlock. Resolves when reports from before the lock are listed.
export function loadReports(ctx) {
  if (ctx.demo || !ctx.privateData?.unsavedReports) return Promise.resolve()
  const session = sessionFor(ctx)
  return session.reportsLoaded ??= ctx.privateData.unsavedReports.read().then(current => {
    if (ctx.aiSession.readAI?.() !== session) return
    const journal = ctx.get()
    const rows = rowsOf(current)
    const listed = new Set(session.unsaved.map(item => item.report.id))
    const saved = new Set(journal.reports.map(report => report.id))
    // A save can finish without its cleanup, for example when the page closes.
    if (rows.some(row => saved.has(row.report.id)))
      void change(ctx, all => all.filter(row => !saved.has(row.report.id))).catch(() => {})
    const found = rows.filter(row => !saved.has(row.report.id) && !listed.has(row.report.id)).map(row => unpack(row, journal))
    if (!found.length) return
    session.unsaved.unshift(...found)
    announce(session)
  }).catch(() => {})
}

// Locking or reloading loses only what could not be stored.
export const losesReport = session => session?.readAI?.()?.unsaved.some(result => !result.kept) ?? false
