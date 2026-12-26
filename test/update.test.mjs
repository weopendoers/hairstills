import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {APP_VERSION,createAppUpdates,updateBlock} from '../src/update.mjs'

const current={id:'a'.repeat(64),version:APP_VERSION}
const offered={id:'b'.repeat(64),version:APP_VERSION}

class Worker extends EventTarget {
  constructor(state='installed') {
    super()
    this.state=state
    this.info={current,offered:state==='activated'?current:offered,offlineReady:true}
    this.requests=[]
    this.cancelled=[]
  }
  postMessage(message,[port]=[]) {
    if(message.type==='hair-stills-cancel')return this.cancelled.push(message.attempt)
    if(['hair-stills-status','hair-stills-verify'].includes(message.type)){
      port.postMessage(this.info)
      port.close()
    }else this.requests.push({message,port})
  }
  transition(state) {
    this.state=state
    this.dispatchEvent(new Event('statechange'))
  }
}

function fixture(t,{controlled=true,storage}={}) {
  const active=new Worker('activated')
  const waiting=new Worker()
  const registration=Object.assign(new EventTarget(),{
    scope:'https://fixture.invalid/',active,waiting,checks:0,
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
  const reloaded=Promise.withResolvers()
  const page={location:{href:registration.scope+'?display=installed'},history:{
    replaceState(state,title,url){page.location.href=url.href},
  }}
  const update=createAppUpdates({workers,storage,page,blocked:()=>block,publish(next){
    state=next
    receive?.(next)
    receive=null
  },reload(){reloads++;reloaded.resolve()},now:()=>time})
  t.after(()=>{
    waiting.transition('redundant')
    for(const {port} of waiting.requests)port.close()
  })
  return {
    state:()=>state,reloads:()=>reloads,reloaded:reloaded.promise,page,registration,waiting,update,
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
  assert.equal(registration.checks,2)
  assert.equal(waiting.requests.length,0)
})

test('automatic checks are throttled and manual checks run immediately',async t=>{
  const {state,registration,advance,update,waiting,nextReport}=fixture(t)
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
  const shown=nextReport()
  waiting.transition('installed')
  await shown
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
  const {attempt}=waiting.requests[0].message
  assert.match(attempt,/^[a-f0-9-]{36}$/)
  assert.deepEqual(waiting.requests[0].message,{type:'hair-stills-activate',id:offered.id,attempt})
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
  assert.deepEqual(local.waiting.cancelled,[local.waiting.requests[0].message.attempt])
  local.update.skip()
  assert.doesNotMatch(local.page.location.href,/hs-switch/)
  assert.equal(local.state().skipped,true)
  local.block('')
  local.update.updateNow()
  local.waiting.requests.at(-1).port.postMessage('reload')
  await local.reloaded
  assert.equal(local.reloads(),1)
  const url=new URL(local.page.location.href)
  assert.equal(url.searchParams.get('display'),'installed')
  assert.equal(url.searchParams.get('hs-switch'),local.waiting.requests.at(-1).message.attempt)
  assert.notEqual(local.waiting.requests.at(-1).message.attempt,local.waiting.cancelled[0])

  const external=fixture(t)
  await external.update.check()
  external.update.later()
  const changed=external.nextReport()
  external.control(external.waiting)
  await changed
  assert.equal(external.reloads(),0)
  assert.equal(external.state().visible,false)
  await external.update.check({manual:true})
  assert.equal(external.state().visible,true)
  external.update.updateNow()
  external.waiting.requests.at(-1).port.postMessage('reload')
  await external.reloaded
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
  const {waiting,registration,update,reloads,reloaded,state,nextReport}=fixture(t,{controlled:false})
  await update.check()
  update.later()
  registration.waiting=null
  registration.active=waiting
  const displayed=nextReport()
  waiting.transition('activated')
  await displayed
  assert.equal(state().ready,true)
  assert.equal(reloads(),0)
  assert.equal(state().visible,false)
  await update.check({manual:true})
  update.updateNow()
  waiting.requests.at(-1).port.postMessage('reload')
  await reloaded
  assert.equal(reloads(),1)
})

test('reminders follow a specific build across launches and skip does not suppress the next build',async t=>{
  let stored
  const storage={
    setItem(key,value){stored=value},getItem(){return stored},removeItem(){stored=null},
  }
  const first=fixture(t,{storage})
  await first.update.check()
  first.update.later()
  const reopened=fixture(t,{storage})
  await reopened.update.check()
  assert.equal(reopened.state().visible,false)
  reopened.advance(24*60*60*1000)
  await reopened.update.check()
  assert.equal(reopened.state().visible,true)
  reopened.update.skip()
  const skipped=fixture(t,{storage})
  await skipped.update.check()
  assert.equal(skipped.state().skipped,true)
  assert.equal(skipped.state().visible,false)
  skipped.waiting.info.offered={...offered,id:'d'.repeat(64)}
  skipped.advance(60*60*1000)
  await skipped.update.check()
  assert.equal(skipped.state().visible,true)
  assert.equal(skipped.state().skipped,false)
})

test('an active worker alone does not prove readiness and verification can repair files',async t=>{
  const {waiting,update,state,registration}=fixture(t)
  waiting.info.offlineReady=false
  await update.check()
  assert.equal(state().offlineReady,false)
  assert.match(state().status,/repair/)
  waiting.info.offlineReady=true
  await update.verify()
  assert.equal(state().offlineReady,true)
  assert.equal(registration.checks,1)
  assert.match(state().status,/verified/)
})

test('chat, pending tasks and late drafts block rollback as well as activation',async t=>{
  for(const name of ['chatDraft','chatBusy','unsavedReport','activeTask'])assert.ok(updateBlock({page:'settings',[name]:true}))
  assert.ok(updateBlock({page:'chat'}))
  const {registration,waiting,update,reloads,block,state,nextReport}=fixture(t)
  const previous={id:'c'.repeat(64),version:APP_VERSION}
  waiting.info.previous=previous
  await update.check()
  block(updateBlock({chatDraft:true}))
  update.rollback()
  assert.equal(registration.active.requests.length,0)
  block('')
  update.rollback()
  const {message,port}=registration.active.requests[0]
  assert.deepEqual(message,{type:'hair-stills-rollback',id:previous.id,attempt:message.attempt})
  const reported=nextReport()
  block(updateBlock({chatBusy:true}))
  port.postMessage('reload')
  await reported
  assert.match(state().status,/chat reply/)
  assert.equal(reloads(),0)
  port.close()
})

test('timeout, skip and later revoke their own attempt without marking the page for a switch',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for(const action of ['timeout','skip','later']){
    const {waiting,update,state,page,reloads,control}=fixture(t)
    await update.check()
    update.updateNow()
    const {message,port}=waiting.requests[0]
    if(action==='timeout')t.mock.timers.tick(12001)
    else update[action]()
    assert.deepEqual(waiting.cancelled,[message.attempt])
    assert.equal(state().applying,false)
    assert.doesNotMatch(page.location.href,/hs-switch/)
    port.postMessage('reload')
    control(waiting)
    assert.equal(reloads(),0)
  }
})

test('a damaged predecessor stays hidden until verification reports a successful repair',async t=>{
  const {waiting,update,state}=fixture(t)
  waiting.info.previous={id:'c'.repeat(64),version:APP_VERSION}
  waiting.info.previousReady=false
  await update.verify()
  assert.equal(state().previous,undefined)
  assert.match(state().status,/previous build is unavailable/)
  assert.equal(state().ready,true)
  waiting.info.previousReady=true
  await update.verify()
  assert.equal(state().previous.id,waiting.info.previous.id)
  assert.match(state().status,/verified/)
})

test('after rollback the same build never appears twice as a switching target', async t=>{
  const {waiting,update,state}=fixture(t)
  waiting.info.previous=waiting.info.offered
  await update.verify()
  assert.equal(state().previous,undefined)
  assert.equal(state().pending.id,waiting.info.offered.id)
})

test('a draft warning follows the active task, clears after saving and never activates an update', async t => {
  const {state,waiting,update,block,reloads}=fixture(t)
  await update.check()
  const ready=state().status
  block(updateBlock({draft:true}))
  update.updateNow()
  assert.match(state().status,/draft/)
  block(updateBlock({saving:true}))
  update.refreshBlock()
  assert.match(state().status,/save/)
  block(updateBlock({syncing:true}))
  update.refreshBlock()
  assert.match(state().status,/journal sync/)
  block('')
  update.refreshBlock()
  assert.equal(state().status,ready)
  assert.equal(state().visible,true)
  assert.equal(waiting.requests.length,0)
  assert.equal(reloads(),0)
})

test('a temporary block never replaces a worker failure or leaves a cancelled attempt applying', async t => {
  const {state,waiting,update,block,nextReport,reloads}=fixture(t)
  await update.check()
  update.updateNow()
  const replied=nextReport()
  waiting.requests[0].port.postMessage('other-tabs')
  await replied
  const failure=state().status
  assert.match(failure,/Close other/)
  block('Finish the draft first.')
  update.updateNow()
  block('')
  update.refreshBlock()
  assert.equal(state().status,failure)
  update.updateNow()
  const cancelled=nextReport()
  block('Finish a new draft.')
  waiting.requests.at(-1).port.postMessage('reload')
  await cancelled
  assert.equal(state().applying,false)
  assert.equal(state().status,'Finish a new draft.')
  block('')
  update.refreshBlock()
  assert.doesNotMatch(state().status,/Applying|draft/)
  assert.equal(reloads(),0)
  assert.equal(waiting.requests.length,2)
})

test('offers a version after 0.x and tells the worker that this page can read it', async t => {
  const app = fixture(t)
  const asked = []
  const { postMessage } = app.waiting
  app.waiting.postMessage = function (message, ports) {
    asked.push(message)
    postMessage.call(this, message, ports)
  }
  app.waiting.info = { current: { ...current, version: '0.21.1' }, offered: { ...offered, version: '1.0.0' }, offlineReady: true }
  await app.update.start()
  assert.equal(app.state().pending.version, '1.0.0')
  assert.equal(asked[0].anyVersion, true)
})
