import { reviewStorage } from './ai-fixture.mjs'
import { reviewChoice } from '../src/ai-review.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mountSettings, settingsBusy } from '../src/settings.mjs'
import { mountDeviceSettings } from '../src/access-device.mjs'
import { mountBackupImport } from '../src/backup-import.mjs'
import { emptyJournal, writer } from '../src/shared.mjs'
import { createCounts } from '../src/counts.mjs'

class Element extends EventTarget {
  children = []
  hidden = false
  attributes = {}
  constructor(tag) {
    super()
    this.ownerDocument = document
    this.style = {}
    this.tag = tag
    this.textContent = ''
  }
  append(...items) {
    for (const item of items) {
      this.children.push(item)
      item.parent = this
    }
  }
  replaceChildren(...items) {
    this.children = []
    this.append(...items)
  }
  setAttribute(key, value) { this.attributes[key] = value }
  removeAttribute(key) { delete this.attributes[key] }
  focus() {
    if (document.activeElement !== this) document.activeElement?.onblur?.()
    document.activeElement = this
  }
  scrollIntoView() { document.scrolled = this }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this) }
  contains(el) { return !!el && (el === this || this.contains(el.parent)) }
  click() {
    if (this.type === 'file') assert.fail('A file picker opened automatically')
    if (this.tag === 'a') document.downloads.push(this)
    if (!this.disabled) return this.onclick?.()
  }
}
const walk = node => [node, ...node.children.flatMap(walk)]
const plain = node => walk(node).map(item => item.textContent).join(' ')
const key = name => Object.assign(new Event('keydown', { cancelable: true }), { key: name })

function page(t, { phone = false, section, demo = false, extensions = false, ...overrides } = {}) {
  const media = Object.assign(new EventTarget(), { matches: phone })
  globalThis.matchMedia = () => media
  globalThis.document = { createElement: tag => new Element(tag), downloads: [] }
  const root = new Element('main')
  const lifetime = new AbortController()
  const journal = emptyJournal()
  journal.draft = { photos: {} }
  const calls = []
  const hook = name => target => {
    assert.ok(root.contains(target))
    calls.push(name)
    return () => calls.push('close ' + name)
  }
  const ctx = {
    ...writer(null, journal, () => true), vault: demo ? null : {}, demo, signal: lifetime.signal, options: { section },
    getUpdates: () => ({ ready: true, offlineReady: true }),
    refreshUpdates: () => calls.push('refresh'), whatsNew: () => calls.push('news'),
    checkUpdate: () => calls.push('check'), updateNow: () => calls.push('update'),
    lock: () => calls.push('lock'), logOut: () => calls.push('logout'), switchAccount: () => calls.push('switch'),
    go: name => calls.push(name), assertCurrent: async () => {},
    closeSettings: () => calls.push('close settings'), privacy: () => calls.push('privacy info'),
    openAccess: hook('access'), openAISettings: hook('ai'),
    openBackupImport: hook('import'), ...overrides,
  }
  if (extensions) {
    ctx.openAccess = target => mountDeviceSettings(target, ctx)
    ctx.openBackupImport = target => mountBackupImport(target, ctx)
  }
  const cleanup = mountSettings(root, ctx)
  t.after(() => {
    cleanup()
    delete globalThis.document
    delete globalThis.matchMedia
  })
  const find = predicate => walk(root).find(predicate)
  const byId = id => find(el => el.id === id)
  const button = text => find(el => el.tag === 'button' && el.textContent === text)
  const link = text => find(el => el.className === 'hs-setting-link' && plain(el).includes(text))
  const nav = find(el => el.tag === 'nav')
  return { ctx, root, calls, media, byId, button, link, nav, find, lifetime, cleanup }
}

test('Add from a backup focuses the import picker once without opening or reading a file', async t => {
  const options = { section: 'backups', addBackup: true }
  const ui = page(t, { extensions: true, options, vault: { readBackup: () => assert.fail() } })
  await Promise.resolve()
  const picker = document.activeElement
  assert.equal(picker.type, 'file')
  assert.equal(picker.parent.textContent, 'Choose an encrypted backup')
  assert.ok(document.scrolled.contains(picker))
  assert.deepEqual(options, { section: 'backups' })
  ui.link('Journal access').click()
  ui.link('Backups & export').click()
  await Promise.resolve()
  assert.equal(document.activeElement, ui.byId('hs-setting-detail'))
})

function recovery(t, { kind = 'off', hasDeviceUnlock = async () => true } = {}) {
  const events = new EventTarget()
  const state = { enabled: false, result: { kind } }
  const attempts = []
  const ui = page(t, {
    phone: true, extensions: true, options: { section: 'access', recoverPassword: true },
    vault: { hasDeviceUnlock }, drive: { connection: null },
    sync: {
      read: () => state,
      subscribe(listener, signal) { events.addEventListener('change', listener, { signal }) },
    },
    async changePassword(request) {
      attempts.push(request)
      throw Object.assign(Error('Verification canceled.'), { code: 'DEVICE_CANCELED' })
    },
  })
  const form = ui.find(el => el.tag === 'form')
  const fields = walk(form).filter(el => el.tag === 'input')
  return { ...ui, attempts, state, form, fields, refresh: () => events.dispatchEvent(new Event('change')) }
}

test('recovery opens device proof once and requires a fresh submit, including after cancellation', async t => {
  const ui = recovery(t)
  await Promise.resolve()
  const [current, next, repeat] = ui.fields
  assert.deepEqual(ui.ctx.options, { section: 'access' })
  assert.equal(document.activeElement, next)
  assert.ok(document.scrolled.contains(next))
  assert.ok(!ui.form.hidden && current.disabled && !next.disabled)
  assert.equal(ui.attempts.length, 0)
  next.value = repeat.value = 'Fictional replacement'
  await ui.form.onsubmit({ preventDefault() {} })
  assert.equal(ui.attempts.length, 1)
  assert.equal(ui.attempts[0].useDevice, true)
  assert.equal(ui.attempts[0].currentPassword, '')
  assert.ok(ui.fields.every(field => !field.value))
  assert.match(plain(ui.root), /Verification canceled/)
  ui.button('Cancel').click()
  ui.ctx.drive.connection = {}
  ui.refresh()
  assert.ok(ui.form.hidden)
  ui.byId('settings-back').click()
  ui.link('Journal access').click()
  await Promise.resolve()
  assert.ok(ui.find(el => el.tag === 'form').hidden)
  assert.equal(ui.attempts.length, 1)
})

test('recovery waits for sync settings and an active Drive connection before opening', async t => {
  const ui = recovery(t, { kind: 'loading' })
  await Promise.resolve()
  assert.equal(document.activeElement.textContent, 'Journal password')
  assert.ok(ui.form.hidden && ui.button('Change password').hidden && ui.button('Open Drive sync').hidden)
  ui.state.enabled = true
  ui.state.result.kind = 'reconnect'
  ui.refresh()
  assert.ok(ui.form.hidden && !ui.button('Open Drive sync').hidden)
  ui.ctx.drive.connection = { expires: Date.now() + 60000 }
  ui.state.result.kind = 'synced'
  ui.refresh()
  assert.equal(document.activeElement, ui.fields[1])
  assert.match(plain(ui.form), /Drive versions/)
  ui.fields[1].value = 'Fictional replacement'
  ui.ctx.drive.connection = null
  ui.refresh()
  assert.ok(ui.form.hidden && !ui.fields[1].value)
  assert.equal(ui.attempts.length, 0)
})

test('recovery never steals focus after the user moves on during enrollment checks', async t => {
  const gate = Promise.withResolvers()
  const ui = recovery(t, { hasDeviceUnlock: () => gate.promise })
  await Promise.resolve()
  ui.button('Change password').focus()
  gate.resolve(true)
  await gate.promise
  assert.ok(ui.form.hidden)
  assert.equal(document.activeElement, ui.button('Change password'))
})

test('leaving Access cancels pending recovery even when device enrollment resolves later', async t => {
  const gate = Promise.withResolvers()
  const ui = recovery(t, { hasDeviceUnlock: () => gate.promise })
  ui.byId('settings-back').click()
  gate.resolve(true)
  await gate.promise
  assert.equal(document.activeElement, ui.link('Journal access'))
  assert.ok(ui.form.hidden)
  assert.equal(ui.attempts.length, 0)
})

for (const fail of [true, false]) test('recovery stays closed on ' + (fail ? 'failed' : 'revoked') + ' enrollment', async t => {
  const ui = recovery(t, { hasDeviceUnlock: async () => {
    if (fail) throw Error('Private failure')
    return false
  } })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(ui.form.hidden && !ui.button('Change password').hidden)
  assert.match(plain(ui.root), /passkey recovery is unavailable/)
  assert.doesNotMatch(plain(ui.root), /Private failure/)
  assert.equal(ui.attempts.length, 0)
})

test('phone list, deep links, Escape and resize keep focus and clean up each extension', async t => {
  const { root, nav, byId, media, link, calls, lifetime, cleanup } = page(t, { phone: true, section: 'access' })
  await Promise.resolve()
  const title = byId('hs-setting-title')
  assert.equal(document.activeElement, title)
  assert.equal(nav.hidden, true)
  assert.equal(title.textContent, 'Journal access')
  root.dispatchEvent(key('Escape'))
  assert.equal(nav.hidden, false)
  assert.equal(document.activeElement, link('Journal access'))
  link('AI key & model').click()
  assert.equal(title.textContent, 'AI key & model')
  assert.equal(document.activeElement, title)
  media.matches = false
  media.dispatchEvent(new Event('change'))
  assert.equal(nav.hidden, false)
  root.dispatchEvent(key('Escape'))
  assert.deepEqual(calls, ['access', 'close access', 'ai', 'close settings'])
  link('AI key & model').click()
  link('Backups & export').click()
  lifetime.abort()
  cleanup()
  assert.deepEqual(calls, ['access', 'close access', 'ai', 'close settings', 'close ai', 'import', 'close import'])
  assert.equal(root.children.length, 0)
})

test('desktop defaults to storage, mobile returns to categories and update controls delegate to the shell', t => {
  const { nav, byId, link, calls, media, button } = page(t)
  const title = byId('hs-setting-title')
  assert.equal(nav.hidden, false)
  assert.equal(title.textContent, 'Drive sync & storage')
  link('Journal access').click()
  assert.equal(document.activeElement, byId('hs-setting-detail'))
  button('Log out').click()
  button('Switch account').click()
  button('Lock journal').click()
  link('About & updates').click()
  for (const id of ['offline', 'update-settings-status']) assert.ok(byId(id))
  for (const id of ['update-check', 'settings-update-now', 'settings-whats-new']) byId(id).click()
  assert.deepEqual(calls, ['access', 'logout', 'switch', 'lock', 'close access', 'refresh', 'check', 'update', 'news'])
  media.matches = true
  media.dispatchEvent(new Event('change'))
  byId('settings-back').click()
  assert.equal(nav.hidden, false)
  assert.equal(byId('hs-setting-detail').hidden, true)
  assert.equal(document.activeElement, link('About & updates'))
})

test('sample lists only settings that work in it and never touches personal services', async t => {
  const unexpected = () => assert.fail('Touched personal state')
  const { root, calls, byId, link, button, nav } = page(t, {
    demo: true, section: 'reminders', sync: { read: unexpected, subscribe: unexpected },
  })
  assert.equal(walk(nav).filter(el => el.className === 'hs-setting-link').length, 2)
  for (const name of ['Check-in reminders', 'Journal access', 'AI key & model', 'Activity log', 'Delete data'])
    assert.equal(link(name), undefined)
  assert.doesNotMatch(plain(root), /unavailable/)
  assert.equal(byId('hs-setting-title').textContent, 'Export photos')
  assert.equal(byId('download'), undefined)
  button('Export sample photos').click()
  link('About & updates').click()
  byId('settings-lock').click()
  assert.deepEqual(calls, ['drive', 'refresh', 'lock'])
})

test('every setting has one home in four groups without links between sections', t => {
  const { nav, root, link, find } = page(t)
  assert.deepEqual(nav.children.map(group => group.children[0].textContent), ['Data & backup', 'Access & privacy', 'AI', 'App'])
  const rows = walk(nav).filter(el => el.className === 'hs-setting-link')
  const names = rows.map(el => el.children[1].textContent)
  assert.equal(new Set(names).size, 13)
  // Saved chats live in Chat, under History.
  assert.ok(!names.some(name => /chat/i.test(name)))
  let news = 0
  for (const name of names) {
    link(name).click()
    const panel = find(el => el.id === 'hs-setting-detail')
    const buttons = walk(panel).filter(el => el.tag === 'button').map(el => el.textContent)
    assert.deepEqual(buttons.filter(text => names.includes(text)), [], name)
    news += buttons.filter(text => text === 'What’s new').length
  }
  assert.equal(news, 1)
  assert.doesNotMatch(plain(root), /Privacy center/)
})

function counter({ existing = true, items = new Map(), policy, changed } = {}) {
  const requests = []
  const w = Object.assign(new EventTarget(), {
    navigator: {}, AbortSignal, location: new URL('https://hairstills.weopendoers.org/'),
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', referrer: '' }),
    localStorage: { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: k => items.delete(k) },
    fetch: async (url, options) => {
      requests.push({ url, ...options })
      if (options.method === 'GET') return policy
      throw Error('Unavailable')
    },
    unlocked: true,
  })
  const counts = createCounts({ product: 'hairstills', allowed: () => w.unlocked, existing: () => existing, changed }, w)
  return { items, requests, counts, w }
}

const change = (input, checked) => { input.checked = checked; input.onchange() }

test('basic counts require a choice on upgrade and never store activity until return visits are enabled', t => {
  const { items, requests, w, counts } = counter()
  counts.start()
  const { byId, root } = page(t, { section: 'privacy', counts })
  const basic = byId('counts-basic'), returns = byId('counts-enabled')
  assert.match(plain(root), /Cloudflare.*90 days.*Basic usage counts.*180 days.*Return visits/)
  assert.equal(basic.attributes['aria-describedby'], 'counts-scope counts-retention counts-status')
  assert.equal(returns.attributes['aria-describedby'], 'counts-returns counts-retention counts-status')
  counts.record('workflow_complete')
  assert.deepEqual([basic.checked, returns.disabled, items.size, requests.length], [false, true, 0, 0])
  change(basic, true)
  assert(!returns.disabled && !returns.checked)
  counts.start()
  counts.record('workflow_complete')
  assert.deepEqual(requests.map(r => r.body), ['page_view via_direct', 'workflow_complete'])
  assert.equal(requests[0].url, 'https://hairstills.weopendoers.org/_od/count')
  assert.equal(requests[0].credentials, 'omit')
  assert.equal(requests[0].referrerPolicy, 'no-referrer')
  assert.equal(requests[0].headers['X-OD-Count'], '2-basic')
  assert.deepEqual([...items], [['od.basic.v2', 'on']])
  change(returns, true)
  counts.record('feature_used')
  assert.equal(requests[2].headers['X-OD-Count'], '2-return')
  assert.match(requests[2].body, /feature_used .*first_seen .*adopted/)
  assert.deepEqual([...items.keys()].sort(), ['od.basic.v2', 'od.counts.days.v1', 'od.counts.v1'])
  assert.doesNotMatch(JSON.stringify([requests, ...items]), /fictional/)
  change(returns, false)
  assert(basic.checked && !returns.checked)
  assert.deepEqual([...items], [['od.basic.v2', 'on']])
  change(returns, true)
  w.unlocked = false
  counts.record('workflow_complete')
  w.unlocked = true
  w.navigator.doNotTrack = '1'
  counts.record('workflow_complete')
  const remove = w.localStorage.removeItem
  w.localStorage.removeItem = () => { throw Error('Storage unavailable') }
  change(basic, false)
  assert(basic.checked && !basic.disabled)
  assert.match(byId('counts-status').textContent, /paused.*turn this off again/)
  w.localStorage.removeItem = remove
  change(basic, false)
  assert(!basic.checked && basic.disabled && !returns.checked && returns.disabled)
  assert.deepEqual([...items], [['od.basic.off.v2', '1']])
  assert.equal(requests.length, 3)
})

test('new journals check the regional default, allowing refusal while the check is pending', async t => {
  let resolve
  const policy = new Promise(done => { resolve = done })
  const { items, requests, counts } = counter({ existing: false, policy })
  counts.start()
  const { byId } = page(t, { section: 'privacy', counts })
  assert(byId('counts-basic').disabled && !byId('counts-decline').hidden)
  assert.match(byId('counts-status').textContent, /Checking/)
  byId('counts-decline').click()
  assert(byId('counts-decline').hidden)
  resolve({ status: 204 })
  await new Promise(setImmediate)
  assert.deepEqual(requests.map(r => r.method), ['GET'])
  assert.deepEqual([...items], [['od.basic.off.v2', '1']])
  const reopened = counter({ items })
  reopened.counts.start()
  reopened.counts.record('workflow_complete')
  assert.equal(reopened.requests.length, 0)
})

test('a new profile can skip before startup and qualified visits store only a basic setting', async () => {
  const skipped = counter({ existing: false })
  skipped.counts.clear()
  skipped.counts.start()
  assert.equal(skipped.requests.length, 0)
  assert.deepEqual([...skipped.items], [['od.basic.off.v2', '1']])
  for (const status of [204, 403, 503]) {
    const { items, requests, counts, w } = counter({ existing: false, policy: { status } })
    assert(counts.canDefault())
    counts.start()
    await new Promise(setImmediate)
    assert.equal(requests[0].headers['X-OD-Count'], 'policy')
    counts.record('feature_used')
    assert.deepEqual(requests.slice(1).map(r => r.body), status === 204 ? ['page_view via_direct', 'feature_used'] : [])
    assert.deepEqual([...items], [['od.basic.v2', 'auto']])
    w.location.hash = '#fictional'
    counts.record('feature_used')
    assert.equal(requests.length, status === 204 ? 3 : 1)
  }
})

test('a pending return event cannot resume after withdrawal in another tab', () => {
  const first = counter(), second = counter({ items: first.items })
  first.counts.start()
  second.counts.start()
  first.counts.setBasic(true)
  first.counts.setEnabled(true)
  second.counts.record('workflow_complete')
  assert.match(second.requests[0].body, /activated/)
  let release
  second.w.navigator.locks = { request: async (_, work) => { release = work } }
  second.counts.record('feature_used')
  first.counts.setBasic(false)
  release()
  assert.deepEqual([...first.items], [['od.basic.off.v2', '1']])
  assert.equal(second.requests.length, 1)
  for (const { items } of [first, second]) {
    const reopened = counter({ items })
    reopened.counts.start()
    reopened.counts.record('feature_used')
    assert.equal(reopened.requests.length, 0)
  }
})

test('deletion requires a second action and cancel is safe', async t => {
  let revoked = 0
  const { ctx, root, button, link } = page(t, { section: 'delete', counts: { clear() { revoked++ } } })
  button('Delete all entries…').click()
  assert.equal(document.activeElement, button('Cancel'))
  button('Cancel').click()
  assert.ok(ctx.get().draft)
  assert.equal(revoked, 0)
  button('Delete all entries…').click()
  await button('Delete all entries').click()
  assert.equal(revoked, 1)
  assert.equal(ctx.get().draft, null)
  assert.match(plain(root), /Entries deleted here/)
  assert.ok(button('Delete all entries…').disabled)
  link('Journal access').click()
  link('Delete data').click()
  assert.match(plain(root), /Entries deleted here/)
})

test('backup request, verified file and safe failures have distinct receipts, with no filename or raw error', async t => {
  const vault = {
    backup: async () => new Blob(['synthetic']),
    readBackup: async file => {
      if (!file.size) throw new Error('private error')
      return emptyJournal()
    },
  }
  const { byId, root, find, link } = page(t, { section: 'backups', vault })
  await byId('download').click()
  assert.equal(document.downloads.length, 1)
  assert.match(document.downloads[0].download, /^Hair-Stills-\d{4}-\d\d-\d\d\.enc$/)
  assert.match(byId('backup-status').textContent, /Download requested.*Verify a downloaded backup/)
  assert.doesNotMatch(plain(root), /File verified/)
  const picker = find(item => item.type === 'file')
  picker.files = [new File([], 'personal-name.enc')]
  await picker.onchange()
  assert.match(plain(root), /Could not verify/)
  picker.files = [new File(['fixture'], 'personal-name.enc')]
  await picker.onchange()
  assert.equal(picker.value, '')
  assert.match(plain(root), /File verified/)
  link('Journal access').click()
  link('Backups & export').click()
  assert.match(plain(root), /File verified/)
  assert.doesNotMatch(plain(root), /private error|personal-name/)
})

test('new writes and leaving during a download both prevent stale data from being released', async t => {
  const gate = Promise.withResolvers()
  const vault = { backup: () => gate.promise }
  const busyAtRefresh = []
  const { byId, ctx, link, button, root } = page(t, {
    section: 'backups', vault, refreshUpdates: () => busyAtRefresh.push(settingsBusy(vault)),
  })
  await ctx.update(journal => { journal.draft = null })
  await button('Download CSV').click()
  assert.match(plain(root), /journal changed/i)
  link('AI key & model').click()
  link('Backups & export').click()
  const pending = byId('download').click()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settingsBusy(vault), true)
  link('AI key & model').click()
  busyAtRefresh.length = 0
  gate.resolve(new Blob(['fixture']))
  await pending
  assert.equal(settingsBusy(vault), false)
  assert.deepEqual(busyAtRefresh, [false])
  assert.equal(document.downloads.length, 0)
})

test('phone starts with category list, storage reports low space and persistence requires an explicit action', async t => {
  let requests = 0
  const storage = {
    estimate: async () => ({ usage: 950, quota: 1000 }),
    persisted: async () => false,
    persist: async () => ++requests > 1,
  }
  Object.defineProperty(navigator, 'storage', { configurable: true, value: storage })
  t.after(() => { delete navigator.storage })
  const { root, link, button, byId } = page(t, { phone: true })
  assert.equal(byId('hs-setting-detail').hidden, true)
  link('Drive sync & storage').click()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(plain(root), /Space is running low/)
  assert.equal(requests, 0)
  const keep = button('Ask the browser to keep it')
  assert.equal(keep.hidden, false)
  await keep.click()
  assert.match(plain(root), /did not agree this time/)
  assert.equal(keep.hidden, false)
  await keep.click()
  assert.equal(keep.hidden, true)
  assert.equal(requests, 2)
  assert.match(plain(root), /agreed to keep your journal/)
})

test('sync state separates connection, enabled sync and remote confirmation', async t => {
  const drive = { connection: null }
  let info = { enabled: false, result: { kind: 'off' } }
  const listeners = new Set()
  const sync = {
    read: () => info,
    subscribe(listener, signal) {
      listeners.add(listener)
      signal.addEventListener('abort', () => listeners.delete(listener))
      listener()
    },
    mountStatus() {},
  }
  const { link, cleanup, byId } = page(t, { drive, sync })
  const storage = link('Drive sync & storage')
  const check = (kind, pattern, detail) => {
    info = { enabled: true, result: { kind } }
    for (const refresh of listeners) refresh()
    assert.match(plain(storage), pattern)
    assert.match(byId('storage-mode').textContent, detail)
  }
  assert.match(plain(storage), /Local only/)
  assert.match(byId('storage-mode').textContent, /sync off/)
  check('reconnect', /Reconnect/, /Reconnect Google Drive/)
  drive.connection = {}
  check('waiting', /Pending/, /Sync pending/)
  check('synced', /Synced/, /Google Drive · Synced/)
  info = { enabled: true, result: { kind: 'synced', draft: true } }
  for (const refresh of listeners) refresh()
  assert.match(plain(storage), /Local draft/)
  info = { enabled: false, paused: true, result: { kind: 'off' } }
  for (const refresh of listeners) refresh()
  assert.match(plain(storage), /Paused/)
  assert.match(byId('storage-mode').textContent, /sync paused/)
  info = { enabled: true, stale: true, result: { kind: 'synced' } }
  for (const refresh of listeners) refresh()
  assert.match(plain(storage), /Reopen/)
  check('offline', /Offline/, /offline/)
  check('conflict', /Review changes/, /Review Drive versions/)
  cleanup()
  assert.equal(listeners.size, 0)
})

test('the last verification replaces an earlier success across panels, including a failed check', async t => {
  const vault = {
    async readBackup(file) {
      if (!file.size) throw new Error('private error')
      return emptyJournal()
    },
  }
  const { root, find, link } = page(t, { section: 'backups', vault })
  async function choose(parts, name = 'private-name.enc') {
    const picker = find(item => item.type === 'file')
    picker.files = [new File(parts, name)]
    await picker.onchange()
  }
  const label = () => plain(link('Backups & export'))
  await choose(['first'])
  assert.match(plain(root), /File verified/)
  assert.match(label(), /Verified/)
  await choose([], 'private-name.jpg')
  assert.match(plain(root), /not a Hair Stills backup.*other backups are not affected/)
  assert.doesNotMatch(label(), /Verified|failed/)
  await choose([])
  assert.match(plain(root), /download is complete/)
  link('Journal access').click()
  link('Backups & export').click()
  assert.match(plain(root), /Could not verify/)
  assert.doesNotMatch(plain(root), /File verified|private error|private-name/)
  await choose(['retry'])
  link('Journal access').click()
  link('Backups & export').click()
  assert.match(plain(root), /File verified/)
  assert.doesNotMatch(plain(root), /Could not verify|Verification failed/)
})

test('returning to Backups after import refreshes the inventory and reviewed download snapshot', async t => {
  const store = writer(null, emptyJournal(), () => true)
  const vault = { backup: async () => new Blob(['synthetic backup']) }
  const { ctx, root, byId, button, cleanup } = page(t, { section: 'backups', vault, ...store })
  let close = cleanup
  ctx.go = (route, options) => {
    assert.equal(route, 'settings')
    close()
    close = mountSettings(root, { ...ctx, options })
  }
  t.after(() => close())
  assert.match(plain(root), /0 check-ins/)
  assert.match(plain(root), /no photos in your journal yet/)
  await ctx.update(next => {
    next.sessions.push({
      id: crypto.randomUUID(), date: '2025-03-09', created: 1, condition: 'dry', notes: '',
      photos: { front: { id: crypto.randomUUID(), blob: new Blob(['photo'], { type: 'image/jpeg' }) } },
    })
  })
  ctx.go('settings', { section: 'backups' })
  assert.match(plain(root), /1 check-in · 1 photo/)
  assert.doesNotMatch(plain(root), /no photos in your journal yet/)
  await byId('download').click()
  await button('Download JSON').click()
  assert.equal(document.downloads.length, 2)
  await ctx.update(next => { next.sessions[0].notes = 'Later edit' })
  await byId('download').click()
  assert.match(plain(root), /journal changed/i)
  assert.equal(document.downloads.length, 2)
})

test('index remembers scroll, old About links open the combined section and close returns once per press', t => {
  const { root, nav, link, byId, calls, find } = page(t, { phone: true })
  assert.equal(find(el => el.type === 'search'), undefined)
  nav.scrollTop = 120
  link('Who can see your data').click()
  assert.equal(nav.hidden, true)
  nav.scrollTop = 0
  assert.equal(find(el => el.textContent === 'Privacy policy').href, './privacy.html')
  byId('settings-back').click()
  assert.equal(nav.scrollTop, 120)
  assert.equal(document.activeElement, link('Who can see your data'))
  byId('settings-close').click()
  root.dispatchEvent(key('Escape'))
  root.dispatchEvent(key('Escape'))
  assert.deepEqual(calls, ['close settings', 'close settings', 'close settings'])
  // Earlier versions had a page for saved chats. Its address opens the list.
  assert.equal(page(t, { phone: true, section: 'chats' }).nav.hidden, false)
  assert.equal(page(t, { phone: true, section: 'about' }).byId('hs-setting-title').textContent, 'About & updates')
})

test('who can see your data follows the actual Drive state', t => {
  let info = { enabled: false, result: { kind: 'off' } }, listener
  const { root, byId } = page(t, { section: 'privacy', drive: { connection: {} }, sync: {
    read: () => info, subscribe(next) { listener = next },
  } })
  const block = byId('privacy-drive').parent
  assert.equal(block.hidden, true)
  info = { enabled: true, result: { kind: 'offline' } }
  listener()
  assert.equal(block.hidden, false)
  assert.match(plain(block), /encrypted copies it cannot open/)
  info = { enabled: true, readable: true, result: { kind: 'synced' } }
  listener()
  assert.equal(byId('privacy-drive').hidden, true)
  assert.match(plain(root), /photos are ordinary pictures in your Google Drive/)
  info = { enabled: false, paused: true, result: { kind: 'off' } }
  listener()
  assert.equal(byId('privacy-drive').hidden, false)
  assert.match(byId('privacy-drive').textContent, /^Paused\. Copies already in Google Drive stay there/)
})

test('help for bad moments promises only what the open journal can do', t => {
  let info = { enabled: false, result: { kind: 'off' } }, listener
  const { root } = page(t, { section: 'help', sync: { read: () => info, subscribe(next) { listener = next } } })
  assert.match(plain(root), /lost together with this device/)
  assert.doesNotMatch(plain(root), /puts it back|ordinary pictures/)
  info = { enabled: true, result: { kind: 'synced' } }
  listener()
  assert.match(plain(root), /puts it back by itself.*Pick the same Google account.*Nobody can reset it/)
  assert.doesNotMatch(plain(root), /ordinary pictures/)
  info = { ...info, readable: true }
  listener()
  assert.match(plain(root), /Full photos that were deleted for good are gone.*open them there without the password/)
})

function browserStorage(t, overrides = {}) {
  const values = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), ...overrides,
  } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : delete globalThis.localStorage)
  return values
}

test('reminder rows update on success and restore the saved value when a write fails', t => {
  browserStorage(t, { removeItem: () => { throw Error('unavailable') } })
  const { link, byId, root } = page(t, { section: 'reminders', vault: { storageId: 'test' } })
  const field = byId('reminder-days')
  assert.equal(field.value, '0')
  assert.equal(byId('reminder-calendar').parent.hidden, true)
  field.value = '14'
  field.onchange()
  assert.match(plain(link('Check-in reminders')), /Every 2 weeks/)
  field.value = '0'
  field.onchange()
  assert.equal(field.value, '14')
  assert.match(plain(root), /Could not save this reminder/)
})

test('a reminder shows its date and saves a private repeating calendar event', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T12:00:00') })
  const values = browserStorage(t)
  values.set('hair-stills-reminder-test', '30')
  const files = []
  t.mock.method(URL, 'createObjectURL', file => { files.push(file); return 'blob:fixture' })
  const check = async (date, shown, start) => {
    const journal = emptyJournal()
    if (date) journal.sessions = [{ date }, { date: '2025-01-01' }]
    const { byId } = page(t, { section: 'reminders', vault: { storageId: 'test' }, get: () => journal })
    assert.equal(byId('reminder-next').textContent, shown)
    byId('reminder-calendar').click()
    assert.equal(document.downloads[0].download, 'photo-check-in.ics')
    const text = await files.at(-1).text()
    assert.match(text, new RegExp('\r\nDTSTART:' + start + 'T090000\r\n'))
    assert.match(text, /\r\nRRULE:FREQ=DAILY;INTERVAL=30\r\n/)
    assert.match(text, /BEGIN:VALARM[^]*TRIGGER:PT0M/)
    assert.doesNotMatch(text, /hair/i)
  }
  await check('2026-12-20', 'Next check-in: Jan 19, 2027', '20270119')
  await check('2026-11-01', 'Your last check-in was Nov 1, 2026, so the next one is due now.', '20270124')
  await check('', 'Next check-in: Jan 24, 2027', '20270124')
})

test('local copy size is saved for this device and never enters the journal', t => {
  const values = browserStorage(t)
  let changed = 0
  const { ctx, root } = page(t, { section: 'storage', vault: { storageId: 'fictional-device' }, sync: {
    read: () => ({ enabled: true, result: { kind: 'waiting' } }), subscribe() {}, mountStatus() {}, changed() { changed++ },
  } })
  const [local, extra] = walk(root).filter(item => item.tag === 'select')
  assert.equal(extra, undefined)
  assert.equal(local.value, '1024')
  local.value = '1600'
  local.onchange()
  assert.equal(changed, 1)
  assert.equal(values.get('hair-stills-local-edge-fictional-device'), '1600')
  assert.ok(!JSON.stringify(ctx.get()).includes('1600'))
})

test('each review switch shares its record with the review dialog, explains the change and never sends', t => {
  const { vault, storage, values } = reviewStorage(t)
  t.mock.method(globalThis, 'fetch', () => assert.fail('A setting sent a request'))
  reviewChoice({ vault }, 'analysis').remember()
  const { root, byId, link } = page(t, { vault, section: 'review' })
  const field = id => byId('review-' + id)
  const flip = (id, on) => { field(id).checked = on; field(id).onchange() }
  const skipped = () => ['text', 'photos', 'analysis'].filter(id => reviewChoice({ vault }, id).skip)
  assert.deepEqual(['text', 'photos', 'analysis'].map(id => field(id).checked), [true, true, false])
  assert.equal(field('text').attributes.role, 'switch')
  assert.match(plain(link('Review before sending')), /Custom/)
  flip('text', false)
  assert.deepEqual(skipped(), ['text', 'analysis'])
  assert.match(byId('review-status').textContent, /Text chat: .*straight to OpenAI.*Nothing has been sent/)
  flip('photos', false)
  assert.match(plain(link('Review before sending')), /Off/)
  flip('analysis', true)
  assert.deepEqual(skipped(), ['text', 'photos'])
  storage.removeItem = () => { throw Error('Private error') }
  flip('text', true)
  assert.equal(field('text').checked, false)
  assert.match(byId('review-status').textContent, /Could not change review/)
  assert.doesNotMatch(plain(root), /Private error/)
  storage.removeItem = id => values.delete(id)
  storage.setItem = () => { throw Error('Full') }
  flip('analysis', false)
  assert.equal(field('analysis').checked, true)
  flip('text', true)
  flip('photos', true)
  assert.equal(values.size, 0)
  assert.match(plain(link('Review before sending')), /Ask first/)
})

test('paused return measurement stays visible and can be withdrawn without re-enabling counts', async t => {
  const items = new Map([['od.basic.v2', 'auto'], ['od.counts.v1', JSON.stringify({ yes: true, since: Date.now() })]])
  const { counts, requests } = counter({ items, policy: { status: 403 } })
  counts.start()
  await new Promise(setImmediate)
  const { byId } = page(t, { section: 'privacy', counts })
  const returns = byId('counts-enabled')
  assert(!byId('counts-basic').checked && returns.checked && !returns.disabled)
  assert.match(byId('counts-status').textContent, /Return visits paused/)
  change(returns, false)
  assert(!returns.checked && returns.disabled)
  assert.deepEqual([...items], [['od.basic.v2', 'auto']])
  byId('counts-decline').click()
  assert.deepEqual([...items], [['od.basic.off.v2', '1']])
  assert.deepEqual(requests.map(r => r.method), ['GET'])
})
