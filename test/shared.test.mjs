import {test} from 'node:test'
import assert from 'node:assert/strict'
import {emptyJournal,removeSession,writer,TEMPLATES,comparison,esc,today} from '../src/shared.mjs'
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
