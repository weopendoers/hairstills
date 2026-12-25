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
  assert.equal(status('off',{enabled:false}),'This browser only')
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
