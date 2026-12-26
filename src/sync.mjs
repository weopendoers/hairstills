import { element as el } from './ui.mjs'
import { downloadVersion, localEdge, pictures } from './linked-photos.mjs'
import { isMissing } from './photo-copies.mjs'
import {mountCheckInChoice} from './sync-choice.mjs'
import { checkSnapshot } from './photo-repair.mjs'
import { discoverVersions, findLost, mergeCandidates, previewMerge } from './drive-merge.mjs'
import { rememberLabel, rememberHint } from './drive-choice.mjs'
import { mountPassword } from './access.mjs'
import { GOOGLE_CLIENT_ID } from './config.mjs'
import { beginGoogle, sealSelection, ExportError } from './google.mjs'
import { createCloud, sha256 } from './cloud.mjs'
import { inventory, verifyInventory, PREVIEW_MIN_EDGE, prepareUploads, rememberUploads, getHD, keepPreview, SyncError } from './photo-sync.mjs'
import { emptyJournal, angleNames } from './shared.mjs'
import { create, restore } from './vault.mjs'
import { driveError } from './journal-sync.mjs'
import { journalFingerprint } from './journal-sync-engine.mjs'
import { addNotice, checkpoint, initialCheckpoint } from './journal-sync-state.mjs'

export { createJournalSync } from './journal-sync.mjs'

function button(label,action,cls=''){
  const b=el('button',label,cls)
  b.type='button'
  b.onclick=action
  return b
}
const readableNotice='Saved photos, including retakes and future check-ins, go to Photos as readable JPEGs with dates, times and angle codes. Anyone with access can see them. Journals keeps encrypted notes and photo links. Keep the JPEGs for recovery, even after deleting a check-in.'
const folderHint='If Hair Stills has no OpenDoers folder to use yet, it creates a private one.'
// Google hides folders that other apps created, so only the person can say this.
function sharedFolderChoice(){
  const label=el('label','','hm-journal-sync-choice hm-remember')
  const box=el('input')
  box.type='checkbox'
  const text=el('span','I already have an OpenDoers folder in this Drive')
  text.append(el('small',' For example from another OpenDoers app. Google then asks you to pick that folder, so you keep a single one.'))
  label.append(box,text)
  return {label,create:()=>!box.checked}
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

async function jpegDimensions(blob,edge){
  const [a,b,c]=new Uint8Array(await blob.slice(0,3).arrayBuffer())
  if(a!==255 || b!==216 || c!==255)throw new SyncError('The Drive copy is not a JPEG.')
  const url=URL.createObjectURL(blob)
  const image=el('img')
  try{
    image.src=url
    await image.decode().catch(()=>{throw new SyncError('Could not decode the Drive JPEG. Refresh the photo list and try again.')})
    const {naturalWidth:width,naturalHeight:height}=image
    if(!Number.isInteger(width)||!Number.isInteger(height)||Math.min(width,height)<1||Math.max(width,height)!==edge){
      throw new SyncError('Could not verify the JPEG dimensions. Refresh the photo list and try again.')
    }
    return width+' × '+height+' px'
  }finally{
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

// One drive object belongs to one unlocked journal. Never persist a selection,
// receipt or account address in the journal or in browser preferences.
const photoViews=new WeakMap()
const reviewedSelections=new WeakSet()
const selectionKey=item=>[item.sessionId,item.created,item.date,item.viewId,item.photoId].join('/')
function photoView(drive,options,pending){
  if(!photoViews.has(drive))photoViews.set(drive,new Map())
  const views=photoViews.get(drive)
  const id=drive.connection.accountId??drive.connection.email
  if(!views.has(id))views.set(id,{selected:new Set(),receipt:''})
  const view=views.get(id)
  if(options.dates && !reviewedSelections.has(options)){
    reviewedSelections.add(options)
    view.selected=new Set(pending.filter(item=>options.dates.includes(item.date) &&
      (!options.photoIds||options.photoIds.includes(item.photoId))).map(selectionKey))
  }
  return view
}

export function mountSync(root,ctx,{client=GOOGLE_CLIENT_ID,authorize=beginGoogle,connect=createCloud,measure}={}){
  root.className='stack hm-settings hm-sync'
  const {drive,signal,sync,options={}}=ctx
  const status=el('p','','hint')
  status.setAttribute('role','status')
  const journal=el('section','','panel stack hm-journal-sync')
  const transferStatus=el('p','','hint hm-transfer-status')
  transferStatus.setAttribute('role','status')
  const receipt=hint('')
  receipt.className='hint hm-export-receipt'
  const stopPhoto=button('Stop photo transfer',()=>sync?.stopPhoto())
  stopPhoto.hidden=true
  const content=el('div','','stack')
  const header=el('div','','hm-heading')
  const stop=button('Stop',()=>operation?.abort())
  header.append(el('h1','Drive sync'),button('Back to journal',()=>ctx.go('journal')))
  stop.hidden=true
  root.append(header,status,stop)
  const consentStatus=el('div','','row')
  const saved=hint('Automatic reconnection is saved for this journal on this device. Sync must be on.')
  async function forget(){
    const result=ctx.access?ctx.access.forget():disconnect()
    if(!ctx.access)render()
    const ok=await result
    if(signal.aborted)return
    status.textContent=ok===false?'Could not forget Drive access. Revoke Hair Stills in your Google Account before sharing this browser.':'Disconnected. Drive files are unchanged.'
  }
  const forgetSaved=button('Forget Drive access',forget,'quiet')
  const retrySaved=button('Try again now',()=>ctx.access.retry())
  function showAccess(){
    consentStatus.hidden=!ctx.access?.remembered()
    saved.textContent=ctx.access?.reconnecting()?'Reconnecting Google Drive…':'Automatic reconnection is saved for this journal on this device. Sync must be on.'
    forgetSaved.hidden=Boolean(drive.connection)
    retrySaved.hidden=ctx.access?.reconnecting()||Boolean(drive.connection)||!sync?.read().enabled||sync.read().paused
  }
  if(ctx.access){
    consentStatus.append(saved,retrySaved,forgetSaved)
    root.append(consentStatus)
    ctx.access.subscribe(showAccess,signal)
    showAccess()
  }
  const showJournal=sync&&!ctx.demo&&client
  const fromPhotos=options.dates||options.fileId
  if(showJournal&&!fromPhotos)root.append(journal)
  root.append(transferStatus,stopPhoto,receipt,content)
  if(showJournal&&fromPhotos)root.append(journal)
  if(ctx.demo || !client){
    status.textContent=ctx.demo?'The sample stays offline.':'This site has no Drive connection. You can still export photos by date.'
    if(ctx.get().sessions.length)content.append(button('Export photos',()=>ctx.go('drive')))
    return
  }
  let operation,rows=null,unavailable,urls=[],expiry,photoWasBusy=false,lastConnection=drive.connection,lastReadable,lastSynced,lastWaits,extraOpen=false
  const release=()=>{for(const url of urls)URL.revokeObjectURL(url);urls=[]}
  const folder=el('div')
  let folderCheck
  function clearFolder(){
    folderCheck?.abort()
    folder.firstElementChild?.removeAttribute('href')
    folder.replaceChildren()
    folder.hidden=true
  }
  signal.addEventListener('abort',clearFolder,{once:true})
  async function checkFolder(connection){
    const {accountId,token}=connection
    if(!accountId)return
    folderCheck=new AbortController()
    const pending=AbortSignal.any([signal,folderCheck.signal])
    function current(error){
      if(pending.aborted || drive.connection!==connection || connection.accountId!==accountId || connection.token!==token)return false
      if(!error?.reconnect && connection.expires>Date.now())return true
      disconnect()
      render()
      status.className='problem'
      status.textContent='Google Drive access expired. Connect your account again.'
      return false
    }
    try{
      const id=await cloud(pending,connection).photoFolderId(accountId)
      if(!current())return
      if(typeof id!=='string'||!/^[A-Za-z0-9_-]+$/.test(id))throw new SyncError('Folder unavailable.')
      await ctx.assertCurrent()
      if(!current())return
      const link=el('a','Open JPEG folder in Drive','drive-result-link')
      link.href='https://drive.google.com/drive/folders/'+id
      link.target='_blank'
      link.rel='noopener noreferrer'
      link.onclick=event=>{if(!current())event.preventDefault()}
      folder.replaceChildren(link,hint('If Drive asks for access, switch to the account shown here. Keep the folder private.'))
    }catch(error){
      if(!current(error))return
      folder.replaceChildren(hint('Could not verify the JPEG folder. Check its location and sharing, then refresh the photo list.'))
    }
    folder.hidden=false
  }
  const disconnect=()=>{
    clearFolder()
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
    const startedWith=drive.connection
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
        if(e.reconnect&&drive.connection!==startedWith)return
        if(e.reconnect)disconnect()
        status.className='problem'
        status.textContent=pending.aborted?'Stopped. Completed transfers remain. Refresh before retrying.':
          e instanceof ExportError || e instanceof SyncError ? e.message :
            driveError(e,'Could not finish. Check local storage and your connection, then refresh.')
      }finally{
        operation=null
        if(!signal.aborted){
          content.inert=false
          stop.hidden=true
          render()
          if(work===refresh&&drive.connection&&drive.connection!==startedWith&&!sync?.read().photoBusy)void run('Checking dates and angles…',refresh)
        }
      }
    }
    return execute()
  }
  function cloud(pending,active=drive.connection){
    if(!active || active.expires<=Date.now())throw Object.assign(new ExportError('Choose your Google account again.'),{reconnect:true})
    return connect(active.token,pending)
  }
  async function refresh(pending){
    clearFolder()
    await ctx.assertCurrent()
    if(sync?.read().photoBusy)return
    const preferred=new Set(ctx.get().sessions.flatMap(s=>Object.values(s.photos).map(p=>p.remote?.fileId)))
    const connection=drive.connection
    const blocked=new Set()
    const result=await cloud(pending).list(preferred,blocked)
    if(connection!==drive.connection)return
    status.textContent='Checking saved JPEGs…'
    await verifyInventory(ctx.get(),result,pending,blocked)
    if(connection!==drive.connection)return
    pending.throwIfAborted()
    rows=result
    unavailable=blocked
    // Folder lookup must never hold up the photo controls.
    if(rows.length)void checkFolder(connection)
    if(options.fileId && !rows.some(r=>r.fileId===options.fileId)){
      return 'The full photo is not in Google Drive any more. This device still has the smaller copy. If the photo is in Drive Trash, restore it there. If you still have it on your phone, open the check-in and choose Replace from library.'
    }
    return ''
  }
  let verificationOpen=false
  function verificationList(full,journal,account,title){
    const {token,accountId}=account
    const details=el('details')
    details.open=verificationOpen
    details.ontoggle=()=>{verificationOpen=details.open}
    const list=el('div','','stack hm-sync-list')
    details.append(el('summary','Verify matching JPEGs'),
      hint('Download one JPEG to check it against your saved photo. Nothing is saved or uploaded.'),list)
    const sessions=new Map(journal.sessions.map(session=>[session.id,session]))
    for(const row of full.sort(newest)){
      const session=sessions.get(row.sessionId)
      const {blob,id}=session.photos[row.viewId]
      const name=title({...row,date:session.date})
      const changed=()=>new SyncError('The saved photo changed. Refresh the photo list and try again.')
      async function verify(pending){
        function checkGrant(){
          pending.throwIfAborted()
          if(drive.connection!==account || account.token!==token || account.accountId!==accountId){
            throw new SyncError('Google Drive access changed. Refresh the photo list and try again.')
          }
          if(!(account.expires>Date.now()))throw Object.assign(new SyncError('Google Drive access expired. Connect your account again.'),{reconnect:true})
        }
        function checkPhoto(){
          checkGrant()
          const current=ctx.get()
          const photo=current.sessions.find(s=>s.id===row.sessionId)?.photos[row.viewId]
          if(!rows || photo?.id!==id || photo.blob!==blob || !inventory(current,rows,unavailable).full.includes(row))throw changed()
        }
        checkGrant()
        if(blob.size!==row.size || await sha256(blob)!==row.sha256)throw changed()
        await ctx.assertCurrent()
        checkPhoto()
        // download rechecks private ownership, metadata, byte count and SHA-256.
        let copy
        try{
          copy=await cloud(pending,account).download(row,checkPhoto)
        }finally{
          // A late 401 must not disconnect a newer grant.
          checkGrant()
        }
        const dimensions=await jpegDimensions(copy,row.edge)
        await ctx.assertCurrent()
        checkPhoto()
        return 'JPEG verified · '+name+' · '+dimensions+' · '+readableSize(copy.size)+'. The Drive copy matches your saved photo.'
      }
      const line=el('div','','hm-heading')
      const action=button('Verify JPEG',()=>{
        const result=run('Verifying JPEG…',verify)
        status.scrollIntoView?.({block:'nearest'})
        return result
      })
      action.setAttribute('aria-label','Verify JPEG · '+name)
      line.append(el('span',name+' · '+readableSize(row.size)),action)
      list.append(line)
    }
    return details
  }
  function render(){
    release()
    content.replaceChildren()
    receipt.textContent=''
    const photoBusy=sync?.read().photoBusy
    if(!drive.connection){
      // The next step comes first, above pausing and other choices.
      const waiting=['unanswered','offline'].includes(sync?.read().result?.kind)
      if(!fromPhotos&&!waiting)journal.before?.(content)
      const intro=panel('Connect your Drive')
      intro.append(el('p',sync?.read().enabled?'Connect Google Drive again to back up this journal. Your photos are safe on this device.':'Connect to sync your encrypted journal or manage readable photo copies.'),
        hint('Google opens in this tab. Unlock this journal again after choosing your account. Only files used with Hair Stills are accessible.'))
      const remember=el('input')
      remember.type='checkbox'
      const choice=el('label','','hm-remember')
      const title=el('span',rememberLabel)
      title.append(el('small',rememberHint))
      choice.append(remember,title)
      intro.append(choice)
      intro.append(button('Connect Google Drive',()=>run('Opening Google…',async pending=>{
        await ctx.assertCurrent()
        pending.throwIfAborted()
        const selection=await sealSelection(ctx.vault,options)
        pending.throwIfAborted()
        await authorize(client,pending,ctx.resumeSlot??'browser',globalThis,selection,remember.checked===true)
        return 'Opening Google…'
      }),waiting?'':'primary'))
      if(waiting){
        // Signing in does not end an outage. Do not make it look like the way out.
        receipt.after?.(content)
        const again=el('details','','panel')
        again.append(el('summary','Sign in to Google again'),intro)
        return content.append(again)
      }
      content.append(intro)
      return
    }
    if(!fromPhotos)receipt.after?.(content)
    const account=panel('Readable JPEG exports')
    const actions=el('div','','row')
    const refreshButton=button('Refresh photo list',()=>run('Checking dates and angles…',refresh))
    refreshButton.disabled=Boolean(photoBusy)
    actions.append(folder,refreshButton,button('Disconnect',forget,'quiet'))
    account.append(el('strong',drive.connection.email),actions,
      hint(sync?.read().readable?'Your journal needs these JPEGs to restore full photos. Keep them private and in Drive.':'Separate from encrypted sync. Anyone with access to the exported JPEGs can see them. Deleting a check-in leaves these copies in Drive.'))
    content.append(account)
    // The encrypted backup already holds every photo. Separate copies are
    // extra, so they stay folded until this person uses them.
    const used=()=>{
      const {full,previews,available,conflicts}=inventory(ctx.get(),rows,unavailable)
      return full.length||previews.length||available.length||conflicts.length
    }
    if(!fromPhotos&&showJournal&&sync.read().enabled&&!sync.read().readable&&!photoBusy&&!(rows&&used())){
      const extra=el('details','','panel hm-extra-copies')
      extra.open=extraOpen
      extra.ontoggle=()=>{if(extra.isConnected)extraOpen=extra.open}
      extra.append(el('summary','Also save separate photo files in Drive'),
        hint('Not needed for your backup. The encrypted copy includes your photos.'))
      const outer=content
      outer.replaceChildren(extra)
      const inner=el('div','','stack')
      extra.append(inner)
      inner.append(account)
      return renderPhotos(inner,account)
    }
    renderPhotos(content,account)
  }
  function renderPhotos(content,account){
    const photoBusy=sync?.read().photoBusy
    if(!rows||photoBusy)return
    const j=ctx.get()
    const {pending,previews,full,available,conflicts}=inventory(j,rows,unavailable)
    const reviewedAccount=drive.connection
    const names=angleNames(j)
    const title=r=>[r.date,new Date(r.created).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}),names[r.viewId]||'Custom angle'].join(' · ')
    const choice=options.fileId
    const view=photoView(drive,options,pending)
    const showReceipt=()=>{receipt.textContent=view.receipt?'Last export to '+drive.connection.email+' · '+view.receipt:''}
    showReceipt()
    const downloads=[...previews,...available].sort(newest)
    const counts=[[full.length,'saved here and in Drive'],[previews.length,'in Drive with a smaller copy here'],[available.length,'only in Drive'],[pending.length,'not in Drive yet']]
      .filter(([count])=>count).map(([count,label])=>count+' '+label)
    if(counts.length||!conflicts.length)account.append(hint(counts.length?'Photos · '+counts.join(' · '):'No photos here or in Drive yet.'))
    if(conflicts.length)account.append(hint(conflicts.length+' unavailable or conflicting photos skipped. Check your account, dates and retakes. No files were overwritten.'))
    if(full.length)account.append(verificationList(full,j,reviewedAccount,title))
    let downloadPanel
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
        detail.append(el('strong',name),hint(row.edge+' px · '+readableSize(row.size)+' in Drive · '+(previewIds.has(row.fileId)?'smaller copy here':'only in Drive')))
        const localDate=j.sessions.find(s=>s.id===row.sessionId)?.date
        if(localDate && localDate!==row.date)detail.append(hint('Drive shows a different date. This photo will use your journal date of '+localDate+'.'))
        const action=row.edge>=PREVIEW_MIN_EDGE?'Get HD':'Get JPEG'
        const b=button(action,()=>transfer('Downloading one photo…',async (journalContext,sig,report,account)=>{
          await getHD(journalContext,cloud(sig,account),row,sig,measure,j)
          return 'Saved the '+row.edge+' px JPEG in your journal.'
        }),row.fileId===choice?'primary':'')
        b.setAttribute('aria-label',action+' · '+name)
        line.append(detail,b)
        list.append(line)
      }
      download.append(list)
      if(choice)content.append(download)
      else downloadPanel=download
    }
    if(pending.length&&!sync?.read().readable){
      const upload=panel('New photos on this device')
      upload.append(hint('Google receives the selected JPEGs at their saved size, including small photos, plus dates, times, angle codes, sizes and identifiers. Photos go to My Drive/OpenDoers/HairStills/Photos. '+folderHint))
      const folder=sharedFolderChoice()
      const group=el('div','','hm-sync-grid')
      const {selected}=view
      const boxes=[]
      const summary=hint('')
      const send=button('',()=>transfer('Checking photos…',async (journalContext,sig,report,account)=>{
        if(account!==reviewedAccount)throw new SyncError('The Google account changed. Review the JPEGs again.')
        const chosen=pending.filter(p=>selected.has(selectionKey(p)))
        if(!chosen.length)throw new SyncError('Select at least one JPEG to export.')
        await journalContext.assertCurrent()
        const {ready,small}=await prepareUploads(chosen,sig,measure)
        const api=cloud(sig,account)
        let copied=0,bytes=0
        const originals=new Map(chosen.map(item=>[selectionKey(item),item.blob]))
        function checkSelection(item){
          const session=journalContext.get().sessions.find(row=>row.id===item.sessionId)
          const photo=session?.photos[item.viewId]
          if(!photo||photo.remote||photo.id!==item.photoId||session.date!==item.date||
            session.created!==item.created||photo.blob!==originals.get(selectionKey(item))){
            throw new SyncError('A selected photo changed before upload. Refresh the list and review the selection.')
          }
        }
        async function verify(item){
          await journalContext.assertCurrent()
          if(item)checkSelection(item)
        }
        for(const item of ready)checkSelection(item)
        const upload=()=>api.upload(ready,verify,
          (done,total)=>report('Confirmed '+done+' of '+total+' JPEGs in Drive…'),
          async item=>{
            copied++
            bytes+=item.size
            view.receipt=copied+' of '+ready.length+
              ' JPEGs confirmed · '+readableSize(bytes)+' · '+new Date().toLocaleTimeString()
            if(!signal.aborted && drive.connection===account)showReceipt()
            selected.delete(selectionKey(item))
            try{
              await journalContext.update(next=>rememberUploads(next,[item]))
            }catch(error){
              sig.throwIfAborted()
              throw new SyncError('Drive confirmed the JPEG, but the link could not be saved here. Check browser storage and refresh the photo list.')
            }
            if(!signal.aborted&&rows)rows=[...rows.filter(row=>row.fileId!==item.fileId),item]
          },journalContext.reservePhoto,journalContext.publisherId)
        const locks=globalThis.navigator?.locks
        try{
          await api.prepareParent(journalContext.publisherId,{create:folder.create()})
          if(locks)await locks.request('hair-stills-photo-export-google',{signal:sig},upload)
          else await upload()
          sig.throwIfAborted()
        }catch(error){
          if(!copied||sig.aborted||error.reconnect)throw error
          throw new SyncError(copied+' JPEGs confirmed. '+driveError(error,'Refresh the photo list before retrying.'))
        }
        return 'JPEG export confirmed.'+(small.length?' Included '+small.length+' below 1,600 px at saved resolution.':'')
      }),'primary')
      function count(){
        const chosen=pending.filter(item=>selected.has(selectionKey(item)))
        const bytes=chosen.reduce((sum,item)=>sum+item.blob.size,0)
        summary.textContent=readableSize(bytes)+' of readable JPEGs to '+drive.connection.email
        send.textContent='Upload '+chosen.length+(chosen.length===1?' photo':' photos')
        send.disabled=!chosen.length
        toggle.textContent=chosen.length===pending.length?'Clear selection':'Select all new'
      }
      for(const item of pending){
        const tile=el('label')
        const check=el('input')
        const key=selectionKey(item)
        check.type='checkbox'
        check.checked=selected.has(key)
        check.onchange=()=>{if(check.checked)selected.add(key);else selected.delete(key);count()}
        boxes.push(check)
        const img=el('img')
        img.alt=''
        img.loading='lazy'
        img.src=URL.createObjectURL(item.blob)
        urls.push(img.src)
        tile.append(img,check,el('span',title(item)+' · '+readableSize(item.blob.size)))
        group.append(tile)
      }
      const toggle=button('',()=>{
        const all=boxes.every(box=>box.checked)
        for(const [i,box] of boxes.entries()){
          box.checked=!all
          const key=selectionKey(pending[i])
          if(all)selected.delete(key)
          else selected.add(key)
        }
        count()
      },'quiet')
      count()
      folder.label.hidden=!!sync?.read().enabled
      upload.append(toggle,group,summary,folder.label,send)
      content.append(upload)
    }
    if(downloadPanel)content.append(downloadPanel)
    const replaceable=full.filter(row=>row.edge>=PREVIEW_MIN_EDGE)
    if(replaceable.length&&!sync?.read().readable){
      const details=el('details','','panel')
      details.append(el('summary','Replace full photos with previews'))
      const tray=el('div','','stack hm-sync-list')
      details.append(hint('A 1024 px preview saves space in your journal. Backups and devices that sync this journal will use the preview.'),tray)
      for(const row of replaceable.sort(newest)){
        const item=el('details','','panel')
        const name=title(row)
        item.append(el('summary',name+' · '+row.edge+' px · '+readableSize(row.size)+' in Drive'))
        const shrink=button('Replace full photo with preview',()=>transfer('Checking the Drive copy…',async (journalContext,sig,report,account)=>{
          const changed=await keepPreview(journalContext,cloud(sig,account),row,sig,undefined,measure)
          return changed?'Preview saved in the journal. Use Get HD to restore full resolution.':'No space saved. Kept the full photo.'
        }))
        shrink.setAttribute('aria-label','Replace full photo with preview · '+name)
        item.append(hint('This replaces the full photo in your journal. The preview will reach linked devices when they sync, including if you enable sync later. New backups there will contain the preview. Keep the full JPEG in Drive to restore it with Get HD.'),shrink)
        tray.append(item)
      }
      content.append(details)
    }
    if(!pending.length&&!downloads.length&&!conflicts.length)account.append(el('p',full.length?'No new photos to transfer.':'No photos yet. Add your first check-in to get started.'))
  }
  function transfer(label,task){
    if(operation || signal.aborted)return
    if(sync)return sync.photoTransfer(label,task)
    return run(label,pending=>task(ctx,pending,message=>{status.textContent=message},drive.connection))
  }

  if(drive.connection?.expires<=Date.now())disconnect()
  render()
  const unbind=sync?.subscribe(()=>{
    if(ctx.access)showAccess()
    const {photoBusy,photoStatus,readable,result}=sync.read()
    const refreshed=readable&&result?.kind==='synced'&&result.at!==lastSynced
    if(refreshed)lastSynced=result.at
    const modeChanged=readable!==lastReadable
    lastReadable=readable
    const waits=!drive.connection&&['unanswered','offline'].includes(result?.kind)
    const connectionChanged=lastConnection!==drive.connection||(!drive.connection&&waits!==lastWaits)
    lastWaits=waits
    lastConnection=drive.connection
    if((photoBusy||photoWasBusy) && transferStatus.textContent!==photoStatus)transferStatus.textContent=photoStatus
    stopPhoto.hidden=!photoBusy
    if(connectionChanged||photoBusy)clearFolder()
    if(connectionChanged){
      rows=null
      status.textContent=''
      transferStatus.textContent=''
    }
    const ended=photoWasBusy&&!photoBusy
    const photoChanged=photoWasBusy!==photoBusy
    photoWasBusy=photoBusy
    if(connectionChanged||photoChanged||modeChanged)render()
    if(ended&&!drive.connection)transferStatus.textContent='Transfer stopped. Reconnect the same Google account to check confirmed copies and continue.'
    if((refreshed||ended||(connectionChanged&&ctx.access?.remembered()))&&drive.connection&&!photoBusy&&!operation)void run('Checking dates and angles…',refresh)
  },signal)
  const unmountJournal=sync && mountJournalControls(journal,ctx,run,cloud)
  if(drive.connection){
    waitForExpiry()
    // Offline, the sync status already says what matters.
    if(globalThis.navigator?.onLine!==false)void run('Checking dates and angles…',refresh)
  }
  return ()=>{operation?.abort();clearFolder();clearTimeout(expiry);unbind?.();unmountJournal?.();release();root.replaceChildren()}
}

function versionDate(file) {
  return new Date(file.created).toLocaleString()
}

// Keep discovery separate from JPEG transfers. A paused or unlinked journal
// must have a deliberate destination before the first encrypted upload.
function mergeControls(root,ctx,cloud,refreshChoice){
  const {drive,sync,signal}=ctx
  let connection,controller,plan,mode='idle',choices=[],unavailable=0,busy=false
  const message=hint('')
  message.setAttribute('role','status')
  const body=el('div','','stack')
  const warning=hint('')
  root.append(warning,message,body)
  function reset(){
    controller?.abort()
    plan?.close()
    plan=null
    choices=[]
    unavailable=0
    warning.hidden=true
    connection=null
    busy=false
    mode='idle'
    body.replaceChildren()
    message.textContent=''
  }
  signal.addEventListener('abort',reset,{once:true})
  function show(text,problem=false){
    message.textContent=text
    message.className=problem?'problem':'hint'
  }
  function start(){
    reset()
    connection=drive.connection
    controller=new AbortController()
    const pending=AbortSignal.any([signal,controller.signal])
    mode='checking'
    show('Looking for other journals in Drive…')
    refreshChoice()
    void (async()=>{
      try{
        const result=await mergeCandidates(cloud(pending),ctx.vault.journalId,pending)
        pending.throwIfAborted()
        choices=result.choices
        unavailable=result.unavailable
        warning.hidden=!unavailable
        warning.textContent=unavailable?'Some journals have missing or competing versions. Open them separately to resolve sync before merging.':''
        if(choices.length)offer()
        else if(unavailable){
          mode='separate'
          show('You can still sync this journal separately with its current password.')
          body.replaceChildren(button('Check Drive again',start))
        }
        else {mode='empty';show('This journal keeps its current password when you sync.')}
      }catch(error){
        if(pending.aborted)return
        mode='error'
        show(driveError(error,'Could not check Drive journals. Reconnect or try again.'),true)
        body.replaceChildren(button('Check Drive again',start))
      }
      refreshChoice()
    })()
  }
  function offer(){
    mode='choose'
    show('Drive has another journal. Merge to use its password, or keep this journal separate with its current password.')
    body.replaceChildren(button('Merge with Drive journal',form,'primary'),button('Keep separate',()=>{
      mode='separate'
      show('This journal will sync separately with its current password. Other Drive journals stay unchanged.')
      body.replaceChildren(button('Review merge options',()=>{offer();refreshChoice()},'quiet'))
      refreshChoice()
    }))
    refreshChoice()
  }
  function form(){
    mode='review'
    show('Use the password you set for the Drive journal. Google sign-in is complete.')
    const fields=el('form','','stack')
    const label=el('label','Drive journal','stack')
    const versions=el('select')
    for(const version of choices){
      const option=el('option',versionDate(version)+' · '+readableSize(version.size)+' · '+version.revision.slice(0,8))
      option.value=version.id
      versions.append(option)
    }
    versions.value=choices[0].id
    label.append(versions)
    const passwordLabel=el('label','Drive journal password','stack')
    const password=el('input')
    password.type='password'
    password.autocomplete='current-password'
    password.minLength=6
    password.maxLength=256
    password.required=true
    passwordLabel.append(password)
    const submit=el('button','Preview merge','primary')
    submit.type='submit'
    const cancel=button('Cancel',start)
    fields.append(label,passwordLabel,hint('Preview checks both journals on this device. Nothing uploads until you confirm.'),submit)
    body.replaceChildren(fields,cancel)
    password.focus?.()
    fields.onsubmit=async event=>{
      event.preventDefault()
      if(busy||mode!=='review')return
      const file=choices.find(item=>item.id===versions.value)
      if(!file)return
      const pending=controller.signal
      busy=fields.inert=true
      show('Checking both journals and photos…')
      try{
        const checked=await previewMerge(ctx,cloud(pending),file,password.value,pending)
        if(pending.aborted){checked.close();return}
        plan=checked
        preview(file,pending)
      }catch(error){
        if(!pending.aborted)show(error.code==='AUTH'?'That password didn’t open the Drive journal. Check the version and try again.':
          driveError(error,'Could not check both journals. Keep both copies and retry.'),true)
      }finally{
        password.value=''
        if(!pending.aborted)busy=fields.inert=false
      }
    }
  }
  function preview(file,pending){
    mode='confirm'
    show('Review before syncing to '+connection.email)
    const {addedSessions,addedReports,duplicates,driveCount,total,bytes}=plan
    const confirm=button('Merge and sync',async()=>{
      if(busy||pending.aborted||!plan)return
      busy=body.inert=true
      show('Saving and verifying the merged journal here…')
      const finish=ctx.beginTask()
      try{
        const result=await plan.commit()
        if(pending.aborted){result.vault.close();return}
        await ctx.openMerged(result,connection)
      }catch(error){
        if(pending.aborted)return
        body.replaceChildren(button('Check both journals again',start))
        show(driveError(error,'Merge interrupted. Keep your browser data. Check storage and retry with the same journals.'),true)
      }finally{
        finish()
        body.inert=false
        if(!pending.aborted)busy=false
      }
    },'primary')
    const count=(n,label)=>n+' '+label+(n===1?'':'s')
    body.replaceChildren(el('strong',count(total,'saved check-in')+' after merge'),
      hint('Drive · '+count(driveCount,'check-in')+' · '+versionDate(file)),
      hint('From here · '+count(addedSessions,'new check-in')+' and '+count(addedReports,'review')+'.'+
        (duplicates?' Skipping '+count(duplicates,'identical record')+'.':'')),
      hint(plan.linked?readableNotice:'Saved photos, notes, reviews, custom angles and favorites will sync in an encrypted copy ('+readableSize(bytes)+'). This can bring back items deleted from Drive. Earlier versions stay available.'),
      hint('The combined journal uses the Drive baseline and capture settings.'),
      hint('Use the Drive journal password next time. The original here keeps its password, drafts, chats and device settings. It stays separate with sync off.'),
      confirm,button('Cancel',start))
    confirm.focus?.()
  }
  return {
    update(available){
      root.hidden=!available
      if(!available){if(connection)reset();return}
      if(connection!==drive.connection)start()
    },
    ready:()=>mode==='empty'||mode==='separate',
    async verify(pending){
      if(connection!==drive.connection||!this.ready())throw new ExportError('Check the Drive journals again.')
      const {choices:found,unavailable:missing}=await mergeCandidates(cloud(pending),ctx.vault.journalId,pending)
      pending.throwIfAborted()
      if(connection!==drive.connection||!this.ready()||missing!==unavailable||found.length!==choices.length||
        found.some(file=>!choices.some(old=>old.id===file.id&&old.journalId===file.journalId))){
        start()
        throw new ExportError('Drive changed. Check your sync choice again.')
      }
    },
  }
}

function mountJournalControls(root,ctx,run,cloud){
  const {sync,drive,signal}=ctx
  const status=hint('')
  status.setAttribute('role','status')
  const actions=el('div','','row')
  const storage=hint('')
  storage.hidden=true
  const review=el('div','','stack hm-journal-sync-review')
  const showQuestion=mountCheckInChoice(review,ctx)
  const choice=el('input')
  choice.type='checkbox'
  const enable=button('Turn on journal sync',()=>run('Saving your sync choice…',async pending=>{
    await merge?.verify(pending)
    if(!choice.checked||enable.hidden)throw new ExportError('Review the sync choice again.')
    await sync.configure(true,pending,false,folder.create())
  }),'primary')
  const folder=sharedFolderChoice()
  const check=el('label','','hm-journal-sync-choice')
  const consent=el('span')
  check.append(choice,consent)
  choice.onchange=()=>{enable.disabled=!choice.checked}
  enable.disabled=true
  // Pausing must not queue behind a folder scan or a photo list refresh.
  const pause=button('Pause journal sync',async()=>{
    if(pause.disabled||signal.aborted)return
    pause.disabled=true
    status.textContent='Pausing journal sync…'
    try{
      await sync.configure(false)
      if(!signal.aborted)status.textContent=sync.read().enabled?'Could not pause. Try again.':'Journal sync paused on this browser.'
    }catch{
      if(!signal.aborted)status.textContent='Could not pause. Check storage and try again.'
    }finally{pause.disabled=false}
  })
  const retry=button('Sync now',()=>sync.run(),'primary')
  const backup=button('Save a backup file',()=>ctx.go('settings',{section:'backups'}))
  const connected=el('strong')
  const mergeHelp=hint('To merge with another Drive journal, pause sync first.')
  const mergeBox=el('div','','stack')
  const merge=ctx.openMerged&&mergeControls(mergeBox,ctx,cloud,refreshChoice)
  function refreshChoice(){
    const info=sync.read()
    const {enabled,result}=info
    optIn.disabled=!!(info.syncing||info.configuring||info.photoBusy||(!enabled&&merge&&!merge.ready()))
    const hide=enabled||!drive.connection||result.kind==='loading'||(merge&&!merge.ready())
    check.hidden=enable.hidden=!!hide
    folder.label.hidden=enabled||!drive.connection
    if(hide){choice.checked=false;enable.disabled=true}
  }
  const mode=hint('')
  const readable=el('div','','stack')
  const details=el('details')
  const optIn=button('Enable readable photo sync',()=>run('Saving readable photo settings…',async pending=>{
    if(!sync.read().enabled)await merge?.verify(pending)
    if(!drive.connection||drive.connection!==reviewedAccount||details.hidden)throw new ExportError('Review the Google account again.')
    await sync.configure(true,pending,true,folder.create())
    return 'Readable photo sync enabled. Keep Drive photos private.'
  }),'primary')
  const local=hint('')
  details.append(el('summary','Use readable photos to save space'),hint(readableNotice),local,
    hint('Matching JPEGs are reused. Update other devices before syncing. Older backups stay until you review them.'),optIn)
  let reviewedAccount,plan,wasEnabled
  const preview=el('div','','stack')
  const progress=hint('')
  progress.setAttribute('role','status')
  const clear=()=>{plan=null;preview.replaceChildren()}
  const cleanup=button('Review older backups',()=>run('Checking complete recovery…',async pending=>{
    clear()
    progress.textContent='Checking the current journal and all full photos…'
    try{
      plan=await sync.cleanup(pending,text=>progress.textContent=text)
      pending.throwIfAborted()
      if(!plan.count)return 'No older copies could be safely reduced. Originals are unchanged.'
      const confirmed=plan
      const submit=button('Move '+plan.count+' to Drive Trash',()=>run('Rechecking every backup…',async signal=>{
        if(plan!==confirmed)throw new ExportError('Review the backups again.')
        clear()
        progress.textContent='Rechecking photos and preparing encrypted indexes…'
        try{
          const {moved}=await sync.cleanup(signal,text=>progress.textContent=text,confirmed)
          return 'Moved to Drive Trash · '+moved+'. Encrypted indexes and JPEGs remain.'
        }finally{progress.textContent=''}
      }),'danger')
      const confirmationRow=el('div','','row')
      preview.append(el('strong','Recovery verified · '+plan.count+(plan.count===1?' older copy':' older copies')+' · '+readableSize(plan.bytes)+' smaller'),
        hint('Keep these versions as encrypted indexes with links to Photos. Other backups left unchanged · '+plan.kept+'. Only verified originals move to Trash. Space may remain in use until Trash clears.'),
        confirmationRow)
      const cancel=button('Cancel',()=>{clear();cleanup.focus?.()})
      confirmationRow.append(submit,cancel)
      cancel.focus?.()
    }finally{progress.textContent=''}
  }))
  const full=button('Download full Drive backup',()=>run('Verifying full photos…',download))
  const managed=el('div','','stack')
  managed.append(hint('Download the last synced version with full photos. Drafts stay here. Review downloads older versions and photos without changing Drive. Use Wi-Fi for large journals.'),
    full,cleanup,progress,preview)
  readable.append(details,managed)
  // How it is going comes first. The rest is there for those who ask.
  const about=el('details')
  about.append(el('summary','What is saved in Drive'),
    hint('Sync saved check-ins, photos, preferences and reports. Drafts stay here. Changes to a draft’s source wait until you finish or discard it. You need your password to open the journal again.'),
    mode)
  root.append(el('h2','Journal sync'),connected,status,review,check,folder.label,actions,storage,mergeBox,about,readable,mergeHelp)
  actions.append(enable,retry,backup,pause)

  async function download(pending){
    const {blob,missing}=await sync.downloadVersion(null,pending)
    const url=URL.createObjectURL(blob)
    const link=el('a')
    link.href=url
    link.download='Hair Stills full Drive backup.hair-stills'
    root.append(link)
    link.click()
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(url),0)
    return 'Encrypted backup downloaded.'+(missing?' '+missing+(missing===1?' photo is':' photos are')+' missing in Drive and marked in the file.':'')
  }

  return sync.subscribe(()=>{
    const {enabled,result,question,syncing,inventory,statusText:summary,readable:linked,configuring,photoBusy}=sync.read()
    if(reviewedAccount!==drive.connection){
      reviewedAccount=drive.connection
      details.open=false
      clear()
    }
    const edge=localEdge(ctx.vault?.storageId??ctx.vault?.journalId)
    local.textContent=edge?'After checking Drive, this device keeps only smaller copies of your photos, up to '+edge+' px. The full photos are then only in Google Drive. Change this in Settings → Storage & sync.':'This device keeps full encrypted photos.'
    mode.textContent=linked?readableNotice:'My Drive/OpenDoers/HairStills/Journals holds a full encrypted copy per version, including saved photos. All versions count toward your Drive storage. Earlier copies can include photos you later delete.'
    readable.hidden=!drive.connection||!sync.cleanup
    details.hidden=!!linked
    managed.hidden=!linked||!enabled
    full.disabled=cleanup.disabled=!!(configuring||photoBusy||syncing||result.kind!=='synced'||result.draft)
    if(!enabled||result.kind!=='synced')clear()
    root.hidden=!drive.connection&&!enabled
    connected.textContent=drive.connection?.email??''
    connected.hidden=!drive.connection
    storage.hidden=!enabled||!inventory||!drive.connection||['error','trashed'].includes(result.kind)
    if(!storage.hidden){
      const text=inventory.count+' encrypted '+(inventory.count===1?'version':'versions')+' · '+readableSize(inventory.bytes)+(linked?' in Journals, excluding JPEGs':' stored in Drive')
      if(storage.textContent!==text)storage.textContent=text
    }
    const text=drive.connection?(linked?'Resume readable JPEG sync to ':'Sync this encrypted journal to ')+drive.connection.email+'.':''
    if(consent.textContent!==text){
      consent.textContent=text
      choice.checked=false
      enable.disabled=true
    }
    if(status.textContent!==summary)status.textContent=summary
    merge?.update(!enabled&&!!drive.connection&&result.kind!=='loading')
    refreshChoice()
    // Before the first upload, everything about it stays in view.
    if(enabled!==wasEnabled)about.open=!enabled
    wasEnabled=enabled
    retry.hidden=!enabled||!drive.connection||!!question
    retry.disabled=syncing
    backup.hidden=!['error','trashed'].includes(result.kind)
    pause.hidden=!enabled
    mergeHelp.hidden=!enabled||!drive.connection
    showQuestion(question,syncing)
  },signal)
}

export function mountGoogleStart(root,{
  signal,onOpen,onBack,client=GOOGLE_CLIENT_ID,authorize=beginGoogle,connect=createCloud,returned,
  createVault,restoreVault,getCheckpoint=checkpoint,offerCounts,
  autoStart=false,copyOnly=false,browseOnly=false,remember=false,resumeSlot=null,browserJournal,selectJournal,selectRecovery,onAccount=async()=>false,
}){
  root.className='stack hm-settings hm-sync'
  const status=hint('')
  status.setAttribute('role','status')
  const content=el('section','','panel stack')
  const back=button('Back',onBack,'quiet')
  const header=el('div','','hm-heading')
  header.append(el('h1','Google Drive'),back)
  root.append(header,status,content)
  const lifetime=new AbortController()
  const pending=AbortSignal.any([signal,lifetime.signal])
  let account,task=false,setupController
  function render(start=false){
    if(pending.aborted)return
    content.replaceChildren(el('p','Choose a Google account to restore an encrypted journal or start a new one. Your password unlocks your data.'))
    const choose=button('Choose Google account',()=>{
      return open(returned?'Checking your account…':'Waiting for Google…',async()=>{
        content.hidden=true
        let leaving=false
        try{
          account=returned??await authorize(client,pending,resumeSlot,globalThis,null,remember,!!resumeSlot)
          returned=null
          pending.throwIfAborted()
          if(!account){leaving=true;return}
          if(await onAccount(account,pending))return
          pending.throwIfAborted()
          await findVersions()
        }finally{
          content.hidden=leaving
        }
      })
    },'primary')
    choose.disabled=!client
    content.append(choose)
    if(!client)status.textContent='This site has no Google Drive connection.'
    else if(start)void choose.onclick()
  }
  async function open(label,work,retry=false){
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
        if(retry)throw error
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
    const found=await discoverVersions(api,pending)
    const {files,incomplete,current,snapshots,hasObjectHistory}=found
    const lost=await findLost(api,found)
    pending.throwIfAborted()
    const latest=(a,b)=>b.created-a.created||a.id.localeCompare(b.id)
    status.textContent=''
    const change=button('Change Google account',()=>{
      setupController?.abort()
      remember=false
      account=null
      status.textContent=''
      render(true)
    },'quiet')
    content.replaceChildren(el('strong',account.email))
    if(copyOnly){
      if(!current.length&&!snapshots.length){
        content.append(hint('No recoverable encrypted journals were found.'))
      }else{
        content.append(hint('Restore a separate copy on this device. Your other journals stay unchanged. Sync starts off. Enabling it later can reconnect this copy to the same Drive history.'))
        showForm([...current,...snapshots].sort(latest),true)
      }
      return
    }
    const openBrowser=await browserJournal?.(account)
    pending.throwIfAborted()
    if(openBrowser)content.append(button(current.length?'Unlock browser journal to review a merge':'Use existing browser journal',openBrowser))
    showLost(api,lost)
    if(!files.length&&!incomplete.size){
      if(browseOnly)content.append(hint('No other Drive journals found. Go back to open the saved journal.'))
      else if(lost.length)content.append(button('Start a new journal',()=>{
        content.replaceChildren(el('strong',account.email))
        showForm([])
        content.append(button('Back',()=>{
          setupController?.abort()
          return open('Checking journals…',findVersions)
        },'quiet'),change)
      },'quiet'))
      else{
        content.append(el('p','No Hair Stills journal was found in this Google account.'),
          hint('Do you already use Hair Stills? Your journal can be in another Google account. If another phone or computer still shows your photos, open Hair Stills there first.'))
        showForm([])
      }
    }
    if(current.length){
      showForm(current.sort(latest))
      if(!browseOnly&&!incomplete.size&&!hasObjectHistory){
        content.append(button('Start a separate journal',()=>{
          content.replaceChildren(el('strong',account.email),
            hint('A new journal uses a separate password. Existing Drive journals stay in place and need their original password.'))
          showForm([])
          content.append(button('Back to journals',()=>{
            setupController?.abort()
            return open('Checking journals…',findVersions)
          },'quiet'),change)
        },'quiet'))
      }
    }
    if(incomplete.size){
      content.append(el('h2','Incomplete Drive history'),
        hint('Some versions are missing or unavailable. Check Drive Trash and sharing to resume sync.'))
    }
    if(hasObjectHistory){
      content.append(hint('Some journals use a different Drive format. You can recover a local copy with sync off.'))
    }
    if(snapshots.length){
      content.append(button('Recover a local copy',()=>{
        content.replaceChildren(el('strong',account.email))
        showForm(snapshots.sort(latest),true)
        content.append(button('Back to journals',()=>open('Checking journals…',findVersions),'quiet'),change)
      }))
    }
    if(incomplete.size)content.append(button('Check again',()=>open('Checking journals…',findVersions)))
    if(!browseOnly)content.append(change)
  }
  // Never offer an older copy, or a new start, as if nothing were missing.
  function showLost(api,lost){
    for(const file of lost){
      const saved=versionDate(file)
      const box=el('div','','panel stack')
      box.append(el('strong',file.found?'A newer copy is missing':file.trashed?'Your journal is in the Drive Trash':'Your journal is no longer in Google Drive'),
        el('p',file.trashed?(file.found?'The copy below is from '+versionDate(file.found)+'. A newer one, from '+saved+', is in the Google Drive Trash. Put it back to get your newest check-ins.':
            'It was last saved on '+saved+'. Put it back to open it here.'):
          (file.found?'The copy below is from '+versionDate(file.found)+'. A newer one, from '+saved+', was deleted in Google Drive.':'It was last saved on '+saved+' and then deleted in Google Drive.')+
            ' If another phone or computer still shows your '+(file.found?'newest check-ins':'photos')+', open Hair Stills there. It saves them to Google Drive again.'))
      if(file.trashed)box.append(button('Put it back',()=>open('Putting it back…',async()=>{
        await api.putBack(file.id)
        pending.throwIfAborted()
        await findVersions()
      }),'primary'))
      content.append(box)
    }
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
  const disclosure='This turns on encrypted sync for your journal in My Drive/OpenDoers/HairStills/Journals. By default each version includes encrypted photos.'
  function showForm(versions,localOnly=false){
    const fresh=!versions.length
    const title=localOnly?'Recover on this device':fresh?'Start an encrypted journal':browseOnly?'Open a Drive journal':'Restore your encrypted journal'
    const action=localOnly?'Verify and save locally':fresh?'Create and sync journal':browseOnly?'Open Drive journal':'Restore and sync journal'
    content.append(el('h2',title))
    if(fresh){
      const setup=el('div')
      const option=el('label','','hm-journal-sync-choice hm-remember')
      const readable=el('input')
      readable.type='checkbox'
      const text=el('span','Store readable photos once in Drive')
      text.append(el('small',' '+readableNotice+' This device will keep encrypted previews where possible.'))
      option.append(readable,text)
      const folder=sharedFolderChoice()
      content.append(option,folder.label,setup)
      setupController=new AbortController()
      const signal=AbortSignal.any([pending,setupController.signal])
      mountPassword(setup,{signal,action,disclosure:disclosure+' '+folderHint,offerCounts:offerCounts?.(),
        failureMessage:error=>driveError(error,''),onReady:async(password,skipCounts)=>{
        signal.throwIfAborted()
        const linked=readable.checked===true
        await open('Checking your Drive folder…',async()=>{
          if(!checkAccess())throw new ExportError(status.textContent)
          const publisherId=await connect(account.token,signal).prepareParent(undefined,{create:folder.create()})
          signal.throwIfAborted()
          status.textContent='Creating encrypted journal…'
          await save(password,null,false,publisherId,linked,skipCounts)
        },true)
      }})
      return
    }
    const form=el('form','','stack')
    const select=el('select')
    const label=el('label','','stack')
    label.append(el('span','Encrypted journal version'),select)
    for(const file of versions){
      const option=el('option',versionDate(file)+' · '+file.revision.slice(0,8)+
        (file.size?' · '+readableSize(file.size):''))
      option.value=file.id
      select.append(option)
    }
    select.value=versions[0].id
    label.hidden=versions.length===1
    form.append(label)
    if(versions.length>1){
      form.append(hint('Choose the version you want to open. Drive keeps the other versions available.'))
    }else form.append(hint('Saved '+versionDate(versions[0])))
    const password=input(form,'Drive journal password','current-password')
    const submit=el('button',action,'primary')
    submit.type='submit'
    const describeVersion=()=>{
      const file=versions.find(item=>item.id===select.value)
      notice.textContent=file?.linked?(localOnly?'Restoring this index requires the linked Drive JPEGs. ':readableNotice+' This device can use smaller encrypted previews. '):''
    }
    const notice=hint('')
    select.onchange=describeVersion
    describeVersion()
    form.append(notice,hint(localOnly?
      'This snapshot may be older than your last edits. Hair Stills checks the complete journal and photos before saving here. Sync stays off. Nothing is written to Drive.':
      browseOnly?'Saved copies keep their sync settings and local changes. A new copy turns on sync with this Drive journal.':'Restoring turns on encrypted sync for journal entries. Drafts stay here.'),submit)
    content.append(form)
    form.onsubmit=event=>{
      event.preventDefault()
      const selected=versions.find(file=>file.id===select.value)
      if(!selected)return
      return open('Downloading encrypted journal…',async()=>{
        await save(password.value,selected,localOnly)
        password.value=''
      })
    }
  }
  function checkAccess(){
    if(account.expires>Date.now())return true
    status.className='problem'
    status.textContent='Google Drive access expired. Change Google account to reconnect.'
    return false
  }
  async function save(password,selected=null,localOnly=false,publisherId,linked=false,skipCounts){
    if(!checkAccess())throw new ExportError(status.textContent)
    let vault
    if(!selected){
      back.disabled=true
      vault=createVault?await createVault(password,emptyJournal(),account,skipCounts):await create(password,emptyJournal())
    }else{
      // Never silently resume an old checkpoint when recovering a disconnected copy.
      if(localOnly)await selectRecovery?.(account)
      pending.throwIfAborted()
      if(localOnly&&await getCheckpoint(selected.journalId).read()){
        throw new ExportError('This browser already has sync settings for that journal. Use a separate browser profile to recover a local copy.')
      }
      pending.throwIfAborted()
      const missing=[]
      const blob=await downloadVersion(connect(account.token,pending),selected,{password,missing})
      pending.throwIfAborted()
      await checkSnapshot(blob,selected)
      pending.throwIfAborted()
      status.textContent='Unlocking and saving journal…'
      back.disabled=true
      if(!localOnly&&selectJournal){
        const saved=await selectJournal(account,selected,blob,password)
        if(saved){
          if(pending.aborted)saved.close()
          else onOpen(saved,account)
          return
        }
        pending.throwIfAborted()
      }
      if(!localOnly&&selected.linked)publisherId=await connect(account.token,pending).prepareParent()
      vault=restoreVault?await restoreVault(blob,password,account):await restore(blob,password)
    }
    if(pending.aborted){vault.close();return}
    if(selected&&(selected.journalId!==vault.journalId||selected.revision!==vault.revision)){
      vault.close()
      throw new ExportError('The saved journal differs from its Drive listing. Sync stays off.')
    }
    if(localOnly){
      onOpen(vault,null)
      return
    }
    try{
      const saved=getCheckpoint(vault.journalId)
      const next=initialCheckpoint(account.accountId,selected?.id??null,
        selected?vault.revision:null, selected?await journalFingerprint(vault.journal,vault.journalId):null)
      if([...pictures(vault.journal)].some(({photo})=>isMissing(photo)))next.notices=addNotice([],{kind:'missing'})
      // An empty copy is no success for someone who expected photos.
      if(selected&&!vault.journal.sessions.length)next.notices=addNotice(next.notices,{kind:'empty'})
      if(linked||selected?.linked)next.readable=true
      if(publisherId)next.publisherId=publisherId
      await saved.write(await saved.read(),next,pending)
    }catch{
      if(pending.aborted){vault.close();return}
      // The journal is durable even if the opt-in could not be saved.
      const local=button('Open saved journal',()=>{
        local.disabled=true
        onOpen(vault,null)
      },'primary')
      status.className='problem'
      status.textContent='Journal saved here. Sync setup could not finish. Open the journal to retry from Settings.'
      content.replaceChildren(local)
      pending.addEventListener('abort',()=>{
        if(!local.disabled)vault.close()
      },{once:true})
      return
    }
    if(pending.aborted){vault.close();return}
    onOpen(vault,account)
  }
  render(autoStart)
  return ()=>{lifetime.abort();root.replaceChildren()}
}
