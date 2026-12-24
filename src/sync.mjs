import { GOOGLE_CLIENT_ID } from './config.mjs'
import { connectWindow, ExportError } from './google.mjs'
import { CloudError, createCloud } from './cloud.mjs'
import { inventory, prepareUploads, rememberUploads, getHD, keepPreview, SyncError } from './photo-sync.mjs'
import { labels } from './shared.mjs'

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
const newest=(a,b)=>b.date.localeCompare(a.date)||b.created-a.created

export function mountSync(root,ctx,{client=GOOGLE_CLIENT_ID,authorize=connectWindow,connect=createCloud}={}){
  root.className='stack hm-settings hm-sync'
  const {drive,signal}=ctx
  const status=el('p','','hint')
  status.setAttribute('role','status')
  const content=el('div','','stack')
  const header=el('div','','hm-heading')
  const stop=button('Stop',()=>operation?.abort())
  header.append(el('h1','Drive sync'),button('Back to journal',()=>ctx.go('journal')))
  stop.hidden=true
  root.append(header,status,stop,content)
  if(ctx.demo || !client){
    status.textContent=ctx.demo?'The sample stays offline.':'This site has no Drive connection. You can still export photos by date.'
    if(ctx.get().sessions.length)content.append(button('Export photos',()=>ctx.go('drive')))
    return
  }
  let operation,rows=null,urls=[],expiry
  const release=()=>{for(const url of urls)URL.revokeObjectURL(url);urls=[]}
  const disconnect=()=>{
    clearTimeout(expiry)
    drive.connection=null
    rows=null
  }
  function waitForExpiry(){
    clearTimeout(expiry)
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
          e instanceof ExportError || e instanceof CloudError || e instanceof SyncError ?
            e.message:'Could not finish. Check local storage and your connection, then refresh.'
      }finally{
        operation=null
        if(!signal.aborted){content.inert=false;stop.hidden=true;render()}
      }
    }
    return execute()
  }
  function cloud(pending){
    const active=drive.connection
    if(!active || active.expires<=Date.now())throw Object.assign(new ExportError('Choose your Google account again.'),{reconnect:true})
    return connect(active.token,pending)
  }
  async function refresh(pending){
    await ctx.assertCurrent()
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
    if(!drive.connection){
      const intro=panel('Keep photos in your Drive')
      intro.append(el('p','Sign in with Google to see photos saved by Hairmoir. Upload only the ones you choose, organized by year, month, day and check-in.'),
        hint('Connecting loads Google sign-in and requests access to files you use with this app. We show your account before you upload. Photos in Drive are readable JPEGs. Notes, reports and your password stay out of sync.'))
      intro.append(button('Connect Google Drive',()=>run('Choose your account in the sign-in window…',async pending=>{
        const account=await authorize(client,pending)
        pending.throwIfAborted()
        drive.connection=account
        waitForExpiry()
        return refresh(pending)
      }),'primary'))
      content.append(intro)
      return
    }
    const account=panel('Connected to Google Drive')
    const actions=el('div','','row')
    actions.append(button('Refresh list',()=>run('Checking dates and angles…',refresh)),button('Disconnect',()=>{
      disconnect()
      status.textContent='Disconnected. Drive files are unchanged.'
      render()
    },'quiet'))
    account.append(el('strong',drive.connection.email),actions,hint('Only photo files sync. Deleting a check-in here leaves Drive copies intact. Locking ends your connection.'))
    content.append(account)
    if(!rows)return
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
        detail.append(el('strong',name),hint(row.edge+' px · '+(previewIds.has(row.fileId)?'Local preview':'Drive only')))
        const localDate=j.sessions.find(s=>s.id===row.sessionId)?.date
        if(localDate && localDate!==row.date)detail.append(hint('Drive shows a different date. This photo will use your journal date of '+localDate+'.'))
        const b=button('Get HD',()=>run('Downloading one photo…',async sig=>{
          await getHD(ctx,cloud(sig),row,sig)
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
      const send=button('',()=>run('Checking resolution…',async sig=>{
        const chosen=pending.filter(p=>selected.has(p))
        await ctx.assertCurrent()
        const {ready,small}=await prepareUploads(chosen,sig)
        const api=cloud(sig)
        const upload=()=>api.upload(ready,ctx.assertCurrent,(done,total)=>{status.textContent='Uploaded '+done+' of '+total+'…'})
        const locks=globalThis.navigator?.locks
        const saved=locks?await locks.request('hairmoir-photo-export-google',{signal:sig},upload):await upload()
        sig.throwIfAborted()
        if(saved.length){
          await ctx.update(next=>{sig.throwIfAborted();rememberUploads(next,saved)})
          rows=rows.concat(saved)
        }
        return saved.length+' synced.'+(small.length?' '+small.length+' below 1600 px stayed local.':'')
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
        tile.append(img,check,el('span',title(item)))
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
      details.append(el('summary','Save space on this device'))
      const tray=el('div','','stack hm-sync-list')
      details.append(hint('Replace a local HD copy with a 1024 px preview after checking the saved Drive file. Offline viewing, AI, backups and exports will use that preview. Keep the Drive file to get HD back.'),tray)
      for(const row of full.sort(newest)){
        const line=el('div','','hm-heading')
        const shrink=button('Keep preview',()=>run('Checking the Drive copy…',async sig=>{
          const changed=await keepPreview(ctx,cloud(sig),row,sig)
          return changed?'Preview saved. Use Get HD to restore the full photo.':'No space saved. Kept the full photo.'
        }))
        shrink.setAttribute('aria-label','Keep preview · '+title(row))
        line.append(el('span',title(row)),shrink)
        tray.append(line)
      }
      content.append(details)
    }
    if(!pending.length&&!downloads.length)account.append(el('p',full.length?'No new photos to transfer.':'No photos yet. Add your first check-in to get started.'))
  }
  if(drive.connection?.expires<=Date.now())disconnect()
  render()
  if(drive.connection){
    waitForExpiry()
    void run('Checking dates and angles…',refresh)
  }
  return ()=>{operation?.abort();clearTimeout(expiry);release();root.replaceChildren()}
}
