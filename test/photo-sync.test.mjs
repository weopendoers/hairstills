import {test} from 'node:test'
import assert from 'node:assert/strict'
import { archiveRetakes, emptyJournal, uid } from '../src/shared.mjs'
import { validate } from '../src/vault.mjs'
import { inventory, verifyInventory, getHD, installPhoto, keepPreview, prepareUploads, rememberUploads } from '../src/photo-sync.mjs'
import { sha256 } from '../src/cloud.mjs'

const jpeg=s=>new Blob([s],{type:'image/jpeg'})
const signal=()=>new AbortController().signal
async function fixture(){
  const journal=emptyJournal()
  const p={id:uid(),blob:jpeg('fictional full size')}
  const s={id:uid(),created:1,date:'2024-02-29',condition:'dry',notes:'Private note',photos:{crown:p}}
  journal.sessions.push(s)
  const row={date:s.date,sessionId:s.id,created:1,photoId:p.id,viewId:'crown',fileId:'file_1',
    edge:2560,size:p.blob.size,sha256:await sha256(p.blob)}
  const ctx={get:()=>journal,async update(fn){fn(journal);validate(journal)},async assertCurrent(){}}
  return {ctx,journal,p,row,s}
}
test('new photo uploads exclude private fields, include smaller images and do not requeue linked files on account change',async()=>{
  const {journal,s,row}=await fixture()
  s.photos.top={id:uid(),blob:jpeg('small')}
  const {pending}=inventory(journal,[])
  const result=await prepareUploads(pending,signal(),async b=>b.size===5?1599:1600)
  assert.equal(result.small.length,1)
  assert.deepEqual(result.ready.map(item=>item.edge),[1600,1599])
  assert.deepEqual(Object.keys(result.ready[0]).sort(),['blob','created','date','edge','photoId','sessionId','viewId'])
  journal.draft=structuredClone(s)
  rememberUploads(journal,[row])
  validate(journal)
  assert.deepEqual(journal.draft.photos.crown.remote,s.photos.crown.remote)
  assert.equal(inventory(journal,[row]).full.length,1)
  assert.equal(inventory(journal,[]).conflicts.length,1)
  assert.equal(inventory(journal,[]).pending.length,1)
})
test('a verified preview remains offline and only its selected HD file is fetched, preserving report references',async()=>{
  const {ctx,journal,row,p,s}=await fixture()
  const other={...row,photoId:uid(),sessionId:uid(),fileId:'file_2'}
  const list=[row,other]
  const calls=[]
  journal.reports.push({
    id:uid(), sessionIds:[s.id], photoIds:[p.id], created:2, text:'Synthetic',
    findings:[{metric:'10', view:'crown', value:0, photoIds:[p.id], comparability:'single', uncertainty:'low', issues:[]}],
  })
  const cloud={async verifyFile(r){calls.push('check '+r.fileId)},async download(r){calls.push('get '+r.fileId);return p.blob}}
  rememberUploads(journal,[row])
  assert.equal(await keepPreview(ctx,cloud,row,signal(),async()=>jpeg('preview'),async()=>2560),true)
  assert.equal(await s.photos.crown.blob.text(),'preview')
  assert.deepEqual(inventory(journal,list).previews,[row])
  assert.deepEqual(inventory(journal,list).available,[other])
  assert.equal(inventory(journal,list).pending.length,0)
  assert.equal(journal.reports[0].photoIds[0],s.photos.crown.id)
  assert.deepEqual(journal.reports[0].findings[0].photoIds,[s.photos.crown.id])
  assert.deepEqual(calls,['check file_1'])
  s.date='2024-03-01'
  assert.deepEqual(inventory(journal,list).previews,[row])
  await getHD(ctx,cloud,row,signal(),async()=>2560)
  assert.equal(s.date,'2024-03-01')
  assert.deepEqual(calls,['check file_1','get file_1'])
  assert.deepEqual(journal.reports[0].photoIds,[p.id])
  assert.deepEqual(journal.reports[0].findings[0].photoIds,[p.id])
  assert.equal(s.photos.crown.blob,p.blob)
  assert.equal(inventory(journal,list).full.length,1)
})
test('a Drive row for an archived version cannot fill a removed view', async () => {
  const {journal,p,row,s}=await fixture()
  rememberUploads(journal,[row])
  const retake={...s, photos:{crown:{id:uid(), blob:jpeg('retake')}, top:{id:uid(), blob:jpeg('top')}}}
  archiveRetakes(s, retake)
  delete retake.photos.crown
  journal.sessions=[retake]
  assert.deepEqual(inventory(journal,[row]).available,[])
  assert.throws(()=>installPhoto(journal,row,p.blob),/changed/)
  assert.equal(retake.photos.crown,undefined)
  assert.equal(retake.history[0].photo.id,p.id)
  validate(journal)
})
test('checksum failure, private file change, stale view and small downloads leave the full photo intact',async()=>{
  const {ctx,s,row,p}=await fixture()
  const cloud={async verifyFile(){throw Error('shared')},async download(){return p.blob}}
  const encode=async()=>jpeg('tiny')
  await assert.rejects(keepPreview(ctx,cloud,{...row,sha256:'a'.repeat(64)},signal(),encode,async()=>2560),/changed/)
  await assert.rejects(keepPreview(ctx,cloud,row,signal(),encode,async()=>2560),/shared/)
  await assert.rejects(getHD(ctx,cloud,{...row,viewId:'top',photoId:uid()},signal(),async()=>1599),/resolution/)
  ctx.assertCurrent=async()=>{throw Error('stale')}
  await assert.rejects(keepPreview(ctx,cloud,row,signal(),encode,async()=>2560),/stale/)
  assert.equal(s.photos.crown,p)
})
test('new devices can retrieve both angles across a date correction in either order',async()=>{
  const {ctx,journal,row,p}=await fixture()
  const later={...row,date:'2024-03-01',viewId:'front',photoId:uid(),fileId:'file_2'}
  const cloud={download:async()=>p.blob}
  for(const [first,second] of [[row,later],[later,row]]){
    journal.sessions=[]
    await getHD(ctx,cloud,first,signal(),async()=>2560)
    const mismatched={...second,created:2}
    assert.deepEqual(inventory(journal,[first,mismatched]).conflicts,[mismatched])
    await assert.rejects(getHD(ctx,cloud,mismatched,signal(),async()=>2560),/changed/)
    assert.deepEqual(inventory(journal,[first,second]).available,[second])
    await getHD(ctx,cloud,second,signal(),async()=>2560)
    assert.equal(journal.sessions.length,1)
    assert.equal(journal.sessions[0].date,first.date)
    assert.equal(inventory(journal,[first,second]).full.length,2)
  }
})
test('new device imports one requested custom angle, preserves date, and never overwrites a retake',async()=>{
  const {ctx,journal,p,row}=await fixture()
  journal.sessions=[]
  const item={...row,viewId:'custom-'+uid()}
  const cloud={download:async()=>p.blob}
  await getHD(ctx,cloud,item,signal(),async()=>2560)
  const saved=journal.sessions[0]
  assert.equal(saved.date,'2024-02-29')
  assert.equal(saved.notes,'')
  assert.equal(saved.condition,'unknown')
  assert.equal(journal.prefs.custom[0].id,item.viewId)
  saved.photos[item.viewId]={id:uid(),blob:jpeg('retake')}
  assert.equal(inventory(journal,[item]).conflicts.length,1)
  await assert.rejects(getHD(ctx,cloud,item,signal(),async()=>2560),/changed/)
  assert.equal(await saved.photos[item.viewId].blob.text(),'retake')
})

test('only a matching unlinked JPEG can be counted in both places after a lost reply',async()=>{
  const {journal,row,p}=await fixture()
  assert.equal(inventory(journal,[row]).full.length,0)
  const blocked=inventory(journal,[],new Set([p.id]))
  assert.equal(blocked.pending.length,0)
  assert.equal(blocked.conflicts.length,1)
  const conflict={...row,sha256:'a'.repeat(64)}
  assert.equal((await verifyInventory(journal,[conflict],signal())).conflicts.length,1)
  assert.deepEqual((await verifyInventory(journal,[row],signal())).full,[row])
  rememberUploads(journal,[row])
  p.blob=jpeg('X'.repeat(row.size))
  assert.equal((await verifyInventory(journal,[row],signal())).conflicts.length,1)
})
test('small saved JPEGs round-trip at the exact size and cannot be replaced even with overstated dimensions',async()=>{
  const {ctx,journal,row,p}=await fixture()
  const small={...row,edge:640}
  journal.sessions=[]
  const cloud={download:async()=>p.blob,verifyFile:()=>assert.fail('must not replace')}
  await getHD(ctx,cloud,small,signal(),async()=>640)
  assert.deepEqual(inventory(journal,[small]).full,[small])
  const encode=()=>assert.fail('must not resize')
  for(const candidate of [small,row]){
    await assert.rejects(keepPreview(ctx,cloud,candidate,signal(),encode,async()=>640),/changed/)
  }
  assert.equal(journal.sessions[0].photos.crown.blob,p.blob)
  await assert.rejects(prepareUploads([p],signal(),async()=>0),/could not be read/)
})

test('an in-flight download cannot recreate a deleted check-in or replace a removed or newer preview', async () => {
  for (const change of ['delete session','remove preview','replace preview','delete empty angle session','create session']) {
    const {ctx,journal,row,p,s}=await fixture()
    const control={...s,id:uid(),photos:{front:{id:uid(),blob:jpeg('control')}}}
    journal.sessions.push(control)
    rememberUploads(journal,[row])
    installPhoto(journal,row,jpeg('preview'),true)
    if(change==='delete empty angle session')s.photos={top:{id:uid(),blob:jpeg('top')}}
    if(change==='create session')journal.sessions=[control]
    const started=Promise.withResolvers(), reply=Promise.withResolvers()
    const task=getHD(ctx,{download(){started.resolve();return reply.promise}},row,signal(),async()=>row.edge)
    await started.promise
    if(change==='delete session'||change==='delete empty angle session')journal.sessions=[control]
    if(change==='remove preview')s.photos={top:{id:uid(),blob:jpeg('top')}}
    if(change==='replace preview')s.photos.crown.id=uid()
    if(change==='create session')journal.sessions.push({...s,photos:{top:{id:uid(),blob:jpeg('top')}}})
    const expected=structuredClone(journal)
    reply.resolve(p.blob)
    await assert.rejects(task,/changed/,change)
    assert.deepEqual(journal,expected)
    validate(journal)
  }
})

test('download rechecks the reviewed target before requesting bytes and inside the queued local write',async()=>{
  const {ctx,journal,row,p,s}=await fixture()
  rememberUploads(journal,[row])
  installPhoto(journal,row,jpeg('preview'),true)
  const reviewed=structuredClone(journal)
  let reads=0
  const cloud={async download(){reads++;return p.blob}}
  journal.sessions=[]
  await assert.rejects(getHD(ctx,cloud,row,signal(),async()=>row.edge,reviewed),/changed/)
  assert.equal(reads,0)
  journal.sessions=[s]
  ctx.update=async mutate=>{
    journal.sessions=[]
    mutate(journal)
  }
  await assert.rejects(getHD(ctx,cloud,row,signal(),async()=>row.edge),/changed/)
  assert.equal(reads,1)
  assert.deepEqual(journal.sessions,[])
})

test('unrelated edits survive full photo restoration',async()=>{
  const {ctx,journal,row,p,s}=await fixture()
  rememberUploads(journal,[row])
  installPhoto(journal,row,jpeg('preview'),true)
  await getHD(ctx,{async download(){s.notes='Fictional correction';return p.blob}},row,signal(),async()=>row.edge)
  assert.equal(s.notes,'Fictional correction')
  assert.equal(s.photos.crown.id,row.photoId)
  assert.equal(s.photos.crown.blob,p.blob)
})
