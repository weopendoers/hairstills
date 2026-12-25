import assert from 'node:assert/strict'
import test from 'node:test'
import {chooseProfile,previousProfile,rememberProfile} from '../src/profiles.mjs'

test('select a verified account without claiming another account or unrelated original', async () => {
  const deps={exists:async()=>false,originalId:async()=>'original',
    checkpoint:id=>({read:async()=>id==='original'?{enabled:false,accountId:'owner'}:null})}
  const actual=await chooseProfile({accountId:'owner'},deps)
  assert.deepEqual(actual,{options:{},saved:true})
  const second=await chooseProfile({accountId:'other'},deps)
  assert.equal(second.saved,false)
  assert.match(second.options.slot,/^[a-f0-9]{64}$/)
  assert.deepEqual(await chooseProfile({accountId:'other'},{...deps,exists:async()=>true}),{...second,saved:true})
  await assert.rejects(chooseProfile({accountId:''},deps))
})
test('only opaque slot hints survive restart, invalid or unavailable pointers fall back to local',t=>{
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage})
  let hint='broken'
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>hint,setItem:(_,value)=>{hint=value},removeItem:()=>{hint=null}
  }})
  assert.deepEqual(previousProfile(),{})
  const slot='d'.repeat(64)
  rememberProfile({slot})
  assert.deepEqual(previousProfile(),{slot})
  rememberProfile({})
  assert.equal(hint,null)
})
