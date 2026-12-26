import assert from 'node:assert/strict'
import test from 'node:test'
import { mockDrive } from './fixtures/photo-drive.mjs'
import { CloudError, createCloud, sha256 } from '../src/cloud.mjs'
import { createJournalSync, mountSync } from '../src/sync.mjs'
import { emptyJournal } from '../src/shared.mjs'

const accountId='fictional-owner'
const folder={
  id:'folder_A-1', name:'Hair Stills', parents:['my-drive-id'], mimeType:'application/vnd.google-apps.folder',
  ownedByMe:true, shared:false, trashed:false, owners:[{permissionId:accountId}],
  appProperties:{'hair-stills':'photo-export-v1'},
}

function reader(files,current=folder){
  return createCloud('fictional-token',new AbortController().signal,async (target,options)=>{
    const url=new URL(target)
    assert.equal(options.method??'GET','GET')
    assert.equal(options.headers.Authorization,'Bearer fictional-token')
    assert.equal(options.cache,'no-store')
    assert.match(url.searchParams.get('fields'),/owners\(permissionId\)/)
    const query=url.searchParams.get('q')
    if(query){
      assert.match(query,/'root' in parents/)
      if (query.includes("name = 'OpenDoers'")) return Response.json({files:[]})
      assert.match(query,/name = 'Hair Stills'/)
      return Response.json({files})
    }
    assert.equal(url.pathname,'/drive/v3/files/'+folder.id)
    return Response.json(current)
  })
}

test('only one private, app-marked JPEG root owned by the signed-in account passes both reads',async()=>{
  assert.equal(await reader([folder]).photoFolderId(accountId),folder.id)
  for(const files of [[],[folder,folder]])assert.equal(await reader(files).photoFolderId(accountId),null)
  for(const patch of [
    {shared:true},{ownedByMe:false},{trashed:true},{owners:[]},{owners:[{permissionId:'other'}]},
    {name:'Hair Stills Journals'},{appProperties:{}},{mimeType:'image/jpeg'},{parents:[]},{id:'../unsafe'},
  ]){
    const invalid={...folder,...patch}
    // A list that Google could never send is refused as a whole.
    const lookup=(...files)=>reader(...files).photoFolderId(accountId).catch(error=>{assert.equal(error.code,'REQUEST_FAILED');return null})
    assert.equal(await lookup([invalid]),null)
    assert.equal(await lookup([folder],invalid),null)
  }
  for(const patch of [{parents:['moved']},{id:'different'}]){
    assert.equal(await reader([folder],{...folder,...patch}).photoFolderId(accountId),null)
  }
})

class Node {
  children=[]
  constructor(tag){this.tag=tag}
  get firstElementChild(){return this.children[0]}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(key,value){this[key]=value}
  removeAttribute(key){delete this[key]}
  find(value){return this.tag===value||this.textContent===value?this:this.children.map(n=>n.find(value)).find(Boolean)}
}

function mountFolder(t,lookup,withSync=false){
  const root=new Node('main'), lifetime=new AbortController()
  const original=globalThis.document
  globalThis.document={createElement:tag=>new Node(tag)}
  const drive={connection:{accountId,email:'fictional@example.invalid',token:'fictional-token',expires:Date.now()+60000}}
  const sync=withSync?createJournalSync({
    drive,signal:lifetime.signal,vault:{journalId:'fictional-folder-test'},store:{get:emptyJournal},
    persistence:{read:async()=>null},
  }):undefined
  const cleanup=mountSync(root,{
    drive,sync,signal:lifetime.signal,get:emptyJournal,async assertCurrent(){},
  },{
    client:'fictional',
    connect:(token,signal)=>({
      list:async()=>[{fileId:'photo',date:'2026-10-14',created:1,viewId:'front',size:100,edge:800}],
      photoFolderId:id=>{assert.equal(id,accountId);return lookup(token,signal)},
    }),
  })
  t.after(()=>{lifetime.abort();cleanup();if(original)globalThis.document=original;else delete globalThis.document})
  return {root,drive}
}

for(const stage of ['search','metadata','expiry']){
  test('folder '+stage+' rejects an expired grant before journal sync can be enabled',async t=>{
    const pending=Promise.withResolvers()
    const {root,drive}=mountFolder(t,(token,signal)=>createCloud(token,signal,async target=>{
      const query = new URL(target).searchParams.get('q')
      if(stage!=='search' && query) return Response.json({files:query.includes("name = 'OpenDoers'") ? [] : [folder]})
      return pending.promise
    }).photoFolderId(accountId),true)
    await t.waitFor(()=>assert.ok(root.find('Get photo')))
    assert.equal(root.find('Turn on journal sync').hidden,false)
    if(stage==='expiry'){
      drive.connection.expires=Date.now()-1
      pending.resolve(Response.json(folder))
    }else pending.resolve(new Response(null,{status:401}))
    await new Promise(setImmediate)
    assert.equal(drive.connection,null)
    assert.equal(root.find('Turn on journal sync').hidden,true)
    assert.ok(root.find('Connect Google Drive'))
    assert.equal(root.find('Get photo'),undefined)
    assert.equal(root.find('a'),undefined)
  })
}

test('a late folder 401 cannot disconnect a new grant for the same account',async t=>{
  const pending=Promise.withResolvers()
  const {root,drive}=mountFolder(t,()=>pending.promise,true)
  await t.waitFor(()=>assert.ok(root.find('Get photo')))
  const renewed={...drive.connection,token:'renewed-token'}
  drive.connection=renewed
  pending.reject(new CloudError('AUTH_REQUIRED','Expired'))
  await new Promise(setImmediate)
  assert.equal(drive.connection,renewed)
  assert.equal(root.find('Turn on journal sync').hidden,false)
  assert.equal(root.find('a'),undefined)
})

test('refresh invalidates a verified link immediately and late results cannot cross accounts',async t=>{
  let lookup=()=>reader([folder]).photoFolderId(accountId)
  const {root,drive}=mountFolder(t,()=>lookup())
  await t.waitFor(()=>assert.ok(root.find('a')))
  const link=root.find('a')
  assert.equal(link.href,'https://drive.google.com/drive/folders/folder_A-1')
  assert.ok(root.find('If Drive asks for access, switch to the account shown here. Keep the folder private.'))
  assert.equal(root.find('Check photo'),undefined)
  assert.equal(link.target,'_blank')
  assert.equal(link.rel,'noopener noreferrer')
  const refresh=()=>root.find('Refresh photo list').onclick()
  lookup=async()=>{throw Error('sensitive provider detail')}
  const failed=refresh()
  assert.equal(root.find('a'),undefined)
  assert.equal(link.href,undefined)
  await failed
  assert.ok(root.find('Get photo'))
  assert.equal(root.find('a'),undefined)
  assert.ok(root.find('Could not verify the photo folder. Check its location and sharing, then refresh the photo list.'))
  const late=Promise.withResolvers()
  lookup=()=>late.promise
  await refresh()
  const owner=drive.connection
  drive.connection={...owner,accountId:'different-owner'}
  late.resolve(folder.id)
  await new Promise(setImmediate)
  assert.equal(root.find('a'),undefined)
  drive.connection=owner
  const afterDisconnect=Promise.withResolvers()
  lookup=()=>afterDisconnect.promise
  await refresh()
  root.find('Disconnect').onclick()
  afterDisconnect.resolve(folder.id)
  await new Promise(setImmediate)
  assert.equal(root.find('a'),undefined)
  assert.equal(drive.connection,null)
})

async function matchingPhoto(t,withSync=false){
  const bytes=Uint8Array.of(255,216,255,1,2,3)
  const blob=new Blob([bytes],{type:'image/jpeg'})
  const photo={id:crypto.randomUUID(),blob}
  const session={id:crypto.randomUUID(),date:'2026-10-14',created:1,photos:{front:photo}}
  const journal=emptyJournal()
  journal.sessions.push(session)
  const file={
    id:'fictional-photo',mimeType:blob.type,ownedByMe:true,shared:false,trashed:false,
    size:String(blob.size),sha256Checksum:await sha256(blob),bytes,
    appProperties:{'hair-stills':'photo-sync-v1',photoId:photo.id,sessionId:session.id,
      date:session.date,created:'1',viewId:'front',edge:'800'},
  }
  const {request,state}=mockDrive({initial:[file]})
  const drive={connection:{accountId,token:'fictional-token',email:'fictional@example.invalid',expires:Date.now()+60000}}
  const root=new Node('main'), lifetime=new AbortController()
  const original=globalThis.document
  const image=Object.assign(new Node('img'),{naturalWidth:600,naturalHeight:800,async decode(){}})
  globalThis.document={createElement:tag=>tag==='img'?image:new Node(tag)}
  const sync=withSync?createJournalSync({
    drive,signal:lifetime.signal,vault:{journalId:'fictional-readback-test'},store:{get:()=>journal},
    persistence:{read:async()=>null},
  }):undefined
  const ctx={drive,sync,request,signal:lifetime.signal,get:()=>journal,async assertCurrent(){},update:t.mock.fn()}
  const cleanup=mountSync(root,ctx,{
    client:'fictional',connect:(token,signal)=>createCloud(token,signal,(...args)=>ctx.request(...args)),
  })
  t.after(()=>{
    lifetime.abort()
    cleanup()
    if(original)globalThis.document=original
    else delete globalThis.document
    assert.equal(ctx.update.mock.callCount(),0)
    assert.ok(state.calls.every(call=>call.method==='GET'))
  })
  await t.waitFor(()=>assert.ok(root.find('Check photo')))
  const media=()=>state.calls.filter(call=>call.url.searchParams.get('alt')==='media').length
  assert.equal(media(),0)
  const verify=async()=>{
    await root.find('Check photo').onclick()
    return root.children.find(node=>node.role==='status').textContent
  }
  return {ctx,drive,session,file,image,media,verify,request,root}
}

test('verification reads one matching JPEG on demand, validates bytes and reports decoded dimensions',async t=>{
  const {ctx,verify,media,file,image,session}=await matchingPhoto(t)
  let checks=0
  ctx.assertCurrent=async()=>{checks++}
  assert.match(await verify(),/Photo checked .*600 × 800 px .*Drive copy matches/)
  assert.equal(media(),1)
  assert.equal(checks,2)
  assert.equal(image.src,undefined)
  assert.equal(session.photos.front.remote,undefined)
  file.mediaBytes=file.bytes.slice(1)
  assert.match(await verify(),/unexpected size/)
  file.mediaBytes=file.bytes.slice().reverse()
  assert.match(await verify(),/checksum/)
  delete file.mediaBytes
  image.naturalHeight=799
  assert.match(await verify(),/Could not verify the photo dimensions/)
  image.decode=async()=>{throw Error('sensitive decoder detail')}
  assert.match(await verify(),/Could not decode the Drive photo/)
  file.shared=true
  assert.doesNotMatch(await verify(),/Photo checked/)
  assert.equal(media(),5)
})

test('verification refuses a stale journal before download and after decoding',async t=>{
  const {ctx,verify,media}=await matchingPhoto(t)
  const stale=()=>{throw Object.assign(Error('Stale journal'),{code:'CONFLICT'})}
  ctx.assertCurrent=stale
  assert.match(await verify(),/Stale journal/)
  assert.equal(media(),0)
  let checks=0
  ctx.assertCurrent=()=>{if(++checks===2)stale()}
  assert.match(await verify(),/Stale journal/)
  assert.equal(media(),1)
})

test('verification rejects a replacement even with the original identifier and matching bytes',async t=>{
  const {session,image,verify}=await matchingPhoto(t)
  image.decode=async()=>{
    const photo=session.photos.front
    session.photos.front={...photo,blob:photo.blob.slice(0,photo.blob.size,'image/jpeg')}
  }
  assert.match(await verify(),/saved photo changed/)
})

test('verification disconnects expired access and ignores a late 401 for a previous grant',async t=>{
  const {ctx,drive,verify,request,root}=await matchingPhoto(t)
  const renewed={...drive.connection,token:'renewed-token'}
  ctx.request=(target,options)=>{
    if(new URL(target).searchParams.get('alt')!=='media')return request(target,options)
    drive.connection=renewed
    return new Response(null,{status:401})
  }
  assert.match(await verify(),/access changed/)
  assert.equal(drive.connection,renewed)
  ctx.request=async()=>new Response(null,{status:401})
  assert.match(await verify(),/access expired/)
  assert.equal(drive.connection,null)
  assert.ok(root.find('Connect Google Drive'))
  assert.equal(root.find('Check photo'),undefined)
})

test('verification checks expiry again before showing the result',async t=>{
  const {image,drive,verify}=await matchingPhoto(t)
  image.decode=async()=>{drive.connection.expires=Date.now()-1}
  assert.match(await verify(),/access expired/)
  assert.equal(drive.connection,null)
})

test('stopping during JPEG decoding suppresses success and allows another check',async t=>{
  const {root,image,verify}=await matchingPhoto(t)
  image.decode=async()=>root.find('Stop').onclick()
  assert.match(await verify(),/Stopped/)
  image.decode=async()=>{}
  assert.match(await verify(),/Photo checked/)
})

test('automatic grant expiry clears the verified photo notice and its date and angle',async t=>{
  const {ctx,drive,root,verify}=await matchingPhoto(t,true)
  const account=drive.connection
  ctx.sync.disconnect()
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()})
  await ctx.sync.connected(account)
  await root.find('Refresh photo list').onclick()
  assert.match(await verify(),/Photo checked .*2026-10-14/)
  t.mock.timers.tick(60001)
  assert.equal(drive.connection,null)
  assert.ok(root.find('Connect Google Drive'))
  assert.equal(root.children.find(node=>node.role==='status').textContent,'')
})

for(const change of ['expiry','renewal','replacement']){
  test('JPEG verification skips the media request after '+change+' during metadata lookup',async t=>{
    const {ctx,drive,session,request,verify,media}=await matchingPhoto(t)
    const renewed={...drive.connection,token:'new-token'}
    ctx.request=async(target,options)=>{
      const response=await request(target,options)
      const url=new URL(target)
      if(url.pathname.endsWith('/fictional-photo')&&!url.searchParams.has('alt')){
        if(change==='expiry')drive.connection.expires=Date.now()-1
        if(change==='renewal')drive.connection=renewed
        if(change==='replacement')session.photos.front={...session.photos.front,id:crypto.randomUUID()}
      }
      return response
    }
    const message=await verify()
    assert.equal(media(),0)
    assert.match(message,/access expired|access changed|saved photo changed/)
    if(change==='expiry')assert.equal(drive.connection,null)
    if(change==='renewal')assert.equal(drive.connection,renewed)
  })
}

test('the new Photos link verifies ownership of each directory and takes priority over the legacy root', async () => {
  const entries = [
    { ...folder, parents:['root'] },
    { ...folder, name:'OpenDoers', id:'publisher', parents:['root'], appProperties:{} },
    { ...folder, name:'HairStills', id:'app', parents:['publisher'], appProperties:{'hair-stills':'app-folder-v1'} },
    { ...folder, name:'Photos', id:'photos', parents:['app'], appProperties:{'hair-stills':'photo-folder-v2'} },
  ]
  const drive = mockDrive({initial:entries})
  const lookup = () => createCloud('fictional-token',new AbortController().signal,drive.request).photoFolderId(accountId)
  assert.equal(await lookup(), 'photos')
  for (const entry of entries.slice(2)) {
    entry.owners = [{permissionId:'another-account'}]
    assert.equal(await lookup(), null)
    entry.owners = folder.owners
  }
  assert.equal(drive.state.writes.length, 0)
})
