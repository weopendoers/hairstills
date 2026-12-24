import {emptyJournal,writer,removeSession,comparison,esc,sorted,labels,today,backgroundLock} from './shared.mjs'
import {create,exists,unlock,restore} from './vault.mjs'
import {mountCapture} from './capture.mjs'
import {mountCompare} from './compare.mjs'
import {mountAI} from './ai.mjs'
import {mountDrive} from './drive.mjs'
import {mountSync} from './sync.mjs'
import {sample,study} from './sample.mjs'

const byId=id=>document.getElementById(id)
const bar=byId('bar'), main=byId('main'), dialog=byId('message')
const icons={
  journal:'M5 3h13a1 1 0 0 1 1 1v17H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M7 3v18m4-13h5m-5 4h4',
  capture:'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  compare:'M3 5h7v14H3ZM14 5h7v14h-7Z',
  insights:'M3 19V5m0 14h18M6 14l5-5 4 3 6-7',
  settings:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4h4v4H8Zm5 6h4v4h-4Zm-7 6h4v4H6Z',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
  plus:'M5 12h14M12 5v14',arrow:'M4 12h16m-6-6 6 6-6 6'
}
const icon=name=>'<svg aria-hidden="true" class="hm-symbol" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>'
const dateLabel=date=>new Date(date+'T12:00:00').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})
let account,controller,cleanup,existing=false,toastTimer,loginBusy=false
const checkVisibility=backgroundLock(lock,()=>account&&!account.demo)
const changes=typeof BroadcastChannel==='function'?new BroadcastChannel('hairmoir-change'):null
let offlineReady=false,stale=false,beforeLeave
const navNames={journal:'Journal',capture:'Capture',compare:'Compare',insights:'Insights'}
function notify(text){
  clearTimeout(toastTimer)
  byId('toast').textContent=text
  toastTimer=setTimeout(()=>byId('toast').textContent='',4200)
}
function message(title,html,action,fn){
  if(dialog.open)dialog.close()
  byId('msg-title').textContent=title
  byId('msg-body').innerHTML=html
  const accept=byId('accept')
  accept.hidden=!action
  accept.textContent=action||''
  accept.onclick=()=>{dialog.close(); fn?.()}
  dialog.classList.toggle('hm-photo',!!byId('msg-body').querySelector('img'))
  dialog.showModal()
}
byId('dismiss').onclick=()=>dialog.close()
dialog.onclose=()=>{if(!dialog.open){byId('msg-body').replaceChildren();byId('accept').onclick=null}}
byId('privacy').onclick=()=>message('Your photos and data',
  '<p>Hairmoir stores an encrypted journal in this browser. No account, ads or analytics. The hosting service receives web requests when you load or update the app.</p>'+
  '<p>Use a password you can keep. OpenDoers cannot recover it. Clearing site data, changing the web address or losing this device can make the journal unavailable. Keep an encrypted backup elsewhere.</p>'+
  '<p>Google Drive is optional. When you connect, Google handles sign-in. Uploads are readable JPEGs filed by date and angle. Notes, reports and passwords stay out of photo sync. Deleting a local entry leaves its Drive copies in place.</p>'+
  '<p>Optional AI sends only the reviewed selection to OpenAI using your own key. Charges and provider retention can apply. The app does not save the key. No automatic analysis.</p>'+
  '<p>For personal observation. For sudden hair loss, painful or inflamed skin, seek professional care.</p>')
function header(page){
  const demo=account?.demo
  const brand='<button class="hm-brand" data-page="journal"><img src="./icon-192.png" alt=""><span>Hairmoir<small>by OpenDoers</small></span></button>'
  const nav=Object.entries(navNames).map(([key,label])=>'<button data-page="'+key+'"'+
    (page===key||page==='ai'&&key==='insights'?' aria-current="page"':'')+'>'+icon(key)+label+'</button>').join('')
  bar.innerHTML='<div class="bar-inner">'+brand+(account?
    '<nav class="hm-nav" aria-label="Main">'+nav+'</nav><div class="hm-tools"><button data-page="settings" aria-label="Settings"'+
    (['settings','drive','sync'].includes(page)?' aria-current="page"':'')+'>'+icon('settings')+'<span>Settings</span></button>'+
    '<button id="lock" aria-label="'+(demo?'Exit sample':'Lock journal')+'">'+(demo?'Exit sample':icon('lock')+'<span>Lock</span>')+'</button></div>':
    '<span class="hm-tag">'+icon('lock')+' Local journal</span>')+'</div>'+
    (demo?'<div class="hm-banner">Sample journal · Fictional illustrations only. Changes disappear when you exit.</div>':'')
  bar.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{
    if(loginBusy)return
    if(!account) return gate()
    if(b.getAttribute('aria-current') && b.dataset.page===page)return
    go(b.dataset.page)
  })
  if(account) byId('lock').onclick=()=>leave(lock)
}

function clearView(){
  beforeLeave=null
  if(dialog.open)dialog.close()
  controller?.abort()
  cleanup?.()
  cleanup=null
  controller=new AbortController()
  main.replaceChildren()
  window.scrollTo(0,0)
}
function gate(mode=existing?'unlock':'home'){
  clearView()
  header()
  const home=mode==='home', fresh=mode==='create', importing=mode==='restore'
  const content=home?
    '<div class="hm-eyebrow">Personal photo journal</div><h1>See your hair change over time.</h1>'+
    '<p>Take a photo from the same angle each time. Compare your hairline, part or crown side by side, at your own pace.</p>'+
    '<div class="hm-actions"><button class="primary" id="start">Start a journal '+icon('arrow')+'</button><button id="sample">Try a sample</button></div>'+
    '<div class="hm-note">'+icon('lock')+'<p class="hint">Encrypted in this browser. No account required. AI is optional.</p></div>'+
    '<button class="quiet" id="restore">Restore an encrypted backup</button>':
    '<h1>'+(fresh?'Create your journal':importing?'Restore your journal':'Welcome back')+'</h1>'+
    '<p>'+(fresh?'Your photos stay encrypted in this browser. Keep your password safe. It cannot be reset.':importing?'Choose the encrypted backup and enter the password you used to make it.':'Enter your password to open this browser’s journal.')+'</p>'+
    '<form id="auth" class="stack">'+
    (importing?'<label>Backup file<input type="file" required id="file"></label>':'')+
    '<label>Password<input type="password" autocomplete="'+(fresh?'new':'current')+'-password" id="password" required minlength="6" maxlength="256" placeholder="At least 6 characters"></label>'+
    (fresh?'<label>Repeat password<input id="repeat" type="password" required autocomplete="new-password"></label><p class="hint">Clearing browser data can erase your journal. Download backups in Settings to keep it on another device.</p>':'')+
    '<p class="problem" role="alert" id="problem" hidden></p><button class="primary">'+(fresh?'Create journal':importing?'Restore backup':'Unlock journal')+'</button></form>'+
    (existing?'<button class="quiet" id="sample">Explore the sample journal</button><p class="hint">One journal per browser profile. To restore another backup, use a separate profile or device.</p>':'<button class="quiet" id="back">Go back</button>')
  main.innerHTML='<div class="hm-start"><div class="stack hm-auth">'+content+'</div><div class="hm-study">'+
    '<div class="hm-heading"><strong>Same angle, two dates</strong><small>Illustration</small></div><div class="hm-pair">'+
    ['front','crown'].flatMap(v=>[0,2].map(i=>'<figure><canvas aria-hidden="true" data-study="'+v+'" data-index="'+i+'"></canvas><figcaption><strong>'+(v==='front'?'Front':'Crown')+'</strong><span>'+(i?'Jul 8':'Jan 8')+'</span></figcaption></figure>')).join('')+
    '</div></div></div>'
  main.querySelectorAll('canvas').forEach(c=>study(c,c.dataset.study,Number(c.dataset.index)))
  if(home){
    byId('start').onclick=()=>{if(!loginBusy)gate('create')}
    byId('restore').onclick=()=>{if(!loginBusy)gate('restore')}
  }
  if(byId('back'))byId('back').onclick=()=>{if(!loginBusy)gate()}
  async function attempt(task){
    if(loginBusy)return
    loginBusy=true
    const btn=byId('auth')?.querySelector('button') || byId('sample')
    const label=btn.textContent
    btn.disabled=true;btn.textContent='Opening…'
    try {await task()}catch(e){
      const status=byId('problem')
      const text=['AUTH','PASSWORD','INVALID_BACKUP','CORRUPT','EXISTS','MISMATCH'].includes(e.code)?e.message:
        'Could not open this journal. Check browser storage, the file and your password.'
      if(status){status.hidden=false;status.textContent=text}else notify(text)
    }finally{loginBusy=false;btn.disabled=false;btn.textContent=label}
  }
  if(byId('sample'))byId('sample').onclick=()=>attempt(async()=>enter(null,await sample()))
  if(byId('auth'))byId('auth').onsubmit=event=>{
    event.preventDefault()
    attempt(async()=>{
      const password=byId('password').value
      if(fresh&&password!==byId('repeat').value) throw Object.assign(new Error('Passwords do not match.'),{code:'MISMATCH'})
      const vault=fresh?await create(password,emptyJournal()):importing?
        await restore(byId('file').files[0],password):await unlock(password)
      existing=true
      enter(vault,vault.journal)
      if(fresh||importing) navigator.storage?.persist?.().catch(()=>{})
    })
  }
  main.focus({preventScroll:true})
}

function enter(vault,journal){
  const current={vault,demo:!vault,drive:{}}
  account=current
  stale=false
  current.store=writer(vault,journal,()=>account===current&&!stale)
  checkVisibility(document.hidden)
  go('journal')
}
function lock(){
  const old=account
  if(!old)return
  account=null
  checkVisibility(document.hidden)
  old.vault?.close()
  old.drive.connection=null
  notify('')
  gate()
}
document.addEventListener('visibilitychange',()=>checkVisibility(document.hidden))
window.addEventListener('pagehide',lock)
function conflict(){
  stale=true
  message('Journal changed elsewhere','<p>Lock and reopen to load changes from the other tab. This tab cannot overwrite them. Keep a copy of any unsaved notes first.</p>')
}
async function leave(action){
  const signal=controller.signal
  if(beforeLeave&&!stale){
    try {if(!await beforeLeave())return}
    catch {if(!signal.aborted)notify('Unable to save changes. Please retry.');return}
  }
  if(!signal.aborted)action()
}
function go(page,options={}){
  return leave(()=>showPage(page,options))
}
function showPage(page,options){
  if(!account)return
  clearView()
  const current=account,signal=controller.signal
  async function assertCurrent(){
    signal.throwIfAborted()
    if(current.demo)return
    await current.store.settled()
    signal.throwIfAborted()
    try{
      await current.vault.assertCurrent()
      signal.throwIfAborted()
    }catch(error){
      if(!signal.aborted){
        lock()
        notify('Journal locked. Reopen to verify the latest photos before sharing.')
      }
      throw error
    }
  }
  if(!current.demo&&['ai','drive','sync'].includes(page)){
    const recheck=()=>assertCurrent().catch(()=>{})
    changes?.addEventListener('message',recheck,{signal})
    window.addEventListener('focus',recheck,{signal})
    recheck()
  }
  const ctx={demo:current.demo,signal,options,get:current.store.get,
    assertCurrent,drive:current.drive,
    notify:text=>{if(!signal.aborted)notify(text)},
    go:(page,options)=>{if(!signal.aborted)go(page,options)},
    beforeLeave:fn=>{if(!signal.aborted)beforeLeave=fn},
    update:async (mutator,{finishOnNavigation=false}={})=>{
      try {
        await current.store.update(mutator,finishOnNavigation?undefined:signal)
        if(!current.demo)changes?.postMessage('changed')
      }
      catch(e){if(account===current&&e.code==='CONFLICT')conflict();throw e}
    }}
  header(page)
  const outlet=document.createElement('div')
  main.append(outlet)
  const mount={journal:mountJournal,capture:mountCapture,compare:mountCompare,ai:mountAI,drive:mountDrive,sync:mountSync,settings:mountSettings,insights:mountInsights}[page]
  cleanup=mount(outlet,ctx)
  main.focus({preventScroll:true})
}
function mutate(ctx,fn,next){
  ctx.update(fn).then(()=>ctx.go(next)).catch(()=>ctx.notify('Could not save. Check your storage or reopen the journal.'))
}
function mountJournal(root,ctx){
  const j=ctx.get(),sessions=sorted(j),names=labels(j)
  const urls=[]
  let limit=8
  const resume=!!j.draft
  root.className='stack hm-history'
  root.innerHTML='<div class="hm-heading"><div><h1>Photo journal</h1><p class="hint">'+(sessions.length?
    sessions.length+' check-in'+(sessions.length===1?'':'s')+' · '+(ctx.demo?'Sample data':'Saved in this browser'):'Start with one photo or a full set.')+'</p></div>'+
    '<button id="new" class="primary">'+icon('plus')+(resume?'Resume draft':'New check-in')+'</button></div>'+
    (resume?'<div class="panel hm-overview"><strong>Draft · '+dateLabel(j.draft.date)+'</strong><button id="discard">Discard draft</button></div>':'')+
    (!sessions.length?'<div class="hm-empty stack"><h2>Your first check-in</h2><p>Use the same light and part each time. Try these four views or choose your own. You can skip any angle.</p><div class="hm-pair">'+
      Object.keys(labels(j)).slice(0,4).map(v=>'<figure><canvas data-study="'+v+'"></canvas><figcaption>'+names[v]+'</figcaption></figure>').join('')+
      '</div><button class="primary" id="begin">'+(resume?'Continue':'Take or import a photo')+'</button></div>':'')+
    (!ctx.demo?'<div class="hm-heading"><p class="hint">Keep a backup before changing devices.</p><div class="row"><button id="cloud">Drive sync</button>'+(sessions.length?'<button id="copies">Export photos</button>':'')+'<button id="backup">Backup</button></div></div>':'')+
    '<div id="records" class="stack"></div><button id="more" hidden>Show more dates</button>'
  root.querySelectorAll('canvas').forEach(c=>study(c,c.dataset.study))
  byId('new').onclick=()=>ctx.go('capture')
  if(byId('begin'))byId('begin').onclick=byId('new').onclick
  if(byId('cloud')){
    byId('cloud').onclick=()=>ctx.go('sync')
    if(byId('copies'))byId('copies').onclick=()=>ctx.go('drive')
    byId('backup').onclick=()=>ctx.go('settings')
  }
  if(resume)byId('discard').onclick=()=>message('Discard draft?','<p>Unsaved changes and draft photos will be lost. Your saved check-ins will stay.</p>','Discard',()=>mutate(ctx,next=>{next.draft=null},'journal'))
  function add(s){
    const el=document.createElement('article')
    el.className='panel stack hm-record'
    const pinned=s.id===j.prefs.baseline
    const stamp=new Date(s.created).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
    el.innerHTML='<div class="hm-heading"><div class="row"><h2>'+dateLabel(s.date)+'</h2><small>'+stamp+'</small>'+(pinned?'<span class="hm-tag">Baseline</span>':'')+'</div>'+
      '<small>'+esc(s.condition==='unknown'?'':s.condition[0].toUpperCase()+s.condition.slice(1)+' hair')+'</small></div><div class="hm-strip"></div>'+
      (s.notes?'<p class="hm-text">'+esc(s.notes)+'</p>':'')+
      '<div class="hm-bottom"><div class="row"><button class="primary" data-action="compare">'+icon('compare')+'Compare</button><button data-action="ai">AI review</button></div>'+
      '<div class="row">'+(!ctx.demo?'<button class="quiet" data-action="edit">Edit</button>':'')+
      '<button class="quiet" data-action="pin">'+(pinned?'Unpin':'Set baseline')+'</button>'+
      (!ctx.demo?'<button class="quiet danger" data-action="remove">Delete</button>':'')+'</div></div>'
    for(const [view,photo] of Object.entries(s.photos)){
      const url=URL.createObjectURL(photo.blob);urls.push(url)
      const b=document.createElement('button')
      b.className='hm-thumb'
      const light=photo.remote?.preview
      b.innerHTML='<figure><img loading="lazy" alt="" src="'+url+'"><figcaption>'+esc(names[view])+(light?' · Preview':'')+'</figcaption></figure>'
      b.onclick=()=>message(names[view]+' · '+dateLabel(s.date),'<img src="'+url+'" alt="'+esc(names[view])+'">'+(light?'<p>Local preview. Get the full photo from the Drive account used for this check-in.</p>':''),light?'Get HD from Drive':null,()=>ctx.go('sync',{fileId:photo.remote.fileId}))
      el.querySelector('.hm-strip').append(b)
    }
    const actions={
      compare:()=>ctx.go('compare',{sessionIds:comparison(j,s.id)}),
      ai:()=>ctx.go('ai',{sessionIds:[s.id]}),
      edit:()=>resume&&s.id!==j.draft.id?notify('Finish or discard your current draft before editing another date.'):ctx.go('capture',{editId:s.id}),
      pin:()=>mutate(ctx,next=>{next.prefs.baseline=pinned?null:s.id},'journal'),
      remove:()=>message('Delete this check-in?','<p>This removes the photos, notes, linked draft and reports for '+dateLabel(s.date)+' from this browser. Existing exports and backups remain. This cannot be undone.</p>','Delete',()=>mutate(ctx,next=>removeSession(next,s.id),'journal'))
    }
    el.querySelectorAll('[data-action]').forEach(b=>b.onclick=actions[b.dataset.action])
    byId('records').append(el)
  }
  sessions.slice(0,limit).forEach(add)
  const more=byId('more')
  more.hidden=limit>=sessions.length
  more.onclick=()=>{sessions.slice(limit,limit+8).forEach(add);limit+=8;more.hidden=limit>=sessions.length}
  return ()=>urls.forEach(url=>URL.revokeObjectURL(url))
}
function mountInsights(root,ctx){
  const j=ctx.get()
  root.className='stack hm-settings'
  root.innerHTML='<div class="hm-heading"><h1>Insights</h1><button class="primary" id="analyze">New AI review</button></div>'+
    '<div class="panel stack"><h2>Look for visible changes</h2><p>Choose photos and a focus. Review what would go to OpenAI before you decide. Your key and API charges are separate from a ChatGPT subscription.</p>'+
    '<p class="hint">AI observations can be wrong. For sudden hair loss or scalp pain, seek medical advice.</p><button id="manual">Compare without AI</button></div>'+
    '<h2>Saved reviews</h2>'+(j.reports.length?'':'<p>No saved reviews yet.</p>')
  byId('manual').onclick=()=>ctx.go('compare')
  byId('analyze').onclick=()=>ctx.go('ai')
  for(const report of [...j.reports].sort((a,b)=>b.created-a.created)){
    const panel=document.createElement('section')
    panel.className='panel stack'
    panel.innerHTML='<h3>'+new Date(report.created).toLocaleDateString('en-US',{dateStyle:'medium'})+'</h3><p class="hm-text">'+esc(report.text)+'</p><div class="row"><button>View source photos</button><button class="danger">Delete review</button></div>'
    const views=new Set()
    for(const s of j.sessions)for(const [id,p] of Object.entries(s.photos))if(report.photoIds.includes(p.id))views.add(id)
    panel.querySelector('button').onclick=()=>ctx.go('compare',{sessionIds:report.sessionIds,views:[...views],photoIds:report.photoIds})
    panel.querySelector('.danger').onclick=()=>message('Delete this review?','<p>The selected photos will stay in your journal. This cannot be undone.</p>','Delete',()=>mutate(ctx,next=>{next.reports=next.reports.filter(r=>r.id!==report.id)},'insights'))
    root.append(panel)
  }
}
function mountSettings(root,ctx){
  const current=account
  root.className='stack hm-settings'
  root.innerHTML='<h1>Settings</h1><section class="panel stack"><h2>Private journal</h2>'+
    '<p>'+(ctx.demo?'You are exploring fictional entries held in memory. Exit the sample to open a personal journal.':'Your password encrypts this browser’s journal. Lock it when you finish. Hairmoir locks after five minutes in the background.')+'</p>'+
    '<button id="settings-lock">'+(ctx.demo?'Exit sample':'Lock journal')+'</button></section>'+
    '<section class="panel stack"><h2>Google Drive</h2><p>Upload new photos by date. Browse the list first and download only the photos you choose. Your notes and reviews stay in this browser.</p>'+
    (ctx.demo?'<p class="hint">Sample photos stay in memory. Drive is available in a personal journal.</p>':'<button id="cloud">Drive sync</button>')+'</section>'+
    '<section class="panel stack"><h2>Encrypted backup</h2><p>Includes local photos, notes, drafts and reviews. If you keep previews, only those previews go in the backup. Get HD from Drive first for a full copy. Keep your password separately. It cannot be reset.</p>'+
    '<p class="hint">Before switching devices, browsers or app addresses, download a backup. In a fresh browser profile, choose Restore an encrypted backup and use the original password.</p>'+
    '<button id="download" class="primary" '+(ctx.demo?'disabled':'')+'>Download encrypted backup</button><p id="backup-status" role="status" hidden></p></section>'+
    '<section class="panel stack"><h2>Browse photos by date</h2><p>Make readable copies organized by year, month, check-in and angle. Keep them in a local folder or Google Drive. These copies are separate from encrypted backups.</p><button id="drive">Export photos</button></section>'+
    '<section class="panel stack"><h2>Offline use</h2><p id="offline">'+(offlineReady?'The offline app is ready on this browser.':'Connect to the internet to finish offline setup, then reopen this page.')+'</p><p class="hint">To add Hairmoir to your phone, open the browser menu or Share and choose Add to Home Screen. Check for an existing journal before adding photos. Different browser profiles may have separate storage.</p></section>'
  byId('settings-lock').onclick=()=>leave(lock)
  if(byId('cloud'))byId('cloud').onclick=()=>ctx.go('sync')
  byId('drive').onclick=()=>ctx.go('drive')
  byId('download').onclick=async e=>{
    const button=e.currentTarget,status=byId('backup-status')
    status.hidden=false;status.textContent='Preparing your encrypted backup…';button.disabled=true
    try{
      await current.store.settled()
      const data=await current.vault.backup()
      if(ctx.signal.aborted)return
      const a=document.createElement('a')
      a.href=URL.createObjectURL(data)
      a.download='Hairmoir-'+today()+'.enc'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),60000)
      status.textContent='Download requested. Check that the file is saved before leaving this browser.'
    }catch(e){
      if(!ctx.signal.aborted&&e.code==='CONFLICT')conflict()
      status.textContent='Could not make a backup. Your local journal is unchanged.'
    }finally{button.disabled=false}
  }
}
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{
    offlineReady=true
    if(byId('offline'))byId('offline').textContent='The offline app is ready on this browser.'
  }).catch(()=>{})
}
exists().then(value=>{existing=value;gate()}).catch(()=>{
  main.innerHTML='<h1>Storage is unavailable</h1><p>Allow local site data or use a regular browser window, then reload. Your data has not been replaced.</p><button>Retry</button>'
  main.querySelector('button').onclick=()=>location.reload()
})
