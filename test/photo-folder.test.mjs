import assert from 'node:assert/strict'
import test from 'node:test'
import { CloudError, createCloud } from '../src/cloud.mjs'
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
      assert.match(query,/name = 'Hair Stills'/)
      assert.match(query,/photo-export-v1/)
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
    assert.equal(await reader([invalid]).photoFolderId(accountId),null)
    assert.equal(await reader([folder],invalid).photoFolderId(accountId),null)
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
      if(stage!=='search'&&new URL(target).searchParams.has('q'))return Response.json({files:[folder]})
      return pending.promise
    }).photoFolderId(accountId),true)
    await t.waitFor(()=>assert.ok(root.find('Get JPEG')))
    assert.equal(root.find('Turn on journal sync').hidden,false)
    if(stage==='expiry'){
      drive.connection.expires=Date.now()-1
      pending.resolve(Response.json(folder))
    }else pending.resolve(new Response(null,{status:401}))
    await new Promise(setImmediate)
    assert.equal(drive.connection,null)
    assert.equal(root.find('Turn on journal sync').hidden,true)
    assert.ok(root.find('Connect Google Drive'))
    assert.equal(root.find('Get JPEG'),undefined)
    assert.equal(root.find('a'),undefined)
  })
}

test('a late folder 401 cannot disconnect a new grant for the same account',async t=>{
  const pending=Promise.withResolvers()
  const {root,drive}=mountFolder(t,()=>pending.promise,true)
  await t.waitFor(()=>assert.ok(root.find('Get JPEG')))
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
  assert.equal(link.target,'_blank')
  assert.equal(link.rel,'noopener noreferrer')
  const refresh=()=>root.find('Refresh photo list').onclick()
  lookup=async()=>{throw Error('sensitive provider detail')}
  const failed=refresh()
  assert.equal(root.find('a'),undefined)
  assert.equal(link.href,undefined)
  await failed
  assert.ok(root.find('Get JPEG'))
  assert.equal(root.find('a'),undefined)
  assert.ok(root.find('Could not verify the JPEG folder. Check its location and sharing, then refresh the photo list.'))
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
