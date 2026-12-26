import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'
import {emptyJournal} from '../src/shared.mjs'
import {accountSlot,vaultDatabase} from '../src/accounts.mjs'

const appURL=new URL('../src/app.mjs',import.meta.url)
const index=await readFile(new URL('../src/index.html',import.meta.url),'utf8')

class Element extends EventTarget {
  children=[]
  textContent=''
  value=''
  markup=''
  hidden=false

  showModal(){this.open=true}
  close(){this.open=false}
  get innerHTML(){return this.markup}
  set innerHTML(markup){
    this.markup=markup
    this.children=Array.from(markup.matchAll(/<[a-z][^>]*\sid="([^"]+)"[^>]*>/gi),match=>{
      const child=new Element()
      child.id=match[1]
      child.hidden=/\shidden\b/.test(match[0])
      return child
    })
  }

  append(...children){this.children.push(...children)}
  prepend(...children){this.children.unshift(...children)}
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

async function fixture(t,{configured,existing=false,linked=false,install,photoFailure=false,wrongPassword=false,device,returned,remembered=false,failLink=false,refreshed,vaults}){
  const root=new Element()
  root.innerHTML=index
  const get=id=>root.find(id)
  const doc=Object.assign(new EventTarget(),{getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>[]})
  const win=Object.assign(new EventTarget(),{scrollTo(){},setInterval(){},setTimeout(){}})
  const history={state:null,go(){},pushState(state){this.state=state},replaceState(state){this.state=state}}
  win.history=history
  const nav={onLine:!linked}
  let openedGoogle=0,openedSync=0,unlockCount=0,changeCount=0,account,googleFlow
  const subscriptions=new Set()
  let storage={enabled:linked,result:{kind:linked?'reconnect':'off'}}
  const appFixture={
    returned,
    originalId:async()=>existing?'fictional-id':null,
    checkpoint:()=>({read:async()=>{
      if(failLink)throw Error('Simulated read failure')
      return linked?{accountId:'fixture',enabled:true}:null
    }}),
    mountSettings(root,ctx){appFixture.settings=ctx},
    exists:async(options={})=>vaults?vaults.includes(options.slot??'browser'):existing,
    hasDeviceUnlock:async()=>!!device,
    unlockWithDevice:device?.unlock,
    unlockAfterReload:refreshed?.unlock,
    takeReload:async()=>refreshed.session,
    restore:async()=>{await install();existing=true;return {close(){},journal:emptyJournal()}},
    unlock:async()=>{
      unlockCount++
      if(photoFailure && !(wrongPassword && unlockCount>1))throw Object.assign(new Error("Photo failed."),{code:"CORRUPT",photoFailure:true})
      if(wrongPassword)throw Object.assign(new Error('Check your password.'),{code:'AUTH'})
      return {journal:emptyJournal()}
    },
    createJournalSync({drive,onRemoteChange}){
      appFixture.pull=onRemoteChange
      account=drive
      return {
        changed:()=>changeCount++,busy:()=>false,mountStatus(){},close(){},
        async connected(connection){drive.connection=connection},
        read:()=>storage,
        subscribe(callback,signal){
          subscriptions.add(callback)
          signal?.addEventListener('abort',()=>subscriptions.delete(callback),{once:true})
          callback()
        },
      }
    },
    mountGoogleStart(root,options){openedGoogle++;googleFlow=options},
    mountSync(root,ctx){openedSync++;appFixture.syncOptions=ctx.options},
  }
  const globals={document:doc,window:win,navigator:nav,history,MutationObserver:class{observe(){}},BroadcastChannel:undefined,appFixture}
  if(device||remembered||refreshed||vaults){
    const data=new Map((device?.slots??[{}]).map(options=>['hair-stills-signed-out-'+vaultDatabase(options),'available']))
    if(vaults)data.set('hair-stills-profiles',JSON.stringify(vaults.filter(slot=>slot!=='browser')))
    if(remembered)data.set('hair-stills-drive-access-v1:fictional-id','fixture-enrollment')
    globals.localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}
    globals.isSecureContext=true
    globals.PublicKeyCredential={isUserVerifyingPlatformAuthenticatorAvailable:async()=>true}
    nav.credentials={create(){},get(){}}
  }
  for(const [key,value] of Object.entries(globals)){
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
    './journal-sync-state.mjs':'export const {checkpoint}=globalThis.appFixture',
    './settings.mjs':'export const {mountSettings}=globalThis.appFixture; export const settingsBusy=()=>false',
    './vault.mjs':'export const {originalId,exists,unlock,restore,hasDeviceUnlock,unlockWithDevice,unlockAfterReload}=globalThis.appFixture; export const create=()=>{}',
    './sample.mjs':'export const sample=()=>{}',
    './sync.mjs':'export const {createJournalSync,mountSync,mountGoogleStart}=globalThis.appFixture',
  }
  if(returned)modules['./google.mjs']='export const revokeGoogle=async()=>false,wrongAccount=email=>"wrong account "+email,readConnection=value=>value,returnGoogle=async()=>globalThis.appFixture.returned,openSelection=async(_,value)=>value??{}'
  if(refreshed)modules['./reload.mjs']='export const claimReload=()=>({id:"fixture",page:"compare"}),{takeReload}=globalThis.appFixture,createReload=()=>({update(){},drop(){},arm(){}})'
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
    settings:()=>appFixture.settings,
    syncOptions:()=>appFixture.syncOptions,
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
  assert.match(index,/id="about-entry"/)
  const html=await readFile(new URL('../src/privacy.html',import.meta.url),'utf8')
  assert.ok(html.includes('<a class="hm-byline" href="https://weopendoers.org/" target="_blank" rel="noopener noreferrer">by OpenDoers</a>'))
})

test('the first screen offers Google or this browser, with the sample and backups one step away',async t=>{
  const app=await fixture(t,{configured:true})
  assert.match(index,/<title>Hair Stills · Photo journal<\/title>/)
  assert.match(index,/<link rel="icon" type="image\/svg\+xml" href="\.\/hair-stills-icon\.svg">/)
  assert.match(app.get('bar').markup,/<button class="hm-brand" data-page="overview"><img src="\.\/hair-stills-header\.svg"[^>]*alt="Hair Stills"><\/button>/)
  assert.match(app.main(),/class="primary" id="google"[^]*in your own Drive\. Photos are ordinary pictures there\. Notes are encrypted[^]*id="start"[^]*No account\. If you lose this browser’s data, you lose the journal unless you have a backup/)
  assert.equal(app.main().match(/class="primary"/g).length,1)
  assert.doesNotMatch(app.main(),/<select|<details|remember-drive/)
  assert.equal(app.get('auth'),undefined)
  assert.ok(app.get('sample'))
  app.get('more').onclick()
  await setImmediate()
  assert.doesNotMatch(app.main(),/Also saved in this browser|add-backup|drive-open/)
  app.get('restore').onclick()
  assert.ok(app.get('file'))
  app.get('back').onclick()
  await setImmediate()
  assert.ok(app.get('restore'))
  app.get('back').onclick()
  app.get('start').onclick()
  assert.match(app.main(),/Your journal stays encrypted in this browser/)
  app.get('back').onclick()
  assert.equal(app.counts().openedGoogle,0)
  app.get('google').onclick()
  assert.equal(app.google().remember,false)
  assert.equal(app.counts().openedGoogle,1)
  assert.doesNotMatch(app.get('bar').markup,/Local journal/)
  const connection={email:'sample@example.invalid'}
  app.openFromGoogle(connection)
  assert.equal(app.connection(),connection)
  assert.equal(app.get('global-sync-label').textContent,'Pending')
  assert.equal(app.get('storage-mode'),undefined)
  const shell=app.get('bar').markup
  assert.match(shell,/data-page="chat"/)
  assert.equal(app.get('credits').hidden,true)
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
  assert.equal(app.get('account-name').textContent,'This browser')
  await app.unlock()
  assert.equal(app.get('global-sync-label').textContent,'Local only')
  assert.equal(app.get('cloud'),undefined)
  assert.deepEqual(app.counts(),{openedGoogle:0,openedSync:0,unlockCount:1,changeCount:0})
  app.get('global-sync').onclick()
  assert.equal(app.counts().openedSync,1)
  assert.equal(app.counts().changeCount,0)
})

test('a linked journal opens offline and updates the header status when reconnected',async t=>{
  const app=await fixture(t,{configured:true,existing:true,linked:true})
  await app.unlock()
  assert.equal(app.get('global-sync-label').textContent,'Reconnect')
  assert.equal(app.get('storage-mode'),undefined)
  assert.equal(app.counts().openedGoogle,0)
  app.connect('sample@example.invalid')
  assert.equal(app.get('global-sync-label').textContent,'Synced')
  app.get('global-sync').onclick()
  assert.equal(app.counts().openedSync,1)
})

test('an enrolled journal requests device unlock on launch and waits for a tap after Lock',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let requests=0
  const app=await fixture(t,{existing:true,device:{slots:[{}],unlock:async()=>{
    requests++
    return {journal:emptyJournal(),close(){}}
  }}})
  assert.ok(app.get('lock'))
  assert.equal(requests,1)
  app.get('lock').onclick()
  await setImmediate()
  assert.equal(requests,1)
  assert.equal(app.get('device').hidden,false)
  assert.match(app.main(),/Unlock with Face ID or passkey/)
  assert.match(app.main(),/Forgot password\?/)
  assert.ok(app.main().indexOf('id="password"')<app.main().indexOf('id="device"'))
  assert.equal(app.get('auth').hidden,false)
  app.get('forgot').onclick()
  assert.equal(app.get('msg-body').lastElementChild.textContent,'Verify with Face ID or passkey')
  app.get('dismiss').onclick()
  await app.get('device').onclick()
  assert.equal(requests,2)
  assert.ok(app.get('lock'))
  assert.equal(app.counts().unlockCount,0)
})

test('Google selection prompts only for the verified enrolled slot and retains password fallback',async t=>{
  const connection={accountId:'fixture',email:'fixture@example.invalid',expires:Date.now()+60000}
  const slot=await accountSlot(connection.accountId)
  const requests=[]
  const app=await fixture(t,{existing:true,configured:true,device:{slots:[{slot}],unlock:async selected=>{
    requests.push(selected.slot)
    throw Error('private exception')
  }}})
  assert.equal(app.get('device').hidden,true)
  assert.deepEqual(requests,[])
  app.get('google').onclick()
  const signIn=app.google()
  assert.equal(await signIn.onAccount(connection,signIn.signal),true)
  await setImmediate()
  assert.deepEqual(requests,[slot])
  assert.match(app.get('problem').textContent,/enter your journal password/)
  assert.doesNotMatch(app.get('problem').textContent,/private exception/)
  await app.unlock()
  assert.equal(app.connection(),connection)
  assert.equal(app.counts().unlockCount,1)
})

test('typing a password cancels device unlock and a late vault never opens',async t=>{
  const pending=Promise.withResolvers()
  let request,closed=false
  const app=await fixture(t,{existing:true,device:{slots:[{}],unlock:({signal})=>{
    request=signal
    return pending.promise
  }}})
  assert.equal(request.aborted,false)
  app.get('password').dispatchEvent(new Event('input'))
  assert.equal(request.aborted,true)
  await app.unlock()
  const original=app.get('lock')
  assert.ok(original)
  pending.resolve({journal:emptyJournal(),close(){closed=true}})
  await setImmediate()
  assert.ok(closed)
  assert.equal(app.get('lock'),original)
})

test('a verified reconnect opens the enrolled slot and resumes Drive without another password',async t=>{
  const connection={accountId:'fixture',email:'fixture@example.invalid',expires:Date.now()+60000}
  const slot=await accountSlot(connection.accountId)
  const calls=[]
  const app=await fixture(t,{
    configured:true,existing:true,returned:{connection,resume:slot},
    device:{slots:[{slot}],unlock:async selected=>{
      calls.push(selected.slot)
      return {journal:emptyJournal(),close(){}}
    }},
  })
  assert.deepEqual(calls,[slot])
  assert.equal(app.connection(),connection)
  assert.equal(app.counts().openedSync,1)
  assert.equal(app.counts().unlockCount,0)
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
  app.get('global-sync').onclick()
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
  app.get('more').onclick()
  await setImmediate()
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
  assert.match(app.main(),/id="account-name">fixture@example.invalid</)
  assert.equal(app.get('google'),undefined)
  assert.ok(app.get('switch-account'))
  assert.ok(app.get('logout-entry'))
  assert.equal(app.get('drive-choose').hidden,true)
  await app.unlock()
  assert.match(app.get('problem').textContent,/choose a journal from Drive/)
  assert.equal(app.get('drive-choose').hidden,false)
  assert.equal(app.get('repair').hidden,true)
  app.get('drive-choose').onclick()
  assert.equal(app.google().returned,connection)
  assert.equal(app.google().browseOnly,true)
  assert.equal(app.google().copyOnly,false)
  app.google().onBack()
  assert.ok(app.get('drive-choose'))
  assert.equal(app.get('password').value,'')
  app.get('back').onclick()
  assert.match(app.main(),/id="account-name">This browser</)
  assert.equal(app.counts().changeCount,0)
  assert.equal(app.counts().unlockCount,1)
})

test('staying connected to Drive requires an explicit choice before Google',async t=>{
  const app=await fixture(t,{configured:true,existing:true,linked:true})
  assert.match(app.main(),/Stay connected on this device[^]*anyone who unlocks this journal can sync/)
  assert.doesNotMatch(app.main(),/id="remember-drive"[^>]*checked/)
  app.get('remember-drive').checked=true
  app.get('google').onclick()
  assert.equal(app.google().remember,true)
})

test('a photo failure alone reveals recovery and keeps the password and original journal selected',async t=>{
  const app=await fixture(t,{configured:true,existing:true,photoFailure:true})
  assert.ok(app.get('repair').hidden)
  await app.unlock()
  assert.equal(app.get('repair').hidden,false)
  assert.equal(app.get('password').value,'fictional password')
  assert.equal(app.get('repair-drive'),undefined)
  assert.equal(app.get('unlock-step').hidden,true)
  assert.ok(app.get('repair-choice'))
  assert.match(app.main(),/Sign in with the same Google account/)
  const connection={accountId:'fixture',email:'fixture@example.invalid',expires:Date.now()+60000}
  app.get('google').onclick()
  const signIn=app.google()
  assert.equal(await signIn.onAccount(connection,signIn.signal),true)
  await app.unlock()
  assert.equal(app.get('repair').hidden,false)
  assert.ok(app.get('repair-drive'))
  await app.get('repair-local').onclick()
  assert.match(app.get('repair-status').textContent,/Choose an encrypted backup/)
  assert.equal(app.connection(),undefined)
})

test('a recovered copy can repair from the selected account without connecting on open',async t=>{
  const app=await fixture(t,{configured:true,existing:true,photoFailure:true})
  const connection={accountId:'fixture',email:'fixture@example.invalid',expires:Date.now()+60000}
  app.get('google').onclick()
  const signIn=app.google()
  await signIn.onAccount(connection,signIn.signal)
  app.get('more').onclick()
  await t.waitFor(()=>assert.match(app.main(),/Open recovered copy/))
  await app.get('drive-copy').onclick()
  assert.equal(app.get('drive-choose'),undefined)
  await app.unlock()
  assert.equal(app.get('repair').hidden,false)
  assert.ok(app.get('repair-drive'))
  assert.equal(app.connection(),undefined)
})

test('back from photo repair preserves the form and clears errors before a password retry',async t=>{
  const app=await fixture(t,{configured:false,existing:true,photoFailure:true,wrongPassword:true})
  assert.equal(app.get('google'),undefined)
  await app.unlock()
  assert.equal(app.get('unlock-step').hidden,true)
  assert.equal(app.get('repair').hidden,false)
  await app.get('repair-local').onclick()
  assert.match(app.get('repair-status').textContent,/Choose an encrypted backup/)
  app.get('repair-back').onclick()
  assert.equal(app.get('password').value,'fictional password')
  assert.equal(app.get('unlock-step').hidden,false)
  assert.equal(app.get('repair-status').textContent,'')
  await app.unlock()
  assert.equal(app.get('repair').hidden,true)
  assert.match(app.get('problem').textContent,/Check your password/)
  assert.equal(app.counts().openedGoogle,0)
})

test('returning users see the password first and reach other ways without losing their journal',async t=>{
  const app=await fixture(t,{configured:true,existing:true})
  const markup=app.main()
  assert.doesNotMatch(markup,/hm-study|<select|id="sample"/)
  assert.match(markup,/id="account-name">This browser<[^]*<form id="auth"[^]*Forgot password[^]*id="device"[^]*More ways to open a journal/)
  app.get('more').onclick()
  await setImmediate()
  // This browser already has a journal without an account. A file must not replace it.
  assert.equal(app.get('restore'),undefined)
  assert.equal(app.get('start'),undefined)
  assert.ok(app.get('sample'))
  assert.ok(app.get('drive-open'))
  app.get('add-backup').onclick()
  assert.equal(app.get('backup-intent').hidden,false)
  app.get('cancel-backup').onclick()
  assert.equal(app.get('backup-intent').hidden,true)
  app.get('forgot').onclick()
  assert.match(app.get('msg-body').markup,/unlock with it there and choose Change password in Settings[^]*Nobody can reset it/)
  // Nothing here may lead back to a step that needs the forgotten password.
  assert.match(app.get('msg-body').markup,/different browser[^]*More ways to open a journal, then Open a backup file[^]*start again/)
  assert.doesNotMatch(app.get('msg-body').markup,/<button/)
  assert.equal(app.get('repair').hidden,true)
  assert.equal(app.counts().openedGoogle,0)
})

test('opening other ways cancels pending device verification',async t=>{
  const pending=Promise.withResolvers()
  let request,closed=false
  const app=await fixture(t,{configured:true,existing:true,device:{slots:[{}],unlock:({signal})=>{
    request=signal
    return pending.promise
  }}})
  assert.equal(request.aborted,false)
  app.get('more').onclick()
  assert.equal(request.aborted,true)
  pending.resolve({journal:emptyJournal(),close(){closed=true}})
  await setImmediate()
  assert.ok(closed)
  assert.ok(app.get('back'))
  assert.equal(app.counts().openedGoogle,0)
})

test('reconnect pins the current journal but switching starts a fresh account choice',async t=>{
  const app=await fixture(t,{configured:true,existing:true,linked:true})
  assert.equal(app.get('account-name').textContent,'Google Drive')
  assert.equal(app.get('drive-reconnect').hidden,false)
  assert.equal(app.get('linked-actions').hidden,false)
  assert.equal(app.get('google').textContent,'Reconnect Google Drive')
  app.get('remember-drive').checked=true
  app.get('google').onclick()
  assert.equal(app.google().resumeSlot,'browser')
  assert.equal(app.google().remember,true)
  app.google().onBack()
  await setImmediate()
  app.get('switch-account').onclick()
  assert.equal(app.google().resumeSlot,null)
  assert.equal(app.google().remember,false)
})

for(const failLink of [true,false])test('locked logout clears consent before pagehide with '+(failLink?'unreadable':'missing')+' checkpoint',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const app=await fixture(t,{existing:true,configured:true,remembered:true,failLink})
  assert.equal(app.get('linked-actions').hidden,false)
  assert.equal(app.get('logout-entry').hidden,false)
  assert.equal(app.get('drive-reconnect').hidden,true)
  const key='hair-stills-drive-access-v1:fictional-id'
  app.get('logout-entry').onclick()
  assert.ok(localStorage.getItem(key))
  app.get('accept').onclick()
  assert.equal(localStorage.getItem(key),null)
  assert.match(app.main(),/You’re logged out/)
  window.dispatchEvent(new Event('pagehide'))
  await setImmediate()
  assert.equal(app.get('linked-actions').hidden,true)
  assert.equal(app.counts().unlockCount,0)
})

test('a local reconnect rejects another Google account before unlocking',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const connection={accountId:'other',email:'test@example.invalid',expires:Date.now()+60000}
  const app=await fixture(t,{configured:true,existing:true,linked:true,returned:{connection,resume:'browser',fromEntry:true}})
  assert.match(app.get('main').firstElementChild.textContent,/wrong account test@example.invalid/)
  assert.equal(app.get('drive-choose'),undefined)
  assert.equal(app.counts().unlockCount,0)
})

for(const via of ['close','sync shortcut'])test('a backup detour during Drive return keeps the photo selection via '+via,async t=>{
  const connection={accountId:'fixture',email:'test@example.invalid',expires:Date.now()+60000}
  const selection={dates:['2025-06-07']}
  const app=await fixture(t,{configured:true,existing:true,linked:true,returned:{connection,resume:'browser',selection}})
  app.get('more').onclick()
  await setImmediate()
  app.get('add-backup').onclick()
  await app.unlock()
  assert.equal(app.settings().options.addBackup,true)
  assert.equal(app.settings().options.section,'backups')
  if(via==='close')app.settings().closeSettings()
  else app.settings().go('sync')
  assert.deepEqual(app.syncOptions(),selection)
})

test('Forgot password requires deliberate device verification before opening the recovery editor',async t=>{
  let attempts=0
  const app=await fixture(t,{existing:true,device:{slots:[{}],unlock:async()=>{
    if(++attempts===1)throw Error()
    return {journal:emptyJournal(),close(){}}
  }}})
  assert.equal(app.get('auth').hidden,false)
  app.get('forgot').onclick()
  assert.equal(attempts,1)
  app.get('msg-body').lastElementChild.onclick()
  await setImmediate()
  assert.equal(attempts,2)
  assert.deepEqual(app.settings().options,{section:'access',recoverPassword:true})
})

test('a refresh reopens the journal with its Google connection, and falls back to the password',async t=>{
  const connection={token:'fictional',accountId:'fixture-account',email:'fixture@example.invalid',expires:Date.now()+60000}
  const session={options:{},drive:{},pass:{}}
  await t.test('open',async t=>{
    const app=await fixture(t,{configured:true,existing:true,linked:true,refreshed:{session,unlock:async()=>
      ({journal:emptyJournal(),openPrivate:async()=>connection,close(){}})}})
    assert.deepEqual(app.connection(),connection)
    assert.equal(app.get('auth'),undefined)
    assert.equal(app.counts().unlockCount,0)
  })
  await t.test('expired connection',async t=>{
    const app=await fixture(t,{configured:true,existing:true,linked:true,refreshed:{session,unlock:async()=>
      ({journal:emptyJournal(),openPrivate:async()=>({...connection,expires:1}),close(){}})}})
    assert.equal(app.connection(),null)
    assert.ok(app.get('lock'))
  })
  for(const [name,refreshed] of [['no saved session',{session:null}],['changed key',{session,unlock:async()=>{throw Error('fictional')}}]])
    await t.test(name,async t=>{
      const app=await fixture(t,{configured:true,existing:true,refreshed})
      assert.ok(app.get('auth'))
    })
})

test('other saved journals open from one place, without numbers or a dead end',async t=>{
  const slot='a'.repeat(64)
  const app=await fixture(t,{configured:true,existing:true,linked:true,vaults:['browser',slot]})
  app.get('more').onclick()
  await setImmediate()
  assert.match(app.main(),/Also saved in this browser[^]*id="journal-0"/)
  assert.doesNotMatch(app.main(),/Journal \d/)
  assert.equal(app.get('journal-1'),undefined)
  await app.get('journal-0').onclick()
  assert.ok(app.get('password'))
  assert.match(app.main(),/Back to the other journal/)
  app.get('back').onclick()
  await setImmediate()
  assert.equal(app.get('back'),undefined)
  app.get('more').onclick()
  await setImmediate()
  await app.get('journal-0').onclick()
  app.get('more').onclick()
  await setImmediate()
  assert.ok(app.get('journal-0'))
  // The browser-only place is taken, so nothing offers to fill it again.
  assert.equal(app.get('restore'),undefined)
  await app.get('journal-0').onclick()
  await app.unlock()
  assert.ok(app.get('lock'))
})

test('starting a journal here from a Google journal returns to that journal on Back',async t=>{
  const slot='b'.repeat(64)
  const app=await fixture(t,{configured:true,vaults:[slot]})
  app.get('more').onclick()
  await setImmediate()
  await app.get('journal-0').onclick()
  app.get('more').onclick()
  await setImmediate()
  app.get('start').onclick()
  assert.ok(app.get('setup-password'))
  app.get('back').onclick()
  await setImmediate()
  assert.ok(app.get('start'))
  app.get('back').onclick()
  assert.match(app.main(),/id="account-name">Google Drive</)
})
