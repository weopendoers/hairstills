import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'
import {mountDevicePrompt} from '../src/device-prompt.mjs'

function fixture({hidden=false, automatic=true, ready=async()=>true}={}) {
  const page=Object.assign(new EventTarget(),{hidden})
  const host=new EventTarget()
  const password=Object.assign(new EventTarget(),{value:''})
  const button={hidden:true,textContent:'Unlock'}, hint={hidden:true}, problem={hidden:true}
  const view=new AbortController()
  const requests=[]
  const state={opened:0,closed:0,eligible:true,blocked:false}
  const prompt=mountDevicePrompt({
    signal:view.signal, automatic, button, hint, password, problem, page, host, ready,
    eligible:()=>state.eligible, blocked:()=>state.blocked,
    unlock(signal) {
      const pending=Promise.withResolvers()
      requests.push({signal,reject:pending.reject,finish:()=>pending.resolve({close(){state.closed++}})})
      return pending.promise
    },
    onOpen(){state.opened++},
  })
  function visibility(hidden) {
    page.hidden=hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return {page,host,password,button,hint,problem,view,requests,state,prompt,visibility}
}

test('an initially hidden launch waits for visibility, with one prompt and a deliberate retry',async()=>{
  const f=fixture({hidden:true})
  await setImmediate()
  assert.equal(f.requests.length,0)
  f.visibility(false)
  f.visibility(false)
  await f.button.onclick()
  assert.equal(f.requests.length,1)
  assert.equal(f.prompt.busy,true)
  f.requests[0].reject(Error('private error'))
  await setImmediate()
  assert.equal(f.prompt.busy,false)
  assert.equal(f.button.disabled,false)
  assert.equal(f.problem.hidden,false)
  assert.doesNotMatch(f.problem.textContent,/private error/)
  f.visibility(true)
  f.visibility(false)
  assert.equal(f.requests.length,1)
  const retry=f.button.onclick()
  f.requests[1].finish()
  await retry
  assert.equal(f.state.opened,1)
  assert.equal(f.problem.hidden,true)
})

test('password focus, typing and autofill during the initial check keep the manual path',async()=>{
  for (const event of ['focus','input','autofill']) {
    const pending=Promise.withResolvers()
    const f=fixture({ready:()=>pending.promise})
    if(event==='autofill')f.password.value='fictional'
    else f.password.dispatchEvent(new Event(event))
    pending.resolve(true)
    await setImmediate()
    assert.equal(f.requests.length,0)
    assert.equal(f.button.hidden,false)
    const retry=f.button.onclick()
    f.requests[0].finish()
    await retry
    assert.equal(f.state.opened,1)
  }
})

test('hidden, abandoned, signed-out and superseded prompts close late vaults',async()=>{
  for (const action of ['hidden','abort','logout','profile']) {
    const f=fixture()
    await setImmediate()
    if(action==='hidden')f.visibility(true)
    if(action==='abort')f.view.abort()
    if(action==='profile')f.state.eligible=false
    if(action==='logout'){
      f.state.eligible=false
      f.host.dispatchEvent(new Event('storage'))
      assert.ok(f.button.hidden && f.hint.hidden)
    }
    if(action!=='profile')assert.ok(f.requests[0].signal.aborted)
    f.requests[0].finish()
    await setImmediate()
    assert.equal(f.state.closed,1)
    assert.equal(f.state.opened,0)
    assert.ok(f.problem.hidden)
  }
})

test('an older prompt resolving cannot cancel the next prompt or restore its controls',async()=>{
  const f=fixture()
  await setImmediate()
  f.visibility(true)
  f.visibility(false)
  const retry=f.button.onclick()
  f.requests[0].finish()
  await setImmediate()
  assert.equal(f.state.closed,1)
  assert.equal(f.prompt.busy,true)
  assert.equal(f.button.disabled,true)
  assert.equal(f.requests[1].signal.aborted,false)
  f.requests[1].finish()
  await retry
  assert.equal(f.state.opened,1)
})

test('an unavailable credential or late eligibility check leaves only the password path',async()=>{
  for (const kind of ['unavailable','error','logout','abort']) {
    const f=fixture({ready:async()=>{
      if(kind==='error')throw Error()
      return kind!=='unavailable'
    }})
    if(kind==='logout')f.state.eligible=false
    if(kind==='abort')f.view.abort()
    await setImmediate()
    assert.ok(f.button.hidden && f.hint.hidden)
    assert.equal(f.requests.length,0)
  }
})
