import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {APP_VERSION,createAppUpdates,updateBlock} from '../src/update.mjs'

class Worker extends EventTarget {
  constructor(state='installed') {
    super()
    this.state=state
    this.requests=[]
  }
  postMessage(message,[port]) {
    this.requests.push({message,port})
  }
  transition(state) {
    this.state=state
    this.dispatchEvent(new Event('statechange'))
  }
}

function fixture(t,{controlled=true}={}) {
  const active=new Worker('activated')
  const waiting=new Worker()
  const registration=Object.assign(new EventTarget(),{
    active,waiting,checks:0,
    async update(){this.checks++},
  })
  const workers=Object.assign(new EventTarget(),{
    controller:controlled?active:null,
    async register(url,options) {
      assert.equal(url,'./sw.js')
      assert.deepEqual(options,{updateViaCache:'none'})
      return registration
    },
  })
  let block='',time=0,reloads=0,state,receive
  const update=createAppUpdates({workers,blocked:()=>block,publish(next){
    state=next
    receive?.(next)
    receive=null
  },reload:()=>reloads++,now:()=>time})
  t.after(()=>{
    waiting.transition('redundant')
    for(const {port} of waiting.requests)port.close()
  })
  return {
    state:()=>state,reloads:()=>reloads,registration,waiting,update,
    nextReport:()=>new Promise(resolve=>receive=resolve),
    block:text=>block=text,
    advance:milliseconds=>time+=milliseconds,
    control(worker){
      registration.waiting=null
      registration.active=worker
      workers.controller=worker
      workers.dispatchEvent(new Event('controllerchange'))
    },
  }
}

test('package and visible release version agree',async()=>{
  const metadata=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'))
  assert.equal(metadata.version,APP_VERSION)
})

test('protects capture, AI, sync, transfers, passwords and pending writes',()=>{
  for(const page of ['capture','ai','drive','sync','compare','insights'])assert.ok(updateBlock({page}))
  for(const key of ['draft','saving','signingIn','dialogOpen','syncing','demo','entering'])assert.ok(updateBlock({page:'settings',[key]:true}))
  assert.equal(updateBlock({page:'journal'}),'')
  assert.equal(updateBlock({page:'settings'}),'')
  assert.equal(updateBlock({}),'')
})

test('Later hides this worker and a manual check brings it back',async t=>{
  const {state,registration,waiting,update,reloads}=fixture(t)
  await update.check()
  assert.equal(state().offlineReady,true)
  assert.equal(state().visible,true)
  assert.equal(reloads(),0)
  update.later()
  await update.check()
  assert.equal(state().visible,false)
  assert.equal(state().ready,true)
  await update.check({manual:true})
  assert.equal(state().visible,true)
  assert.equal(registration.checks,0)
  assert.equal(waiting.requests.length,0)
})

test('automatic checks are throttled and manual checks run immediately',async t=>{
  const {state,registration,advance,update,waiting}=fixture(t)
  registration.waiting=null
  await update.check()
  assert.equal(registration.checks,1)
  assert.match(state().status,/up to date/)
  await update.check()
  assert.equal(registration.checks,1)
  await update.check({manual:true})
  assert.equal(registration.checks,2)
  advance(60*60*1000)
  await update.check()
  assert.equal(registration.checks,3)
  registration.installing=waiting
  waiting.state='installing'
  registration.dispatchEvent(new Event('updatefound'))
  registration.installing=null
  registration.waiting=waiting
  waiting.transition('installed')
  assert.equal(state().visible,true)
})

test('blocks an active edit, handles another tab and reloads once on explicit activation',{timeout:1000},async t=>{
  const {state,waiting,update,control,reloads,block,nextReport}=fixture(t)
  await update.check()
  block('Finish the draft first.')
  update.updateNow()
  assert.equal(waiting.requests.length,0)
  assert.equal(state().status,'Finish the draft first.')

  block('')
  update.updateNow()
  assert.deepEqual(waiting.requests[0].message,{type:'hair-stills-activate'})
  assert.equal(state().applying,true)
  update.updateNow()
  assert.equal(waiting.requests.length,1)
  const replied=nextReport()
  waiting.requests[0].port.postMessage('other-tabs')
  await replied
  assert.match(state().status,/Close other Hair Stills tabs/)
  assert.equal(reloads(),0)

  update.updateNow()
  waiting.transition('activated')
  assert.equal(reloads(),0)
  control(waiting)
  control(waiting)
  assert.equal(reloads(),1)
})

test('never automatically reloads on an external activation or a late busy state',async t=>{
  const local=fixture(t)
  await local.update.check()
  local.update.updateNow()
  local.block('Wait for journal sync to finish.')
  local.control(local.waiting)
  assert.equal(local.reloads(),0)
  assert.match(local.state().status,/sync to finish/)
  local.block('')
  local.update.updateNow()
  assert.equal(local.reloads(),1)

  const external=fixture(t)
  await external.update.check()
  external.update.later()
  external.control(external.waiting)
  assert.equal(external.reloads(),0)
  assert.equal(external.state().visible,true)
  external.update.updateNow()
  assert.equal(external.reloads(),1)
})

test('can update an uncontrolled window and backs out if the worker is replaced',async t=>{
  const displaced=fixture(t)
  await displaced.update.check()
  displaced.update.updateNow()
  displaced.waiting.transition('redundant')
  assert.equal(displaced.state().applying,false)
  assert.equal(displaced.reloads(),0)

  const {waiting,registration,update,reloads}=fixture(t,{controlled:false})
  await update.check()
  update.updateNow()
  registration.waiting=null
  registration.active=waiting
  waiting.transition('activated')
  assert.equal(reloads(),1)
})

test('offers a reload after passive activation while the page is uncontrolled',async t=>{
  const {waiting,registration,update,reloads,state}=fixture(t,{controlled:false})
  await update.check()
  update.later()
  registration.waiting=null
  registration.active=waiting
  waiting.transition('activated')
  assert.equal(state().visible,true)
  assert.equal(reloads(),0)
  update.later()
  assert.equal(state().visible,false)
  await update.check({manual:true})
  update.updateNow()
  assert.equal(reloads(),1)
})
