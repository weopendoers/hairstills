import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountDeviceSettings } from '../src/access-device.mjs'
import { mountRecovery } from '../src/access.mjs'
import { generateRecoveryKey } from '../src/recovery.mjs'

// Exercise the DOM lifecycle without a browser or saving generated keys.
function element(tag) {
  return {
    tag, ownerDocument: { createElement: element }, children: [],
    append(...nodes) {
      for (const child of nodes) if (typeof child === 'object') {
        this.children.push(child)
        child.parent = this
      }
    },
    remove() {
      this.parent.children = this.parent.children.filter(node => node !== this)
    },
    replaceChildren(...nodes) { this.children = []; this.append(...nodes) },
    setAttribute(name, value) { this[name] = value },
    focus() { this.focused = true },
  }
}

function setup(onReady) {
  const root = element('div')
  const controller = new AbortController()
  const cleanup = mountRecovery(root, { signal: controller.signal, onReady })
  const [form] = root.children
  const [, , key, confirm, status, button] = form.children
  const submit = form.onsubmit.bind(form, { preventDefault() {} })
  return {
    root, controller, cleanup, key, status, button, submit,
    async hide() {
      confirm.children[0].checked = true
      await submit()
      return form.children[2].children[0]
    },
  }
}

test('generates independent grouped keys with no ambiguous zero or one', () => {
  const keys = new Set(Array.from({ length: 64 }, generateRecoveryKey))
  assert.equal(keys.size, 64)
  assert.ok([...keys].every(key => /^([A-HJ-NP-Z2-9]{4}-){7}[A-HJ-NP-Z2-9]{4}$/.test(key)))
})

test('requires saving, hiding and exact full re-entry before one callback', async () => {
  let calls = 0
  let matched = false
  const waiting = Promise.withResolvers()
  const ui = setup(secret => { calls++; matched = secret === original; return waiting.promise })
  const original = ui.key.textContent
  await ui.submit()
  assert.ok(ui.key.textContent === original)
  assert.match(ui.status.textContent, /check the box/)
  const entry = await ui.hide()
  assert.ok(!ui.key.textContent && !entry.value && entry.focused)
  assert.equal(entry.type, 'password')
  for (const wrong of ['', original.slice(0, -1), original + ' ', original.replaceAll('-', '')]) {
    entry.value = wrong
    await ui.submit()
    assert.ok(!entry.value && !ui.key.textContent)
    assert.match(ui.status.textContent, /doesn’t match/)
  }
  assert.equal(calls, 0)
  entry.value = original
  const done = ui.submit()
  assert.ok(ui.button.disabled && !entry.value)
  await ui.submit()
  assert.ok(matched && calls === 1)
  waiting.resolve()
  await done
  assert.equal(ui.root.children.length, 0)
})

test('aborts or unmounts synchronously and ignores late events and callback failures', async () => {
  const ui = setup(() => assert.fail())
  ui.controller.abort()
  assert.ok(!ui.key.textContent && !ui.root.children.length)
  await ui.submit()
  const waiting = Promise.withResolvers()
  const late = setup(() => waiting.promise)
  const saved = late.key.textContent
  const entry = await late.hide()
  entry.value = saved
  const task = late.submit()
  late.cleanup()
  assert.ok(!entry.value && !late.root.children.length)
  waiting.reject(Error('Synthetic failure'))
  await task
  assert.ok(!late.root.children.length)
  const retry = setup(() => { throw Error('Synthetic failure') })
  const original = retry.key.textContent
  const field = await retry.hide()
  field.value = original
  await retry.submit()
  assert.ok(!field.value && !field.disabled && !retry.status.textContent.includes('Synthetic'))
  field.value = original
  retry.controller.abort()
  assert.ok(!field.value)
})

test('device settings require explicit confirmation, clear inputs and ignore a late result after leaving', async () => {
  const root = element('div')
  const controller = new AbortController()
  const pending = Promise.withResolvers()
  let calls = 0
  let signal
  const vault = {
    hasDeviceUnlock: async () => true,
    async revokeDeviceUnlock(secret, options) {
      signal = options.signal
      if (++calls === 1) throw Object.assign(new Error(secret), { code: 'AUTH' })
      return pending.promise
    },
  }
  mountDeviceSettings(root, { signal: controller.signal, vault })
  await Promise.resolve()
  const [panel] = root.children
  const action = panel.children.at(-1)
  assert.match(action.textContent, /Turn off/)
  assert.equal(calls, 0)
  action.onclick()
  const [, , form, status] = panel.children
  const [label, submit, cancel] = form.children
  const [input] = label.children
  const event = { preventDefault() {} }
  input.value = 'Synthetic entry'
  cancel.onclick()
  await Promise.resolve()
  assert.ok(!input.value && calls === 0)
  action.onclick()
  input.value = 'Synthetic entry'
  await form.onsubmit(event)
  assert.ok(!input.value && !status.textContent.includes('Synthetic'))
  assert.equal(calls, 1)
  input.value = 'Synthetic entry'
  const work = form.onsubmit(event)
  await form.onsubmit(event)
  assert.ok(!input.value && calls === 2 && submit.disabled)
  controller.abort()
  assert.ok(signal.aborted && !root.children.length)
  pending.resolve()
  await work
  assert.equal(root.children.length, 0)
})
