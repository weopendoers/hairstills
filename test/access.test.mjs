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
  assert.equal(action.textContent, 'Turn off Face ID or passkey')
  assert.match(panel.children[2].textContent, /automatically.*cancel and enter your password/)
  assert.equal(calls, 0)
  action.onclick()
  const [, , form, status] = panel.children
  const [label, submit, cancel] = form.children
  assert.equal(label.textContent, 'Journal password')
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

async function editor(t, changePassword, { enabled = false, enrolled = false } = {}) {
  const root = element('div')
  const controller = new AbortController()
  const state = { enabled }
  const drive = { connection: enabled ? { expires: Date.now() + 60000 } : null }
  let refresh, tasks = 0
  const vault = { enrolled, async hasDeviceUnlock() { return this.enrolled } }
  const ctx = {
    vault, drive, signal: controller.signal, changePassword,
    sync: { read: () => state, subscribe(update) { refresh = update } },
    beginTask() { tasks++; return () => tasks-- },
  }
  const cleanup = mountDeviceSettings(root, ctx)
  t.after(cleanup)
  await Promise.resolve()
  const [device, panel] = root.children
  const [, hint, change, latest, , form, status] = panel.children
  const [proof, current, next, repeat, , driveField, notice, submit, cancel] = form.children
  const fields = [current, next, repeat, driveField].map(label => label.children[0])
  const send = form.onsubmit.bind(form, { preventDefault() {} })
  return { root, controller, device, vault, state, drive, refresh, hint, change, latest, form, status, proof, notice,
    submit, cancel, send, fields, tasks: () => tasks, empty: () => fields.every(input => !input.value) }
}

test('change password checks new values exactly and permits only one active request', async t => {
  const waiting = Promise.withResolvers()
  const calls = []
  const ui = await editor(t, options => { calls.push(options); return waiting.promise })
  assert.ok(ui.latest.hidden && ui.form.hidden)
  ui.change.onclick()
  assert.ok(ui.proof.hidden)
  assert.match(ui.notice.textContent, /earlier backups/)
  const [current, next, repeat] = ui.fields
  current.value = 'Fictional current'
  assert.equal(current.autocomplete, 'current-password')
  assert.equal(next.autocomplete, 'new-password')
  for (const password of ['short', '      ', 'x'.repeat(257)]) {
    next.value = repeat.value = password
    await ui.send()
    assert.match(ui.status.textContent, /6 to 256/)
  }
  next.value = ' Example Ω '
  repeat.value = next.value.trim()
  await ui.send()
  assert.equal(calls.length, 0)
  assert.ok(!repeat.value && repeat.focused)
  repeat.value = next.value
  const pending = ui.send()
  await ui.send()
  assert.equal(ui.tasks(), 1)
  assert.ok(ui.submit.disabled && ui.device.inert && ui.empty())
  assert.equal(calls.length, 1)
  assert.equal(calls[0].currentPassword, 'Fictional current')
  assert.equal(calls[0].newPassword, ' Example Ω ')
  assert.equal(calls[0].useDevice, false)
  assert.equal(calls[0].adoptDrive, false)
  waiting.resolve({ synced: false, pending: false, deviceRemoved: false })
  await pending
  assert.equal(ui.tasks(), 0)
  assert.ok(ui.form.hidden && !ui.device.inert)
  assert.match(ui.status.textContent, /in this browser.*new encrypted backup/)
})

test('passkey proof is explicit, allows password fallback and clears enrollment after changing a synced journal', async t => {
  const calls = []
  const ui = await editor(t, async options => {
    calls.push(options)
    if (calls.length === 1) throw Object.assign(Error('Verification canceled.'), { code: 'DEVICE_CANCELED' })
    ui.vault.enrolled = false
    return { synced: true, deviceRemoved: true }
  }, { enabled: true, enrolled: true })
  assert.match(ui.hint.textContent, /Sync all devices/)
  ui.change.onclick()
  assert.match(ui.notice.textContent, /Drive versions/)
  const [current, next, repeat] = ui.fields
  current.value = 'Example'
  ui.proof.onclick()
  assert.ok(current.disabled && !current.value)
  assert.equal(ui.submit.textContent, 'Verify with Face ID or passkey')
  assert.equal(calls.length, 0)
  next.value = repeat.value = 'Example new'
  await ui.send()
  assert.equal(calls[0].currentPassword, '')
  assert.equal(calls[0].useDevice, true)
  assert.equal(ui.status.textContent, 'Verification canceled.')
  assert.ok(ui.empty())
  ui.proof.onclick()
  assert.ok(!current.disabled)
  current.value = 'Example old'
  next.value = repeat.value = 'Example new'
  await ui.send()
  assert.equal(calls[1].useDevice, false)
  assert.match(ui.status.textContent, /in Drive.*Set up Face ID/)
  await t.waitFor(() => assert.ok(ui.proof.hidden))
})

test('adopting a Drive password needs a connection and a fresh local proof, including after reconnect', async t => {
  const calls = []
  const ui = await editor(t, async options => { calls.push(options); return { pending: true } }, { enabled: true })
  const [current, next, repeat, latest] = ui.fields
  ui.latest.onclick()
  assert.ok(next.disabled && repeat.disabled && !latest.disabled)
  latest.value = 'Remote example'
  await ui.send()
  assert.equal(calls.length, 0)
  current.value = 'Local example'
  ui.drive.connection = null
  ui.refresh()
  await ui.send()
  assert.ok(ui.empty() && ui.latest.hidden && ui.change.hidden)
  assert.equal(calls.length, 0)
  ui.drive.connection = { expires: Date.now() + 60000 }
  ui.state.paused = true
  ui.refresh()
  assert.ok(ui.latest.hidden && ui.change.hidden)
  ui.state.paused = false
  ui.refresh()
  ui.latest.onclick()
  current.value = 'Local example'
  latest.value = 'Remote example'
  await ui.send()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].adoptDrive, true)
  assert.equal(calls[0].newPassword, 'Remote example')
  assert.equal(calls[0].currentPassword, 'Local example')
  assert.match(ui.status.textContent, /changed here.*Retry Drive sync/)
})

test('cancel, unexpected errors and leaving during verification clear fields and suppress late results', async t => {
  const waiting = Promise.withResolvers()
  let attempts = 0, signal
  const ui = await editor(t, options => {
    if (!attempts++) throw Error('Never display provider data')
    signal = options.signal
    return waiting.promise
  })
  const fill = () => { for (const field of ui.fields) field.value = 'Fictional value' }
  ui.change.onclick()
  fill()
  ui.cancel.onclick()
  assert.ok(ui.empty() && ui.form.hidden)
  ui.change.onclick()
  fill()
  await ui.send()
  assert.ok(ui.empty() && !ui.submit.disabled)
  assert.doesNotMatch(ui.status.textContent, /provider data/)
  fill()
  const work = ui.send()
  ui.controller.abort()
  assert.ok(ui.empty() && signal.aborted && !ui.root.children.length)
  waiting.resolve({ synced: true, deviceRemoved: true })
  await work
  await ui.send()
  assert.equal(attempts, 2)
  assert.equal(ui.tasks(), 0)
  assert.doesNotMatch(ui.status.textContent, /updated/)
})
