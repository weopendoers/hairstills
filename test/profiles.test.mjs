import assert from 'node:assert/strict'
import test from 'node:test'
import {chooseProfile,driveTarget,preferDriveTarget,previousProfile,rememberProfile,savedJournals,syncedText} from '../src/profiles.mjs'
import {accountSlot,journalSlot,recoverySlot,vaultDatabase} from '../src/accounts.mjs'

const journal = '1a'.repeat(16)
const different = '2b'.repeat(16)
const owner = {accountId:'fixture-owner'}
function journals() {
  const headers = new Map()
  const links = new Map()
  return {headers, links,
    exists:async ({slot}) => headers.has(slot),
    originalId:async ({slot}={}) => headers.get(slot) ?? null,
    checkpoint:id => ({read:async () => links.get(id)}),
  }
}

test('Drive selection reuses the matching journal and never replaces an unrelated journal',async()=>{
  const deps = journals()
  const primary = {slot:await accountSlot(owner.accountId)}
  const dedicated = {slot:await journalSlot(owner.accountId,journal)}
  const select = () => driveTarget(owner.accountId,journal,deps)
  assert.deepEqual(await select(),primary)
  deps.headers.set(primary.slot,different)
  assert.deepEqual(await select(),dedicated)
  assert.notEqual(dedicated.slot,await recoverySlot(owner.accountId))
  assert.notEqual(dedicated.slot,await journalSlot('another',journal))
  assert.notEqual(dedicated.slot,await journalSlot(owner.accountId,different))
  deps.headers.set(dedicated.slot,different)
  await assert.rejects(select(),{code:'DRIVE_TARGET'})
  deps.headers.set(dedicated.slot,journal)
  deps.headers.delete(primary.slot)
  assert.deepEqual(await select(),dedicated)
  deps.headers.set(primary.slot,journal)
  assert.deepEqual(await select(),primary)
  await assert.rejects(driveTarget(owner.accountId,null,deps),{code:'DRIVE_TARGET'})
  await assert.rejects(driveTarget(owner.accountId,journal,{...deps,originalId:async()=>{throw Error('Busy')}}),/Busy/)
})

test('a linked recovery copy prevents another Drive writer, even when sync is paused',async()=>{
  const deps = journals()
  const select = () => driveTarget(owner.accountId,journal,deps)
  const recovery = {slot:await recoverySlot(owner.accountId)}
  const primary = {slot:await accountSlot(owner.accountId)}
  const link = vaultDatabase(recovery) + ':' + journal
  deps.headers.set(recovery.slot,journal)
  assert.deepEqual(await select(),primary)
  for (const enabled of [true,false]) {
    deps.links.set(link,{...owner,enabled})
    await assert.rejects(select(),{code:'DRIVE_TARGET',message:/Open recovered copy/})
  }
  deps.headers.set(primary.slot,journal)
  await assert.rejects(select(),{code:'DRIVE_TARGET',message:/Open recovered copy/})
  deps.links.set(link,{accountId:'another'})
  await assert.rejects(select(),{code:'DRIVE_TARGET',message:/Google account/})
  deps.headers.set(recovery.slot,different)
  assert.deepEqual(await select(),primary)
})

test('a linked dedicated journal takes precedence over an unlinked primary copy',async()=>{
  const deps = journals()
  const primary = {slot:await accountSlot(owner.accountId)}
  const dedicated = {slot:await journalSlot(owner.accountId,journal)}
  const link = vaultDatabase(dedicated) + ':' + journal
  const select = () => driveTarget(owner.accountId,journal,deps)
  deps.headers.set(dedicated.slot,journal)
  deps.links.set(link,{...owner,enabled:false})
  assert.deepEqual(await select(),dedicated)
  deps.headers.set(primary.slot,journal)
  assert.deepEqual(await select(),dedicated)
  deps.links.set(link,{accountId:'another'})
  await assert.rejects(select(),{code:'DRIVE_TARGET',message:/Google account/})
  deps.links.set(vaultDatabase(primary) + ':' + journal,owner)
  assert.deepEqual(await select(),primary)
})

test('a browser journal with the same ID requires a matching account link before reuse',async()=>{
  const deps = journals()
  deps.headers.set(undefined,journal)
  const select = () => driveTarget(owner.accountId,journal,deps)
  await assert.rejects(select(),{code:'DRIVE_TARGET'})
  deps.links.set(journal,{accountId:'another'})
  await assert.rejects(select(),{code:'DRIVE_TARGET'})
  deps.links.set(journal,{...owner,enabled:false})
  assert.deepEqual(await select(),{})
  deps.headers.set(await accountSlot(owner.accountId),different)
  assert.deepEqual(await select(),{})
})

test('Google sign-in verifies opaque preferences against the account and saved journal',async t=>{
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage})
  const data=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)
  }})
  const deps = journals()
  const primary = {slot:await accountSlot(owner.accountId)}
  const dedicated = {slot:await journalSlot(owner.accountId,journal)}
  deps.headers.set(primary.slot,different)
  deps.headers.set(dedicated.slot,journal)
  const pick = async () => (await chooseProfile(owner,deps)).options
  assert.ok(await preferDriveTarget(owner.accountId,journal,dedicated))
  assert.deepEqual(await pick(),dedicated)
  assert.doesNotMatch(JSON.stringify([...data]),new RegExp(owner.accountId+'|'+journal))
  assert.equal((await chooseProfile({accountId:'another'},deps)).saved,false)
  deps.headers.set(dedicated.slot,different)
  assert.deepEqual(await pick(),primary)
  deps.headers.delete(dedicated.slot)
  assert.deepEqual(await pick(),primary)
  const wrong = {slot:await journalSlot('another',journal)}
  assert.equal(await preferDriveTarget(owner.accountId,journal,wrong),false)
  data.set([...data.keys()][0],wrong.slot)
  deps.headers.set(wrong.slot,journal)
  assert.deepEqual(await pick(),primary)
  deps.headers.set(undefined,journal)
  assert.ok(await preferDriveTarget(owner.accountId,journal,{}))
  assert.deepEqual(await pick(),primary)
  deps.links.set(journal,owner)
  assert.deepEqual(await pick(),{})
  assert.ok(await preferDriveTarget(owner.accountId,different,primary))
  assert.deepEqual(await pick(),primary)
  assert.equal(data.size,0)
})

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
  const {knownSlots,signedOut,signOut}=await import('../src/profiles.mjs')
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
})

test('the lock choice defaults to 2 minutes, keeps a saved choice and never guesses Never',async t=>{
  const {lockMinutes,lockChoice,lockDelay,setLockChoice,onLockChoice}=await import('../src/profiles.mjs')
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage})
  const key='hair-stills-lock-minutes',data=new Map()
  let refused=false
  const fail=()=>{if(refused)throw Error('Simulated storage failure')}
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>{fail();return data.get(k)??null},setItem:(k,v)=>{fail();data.set(k,v)}
  }})
  assert.deepEqual(lockChoice(),{never:false,minutes:2})
  assert.equal(lockDelay(),120000)
  for(const minutes of [1,5,15,1440]){
    data.set(key,String(minutes))
    assert.deepEqual(lockChoice(),{never:false,minutes})
    assert.equal(lockDelay(),minutes*60000)
  }
  // Browsers fire a longer timer at once.
  assert.ok(lockDelay()<2**31)
  for(const unknown of ['','0','-1','1441','2.5','99999999999','NaN','Infinity','Never','never','never 0','null','1e9','{}']){
    data.set(key,unknown)
    assert.equal(lockDelay(),120000,unknown)
  }
  for(const text of ['','0','00','-5','2.5','2,5','1e2','1441','abc','5 min'])assert.equal(lockMinutes(text),null,text)
  assert.deepEqual(['1','015','1440'].map(lockMinutes),[1,15,1440])
  assert.equal(setLockChoice({never:true,minutes:15}),true)
  assert.equal(lockDelay(),Infinity)
  for(const minutes of [0,1.5,1441,Infinity,undefined,'5'])assert.equal(setLockChoice({minutes}),false)
  assert.deepEqual(lockChoice(),{never:true,minutes:15})
  refused=true
  assert.equal(lockDelay(),120000)
  assert.equal(setLockChoice({never:true,minutes:2}),false)
  const tab=new EventTarget()
  let changed=0
  onLockChoice(()=>changed++,tab)
  for(const name of [key,null,'other'])tab.dispatchEvent(Object.assign(new Event('storage'),{key:name}))
  assert.equal(changed,2)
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

test('other saved journals are told apart by account, this browser and the last sync, never by a number',async t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage})
  const [a,b,gone]=['a','b','c'].map(letter=>letter.repeat(64))
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify([a,b,gone])}})
  const links=new Map([[vaultDatabase({slot:a})+':'+journal,{accountId:owner.accountId,lastSynced:Date.UTC(2026,11,20,12)}]])
  const headers=new Map([[undefined,different],[a,journal],[b,journal]])
  const deps={
    exists:async options=>headers.has(options.slot),
    originalId:async options=>{if(options.slot===b)throw Error('Damaged header');return headers.get(options.slot)},
    checkpoint:id=>({read:async()=>links.get(id)}),
  }
  const found=await savedJournals({slot:gone},null,deps)
  assert.deepEqual(found.map(({name})=>name),['This browser','Google Drive','Google Drive'])
  assert.equal(found[0].detail,'No account')
  assert.match(found[1].detail,/^Last synced Dec 20/)
  assert.doesNotMatch(found[1].detail,/:/)
  assert.equal(found[2].detail,'Saved here. Sync is off.')
  // Two journals synced on one day need the time to be told apart.
  const both=key=>links.set(vaultDatabase({slot:key})+':'+journal,{accountId:owner.accountId,lastSynced:Date.UTC(2026,11,20,key===a?12:13)})
  both(a);both(b)
  const same=await savedJournals({slot:gone},null,{...deps,originalId:async options=>headers.get(options.slot)})
  assert.match(same[1].detail,/^Last synced Dec 20.*:00/)
  assert.notEqual(same[1].detail,same[2].detail)
  assert.equal(syncedText({lastSynced:null}),'Not synced yet')
  assert.equal(syncedText({lastSynced:new Date(2025,11,24,12).getTime()},false,new Date(2026,0,2)),'Last synced Dec 24, 2025')
  const connected=await savedJournals({},{accountId:owner.accountId,email:'robin@example.com'},deps)
  assert.deepEqual(connected.map(({name})=>name),['robin@example.com','Google Drive'])
  assert.deepEqual(await savedJournals({},null,{...deps,exists:async options=>!options.slot}),[])
})
