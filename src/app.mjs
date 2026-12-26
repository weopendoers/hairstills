import {accountSlot,journalSlot,recoverySlot,vaultDatabase} from './accounts.mjs'
import {mountPassword} from './access.mjs'
import {bindReveal} from './password-reveal.mjs'
import {returnGoogle,revokeGoogle,readConnection,wrongAccount,openSelection as openDriveSelection} from './google.mjs'
import {losesReport} from './ai-kept.mjs'
import {claimReload,createReload,takeReload} from './reload.mjs'
import {createDriveAccess,hasDriveChoice,forgetDriveAccess} from './drive-access.mjs'
import {bindEntryLinks} from './entry-links.mjs'
import {entryView,angleExamples} from './entry.mjs'
import {repairFromDrive} from './photo-repair.mjs'
import {deviceAvailable} from './passkey.mjs'
import {mountDevicePrompt} from './device-prompt.mjs'
import {mountDeviceSettings} from './access-device.mjs'
import {changedText,UNFINISHED} from './password-settings.mjs'
import {knownSlots,signedOut,signOut,MAX_LOCK_MINUTES,lockMinutes,lockChoice,setLockChoice,lockDelay,onLockChoice,chooseProfile,driveTarget,preferDriveTarget,previousProfile,rememberProfile,journalName,syncedText,savedJournals,linkedJournals} from './profiles.mjs'
import {checkpoint} from './journal-sync-state.mjs'
import * as vaultStore from './vault.mjs'
import {customizeJournal,syncBadge,journalReminder,pageReturn,reviewReturns,comparisonReturn} from './journal-home.mjs'
import {emptyJournal,writer,removeSession,checkInPair,esc,labels,newestFirst,today,idleLock} from './shared.mjs'
import {create,exists,unlock,restore} from './vault.mjs'
import {mountCapture} from './capture.mjs'
import {mountCompare} from './compare.mjs'
import {forgetAlignments,openAlignments} from './compare-adjust.mjs'
import {createPrivateData} from './private-data.mjs'
import {mountChat} from './chat.mjs'
import {mountAISettings,clearAISession,prepareAI} from './ai-settings.mjs'
import {mountSettings,settingsBusy} from './settings.mjs'
import {mountBackupImport} from './backup-import.mjs'
import {rememberSelection} from './ai-selection.mjs'
import {mountAI} from './ai.mjs'
import {mountDrive} from './drive.mjs'
import {createJournalSync,mountGoogleStart,mountSync} from './sync.mjs'
import {showGallery} from './journal-gallery.mjs'
import {copyLabel} from './photo-copies.mjs'
import {pictureChoice} from './delete-pictures.mjs'
import {deletedText,mountLeftover,trashLink} from './delete-journal.mjs'
import {eraseInDrive} from './drive-erase.mjs'
import {eraseLocal,finishErase} from './erase-local.mjs'
import {dropLeftover,keepLeftover,leftovers} from './drive-leftover.mjs'
import {createCloud} from './cloud.mjs'
import {setPhotoLoader,showPhoto} from './photo-loader.mjs'
import {mountPhotoNotice,mountSyncNotice} from './sync-notice.mjs'
import {EVENT_NAMES,recordedReadings} from './insights-data.mjs'
import {eventDate,eventNote} from './event-date.mjs'
import {dateText} from './trends.mjs'
import {selectionSource,openSelection} from './compare-selection.mjs'
import {mountOverview,filterCheckIns} from './overview.mjs'
import {mountInsights} from './insights.mjs'
import {sample} from './sample.mjs'
import {createCounts} from './counts.mjs'
import {createBack,historySettled,restoreScroll,watchLayers} from './back.mjs'
import {GOOGLE_CLIENT_ID} from './config.mjs'
import {APP_VERSION,RELEASE_NOTES,createAppUpdates,updateBlock} from './update.mjs'

const byId=id=>document.getElementById(id)
const bar=byId('bar'), main=byId('main'), dialog=byId('message')
const icons={
  overview:'M3 10l9-7 9 7v10H15v-7H9v7H3Z',
  journal:'M5 3h13a1 1 0 0 1 1 1v17H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M7 3v18m4-13h5m-5 4h4',
  capture:'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  compare:'M3 5h7v14H3ZM14 5h7v14h-7Z',
  chat:'M10 3c1.6 7 2 7.4 9 9-7 1.6-7.4 2-9 9-1.6-7-2-7.4-9-9 7-1.6 7.4-2 9-9Zm9-1v6m-3-3h6m-3 11v5m-2.5-2.5h5',
  insights:'M3 19V5m0 14h18M6 14l5-5 4 3 6-7',
  cloud:'M5 18a4 4 0 1 1 1-8 6 6 0 0 1 12 1 3.5 3.5 0 0 1 0 7Z',
  settings:'M10 2h4l.5 2.4 1.1.5 2.1-1.3 2.7 2.7-1.3 2.1.5 1.1L22 10v4l-2.4.5-.5 1.1 1.3 2.1-2.7 2.7-2.1-1.3-1.1.5L14 22h-4l-.5-2.4-1.1-.5-2.1 1.3-2.7-2.7 1.3-2.1-.5-1.1L2 14v-4l2.4-.5.5-1.1-1.3-2.1 2.7-2.7 2.1 1.3 1.1-.5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  search:'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  layout:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4h4v4H8Zm5 6h4v4h-4Zm-7 6h4v4H6Z',
  shield:'M12 2 3 6v6c0 5 5 8.5 9 10 4-1.5 9-5 9-10V6ZM8 12l3 3 5-6',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 5v2'
}
const icon=name=>'<svg aria-hidden="true" class="hm-symbol" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>'
const dateLabel=date=>new Date(date+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'})
let profile=previousProfile()
let account,controller,cleanup,existing=false,toastTimer,loginBusy=false
// Earlier versions left no marker when someone withdrew. Only the first
// successful creation with a visible setup choice can use a regional default.
let previousJournal=true
const counts=createCounts({
  product:'hairstills',allowed:()=>!!account?.vault&&!account.lifetime.signal.aborted&&!stale,
  existing:()=>previousJournal,changed:()=>window.dispatchEvent(new Event('counts-update')),
})
function offerCounts(){
  return !existing&&!profile.slot&&!knownSlots().length&&counts.canDefault()
}
async function createJournal(password,journal,target,skipCounts){
  const vault=await create(password,journal,target)
  previousJournal=skipCounts!==false
  if(skipCounts===true)counts.clear()
  return vault
}
let hiddenAt
// The system photo picker hides the page or keeps every event to itself.
const PICKER_LIMIT=300000
let pickingUntil=0
const idle=idleLock(()=>{
  lock()
  // Whoever comes back later should still see why the journal closed.
  const info=byId('unlock-info')
  if(info)info.textContent=('Locked after a while without use. '+info.textContent).trim()
},()=>account&&!account.demo,lockDelay,{
  working:asleep=>Date.now()<pickingUntil||!asleep&&pendingJobs>0,
  transferring:()=>!!account.sync?.busy(),
},Date.now,(check,ms)=>window.setTimeout(check,ms))
for(const type of ['pointerdown','pointermove','keydown','input','wheel','touchmove','scroll'])
  window.addEventListener(type,idle.active,{capture:true,passive:true})
window.addEventListener('click',({target})=>{if(target?.type==='file')pickingUntil=Date.now()+PICKER_LIMIT},true)
for(const type of ['change','cancel'])
  window.addEventListener(type,({target})=>{if(target?.type==='file'){idle.active();pickingUntil=0}},true)
onLockChoice(()=>idle.start())
// Back closes what is on top, then returns to the page before. See docs/integration.md.
const layers=watchLayers(()=>steps.refresh())
const steps=createBack({
  leave,layers:layers.layers,
  blocked:()=>loginBusy||!!updateState.applying,
  // Only the unlocked journal keeps page choices. They never enter the browser's history.
  remember:()=>({...pageReturn(activeView),top:window.scrollY}),
  show:entry=>showPage(entry.page,entry.options,{entry}),
  exit:()=>account?.demo?lock:null,
  resting:shown=>{
    const hint='Go back again to leave. Your journal will lock.'
    if(shown)notify(hint)
    else if(byId('toast').textContent===hint)notify('')
  },
},window)
history.scrollRestoration='manual'
const changes=typeof BroadcastChannel==='function'?new BroadcastChannel('hair-stills-change'):null
// The journal on screen was deleted in another tab.
changes?.addEventListener('message',({data})=>{
  if(!data?.erased||account?.demo||!existing||data.erased!==vaultDatabase(slotOf(profile)))return
  closeSession()
  void leaveErased().then(()=>message('Journal deleted','<p>This journal was deleted in another tab.</p>'))
})
let refreshBadge=()=>{}
let priorGoogleSelection
// The journal someone left for another one here, so a wrong tap costs one tap.
let leftJournal=null
// What the unlock page of each storage slot should say about its password.
const passwordNotes=new Map()
// Keep the optional return ticket out of the Drive client and discard it
// after its first successful journal unlock, including picker detours.
const tickets=new WeakMap()
const skipLeftover=new Set()
let stale=false,beforeLeave,activeView,pendingJobs=0,updateState={}
function beginTask(){
  pendingJobs++
  let finished=false
  return ()=>{if(!finished){finished=true;pendingJobs--;updates.refreshBlock()}}
}
const navNames={overview:'Overview',journal:'Journal',capture:'Capture',compare:'Compare',insights:'Trends',chat:'Chat'}
const updates=createAppUpdates({
  workers:navigator.serviceWorker,
  blocked:()=>updateBlock({
    page:activeView?.page,
    draft:!!account?.store.get().draft,
    saving:pendingJobs>0||settingsBusy(account?.vault),
    chatDraft:(chat=>!!(chat?.draft||chat?.temporary!==false&&chat?.turns?.length))(account?.aiSession.readAI?.().chat),
    unsavedReport:losesReport(account?.aiSession),
    activeTask:activeView?.page==='settings'&&Array.from(main.querySelectorAll('input')).some(input=>
      (input.type==='file'&&input.files?.length)||(input.type==='password'&&input.value)),
    signingIn:loginBusy||activeView?.prompt?.busy||['google','create'].includes(activeView?.gate),
    dialogOpen:!!(dialog.open||main.querySelectorAll('dialog[open]').length),
    syncing:account?.sync?.busy(),
    demo:account?.demo,
    entering:!!(byId('password')?.value||byId('repeat')?.value||byId('file')?.files?.length||byId('repair-file')?.files?.length),
  }),
  publish:state=>{updateState=state;renderUpdates()},
  reload:()=>void historySettled().then(()=>location.reload()),
})
function renderUpdates(){
  const {supported,offlineReady,ready,visible,checking,applying,status}=updateState
  byId('credits').inert=bar.inert=main.inert=!!applying
  byId('app-update').hidden=!visible
  byId('update-now').disabled=byId('update-later').disabled=!!applying
  byId('update-banner-status').textContent=status==='An update is ready.'?'':status||''
  const offline=byId('offline'),check=byId('update-check'),settingsUpdate=byId('settings-update-now')
  const builds=byId('build-choices')
  if(builds)builds.textContent=['current','pending','previous'].flatMap((key,i)=>{
    const build=updateState[key]
    return build ? [['Current','Update','Previous'][i]+' '+build.version+' ('+build.id.slice(0,8)+')'] : []
  }).join(' · ')
  if(offline)offline.textContent=offlineReady?'The offline app is ready on this browser.':'Connect to the internet to finish offline setup.'
  if(check){
    const verify=byId('verify-offline'),rollback=byId('rollback'),skip=byId('skip-build')
    if(verify){
      verify.hidden=supported===false
      verify.disabled=rollback.disabled=skip.disabled=!!(checking||applying)
      verify.onclick=updates.verify
      rollback.hidden=!updateState.previous
      rollback.onclick=()=>message('Use the previous build?','<p>Only the app files change. Older versions cannot forget saved Drive access. Disconnect first to clear it. Close other Hair Stills tabs first.</p>','Use previous build',updates.rollback)
      skip.hidden=!ready||updateState.skipped
      skip.onclick=updates.skip
    }
    check.disabled=!!(checking||applying)
    check.hidden=supported===false
    settingsUpdate.hidden=!ready
    byId('update-settings-status').textContent=supported===false?'This browser does not support app updates.':status||''
  }
}
function whatsNew(){
  message('What’s new in Hair Stills '+APP_VERSION,'<ul>'+RELEASE_NOTES.map(note=>'<li>'+esc(note)+'</li>').join('')+'</ul>')
}
byId('version').textContent=APP_VERSION
byId('whats-new').onclick=whatsNew
byId('update-now').onclick=updates.updateNow
byId('update-later').onclick=updates.later
// What went wrong during sign-in stays on the page until the next step.
function keepMessage(text){
  const note=document.createElement('p')
  note.className='problem'
  note.setAttribute('role','alert')
  note.textContent=text
  main.prepend(note)
}
function notify(text){
  clearTimeout(toastTimer)
  byId('toast').textContent=text
  toastTimer=setTimeout(()=>byId('toast').textContent='',4200)
}
function message(title,html,action,fn){
  activeView?.prompt?.cancel()
  if(dialog.open)dialog.close()
  byId('msg-title').textContent=title
  const body=byId('msg-body')
  body.innerHTML=html
  const accept=byId('accept')
  accept.hidden=!action
  accept.textContent=action||''
  byId('dismiss').textContent=action?'Cancel':'Close'
  accept.onclick=()=>{dialog.close(); fn?.()}
  dialog.showModal()
  body.scrollTop=0
}
byId('dismiss').onclick=()=>dialog.close()
dialog.onclose=()=>{if(!dialog.open){byId('msg-body').replaceChildren();byId('accept').onclick=null}}
byId('privacy').onclick=privacy
bindEntryLinks({byId,message,checkUpdate:()=>updates.check({manual:true}),updateNow:updates.updateNow,getUpdates:()=>updateState,whatsNew})
function privacy(){message('Your photos and data',
  '<p><strong>On this device</strong><br>Hair Stills stores an encrypted journal in this browser. You can use it without an account. The hosting service receives web requests when you load or update the app.</p>'+
  '<p><strong>Usage counts</strong><br>Basic counts can start on for new journals in parts of the US. Return visits require your permission. Review or stop both in Settings → Who can see your data. OpenDoers counts exclude photos and journal details.</p>'+
  '<p>Keep your password. Google and OpenDoers cannot reset it. Clearing site data, changing the web address or losing this device can make the journal unavailable. Keep an encrypted backup elsewhere.</p>'+
  '<p><strong>Google Drive</strong><br>If you use Google Drive, your photos are saved there as ordinary pictures. Google and anyone with access to your Drive can see them. Your notes and measurements are encrypted, and your journal password unlocks them. A journal from an earlier version can keep its photos encrypted there too. Drafts stay in this browser until saved or discarded. When you delete a check-in, you choose whether its pictures go to Drive Trash. Older encrypted versions in Drive can still contain it.</p>'+
  '<p>On a trusted device, you can save encrypted Drive access separately for this journal. Anyone who unlocks it here can sync. Disconnect or log out to forget that access.</p>'+
  '<p><strong>Exports</strong><br>Photo exports make readable JPEG copies in the destination you choose. Deleting leaves exported files and downloaded backups in place.</p>'+
  '<p><strong>AI and Chat</strong><br>Optional AI sends your selection to OpenAI using your own key. You can skip future reviews by request type and restore them in Settings → Review before sending. Charges and provider retention can apply. Use your key once, until lock or encrypted in this browser. Manage it in Settings → AI key &amp; model. Chat shares your question and chosen context. Optional saved text and activity stay encrypted in this browser, outside backups and sync. Manage saved chats in Chat → History, and the rest in Settings under Activity log and Usage &amp; cost.</p>'+
  '<p>For personal observation. For sudden hair loss, painful or inflamed skin, seek professional care.</p><a href="./privacy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a>')}
function header(page){
  queueMicrotask(updates.refreshBlock)
  if(!page)document.title='Hair Stills · Photo journal'
  byId('shell').className=account?'':'entry-shell'
  byId('credits').hidden=!!account
  bar.hidden=page==='settings'
  if(bar.hidden){bar.replaceChildren();return}
  const demo=account?.demo
  const brand='<div class="hm-lockup"><button class="hm-brand" data-page="overview"><img src="./hair-stills-header.svg" width="157" height="40" alt="Hair Stills"></button><a class="hm-byline" href="https://weopendoers.org/" target="_blank" rel="noopener noreferrer" aria-label="by OpenDoers" title="OpenDoers (opens in a new tab)"></a></div>'
  const nav=Object.entries(navNames).map(([key,label])=>'<button data-page="'+key+'"'+
    (page===key||page==='ai'&&key==='insights'?' aria-current="page"':'')+'>'+icon(key)+label+'</button>').join('')
  const status=account&&!demo&&GOOGLE_CLIENT_ID?'<button id="global-sync" class="hm-sync-button">'+icon('cloud')+'<span id="global-sync-label" role="status"></span></button>':''
  bar.innerHTML='<div class="bar-inner">'+brand+(account?
    '<nav class="hm-nav" aria-label="Main">'+nav+'</nav><div class="hm-tools">'+status+
    '<button id="lock" aria-label="'+(demo?'Exit sample':'Lock journal')+'" title="'+(demo?'Exit sample':'Lock journal')+'">'+(demo?'Exit sample':icon('lock'))+'</button>'+
    '<button data-page="settings" aria-label="Settings" title="Settings"'+
    (['drive','sync'].includes(page)?' aria-current="page"':'')+'>'+icon('settings')+'</button></div>':
    '<img class="entry-art" src="./entry-art.png" width="480" height="320" alt=""><span class="entry-badge">'+icon('shield')+' Private journal</span>')+'</div>'+
    (demo?'<div class="hm-banner">Fictional sample · Changes disappear on exit.</div>':'')
  bar.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{
    if(loginBusy||activeView?.gate==='google')return
    if(!account){restoreSelection();return gate()}
    if(b.getAttribute('aria-current') && b.dataset.page===page)return
    go(b.dataset.page,activeView?.returns?.[b.dataset.page])
  })
  if(status){
    const button=byId('global-sync'), label=byId('global-sync-label'), sync=account.sync
    button.onclick=()=>{if(activeView?.gate!=='google'&&page!=='sync')go('sync')}
    refreshBadge=()=>{
      const state=sync.read()
      const [short,detail]=!stale&&state.result.kind==='reconnect'&&account.access?.reconnecting()?
        ['Connecting','Reconnecting Google Drive…']:syncBadge({...state,stale})
      label.textContent=short
      button.title=detail
      button.setAttribute('aria-label','Drive sync · '+short+' · '+detail)
      button.setAttribute('data-state',stale?'conflict':state.result.kind)
    }
    sync.subscribe(refreshBadge,controller.signal)
    account.access?.subscribe(refreshBadge,controller.signal)
  }
  if(account) byId('lock').onclick=()=>askReport(()=>leave(lock))
}

function clearView(){
  layers.clear()
  refreshBadge=()=>{}
  beforeLeave=null
  if(dialog.open)dialog.close()
  controller?.abort()
  cleanup?.()
  cleanup=null
  controller=new AbortController()
  main.replaceChildren()
  window.scrollTo(0,0)
}
function gate(mode=existing?'unlock':'home',connection=null,{resumeSync=false,autoDevice=false,repairSource=connection,addBackup=false,more={}}={}){
  clearView()
  const returnTo=mode==='unlock'&&!connection&&leftJournal?.slot!==profile.slot?leftJournal:null
  steps.gate(['create','restore','more'].includes(mode)||connection||returnTo?()=>byId('back')?.click():null)
  activeView={gate:mode}
  header()
  const viewSignal=controller.signal
  const fresh=mode==='create', importing=mode==='restore'
  main.innerHTML=entryView(mode,{
    ...more,name:journalName(profile,null,connection),loggedOut:signedOut(profile),configured:!!GOOGLE_CLIENT_ID,connection,repairSource,existing,addBackup,returnTo,
  })
  if(!connection&&['home','unlock'].includes(mode)&&leftovers().length)noteLeftover()
  if(!connection&&['home','unlock'].includes(mode))noteAccount()
  // Notes about this journal share one line and never replace each other.
  const addNote=text=>{
    const info=byId('unlock-info')
    info.textContent=(info.textContent+' '+text).trim()
  }
  let resumeSlot=null
  function opened(vault,recover=false){
    const next=recover?{section:'access',recoverPassword:true}:addBackup?{section:'backups',addBackup:true}:null
    enter(vault,vault.journal,connection?.expires>Date.now()?connection:null,resumeSync,next)
  }
  if(mode==='unlock'){
    const selected=profile
    // Stays until this journal opens, even after a visit to another one.
    const passwordNote=passwordNotes.get(profile.slot)
    if(passwordNote)addNote(passwordNote)
    const logout=byId('logout-entry')
    // Resolve identity before offering logout. Confirmation must invalidate
    // saved access synchronously, even if the page closes on the next tick.
    if(logout)void vaultStore.originalId(selected).then(async journalId=>{
      if(!journalId||viewSignal.aborted)return
      const id=selected.slot?vaultDatabase(selected)+':'+journalId:journalId
      logout.disabled=false
      logout.onclick=()=>{
        if(loginBusy)return
        message('Log out of this journal?', '<p>Forget saved Drive access and pause device unlock here. Your journal stays in this browser. You’ll need its password next time.</p>', 'Log out',()=>{
          if(viewSignal.aborted||loginBusy)return
          if(connection)tickets.delete(connection)
          priorGoogleSelection=null
          finishLogout(forgetDriveAccess(id))
        })
      }
      if(connection)return
      // Consent can exist without a sync checkpoint. Always allow forgetting it.
      const link=await checkpoint(id).read().catch(()=>undefined)
      if(viewSignal.aborted)return
      const remembered=hasDriveChoice(id)
      byId('account-name').textContent=journalName(selected,link)
      byId('account-detail').textContent=syncedText(link)
      if(!link&&!remembered)return
      if(!link)addNote('Drive access is saved here.')
      else if(!link.enabled)addNote('Sync is paused.')
      else if(remembered)addNote('Google Drive reconnects after you unlock.')
      byId('linked-actions').hidden=false
      logout.hidden=signedOut(selected)&&!remembered
      byId('drive-reconnect').hidden=remembered||!link?.enabled
      if(link){
        resumeSlot=selected.slot??'browser'
        byId('google').textContent='Reconnect Google Drive'
      }
    }).catch(()=>{if(!viewSignal.aborted&&connection)logout.hidden=true})
    if(byId('switch-account'))byId('switch-account').onclick=()=>{
      if(loginBusy)return
      forgetAlignments()
      googleStart()
    }
    byId('forgot').onclick=()=>{
      if(loginBusy)return
      const device=!byId('device').hidden&&!signedOut(profile)
      message('Forgot your password?',
        (device?'<p>Use this device to unlock and open Change password. Verify again when you save.</p>':
        '<p>If you set up Face ID or a passkey on this or another device, unlock with it there and choose Change password in Settings.</p>'+
        '<p>If not, only the password opens this journal. Nobody can reset it, including Google and OpenDoers.</p>')+
        '<p><strong>What you can try</strong></p><ul>'+
        '<li>Try other passwords you use. There is no limit. Capitals, spaces and dashes count.</li>'+
        '<li>A backup opens with the password you had when you made it. If you remember that one, open Hair Stills in a different browser or on another device and choose More ways to open a journal, then Open a backup file.</li>'+
        '<li>To start again with a new journal, use a different browser. This one stays here in case you remember, as long as you keep this browser’s data.</li>'+
        '<li>If your photos are ordinary pictures in Google Drive, you can still open them there, in the folder OpenDoers / Hair Stills / Photos.</li></ul>')
      if(device){
        const action=document.createElement('button')
        action.className='primary'
        action.textContent='Verify with Face ID or passkey'
        action.onclick=()=>{dialog.close();if(!viewSignal.aborted)activeView.prompt.recover()}
        byId('msg-body').append(action)
      }
    }
    if(addBackup)byId('cancel-backup').onclick=()=>{
      if(loginBusy)return
      activeView.prompt?.cancel()
      addBackup=false
      byId('backup-intent').hidden=true
      byId('password').focus()
    }
  }
  if(byId('drive-choose'))byId('drive-choose').onclick=()=>{
    if(!loginBusy)googleStart(connection,{browseOnly:true,returnSync:resumeSync})
  }
  if(byId('more'))byId('more').onclick=()=>void openMore(connection,{resumeSync,repairSource})
  if(mode==='more'){
    more.journals.forEach(({options},index)=>{
      const button=byId('journal-'+index)
      button.onclick=()=>attempt(button,async()=>{
        if(!await exists(options))return notify('Journal unavailable. Reconnect with Google or use a backup.')
        viewSignal.throwIfAborted()
        priorGoogleSelection=null
        leftJournal=existing?profile:null
        profile=options
        existing=true
        gate()
      })
    })
    if(byId('drive-open'))byId('drive-open').onclick=()=>{if(!loginBusy)googleStart()}
    if(byId('add-backup'))byId('add-backup').onclick=()=>{if(!loginBusy)gate('unlock',connection,{resumeSync,repairSource,addBackup:true})}
    const copy=byId('drive-copy')
    if(copy)copy.onclick=()=>attempt(copy,async()=>{
      if(more.recovery!=='saved')return googleStart(connection,{copyTarget:more.recoveryTarget})
      profile=more.recoveryTarget
      existing=true
      // The recovery slot stays disconnected. Only the explicit repair
      // action can use this account to read its matching snapshot.
      gate('unlock',null,{repairSource:connection})
    })
  }
  if(byId('device')&&!signedOut(profile)&&vaultStore.hasDeviceUnlock){
    const selected=profile
    const prompt=mountDevicePrompt({
      signal:viewSignal,automatic:autoDevice,
      button:byId('device'),hint:byId('device-hint'),password:byId('password'),problem:byId('problem'),
      ready:async()=>await vaultStore.hasDeviceUnlock(selected)&&await deviceAvailable(),
      eligible:()=>profile===selected&&!signedOut(selected),
      blocked:()=>loginBusy||dialog.open||updateState.applying,
      unlock:signal=>vaultStore.unlockWithDevice({...selected,signal}),
      onOpen:opened,
    })
    activeView.prompt=prompt
  }
  // A journal without an account lives beside the others, never in their place.
  // Back returns to the journal that was selected before.
  const openLocal=step=>{
    if(loginBusy)return
    if(existing)priorGoogleSelection??={profile,existing}
    if(existing){profile={};existing=false}
    gate(step,null,{more:{from:mode}})
  }
  if(byId('start'))byId('start').onclick=()=>openLocal('create')
  if(byId('restore'))byId('restore').onclick=()=>openLocal('restore')
  if(byId('google'))byId('google').onclick=()=>{if(!loginBusy)googleStart(null,{remember:byId('remember-drive')?.checked===true,resumeSlot})}
  if(fresh){
    const signal=controller.signal
    cleanup=mountPassword(byId('setup-password'),{signal,offerCounts:offerCounts(),onReady:async(password,skipCounts)=>{
      if(loginBusy)throw Error()
      loginBusy=true
      try{
        const vault=await createJournal(password,emptyJournal(),profile,skipCounts)
        if(signal.aborted){vault.close();void refreshOpening();return}
        existing=true
        enter(vault,vault.journal)
        navigator.storage?.persist?.().catch(()=>{})
      }finally{loginBusy=false}
    }})
  }
  if(byId('back'))byId('back').onclick=()=>{
    if(loginBusy)return
    if(returnTo){
      leftJournal=null
      profile=returnTo
      return gate()
    }
    if(mode==='more'&&connection)return gate('unlock',connection,{resumeSync,repairSource})
    restoreSelection()
    if(more.from==='more')return void openMore()
    gate(undefined,null,mode==='more'?{repairSource}:{})
  }
  function showRepair(visible){
    layers.setPart(visible?()=>showRepair(false):null)
    byId('unlock-step').hidden=visible
    byId('repair').hidden=!visible
    byId('repair-status').textContent=''
    // Keep a single consent control and the original password field through recovery.
    if(byId('repair-choice')){
      byId(visible?'repair-choice':'drive-reconnect').append(byId('google-login'))
    }
    byId(visible?'repair-title':'password').focus()
  }
  if(byId('repair-back'))byId('repair-back').onclick=()=>{if(!loginBusy)showRepair(false)}
  async function attempt(btn,task){
    if(loginBusy||viewSignal.aborted)return
    activeView.prompt?.cancel()
    loginBusy=true
    const label=btn.innerHTML
    btn.disabled=true;btn.textContent='Opening…'
    try {await task()}catch(e){
      if(viewSignal.aborted)return
      const status=byId('problem')
      if(e.photoFailure&&byId('repair'))return showRepair(true)
      const mismatch=e.code==='AUTH'&&connection
      if(mismatch)byId('drive-choose').hidden=false
      const text=mismatch?'Try the password for this browser’s journal or choose a journal from Drive.':
        ['AUTH','PASSWORD','INVALID_BACKUP','CORRUPT','REPAIR','EXISTS','MISMATCH','DEVICE','DEVICE_CANCELED'].includes(e.code)?e.message:
        'Could not open this journal. Check browser storage, the file and your password.'
      if(status){status.hidden=false;status.textContent=text}else notify(text)
    }finally{loginBusy=false;btn.disabled=false;btn.innerHTML=label}
  }
  if(byId('sample'))byId('sample').onclick=()=>attempt(byId('sample'),async()=>{
    const entries=await sample().catch(()=>{
      if(!viewSignal.aborted)notify('Sample photos could not load. Reopen Hair Stills and try again.')
    })
    if(!entries)return
    viewSignal.throwIfAborted()
    restoreSelection()
    enter(null,entries)
  })
  const repair=remote=>attempt(byId(remote?'repair-drive':'repair-local'),async()=>{
    const password=byId('password').value
    const file=byId('repair-file').files?.[0]
    const status=byId('repair-status')
    if(!remote&&!file){status.textContent='Choose an encrypted backup first.';return}
    const signal=controller.signal
    status.textContent=remote?'Checking the matching Drive version…':'Verifying the encrypted backup…'
    const controls=byId('repair').querySelectorAll('button,input')
    controls.forEach(control=>control.disabled=true)
    try {
      const vault=remote?await repairFromDrive(password,profile,repairSource,signal):
        await vaultStore.repairPhotos(password,profile,file,signal)
      if(signal.aborted){vault.close();return}
      opened(vault)
      notify('Photos verified. Your local changes are intact.')
    } catch(error) {
      if(!signal.aborted){
        controls.forEach(control=>control.disabled=false)
        byId(remote?'repair-drive':'repair-local').focus()
        status.textContent=['AUTH','PASSWORD','INVALID_BACKUP','CORRUPT','REPAIR','DIFFERENT_JOURNAL','CONFLICT'].includes(error.code)?
          error.message:'Could not finish repair. Keep your site data and try another backup.'
      }
    }
  })
  if(byId('repair-drive'))byId('repair-drive').onclick=()=>repair(true)
  if(byId('repair-local'))byId('repair-local').onclick=()=>repair(false)
  const reveal=byId('auth')&&bindReveal(byId('password'),byId('password-visible'),byId('show-password'))
  if(reveal){
    byId('password').addEventListener('input',()=>{
      reveal.render()
      byId('problem').hidden=true
    })
    document.addEventListener('visibilitychange',()=>{if(document.hidden)reveal.hide()},{signal:viewSignal})
  }
  if(byId('auth'))byId('auth').onsubmit=event=>{
    event.preventDefault()
    reveal.hide()
    attempt(byId('submit-auth'),async()=>{
      byId('problem').hidden=true
      const password=byId('password').value
      const signal=controller.signal
      const vault=importing?await restore(byId('file').files[0],password,profile):await unlock(password,profile)
      if(signal.aborted){vault.close();void refreshOpening();return}
      existing=true
      opened(vault)
      if(importing) navigator.storage?.persist?.().catch(()=>{})
    })
  }
  main.focus({preventScroll:true})
}

const slotOf=({slot})=>slot?{slot}:{}
async function leaveErased(){
  forgetAlignments()
  passwordNotes.delete(profile.slot)
  priorGoogleSelection=leftJournal=null
  profile={}
  existing=await exists(profile).catch(()=>false)
  gate()
}
const accountAccess='https://myaccount.google.com/connections'
const accessLeft='hair-stills-access-left'
function clearAccessLeft(){try{localStorage.removeItem(accessLeft)}catch{}}
// mode: here, drive (here and in Google Drive), later (here now, Drive later)
// or account (every journal of the Google account, and the access itself).
// plan names the other journals the person was told about. leave goes on although
// Google refused some files. Returns what Google refused, and then nothing was
// deleted here.
async function eraseJournal(current,mode,report,{plan={drive:[],local:[]},leave=false,alone=false}={}){
  const finish=beginTask()
  try{
    const {saved,erased,erasing,returning,accountId}=current.sync.read()
    // The only copy must not go while Drive is half empty.
    if(mode==='here'&&erasing)throw Error('Deleting is not finished.')
    await current.store.settled()
    const {journalId,revision}=current.vault
    const done=mode==='drive'?await current.sync.eraseDrive(report):
      mode==='account'?await current.sync.eraseDrive(report,[...new Set([...plan.drive,...plan.local].map(({id})=>id))]):null
    const connection=current.drive.connection
    if(mode==='account'&&!connection)throw Object.assign(Error('Google Drive access ended.'),{code:'CONNECT'})
    if((done?.refusedPhotos||done?.refusedVersions)&&!leave)return done
    await current.store.settled()
    await current.vault.assertCurrent()
    if(account!==current)return
    // Only what the person saw and confirmed goes.
    if(current.vault.revision!==revision)throw Object.assign(Error('The journal changed.'),{code:'EDITED'})
    if(done&&!current.sync.read().erasing)throw Object.assign(Error('The journal is kept.'),{code:'STOPPED'})
    const options=slotOf(profile)
    const target={storageId:current.vault.storageId??journalId,revision,options,selector:accountId&&await journalSlot(accountId,journalId)}
    const passkey=await vaultStore.hasDeviceUnlock?.(options).catch(()=>false)
    if(mode==='later'&&!keepLeftover({journalId,at:Date.now(),...await current.sync.driveFiles()}))
      throw Error('Could not remember what is left.')
    if(account!==current)return
    report('Deleting on this device…')
    // Remember the access until Google confirms its end, even after a crash.
    if(mode==='account')localStorage.setItem(accessLeft,await accountSlot(connection.accountId))
    closeSession()
    let complete
    try{complete=await eraseLocal(target)}
    catch{
      if(mode==='later')dropLeftover(journalId)
      if(mode==='account')clearAccessLeft()
      gate()
      return message('Journal not deleted here','<p>The journal changed in another tab, or browser storage did not answer. Open it and try again.'+(done?' Google Drive is already done.':'')+'</p>')
    }
    changes?.postMessage({erased:vaultDatabase(options)})
    if(mode==='account'){
      counts.clear()
      let kept=0
      for(const item of plan.local){
        try{
          complete=await eraseLocal(item)&&complete
          changes?.postMessage({erased:vaultDatabase(item.options)})
        }catch{kept++}
      }
      for(const item of leftovers())if(item.accountId===connection.accountId)dropLeftover(item.journalId)
      // Drive is done, so nothing needs this access any more.
      if(await revokeGoogle(GOOGLE_CLIENT_ID,connection.token,AbortSignal.timeout(30000)))clearAccessLeft()
      await leaveErased()
      noteAccount({kept,complete,passkey,refused:done.refusedPhotos+done.refusedVersions,damaged:done.damaged,staying:plan.staying})
      return
    }
    await leaveErased()
    // Without Google and without another journal here, nothing is left.
    const last=alone&&!existing&&!knownSlots().length
    if(last)counts.clear()
    message(last?'Account and all data deleted':'Journal deleted',deletedText(mode,done,{linked:saved&&!erased&&!erasing&&!returning,partly:erasing,passkey}).map(text=>'<p>'+esc(text)+'</p>').join('')+
      (complete?'':'<p>Some settings could not be removed yet. Hair Stills tries again the next time you open it.</p>')+
      (mode==='drive'?'<p><a href="'+trashLink+'" target="_blank" rel="noopener noreferrer">Open Google Drive Trash</a></p>':''))
  }finally{finish()}
}
// Shown on the start screen, after deletion and until the access is gone.
function noteAccount(done){
  let left=false
  try{left=!!localStorage.getItem(accessLeft)}catch{}
  if(!done&&!left)return
  const lines=[]
  if(done)lines.push('Your account and all data are deleted. Google keeps the files in <a href="'+trashLink+'" target="_blank" rel="noopener noreferrer">Drive Trash</a> for up to 30 days.')
  if(done?.refused)lines.push('Google did not let Hair Stills move '+(done.refused===1?'1 file':done.refused+' files')+' to Trash. Delete the rest yourself in Google Drive, in the folder OpenDoers / Hair Stills.')
  if(done?.damaged)lines.push((done.damaged===1?'1 damaged file':done.damaged+' damaged files')+' in the folder OpenDoers / Hair Stills could not be matched to a journal and stayed. You can delete it yourself in Google Drive.')
  if(done?.staying)lines.push('Journals that are only in this browser stayed here.')
  if(done?.kept)lines.push((done.kept===1?'1 other journal':done.kept+' other journals')+' in this browser changed meanwhile and stayed here. Open it to delete it.')
  if(done&&!done.complete)lines.push('Some settings could not be removed yet. Hair Stills tries again the next time you open it.')
  if(left)lines.push('<strong>Hair Stills may still have access to its files in your Google Drive.</strong> Google did not confirm that it ended. Remove Hair Stills in your <a href="'+accountAccess+'" target="_blank" rel="noopener noreferrer">Google Account connections</a>.')
  if(done?.passkey)lines.push('Your passkey for Hair Stills can still be in your password manager. You can delete it there.')
  const note=document.createElement('aside')
  note.id='account-deleted'
  note.className='hm-journal-change stack'
  note.setAttribute('role','status')
  note.innerHTML=lines.map(text=>'<p>'+text+'</p>').join('')+(left?'<div class="row"><button class="quiet">I removed it</button></div>':'')
  if(left)note.querySelector('button').onclick=()=>{
    clearAccessLeft()
    note.remove()
  }
  byId(note.id)?.remove()
  main.prepend(note)
}
function noteLeftover(){
  const note=document.createElement('aside')
  note.className='hm-journal-change stack'
  note.innerHTML='<p>A journal you deleted here can still be in your Google Drive. Continue with Google Drive to finish deleting it.</p><div class="row"><button class="quiet">Leave it there</button></div>'
  note.querySelector('button').onclick=()=>{
    for(const {journalId} of leftovers())dropLeftover(journalId)
    note.remove()
  }
  main.append(note)
}
function finishLeftover(connection,item){
  clearView()
  activeView={gate:'google'}
  header()
  const signal=controller.signal
  const root=document.createElement('section')
  root.className='panel stack'
  main.append(root)
  const goOn=settled=>{
    if(signal.aborted)return
    if(settled)dropLeftover(item.journalId)
    else skipLeftover.add(item.journalId)
    googleStart(connection)
  }
  steps.gate(()=>goOn(false))
  const api=createCloud(connection.token,signal)
  void mountLeftover(root,{api,item,email:connection.email,signal,done:goOn,
    erase:report=>eraseInDrive({api,journalId:item.journalId,keys:item.photos,report,guard:async()=>signal.throwIfAborted()})})
}
// What this browser already holds decides which ways are worth showing.
async function openMore(connection=null,{resumeSync=false,repairSource=connection}={}){
  if(loginBusy)return
  const view=controller.signal
  activeView.prompt?.cancel()
  const storage={exists,originalId:vaultStore.originalId,checkpoint}
  const more={journals:await savedJournals(profile,connection,storage),canStartLocal:(!existing||!!profile.slot)&&!await exists().catch(()=>true)}
  if(connection&&!resumeSync){
    more.recoveryTarget={slot:await recoverySlot(connection.accountId)}
    more.journals=more.journals.filter(({options})=>options.slot!==more.recoveryTarget.slot)
    more.recovery=await exists(more.recoveryTarget).catch(()=>false)?'saved':'new'
  }
  if(!view.aborted&&!loginBusy)gate('more',connection,{resumeSync,repairSource,more})
}
function restoreSelection(){
  if(!priorGoogleSelection)return
  profile=priorGoogleSelection.profile
  existing=priorGoogleSelection.existing
  priorGoogleSelection=null
}
function googleStart(returned,{copyTarget=null,browseOnly=false,returnSync=false,remember=false,resumeSlot=null}={}){
  priorGoogleSelection??={profile,existing}
  clearView()
  activeView={gate:'google'}
  header()
  const signal=controller.signal
  const outlet=document.createElement('div')
  main.append(outlet)
  const copyOnly=!!copyTarget
  let target=copyTarget??{}
  const goBack=()=>{
    if(signal.aborted)return
    if(browseOnly||copyOnly)return gate('unlock',returned,{resumeSync:returnSync})
    restoreSelection()
    gate()
  }
  steps.gate(goBack)
  cleanup=mountGoogleStart(outlet,{
    signal,autoStart:true,returned,copyOnly,browseOnly,remember,resumeSlot,
    async browserJournal(connection){
      if(copyOnly||browseOnly)return null
      const id=await vaultStore.originalId().catch(()=>null)
      if(!id)return null
      const linked=await checkpoint(id).read()
      if(linked&&linked.accountId!==connection.accountId)return null
      return ()=>{
        if(signal.aborted)return
        profile={}
        existing=true
        gate('unlock',connection,{resumeSync:{selection:null}})
      }
    },
    async selectRecovery(connection){
      target={slot:await recoverySlot(connection.accountId)}
    },
    async selectJournal(connection,file,blob,password){
      const options=await driveTarget(connection.accountId,file.journalId,{originalId:vaultStore.originalId,checkpoint})
      signal.throwIfAborted()
      target=options
      if(!await exists(target))return null
      const vault=await unlock(password,target)
      try{
        // Keep any offline edits and pending uploads in this writer. Never
        // replace its checkpoint with the version picked from the listing.
        await vault.readBackup(blob)
        await vault.assertCurrent()
        signal.throwIfAborted()
        return vault
      }catch(error){vault.close();throw error}
    },
    async onAccount(connection,pending){
      // An isolated restore never claims the account or browser-only journal.
      // The vault also rejects competing restores at commit time.
      if(copyOnly||browseOnly)return false
      const left=leftovers().find(item=>item.accountId===connection.accountId&&!skipLeftover.has(item.journalId))
      if(left){
        finishLeftover(connection,left)
        return true
      }
      const selection=await chooseProfile(connection,{exists,originalId:vaultStore.originalId,checkpoint})
      pending.throwIfAborted()
      target=selection.options
      if(!selection.saved)return false
      profile=target
      existing=true
      gate('unlock',connection,{autoDevice:true})
      return true
    },
    offerCounts,
    async createVault(password,journal,connection,skipCounts){
      target={slot:await accountSlot(connection.accountId)}
      signal.throwIfAborted()
      return createJournal(password,journal,target,skipCounts)
    },
    restoreVault:(file,password)=>restore(file,password,target),
    getCheckpoint:id=>checkpoint(target.slot?vaultDatabase(target)+':'+id:id),
    onBack:goBack,
    onOpen:(vault,connection)=>{
      if(signal.aborted){vault.close();void refreshOpening();return}
      profile=target
      existing=true
      if(connection&&vault.journalId)void preferDriveTarget(connection.accountId,vault.journalId,target)
      enter(vault,vault.journal,connection)
      navigator.storage?.persist?.().catch(()=>{})
    },
  })
  main.focus({preventScroll:true})
}

function enter(vault,journal,connection,resumeSync=false,next=null,page='overview',trail=[],reloaded=false){
  steps.enter(trail)
  priorGoogleSelection=null
  // Every way into a journal passes here: unlock, create, restore, merge and sample.
  openAlignments(vault?.journalId)
  if(vault)passwordNotes.delete(profile.slot)
  const lifetime=new AbortController()
  const aiSession={}
  let grant=resumeSync?null:connection
  const drive={
    get connection(){return grant},
    set connection(value){
      if(value?.accountId!==grant?.accountId)clearAISession(aiSession)
      grant=value
      void current.reload?.update(value)
    },
  }
  const current={vault,demo:!vault,drive,aiSession,lifetime,remoteRevision:0,newsRevision:0}
  account=current
  stale=false
  current.store=writer(vault,journal,()=>account===current&&!stale)
  setPhotoLoader(null)
  if(vault){
    rememberProfile(profile)
    current.reload=createReload(vault,profile)
    void current.reload.update(grant)
    if(vault.sealPrivate){
      current.privateData=createPrivateData(vault,lifetime.signal)
      // Read the saved choice first. Nothing is recorded while the log is off.
      void current.privateData.activity().then(()=>current.privateData.record('unlock')).catch(()=>{})
    }
    current.sync=createJournalSync({
      persistence:checkpoint(vault.storageId??vault.journalId),
      vault,store:current.store,drive:current.drive,signal:lifetime.signal,newSignIn:!reloaded,
      notify:text=>{if(account===current)notify(text)},
      // own: this device only swapped a photo for its smaller version.
      onRemoteChange:own=>{
        if(account!==current)return
        current.remoteRevision++
        if(!own)current.newsRevision++
        changes?.postMessage('changed')
        if(!refreshIdleJournal())renderJournalNotice()
      },
      // Pages show these pictures by themselves.
      onPictures:()=>{if(account===current)changes?.postMessage('changed')},
    })
    setPhotoLoader(current.sync.photos)
    current.sync.subscribe(updates.refreshBlock,lifetime.signal)
    if(current.privateData){
      let last
      current.sync.subscribe(()=>{
        const {result}=current.sync.read()
        if(result.kind==='synced'&&last==='busy')void current.privateData.record('sync')
        last=result.kind
      },lifetime.signal)
    }
  }
  const ticket=tickets.get(connection)
  if(connection)tickets.delete(connection)
  if(GOOGLE_CLIENT_ID&&vault?.sealPrivate){
    current.access=createDriveAccess({vault,signal:lifetime.signal,client:GOOGLE_CLIENT_ID,sync:current.sync,drive,
      notify:text=>{if(account===current)notify(text)}})
    if(!resumeSync)void current.access.start(connection,ticket)
  }
  idle.start(hiddenAt)
  if(vault){
    counts.start()
    previousJournal=true
  }
  const destination=()=>go('settings',next)
  if(!resumeSync)return next?destination():go(page)
  clearView()
  activeView={gate:'google'}
  header()
  main.textContent='Reconnecting Drive…'
  const resume=async()=>{
    if(!connection)throw Error()
    await current.sync.connected(connection)
    if(account!==current)return
    void current.access?.start(connection,ticket)
    let options={}
    try{options=await openDriveSelection(vault,resumeSync.selection)}
    catch{if(account===current)notify('Select your photos again. Your journal is unchanged.')}
    if(account!==current||activeView?.gate!=='google')return
    if(next){
      next.returnSync=options
      return destination()
    }
    go('sync',options)
  }
  void resume().catch(()=>{
    if(account!==current)return
    notify('Could not reconnect. Choose the original Google account and try again.')
    if(activeView?.gate==='google')next?destination():go('sync')
  })
}
function accessPanel(root,ctx,changed){
  const owner=account
  root.innerHTML='<div class="stack"><label class="hs-setting-picker">Minutes without use before locking<input id="lock-minutes" inputmode="numeric" autocomplete="off" maxlength="6" aria-describedby="lock-status"></label>'+
    '<p id="lock-status" class="hint hs-setting-status" role="status"></p>'+
    '<label class="hs-setting-toggle">Never lock automatically<input id="lock-never" class="hs-switch" type="checkbox" role="switch"></label>'+
    '<p class="hint">Closing the page always locks the journal. Refreshing it does not. Your choice applies to all journals in this browser, on screen or in the background.</p>'+
    '<div id="device-panel"></div><p class="hint"><strong>Lock</strong> closes the journal. Open it again with your password or passkey.</p><p class="hint"><strong>Log out</strong> also asks for your password next time'+(GOOGLE_CLIENT_ID?' and forgets saved Drive access here':'')+'. Your journal stays in this browser.</p></div>'
  const field=root.querySelector('#lock-minutes'),toggle=root.querySelector('#lock-never'),result=root.querySelector('#lock-status')
  const count=minutes=>minutes+(minutes===1?' minute':' minutes')
  function show(text){
    const {never,minutes}=lockChoice()
    field.value=String(minutes)
    field.disabled=toggle.checked=never
    field.setAttribute('aria-invalid','false')
    result.textContent=text
    changed()
  }
  function save(choice){
    const saved=setLockChoice(choice)
    show(!saved?'Could not change this on your browser.':choice.never?
      'Saved. Stays open until you lock it or close the page.':'Saved. Locks after '+count(choice.minutes)+' without use.')
    if(saved)idle.start()
  }
  show('')
  // A change arrives when the person leaves the field or presses Enter, never halfway through a number.
  field.onchange=()=>{
    const minutes=lockMinutes(field.value.trim())
    if(minutes)return save({minutes})
    field.setAttribute('aria-invalid','true')
    result.textContent='Enter a whole number from 1 to '+MAX_LOCK_MINUTES+'. Your journal still locks after '+count(lockChoice().minutes)+'.'
  }
  toggle.onchange=()=>{
    const {minutes}=lockChoice()
    if(!toggle.checked)return save({minutes})
    // Stays off until the person confirms, however they close the question.
    toggle.checked=false
    message('Never lock automatically?','<p>Anyone who can use this browser can see your photos and notes for as long as this page stays open.</p><p>Closing the page still locks your journal.</p>',
      'Never lock',()=>{if(!ctx.signal.aborted)save({never:true,minutes})})
    byId('dismiss').textContent='Keep auto-lock'
  }
  return mountDeviceSettings(root.querySelector('#device-panel'),{...ctx,
    // The page is about to go. The unlock screen explains which password to use.
    // A change may outlive its form while Drive catches up.
    savingPassword:()=>owner.savingPassword,
    passwordInterrupted(){
      // A lock shows a note. Otherwise the person only left this section.
      if(account!==owner)passwordNotes.set(profile.slot,UNFINISHED)
      else setTimeout(()=>{if(account===owner)message('Password not changed','<p>'+UNFINISHED+'</p>')})
    },
    async changePassword(options){
      // Settings may be closed by now. Which password works must still be clear.
      const report=(title,text)=>{if(options.signal.aborted&&account===owner)message(title,'<p>'+text+'</p>')}
      owner.savingPassword=true
      try{
        const result=await ctx.sync.changePassword(options)
        if(account===owner)void owner.reload?.update(owner.drive.connection)
        changes?.postMessage('changed')
        // A lock may close this message before anyone reads it.
        if(account===owner)passwordNotes.set(profile.slot,'You changed this journal’s password. Use the new one, unless you changed it again in another tab.')
        report('Password changed','Use your new password from now on. '+changedText(result))
        return result
      }catch(error){
        report('Password not changed',UNFINISHED)
        throw error
      }finally{owner.savingPassword=false}
    },
  })
}
function closeSession(){
  const old=account
  if(!old)return
  account=null
  setPhotoLoader(null)
  old.reload?.drop()
  idle.check()
  old.lifetime.abort()
  clearAISession(old.aiSession)
  old.sync?.close()
  old.vault?.close()
  old.drive.connection=null
  notify('')
}
function finishLogout(forgotten){
  forgetAlignments()
  const paused=signOut(profile)
  if(account)lock()
  else gate()
  forgotten?.then(ok=>{if(!ok)notify('Could not forget Drive access. Revoke Hair Stills in your Google Account before sharing this browser.')})
  if(!paused)message('Journal locked','<p>This browser could not save your log-out choice. A passkey may still work after reopening. Turn off device unlock before sharing this browser.</p>')
}
function lock(){
  if(!account)return
  if(account.savingPassword)passwordNotes.set(profile.slot,'Your new password was still being saved. Try it first, then the one before it. If you changed it again in another tab, use that one.')
  closeSession()
  gate()
  // With a keyboard, typing can start at once. On a phone it would pop up over the page.
  if(window.matchMedia?.('(pointer: fine)').matches)byId('password')?.focus()
}
document.addEventListener('visibilitychange',()=>{
  hiddenAt=document.hidden?hiddenAt??Date.now():undefined
  idle.check()
  if(!document.hidden){
    refreshIdleJournal()
    void updates.check()
  }
})
// A committed create or restore may outlive a pagehide. Only replace the
// untouched welcome screen, never interrupt another sign-in or reopen a vault.
async function refreshOpening(){
  if(account||activeView?.gate!=='home')return
  const view=controller.signal
  try{
    const saved=await exists(profile)
    if(!view.aborted&&saved&&!account){
      existing=true
      gate('unlock')
    }
  }catch{if(!view.aborted)notify('Could not check browser storage. Reload before creating a journal.')}
}
window.addEventListener('pageshow',event=>{
  steps.resume()
  // The browser brought back a page it had kept. It is locked and stays so.
  if(event.persisted)claimReload()
  void refreshOpening()
})
// Refreshing or closing would drop a paid answer that could not be stored. Nothing else asks here.
window.addEventListener('beforeunload',event=>{if(losesReport(account?.aiSession))event.preventDefault()})
window.addEventListener('pagehide',()=>{
  steps.pause()
  if(account){
    const page=Object.hasOwn(navNames,activeView?.page)?activeView.page:'overview'
    const trail=steps.trail().filter(name=>Object.hasOwn(navNames,name))
    while(trail.at(-1)===page)trail.pop()
    account.reload?.arm(account.savingPassword||stale?0:idle.remaining(),page,trail)
    return lock()
  }
  restoreSelection()
  gate()
})
window.addEventListener('online',()=>void updates.check())
function conflict(){
  stale=true
  account?.sync?.invalidate?.()
  refreshBadge()
  renderJournalNotice()
}
// A paid answer is kept on this device. Ask first only when that failed.
function askReport(action){
  const report=account?.aiSession.readAI?.()?.unsaved.find(item=>!item.kept)
  if(!losesReport(account?.aiSession))return action()
  message('Your AI report is not saved','<p>Locking removes it, and getting it again would cost another request.</p>','Lock without saving',action)
  const open=document.createElement('button')
  open.className='primary'
  open.textContent='Open report'
  open.onclick=()=>{dialog.close();go('ai',{report})}
  byId('msg-body').append(open)
}
async function leave(action){
  const signal=controller.signal
  if(beforeLeave){
    try {if(!await beforeLeave({locking:action===lock,stale}))return}
    catch {if(!signal.aborted)notify('Unable to save changes. Please retry.');return}
  }
  if(!signal.aborted)action()
}
// own marks a link inside a page, as opposed to the menu.
function go(page,options,how){
  // A Settings shortcut to Sync must resume the same selection as Close.
  if(page==='sync')options??=activeView?.options?.returnSync
  return leave(()=>showPage(page,options,how))
}
function showPage(page,options,{entry,...how}={}){
  if(!account)return
  const returns=reviewReturns(activeView,page)
  if(!entry){
    if(activeView?.page)steps.remember()
    const earlier=steps.visit(page,how)
    if(!options&&earlier)({options}=entry=earlier)
  }
  options??={}
  clearView()
  const current=account,signal=controller.signal
  // An open edit compares its photos with the saved ones.
  current.sync?.photos?.hold(page==='capture')
  const revision=current.remoteRevision,news=current.newsRevision
  activeView={page,revision,news:current.newsRevision,options,returns,empty:!current.store.get().sessions.length}
  const changedHere=()=>followsSwaps.includes(page)?news!==current.newsRevision:revision!==current.remoteRevision
  // Whatever is refused needs a way out on the page.
  const askRefresh=()=>{if(!signal.aborted&&changedHere()){activeView.asks=true;renderJournalNotice()}}
  const outdated=()=>(askRefresh(),Object.assign(new Error('Refresh this view to load the latest synced check-ins.'),{code:'VIEW_STALE'}))
  async function assertCurrent({finishOnNavigation=false}={}){
    const guard=finishOnNavigation?current.lifetime.signal:signal
    guard.throwIfAborted()
    if(current.demo)return
    for(;;){
      await current.store.settled()
      guard.throwIfAborted()
      const revisionBeforeCheck=current.vault.revision
      try{
        await current.vault.assertCurrent()
      }catch(error){
        if(error.code!=='CONFLICT'||guard.aborted)throw error
        await current.store.settled()
        guard.throwIfAborted()
        // This tab can finish applying a sync while the vault verifies the snapshot.
        if(current.vault.revision!==revisionBeforeCheck)continue
        conflict()
        throw error
      }
      guard.throwIfAborted()
      if(changedHere()&&['settings','drive'].includes(page))throw outdated()
      return
    }
  }
  if(!current.demo){
    const recheck=()=>assertCurrent().catch(()=>{})
    changes?.addEventListener('message',recheck,{signal})
    window.addEventListener('focus',recheck,{signal})
  }
  const ctx={demo:current.demo,signal,options,revision:followsSwaps.includes(page)?news:revision,changedHere,askRefresh,get:current.store.get,
    counts:current.demo?null:counts,
    assertCurrent,drive:current.drive,sync:current.sync,access:current.access,
    vault:current.vault,settled:current.store.settled,aiSession:current.aiSession,resumeSlot:profile.slot,
    lock:()=>askReport(()=>leave(lock)),logOut:()=>askReport(()=>leave(()=>finishLogout(current.access?.forget()))),
    async openMerged({vault,options},connection){
      if(signal.aborted||account!==current||connection!==current.drive.connection){vault.close();return}
      const remembered=await preferDriveTarget(connection.accountId,vault.journalId,options)
      if(signal.aborted||account!==current||connection!==current.drive.connection){vault.close();return}
      closeSession()
      profile=options
      existing=true
      enter(vault,vault.journal,connection)
      changes?.postMessage('changed')
      notify(remembered?'Merge saved here. Check Drive sync before switching devices.':'Merge saved here. Choose the merged journal from Drive next time.')
    },
    switchAccount:GOOGLE_CLIENT_ID?()=>askReport(()=>leave(()=>{lock();forgetAlignments();googleStart()})):null,
    openAccess:(root,changed)=>accessPanel(root,ctx,changed),openAISettings:root=>mountAISettings(root,ctx),
    beginTask,sessionNotice:text=>{if(account===current)notify(text)},
    privateData:current.privateData,
    eraseJournal:(mode,report,options)=>eraseJournal(current,mode,report,options),
    // What else belongs to this Google account, in Drive and in this browser.
    accountPlan:async()=>{
      const {accountId}=current.drive.connection
      const [{journals:drive,damaged},local,all]=await Promise.all([current.sync.otherJournals(),
        linkedJournals(profile,accountId,{exists,originalId:vaultStore.originalId,originalRevision:vaultStore.originalRevision,checkpoint}),
        savedJournals(profile,null,{exists,originalId:vaultStore.originalId,checkpoint})])
      return {drive,local,damaged,staying:all.length-local.length}
    },
    openBackupImport:root=>mountBackupImport(root,ctx),
    closeSettings:()=>{
      if(signal.aborted)return
      if(options.returnSync)go('sync',options.returnSync,{replace:true})
      else if(steps.previous())steps.back()
      else go('overview',{},{replace:true})
    },
    // A step inside the page that Back should undo first, or null.
    onBack:fn=>{if(!signal.aborted)layers.setPart(fn)},
    checkUpdate:()=>updates.check({manual:true}),updateNow:updates.updateNow,whatsNew,
    getUpdates:()=>updateState,refreshUpdates:()=>{
      updates.refreshBlock()
      renderUpdates()
    },
    notify:text=>{if(!signal.aborted)notify(text)},
    go:(destination,options)=>{
      if(signal.aborted)return
      // Capture the exact slots before navigation or provider setup can yield.
      if(destination==='ai'||destination==='chat'){
        try{rememberSelection(current.store.get(),options)}
        catch(error){
          if(page==='capture'){
            notify('Check-in saved. Choose the photos again to start a review.')
            go('journal')
          }else notify(error.message)
          return
        }
      }
      go(destination,options,{own:true})
    },
    // A page that can take in synced changes by itself needs no notice.
    onJournalChange:fn=>{if(!signal.aborted)activeView.follow=fn},
    beforeLeave:fn=>{
      if(!signal.aborted)beforeLeave=fn
      return ()=>{if(beforeLeave===fn)beforeLeave=null}
    },
    update:async (mutator,{finishOnNavigation=false}={})=>{
      const finish=beginTask()
      try {
        await current.store.update(next=>{
          if(changedHere()&&['overview','journal','compare','insights','settings','drive'].includes(page))throw outdated()
          return mutator(next)
        },finishOnNavigation?undefined:signal)
        if(account===current&&!current.demo){
          changes?.postMessage('changed')
          current.sync.changed()
        }
      }
      catch(e){if(account===current&&e.code==='CONFLICT')conflict();throw e}
      finally{finish()}
    }}
  document.title='Hair Stills · '+(navNames[page]??({settings:'Settings',sync:'Drive sync',drive:'Export photos',ai:'AI review'})[page])
  header(page)
  const notice=document.createElement('aside')
  notice.id='journal-change'
  notice.className='hm-journal-change hm-heading'
  notice.hidden=true
  const description=document.createElement('p')
  description.setAttribute('role','status')
  const refresh=document.createElement('button')
  refresh.textContent='Refresh view'
  refresh.onclick=()=>{
    if(!signal.aborted)go(page,page==='compare'?comparisonReturn(activeView):options)
  }
  notice.append(description,refresh)
  main.append(notice)
  if(!ctx.demo)mountSyncNotice(main,{sync:current.sync,get:()=>current.store.get(),signal,review:page==='sync'?null:()=>go('sync'),
    erase:page==='settings'?null:()=>go('settings',{section:'delete'}),
    reconnecting:()=>!!current.access?.reconnecting()})
  if(!ctx.demo)mountPhotoNotice(main,{photos:current.sync.photos,sync:current.sync,signal,connect:page==='sync'?null:()=>go('sync'),
    reconnecting:()=>!!current.access?.reconnecting()})
  const outlet=document.createElement('div')
  main.append(outlet)
  const mount={overview:current.store.get().sessions.length?(root,context)=>mountOverview(root,context,icon):mountJournal,journal:mountJournal,capture:mountCapture,compare:mountCompare,chat:mountChat,ai:mountAI,drive:mountDrive,sync:mountSync,settings:mountSettings,insights:mountInsights}[page]
  if(!ctx.demo&&['settings','chat','ai'].includes(page)){
    outlet.textContent='Opening…'
    void prepareAI(ctx).then(()=>{
      if(signal.aborted)return
      outlet.replaceChildren()
      cleanup=mount(outlet,ctx)
      activeView.snapshot=ctx.snapshot
      renderUpdates()
    })
  }else{
    cleanup=mount(outlet,ctx)
    activeView.snapshot=ctx.snapshot
  }
  renderJournalNotice()
  renderUpdates()
  main.focus({preventScroll:true})
  layers.settle()
  steps.sync()
  if(entry)restoreScroll(entry.top,signal)
}
// A completed pull should not leave an idle journal showing the previous
// check-in under a Synced badge. Preserve open controls and reading position.
// These pages find a photo again after this device swapped it for its smaller
// version. Only a change from another device asks for a refresh.
const followsSwaps=['overview','journal','compare','insights','ai']
function refreshIdleJournal(){
  if(!account||!['overview','journal'].includes(activeView?.page)||activeView.revision===account.remoteRevision||
      stale||document.hidden||beforeLeave||pendingJobs||dialog.open||main.querySelectorAll('dialog[open]').length||updateState.applying||
      (window.scrollY!==0&&activeView.news!==account.newsRevision)||byId('journal-query')?.value||byId('angle')?.selectedIndex>0||
      byId('from')?.value||byId('to')?.value||main.querySelectorAll('details[open]').length||
      (document.activeElement!==main&&document.activeElement!==document.body)||
      document.getSelection?.()?.isCollapsed===false)return false
  const top=window.scrollY
  showPage(activeView.page,activeView.options)
  if(top)restoreScroll(top,controller.signal)
  return true
}
function renderJournalNotice(){
  const notice=byId('journal-change')
  if(!notice||!account||!activeView?.page)return
  const quiet=[...followsSwaps,'settings'].includes(activeView.page)&&activeView.news===account.newsRevision&&!activeView.asks
  const changed=activeView.revision!==account.remoteRevision&&!activeView.follow&&!quiet
  // An empty page has nothing to lose. Show the first check-ins as they arrive.
  if(changed&&!stale&&activeView.empty&&['overview','journal'].includes(activeView.page)&&account.store.get().sessions.length){
    queueMicrotask(()=>{if(activeView?.empty&&['overview','journal'].includes(activeView.page))showPage(activeView.page,{})})
    return
  }
  if(!stale)activeView.follow?.()
  notice.hidden=!stale&&!changed
  if(notice.hidden)return
  const description=notice.firstElementChild
  const text=stale?'Your journal was changed in another tab. Reload and enter your password to continue here. An unfinished check-in is kept up to its last automatic save.':
    activeView.page==='capture'?'The journal changed while this draft was open.':'Refresh this view to see the latest saved changes.'
  if(description.textContent!==text)description.textContent=text
  const action=notice.lastElementChild
  action.hidden=!stale&&activeView.page==='capture'
  if(stale&&action.textContent!=='Reload and continue'){
    action.textContent='Reload and continue'
    action.onclick=()=>location.reload()
  }
}

// The new check-in says where it is now. The label follows the upload.
const savedPlace=sync=>{
  const state=sync?.read?.()
  return state?.enabled&&state.result.kind==='synced'&&!state.unsaved?'On this device and in Drive':'On this device'
}
function mountJournal(root,ctx){
  const j=ctx.get(),sessions=newestFirst(j),source=selectionSource(j)
  const {viewNames:names,sessionNames:titles}=source
  const baseline=sessions.find(row=>row.id===j.prefs.baseline)
  const urls=[]
  const savedId=ctx.options.savedId
  delete ctx.options.savedId
  // A backdated import can be many pages down. Bring that exact visit into view.
  if(savedId){
    ctx.options.focusId=savedId
    // Show enough dates to include it, without hiding the others behind a filter.
    ctx.options.limit=Math.max(8,sessions.findIndex(row=>row.id===savedId)+1)
  }
  let limit=8, matches=sessions, originId
  ctx.snapshot=()=>({...ctx.options,limit,focusId:originId})
  const resume=!!j.draft
  if(savedId&&!ctx.demo)ctx.sync?.subscribe?.(()=>{
    const place=byId('saved-place'),text=savedPlace(ctx.sync)
    if(place&&place.textContent!==text)place.textContent=text
  },ctx.signal)
  let saving=false
  async function change(fn,notice,focusId){
    if(saving||ctx.signal.aborted)return
    saving=true
    root.setAttribute('aria-busy','true')
    try{
      await ctx.update(fn)
      if(ctx.signal.aborted)return
      ctx.notify(notice)
      const options={...ctx.options,focusId,limit}
      if(!ctx.get().sessions.some(row=>row.id===options.sessionId))delete options.sessionId
      ctx.go('journal',options)
    }catch(error){
      ctx.notify(error.code==='VIEW_STALE'?error.message:'Could not save. Check your storage or reopen the journal.')
    }finally{
      root.removeAttribute('aria-busy')
      saving=false
    }
  }
  // Overview guides the first check-in. Journal only says what will appear there.
  const journalPage=activeView.page==='journal'
  root.className='stack hm-history'
  const tools=`<details name="journal-tools" class="hm-journal-tools journal-search">
      <summary aria-label="Search &amp; filter" title="Search &amp; filter">${icon('search')}</summary>
      <div class="stack">
        <input type="search" id="journal-query" aria-label="Search journal">
        <div class="row"><label>From<input type="date" id="from"></label><label>To<input type="date" id="to"></label></div>
      </div>
    </details>
    <details name="journal-tools" class="hm-journal-tools">
      <summary aria-label="Journal layout" title="Journal layout">${icon('layout')}</summary>
      <div class="row">
        <label><input type="checkbox" id="home-compact"> Compact photos</label>
        <label><input type="checkbox" id="home-notes"> Show notes</label>
        <small>${ctx.demo?'For this view':'On this browser'}</small>
      </div>
    </details>`
  root.innerHTML=`<div class="journal-toolbar"><h1>${sessions.length||journalPage?'Journal':'Your first check-in'}</h1>
      ${sessions.length?tools:''}</div>
    ${resume?'<div class="hm-overview"><button id="new" class="primary">Resume draft</button><small>'+dateLabel(j.draft.date)+'</small><button class="quiet" id="discard">Discard draft</button></div>':''}
    ${sessions.length?`<p class="hm-note" id="reminder-summary" hidden></p>
      <div class="journal-results"><p class="hint" role="status" id="match-count"></p><button class="quiet" id="reset-search" hidden>Clear filters</button></div>`:
      journalPage?`<div class="hm-empty stack"><p>No check-ins yet. Each one you save appears here by date.</p>
      ${resume?'':'<button id="new" class="primary">'+icon('capture')+'Start your first check-in</button>'}</div>`:
      `<div class="hm-empty stack"><p>Start with one photo. You can add other angles anytime.</p>
      ${resume?'':'<button id="new" class="primary">'+icon('capture')+'Take or import a photo</button>'}
      ${angleExamples(j.prefs.views)}</div>`}
    <div id="records" class="stack"></div><button id="more" hidden>Show more dates</button>`
  if(byId('new'))byId('new').onclick=()=>ctx.go('capture')
  if(sessions.length){
    customizeJournal(root,ctx)
    journalReminder(root,ctx,sessions[0].date,today)
  }
  if(resume)byId('discard').onclick=()=>message('Discard draft?','<p>Unsaved changes and draft photos will be lost. Your saved check-ins will stay.</p>','Discard',()=>change(next=>{next.draft=null},'Draft discarded.'))
  // An event noted for a day without a check-in stands between its neighbors,
  // not inside the check-in that happens to store it. A search keeps it with its match.
  const eventText=(event,day)=>'<strong>'+esc(EVENT_NAMES[event.type]+(day?' · '+dateText(day):''))+'</strong>'+
    (eventNote(event)?'<span class="hm-text">'+esc(eventNote(event))+'</span>':'')
  const between={above:new Map(),below:new Map()}
  for(const s of sessions)for(const event of s.events??[]){
    const day=eventDate(event,s)
    if(sessions.some(row=>row.date===day))continue
    const earlier=sessions.find(row=>row.date<day)
    const [side,id]=earlier?['above',earlier.id]:['below',sessions.at(-1).id]
    between[side].set(id,[...(between[side].get(id)??[]),{event,day}].sort((a,b)=>b.day.localeCompare(a.day)))
  }
  function addEvents(list=[]){
    for(const {event,day} of list){
      const row=document.createElement('p')
      row.className='hm-event hm-event-day'
      row.innerHTML=eventText(event,day)
      byId('records').append(row)
    }
  }
  function add(s){
    const all=matches.length===sessions.length
    if(all)addEvents(between.above.get(s.id))
    const el=document.createElement('article')
    el.className='stack hm-record'
    const pinned=s.id===j.prefs.baseline
    const pair=checkInPair(sessions,sessions.indexOf(s),baseline)
    // Offer only a comparison that has two photos of the same area to show.
    const comparable=row=>row&&Object.keys(row.photos).some(view=>s.photos[view])
    const reference=comparable(pair.reference)?pair.reference:null
    const prior=comparable(pair.prior)?pair.prior:null
    const showPrior=prior&&prior!==reference
    const compareLabel=reference&&'Compare with '+(reference===baseline?'your starting photo':titles.get(reference.id))
    const title=esc(titles.get(s.id))
    const receipt=savedId===s.id?'<span class="hm-tag" role="status"'+(ctx.demo?'':' id="saved-place"')+'>'+(ctx.demo?'Sample saved':savedPlace(ctx.sync))+'</span>':''
    const events=(s.events??[]).map(event=>{
      const day=eventDate(event,s)
      if(all&&!sessions.some(row=>row.date===day))return ''
      return '<p class="hm-event">'+eventText(event,day===s.date?'':day)+'</p>'
    }).join('')
    const length=s.observations?.find(item=>item.metric==='32'&&item.view==='')?.value
    const areas=(s.observations??[]).filter(item=>item.metric==='32'&&item.view)
    const facts=[length===undefined?'':length+' cm long · Overall',
      ...areas.map(({view,value})=>value+' cm long · '+(labels(j)[view]??'Custom angle')),
      s.condition==='unknown'?'':s.condition[0].toUpperCase()+s.condition.slice(1)+' hair'].filter(Boolean).join(' · ')
    // Lengths stand beside the date. Ratings get a line each, with the angle they belong to.
    const ratings=recordedReadings(s).filter(({metric})=>metric!=='32')
    const ratingText=({text,view},shown)=>text+(view&&shown?' · '+(names[view]??'Custom angle'):'')
    el.innerHTML=`<div class="record-heading">
        <div class="row"><h2>${title}</h2>${receipt}${pinned?'<span class="hm-tag">Starting photo</span>':''}
          ${facts?'<small>'+esc(facts)+'</small>':''}</div>
        <details class="hm-record-tools" name="check-in-actions">
          <summary aria-label="Check-in options · ${title}" title="Check-in options">${icon('more')}</summary>
          <div class="row">
            ${showPrior?'<button data-action="prior">Compare with previous</button>':''}
            ${ctx.demo?'':'<button data-action="edit">Edit</button>'}
            <button data-action="ai">AI review</button>
            <button data-action="pin">${pinned?'Stop using as starting photo':'Use as starting photo'}</button>
            ${ctx.demo?'':'<button class="quiet danger" data-action="remove">Delete</button>'}
          </div>
        </details>
      </div>
      <div class="hm-strip"></div>
      ${ratings.length?'<ul class="hm-ratings" aria-label="Ratings">'+ratings.map(item=>'<li><strong>'+esc(item.name)+'</strong> '+esc(ratingText(item,true))+'</li>').join('')+'</ul>':''}
      ${events}${s.notes?'<p class="hm-text">'+esc(s.notes)+'</p>':''}
      ${reference?'<button class="quiet" data-action="compare">'+icon('compare')+esc(compareLabel)+'</button>':''}`
    const gallery=[]
    for(const [view,photo] of Object.entries(s.photos)){
      const url=URL.createObjectURL(photo.blob);urls.push(url)
      const b=document.createElement('button')
      b.className='hm-thumb'
      b.innerHTML='<figure><img loading="lazy" alt="" src="'+url+'"><figcaption>'+esc(names[view])+(copyLabel(photo)&&' · '+copyLabel(photo))+'</figcaption></figure>'
      showPhoto(b.querySelector('img'),photo,ctx.signal)
      const index=gallery.length
      gallery.push({url,name:names[view],photo,notes:ratings.filter(item=>item.view===view).map(item=>item.name+': '+ratingText(item))})
      b.onclick=()=>showGallery(root,ctx,titles.get(s.id),gallery,index)
      el.querySelector('.hm-strip').append(b)
    }
    function compare(other){
      // Keep All angles following later date changes in Compare.
      if(ctx.changedHere()){ctx.askRefresh();return ctx.notify('The journal changed. Refresh this view before comparing.')}
      originId=s.id
      ctx.go('compare',{sessionIds:[other.id,s.id]})
    }
    function eventsAfterDelete(){
      const name=event=>'<strong>'+esc(EVENT_NAMES[event.type]+' ('+dateText(eventDate(event,s))+')')+'</strong>'
      const kept=j.sessions.length>1?(s.events??[]).filter(event=>eventDate(event,s)!==s.date):[]
      const lost=(s.events??[]).filter(event=>!kept.includes(event))
      return (lost.length?'<p>This also deletes '+lost.map(name).join(', ')+'.</p>':'')+
        (kept.length?'<p>'+kept.map(name).join(', ')+(kept.length>1?' stay':' stays')+' in your journal.</p>':'')
    }
    const actions={
      compare:()=>compare(reference),
      prior:()=>compare(prior),
      ai:()=>{originId=s.id;openSelection(ctx,ctx.changedHere()?source:selectionSource(ctx.get()),'ai',[s],Object.keys(s.photos))},
      edit:()=>resume&&s.id!==j.draft.id?notify('Finish or discard your current draft before editing another date.'):ctx.go('capture',{editId:s.id}),
      pin:()=>change(next=>{next.prefs.baseline=pinned?null:s.id},pinned?'No longer your starting photo.':'Set as your starting photo. Compare measures change from it.',s.id),
      remove:()=>{
        const pictures=pictureChoice(ctx,next=>removeSession(next,s.id))
        message('Delete this check-in?','<p>This removes the photos, earlier versions, notes and linked reviews for <strong>'+title+'</strong>.'+(j.draft?.id===s.id?' This also deletes your unfinished edits to this check-in.':'')+''+(pictures?' Your other devices delete it too.':'')+'</p>'+eventsAfterDelete()+'<p>'+(pictures?'Older encrypted versions in Drive, exported':'Exported')+' files and downloaded backups can still contain this check-in. This cannot be undone.</p>','Delete',async()=>{
          try{await pictures?.save()}catch{return ctx.notify('Could not save your choice. Try again.')}
          await change(next=>removeSession(next,s.id),'Check-in deleted.'+(pictures?.text()??''))
        })
        if(pictures)byId('msg-body').firstElementChild.after(pictures.root)
      }
    }
    el.querySelectorAll('[data-action]').forEach(b=>b.onclick=actions[b.dataset.action])
    byId('records').append(el)
    if(all)addEvents(between.below.get(s.id))
    if(ctx.options.focusId===s.id){
      delete ctx.options.focusId
      queueMicrotask(()=>{
        if(!el.isConnected)return
        const heading=el.querySelector('h2')
        heading.tabIndex=-1
        heading.focus({preventScroll:true})
        // After a save, show the whole check-in with its photo, clear of the phone's menu.
        if(savedId)el.scrollIntoView({block:'nearest'})
        else heading.scrollIntoView({block:'center'})
      })
    }
  }
  const more=byId('more')
  const release=()=>urls.splice(0).forEach(url=>URL.revokeObjectURL(url))
  // A button that reveals only one or two dates is not worth a tap.
  const page=shown=>matches.length-shown<3?matches.length:shown
  function display(){
    release()
    byId('records').replaceChildren()
    limit=page(ctx.options.limit??8)
    delete ctx.options.limit
    matches.slice(0,limit).forEach(add)
    more.hidden=limit>=matches.length
  }
  more.onclick=()=>{
    const first=limit
    limit=page(first+8)
    matches.slice(first,limit).forEach(add)
    more.hidden=limit>=matches.length
    const heading=byId('records').querySelectorAll('.hm-record')[first]?.querySelector('h2')
    if(heading){heading.tabIndex=-1;heading.focus()}
  }
  if(sessions.length){
    const search=byId('journal-query'),from=byId('from'),to=byId('to')
    const count=byId('match-count'), reset=byId('reset-search')
    if(ctx.options.filters){
      const saved=ctx.options.filters
      search.value=saved.query
      from.value=saved.from
      to.value=saved.to
      search.closest('details').open=saved.open
    }
    function filter(){
      const exact=ctx.options.sessionId
      const includeNotes=byId('home-notes').checked
      search.placeholder=includeNotes?'Notes, topics, angles, events, dates':'Topics, angles, events, dates'
      matches=exact?sessions.filter(row=>row.id===exact):filterCheckIns(sessions,names,{query:search.value,from:from.value,to:to.value,includeNotes,titles})
      reset.hidden=!(exact||search.value.trim()||from.value||to.value)
      count.textContent=reset.hidden?'':exact&&matches.length?'Selected check-in':
        exact?'This check-in is no longer available.':
        from.value&&to.value&&from.value>to.value?'Choose an end date on or after the start date.':
        !matches.length?'No matching check-ins. Try another date or clear filters.':
        matches.length+' of '+sessions.length+' check-ins'
      display()
    }
    byId('home-notes').addEventListener('change',filter,{signal:ctx.signal})
    function changeFilters(){
      // A later sync refresh reuses these options. Retire the single-date link too.
      delete ctx.options.sessionId
      ctx.options.filters={query:search.value,from:from.value,to:to.value,open:search.closest('details').open}
      filter()
    }
    // Only a person opening the panel moves the cursor. Restored filters do not.
    search.closest('details').querySelector('summary').onclick=()=>{
      if(!search.closest('details').open)requestAnimationFrame(()=>search.focus())
    }
    search.closest('details').ontoggle=()=>{
      if(ctx.options.filters)ctx.options.filters.open=search.closest('details').open
    }
    for(const control of [search,from,to])control.oninput=changeFilters
    reset.onclick=()=>{
      search.value=from.value=to.value=''
      changeFilters()
      const tools=search.closest('details')
      if(tools.open)search.focus()
      else tools.querySelector('summary').focus()
    }
    const layout=byId('home-compact').closest('details')
    layout.open=!!ctx.options.layout
    layout.ontoggle=()=>{ctx.options.layout=layout.open}
    filter()
  }else display()
  return release
}
void updates.check()
window.setInterval(()=>{if(!document.hidden)void updates.check()},60*60*1000)
// A refresh of this tab reopens its journal without the password.
async function reopen(claim){
  const session=await takeReload(claim).catch(()=>null)
  if(!session||signedOut(session.options)||activeView)return false
  const vault=await vaultStore.unlockAfterReload(session.pass,session.options).catch(()=>null)
  if(!vault)return false
  const connection=session.drive&&GOOGLE_CLIENT_ID?
    await vault.openPrivate('reload/'+claim.id,session.drive).then(readConnection).catch(()=>null):null
  if(activeView){vault.close();return true}
  profile=session.options
  existing=true
  // No view exists yet for the first page to replace.
  controller??=new AbortController()
  enter(vault,vault.journal,connection,false,null,Object.hasOwn(navNames,claim.page)?claim.page:'overview',
    claim.trail?.filter(name=>Object.hasOwn(navNames,name)),true)
  return true
}
const claim=claimReload()
let clockIsOff=false
async function loadProfile(){
  if(claim&&await reopen(claim))return
  await finishErase()
  const [result,saved]=await Promise.all([returnGoogle(GOOGLE_CLIENT_ID),exists(profile)])
  existing=saved
  if(!existing&&profile.slot){
    profile={}
    existing=await exists(profile)
  }
  // Leaving this page while the callback or storage check is in flight
  // already reset the gate. Never resume that superseded Google attempt.
  if(activeView)return
  clockIsOff=!!result.clock
  // Someone who signs in again wants the access.
  if(result.connection)void accountSlot(result.connection.accountId).then(slot=>{if(localStorage.getItem(accessLeft)===slot)clearAccessLeft()}).catch(()=>{})
  if(result.connection&&result.ticket!==undefined)tickets.set(result.connection,result.ticket)
  if(result.connection&&result.resume){
    const target=result.resume==='browser'?{}:{slot:result.resume}
    const available=await exists(target)
    if(available&&(!target.slot||result.fromEntry)){
      const id=await vaultStore.originalId(target).catch(()=>null)
      const savedLink=id&&await checkpoint(target.slot?vaultDatabase(target)+':'+id:id).read().catch(()=>undefined)
      if(activeView)return
      if(!id||savedLink===undefined){
        gate()
        notify('Could not check the Drive connection. Unlock locally and try again.')
        return
      }
      if((result.fromEntry||savedLink?.enabled)&&savedLink?.accountId!==result.connection.accountId){
        gate()
        keepMessage(savedLink?wrongAccount(result.connection.email):'This journal does not use Google Drive yet. Unlock it, then connect Google Drive.')
        return
      }
    }
    if(activeView)return
    if(!available){gate();notify('Journal unavailable. Reopen the journal and try again.');return}
    priorGoogleSelection={profile,existing}
    profile=target
    existing=true
    return gate('unlock',result.connection,{resumeSync:result.fromEntry?false:{selection:result.selection},autoDevice:true})
  }
  if(result.connection)return googleStart(result.connection)
  gate(undefined,null,{autoDevice:!result.error})
  if(result.error)keepMessage(result.error)
}
loadProfile().then(()=>{
  if(clockIsOff)keepMessage('Check the date and time on this device. New check-ins would get the wrong date.')
},()=>{
  main.innerHTML='<h1>Storage is unavailable</h1><p>Allow local site data or use a regular browser window, then reload. Your data has not been replaced.</p><button>Retry</button>'
  main.querySelector('button').onclick=()=>location.reload()
})
