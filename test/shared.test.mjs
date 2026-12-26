import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  archiveRetakes, cloneJournal, removeHistoryPhoto, emptyJournal, removeSession, writer, DEFAULT_VIEWS, comparison, esc, today, idleLock,
} from '../src/shared.mjs'
// One clock for the lock and its timers. sleep() moves time without running them.
function lockClock({choice=2,hidden,...work}={}){
  const f={time:0,open:true,locks:0,minutes:choice,delays:[],timer:null}
  f.idle=idleLock(()=>{f.locks++;f.open=false},()=>f.open,()=>f.minutes*60000,work,()=>f.time,
    (run,ms)=>{f.delays.push(ms);return f.timer={run,at:f.time+ms}},timer=>{if(f.timer===timer)f.timer=null})
  f.run=minutes=>{
    const end=f.time+minutes*60000
    while(f.timer&&f.timer.at<=end){const {run,at}=f.timer;f.timer=null;f.time=at;run()}
    f.time=end
  }
  f.sleep=minutes=>{f.time+=minutes*60000}
  f.idle.start(hidden)
  return f
}
test('a journal that opened in a hidden page counts from when the page was hidden',()=>{
  for(const opened of [0,0.5,2.1]){
    const f=lockClock()
    f.open=false;f.idle.check()
    f.sleep(opened)
    f.open=true;f.idle.start(0)
    assert.equal(f.open,opened<2)
    f.sleep(2.1-opened)
    f.idle.check()
    assert.equal(f.open,false)
    assert.equal(f.locks,1)
  }
})
test('an unused page locks once and use moves the deadline',()=>{
  const f=lockClock()
  f.run(1.5);f.idle.active()
  f.run(1.9)
  assert.equal(f.locks,0)
  f.run(0.2)
  assert.equal(f.locks,1)
  f.idle.active();f.run(60)
  assert.equal(f.locks,1)
  // Waking a sleeping device must lock before the event counts as use.
  f.open=true;f.idle.start()
  f.sleep(15);f.idle.active()
  assert.equal(f.locks,2)
})
test('Never sets no timer through hours of idle and background time, and switches at once both ways',()=>{
  const f=lockClock({choice:Infinity})
  f.run(600);f.idle.check();f.sleep(600);f.idle.check();f.idle.active();f.run(600)
  assert.deepEqual([f.locks,f.delays,f.idle.remaining()],[0,[],Infinity])
  f.minutes=2;f.idle.start()
  assert.equal(f.locks,0)
  f.run(1.9)
  assert.equal(f.locks,0)
  f.minutes=Infinity;f.idle.start()
  assert.equal(f.timer,null)
  f.run(600)
  assert.equal(f.locks,0)
  f.minutes=1;f.idle.start();f.run(1)
  assert.equal(f.locks,1)
  assert.ok(f.delays.every(ms=>ms>0&&ms<=120000))
})
test('work keeps the journal open and leaves the full time to see its result',()=>{
  let busy=true
  const f=lockClock({working:asleep=>!asleep&&busy})
  f.run(3.9);busy=false
  f.run(1.7)
  assert.equal(f.locks,0)
  f.run(0.6)
  assert.equal(f.locks,1)
  // A job that never ends cannot keep the journal open for good.
  busy=true;f.open=true;f.idle.start();f.run(20)
  assert.equal(f.locks,2)
  // Nor can one that the device slept through.
  f.open=true;f.idle.start();f.sleep(30);f.idle.check()
  assert.equal(f.locks,3)
})
test('a transfer finishes first without counting as use',()=>{
  let busy=true
  const f=lockClock({transferring:()=>busy})
  f.run(5)
  assert.equal(f.locks,0)
  busy=false;f.run(0.25)
  assert.equal(f.locks,1)
  busy=true;f.open=true;f.idle.start();f.run(18)
  assert.equal(f.locks,2)
})
test('starting angles and local dates',()=>{
  assert.deepEqual(emptyJournal().prefs.views,DEFAULT_VIEWS)
  assert.deepEqual(DEFAULT_VIEWS,['front','top'])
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
