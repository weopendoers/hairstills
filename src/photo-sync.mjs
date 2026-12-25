import { sorted, uid } from './shared.mjs'
import { sha256 } from './cloud.mjs'
import { makePreview, photoEdge } from './capture.mjs'

export class SyncError extends Error {}

const identity = photo => photo.remote?.sourceId ?? photo.id
const matches = (s,view,p,row) => (p.remote || s.date === row.date) && s.id === row.sessionId &&
  s.created === row.created && view === row.viewId && identity(p) === row.photoId &&
  (!p.remote || (row.fileId === p.remote.fileId && row.sha256 === p.remote.sha256))
const archivedIds = journal => new Set(journal.sessions.flatMap(session =>
  (session.history ?? []).map(({photo}) => identity(photo))))

export function inventory(journal, rows) {
  const byId = new Map(rows.map(r=>[r.photoId,r]))
  const archived = archivedIds(journal)
  const pending=[], previews=[], full=[], conflicts=[], available=[]
  const local=new Map()
  for(const s of sorted(journal)) {
    for(const [view,p] of Object.entries(s.photos)) {
      const row=byId.get(identity(p))
      const item={sessionId:s.id,viewId:view,photoId:identity(p),created:s.created,date:s.date,blob:p.blob}
      local.set(identity(p),item)
      if(!row && !p.remote) pending.push(item)
      else if(!row || !matches(s,view,p,row)) conflicts.push(item)
      else if(p.remote?.preview) previews.push(row)
      else full.push(row)
    }
  }
  for(const r of rows) {
    if(local.has(r.photoId) || archived.has(r.photoId)) continue
    const s=journal.sessions.find(a=>a.id===r.sessionId)
    // Correcting the date does not create a new check-in. Only offer empty angles.
    if(s && (s.created!==r.created || s.photos[r.viewId])) conflicts.push(r)
    else available.push(r)
  }
  return {pending,previews,full,available,conflicts}
}

export async function prepareUploads(items,signal,measure=photoEdge) {
  const ready=[],small=[]
  for(const item of items) {
    signal.throwIfAborted()
    const edge=await measure(item.blob)
    if(edge>=1600) ready.push({...item,edge})
    else small.push(item)
  }
  signal.throwIfAborted()
  return {ready,small}
}

function remote(row,preview){
  return {fileId:row.fileId,sourceId:row.photoId,sha256:row.sha256,preview}
}
function unchanged(){
  throw new SyncError('The photo changed. Refresh the list and try again.')
}

export function installPhoto(j,row,blob,preview=false){
  let s=j.sessions.find(s=>s.id===row.sessionId)
  if(j.draft?.id===row.sessionId)throw new SyncError('Finish the draft for this check-in first.')
  if(archivedIds(j).has(row.photoId))unchanged()
  if(!s) {
    if(preview)unchanged()
    s={id:row.sessionId,date:row.date,created:row.created,condition:'unknown',notes:'',photos:{}}
    j.sessions.push(s)
  }
  const previous=s.photos[row.viewId]
  if(s.created!==row.created) unchanged()
  if(previous && !matches(s,row.viewId,previous,row)) unchanged()
  if(preview && (!previous || previous.remote?.preview)) unchanged()
  if(!preview && previous && !previous.remote?.preview) unchanged()
  if(row.viewId.startsWith('custom-') && !j.prefs.custom.some(v=>v.id===row.viewId)){
    j.prefs.custom.push({id:row.viewId,label:'Imported angle '+(j.prefs.custom.length+1)})
  }
  // Local IDs represent immutable bytes. Remote identity survives a resolution change.
  const id=preview?uid():row.photoId
  s.photos[row.viewId]={id,blob,remote:remote(row,preview)}
  if(previous){
    const remap=ref=>ref===previous.id?id:ref
    for(const report of j.reports){
      report.photoIds=report.photoIds.map(remap)
      for(const finding of report.findings ?? []) finding.photoIds=finding.photoIds.map(remap)
    }
  }
}

export async function getHD(ctx,cloud,row,signal,measure=photoEdge) {
  await ctx.assertCurrent()
  signal.throwIfAborted()
  const blob=await cloud.download(row)
  const edge=await measure(blob)
  if(edge!==row.edge || edge<1600)throw new SyncError('The downloaded photo did not pass the resolution check.')
  signal.throwIfAborted()
  await ctx.update(j=>{signal.throwIfAborted();installPhoto(j,row,blob)})
}

export async function keepPreview(ctx,cloud,row,signal,encode=makePreview) {
  const saved=ctx.get().sessions.find(s=>s.id===row.sessionId)
  const photo=saved?.photos[row.viewId]
  if(!photo || photo.remote?.preview || !matches(saved,row.viewId,photo,row)) unchanged()
  if(row.edge<1600 || row.size!==photo.blob.size || await sha256(photo.blob)!==row.sha256) unchanged()
  const preview=await encode(photo.blob)
  if(preview.size>=photo.blob.size) return false
  await ctx.assertCurrent()
  signal.throwIfAborted()
  await cloud.verifyFile(row)
  signal.throwIfAborted()
  await ctx.update(j=>{signal.throwIfAborted();installPhoto(j,row,preview,true)})
  return true
}

export function rememberUploads(j,rows) {
  for(const row of rows) {
    const s=j.sessions.find(s=>s.id===row.sessionId)
    const p=s?.photos[row.viewId]
    if(!p || p.remote?.preview || identity(p)!==row.photoId || s.date!==row.date || s.created!==row.created) unchanged()
    p.remote=remote(row,false)
    const draft=j.draft?.id===s.id && j.draft.photos[row.viewId]
    if(draft?.id===p.id)draft.remote={...p.remote}
  }
}
