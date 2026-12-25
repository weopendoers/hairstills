import { GOOGLE_CLIENT_ID } from './config.mjs'
import { connectWindow, ExportError } from './google.mjs'
import { createCloud } from './cloud.mjs'
import { inventory, prepareUploads, rememberUploads, getHD, keepPreview, SyncError } from './photo-sync.mjs'
import { emptyJournal, labels } from './shared.mjs'
import { create, restore } from './vault.mjs'
import { driveError } from './journal-sync.mjs'
import { journalFingerprint, journalGraph } from './journal-sync-engine.mjs'
import { checkpoint, initialCheckpoint } from './journal-sync-state.mjs'

export { createJournalSync } from './journal-sync.mjs'

function el(tag,text='',cls=''){
  const node=document.createElement(tag)
  node.textContent=text
  node.className=cls
  return node
}
function button(label,action,cls=''){
  const b=el('button',label,cls)
  b.type='button'
  b.onclick=action
  return b
}
const hint=text=>el('p',text,'hint')
const panel=title=>{
  const section=el('section','','panel stack')
  section.append(el('h2',title))
  return section
}
const readableSize=bytes=>{
  if(!bytes)return '0 bytes'
  if(bytes<1024)return bytes+' bytes'
  if(bytes<1024*1024)return Math.round(bytes/1024)+' KiB'
  if(bytes<1024*1024*1024)return (bytes/(1024*1024)).toFixed(1)+' MiB'
  return (bytes/(1024*1024*1024)).toFixed(1)+' GiB'
}
const newest=(a,b)=>b.date.localeCompare(a.date)||b.created-a.created

export function mountSync(root,ctx,{client=GOOGLE_CLIENT_ID,authorize=connectWindow,connect=createCloud}={}){
  root.className='stack hm-settings hm-sync'
  const {drive,signal,sync}=ctx
  const status=el('p','','hint')
  status.setAttribute('role','status')
  const journal=el('section','','panel stack hm-journal-sync')
  const transferStatus=hint('')
  transferStatus.setAttribute('role','status')
  const stopPhoto=button('Stop photo transfer',()=>sync?.stopPhoto())
  stopPhoto.hidden=true
  const content=el('div','','stack')
  const header=el('div','','hm-heading')
  const stop=button('Stop',()=>operation?.abort())
  header.append(el('h1','Drive sync'),button('Back to journal',()=>ctx.go('journal')))
  stop.hidden=true
  root.append(header,status,stop)
  if(sync&&!ctx.demo&&client)root.append(journal)
  root.append(transferStatus,stopPhoto,content)
  if(ctx.demo || !client){
    status.textContent=ctx.demo?'The sample stays offline.':'This site has no Drive connection. You can still export photos by date.'
    if(ctx.get().sessions.length)content.append(button('Export photos',()=>ctx.go('drive')))
    return
  }
  let operation,rows=null,urls=[],expiry,photoWasBusy=false,lastConnection=drive.connection
  const release=()=>{for(const url of urls)URL.revokeObjectURL(url);urls=[]}
  const disconnect=()=>{
    clearTimeout(expiry)
    if(sync)sync.disconnect()
    else drive.connection=null
    rows=null
  }
  function waitForExpiry(){
    clearTimeout(expiry)
    if(sync)return
    expiry=setTimeout(()=>{
      operation?.abort()
      disconnect()
      render()
      status.textContent='Google access expired. Connect again when you need Drive.'
    }, Math.max(0,drive.connection.expires-Date.now()))
  }
  function run(label,work){
    if(operation || signal.aborted)return
    const job=operation=new AbortController()
    const pending=AbortSignal.any([signal,job.signal])
    stop.hidden=false
    content.inert=true
    status.textContent=label
    status.className='hint'
    async function execute(){
      try {
        const result=await work(pending)
        pending.throwIfAborted()
        status.textContent=result||''
      }catch(e){
        if(signal.aborted)return
        if(e.reconnect)disconnect()
        status.className='problem'
        status.textContent=pending.aborted?'Stopped. Completed transfers remain. Refresh before retrying.':
          e instanceof ExportError || e instanceof SyncError ? e.message :
            driveError(e,'Could not finish. Check local storage and your connection, then refresh.')
      }finally{
        operation=null
        if(!signal.aborted){content.inert=false;stop.hidden=true;render()}
      }
    }
    return execute()
  }
  function cloud(pending,active=drive.connection){
    if(!active || active.expires<=Date.now())throw Object.assign(new ExportError('Choose your Google account again.'),{reconnect:true})
    return connect(active.token,pending)
  }
  async function refresh(pending){
    await ctx.assertCurrent()
    if(sync?.read().photoBusy)return
    const preferred=new Set(ctx.get().sessions.flatMap(s=>Object.values(s.photos).map(p=>p.remote?.fileId)))
    const result=await cloud(pending).list(preferred)
    pending.throwIfAborted()
    rows=result
    if(ctx.options.fileId && !rows.some(r=>r.fileId===ctx.options.fileId)){
      return 'Photo unavailable. Check the account and whether the file is still private in Drive.'
    }
    return 'List updated. No photos downloaded.'
  }
  function render(){
    release()
    content.replaceChildren()
    const photoBusy=sync?.read().photoBusy
    if(!drive.connection){
      const intro=panel('Connect your Drive')
      intro.append(el('p','Connect to sync your encrypted journal or manage readable photo copies.'),
        hint('Google grants access to files used with Hair Stills. Choose which feature to use after checking the account below.'))
      intro.append(button('Connect Google Drive',()=>run('Choose your account in the sign-in window…',async pending=>{
        const account=await authorize(client,pending)
        pending.throwIfAborted()
        if(sync)await sync.connected(account)
        else drive.connection=account
        waitForExpiry()
        return refresh(pending)
      }),'primary'))
      content.append(intro)
      return
    }
    const account=panel('Connected to Google Drive')
    const actions=el('div','','row')
    const refreshButton=button('Refresh photo list',()=>run('Checking dates and angles…',refresh))
    refreshButton.disabled=Boolean(photoBusy)
    actions.append(refreshButton,button('Disconnect',()=>{
      disconnect()
      status.textContent='Disconnected. Drive files are unchanged.'
      render()
    },'quiet'))
    account.append(el('strong',drive.connection.email),actions,el('h3','Readable photo copies'),
      hint('These are separate JPEG exports. Deleting a check-in here leaves its Drive photo copies intact. Locking ends your connection.'))
    content.append(account)
    if(!rows||photoBusy)return
    const j=ctx.get()
    const {pending,previews,full,available,conflicts}=inventory(j,rows)
    const names=labels(j)
    const title=r=>[r.date,new Date(r.created).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}),names[r.viewId]||'Custom angle'].join(' · ')
    const choice=ctx.options.fileId
    const downloads=[...previews,...available].sort(newest)
    account.append(hint(full.length+' in both places · '+previews.length+' local previews · '+available.length+' only in Drive'))
    if(conflicts.length)account.append(hint(conflicts.length+' unavailable or conflicting photos skipped. Check your account, dates and retakes. No files were overwritten.'))
    if(downloads.length){
      const download=panel('Get photos from Drive')
      download.append(hint('Pick a photo to keep its full saved resolution here. New check-ins have an unknown hair condition and no notes.'))
      downloads.sort((a,b)=>Number(b.fileId===choice)-Number(a.fileId===choice))
      const list=el('div','','stack hm-sync-list')
      const previewIds=new Set(previews.map(r=>r.fileId))
      for(const row of downloads){
        const line=el('div','','hm-heading')
        const name=title(row)
        const detail=el('div')
        detail.append(el('strong',name),hint(row.edge+' px · '+readableSize(row.size)+' in Drive · '+(previewIds.has(row.fileId)?'Local preview':'Drive only')))
        const localDate=j.sessions.find(s=>s.id===row.sessionId)?.date
        if(localDate && localDate!==row.date)detail.append(hint('Drive shows a different date. This photo will use your journal date of '+localDate+'.'))
        const b=button('Get HD',()=>transfer('Downloading one photo…',async (journalContext,sig,report,account)=>{
          await getHD(journalContext,cloud(sig,account),row,sig)
          return 'HD photo saved in your journal.'
        }),row.fileId===choice?'primary':'')
        b.setAttribute('aria-label','Get HD · '+name)
        line.append(detail,b)
        list.append(line)
      }
      download.append(list)
      content.append(download)
    }
    if(pending.length){
      const upload=panel('New photos on this device')
      upload.append(hint('Only selected photos of at least 1600 px on the long edge will upload. Google receives the JPEGs, dates, times, angle codes, sizes and identifiers.'))
      const group=el('div','','hm-sync-grid')
      const selected=new Set()
      const boxes=[]
      const send=button('',()=>transfer('Checking resolution…',async (journalContext,sig,report,account)=>{
        const chosen=pending.filter(p=>selected.has(p))
        await journalContext.assertCurrent()
        const {ready,small}=await prepareUploads(chosen,sig)
        const api=cloud(sig,account)
        let copied=0
        async function verify(item){
          await journalContext.assertCurrent()
          if(!item)return
          const session=journalContext.get().sessions.find(row=>row.id===item.sessionId)
          const photo=session?.photos[item.viewId]
          if(!photo||photo.remote?.preview||(photo.remote?.sourceId??photo.id)!==item.photoId||session.date!==item.date){
            throw new SyncError('A selected photo changed before upload. Refresh the list and review the selection.')
          }
        }
        const upload=()=>api.upload(ready,verify,
          (done,total)=>report('Confirmed '+done+' of '+total+' JPEGs in Drive…'),
          async item=>{
            await journalContext.update(next=>rememberUploads(next,[item]))
            copied++
            if(!signal.aborted&&rows)rows=[...rows.filter(row=>row.fileId!==item.fileId),item]
          },journalContext.reservePhoto)
        const locks=globalThis.navigator?.locks
        try{
          if(locks)await locks.request('hair-stills-photo-export-google',{signal:sig},upload)
          else await upload()
          sig.throwIfAborted()
        }catch(error){
          if(!copied||sig.aborted||error.reconnect)throw error
          throw new SyncError(copied+' JPEGs confirmed. '+driveError(error,'Refresh the photo list before retrying.'))
        }
        return copied+' JPEGs copied.'+(small.length?' '+small.length+' below 1600 px stayed local.':'')
      }),'primary')
      function count(){
        send.textContent='Upload '+selected.size+(selected.size===1?' photo':' photos')
        send.disabled=!selected.size
      }
      for(const item of pending){
        const tile=el('label')
        const check=el('input')
        check.type='checkbox'
        check.checked=ctx.options.dates?.includes(item.date)??false
        if(check.checked)selected.add(item)
        check.onchange=()=>{if(check.checked)selected.add(item);else selected.delete(item);count()}
        boxes.push(check)
        const img=el('img')
        img.alt=''
        img.loading='lazy'
        img.src=URL.createObjectURL(item.blob)
        urls.push(img.src)
        tile.append(img,check,el('span',title(item)+' · '+readableSize(item.blob.size)))
        group.append(tile)
      }
      const toggle=button(selected.size===pending.length?'Clear selection':'Select all new',()=>{
        const all=selected.size===pending.length
        for(const box of boxes){box.checked=!all;box.onchange()}
        toggle.textContent=all?'Select all new':'Clear selection'
      },'quiet')
      count()
      upload.append(toggle,group,send)
      content.append(upload)
    }
    if(full.length){
      const details=el('details','','panel')
      details.append(el('summary','Replace full photos with previews'))
      const tray=el('div','','stack hm-sync-list')
      details.append(hint('A 1024 px preview saves space in your journal. Backups and devices that sync this journal will use the preview.'),tray)
      for(const row of full.sort(newest)){
        const item=el('details','','panel')
        const name=title(row)
        item.append(el('summary',name+' · '+row.edge+' px · '+readableSize(row.size)+' in Drive'))
        const shrink=button('Replace full photo with preview',()=>transfer('Checking the Drive copy…',async (journalContext,sig,report,account)=>{
          const changed=await keepPreview(journalContext,cloud(sig,account),row,sig)
          return changed?'Preview saved in the journal. Use Get HD to restore full resolution.':'No space saved. Kept the full photo.'
        }))
        shrink.setAttribute('aria-label','Replace full photo with preview · '+name)
        item.append(hint('This replaces the full photo in your journal. The preview will reach linked devices when they sync, including if you enable sync later. New backups there will contain the preview. Keep the full JPEG in Drive to restore it with Get HD.'),shrink)
        tray.append(item)
      }
      content.append(details)
    }
    if(!pending.length&&!downloads.length)account.append(el('p',full.length?'No new photos to transfer.':'No photos yet. Add your first check-in to get started.'))
  }
  function transfer(label,task){
    if(operation || signal.aborted)return
    if(sync)return sync.photoTransfer(label,task)
    return run(label,pending=>task(ctx,pending,message=>{status.textContent=message},drive.connection))
  }

  if(drive.connection?.expires<=Date.now())disconnect()
  render()
  const unbind=sync?.subscribe(()=>{
    const {photoBusy,photoStatus}=sync.read()
    const connectionChanged=lastConnection!==drive.connection
    lastConnection=drive.connection
    if(transferStatus.textContent!==photoStatus)transferStatus.textContent=photoStatus
    stopPhoto.hidden=!photoBusy
    if(connectionChanged)rows=null
    const ended=photoWasBusy&&!photoBusy
    const photoChanged=photoWasBusy!==photoBusy
    photoWasBusy=photoBusy
    if(connectionChanged||photoChanged)render()
    if(ended&&drive.connection&&!operation)void run('Checking dates and angles…',refresh)
  },signal)
  const unmountJournal=sync && mountJournalControls(journal,sync,drive,signal,run)
  if(drive.connection){
    waitForExpiry()
    void run('Checking dates and angles…',refresh)
  }
  return ()=>{operation?.abort();clearTimeout(expiry);unbind?.();unmountJournal?.();release();root.replaceChildren()}
}

function versionDate(file) {
  return new Date(file.created).toLocaleString()
}

function mountJournalControls(root,sync,drive,signal,run){
  const status=hint('')
  status.setAttribute('role','status')
  const actions=el('div','','row')
  const storage=hint('')
  storage.hidden=true
  const review=el('div','','stack hm-journal-sync-review')
  const choice=el('input')
  choice.type='checkbox'
  const enable=button('Turn on journal sync',()=>run('Saving your sync choice…',pending=>sync.configure(true,pending)),'primary')
  const check=el('label','','hm-journal-sync-choice')
  const consent=el('span')
  check.append(choice,consent)
  choice.onchange=()=>{enable.disabled=!choice.checked}
  enable.disabled=true
  const pause=button('Pause journal sync',()=>run('Pausing journal sync…',pending=>sync.configure(false,pending)))
  const retry=button('Sync now',()=>sync.run(),'primary')
  let lastConflict
  root.append(el('h2','Encrypted journal sync'),
    hint('Sync saved check-ins, photos, preferences and reports. Finish or discard a draft to resume sync. Your journal password unlocks the files.'),
    hint('Hair Stills Journals in My Drive holds a full encrypted copy per version, including saved photos. All versions count toward your Drive storage. Earlier copies can include photos you later delete.'),
    status,storage,check,actions,review)
  actions.append(enable,retry,pause)

  async function download(file,pending){
    const blob=await sync.downloadVersion(file,pending)
    const url=URL.createObjectURL(blob)
    const link=el('a')
    link.href=url
    link.download='Hair Stills encrypted version '+file.revision+'.hair-stills'
    root.append(link)
    link.click()
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(url),0)
    return 'Encrypted version downloaded.'
  }

  return sync.subscribe(()=>{
    const {enabled,result,syncing,inventory,statusText:summary}=sync.read()
    storage.hidden=!enabled||!inventory||!drive.connection
    if(!storage.hidden){
      const text=inventory.count+' encrypted '+(inventory.count===1?'version':'versions')+' · '+readableSize(inventory.bytes)+' stored in Drive'
      if(storage.textContent!==text)storage.textContent=text
    }
    const text=drive.connection?'Sync this encrypted journal to '+drive.connection.email+'.':''
    if(consent.textContent!==text){
      consent.textContent=text
      choice.checked=false
      enable.disabled=true
    }
    if(status.textContent!==summary)status.textContent=summary
    check.hidden=enable.hidden=enabled||!drive.connection||result.kind==='loading'
    retry.hidden=!enabled||!drive.connection
    retry.disabled=syncing
    pause.hidden=!enabled
    if(result.kind==='conflict'&&result!==lastConflict){
      lastConflict=result
      review.replaceChildren(el('h3','Review competing versions'),
        hint('Both encrypted versions are saved in Drive. Download either version to keep a copy. Choosing a version makes it the current journal on synced devices.'))
      for(const {file,local,count} of result.choices){
        const version=el('div','','panel stack')
        const name=(local?'This device · ':'Drive version · ')+versionDate(file)
        const row=el('div','','row')
        const saveCopy=button('Download version',()=>run('Downloading encrypted version…',pending=>download(file,pending)))
        saveCopy.setAttribute('aria-label','Download '+name)
        const use=button('Use this version',()=>sync.run({id:file.id,parents:result.parents,revision:result.revision}))
        use.setAttribute('aria-label','Use '+name)
        row.append(saveCopy,use)
        version.append(el('strong',name),hint(count+' saved '+(count===1?'check-in':'check-ins')),row)
        review.append(version)
      }
    }else if(result.kind!=='conflict'&&lastConflict){
      lastConflict=null
      review.replaceChildren()
    }
  },signal)
}

export function mountGoogleStart(root,{
  signal,onOpen,onBack,client=GOOGLE_CLIENT_ID,authorize=connectWindow,connect=createCloud,
  createVault=create,restoreVault=restore,getCheckpoint=checkpoint,
}){
  root.className='stack hm-settings hm-sync'
  const status=hint('')
  status.setAttribute('role','status')
  const content=el('section','','panel stack')
  const back=button('Back',onBack,'quiet')
  const header=el('div','','hm-heading')
  header.append(el('h1','Continue with Google'),back)
  root.append(header,status,content)
  const lifetime=new AbortController()
  const pending=AbortSignal.any([signal,lifetime.signal])
  let account,task=false
  function render(){
    if(pending.aborted)return
    content.replaceChildren(el('p','Choose a Google account to restore an encrypted journal or start a new one. Your journal password unlocks your data.'))
    const choose=button('Choose Google account',()=>{
      void open('Waiting for Google…',async()=>{
        account=await authorize(client,pending)
        pending.throwIfAborted()
        await findVersions()
      })
    },'primary')
    choose.disabled=!client
    content.append(choose)
    if(!client)status.textContent='This site has no Google Drive connection.'
  }
  async function open(label,work){
    if(task||pending.aborted)return
    task=true
    content.inert=true
    status.className='hint'
    status.textContent=label
    try{await work()}
    catch(error){
      if(!pending.aborted){
        status.className='problem'
        status.textContent=error instanceof ExportError ? error.message :
          driveError(error,'Could not open the journal. Check browser storage and try again.')
      }
    }finally{
      task=false
      content.inert=false
      back.disabled=false
    }
  }
  async function findVersions(){
    status.textContent='Looking for encrypted journals…'
    const api=connect(account.token,pending)
    const files=await api.listJournals()
    const ids=new Set(files.map(file=>file.journalId))
    const versions=[]
    for(const id of ids) versions.push(...(await journalGraph(api,id)).heads)
    pending.throwIfAborted()
    versions.sort((a,b)=>b.created-a.created||a.id.localeCompare(b.id))
    status.textContent=''
    showForm(versions)
  }
  function input(form,labelText,autocomplete){
    const label=el('label','','stack')
    const field=el('input')
    field.type='password'
    field.required=true
    field.minLength=6
    field.maxLength=256
    field.autocomplete=autocomplete
    label.append(el('span',labelText),field)
    form.append(label)
    return field
  }
  function showForm(versions){
    const fresh=!versions.length
    const form=el('form','','stack')
    const select=el('select')
    const change=button('Change Google account',()=>{
      account=null
      status.textContent=''
      render()
    },'quiet')
    if(!fresh){
      const label=el('label','','stack')
      label.append(el('span','Encrypted journal version'),select)
      for(const file of versions){
        const option=el('option',versionDate(file)+' · '+file.revision.slice(0,8))
        option.value=file.id
        select.append(option)
      }
      form.append(label)
      if(versions.length>1)form.append(hint('This account has more than one current version. Choose the journal you want to open. Drive keeps the other versions available.'))
    }
    const password=input(form,fresh?'Create a journal password':'Journal password',fresh?'new-password':'current-password')
    const repeat=fresh&&input(form,'Repeat password','new-password')
    const submit=el('button',fresh?'Create and sync journal':'Restore and sync journal','primary')
    submit.type='submit'
    form.append(hint('This turns on encrypted sync for saved check-ins, photos and reports. Each version is a full copy in Hair Stills Journals in My Drive, and every copy uses Drive storage. Keep your journal password to open it on another device.'),submit)
    content.replaceChildren(el('strong',account.email),
      el('h2',fresh?'Start an encrypted journal':'Restore your encrypted journal'),form,change)
    form.onsubmit=event=>{
      event.preventDefault()
      void open(fresh?'Creating encrypted journal…':'Downloading encrypted journal…',async()=>{
        if(fresh&&password.value!==repeat.value){
          status.className='problem'
          status.textContent='Passwords do not match.'
          repeat.focus()
          return
        }
        if(account.expires<=Date.now())throw new ExportError('Google Drive access expired. Change Google account to reconnect.')
        const selected=fresh?null:versions.find(file=>file.id===select.value)??versions[0]
        let vault
        if(fresh){
          back.disabled=true
          vault=await createVault(password.value,emptyJournal())
        }else{
          const blob=await connect(account.token,pending).downloadJournal(selected)
          pending.throwIfAborted()
          status.textContent='Unlocking and saving journal…'
          back.disabled=true
          vault=await restoreVault(blob,password.value)
        }
        if(pending.aborted){vault.close();return}
        password.value=''
        if(repeat)repeat.value=''
        try{
          if(selected&&(selected.journalId!==vault.journalId||selected.revision!==vault.revision)){
            throw new ExportError('The verified backup differs from its Drive listing.')
          }
          const saved=getCheckpoint(vault.journalId)
          await saved.write(await saved.read(),initialCheckpoint(account.accountId,selected?.id??null,
            selected?vault.revision:null, selected?await journalFingerprint(vault.journal,vault.journalId):null),pending)
        }catch{
          if(pending.aborted){vault.close();return}
          // The journal itself has already been saved. Allow the user to open
          // it even if browser storage could not persist the opt-in setting.
          const local=el('button','Open saved journal','primary')
          local.type='button'
          status.className='problem'
          status.textContent='Journal saved here. Sync setup could not finish. Open the journal to retry from Settings.'
          content.replaceChildren(local)
          pending.addEventListener('abort',()=>{
            if(!local.disabled)vault.close()
          },{once:true})
          local.onclick=()=>{
            local.disabled=true
            onOpen(vault,null)
          }
          return
        }
        if(pending.aborted){vault.close();return}
        onOpen(vault,account)
      })
    }
  }
  render()
  return ()=>{lifetime.abort();root.replaceChildren()}
}
