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
  const { root } = mountScreen(t, mountAI, {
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
  return { root, key, send, agreement, confirm }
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
