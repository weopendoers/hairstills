import test from 'node:test'
import assert from 'node:assert/strict'
import {displayChoices,customizeJournal,syncBadge} from '../src/journal-home.mjs'

test('a saved draft, pending edit and active check never display a verified sync',()=>{
  const status=(kind,extra)=>syncBadge({enabled:true,result:{kind},...extra})[0]
  for(const state of ['draft','waiting','offline','reconnect','busy','error','conflict']){
    assert.notEqual(status(state),'Synced')
  }
  assert.equal(status('synced',{syncing:true}),'Checking')
  assert.equal(status('synced',{photoBusy:true}),'Transferring')
  assert.equal(status('synced'),'Synced')
  assert.equal(status('off',{enabled:false}),'Local only')
})
test('display choices are limited to flags, and sample changes never access preference storage',()=>{
  assert.deepEqual(displayChoices({getItem:()=>'{'}),{notes:true,compact:false})
  assert.deepEqual(displayChoices({getItem:()=>'{"notes":false,"compact":true,"name":"ignored"}'}),{notes:false,compact:true})
  const inputs={}, styles={}
  customizeJournal({querySelector:id=>inputs[id]={},classList:{toggle:(k,v)=>styles[k]=v}}, {demo:true})
  inputs['#home-compact'].checked=true
  inputs['#home-notes'].checked=false
  inputs['#home-notes'].onchange()
  assert.deepEqual(styles,{'hm-compact':true,'hm-hide-notes':true})
})
test('stale tabs, paused sync and unsynced drafts have distinct status even after prior success',()=>{
  const synced={enabled:true,result:{kind:'synced'}}
  assert.equal(syncBadge({...synced,stale:true})[0],'Reopen')
  assert.equal(syncBadge({enabled:false,paused:true,result:{kind:'off'}})[0],'Sync paused')
  assert.equal(syncBadge({enabled:true,result:{kind:'synced',draft:true}})[0],'Local draft')
})

test('the same custom name always identifies the same angle across capture, comparison and AI',async()=>{
  const {angleNames}=await import('../src/shared.mjs')
  const {angleNames:capture}=await import('../src/capture-guidance.mjs')
  const {angleNames:compare}=await import('../src/compare-selection.mjs')
  const {reviewNames}=await import('../src/ai-selection.mjs')
  const j={prefs:{custom:[{id:'one',label:'Crown'},{id:'two',label:'Crown · Custom 1'}]}}
  const names=angleNames(j)
  assert.notEqual(names.one,names.two)
  for(const read of [capture,compare,reviewNames])assert.deepEqual(read(j),names)
})

test('in-app reminder uses local calendar days without a push service or a sample write',async()=>{
  const {nextCheckIn,journalReminder}=await import('../src/journal-home.mjs')
  assert.equal(nextCheckIn('2024-02-22',7),'2024-02-29')
  assert.equal(nextCheckIn('2026-12-20',14),'2027-01-03')
  assert.equal(nextCheckIn('2026-03-06',7),'2026-03-13')
  assert.equal(nextCheckIn('2026-02-29',7),'')
  assert.equal(nextCheckIn('2026-02-28',0),'')
  assert.equal(nextCheckIn('2026-02-28',-1),'')
  journalReminder(null,{demo:true})
})

test('a detached reminder control cannot change the saved interval after lock',async t=>{
  const {journalReminder,setReminderDays,reminderDays}=await import('../src/journal-home.mjs')
  const writes=[]
  for(const [key,value] of Object.entries({document:new EventTarget(),localStorage:{getItem:()=>writes.at(-1),setItem:(_,days)=>writes.push(days)}})){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(saved)Object.defineProperty(globalThis,key,saved);else delete globalThis[key]})
  }
  const widgets={}, lifetime=new AbortController()
  const ctx={signal:lifetime.signal,vault:{storageId:'fixture'},get:()=>({})}
  assert.equal(setReminderDays(ctx,7),true)
  assert.equal(reminderDays(ctx),7)
  assert.equal(setReminderDays(ctx,13),false)
  assert.equal(setReminderDays({...ctx,demo:true},90),false)
  journalReminder({querySelector:key=>widgets[key]={}},ctx,'2026-04-01',()=> '2026-04-09')
  assert.match(widgets['#reminder-summary'].textContent,/Ready/)
  lifetime.abort()
  assert.equal(setReminderDays(ctx,90),false)
  assert.deepEqual(writes,['7'])
})

test('remounting after a sample pin preserves compact layout and hidden notes only for this view',()=>{
  const ctx={demo:true,options:{}}
  const inputs={}
  const root={querySelector:id=>inputs[id]={}}
  customizeJournal(root,ctx)
  inputs['#home-compact'].checked=true
  inputs['#home-notes'].checked=false
  inputs['#home-notes'].onchange()
  customizeJournal(root,ctx)
  assert.equal(inputs['#home-notes'].checked,false)
  assert.equal(inputs['#home-compact'].checked,true)
  customizeJournal(root,{demo:true,options:{}})
  assert.equal(inputs['#home-notes'].checked,true)
  assert.equal(inputs['#home-compact'].checked,false)
})

test('review navigation returns to the filtered journal through Compare without retaining chat or AI options', async()=>{
  const {reviewReturns}=await import('../src/journal-home.mjs')
  const journal={page:'journal',snapshot:()=>({filters:{query:'Apr 9'},focusId:'april',limit:16})}
  const compare={page:'compare',revision:3,snapshot:()=>({sessionIds:['jan','april'],views:['top']}),returns:reviewReturns(journal,'compare')}
  assert.equal(compare.returns.journal.limit,16)
  const chat={page:'chat',options:{views:['front'],sessionIds:['jan']},returns:reviewReturns(compare,'chat')}
  assert.deepEqual(chat.returns.compare,{sessionIds:['jan','april'],views:['top'],revision:3})
  assert.deepEqual(reviewReturns(chat,'compare'),{journal:journal.snapshot()})
  assert.deepEqual(reviewReturns(compare,'journal'),{})
  assert.deepEqual(reviewReturns(chat,'settings'),{})
  assert.deepEqual(reviewReturns({gate:'unlock'},'overview'),{})
  assert.deepEqual(reviewReturns({page:'ai',returns:chat.returns},'chat'),{})
  const overview={page:'overview',snapshot:()=>({sessionId:'april',view:'top'})}
  assert.deepEqual(reviewReturns(overview,'ai'),{overview:overview.snapshot()})
  assert.deepEqual(reviewReturns({page:'compare'},'chat'),{})
})

test('Back restores browsing selections without replaying AI or Chat context',async()=>{
  const {pageReturn}=await import('../src/journal-home.mjs')
  const selection={sessionIds:['one','two'],views:['top']}
  const view={page:'compare',revision:3,snapshot:()=>selection}
  assert.deepEqual(pageReturn(view),{page:'compare',options:{...selection,revision:3}})
  assert.deepEqual(pageReturn({page:'settings',snapshot:()=>({section:'ai'})}),{page:'settings',options:{section:'ai'}})
  assert.deepEqual(pageReturn({page:'capture',options:{editId:'old',returnToAI:selection}}),
    {page:'capture',options:{editId:'old'}})
  assert.deepEqual(pageReturn({page:'chat',options:selection}),{page:'chat'})
  assert.deepEqual(pageReturn({page:'journal',snapshot:()=>({filters:{query:'Apr'}})}),
    {page:'journal',options:{filters:{query:'Apr'}}})
})
