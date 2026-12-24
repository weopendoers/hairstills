import {test} from 'node:test'
import assert from 'node:assert/strict'
import {emptyJournal,removeSession,writer,TEMPLATES,comparison,esc,today,backgroundLock} from '../src/shared.mjs'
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
