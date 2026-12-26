import { usablePhoto } from './photo-copies.mjs'
import { listText, samePhotos, samePhotoTexts } from './same-photo.mjs'

const itemsOf = (sessions, views, names, titles) => sessions.flatMap(session => views.flatMap(view => {
  const photo = usablePhoto(session.photos[view])
  return photo ? [{ photo, view, sessionId: session.id, name: names[view], title: titles.get(session.id) }] : []
}))

// What a review of this selection could not compare, and the change that helps
// most: { views } or { out, use } or { out } to leave out. Said before paying.
export async function reviewWarnings(journal, plan, names, titles) {
  if (plan?.mode !== 'comparison') return { texts: [], offer: null }
  const byId = new Map(journal.sessions.map(session => [session.id, session]))
  const chosen = plan.dates.map(({ id }) => byId.get(id))
  const compared = [...new Set(plan.slots.map(slot => slot.view))]
  const groups = await samePhotos(itemsOf(chosen, compared, names, titles))
  const texts = samePhotoTexts(groups)
  if (groups.length) texts.push('A review of the same photo finds no change and still costs a request.')

  const unmatched = compared.filter(view => !plan.checks.some(check => check.view === view))
  for (const view of unmatched) {
    const missing = plan.slots.filter(slot => slot.view === view && !slot.photoId).map(slot => titles.get(slot.sessionId))
    texts.push(names[view] + ' cannot be compared. It has no photo on ' + listText(missing) + '.')
  }

  const differing = plan.checks.filter(check => check.differentConditions)
  const bad = new Set([...groups.map(([item]) => item.view), ...unmatched, ...differing.map(check => check.view)])
  if (!bad.size) return { texts, offer: null }
  const good = compared.filter(view => !bad.has(view))
  if (good.length) return { texts, offer: { views: [...bad] } }

  const anchor = plan.baselineId ?? plan.dates[0].id
  const sessionOf = ref => plan.photos.find(photo => photo.ref === ref).sessionId
  const suspects = [
    ...groups.flatMap(group => group.map(item => item.sessionId).slice(1).concat(group[0].sessionId)),
    ...differing.flatMap(check => check.evidence.map(sessionOf)),
    ...plan.slots.filter(slot => unmatched.includes(slot.view) && !slot.photoId).map(slot => slot.sessionId),
  ]
  const dateOf = id => Date.parse(byId.get(id).date)
  // Keep the baseline when another date solves it.
  const order = [...new Set(suspects)].sort((a, b) => (a === anchor) - (b === anchor))
  let best
  for (const out of order) {
    const kept = chosen.filter(session => session.id !== out)
    const others = journal.sessions.filter(session => !plan.dates.some(({ id }) => id === session.id) &&
      session.condition !== 'unknown' && kept.every(item => item.condition === session.condition))
      .sort((a, b) => Math.abs(dateOf(a.id) - dateOf(out)) - Math.abs(dateOf(b.id) - dateOf(out)))
    for (const session of others) {
      const views = compared.filter(view => usablePhoto(session.photos[view]) && kept.some(item => usablePhoto(item.photos[view])))
      if (views.length <= (best?.count ?? 0)) continue
      const repeated = new Set((await samePhotos(itemsOf([...kept, session], views, names, titles))).map(([item]) => item.view))
      const count = views.filter(view => !repeated.has(view)).length
      if (count > (best?.count ?? 0)) best = { out, use: session.id, count }
      if (best?.count === compared.length) break
    }
    if (best) break
  }
  if (best) return { texts, offer: { out: best.out, use: best.use } }
  return { texts, offer: chosen.length > 2 ? { out: order[0] } : null }
}
