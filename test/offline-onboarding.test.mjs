import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'
import {emptyJournal} from '../src/shared.mjs'

const appURL=new URL('../src/app.mjs',import.meta.url)
const index=await readFile(new URL('../src/index.html',import.meta.url),'utf8')

class Element {
  children=[]
  textContent=''
  value=''
  markup=''
  hidden=false

  set innerHTML(markup){
    this.markup=markup
    this.children=Array.from(markup.matchAll(/<[a-z][^>]+\sid="([^"]+)"[^>]*>/gi),match=>{
      const child=new Element()
      child.id=match[1]
      return child
    })
  }

  append(...children){this.children.push(...children)}
  get firstElementChild(){return this.children[0]}
  get lastElementChild(){return this.children.at(-1)}
  replaceChildren(){this.innerHTML=''}
  querySelectorAll(){return []}
  querySelector(){return new Element()}
  setAttribute(){}
  focus(){}

  find(id){
    if(this.id===id)return this
    for(const child of this.children){
      const match=child.find(id)
      if(match)return match
    }
  }
}

async function fixture(t,{configured,existing=false,linked=false,install,wrongPassword=false}){
  const root=new Element()
  root.innerHTML=index
  const get=id=>root.find(id)
  const doc=Object.assign(new EventTarget(),{getElementById:get,createElement:()=>new Element()})
  const win=Object.assign(new EventTarget(),{scrollTo(){},setInterval(){}})
  const nav={onLine:!linked}
  let openedGoogle=0,openedSync=0,unlockCount=0,changeCount=0,account,googleFlow
  const subscriptions=new Set()
  let storage={enabled:linked,result:{kind:linked?'reconnect':'off'}}
  const appFixture={
    exists:async()=>existing,
    restore:async()=>{await install();existing=true;return {close(){},journal:emptyJournal()}},
    unlock:async()=>{
      unlockCount++
      if(wrongPassword)throw Object.assign(new Error('Check your password.'),{code:'AUTH'})
      return {journal:emptyJournal()}
    },
    createJournalSync({drive,onRemoteChange}){
      appFixture.pull=onRemoteChange
      account=drive
      return {
        changed:()=>changeCount++,busy:()=>false,mountStatus(){},close(){},
        read:()=>storage,
        subscribe(callback,signal){
          subscriptions.add(callback)
          signal?.addEventListener('abort',()=>subscriptions.delete(callback),{once:true})
          callback()
        },
      }
    },
    mountGoogleStart(root,options){openedGoogle++;googleFlow=options},
    mountSync(){openedSync++},
  }
  for(const [key,value] of Object.entries({document:doc,window:win,navigator:nav,BroadcastChannel:undefined,appFixture})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true,writable:true})
    t.after(()=>{
      if(previous)Object.defineProperty(globalThis,key,previous)
      else delete globalThis[key]
    })
  }

  const modules={
    './access.mjs':'export function mountPassword(root){root.textContent="Password";return ()=>{}}',
    './config.mjs':`export const GOOGLE_CLIENT_ID = ${JSON.stringify(configured?'fixture-client':'')}`,
    './vault.mjs':'export const {exists,unlock,restore}=globalThis.appFixture; export const create=()=>{}',
    './sample.mjs':'export const study=()=>{},sample=()=>{}',
    './sync.mjs':'export const {createJournalSync,mountSync,mountGoogleStart}=globalThis.appFixture',
  }
  const hooks=registerHooks({resolve(specifier,context,next){
    if(context.parentURL?.startsWith(appURL.href+'?')&&Object.hasOwn(modules,specifier)){
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(modules[specifier]+'\n// '+context.parentURL)}
    }
    return next(specifier,context)
  }})
  t.after(()=>hooks.deregister())
  await import(appURL.href+'?fixture='+encodeURIComponent(t.name))
  await setImmediate()

  return {
    get,
    google:()=>googleFlow,
    pull:()=>appFixture.pull(),
    main:()=>get('main').markup,
    counts:()=>({openedGoogle,openedSync,unlockCount,changeCount}),
    connection:()=>account?.connection,
    async unlock(){
      get('password').value='fictional password'
      get('auth').onsubmit({preventDefault(){}})
      await setImmediate()
    },
    openFromGoogle(connection,close){
      storage={enabled:true,result:{kind:'waiting'}}
      googleFlow.onOpen({journal:emptyJournal(),close},connection)
    },
    connect(email){
      nav.onLine=true
      account.connection={email}
      storage={enabled:true,result:{kind:'synced'}}
      for(const render of subscriptions)render()
    },
  }
}

test('publisher credits open the OpenDoers homepage independently of the journal control',async t=>{
  const app=await fixture(t,{configured:true})
  const assertCredit=()=>{
    const header=app.get('bar').markup
    assert.match(header,/<\/button><a class="hm-byline" href="https:\/\/weopendoers\.org\/" target="_blank" rel="noopener noreferrer" aria-label="by OpenDoers"/)
    assert.doesNotMatch(header,/<a class="hm-byline"[^>]*data-page/)
  }
  assertCredit()
  app.get('google').onclick()
  app.openFromGoogle({email:'test@example.invalid',accountId:'fixture'})
  assertCredit()
  const css=await readFile(new URL('../src/style.css',import.meta.url),'utf8')
  assert.match(css,/\.hm-byline\s*\{\s*text-decoration:\s*none/)
  assert.doesNotMatch(css,/\.hm-byline[^{}]*::after/)
  for(const file of ['index.html','privacy.html']){
    const html=await readFile(new URL('../src/'+file,import.meta.url),'utf8')
    assert.ok(html.includes('<a class="hm-byline" href="https://weopendoers.org/" target="_blank" rel="noopener noreferrer">by OpenDoers</a>'))
  }
})

test('configured onboarding offers Google first, with local, sample and backup routes',async t=>{
  const app=await fixture(t,{configured:true})
  assert.match(index,/<title>Hair Stills · Photo journal<\/title>/)
  assert.match(index,/<link rel="icon" type="image\/svg\+xml" href="\.\/hair-stills-icon\.svg">/)
  assert.match(app.get('bar').markup,/<button class="hm-brand" data-page="overview"><img src="\.\/hair-stills-header\.svg"[^>]*alt="Hair Stills"><\/button>/)
  assert.match(app.main(),/<button class="primary" id="google">Continue with Google<\/button><button id="start">This browser only/)
  assert.match(app.main(),/Drive stores an encrypted copy/)
  assert.ok(app.get('sample'))
  app.get('restore').onclick()
  assert.ok(app.get('file'))
  app.get('back').onclick()
  app.get('start').onclick()
  assert.match(app.main(),/Your journal stays encrypted in this browser/)
  app.get('back').onclick()
  assert.equal(app.counts().openedGoogle,0)
  app.get('google').onclick()
  assert.equal(app.counts().openedGoogle,1)
  assert.doesNotMatch(app.get('bar').markup,/Local journal/)
  const connection={email:'sample@example.invalid'}
  app.openFromGoogle(connection)
  assert.equal(app.connection(),connection)
  assert.equal(app.get('storage-mode').textContent,'Google Drive · sample@example.invalid')
})

test('unconfigured onboarding explains Drive availability and opens local setup',async t=>{
  const app=await fixture(t,{configured:false})
  assert.match(app.main(),/Google Drive is unavailable/)
  assert.equal(app.get('google'),undefined)
  app.get('start').onclick()
  assert.match(app.main(),/Create your journal/)
  assert.equal(app.counts().openedGoogle,0)
})

test('returning browser-only users unlock locally and can opt in from Journal',async t=>{
  const app=await fixture(t,{configured:true,existing:true})
  assert.match(app.main(),/unlock it offline/)
  await app.unlock()
  assert.equal(app.get('storage-mode').textContent,'This browser only')
  assert.equal(app.get('cloud').textContent,'Set up Drive sync')
  assert.deepEqual(app.counts(),{openedGoogle:0,openedSync:0,unlockCount:1,changeCount:0})
  app.get('cloud').onclick()
  assert.equal(app.counts().openedSync,1)
  assert.equal(app.counts().changeCount,0)
})

test('a linked journal opens offline and updates the account label when reconnected',async t=>{
  const app=await fixture(t,{configured:true,existing:true,linked:true})
  await app.unlock()
  assert.equal(app.get('global-sync-label').textContent,'Reconnect')
  assert.equal(app.get('storage-mode').textContent,'Google Drive · Sync paused')
  assert.equal(app.get('cloud').textContent,'Reconnect Google Drive')
  assert.equal(app.counts().openedGoogle,0)
  app.connect('sample@example.invalid')
  assert.equal(app.get('global-sync-label').textContent,'Synced')
  assert.equal(app.get('storage-mode').textContent,'Google Drive · sample@example.invalid')
  assert.equal(app.get('cloud').textContent,'Manage Drive sync')
})

test('a remote pull refreshes an idle home but keeps active views and pending interactions',async t=>{
  const app=await fixture(t,{configured:true,existing:true,linked:true})
  await app.unlock()
  const main=app.get('main')
  document.activeElement=main
  window.scrollY=0
  const first=app.get('new')
  app.pull()
  const second=app.get('new')
  assert.notEqual(first,second)
  assert.equal(app.get('journal-change').hidden,true)
  for(const [target,key,value] of [
    [document,'activeElement',second],[window,'scrollY',50],[app.get('message'),'open',true],
    [main,'querySelectorAll',()=>[{}]],[document,'getSelection',()=>({isCollapsed:false})],
    [document,'hidden',true],
  ]){
    const was=target[key]
    target[key]=value
    app.pull()
    assert.equal(app.get('new'),second)
    assert.equal(app.get('journal-change').hidden,false)
    target[key]=was
  }
  document.dispatchEvent(new Event('visibilitychange'))
  assert.notEqual(app.get('new'),second)
  assert.equal(app.get('journal-change').hidden,true)
  app.get('cloud').onclick()
  app.pull()
  assert.equal(app.counts().openedSync,1)
  assert.equal(app.get('journal-change').hidden,false)
})

test('pagehide leaves setup and discards a late Google journal',async t=>{
  const app=await fixture(t,{configured:true})
  app.get('start').onclick()
  assert.ok(app.get('setup-password'))
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(app.get('setup-password'),undefined)
  app.get('google').onclick()
  window.dispatchEvent(new Event('pagehide'))
  let closed=false
  app.openFromGoogle({accountId:'fictitious'},()=>{closed=true})
  assert.equal(closed,true)
  assert.ok(app.get('start'))
  assert.equal(app.connection(),undefined)
})

test('a late restore after pagehide returns to unlock without opening the journal',async t=>{
  const barrier=Promise.withResolvers()
  const app=await fixture(t,{configured:true,install:()=>barrier.promise})
  app.get('restore').onclick()
  app.get('file').files=[new Blob(['fixture'])]
  app.get('password').value='fictional password'
  app.get('auth').onsubmit({preventDefault(){}})
  window.dispatchEvent(new Event('pagehide'))
  window.dispatchEvent(new Event('pageshow'))
  await setImmediate()
  assert.ok(app.get('start'))
  barrier.resolve()
  await setImmediate()
  assert.ok(app.get('password'))
  assert.equal(app.get('start'),undefined)
  assert.equal(app.get('password').value,'')
  assert.equal(app.counts().unlockCount,0)
})

test('a local password mismatch after Google sign-in offers Drive without another sign-in or write',async t=>{
  const app=await fixture(t,{configured:true,existing:true,wrongPassword:true})
  const connection={accountId:'fixture',email:'fixture@example.invalid',expires:Date.now()+60000}
  app.get('google').onclick()
  const signIn=app.google()
  assert.equal(await signIn.onAccount(connection,signIn.signal),true)
  assert.match(app.main(),/Google sign-in is complete/)
  await app.unlock()
  assert.match(app.get('problem').textContent,/original password or choose a journal from Drive/)
  app.get('drive-choose').onclick()
  assert.equal(app.google().returned,connection)
  assert.equal(app.google().browseOnly,true)
  assert.equal(app.google().copyOnly,false)
  app.google().onBack()
  assert.ok(app.get('drive-choose'))
  assert.equal(app.get('password').value,'')
  app.get('back').onclick()
  assert.match(app.main(),/unlock it offline/)
  assert.equal(app.counts().changeCount,0)
  assert.equal(app.counts().unlockCount,1)
})
