import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  archiveRetakes, cloneJournal, removeHistoryPhoto, emptyJournal, removeSession, writer, TEMPLATES, comparison, esc, today, backgroundLock, idleLock,
} from '../src/shared.mjs'
test('create, unlock and restore use the initial hide time even with suspended timers',()=>{
  for (const completed of [0,30000,301000]){
    let time=0, open=false, delay
    const check=backgroundLock(()=>{open=false},()=>open,()=>time,(_,ms)=>{delay=ms},()=>{})
    check(true)
    time=completed
    open=true
    check(true)
    if(time<300000)assert.equal(delay,300000-time)
    else assert.equal(open,false)
    time=301000
    check(false)
    assert.equal(open,false)
  }
})
test('an idle page locks once, activity moves the deadline and pending work finishes first',()=>{
  let time=0, open=true, locks=0, busy=false, minutes=5, pending
  const idle=idleLock(()=>{locks++;open=false},()=>open,()=>minutes*60000,()=>busy,()=>time,(fn,ms)=>{pending={fn,ms}},()=>{})
  idle.start()
  assert.equal(pending.ms,300000)
  time=200000;idle.active()
  time=300000;pending.fn()
  assert.equal(locks,0)
  assert.equal(pending.ms,200000)
  time=500000;busy=true;pending.fn()
  assert.equal(locks,0)
  busy=false;pending.fn()
  assert.equal(locks,1)
  idle.active();pending.fn()
  assert.equal(locks,1)
  // Waking a sleeping device must lock before the event counts as activity.
  open=true;idle.start()
  time+=900000;idle.active()
  assert.equal(locks,2)
  // A shorter choice applies at once.
  open=true;idle.start();minutes=1;idle.start()
  assert.equal(pending.ms,60000)
})
test('capture templates and local dates',()=>{
  assert.deepEqual(Object.values(TEMPLATES).map(t=>t.length),[3,4,9])
  assert.equal(today(new Date(2026,2,5,23,59)),'2026-03-05')
  assert.equal(esc('<a title="x">&'), '&lt;a title=&quot;x&quot;&gt;&amp;')
})
test('deletion clears dependent draft, pin and reports only',()=>{
  const j=emptyJournal()
  j.sessions=['a','b','c'].map((id,i)=>({id,date:'2026-03-0'+(i+1)}))
  j.prefs.baseline='a'
  j.draft={id:'a'}
  j.reports=[{sessionIds:['a','b']},{sessionIds:['c']}]
  assert.deepEqual(comparison(j,'c'),['a','c'])
  removeSession(j,'a')
  assert.equal(j.draft,null)
  assert.equal(j.prefs.baseline,null)
  assert.equal(j.reports.length,1)
  assert.deepEqual(comparison(j,'c'),['b','c'])
})
test('retakes archive the prior version with its context and explicit removal clears dependent reports', () => {
  const original = {
    id: 'check-in', date: '2026-03-01', condition: 'dry',
    photos: { front: { id: 'first' }, top: { id: 'removed' }, back: { id: 'unchanged' } },
  }
  const updated = {
    ...original, date: '2026-03-02', condition: 'wet',
    photos: { front: { id: 'retake' }, back: original.photos.back },
  }
  const deletionOnly = { ...updated, photos: { back: original.photos.back } }
  archiveRetakes(original, deletionOnly)
  assert.equal(deletionOnly.history, undefined)
  archiveRetakes(original, updated)
  archiveRetakes(original, updated)
  assert.deepEqual(updated.history, [
    { view: 'front', photo: original.photos.front, date: '2026-03-01', condition: 'dry' },
  ])
  assert.equal(original.history, undefined)
  const dependent = { photoIds: ['first'] }
  const retained = { photoIds: ['retake'] }
  const state = { sessions: [updated], draft: structuredClone(updated), reports: [dependent, retained] }
  assert.equal(removeHistoryPhoto(state, updated.id, 'retake'), false)
  assert.equal(removeHistoryPhoto(state, updated.id, 'first'), true)
  assert.equal(removeHistoryPhoto(state, updated.id, 'first'), false)
  assert.deepEqual(updated.history, [])
  assert.deepEqual(state.draft.history, [])
  assert.deepEqual(state.reports, [retained])
  assert.equal(updated.photos.front.id, 'retake')
})
test('journal copies share immutable photos and keep editable history independent', () => {
  const blob = new Blob(['Fictional bytes'], { type: 'image/jpeg' })
  const state = emptyJournal()
  const frame = { date: '2026-03-01', photo: { id: 'archive', blob } }
  state.sessions.push({ photos: { front: { id: 'current', blob } }, history: [frame] })
  const copy = cloneJournal(state)
  assert.equal(copy.sessions[0].photos.front.blob, blob)
  assert.equal(copy.sessions[0].history[0].photo.blob, blob)
  copy.sessions[0].photos.front.id = 'retake'
  copy.sessions[0].history[0].date = '2026-03-02'
  assert.equal(state.sessions[0].photos.front.id, 'current')
  assert.equal(frame.date, '2026-03-01')
})
test('failed and stale writes do not leak into the next edit',async()=>{
  let first=true, active=true
  const w=writer({async save(){if(first){first=false;throw new Error('full')}}},emptyJournal(),()=>active)
  const a=w.update(j=>j.sessions.push('bad'))
  const b=w.update(j=>j.sessions.push('good'))
  await assert.rejects(a,/full/)
  await b
  assert.deepEqual(w.get().sessions,['good'])
  active=false
  await assert.rejects(w.update(j=>j.sessions.push('stale')))
  assert.deepEqual(w.get().sessions,['good'])
})
