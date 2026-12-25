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
