import assert from 'node:assert/strict'
import test from 'node:test'
import { beginGoogle, returnGoogle } from '../src/google.mjs'
import { accountSlot, journalSlot, recoverySlot } from '../src/accounts.mjs'
import { onRequest } from '../functions/oauth-return.js'
import { session } from '../functions/oauth/session.js'

const client='123-abc.apps.googleusercontent.com'
const env={GOOGLE_CLIENT_ID:client,GOOGLE_CLIENT_SECRET:'fictional'}
const origin='https://hairstills.weopendoers.org'
const accountId='sample'
const signal=new AbortController().signal
function tab() {
  const values=new Map()
  const win=Object.assign(new EventTarget(),{
    navigator:{onLine:true}, location:{origin,assign(url){win.url=new URL(url)}},
    sessionStorage:{setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)},
    history:{replaceState(a,b,path){assert.equal(path,'/');win.location.hash=''}},
  })
  return {win,values}
}
async function start(resume=null) {
  const {win,values}=tab()
  await beginGoogle(client,signal,resume,win)
  const params=win.url.searchParams
  assert.equal(win.url.origin,'https://accounts.google.com')
  assert.equal(params.get('access_type'),'online')
  assert.equal(params.get('scope'),'https://www.googleapis.com/auth/drive.file')
  assert.equal(params.get('code_challenge_method'),'S256')
  assert.equal(params.get('include_granted_scopes'),'false')
  const target=new URL(params.get('redirect_uri'))
  target.searchParams.set('state',params.get('state'))
  target.searchParams.set('code','fictional/code+with=symbols')
  const result=onRequest({request:new Request(target),env})
  assert.equal(result.status,303)
  const back=new URL(result.headers.get('location'))
  assert.equal(back.origin,origin)
  win.location.hash=back.hash
  return {win,values,params}
}
test('the browser, Pages relay and session agree on state, challenge, scope and callback',async()=>{
  for(const resume of [null,'browser',await accountSlot(accountId),await recoverySlot(accountId)]){
    const {win,values,params}=await start(resume)
    const grant=await returnGoogle(client,win,async(url,init)=>{
      assert.equal(win.location.hash,'')
      assert.equal(values.size,0)
      assert.equal(init.redirect,'error')
      return session(new Request(url,{...init,headers:{...init.headers,Origin:origin}}),env,async(_,options)=>{
        if(options.method==='POST'){
          assert.equal(options.body.get('code'),'fictional/code+with=symbols')
          assert.equal(options.body.get('redirect_uri'),params.get('redirect_uri'))
          const proof=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(options.body.get('code_verifier')))
          assert.equal(Buffer.from(proof).toString('base64url'),params.get('code_challenge'))
          return Response.json({access_token:'test-access',token_type:'Bearer',scope:params.get('scope'),expires_in:3600})
        }
        return Response.json({user:{permissionId:accountId,emailAddress:'sample@example.invalid'}})
      })
    })
    assert.equal(grant.connection.accountId,accountId)
    assert.equal(grant.resume,resume)
    assert.deepEqual(await returnGoogle(client,win),{})
    assert.equal(values.size,0)
  }
})
test('denial, wrong state, missing storage, duplicate parameters and stale attempts cannot exchange a code',async()=>{
  for(const variant of ['denied','wrong','missing','duplicate','expired']){
    const {win,values}=await start()
    const [key]=values.keys()
    if(variant==='denied')win.location.hash=win.location.hash.split('&')[0]+'&code='
    if(variant==='wrong')win.location.hash=win.location.hash.replace(/=\w+&/,'=bad&')
    if(variant==='missing')values.clear()
    if(variant==='duplicate')win.location.hash+='&code=again'
    if(variant==='expired')values.set(key,JSON.stringify({...JSON.parse(values.get(key)),until:1}))
    let called=false
    assert.ok((await returnGoogle(client,win,()=>{called=true})).error)
    assert.equal(called,false)
    assert.equal(win.location.hash,'')
    assert.equal(values.size,0)
  }
})
test('reconnection checks the journal owner and never treats a server error as user cancellation',async()=>{
  const copy=await start(await recoverySlot('other'))
  const denied=await returnGoogle(client,copy.win,async()=>Response.json({token:'test',accountId,email:'test@example.invalid',expires:Date.now()+60000}))
  assert.match(denied.error,/linked/)
  assert.equal(denied.connection,undefined)
  const first=await start(await accountSlot('other'))
  const result=await returnGoogle(client,first.win,async()=>Response.json({token:'test',accountId,email:'test@example.invalid',expires:Date.now()+60000}))
  assert.match(result.error,/linked/)
  assert.equal(result.connection,undefined)
  const second=await start()
  const offline=await returnGoogle(client,second.win,async()=>new Response(null,{status:503}))
  assert.match(offline.error,/connection/)
  const local=tab()
  local.win.location.origin='https://example.invalid'
  await assert.rejects(beginGoogle(client,signal,null,local.win),/official site/)
  assert.equal(local.values.size,0)
})

test('a dedicated journal reconnect requires the actual vault ID and verified Google owner',async()=>{
  const id = '1a'.repeat(16)
  const target = await journalSlot(accountId,id)
  const send = async()=>Response.json({token:'test',accountId,email:'test@example.invalid',expires:Date.now()+60000})
  const reconnect = async (slot,read) => {
    const {win}=await start(slot)
    return returnGoogle(client,win,send,read)
  }
  const actual = await reconnect(target,async options=>{
    assert.deepEqual(options,{slot:target})
    return id
  })
  assert.equal(actual.resume,target)
  assert.equal(actual.connection.accountId,accountId)
  for (const [selector,read] of [
    [target,async()=>null],
    [target,async()=>'2b'.repeat(16)],
    [target,async()=>{throw Error('unavailable')}],
    [await journalSlot('another',id),async()=>id],
    ['a'.repeat(64),async()=>id],
  ]) {
    const denied = await reconnect(selector,read)
    assert.equal(denied.connection,undefined)
    assert.match(denied.error,/linked/)
  }
})

test('a reconnect carries only sealed selection data and restores the same export or HD request',async()=>{
  const {sealSelection,openSelection}=await import('../src/google.mjs')
  const vault={
    async sealPrivate(name,fields){assert.equal(name,'drive-selection');this.fields=fields;return new Blob(['sealed'])},
    async openPrivate(name,blob){assert.equal(name,'drive-selection');assert.equal(await blob.text(),'sealed');return this.fields},
  }
  for(const selection of [{dates:['2026-02-22'],photoIds:['photo-id']},{fileId:'file-id'}]){
    const {win,values}=tab()
    await beginGoogle(client,signal,'browser',win,await sealSelection(vault,selection))
    assert.doesNotMatch([...values.values()].join(''),/photo-id|file-id|2026-02-22/)
    win.location.hash='#hsreturn='+win.url.searchParams.get('state')+'&code=fictional'
    const result=await returnGoogle(client,win,async()=>Response.json({token:'test',accountId,email:'test@example.invalid',expires:Date.now()+60000}))
    assert.deepEqual(await openSelection(vault,result.selection),selection)
    assert.equal(values.size,0)
  }
})
