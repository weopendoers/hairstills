import assert from 'node:assert/strict'
import test from 'node:test'
import { all, mountScreen, tick, withText } from './ai-fixture.mjs'
import { emptyJournal } from '../src/shared.mjs'
import { mountAI } from '../src/ai.mjs'

async function preview(t, options) {
  const initial = emptyJournal()
  initial.sessions.push({
    id: 'one', date: '2026-02-01', created: 1, condition: 'dry',
    photos: { crown: { id: 'a', blob: new Blob(['synthetic'], { type: 'image/jpeg' }) } },
  })
  const { root, controller } = mountScreen(t, mountAI, {
    initial, options: { sessionIds: ['one'], views: ['crown'], metrics: ['10'] }, ...options,
  })
  withText(root, 'button', 'Prepare photo preview').click()
  await tick()
  const key = all(root, node => node.type === 'password')[0]
  const agreement = all(root, node => node.tag === 'label' &&
    node.children.some(child => child.textContent.startsWith('I agree to send')))[0].children[0]
  const send = withText(root, 'button', 'Send for analysis')
  function confirm() {
    key.value = 'sk-' + crypto.randomUUID()
    key.dispatchEvent(new Event('input'))
    agreement.checked = true
    agreement.dispatchEvent(new Event('change'))
    assert.equal(send.disabled, false)
  }
  confirm()
  return { root, key, send, agreement, confirm, controller }
}

function hidden(value) {
  document.hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

test('photo review survives an app switch with no one-time key or prior consent', async t => {
  let requests = 0
  const { root, key, send, agreement, confirm } = await preview(t, { fetchMock: async () => {
    requests++
    return Response.json({ error: { message: 'PRIVATE_PROVIDER_ERROR' } }, { status: 401 })
  } })
  assert.ok(all(root, item => item.textContent.includes('I agree to send 1 prepared photo and the selected context')).length)
  const photo = all(root, item => item.tag === 'img')[0]
  hidden(true)
  hidden(false)
  assert.equal(key.value, '')
  assert.equal(agreement.checked, false)
  assert.equal(send.disabled, true)
  assert.equal(requests, 0)
  confirm()
  send.click()
  await tick()
  assert.equal(requests, 1)
  assert.equal(agreement.checked, false)
  assert.equal(key.value, '')
  assert.equal(send.disabled, true)
  assert.equal(all(root, item => item.tag === 'img')[0], photo)
  assert.ok(all(root, item => item.textContent.includes('key was rejected')).length)
  assert.equal(all(root, item => item.textContent.includes('PRIVATE_PROVIDER_ERROR')).length, 0)
})

test('switching apps during the photo send checks stops dispatch even after returning', async t => {
  let requests = 0
  const check = Promise.withResolvers()
  const { send, agreement, confirm } = await preview(t, {
    assertCurrent: () => check.promise, fetchMock: () => { requests++ },
  })
  send.click()
  hidden(true)
  hidden(false)
  check.resolve()
  await tick()
  assert.equal(requests, 0)
  assert.equal(agreement.checked, false)
  assert.equal(send.disabled, true)
  confirm()
  assert.equal(requests, 0)
})

test('analysis separates local check failures from paid attempts and hides internal errors', async t => {
  for (const phase of ['before', 'after']) await t.test(phase, async t => {
    let requests = 0
    const { root, send, agreement } = await preview(t, {
      assertCurrent: async () => {
        if (phase === (requests ? 'after' : 'before')) throw Error('PRIVATE_CHECK_DETAILS')
      },
      fetchMock: async () => {
        requests++
        return Response.json({ status: 'completed', output: [{ type: 'message', content: [{
          type: 'output_text', text: JSON.stringify({ findings: [{
            check: 'c1', evidence: ['p1'], outcome: 'cannot_assess', comparability: 'single',
            uncertainty: 'high', issues: ['focus'],
          }] }),
        }] }] })
      },
    })
    send.click()
    await tick()
    const status = all(root, node => node.className === 'ai-status')[0].textContent
    assert.doesNotMatch(status, /PRIVATE_CHECK_DETAILS/)
    assert.match(status, phase === 'before' ? /Nothing sent/ : /Check OpenAI usage/)
    assert.equal(requests, phase === 'before' ? 0 : 1)
    assert.equal(agreement.checked, false)
    assert.equal(send.disabled, true)
    assert.equal(withText(root, 'button', 'Save report'), undefined)
  })
})

test('navigation after analysis dispatch warns on return and ignores a late response', async t => {
  const aiSession = {}
  const pending = Promise.withResolvers()
  const first = await preview(t, { aiSession, fetchMock: () => pending.promise })
  first.send.click()
  await tick()
  assert.equal(aiSession.readAI().usage.length, 1)
  first.controller.abort()
  const next = await preview(t, { aiSession })
  pending.resolve(Response.json({ status: 'incomplete' }))
  await tick()
  assert.equal(first.root.children.length, 0)
  assert.ok(all(next.root, node => node.textContent.includes('Analysis interrupted. Check OpenAI usage')).length)
  assert.equal(aiSession.readAI().usage.length, 1)
  assert.equal(next.agreement.checked, true)
})

test('a failed JPEG can be found and prepared again locally without reviving consent', async t => {
  const { root, send, agreement } = await preview(t)
  const frame = all(root, node => node.tag === 'select' && node.children.some(option => option.value === 'cover'))[0]
  const create = document.createElement
  document.createElement = tag => {
    const node = create(tag)
    if (tag === 'canvas') node.toDataURL = () => { throw Error('PRIVATE_ENCODER_DETAILS') }
    return node
  }
  frame.value = 'cover'
  frame.dispatchEvent(new Event('change'))
  await tick()
  document.createElement = create
  assert.equal(send.disabled, true)
  assert.equal(agreement.checked, false)
  assert.equal(all(root, node => node.textContent.includes('PRIVATE_ENCODER_DETAILS')).length, 0)
  const jump = withText(root, 'button', 'Check photo P1')
  assert.equal(jump?.hidden, false)
  jump.click()
  assert.equal(document.activeElement.tag, 'figure')
  withText(root, 'button', 'Prepare again').click()
  await tick()
  assert.equal(jump.hidden, true)
  assert.equal(send.disabled, true)
  assert.equal(agreement.disabled, false)
  assert.equal(agreement.checked, false)
  assert.equal(frame.value, 'cover')
})
