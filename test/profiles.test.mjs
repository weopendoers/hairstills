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
test('a damaged original does not block Drive discovery or select the original for restore', async () => {
  const owner = {accountId:'fixture'}
  const broken = code => async () => { throw Object.assign(new Error(), {code}) }
  const deps = {exists:async()=>false, originalId:broken('CORRUPT'), checkpoint:()=>assert.fail()}
  const expected = await chooseProfile(owner,{...deps,originalId:async()=>null})
  assert.match(expected.options.slot,/^[a-f0-9]{64}$/)
  assert.equal(expected.saved,false)
  assert.deepEqual(await chooseProfile(owner,deps),expected)
  assert.deepEqual(await chooseProfile(owner,{...deps,exists:async()=>true}),{...expected,saved:true})
  await assert.rejects(chooseProfile(owner,{...deps,originalId:broken('STORAGE')}),{code:'STORAGE'})
  await assert.rejects(chooseProfile(owner,{...deps,exists:broken('CORRUPT')}),{code:'CORRUPT'})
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

test('offline selectors contain no account details and logout only pauses the selected shortcut',async t=>{
  const {knownSlots,signedOut,signOut,lockMinutes,setLockMinutes}=await import('../src/profiles.mjs')
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage})
  const data=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)
  }})
  const a={slot:'a'.repeat(64)},b={slot:'b'.repeat(64)}
  rememberProfile(a); rememberProfile(b); rememberProfile(a)
  assert.deepEqual(knownSlots(),[a.slot,b.slot])
  signOut(a)
  assert.ok(signedOut(a))
  assert.equal(signedOut(b),false)
  rememberProfile(a)
  assert.equal(signedOut(a),false)
  assert.equal(lockMinutes(),5)
  assert.equal(setLockMinutes(1),true)
  assert.equal(setLockMinutes(0),false)
  assert.equal(lockMinutes(),1)
})

test('passkeys require positive browser state and logout works even at quota',async t=>{
  const {signedOut,signOut}=await import('../src/profiles.mjs')
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage})
  const data=new Map()
  let full=false
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(full)throw Error();data.set(k,v)},removeItem:k=>data.delete(k)
  }})
  const account={slot:'c'.repeat(64)}
  assert.equal(signedOut(account),true)
  rememberProfile(account)
  assert.equal(signedOut(account),false)
  full=true
  assert.equal(signOut(account),true)
  const reload=await import('../src/profiles.mjs?reload')
  assert.equal(reload.signedOut(account),true)
})
