import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountDeviceSettings } from '../src/access-device.mjs'
import { mountPassword } from '../src/access.mjs'

// Exercise form cleanup and cancellation without a browser.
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
  const cleanup = mountPassword(root, { signal: controller.signal, onReady })
  const [form] = root.children
  const [first, second, , status, button] = form.children
  const submit = form.onsubmit.bind(form, { preventDefault() {} })
  return { root, controller, cleanup, first:first.children[0], second:second.children[0], status, button, submit }
}

test('password setup validates a chosen password and exact confirmation before one save', async () => {
  const waiting = Promise.withResolvers()
  const calls = []
  const ui = setup(secret => { calls.push(secret); return waiting.promise })
  for (const input of [ui.first, ui.second]) {
    assert.equal(input.type, 'password')
    assert.equal(input.autocomplete, 'new-password')
    assert.equal(input.minLength, 6)
  }
  for (const weak of ['12345','       ','x'.repeat(257)]) {
    ui.first.value = ui.second.value = weak
    await ui.submit()
    assert.match(ui.status.textContent, /6 to 256/)
  }
  const choice = ' Example Ω '
  ui.first.value = choice
  ui.second.value = choice.trim()
  await ui.submit()
  assert.equal(ui.first.value, choice)
  assert.ok(!ui.second.value && ui.second.focused)
  assert.match(ui.status.textContent, /do not match/)
  ui.second.value = choice
  const done = ui.submit()
  assert.ok(ui.button.disabled && ui.first.disabled && ui.second.disabled)
  await ui.submit()
  assert.deepEqual(calls, [choice])
  waiting.resolve()
  await done
  assert.ok(!ui.first.value && !ui.second.value && !ui.root.children.length)
})

test('password setup clears on exit, ignores late replies and keeps retry possible after errors', async () => {
  const ui = setup(() => assert.fail())
  ui.first.value = ui.second.value = 'Example'
  ui.controller.abort()
  assert.ok(!ui.first.value && !ui.second.value && !ui.root.children.length)
  await ui.submit()
  const waiting = Promise.withResolvers()
  const late = setup(() => waiting.promise)
  late.first.value = late.second.value = 'Example'
  const task = late.submit()
  late.cleanup()
  waiting.reject(Error('Synthetic failure'))
  await task
  assert.ok(!late.first.value && !late.second.value && !late.root.children.length)
  let attempts = 0
  const retry = setup(() => { if (!attempts++) throw Error('Synthetic failure') })
  retry.first.value = retry.second.value = 'Example'
  await retry.submit()
  assert.ok(!retry.first.disabled && !retry.status.textContent.includes('Synthetic'))
  await retry.submit()
  assert.equal(attempts, 2)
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
  assert.equal(label.textContent, 'Password')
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

test('a device-unlocked user can request a separate password copy and cancel before download', async t => {
  const root = element('div')
  const controller = new AbortController()
  const waiting = Promise.withResolvers()
  let chosen, downloads = 0
  const vault = {
    hasDeviceUnlock: async () => true,
    async passwordCopy(password) {
      chosen = password
      return waiting.promise
    },
  }
  const create = root.ownerDocument.createElement
  root.ownerDocument.createElement = tag => {
    const node = create(tag)
    if (tag === 'a') node.click = () => downloads++
    return node
  }
  const cleanup = mountDeviceSettings(root, { signal: controller.signal, vault, assertCurrent: async () => {} })
  t.after(cleanup)
  const [, details] = root.children
  details.open = true
  details.ontoggle()
  const [, , setup] = details.children
  const [form] = setup.children
  const [a, b] = form.children
  a.children[0].value = b.children[0].value = 'Example new password'
  const task = form.onsubmit({ preventDefault() {} })
  await Promise.resolve()
  assert.equal(chosen, 'Example new password')
  details.open = false
  details.ontoggle()
  waiting.resolve(new Blob(['fictional']))
  await task
  assert.equal(downloads, 0)
  assert.ok(!a.children[0].value && !b.children[0].value)
})
