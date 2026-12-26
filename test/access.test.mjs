import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountDeviceSettings } from '../src/access-device.mjs'
import { mountPassword } from '../src/access.mjs'
import { generatePassword, newPasswordProblem } from '../src/new-password.mjs'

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
    contains(node) { return walk(this).includes(node) },
    closest() { return this.parent },
    after(node) {
      node.remove()
      node.parent = this.parent
      this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node)
    },
    scrollIntoView() { this.scrolled = true },
  }
}

const walk = node => [node, ...(node.children ?? []).flatMap(walk)]

function setup(onReady, offerCounts = false) {
  const root = element('div')
  const controller = new AbortController()
  const cleanup = mountPassword(root, { signal: controller.signal, onReady, offerCounts })
  const [form] = root.children
  const [status, button] = form.children.slice(-2)
  const [first, second] = walk(form).filter(node => node.tag === 'input')
  const find = text => walk(form).find(node => node.tag === 'button' && node.textContent === text)
  const byId = id => walk(form).find(node => node.id === id)
  const submit = form.onsubmit.bind(form, { preventDefault() {} })
  function type(input, value) {
    input.value = value
    input.oninput()
  }
  return { root, controller, cleanup, first, second, status, button, submit, find, byId, type }
}

test('new passwords need 15 characters and reject only obvious choices', () => {
  for (const [value, message] of [
    ['', /at least 15/], ['sample', /at least 15/], ['fourteen chars', /at least 15/], ['🌿'.repeat(14), /at least 15/],
    ['correct horse '.repeat(20), /256 characters or fewer/], ['river table candle \ud800', /can’t be used/],
    ...[' '.repeat(20), 'a'.repeat(20), 'abcabcabcabcabcabc', '123456789012345', '987654321098765', 'qwertyuiopasdfghjkl',
      'Password12345678', 'P@ssw0rd!!!!!!!!', 'passwordpassword', 'iloveyou1234567', 'HairStills123456', 'letmeinletmeinletmein',
      'Summer2024Summer2024', 'biscuit biscuit1', 'fluffy7 fluffy7 x', '19850612 19850612', 'пароль пароль пароль', '1q2w3e4r5t6y7u8i', 'qazwsxedcrfvtgb', '147258369147258369',
    ].map(weak => [weak, /easy to guess/]),
  ]) assert.match(newPasswordProblem(value), message, value)
  for (const value of ['river table lamp', 'mississippi mud', 'bye bye baby blue', 'a!@#$%^&*()_+{a}', 'my dog hates the vacuum', 'xkqzvbtmwpdhrgn', '  spaces count too ', 'mañana café azul',
    '강가의 오래된 나무 아래에서 만나요', 'Summer rain 2019 Oslo', 'synthetic journal password']) assert.equal(newPasswordProblem(value), '', value)
})

test('suggested passwords use every random bit, are always accepted and never repeat', t => {
  const seen = new Set(Array.from({ length: 2000 }, generatePassword))
  assert.equal(seen.size, 2000)
  for (const value of seen) {
    assert.match(value, /^([bdfghjklmnprstvz][aiou][bdfghjklmnprstvz][aiou][bdfghjklmnprstvz]-?\b){5}$/)
    assert.equal(newPasswordProblem(value), '', value)
  }
  // Each 16-bit value must produce its own word, so no bits are lost or biased.
  let next = 0
  t.mock.method(crypto, 'getRandomValues', words => words.map((_, i) => next++))
  const words = new Set()
  while (next < 65536) for (const word of generatePassword().split('-')) words.add(word)
  assert.equal(words.size, 65536)
})

test('a suggestion must be entered again after it is hidden, and never enters a visible field', async () => {
  const calls = []
  const ui = setup(secret => { calls.push(secret) })
  const { first, second, type } = ui
  const visible = ui.byId('password-visible')
  assert.ok(visible.hidden && ui.find('Copy').hidden && ui.find('Show password').hidden)
  ui.find('Suggest a password').onclick()
  const value = first.value
  assert.equal(visible.textContent, value)
  assert.ok(visible.focused && !visible.hidden && second.parent.hidden)
  assert.equal(first.type, 'password')
  await ui.submit()
  assert.equal(calls.length, 0)
  assert.ok(visible.hidden && !visible.textContent && !second.parent.hidden && second.focused)
  type(second, value.replaceAll('-', ' '))
  await ui.submit()
  assert.match(ui.status.textContent, /each letter and dash/)
  assert.equal(second.value, value.replaceAll('-', ' '), 'a long entry can be corrected')
  ui.find('Show what I typed').onclick()
  assert.ok(ui.find('Hide what I typed'))
  ui.find('Show it again').onclick()
  assert.ok(!second.value && !ui.find('Hide what I typed'))
  assert.equal(visible.textContent, value)
  ui.find('Suggest another').onclick()
  assert.notEqual(first.value, value)
  ui.find('I’ve saved it').onclick()
  type(second, first.value)
  type(first, first.value)
  assert.equal(second.value, first.value)
  assert.equal(ui.byId('password-note').textContent, 'Passwords match.')
  const chosen = first.value
  await ui.submit()
  assert.deepEqual(calls, [chosen])
  assert.ok(!first.value && !second.value && !visible.textContent)
})

test('typing over a suggestion returns to a chosen password with live feedback', async () => {
  const ui = setup(() => assert.fail())
  const guide = ui.byId('password-guide')
  ui.find('Suggest a password').onclick()
  ui.type(ui.first, 'river')
  assert.ok(ui.byId('password-visible').hidden && !ui.second.parent.hidden)
  assert.equal(guide.textContent, '5 of 15 characters')
  ui.type(ui.first, 'passwordpassword')
  assert.match(guide.textContent, /easy to guess/)
  ui.type(ui.first, 'river table candle')
  assert.equal(guide.textContent, 'Long enough.')
  ui.find('Show password').onclick()
  assert.equal(ui.byId('password-visible').textContent, 'river table candle')
  assert.equal(ui.first.type, 'password')
  ui.type(ui.first, 'river table candles')
  assert.equal(ui.byId('password-visible').textContent, 'river table candles')
  ui.find('Hide password').onclick()
  assert.ok(ui.byId('password-visible').hidden)
  ui.find('Suggest a password').onclick()
  ui.find('Choose my own').onclick()
  assert.ok(!ui.first.value && ui.first.focused)
  const visible = ui.byId('password-visible')
  ui.find('Suggest a password').onclick()
  ui.controller.abort()
  assert.ok(!visible.textContent && !ui.first.value)
})

test('copying reports success or tells the person how to continue', async t => {
  const clipboard = { writeText: async value => { clipboard.value = value } }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true })
  t.after(() => Object.defineProperty(globalThis, 'navigator', original))
  const ui = setup(() => assert.fail())
  ui.find('Suggest a password').onclick()
  await ui.find('Copy').onclick()
  assert.equal(clipboard.value, ui.first.value)
  assert.match(ui.byId('password-note').textContent, /^Copied/)
  clipboard.writeText = async () => { throw Error('denied') }
  await ui.find('Copy').onclick()
  assert.match(ui.byId('password-note').textContent, /Couldn’t copy/)
  // A slow refusal must not copy a newer suggestion under the earlier click.
  const refusal = Promise.withResolvers()
  clipboard.writeText = () => refusal.promise
  globalThis.document = { execCommand: () => assert.fail('The suggestion changed') }
  t.after(() => delete globalThis.document)
  const copying = ui.find('Copy').onclick()
  ui.find('Suggest another').onclick()
  refusal.reject(Error('denied'))
  await copying
  assert.equal(ui.byId('password-note').textContent, '')
})

test('password setup validates a chosen password and exact confirmation before one save', async () => {
  const waiting = Promise.withResolvers()
  const calls = []
  const ui = setup(secret => { calls.push(secret); return waiting.promise })
  for (const input of [ui.first, ui.second]) {
    assert.equal(input.type, 'password')
    assert.equal(input.autocomplete, 'new-password')
    assert.equal(input.minLength, 15)
    assert.equal(input.maxLength, undefined)
  }
  for (const [weak, message] of [['sample', /at least 15/], [' '.repeat(15), /easy to guess/], ['x'.repeat(257), /256/]]) {
    ui.first.value = ui.second.value = weak
    await ui.submit()
    assert.match(ui.status.textContent, message)
  }
  const choice = ' Example words Ω '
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
  ui.first.value = ui.second.value = 'Example journal words'
  ui.controller.abort()
  assert.ok(!ui.first.value && !ui.second.value && !ui.root.children.length)
  await ui.submit()
  const waiting = Promise.withResolvers()
  const late = setup(() => waiting.promise)
  late.first.value = late.second.value = 'Example journal words'
  const task = late.submit()
  late.cleanup()
  waiting.reject(Error('Synthetic failure'))
  await task
  assert.ok(!late.first.value && !late.second.value && !late.root.children.length)
  let attempts = 0
  const retry = setup(() => { if (!attempts++) throw Error('Synthetic failure') })
  retry.first.value = retry.second.value = 'Example journal words'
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
  const [a, b] = walk(form).filter(node => node.tag === 'input')
  a.value = b.value = 'Example new password'
  const task = form.onsubmit({ preventDefault() {} })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(chosen, 'Example new password')
  details.open = false
  details.ontoggle()
  waiting.resolve(new Blob(['fictional']))
  await task
  assert.equal(downloads, 0)
  assert.ok(!a.value && !b.value)
})

async function editor(t, changePassword, { enabled = false, enrolled = false, interrupted } = {}) {
  const root = element('div')
  const controller = new AbortController()
  const state = { enabled }
  const drive = { connection: enabled ? { expires: Date.now() + 60000 } : null }
  let refresh, tasks = 0
  const vault = { enrolled, async hasDeviceUnlock() { return this.enrolled } }
  const ctx = {
    vault, drive, signal: controller.signal, changePassword, passwordInterrupted: interrupted,
    sync: { read: () => state, subscribe(update) { refresh = update } },
    beginTask() { tasks++; return () => tasks-- },
  }
  const cleanup = mountDeviceSettings(root, ctx)
  t.after(cleanup)
  await Promise.resolve()
  const [device, panel] = root.children
  const [, hint, change, latest, , form, status] = panel.children
  const [proof, , , , notice, submit, cancel] = form.children
  const fields = walk(form).filter(node => node.tag === 'input')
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
  assert.equal(current.minLength, 6)
  for (const [password, message] of [['sample', /at least 15/], [' '.repeat(15), /easy to guess/], ['x'.repeat(257), /256/]]) {
    next.value = repeat.value = password
    await ui.send()
    assert.match(ui.status.textContent, message)
  }
  next.value = ' Example words Ω '
  repeat.value = next.value.trim()
  await ui.send()
  assert.equal(calls.length, 0)
  assert.ok(!repeat.value && repeat.focused)
  repeat.value = next.value
  const pending = ui.send()
  await ui.send()
  assert.equal(ui.tasks(), 1)
  assert.ok(ui.submit.disabled && ui.device.inert && ui.form.inert && !current.value)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].currentPassword, 'Fictional current')
  assert.equal(calls[0].newPassword, ' Example words Ω ')
  assert.equal(calls[0].useDevice, false)
  assert.equal(calls[0].adoptDrive, false)
  waiting.resolve({ synced: false, pending: false, deviceRemoved: false })
  await pending
  assert.equal(ui.tasks(), 0)
  assert.ok(ui.form.hidden && !ui.device.inert && ui.empty())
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
  next.value = repeat.value = 'Example new words'
  await ui.send()
  assert.equal(calls[0].currentPassword, '')
  assert.equal(calls[0].useDevice, true)
  assert.equal(ui.status.textContent, 'Verification canceled.')
  assert.ok(ui.empty())
  ui.proof.onclick()
  assert.ok(!current.disabled)
  current.value = 'Example old'
  next.value = repeat.value = 'Example new words'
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
  assert.equal(latest.minLength, 6)
  current.value = 'Local example'
  latest.value = 'sample'
  await ui.send()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].adoptDrive, true)
  assert.equal(calls[0].newPassword, 'sample')
  assert.equal(calls[0].currentPassword, 'Local example')
  assert.match(ui.status.textContent, /changed here.*Retry Drive sync/)
})

test('leaving an unsaved password change tells the host, which reports a save itself', async t => {
  for (const [stage, expected] of [['closed', 0], ['typed', 1], ['saving', 0]]) {
    let notes = 0
    const ui = await editor(t, () => new Promise(() => {}), { interrupted: () => notes++ })
    if (stage !== 'closed') ui.change.onclick()
    const [current, next, repeat] = ui.fields
    if (stage !== 'closed') next.value = repeat.value = 'Example words saved elsewhere'
    if (stage === 'saving') {
      current.value = 'Example current'
      void ui.send()
    }
    ui.controller.abort()
    assert.equal(notes, expected, stage)
    assert.ok(ui.empty())
  }
})

test('a wrong current password names the field and keeps the new password for a retry', async t => {
  const calls = []
  const ui = await editor(t, async options => {
    calls.push(options)
    if (calls.length === 1) throw Object.assign(Error('Check your password and try again.'), { code: 'AUTH' })
    return { synced: false }
  })
  ui.change.onclick()
  const [current, next, repeat] = ui.fields
  current.value = 'Example mistake'
  next.value = repeat.value = 'Example words saved elsewhere'
  await ui.send()
  assert.match(ui.status.textContent, /isn’t your current password/)
  assert.ok(!current.value && current.focused && !ui.form.inert)
  current.value = 'Example current'
  await ui.send()
  assert.equal(calls[1].newPassword, 'Example words saved elsewhere')
  assert.ok(ui.empty() && ui.form.hidden)
})

test('renewed Drive access keeps a password in progress, and losing it says nothing changed', async t => {
  const ui = await editor(t, () => assert.fail(), { enabled: true })
  const account = { accountId: 'one', expires: Date.now() + 60000 }
  ui.drive.connection = account
  ui.refresh()
  ui.change.onclick()
  const [current, next] = ui.fields
  current.value = 'Example current'
  next.value = 'Example words saved elsewhere'
  ui.drive.connection = { ...account, expires: account.expires + 60000 }
  ui.refresh()
  assert.ok(!ui.form.hidden && next.value && current.value)
  ui.drive.connection = null
  ui.refresh()
  assert.ok(ui.form.hidden && ui.empty())
  assert.match(ui.status.textContent, /current one, unless you changed it in another tab/)
  ui.state.stale = true
  ui.refresh()
  assert.match(ui.status.textContent, /^This journal changed in another tab/)
})

test('a wrong current password never brings back a form that Drive or another tab closed', async t => {
  const waiting = Promise.withResolvers()
  const ui = await editor(t, () => waiting.promise)
  ui.change.onclick()
  for (const field of ui.fields) field.value = 'Example words saved elsewhere'
  ui.fields[0].value = 'Example mistake'
  const work = ui.send()
  ui.state.stale = true
  waiting.reject(Object.assign(Error('no'), { code: 'AUTH' }))
  await work
  assert.ok(ui.form.hidden && ui.empty() && !walk(ui.form).includes(ui.status))
  assert.match(ui.status.textContent, /^This journal changed in another tab/)
})

test('a saved change keeps its confirmation when another tab changes the journal', async t => {
  const ui = await editor(t, async () => { ui.state.stale = true; return { pending: true } })
  ui.change.onclick()
  for (const field of ui.fields) field.value = 'Example words saved elsewhere'
  ui.fields[0].value = 'Example current'
  await ui.send()
  assert.match(ui.status.textContent, /^Password changed here\. Retry Drive sync.*another tab since/)
})

test('a journal changed in another tab never vouches for the earlier password', async t => {
  const ui = await editor(t, async () => { throw Object.assign(Error('Reopen the journal.'), { code: 'CONFLICT' }) })
  ui.change.onclick()
  for (const field of ui.fields) field.value = 'Example words saved elsewhere'
  await ui.send()
  assert.match(ui.status.textContent, /same as the current password/)
  assert.ok(!ui.empty())
  ui.fields[0].value = 'Example current'
  await ui.send()
  assert.match(ui.status.textContent, /Reopen the journal/)
  ui.state.stale = true
  ui.refresh()
  assert.ok(ui.form.hidden && ui.change.hidden && ui.empty())
  assert.match(ui.status.textContent, /changed the password there, use the new one/)
  assert.doesNotMatch(ui.status.textContent, /not changed|current one/)
  assert.match(ui.hint.textContent, /Reopen this journal/)
})

test('cancel, unexpected errors and leaving during verification clear fields and suppress late results', async t => {
  const waiting = Promise.withResolvers()
  let attempts = 0, signal
  const ui = await editor(t, options => {
    if (!attempts++) throw Error('Never display provider data')
    signal = options.signal
    return waiting.promise
  })
  const fill = () => {
    for (const field of ui.fields) field.value = 'Fictional new value'
    ui.fields[0].value = 'Fictional current'
  }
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

test('the first journal offers skipping counts, and later password forms omit the option', async () => {
  const choices = []
  for (const value of [true, false, undefined]) {
    const ui = setup((_, skip) => choices.push(skip), value !== undefined)
    const box = ui.byId('skip-counts')
    assert.equal(Boolean(box), value !== undefined)
    if (box) box.checked = value
    ui.type(ui.first, 'fictional setup password')
    ui.type(ui.second, 'fictional setup password')
    await ui.submit()
  }
  assert.deepEqual(choices, [true, false, undefined])
})
