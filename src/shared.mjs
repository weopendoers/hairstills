import { eventDate, eventFor, nearestCheckIn } from './event-date.mjs'

export const VIEWS = Object.freeze({
  front: 'Front', top: 'Top', crown: 'Crown', back: 'Back',
  'left-temple': 'Left temple', 'right-temple': 'Right temple',
  'left-side': 'Left side', 'right-side': 'Right side', part: 'Center part',
  scalp: 'Scalp close-up', ends: 'Hair ends'
})
// What each angle shows, in the words people use to look for it.
export const AREAS = Object.freeze({
  front: 'Hairline', top: 'Seen from above', crown: 'Swirl at the back', back: 'Below the crown',
  'left-temple': 'Hairline corner', 'right-temple': 'Hairline corner',
  'left-side': 'Around the ear', 'right-side': 'Around the ear', part: 'How wide your part is',
  scalp: 'Skin up close', ends: 'Tips of the hair'
})
// The four main areas, as in the sample. New journals follow the two that are
// easiest to take alone. Existing journals keep the angles they have.
export const STANDARD_VIEWS = Object.freeze(['front','top','crown','back'])
export const DEFAULT_VIEWS = Object.freeze(['front','top'])
// A backup can swap a photo for a smaller copy with a new ID. Its source tells
// that it is still the same photo.
export const photoSource = photo => photo.remote?.sourceId ?? photo.id
export const samePhoto = (photo, before) => photo.blob === before.blob || photo.remote
  ? photoSource(photo) === before.source : false
// Restored labels can repeat or even match a picker action. Keep the saved
// labels and IDs intact. Number customs by journal order, as in Compare.
export function angleNames(journal) {
  const names = { ...VIEWS }
  const clean = value => value.trim().replace(/\s+/g, " ")
  const used = new Set([...Object.values(names), "Skip", "Choose an angle"].map(value => value.toLowerCase()))
  const counts = new Map()
  for (const { label } of journal.prefs.custom) {
    const key = clean(label).toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  journal.prefs.custom.forEach(({ id, label }, index) => {
    const suffix = " · Custom " + (index + 1)
    let display = clean(label) || "Custom angle " + (index + 1)
    if (counts.get(display.toLowerCase()) > 1) display += suffix
    // A literal label can also match a generated display name.
    while (used.has(display.toLowerCase())) display += suffix
    names[id] = display
    used.add(display.toLowerCase())
  })
  return names
}

export const labels = journal => ({...VIEWS, ...Object.fromEntries(journal.prefs.custom.map(({id,label})=>[id,label]))})
export const sorted = journal => [...journal.sessions].sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created)
// Like the review picker, retain journal order for equal creation times.
// Reversing a newest-first list would also reverse those ties.
export function chronologicalSessions(journal) {
  return journal.sessions.toSorted((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
}

// The newest check-in is the last one in the chronological picker, even
// for restored sessions with identical creation times.
export const newestFirst = journal => chronologicalSessions(journal).reverse()
export function today(now=new Date()) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-')
}
export const uid = () => crypto.randomUUID()

const HOLD_CHECK=15000, HOLD_LIMIT=900000, ASLEEP=90000
// Lock an open journal that nobody uses, on screen or in the background.
// Activity only moves the deadline, so frequent events never reset a timer.
// An infinite duration never locks and sets no timer.
// Work the person waits for restarts the wait, so they can still see its result.
// Transfers only finish first, because regular checks would keep the page open.
// Neither counts from 15 minutes after the deadline, or once the device slept past it.
export function idleLock(lock, isOpen, duration, {working=()=>false, transferring=()=>false}={}, now=Date.now, schedule=setTimeout, cancel=clearTimeout){
  let used=now(), worked=used, due=used, timer
  const remaining=()=>Math.max(used,worked)+duration()-now()
  function mayStayOpen(){
    const time=now(), over=time-used-duration()
    if(over<0)return true
    const asleep=time-due>ASLEEP, counts=over<HOLD_LIMIT
    if(counts&&working(asleep))worked=time
    return remaining()>0||counts&&!asleep&&transferring()
  }
  function check(){
    cancel(timer)
    if(!isOpen())return
    if(!mayStayOpen())return lock()
    const unused=used+duration()-now()
    if(unused===Infinity)return
    const wait=unused>0?unused:HOLD_CHECK
    due=now()+wait
    timer=schedule(check,wait)
  }
  return {
    // A journal that opened in a hidden page counts from when the page was hidden.
    start(since=now()){used=worked=since;due=now();check()},
    check, remaining,
    active(){
      if(!isOpen())return
      // A sleeping device can wake with an event before its timer.
      if(mayStayOpen())used=now()
      else lock()
    },
  }
}
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]))
export function emptyJournal(){
  return {sessions:[], prefs:{views:[...DEFAULT_VIEWS], custom:[], baseline:null}, draft:null, reports:[]}
}
export function removeSession(j,id){
  if(j.draft?.id===id) j.draft=null
  if(j.prefs.baseline===id) j.prefs.baseline=null
  j.reports=j.reports.filter(r=>!r.sessionIds.includes(id))
  const removed=j.sessions.find(s=>s.id===id)
  j.sessions=j.sessions.filter(s=>s.id!==id)
  // An event from another day is not part of this check-in. Keep it with the nearest one.
  for(const event of removed?.events??[]){
    const date=eventDate(event,removed),next=nearestCheckIn(j.sessions,date)
    if(date===removed.date||!next) continue
    for(const copy of j.draft?.id===next.id?[next,j.draft]:[next]) copy.events=[...(copy.events??[]),eventFor(event,copy)]
  }
}
export function archiveRetakes(original, updated) {
  const history = updated.history ?? original.history ?? []
  const archived = new Set(history.map(entry => entry.photo.id))
  const retakes = []
  for (const [view, photo] of Object.entries(original.photos)) {
    const replacement = updated.photos[view]
    if (replacement && replacement.id !== photo.id && !archived.has(photo.id)) {
      retakes.push({ view, photo, date: original.date, condition: original.condition })
    }
  }
  if (retakes.length) updated.history = [...history, ...retakes]
}
export function removeHistoryPhoto(journal, sessionId, photoId) {
  const session = journal.sessions.find(item => item.id === sessionId)
  if (!session?.history?.some(entry => entry.photo.id === photoId)) return false
  session.history = session.history.filter(entry => entry.photo.id !== photoId)
  const draft = journal.draft
  if (draft?.id === sessionId) {
    if (draft.history) draft.history = draft.history.filter(entry => entry.photo.id !== photoId)
    for (const [view, photo] of Object.entries(draft.photos)) {
      if (photo.id === photoId) delete draft.photos[view]
    }
  }
  journal.reports = journal.reports.filter(report => !report.photoIds.includes(photoId))
  return true
}
export function checkInPair(sessions,index,baseline) {
  const current = sessions[index]
  if (!current) return
  const prior = sessions[index+1]
  const reference = baseline && baseline !== current ? baseline : prior
  return {current, prior, reference, pinned: !!reference && reference === baseline}
}
export function comparison(j,id){
  const sessions = newestFirst(j)
  const index = sessions.findIndex(row=>row.id===id)
  const pair = checkInPair(sessions,index,sessions.find(row=>row.id===j.prefs.baseline))
  if (!pair) return []
  return sessions.filter(row=>row===pair.current || row===pair.reference).reverse().map(row=>row.id)
}

// Blobs are immutable. Sharing them across snapshots lets the vault verify
// reused IDs without rereading every image on a metadata-only edit.
export function cloneJournal(journal) {
  const copy = structuredClone(journal)
  if (!Array.isArray(copy?.sessions)) return copy
  for (const [index, session] of journal.sessions.entries()) sharePhotos(session, copy.sessions[index])
  sharePhotos(journal.draft, copy.draft)
  return copy

  function sharePhotos(source, target) {
    for (const [view, photo] of Object.entries(target?.photos ?? {})) {
      if (photo?.blob instanceof Blob) photo.blob = source.photos[view].blob
    }
    if (Array.isArray(target?.history)) {
      for (const [index, entry] of target.history.entries()) {
        if (entry?.photo?.blob instanceof Blob) entry.photo.blob = source.history[index].photo.blob
      }
    }
  }
}

// Mutations queue behind durable writes. A stale screen cannot write into a new journal.
export function writer(vault,initial,valid){
  let journal=initial, tail=Promise.resolve()
  return {
    get:()=>journal,
    update(mutator,signal,{syncMarker}={}){
      const job=tail.then(async()=>{
        if(!valid()||signal?.aborted) throw new Error('This view has closed.')
        const next=cloneJournal(journal)
        const result=mutator(next)
        if(result?.then) throw new Error('A journal edit must finish synchronously.')
        if(vault) await vault.save(next,{syncMarker})
        if(valid()) journal=next
      })
      tail=job.catch(()=>{})
      return job
    },
    settled:()=>tail
  }
}
