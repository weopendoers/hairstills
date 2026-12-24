export const VIEWS = Object.freeze({
  front: 'Front', top: 'Top', crown: 'Crown', back: 'Back',
  'left-temple': 'Left temple', 'right-temple': 'Right temple',
  'left-side': 'Left side', 'right-side': 'Right side', part: 'Center part',
  scalp: 'Scalp close-up', ends: 'Hair ends'
})
const first = n => Object.keys(VIEWS).slice(0,n)
export const TEMPLATES = {Quick:first(3), Standard:first(4), Full:first(9)}
export const labels = journal => ({...VIEWS, ...Object.fromEntries(journal.prefs.custom.map(({id,label})=>[id,label]))})
export const sorted = journal => [...journal.sessions].sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created)
export function today(now=new Date()) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-')
}
export const uid = () => crypto.randomUUID()

// Keep the original hide time even if opening the vault finishes in the background.
export function backgroundLock(lock, isOpen, now=Date.now, schedule=setTimeout, cancel=clearTimeout){
  let hiddenAt, timer
  return hidden=>{
    cancel(timer)
    const time=now()
    if(hidden)hiddenAt??=time
    const remaining=hiddenAt===undefined?Infinity:300000-(time-hiddenAt)
    if(!hidden)hiddenAt=undefined
    if(!isOpen())return
    if(remaining<=0)lock()
    else if(hidden)timer=schedule(lock,remaining)
  }
}
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]))
export function emptyJournal(){
  return {sessions:[], prefs:{views:[...TEMPLATES.Standard], custom:[], baseline:null}, draft:null, reports:[]}
}
export function removeSession(j,id){
  if(j.draft?.id===id) j.draft=null
  if(j.prefs.baseline===id) j.prefs.baseline=null
  j.reports=j.reports.filter(r=>!r.sessionIds.includes(id))
  j.sessions=j.sessions.filter(s=>s.id!==id)
}
export function comparison(j,id){
  const others = sorted(j).filter(s=>s.id!==id)
  const older = others.find(s=>s.id===j.prefs.baseline) || others.find(s=>s.date < j.sessions.find(row=>row.id===id)?.date) || others[0]
  return sorted(j).filter(s=>s.id===id || s.id===older?.id).reverse().map(s=>s.id)
}

// Mutations queue behind durable writes. A stale screen cannot write into a new journal.
export function writer(vault,initial,valid){
  let journal=initial, tail=Promise.resolve()
  return {
    get:()=>journal,
    update(mutator,signal){
      const job=tail.then(async()=>{
        if(!valid()||signal?.aborted) throw new Error('This view has closed.')
        const next=structuredClone(journal)
        const result=mutator(next)
        if(result?.then) throw new Error('A journal edit must finish synchronously.')
        if(vault) await vault.save(next)
        if(valid()) journal=next
      })
      tail=job.catch(()=>{})
      return job
    },
    settled:()=>tail
  }
}
