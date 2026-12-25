import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { bindEntryLinks } from '../src/entry-links.mjs'
import { APP_VERSION, updateBlock } from '../src/update.mjs'

function fixture(state = {}, actions = {}) {
  const dialog = { close() { this.open = false } }
  const footer = { 'install-entry': {}, 'about-entry': {}, 'feedback-entry': {}, message: dialog }
  const byId = id => footer[id] ?? dialog.controls[id]
  function message(title, html) {
    const controls = Object.fromEntries(Array.from(html.matchAll(/ id="([^"]+)"/g), match => [match[1], {}]))
    Object.assign(dialog, { open: true, title, html, controls })
  }
  bindEntryLinks({ byId, message, getUpdates: () => state, ...actions })
  return { byId, dialog, click: id => byId(id).onclick() }
}

test('About opens the current release notes and feedback only offers a subject-only email draft', async () => {
  let notes = 0
  const { click, dialog } = fixture({}, { whatsNew: () => notes++ })
  click('about-entry')
  assert.ok(dialog.html.includes(APP_VERSION))
  assert.match(dialog.html, /href="\.\/privacy\.html"/)
  click('entry-notes')
  assert.equal(notes, 1)
  click('feedback-entry')
  const policy = await readFile(new URL('../src/privacy.html', import.meta.url), 'utf8')
  const recipient = policy.match(/href="mailto:([^"]+)"/)[1]
  assert.deepEqual([...dialog.html.matchAll(/href="([^"]+)"/g)].map(match => match[1]),
    ['mailto:' + recipient + '?subject=Hair%20Stills%20feedback'])
})

test('installation help stays available without browser update support', () => {
  const { click, dialog, byId } = fixture({ supported: false })
  click('install-entry')
  assert.match(dialog.html, /Add to Home Screen/)
  assert.match(dialog.html, /separate storage/)
  assert.equal(byId('update-check').hidden, true)
  assert.equal(byId('settings-update-now').hidden, true)
  assert.match(byId('update-settings-status').textContent, /does not support/)
})

test('manual checks show progress, recover after failure and close the dialog before switching', async () => {
  let attempts = 0, switches = 0
  const state = {}
  const { click, dialog, byId } = fixture(state, {
    async checkUpdate() {
      if (++attempts === 1) throw Error('synthetic failure')
      Object.assign(state, { ready: true, visible: true, status: 'An update is ready.' })
    },
    updateNow() {
      assert.equal(updateBlock({ dialogOpen: dialog.open }), '')
      switches++
    },
  })
  click('install-entry')
  const check = byId('update-check'), status = byId('update-settings-status')
  const first = click('update-check')
  assert.equal(check.disabled, true)
  assert.match(status.textContent, /Checking/)
  await first
  assert.equal(check.disabled, false)
  assert.match(status.textContent, /try again/)
  await click('update-check')
  assert.equal(status.textContent, state.status)
  assert.equal(byId('settings-update-now').hidden, false)
  assert.equal(switches, 0)
  click('settings-update-now')
  assert.equal(switches, 1)
  assert.equal(dialog.open, false)
})

test('a deferred update still explains a blocked switch during journal setup', () => {
  const state = { ready: true, visible: false }
  const { click, byId, dialog } = fixture(state, {
    updateNow() { state.status = updateBlock({ dialogOpen: dialog.open, entering: true }) },
  })
  click('install-entry')
  click('settings-update-now')
  assert.equal(dialog.open, true)
  assert.match(byId('update-settings-status').textContent, /Finish opening your journal/)
})

test('a late result leaves a newly opened dialog alone', async () => {
  const check = Promise.withResolvers()
  const { click, dialog } = fixture({}, { checkUpdate: () => check.promise })
  click('install-entry')
  const pending = click('update-check')
  dialog.close()
  click('feedback-entry')
  check.resolve()
  await pending
  assert.equal(dialog.title, 'Send feedback')
  assert.match(dialog.html, /mailto:/)
})
